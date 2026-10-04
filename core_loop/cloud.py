"""Use the operator's existing logged-in CLI grant. Never return its token."""
import json
import subprocess

def query(database, sql, server='maincloud'):
    raw = subprocess.check_output(['spacetime', 'sql', database, sql, '--server', server, '--format', 'json', '--no-config'], text=True, timeout=25)
    result = json.loads(raw)[0]
    names = [e['name'].get('some') if isinstance(e['name'], dict) else e['name'] for e in result['schema']['elements']]
    return [dict(zip(names, row)) for row in result['rows']]

def camera_snapshot():
    services = query('traycer-camera', 'SELECT * FROM service')
    service = next((s for s in services if s['is_open'] and s['name'].lower() == 'lunch'), None)
    if not service: raise ValueError('No open Lunch service')
    rows = query('traycer-camera', f"SELECT * FROM tray_observation WHERE service_id = {int(service['id'])}")
    observations = []
    for row in rows:
        p = json.loads(row['json']); p.update(service_id=row['service_id'], rev=row['rev'], status=row['status'])
        observations.append(p)
    from .records import RUNTIME
    RUNTIME.mkdir(parents=True,exist_ok=True)
    temp = RUNTIME / 'camera-cache.json.tmp'
    temp.write_text(json.dumps(dict(service=service,observations=observations)))
    temp.replace(RUNTIME / 'camera-cache.json')
    return service, observations
