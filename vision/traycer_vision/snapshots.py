"""Disk-backed immutable JPEG outbox. Disk commits precede network attempts.

Each hashed observation directory has a manifest and, until acknowledged, a JPEG.
An atomic, fsynced manifest change commits the ack before removing spool bytes.
The original snapshot remains available to FastAPI/VLM. Review revisions do not
stage another copy. Network failures (including a lost ack) replay safely.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Callable

import httpx

log = logging.getLogger(__name__)
MAX_JPEG_BYTES = 256 * 1024  # Hex JSON stays comfortably below the HTTP request-body limit.


def sync_dir(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def durable_mkdir(path: Path) -> None:
    missing, candidate = [], path
    while not candidate.exists():
        missing.append(candidate)
        candidate = candidate.parent
    path.mkdir(parents=True, exist_ok=True)
    for created in reversed(missing):
        sync_dir(created.parent)


def atomic_json(path: Path, value: dict) -> None:
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as stream:
        json.dump(value, stream, separators=(',', ':'))
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)
    sync_dir(path.parent)


class SnapshotOutbox:
    def __init__(self, root: Path, url: str, database: str, token: Callable[[], str | None],
                 *, client: httpx.Client | None = None) -> None:
        # Namespace even an explicitly configured base: environment overrides must
        # never reuse another database's pending bytes or acknowledgement markers.
        self.root = root / self.key(f'{url.rstrip("/")}/{database}')
        self.url, self.database, self.token = url, database, token
        self.client = client or httpx.Client(timeout=8)
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self.entries: dict[str, dict] = {}
        self.staging: dict[str, str] = {}  # retry disk errors even after metadata has been acknowledged
        self.stage_errors: dict[str, str] = {}
        self.last_error: str | None = None
        durable_mkdir(self.root)
        for path in self.root.glob('*/manifest.json'):
            try:
                manifest = json.loads(path.read_text())
                if path.parent.name != self.key(manifest['id']):
                    raise ValueError('outbox directory does not match observation')
                self.entries[manifest['id']] = manifest
                if manifest['state'] == 'acked':
                    (path.parent / 'snapshot.jpg').unlink(missing_ok=True)
            except (OSError, ValueError, KeyError) as error:
                self.last_error = f'Unreadable snapshot manifest: {path.name}: {error}'
                log.error(self.last_error)

    @staticmethod
    def key(oid: str) -> str:
        return hashlib.sha256(oid.encode()).hexdigest()

    def stage(self, oid: str, snapshot_path: str | None) -> None:
        if not snapshot_path:
            return
        with self._lock:
            if oid in self.entries:
                return
            self.staging[oid] = snapshot_path
            temporary = None
            try:
                destination = self.root / self.key(oid)
                if destination.exists():
                    # A prior rename may have succeeded while its directory fsync
                    # failed. Adopt that committed manifest instead of renaming over it.
                    manifest = json.loads((destination / 'manifest.json').read_text())
                    if manifest.get('id') != oid or manifest.get('state') not in ('pending', 'acked', 'quarantined'):
                        raise OSError('existing snapshot manifest is invalid')
                    sync_dir(self.root)
                    self.entries[oid] = manifest
                    self.staging.pop(oid, None)
                    self.stage_errors.pop(oid, None)
                    self._wake.set()
                    return
                with Path(snapshot_path).open('rb') as source:
                    jpeg = source.read(MAX_JPEG_BYTES + 1)
                manifest = {'id': oid, 'sha256': hashlib.sha256(jpeg).hexdigest(),
                            'byte_size': len(jpeg), 'state': 'pending'}
                if len(jpeg) > MAX_JPEG_BYTES or not jpeg.startswith(b'\xff\xd8') or not jpeg.endswith(b'\xff\xd9'):
                    manifest.update(state='quarantined', error='snapshot must be a JPEG <= 256 KiB', source_path=snapshot_path)
                temporary = Path(tempfile.mkdtemp(prefix='.staging-', dir=self.root))
                if manifest['state'] == 'pending':
                    with (temporary / 'snapshot.jpg').open('wb') as stream:
                        stream.write(jpeg)
                        stream.flush()
                        os.fsync(stream.fileno())
                atomic_json(temporary / 'manifest.json', manifest)
                os.replace(temporary, destination)
                temporary = None
                sync_dir(self.root)
                self.entries[oid] = manifest
                self.staging.pop(oid, None)
                self.stage_errors.pop(oid, None)
                self.last_error = manifest.get('error')
                self._wake.set()
            except (OSError, ValueError) as error:
                self.last_error = f'Snapshot staging failed for {oid}: {error}'
                self.stage_errors[oid] = self.last_error
                log.error(self.last_error)
            finally:
                if temporary is not None:
                    shutil.rmtree(temporary, ignore_errors=True)

    def upload(self, oid: str) -> str:
        """One attempt; permanent failures quarantine only this JPEG, never metadata."""
        with self._lock:
            entry = dict(self.entries[oid])
        if entry['state'] != 'pending':
            return entry['state']
        token = self.token()
        if not token:
            return 'retry'
        directory = self.root / self.key(oid)
        try:
            jpeg = (directory / 'snapshot.jpg').read_bytes()
            if len(jpeg) != entry['byte_size'] or hashlib.sha256(jpeg).hexdigest() != entry['sha256']:
                raise ValueError('snapshot spool checksum mismatch')
            # SATS JSON encodes byte arrays as hexadecimal strings.
            response = self.client.post(f'{self.url}/v1/database/{self.database}/call/upload_snapshot',
                json=[oid, entry['sha256'], jpeg.hex()],
                headers={'Authorization': f'Bearer {token}'})
            if response.is_success:
                entry['state'] = 'acked'
            elif response.status_code in (400, 413) or 'traycer:invalid:' in response.text:
                entry['state'] = 'quarantined'
                entry['error'] = f'upload_snapshot -> {response.status_code}: {response.text[:160]}'
            else:
                # Unauthorized grants/config, missing observation, 5xx, timeouts all retain bytes.
                self.last_error = f'upload_snapshot -> {response.status_code}: {response.text[:160]}'
                return 'retry'
        except ValueError as error:
            entry.update(state='quarantined', error=str(error))
        except (httpx.HTTPError, OSError) as error:
            self.last_error = f'{type(error).__name__}: {error}'
            return 'retry'
        with self._lock:
            atomic_json(directory / 'manifest.json', entry)
            self.entries[oid] = entry
            if entry['state'] == 'acked':
                (directory / 'snapshot.jpg').unlink(missing_ok=True)
                sync_dir(directory)
                self.last_error = None
            else:
                self.last_error = entry['error']
        return entry['state']

    def _run(self) -> None:
        backoff = .5
        while not self._stop.is_set():
            with self._lock:
                staging = list(self.staging.items())
            for oid, path in staging:
                if self._stop.is_set():
                    break
                self.stage(oid, path)
            with self._lock:
                pending = [oid for oid, entry in self.entries.items() if entry['state'] == 'pending']
                retry = bool(self.staging)
            for oid in pending:
                if self._stop.is_set():
                    break
                try:
                    retry |= self.upload(oid) == 'retry'
                except Exception as error:
                    self.last_error = f'{type(error).__name__}: {error}'
                    log.exception('snapshot upload failed')
                    retry = True
            self._wake.wait(backoff if retry else 1)
            self._wake.clear()
            backoff = min(8, backoff * 2) if retry else .5

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name='snapshot-uploader', daemon=True)
        self._thread.start()

    def close(self, grace: float = 3) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread:
            self._thread.join(timeout=grace)

    def status(self) -> dict:
        with self._lock:
            return {'pending': len(self.staging) + sum(e['state'] == 'pending' for e in self.entries.values()),
                    'uploaded': sum(e['state'] == 'acked' for e in self.entries.values()),
                    'quarantined': sum(e['state'] == 'quarantined' for e in self.entries.values()),
                    'staging_failed': len(self.stage_errors),
                    'last_error': self.last_error}
