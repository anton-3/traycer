"""Offline generator, importer retry/collision/idempotency, hydration, thumbnail checks."""
from __future__ import annotations
import json
import sys
from pathlib import Path
import httpx
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from traycer_vision.config import load_config
from traycer_vision.demo_seed import generate, import_records, neutral_thumbnail
from traycer_vision.quantity import box_area, level_for
from traycer_vision.schema import TrayObservation
from traycer_vision.observations import TrayObserver


def fixture():
    return {'service': {'id': 1000, 'started_ms': 1000, 'name': 'Lunch'}, 'observations': [
        {'id': 'original', 'rev': 1, 'service_id': 1000, 'ts_ms': 6000000, 'status': 'accepted',
         'ts': '1970-01-01T01:40:00+00:00', 'foods': [{'display': 'pizza', 'leftover_frac': .5, 'est_mass_g': 70}]}]}


def test_generator():
    cfg = load_config(ROOT / 'config.yaml')
    reference = fixture()
    records = generate(reference, cfg)
    assert records == generate(reference, cfg)
    assert len(records) == 200 and len({o['id'] for o in records}) == 200
    assert sum(not o['foods'] for o in records) == 20
    assert any(len(o['foods']) == 4 for o in records)
    assert any(len(o['foods']) == 1 for o in records)
    observations = []
    for record in records:
        o = TrayObservation.model_validate(record)
        assert o.source == 'synthetic' and o.reviewed_by == 'system' and o.vlm is None
        assert o.provenance == record['provenance']
        assert 600000 <= record['ts_ms'] <= 6000000
        for f in o.foods:
            assert f.display in ('pizza', 'rice', 'salad', 'hot dog')
            assert abs(f.est_mass_g - f.leftover_frac * cfg['quantity']['full_portion_grams'][f.display]) < 1e-6
            assert f.leftover_level == level_for(f.leftover_frac, cfg)
            assert f.area_frac == box_area(f.bbox)
            assert abs(f.container_area_ratio - f.area_frac / box_area(o.bbox)) < 1e-9
            assert o.bbox[0] <= f.bbox[0] < f.bbox[2] <= o.bbox[2]
            assert o.bbox[1] <= f.bbox[1] < f.bbox[3] <= o.bbox[3]
        observations.append((o, record['rev']))
    observer = TrayObserver(cfg)
    observer.load(observations)
    assert len(observer.list()) == 200
    assert all(o.provenance and o.vlm is None for o in observer.list())
    import asyncio
    from traycer_vision.server import app
    from types import SimpleNamespace
    previous = getattr(app.state, 'svc', None)
    app.state.svc = SimpleNamespace(observer=observer)
    try:
        async def check_endpoint():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await client.get(f"/observations/{records[0]['id']}/snapshot.jpg")
                assert response.status_code == 200 and response.headers['content-type'] == 'image/jpeg'
                assert response.content == neutral_thumbnail()
        asyncio.run(check_endpoint())
    finally:
        app.state.svc = previous
    import cv2
    import numpy as np
    assert cv2.imdecode(np.frombuffer(neutral_thumbnail(), np.uint8), cv2.IMREAD_COLOR).shape == (240, 360, 3)


class Server:
    def __init__(self):
        self.rows = {'original': fixture()['observations'][0]}
        self.calls = 0
        self.fail_once = True

    def respond(self, req):
        if '/call/' in req.url.path:
            self.calls += 1
            if self.fail_once:
                self.fail_once = False
                return httpx.Response(503)
            o = json.loads(json.loads(req.content)[0])
            if o['id'] not in self.rows:
                self.rows[o['id']] = o
            return httpx.Response(200)
        query = req.content.decode()
        if 'FROM tray_observation' in query:
            columns, rows = ['json'], [[json.dumps(o)] for o in self.rows.values()]
        elif 'FROM impact_factor' in query:
            columns, rows = ['food', 'portion_g'], [['default', 120]]
        elif 'FROM food_item' in query:
            columns, rows = ['observation_id'], [[o['id']] for o in self.rows.values() for f in o['foods']]
        else:
            columns, rows = ['grams'], [[sum(f['est_mass_g'] for o in self.rows.values() for f in o['foods'])]]
        return httpx.Response(200, json=[{'schema': {'elements': [{'name': {'some': c}} for c in columns]}, 'rows': rows}])


def test_import():
    records = generate(fixture(), load_config(ROOT / 'config.yaml'))
    server = Server()
    client = httpx.Client(transport=httpx.MockTransport(server.respond))
    result = import_records(client, 'https://test', 'camera', None, records)
    assert result['imported'] == 200 and len(server.rows) == 201
    assert server.rows['original'] == fixture()['observations'][0]
    calls = server.calls
    again = import_records(client, 'https://test', 'camera', None, records)
    assert again['imported'] == 0 and server.calls == calls
    server.rows[records[0]['id']] = {'id': records[0]['id'], 'unrelated': True}
    try:
        import_records(client, 'https://test', 'camera', None, records)
    except ValueError as e:
        assert 'collision' in str(e)
    else:
        raise AssertionError('Must reject unrelated collision')
    assert server.calls == calls


if __name__ == '__main__':
    test_generator()
    test_import()
    print('demo seed checks passed')
