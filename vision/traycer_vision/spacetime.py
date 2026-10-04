"""Mirror tray observations into SpacetimeDB: journal first, then write-behind over HTTP.

    mirror = SpacetimeMirror(cfg, observer)   # reads cfg.spacetimedb, loads vision/.env, hooks observer.on_change
    mirror.hydrate()                          # before the pipeline starts: database ∪ journal -> observer.load()
    mirror.start()                            # worker thread
    mirror.status()                           # dict for /health
    mirror.start_service("Lunch")             # drain, open a new service, journal it (the caller clears the observer)
    mirror.close()

Every change of a TrayObservation (new tray, VLM rewrite, accept/reject) reaches the mirror through
observer.on_change(snapshot, rev). The callback fsyncs it to the JSONL journal; the worker posts the full snapshot to
the module's `upsert_observation` reducer:

    POST {url}/v1/database/{database}/call/{reducer}      body: ["<observation json>"]

The payload is the TrayObservation JSON plus rev, service_id, service_name, ts_ms and snapshot_url. The reducer
ignores a snapshot whose rev is not greater than the stored one, so retries, replays and the startup merge are
safe. Response classes (SpacetimeDB 2.10): 200 empty = ok; 400, or 530 whose body contains "traycer:invalid"
= quarantine (bad payload); other 530 = module bug, three tries then quarantine; 402/404/401/403 = hold the
backlog (configuration; the token is refreshed once for 401/403); connection errors, timeouts and other 5xx =
retry forever with backoff. One record is retried until it succeeds or is quarantined before the next one is
sent, so a status change never overtakes its insert.

Journal (`vision/.runtime/observations.jsonl`), one JSON object per line:
    {"kind": "service", "id": <ms>, "name": "Lunch", "started_ms": <ms>}
    {"kind": "obs", "id": "...", "rev": 1, "service_id": <ms>, "obs": {...payload...}}
    {"kind": "ack", "id": "...", "rev": 1}
    {"kind": "quarantine", "id": "...", "rev": 1, "status": 530, "body": "..."}
Startup merges database rows and journal records by rev (higher wins) and re-sends records without an ack.
Successful callback disk commits survive restart. Failed disk commits remain queued for retry and are reported.
"""
from __future__ import annotations

import json
import logging
import os
import queue
import threading
import time
from collections import OrderedDict
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from pydantic import ValidationError

from traycer_vision.config import PROJECT_DIR
from traycer_vision.schema import TrayObservation
from traycer_vision.vlm import load_dotenv
from traycer_vision.snapshots import SnapshotOutbox, sync_dir, durable_mkdir

log = logging.getLogger(__name__)

DEFAULTS: dict[str, Any] = {
    "enabled": True,
    "url": "http://127.0.0.1:3100",
    "database": "traycer",
    "reducer": "upsert_observation",
    "service_name": "Lunch",
    "timeout_seconds": 5.0,
    "startup_budget_seconds": 5.0,
    "token_file": ".runtime/spacetimedb_token",
    "journal": ".runtime/observations.jsonl",
    "snapshots_enabled": True,
    "snapshot_outbox": ".runtime/snapshot_outbox",
}
INVALID_MARKER = "traycer:invalid"   # the module's SenderError prefix for payloads it rejects
MODULE_FAILURE_TRIES = 3             # 530 without the marker: a module bug; give up after this many tries
BACKOFF_MIN_S, BACKOFF_MAX_S, SLICE_S = 0.5, 8.0, 0.25


def _section(cfg: Any, name: str) -> Mapping[str, Any]:
    sec = cfg.get(name) if isinstance(cfg, Mapping) else getattr(cfg, name, None)
    return sec if isinstance(sec, Mapping) else {}


def _path(p: str | os.PathLike[str]) -> Path:
    path = Path(p).expanduser()
    return path if path.is_absolute() else PROJECT_DIR / path


def now_ms() -> int:
    return int(time.time() * 1000)


def ts_to_ms(ts: str) -> int:
    try:
        return int(datetime.fromisoformat(ts).timestamp() * 1000)
    except (TypeError, ValueError):
        return 0


# ---------------------------------------------------------------------------
# HTTP helpers (also used by scripts/stdb_smoke.py and scripts/stdb_replay.py)
# ---------------------------------------------------------------------------


def auth_headers(token: str | None) -> dict[str, str]:
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def mint_token(client: httpx.Client, url: str) -> str:
    """POST /v1/identity: a server-issued identity and its token (no auth needed)."""
    r = client.post(f"{url}/v1/identity")
    r.raise_for_status()
    token = str(r.json().get("token") or "")
    if not token:
        raise RuntimeError("POST /v1/identity returned no token")
    return token


def call_reducer(client: httpx.Client, url: str, database: str, reducer: str, args: list[Any],
                 token: str | None = None) -> httpx.Response:
    """POST /v1/database/{db}/call/{reducer} with a JSON array of arguments. Does not raise on HTTP errors."""
    return client.post(f"{url}/v1/database/{database}/call/{reducer}", content=json.dumps(args),
                       headers=auth_headers(token))


def sql(client: httpx.Client, url: str, database: str, query: str, token: str | None = None) -> list[dict[str, Any]]:
    """POST /v1/database/{db}/sql; returns the first statement's rows as dicts keyed by column name.
    Result shape: [{"schema": {"elements": [{"name": {"some": "col"}, ...}]}, "rows": [[...], ...]}]."""
    r = client.post(f"{url}/v1/database/{database}/sql", content=query,
                    headers={**auth_headers(token), "Content-Type": "text/plain"})
    r.raise_for_status()
    stmts = r.json()
    if not stmts:
        return []
    stmt = stmts[0]
    names = [_unwrap_name(e.get("name"), i) for i, e in enumerate(stmt.get("schema", {}).get("elements", []))]
    return [dict(zip(names, row)) for row in stmt.get("rows", [])]


def _unwrap_name(name: Any, index: int) -> str:
    if isinstance(name, Mapping):           # SATS Option: {"some": "col"} | {"none": []}
        return str(name.get("some") or f"col{index}")
    return str(name) if name else f"col{index}"


def observation_payload(obs: TrayObservation, rev: int, service_id: int, service_name: str) -> dict[str, Any]:
    """The TrayObservation JSON plus the keys the module needs. Extra keys are ignored by Pydantic on reload."""
    d = obs.model_dump(mode="json")
    d["rev"] = int(rev)
    d["service_id"] = int(service_id)
    d["service_name"] = service_name
    d["ts_ms"] = ts_to_ms(obs.ts)
    d["snapshot_url"] = f"/observations/{obs.id}/snapshot.jpg"
    return d


# ---------------------------------------------------------------------------
# Journal
# ---------------------------------------------------------------------------


@dataclass
class Journal:
    records: dict[str, tuple[int, str]] = field(default_factory=dict)   # id -> (highest rev, payload json)
    acks: dict[str, int] = field(default_factory=dict)                  # id -> highest acked rev
    quarantined: dict[str, int] = field(default_factory=dict)           # id -> quarantined rev
    services: list[dict[str, Any]] = field(default_factory=list)        # in file order
    bad_lines: int = 0


def read_journal(path: Path) -> Journal:
    """Parse the journal; a truncated or corrupt line is skipped, never fatal."""
    j = Journal()
    if not path.is_file():
        return j
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                j.bad_lines += 1
                continue
            kind, oid = rec.get("kind"), rec.get("id")
            if kind == "obs" and isinstance(rec.get("obs"), dict) and oid:
                rev = int(rec.get("rev") or 0)
                if rev >= j.records.get(oid, (0, ""))[0]:
                    j.records[oid] = (rev, json.dumps(rec["obs"], separators=(",", ":")))
            elif kind == "ack" and oid:
                j.acks[oid] = max(int(rec.get("rev") or 0), j.acks.get(oid, 0))
            elif kind == "quarantine" and oid:
                j.quarantined[oid] = int(rec.get("rev") or 0)
            elif kind == "service" and rec.get("id"):
                j.services.append(rec)
    return j


# ---------------------------------------------------------------------------
# Mirror
# ---------------------------------------------------------------------------


class SpacetimeMirror:
    def __init__(self, cfg: Any, observer: Any, *, client: httpx.Client | None = None, dotenv: bool = True) -> None:
        if dotenv:
            load_dotenv()
        scfg = _section(cfg, "spacetimedb")
        get = lambda k: scfg.get(k, DEFAULTS[k])  # noqa: E731
        self.enabled = bool(get("enabled"))
        self.url = str(get("url")).rstrip("/")
        self.database = str(get("database"))
        self.reducer = str(get("reducer"))
        self.service_name = str(get("service_name"))
        self.timeout = float(get("timeout_seconds"))
        self.startup_budget = float(get("startup_budget_seconds"))
        self.token_file = _path(str(get("token_file")))
        self.journal_path = _path(str(get("journal")))
        self.observer = observer
        self._client = client or httpx.Client(timeout=self.timeout)
        self._token: str | None = os.environ.get("SPACETIMEDB_TOKEN") or self._read_token()
        self._auth_refreshed = False
        default_outbox = self.journal_path.parent / 'snapshot_outbox'
        self.snapshots = SnapshotOutbox(_path(str(scfg.get("snapshot_outbox", str(default_outbox)))),
            self.url, self.database, lambda: self._token) if self.enabled and bool(get("snapshots_enabled")) else None

        self.service_id = 0
        self.connected = False
        self.last_ok_ms = 0
        self.sent = 0
        self.failed = 0
        self.hydrated = 0
        self.last_error: str | None = None

        self._queue: queue.Queue[tuple[int, TrayObservation, dict[str, Any], bool]] = queue.Queue()
        self._journal_blocked = False
        self._lock = threading.Lock()                                  # pending, attempts, journal maps
        self._pending: OrderedDict[str, tuple[int, str]] = OrderedDict()  # id -> (rev, payload json), FIFO
        self._attempts: dict[str, int] = {}
        self._records: dict[str, tuple[int, str]] = {}
        self._acked: dict[str, int] = {}
        self._quarantined: dict[str, int] = {}
        self._journal_lock = threading.Lock()
        self._backoff = BACKOFF_MIN_S
        self._was_failing = False
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

        if self.enabled:
            hooks = getattr(observer, "on_change", None)
            if isinstance(hooks, list):
                hooks.append(self.on_change)
            else:
                log.warning("observer has no on_change list; SpacetimeDB mirror not attached")
            log.info("SpacetimeDB mirror: %s db=%s reducer=%s journal=%s", self.url, self.database, self.reducer,
                     self.journal_path)
        else:
            log.info("SpacetimeDB mirror disabled (spacetimedb.enabled=false); journal only at %s", self.journal_path)

    # -- hook (any thread; commits to disk, never waits on the network) ---------

    def on_change(self, obs: TrayObservation, rev: int) -> None:
        payload = observation_payload(obs, rev, self.service_id, self.service_name)
        committed = False
        try:
            self._journal({"kind": "obs", "id": obs.id, "rev": rev, "service_id": self.service_id, "obs": payload})
            committed = True
        except OSError:
            pass  # retain the stamped payload for a disk retry before any network send
        if self.snapshots:
            self.snapshots.stage(obs.id, obs.snapshot_path)
        self._queue.put((int(rev), obs, payload, committed))

    # -- lifecycle ---------------------------------------------------------

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="spacetime-mirror", daemon=True)
        self._thread.start()
        if self.snapshots:
            self.snapshots.start()

    def close(self, send_grace_s: float = 3.0) -> None:
        """Journal everything queued (always completes), then give the sender a short grace period.
        Whatever stays unsent remains unacknowledged in the journal and is re-sent on the next start."""
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=send_grace_s)
        self._drain(block_s=0.0)
        if self.snapshots:
            self.snapshots.close(send_grace_s)

    # -- startup -----------------------------------------------------------

    def hydrate(self) -> int:
        """Bounded by startup_budget_seconds. Loads the open service's rows from SpacetimeDB when reachable,
        merges the journal by rev (higher wins), fills the observer, re-enqueues unacknowledged records."""
        deadline = time.monotonic() + self.startup_budget
        journal = read_journal(self.journal_path)
        if journal.bad_lines:
            log.warning("journal %s: skipped %d unreadable line(s)", self.journal_path, journal.bad_lines)
        with self._lock:
            self._records, self._acked, self._quarantined = journal.records, journal.acks, journal.quarantined

        db_rows: dict[str, tuple[int, dict[str, Any]]] = {}
        if self.enabled:
            try:
                self._ensure_token()
                svc = self._open_service(deadline)
                self.service_id = int(svc["id"])
                self.service_name = str(svc.get("name") or self.service_name)
                for row in sql(self._client, self.url, self.database,
                               f"SELECT json FROM tray_observation WHERE service_id = {self.service_id}", self._token):
                    raw = row.get("json") or next(iter(row.values()), None)
                    try:
                        payload = json.loads(raw) if isinstance(raw, str) else None
                    except json.JSONDecodeError:
                        payload = None
                    if isinstance(payload, dict) and payload.get("id"):
                        db_rows[str(payload["id"])] = (int(payload.get("rev") or 1), payload)
                self.connected, self.last_error, self.last_ok_ms = True, None, now_ms()
            except Exception as e:  # unreachable, slow, or unexpected: never block the service
                self.connected = False
                self.last_error = f"{type(e).__name__}: {e}"
                log.warning("SpacetimeDB not reachable at startup (%s); hydrating from the journal", self.last_error)
        if self.service_id == 0 and journal.services:
            self.service_id = int(journal.services[-1]["id"])
            self.service_name = str(journal.services[-1].get("name") or self.service_name)

        merged: dict[str, tuple[int, dict[str, Any]]] = dict(db_rows)
        for oid, (rev, pj) in journal.records.items():
            try:
                payload = json.loads(pj)
            except json.JSONDecodeError:
                continue
            if int(payload.get("service_id") or 0) not in (0, self.service_id):
                continue  # another service's tray
            if oid not in merged or rev > merged[oid][0]:
                merged[oid] = (rev, payload)
        items: list[tuple[TrayObservation, int]] = []
        for oid, (rev, payload) in merged.items():
            try:
                items.append((TrayObservation.model_validate(payload), rev))
            except ValidationError as e:
                log.warning("skipping unreadable observation %s: %s", oid, e)
        self.hydrated = self.observer.load(items) if items else 0

        # Backfill local JPEGs even for acknowledged metadata and earlier services.
        # Persistent ack manifests keep this from retransmitting on every restart.
        if self.snapshots:
            for _, pj in journal.records.values():
                payload = json.loads(pj)
                self.snapshots.stage(payload['id'], payload.get('snapshot_path'))
            for _, payload in db_rows.values():
                self.snapshots.stage(payload['id'], payload.get('snapshot_path'))

        with self._lock:
            for oid, (rev, pj) in journal.records.items():
                if rev > self._acked.get(oid, 0) and self._quarantined.get(oid) != rev:
                    self._pending[oid] = (rev, pj)
            unsent = len(self._pending)
        log.info("hydrated %d observation(s) for service %s (%d from SpacetimeDB, %d unsent in journal)",
                 self.hydrated, self.service_id, len(db_rows), unsent)
        return self.hydrated

    def resubmit_vlm(self, worker: Any) -> int:
        """Hydrated observations never got their VLM result if the previous process died first: resubmit them."""
        n = 0
        on_emit = getattr(worker, "on_emit", None)
        if not callable(on_emit) or not getattr(worker, "enabled", False):
            return 0
        for o in self.observer.list():
            if o.source != "synthetic" and o.vlm is None and o.snapshot_path and Path(o.snapshot_path).is_file():
                on_emit(o)
                n += 1
        if n:
            log.info("resubmitted %d hydrated observation(s) to the VLM", n)
        return n

    # -- service -----------------------------------------------------------

    def start_service(self, name: str, drain_s: float = 3.0) -> int:
        """Open a new service: wait briefly for the backlog to flush, call start_service, journal it.
        If SpacetimeDB is unreachable the module creates the service from the stamped id when the first
        observation arrives; the previous service then stays open until connectivity returns."""
        deadline = time.monotonic() + drain_s
        while time.monotonic() < deadline:
            with self._lock:
                if not self._pending and self._queue.empty():
                    break
            time.sleep(0.05)
        new_id = now_ms()
        if self.enabled:
            try:
                self._ensure_token()
                r = call_reducer(self._client, self.url, self.database, "start_service", [new_id, name], self._token)
                if r.status_code // 100 != 2:
                    raise RuntimeError(f"start_service -> {r.status_code} {r.text[:200]}")
                self.connected, self.last_error, self.last_ok_ms = True, None, now_ms()
            except Exception as e:
                self.last_error = f"{type(e).__name__}: {e}"
                log.warning("start_service could not reach SpacetimeDB (%s); continuing locally", self.last_error)
        self.service_id, self.service_name = new_id, name
        self._journal({"kind": "service", "id": new_id, "name": name, "started_ms": new_id})
        return new_id

    def _open_service(self, deadline: float) -> dict[str, Any]:
        rows = sql(self._client, self.url, self.database, "SELECT * FROM service WHERE is_open = true", self._token)
        if rows:
            return rows[0]
        new_id = now_ms()
        r = call_reducer(self._client, self.url, self.database, "start_service", [new_id, self.service_name], self._token)
        if r.status_code // 100 != 2:
            raise RuntimeError(f"start_service -> {r.status_code} {r.text[:200]}")
        self._journal({"kind": "service", "id": new_id, "name": self.service_name, "started_ms": new_id})
        return {"id": new_id, "name": self.service_name}

    # -- worker ------------------------------------------------------------

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                with self._lock:
                    backlog = bool(self._pending)
                self._drain(block_s=0.0 if backlog else SLICE_S)  # never pause while records wait
                if self._journal_blocked:
                    self._stop.wait(SLICE_S)
                    continue
                with self._lock:
                    head = next(iter(self._pending.items()), None)
                if head is None:
                    continue
                oid, (rev, payload_json) = head
                outcome = self._send(oid, rev, payload_json)
                if outcome == "ok":
                    self._on_ok(oid, rev)
                elif outcome == "quarantine":
                    self._quarantine(oid, rev, self._last_status, self._last_body)
                else:  # hold | retry
                    self._was_failing = True
                    self._sleep_backoff()
            except Exception:  # never let the worker die
                log.exception("spacetime mirror iteration failed")
                self._sleep_backoff()

    def _drain(self, block_s: float) -> None:
        """Move queued changes into the journal and the pending map. Journaling never waits on the network."""
        first = True
        while True:
            try:
                rev, obs, payload, committed = self._queue.get(timeout=block_s if first else 0.0)
            except queue.Empty:
                return
            first = False
            if not committed:
                try:
                    self._journal({"kind": "obs", "id": obs.id, "rev": rev,
                                   "service_id": payload['service_id'], "obs": payload})
                except OSError:
                    self._queue.put((rev, obs, payload, False))
                    self._journal_blocked = True
                    return
            self._journal_blocked = False
            pj = json.dumps(payload, separators=(",", ":"))
            if self.snapshots:
                self.snapshots.stage(obs.id, obs.snapshot_path)
            with self._lock:
                self._records[obs.id] = (rev, pj)
                cur = self._pending.get(obs.id)
                if cur is None or rev >= cur[0]:
                    self._pending[obs.id] = (rev, pj)   # replacing keeps the original FIFO position
                    self._attempts.pop(obs.id, None)

    _last_status = 0
    _last_body = ""

    def _send(self, oid: str, rev: int, payload_json: str) -> str:
        """-> 'ok' | 'quarantine' | 'hold' | 'retry'. Only the worker thread calls this."""
        if not self.enabled:
            return "hold"
        try:
            self._ensure_token()
            r = call_reducer(self._client, self.url, self.database, self.reducer, [payload_json], self._token)
        except (httpx.HTTPError, OSError, RuntimeError) as e:
            self.connected = False
            self.last_error = f"{type(e).__name__}: {e}"
            return "retry"
        self._last_status, self._last_body = r.status_code, r.text[:500]
        code = r.status_code
        if 200 <= code < 300:
            return "ok"
        self.connected = True  # the server answered
        self.last_error = f"{self.reducer} -> {code}: {self._last_body[:160]}"
        if code == 400 or (code == 530 and INVALID_MARKER in self._last_body):
            return "quarantine"
        if code == 530:
            with self._lock:
                self._attempts[oid] = self._attempts.get(oid, 0) + 1
                tries = self._attempts[oid]
            return "quarantine" if tries >= MODULE_FAILURE_TRIES else "retry"
        if code in (401, 403):
            if not self._auth_refreshed:
                self._auth_refreshed = True
                self._token = None
                try:
                    self._ensure_token()
                except Exception as e:
                    self.last_error = f"token refresh failed: {e}"
                return "retry"
            return "hold"
        if code in (402, 404):
            return "hold"
        return "retry"

    def _on_ok(self, oid: str, rev: int) -> None:
        self.connected, self.last_error, self.last_ok_ms = True, None, now_ms()
        self._backoff = BACKOFF_MIN_S
        self._journal({"kind": "ack", "id": oid, "rev": rev})
        with self._lock:
            self._acked[oid] = max(rev, self._acked.get(oid, 0))
            self._attempts.pop(oid, None)
            cur = self._pending.get(oid)
            if cur is not None and cur[0] == rev:
                del self._pending[oid]
            self.sent += 1
        if self._was_failing:
            self._was_failing = False
            self._resync()

    def _quarantine(self, oid: str, rev: int, status: int, body: str) -> None:
        log.warning("quarantined observation %s rev %d: %s %s", oid, rev, status, body[:200])
        self._journal({"kind": "quarantine", "id": oid, "rev": rev, "status": status, "body": body[:500]})
        with self._lock:
            self._quarantined[oid] = rev
            self._attempts.pop(oid, None)
            cur = self._pending.get(oid)
            if cur is not None and cur[0] == rev:
                del self._pending[oid]
            self.failed += 1

    def _resync(self) -> None:
        """After an outage: make sure every journaled record without an ack is queued again."""
        with self._lock:
            n = 0
            for oid, (rev, pj) in self._records.items():
                if rev > self._acked.get(oid, 0) and self._quarantined.get(oid) != rev and oid not in self._pending:
                    self._pending[oid] = (rev, pj)
                    n += 1
        if n:
            log.info("resync after outage: %d record(s) re-queued", n)

    def _sleep_backoff(self) -> None:
        end = time.monotonic() + self._backoff
        while not self._stop.is_set() and time.monotonic() < end:
            self._drain(block_s=min(SLICE_S, max(0.0, end - time.monotonic())))
        self._backoff = min(BACKOFF_MAX_S, self._backoff * 2)

    # -- token / journal / status ------------------------------------------

    def _read_token(self) -> str | None:
        try:
            return self.token_file.read_text(encoding="utf-8").strip() or None
        except OSError:
            return None

    def _ensure_token(self) -> None:
        if self._token:
            return
        self._token = mint_token(self._client, self.url)
        try:
            self.token_file.parent.mkdir(parents=True, exist_ok=True)
            self.token_file.write_text(self._token, encoding="utf-8")
            os.chmod(self.token_file, 0o600)
        except OSError as e:
            log.warning("could not cache the SpacetimeDB token at %s: %s", self.token_file, e)

    def _journal(self, record: dict[str, Any]) -> None:
        record.setdefault("at_ms", now_ms())
        line = json.dumps(record, separators=(",", ":")) + "\n"
        with self._journal_lock:
            try:
                durable_mkdir(self.journal_path.parent)
                with open(self.journal_path, "a+b") as f:
                    # A crash can leave a torn final line. Start the next record on
                    # its own line so the reader can skip the fragment independently.
                    f.seek(0, os.SEEK_END)
                    if f.tell():
                        f.seek(-1, os.SEEK_END)
                        if f.read(1) != b'\n':
                            f.write(b'\n')
                    f.write(line.encode('utf-8'))
                    f.flush()
                    os.fsync(f.fileno())
                sync_dir(self.journal_path.parent)
            except OSError as e:
                log.error("journal append failed (%s): %s", self.journal_path, e)
                self.last_error = f'Journal commit failed: {e}'
                raise

    def status(self) -> dict[str, Any]:
        with self._lock:
            pending = len(self._pending)
        return {
            "enabled": self.enabled, "url": self.url, "database": self.database, "service_id": self.service_id,
            "service_name": self.service_name, "connected": self.connected, "last_ok_ms": self.last_ok_ms,
            "pending": pending + self._queue.qsize(), "sent": self.sent, "failed": self.failed,
            "hydrated": self.hydrated, "last_error": self.last_error,
            "snapshots": self.snapshots.status() if self.snapshots else {"enabled": False},
        }
