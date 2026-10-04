"""Offline crash/retry tests for JPEG uploads. Run with the vision Python environment."""
import json
import sys
import tempfile
from unittest.mock import patch
from pathlib import Path
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from traycer_vision.snapshots import SnapshotOutbox, MAX_JPEG_BYTES
from traycer_vision import snapshots
from traycer_vision.spacetime import SpacetimeMirror, read_journal
from traycer_vision.schema import TrayObservation

JPEG = b'\xff\xd8camera-buffer\xff\xd9'


def run():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        original = root / 'original.jpg'
        original.write_bytes(JPEG)
        calls, answers = [], [503, 'lost', 200]

        def server(request):
            calls.append(json.loads(request.content))
            answer = answers.pop(0) if answers else 200
            if answer == 'lost':
                raise httpx.ReadTimeout('commit succeeded but acknowledgement lost', request=request)
            return httpx.Response(answer)

        client = httpx.Client(transport=httpx.MockTransport(server))
        make = lambda: SnapshotOutbox(root / 'outbox', 'http://test', 'test', lambda: 'camera-token', client=client)
        outbox = make()
        outbox.stage('../opaque-id', str(original))
        assert outbox.status()['pending'] == 1
        original.unlink()  # The outbox owns durable bytes independently of the original.
        outbox = make()    # Simulate crash/restart before first HTTP attempt.
        assert outbox.upload('../opaque-id') == 'retry'
        assert outbox.upload('../opaque-id') == 'retry'
        outbox = make()    # Simulate crash after a commit whose ack was lost.
        assert outbox.upload('../opaque-id') == 'acked'
        assert len(calls) == 3 and calls[0] == calls[1] == calls[2]
        assert bytes.fromhex(calls[0][2]) == JPEG
        assert not list(outbox.root.glob('*/snapshot.jpg'))
        outbox = make()
        outbox.stage('../opaque-id', 'missing.jpg')
        assert outbox.upload('../opaque-id') == 'acked' and len(calls) == 3
        assert outbox.status()['uploaded'] == 1

        original.write_bytes(JPEG)
        unauthorized = SnapshotOutbox(root / 'auth', 'http://test', 'test', lambda: 'ungranted',
            client=httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(530, text='traycer:snapshot:unauthorized'))))
        unauthorized.stage('auth', str(original))
        assert unauthorized.upload('auth') == 'retry' and unauthorized.status()['pending'] == 1
        assert (unauthorized.root / unauthorized.key('auth') / 'snapshot.jpg').read_bytes() == JPEG

        corrupt = make()
        corrupt.stage('corrupt', str(original))
        (corrupt.root / corrupt.key('corrupt') / 'snapshot.jpg').write_bytes(b'broken')
        assert corrupt.upload('corrupt') == 'quarantined'
        assert make().status()['quarantined'] == 1
        original.write_bytes(b'\xff\xd8' + b'x' * MAX_JPEG_BYTES + b'\xff\xd9')
        corrupt.stage('too-large', str(original))
        assert corrupt.entries['too-large']['state'] == 'quarantined' and '256 KiB' in corrupt.last_error
        assert make().entries['too-large']['state'] == 'quarantined'

        original.write_bytes(JPEG)
        original_sync = snapshots.sync_dir
        def fail_parent(path):
            if path == corrupt.root:
                raise OSError('transient parent fsync failure')
            original_sync(path)
        with patch.object(snapshots, 'sync_dir', fail_parent):
            corrupt.stage('rename-then-fail', str(original))
        assert corrupt.status()['staging_failed'] == 1 and 'rename-then-fail' in corrupt.staging
        corrupt.stage('rename-then-fail', str(original))
        assert corrupt.status()['staging_failed'] == 0
        assert corrupt.upload('rename-then-fail') == 'acked'

        # Missing source/disk error stays queued and the background worker retries
        # after recovery without needing a metadata revision or process restart.
        absent = root / 'later.jpg'
        corrupt.stage('disk-recovery', str(absent))
        assert corrupt.status()['staging_failed'] == 1 and 'disk-recovery' in corrupt.staging
        absent.write_bytes(JPEG)
        corrupt.start()
        import time
        deadline = time.monotonic() + 3
        while 'disk-recovery' not in corrupt.entries or corrupt.entries['disk-recovery']['state'] != 'acked':
            assert time.monotonic() < deadline
            time.sleep(.01)
        corrupt.close()
        assert corrupt.status()['staging_failed'] == 0

        # A staged/acknowledged photo never blocks the independently journaled metadata.
        original.write_bytes(JPEG)
        class Observer:
            on_change = []
            def load(self, items): return len(items)
        mirror = SpacetimeMirror({'spacetimedb': {'url': 'http://test', 'database': 'test',
            'journal': str(root / 'observations.jsonl'), 'token_file': str(root / 'token'),
            'snapshot_outbox': str(root / 'mirror-photos')}}, Observer(), client=client, dotenv=False)
        mirror.service_id = 123
        obs = TrayObservation(id='new', tray_track_id=None, frame_id=1, bbox=[0, 0, 1, 1], foods=[], snapshot_path=str(original))
        mirror.on_change(obs, 1)
        assert read_journal(mirror.journal_path).records['new'][0] == 1
        assert mirror.snapshots.status()['pending'] == 1
        # Service stamps are captured at callback time, even if reset precedes draining.
        mirror.service_id = 456
        mirror._drain(0)
        assert json.loads(mirror._pending['new'][1])['service_id'] == 123
        mirror._token = 'camera-token'
        assert mirror._send('new', 1, mirror._pending['new'][1]) == 'ok'
        mirror._on_ok('new', 1)
        assert mirror.status()['pending'] == 0 and mirror.snapshots.status()['pending'] == 1

        with patch.object(mirror, '_journal', side_effect=OSError('disk temporarily unavailable')):
            mirror.on_change(obs, 2)
            mirror._drain(0)
            assert mirror.status()['pending'] == 1 and mirror._journal_blocked
            assert not mirror._pending  # no metadata send before a successful disk commit
        mirror._drain(0)
        assert not mirror._journal_blocked and read_journal(mirror.journal_path).records['new'][0] == 2

        with mirror.journal_path.open('ab') as stream:
            stream.write(b'{"kind":"obs","id":"crash-tail","obs":')
        obs.id = 'after-torn-tail'
        mirror.on_change(obs, 1)
        recovered = read_journal(mirror.journal_path)
        assert recovered.bad_lines == 1 and recovered.records['after-torn-tail'][0] == 1

        # Explicitly shared base paths still isolate acknowledgements by destination.
        other = SnapshotOutbox(root / 'outbox', 'http://another-server', 'other-db', lambda: 'token', client=client)
        assert other.root != outbox.root and not other.entries
        other.stage('../opaque-id', str(original))
        assert other.status()['pending'] == 1  # original destination's ack cannot suppress this upload

        # Startup discovers photos even for previously acknowledged metadata.
        mirror2 = SpacetimeMirror({'spacetimedb': {'enabled': True, 'startup_budget_seconds': .01,
            'journal': str(root / 'observations.jsonl'), 'token_file': str(root / 'token'),
            'snapshot_outbox': str(root / 'backfill')}}, Observer(),
            client=httpx.Client(transport=httpx.MockTransport(lambda request: (_ for _ in ()).throw(httpx.ConnectError('offline')))), dotenv=False)
        mirror2.hydrate()
        assert mirror2.snapshots.status()['pending'] == 2
        assert 'after-torn-tail' in mirror2._pending
    print('PASS: durable staging, restart, lost ack, immutable replay, size cap, checksum, auth hold, independent metadata, backfill')


if __name__ == '__main__':
    run()
