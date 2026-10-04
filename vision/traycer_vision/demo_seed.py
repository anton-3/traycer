"""Deterministic additional camera observations; imports never mutate unrelated IDs."""
from __future__ import annotations

import hashlib
import json
import math
import random
import statistics
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any

import httpx
from traycer_vision.quantity import box_area, level_for
from traycer_vision.schema import FoodItem, TrayObservation
from traycer_vision.spacetime import call_reducer, observation_payload, sql

FOODS = ('pizza', 'rice', 'salad', 'hot dog')
ASSUMPTIONS = {'rice': 'accompanying scoop; variable appetite', 'salad': 'accompanying side; variable appetite',
               'hot dog': 'alternative main; variable appetite'}


def digest(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def camera_reference(client: httpx.Client, url: str, database: str, token: str | None) -> dict:
    services = sql(client, url, database, 'SELECT * FROM service WHERE is_open = true', token)
    lunches = [s for s in services if str(s.get('name', '')).lower() == 'lunch']
    if len(lunches) != 1:
        raise ValueError('Expected exactly one existing open Lunch service; refusing to create/reset a service')
    service = lunches[0]
    rows = sql(client, url, database,
               f"SELECT json FROM tray_observation WHERE service_id = {int(service['id'])}", token)
    observations = [json.loads(r['json']) for r in rows]
    accepted = [o for o in observations if o.get('status') == 'accepted']
    if not accepted:
        raise ValueError('No accepted observations in open Lunch service')
    return {'service': service, 'observations': accepted, 'captured_at': datetime.now(timezone.utc).isoformat()}


def generate(reference: dict, cfg: dict, seed: int = 42, batch: str | None = None) -> list[dict]:
    service = reference['service']
    accepted = [o for o in reference['observations'] if o.get('status') == 'accepted']
    if not accepted:
        raise ValueError('Reference requires accepted observations')
    end = max(int(o.get('ts_ms') or datetime.fromisoformat(o['ts']).timestamp() * 1000) for o in accepted)
    if end > int(datetime.now(timezone.utc).timestamp() * 1000):
        raise ValueError('Latest reference capture is in the future')
    start = max(end - 90 * 60 * 1000, int(service.get('started_ms', service['id'])))
    if start > end:
        raise ValueError('Reference captures precede service start')
    batch = batch or f"demo-{service['id']}-{seed}"
    if not batch or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_' for c in batch):
        raise ValueError('Batch must contain only letters, digits, hyphens, underscores')
    portions = cfg['quantity']['full_portion_grams']
    pizza = [f for o in accepted for f in o.get('foods', [])
             if str(f.get('display', f.get('cls', ''))).lower() == 'pizza' and f.get('leftover_frac') is not None]
    pizza_mean = statistics.mean(float(f['leftover_frac']) for f in pizza) if pizza else .35
    masses = [float(f['est_mass_g']) for f in pizza if f.get('est_mass_g') is not None]
    rounding = 5 if masses and all(m % 5 == 0 for m in masses) else 1
    rng = random.Random(seed)
    empty_indexes = set(rng.sample(range(200), 20))
    result = []
    for i in range(200):
        # Shared appetite induces correlation, while no distribution depends on future recommendations.
        mode = rng.choices([.05, .38, .85], [45, 40, 15])[0]
        appetite = max(0, min(1, rng.gauss(mode, .09)))
        selected = []
        if i not in empty_indexes:
            selected = [rng.choice(['pizza', 'hot dog'])]
            if rng.random() < .12:
                selected.append('hot dog' if selected[0] == 'pizza' else 'pizza')
            for side in ['rice', 'salad']:
                if rng.random() < .65:
                    selected.append(side)
        anchor = rng.choice(['tray', 'tray', 'tray', 'plate', 'bowl'])
        x, y = rng.uniform(.02, .10), rng.uniform(.02, .10)
        bbox = [round(x, 6), round(y, 6), round(rng.uniform(.88, .98), 6), round(rng.uniform(.88, .98), 6)]
        foods = []
        for j, name in enumerate(selected):
            shift = {'pizza': max(-.15, min(.15, pizza_mean - .35)), 'rice': .02, 'salad': .10, 'hot dog': -.03}[name]
            frac = max(.01, min(1, rng.gauss(appetite + shift, .11)))
            portion = float(portions[name])
            mass = max(1, min(portion, round(frac * portion / rounding) * rounding))
            frac = mass / portion
            # Four disjoint cells inside the actual anchor, varied within each cell.
            cx = bbox[0] + (j % 2) * (bbox[2] - bbox[0]) / 2
            cy = bbox[1] + (j // 2) * (bbox[3] - bbox[1]) / 2
            width = (bbox[2] - bbox[0]) * rng.uniform(.17, .36)
            height = (bbox[3] - bbox[1]) * rng.uniform(.15, .36)
            b = [round(cx + .025, 6), round(cy + .025, 6), round(cx + .025 + width, 6), round(cy + .025 + height, 6)]
            area = box_area(b)
            foods.append(FoodItem(cls=name, display=name, conf=1, track_id=1000000 + i * 5 + j + 1,
                                  bbox=b, area_frac=area, container_cls=anchor,
                                  container_area_ratio=area / box_area(bbox), leftover_frac=frac,
                                  leftover_level=level_for(frac, cfg), est_mass_g=mass, method='synthetic'))
        ts_ms = start + round((end - start) * i / 199)
        obs = TrayObservation(id=f'{batch}-{i + 1:04d}', tray_track_id=1000000 + i * 5,
                              frame_id=1000000 + i, ts=datetime.fromtimestamp(ts_ms / 1000, timezone.utc).isoformat(timespec='milliseconds'),
                              camera_id='demo-seed', source='synthetic', bbox=bbox, anchor=anchor, foods=foods,
                              status='accepted', reviewed_by='system', review_reason='Approved deterministic demo batch',
                              provenance={'batch': batch, 'seed': seed, 'ordinal': i + 1, 'reference_hash': digest(reference['observations']),
                                          'assumptions': ASSUMPTIONS, 'pizza_reference_count': len(pizza)})
        result.append(observation_payload(obs, 1, int(service['id']), service.get('name', 'Lunch')))
    return result


def import_records(client: httpx.Client, url: str, database: str, token: str | None,
                   records: list[dict], concurrency: int = 4) -> dict:
    if len(records) != 200 or len({o['id'] for o in records}) != 200:
        raise ValueError('Import requires exactly 200 distinct records')
    # Check the entire DB, not merely the selected service, before any write.
    def read_all():
        return {o['id']: o for r in sql(client, url, database, 'SELECT json FROM tray_observation', token)
                for o in [json.loads(r['json'])]}
    before = read_all()
    for o in records:
        if o['id'] in before and digest(before[o['id']]) != digest(o):
            raise ValueError(f"Unrelated or changed ID collision: {o['id']}")
    pending = [o for o in records if o['id'] not in before]
    def send(o):
        for attempt in range(5):
            try:
                r = call_reducer(client, url, database, 'upsert_observation', [json.dumps(o, separators=(',', ':'))], token)
                if 200 <= r.status_code < 300:
                    return
                if r.status_code not in (408, 429, 500, 502, 503, 504, 530) or 'traycer:invalid' in r.text:
                    r.raise_for_status()
            except (httpx.TransportError, httpx.TimeoutException):
                pass
            if attempt < 4:
                time.sleep(min(4, .25 * 2 ** attempt))
        raise RuntimeError(f"Import failed after bounded retries: {o['id']}")
    with ThreadPoolExecutor(max_workers=max(1, min(8, concurrency))) as pool:
        list(pool.map(send, pending))
    after = read_all()
    if any(o['id'] not in after or digest(after[o['id']]) != digest(o) for o in records):
        raise RuntimeError('Imported ID/payload verification failed')
    if any(digest(after.get(oid)) != digest(o) for oid, o in before.items()):
        raise RuntimeError('Existing observation changed during import; investigate concurrent changes')
    service_id = int(records[0]['service_id'])
    service_observations = [o for o in after.values() if int(o.get('service_id', 0)) == service_id and o.get('status') in ('accepted', 'pending')]
    factors = {r['food']: float(r['portion_g']) for r in sql(client, url, database, 'SELECT * FROM impact_factor', token)}
    def grams(f):
        if f.get('est_mass_g') is not None:
            return max(0, float(f['est_mass_g']))
        frac = f.get('leftover_frac')
        if frac is None:
            frac = {'none': .05, 'some': .25, 'most': .6, 'full': .9}.get(f.get('leftover_level'), 0)
        return float(frac) * factors.get(str(f.get('display') or f.get('cls') or 'other').lower(), factors.get('default', 120))
    expected = sum(grams(f) for o in service_observations for f in o.get('foods', []))
    # Reducer aggregate must equal independent accepted+pending aggregation.
    rows = sql(client, url, database, f'SELECT * FROM service_total WHERE service_id = {service_id}', token)
    if not rows:
        raise RuntimeError('No service_totals available after import')
    totals = rows[0]
    actual = totals.get('grams')
    if actual is None:
        raise RuntimeError(f'Unknown service total mass column: {list(totals)}')
    if not math.isclose(float(actual), expected, abs_tol=.01):
        raise RuntimeError(f'Aggregate verification failed: {actual} != {expected}')
    food_rows = sql(client, url, database, f'SELECT * FROM food_item WHERE service_id = {service_id}', token)
    generated_ids = {o['id'] for o in records}
    generated_rows = [r for r in food_rows if r['observation_id'] in generated_ids]
    if len(generated_rows) != sum(len(o['foods']) for o in records):
        raise RuntimeError('Generated food-row count mismatch or duplicate rows')
    return {'imported': len(pending), 'skipped_matching': 200 - len(pending), 'verified_ids': [o['id'] for o in records],
            'service_leftover_g': expected, 'record_hash': digest(records)}


@lru_cache(maxsize=1)
def neutral_thumbnail() -> bytes:
    """One neutral empty tray diagram, shared by all generated records."""
    import cv2
    import numpy as np
    image = np.full((240, 360, 3), (231, 233, 235), dtype=np.uint8)
    cv2.rectangle(image, (25, 25), (335, 215), (160, 164, 168), 8)
    cv2.rectangle(image, (42, 42), (318, 198), (205, 208, 211), -1)
    cv2.line(image, (220, 45), (220, 195), (180, 183, 186), 3)
    cv2.line(image, (223, 120), (315, 120), (180, 183, 186), 3)
    ok, encoded = cv2.imencode('.jpg', image)
    if not ok:
        raise RuntimeError('Could not encode neutral tray thumbnail')
    return encoded.tobytes()
