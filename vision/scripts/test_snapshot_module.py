"""Integration test against an isolated published snapshot-test database (never Maincloud).

spacetime publish snapshot-test --module-path vision/spacetimedb --server http://127.0.0.1:3101 --yes=remote,skip-login
vision/.venv/bin/python vision/scripts/test_snapshot_module.py
"""
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from traycer_vision.spacetime import call_reducer, sql, observation_payload
from traycer_vision.schema import TrayObservation


def run():
    url, db = 'http://127.0.0.1:3101', 'snapshot-test'
    client = httpx.Client(timeout=10)
    writer = client.post(url + '/v1/identity').json()
    reader = client.post(url + '/v1/identity').json()
    grant = {'id': 0, 'scheduled_at': {'Time': [0]}, 'identity': ['0x' + writer['identity']], 'enabled': True}
    call = lambda name, args, token=writer['token']: call_reducer(client, url, db, name, args, token)
    assert call('set_snapshot_writer', [grant], reader['token']).status_code == 404  # private function hidden
    cli = str(Path.home() / '.local/bin/spacetime')
    subprocess.run([cli, 'call', db, 'set_snapshot_writer', json.dumps(grant), '--server', url, '--no-config'], check=True)
    jpeg = b'\xff\xd8integration-buffer\xff\xd9'
    digest = hashlib.sha256(jpeg).hexdigest()
    oid = 'integration-' + writer['identity'][-12:]
    args = [oid, digest, jpeg.hex()]
    assert call('upload_snapshot', args, reader['token']).status_code == 530
    assert 'observation_pending' in call('upload_snapshot', args).text
    service_id = time.time_ns() // 1000000
    assert call('start_service', [service_id, 'Snapshot test']).is_success
    obs = TrayObservation(id=oid, tray_track_id=None, frame_id=1, bbox=[0, 0, 1, 1], foods=[])
    assert call('upsert_observation', [json.dumps(observation_payload(obs, 1, service_id, 'Test'))]).is_success
    assert call('upload_snapshot', args).is_success
    assert call('upload_snapshot', args).is_success
    photos = sql(client, url, db, f"SELECT * FROM tray_snapshot WHERE observation_id = '{oid}'", reader['token'])
    assert len(photos) == 1 and bytes.fromhex(photos[0]['jpeg']) == jpeg
    assert photos[0]['byte_size'] == len(jpeg) and photos[0]['mime_type'] == 'image/jpeg' and photos[0]['service_id'] == service_id
    first_ms = photos[0]['uploaded_ms']
    obs.status = 'accepted'
    assert call('upsert_observation', [json.dumps(observation_payload(obs, 2, service_id, 'Test'))]).is_success
    assert sql(client, url, db, f"SELECT uploaded_ms FROM tray_snapshot WHERE observation_id = '{oid}'", reader['token'])[0]['uploaded_ms'] == first_ms
    assert 'immutable' in call('upload_snapshot', [oid, digest, 'ffd800ffd9']).text
    assert 'traycer:invalid' in call('upload_snapshot', [oid, digest, '0000']).text
    assert 'traycer:invalid' in call('upload_snapshot', [oid, digest, ('ff' * (256 * 1024 + 1))]).text
    assert call('purge_service_snapshots', [service_id], reader['token']).status_code == 530
    assert 'close service' in call('purge_service_snapshots', [service_id]).text
    assert call('end_service', []).is_success
    assert call('purge_service_snapshots', [service_id]).is_success
    assert 'purged' in call('upload_snapshot', args).text  # delayed offline retry cannot undo retention
    assert not sql(client, url, db, f"SELECT jpeg FROM tray_snapshot WHERE observation_id = '{oid}'", reader['token'])
    grant['enabled'] = False
    subprocess.run([cli, 'call', db, 'set_snapshot_writer', json.dumps(grant), '--server', url, '--no-config'], check=True)
    assert 'unauthorized' in call('upload_snapshot', args).text
    print('PASS: owner-only grants, writer auth/revocation, buffer wire encoding, public reads, pending observation, idempotency, immutability, caps, independent revisions, retention')


if __name__ == '__main__':
    run()
