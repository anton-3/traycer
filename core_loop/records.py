from __future__ import annotations
import hashlib
import json
import math
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

BASELINE = {'pizza': 140, 'rice': 180, 'salad': 90, 'hot_dog': 120}
INGREDIENTS = {'pizza': ['dough', 'tomato sauce', 'cheese'], 'rice': ['rice', 'cooking water', 'basic seasoning'], 'salad': ['leafy greens', 'vegetables', 'dressing ingredients'], 'hot_dog': ['sausage', 'bun', 'condiments'], 'pantry': ['water', 'salt', 'pepper', 'cooking oil']}
ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / '.runtime/core-loop'

def now():
    return datetime.now(timezone.utc).isoformat()

def canonical(name):
    key = str(name).strip().lower().replace(' ', '_')
    return 'hot_dog' if key == 'hotdog' else key

def evidence(observations, service_id, portions=None):
    portions = portions or BASELINE
    counts = dict(accepted=0, pending=0, excluded=0, eligible=0)
    totals = {k: dict(grams=0, trays=0, halfOrMore=0) for k in BASELINE}
    included = []
    for o in observations:
        if str(o.get('service_id')) != str(service_id):
            continue
        status = o.get('status')
        if status != 'accepted':
            counts['pending' if status == 'pending' else 'excluded'] += 1
            continue
        counts['accepted'] += 1
        foods = o.get('foods', [])
        eligible = [f for f in foods if canonical(f.get('display', f.get('cls', f.get('food_name', f.get('name', f.get('food_id', '')))))) in BASELINE]
        if foods and not eligible:
            counts['excluded'] += 1
            continue
        counts['eligible'] += 1
        included.append(o)
        masses = {}
        for f in eligible:
            key = canonical(f.get('display', f.get('cls', f.get('food_name', f.get('name', f.get('food_id', ''))))))
            grams = f.get('est_mass_g', f.get('estimated_mass_g', f.get('mass_g', f.get('grams', 0)))) or 0
            if not isinstance(grams, (int, float)) or not math.isfinite(grams) or grams < 0:
                raise ValueError('Invalid evidence mass')
            masses[key] = masses.get(key, 0) + grams
        for key, grams in masses.items():
            t = totals[key]; t['grams'] += grams; t['trays'] += 1; t['halfOrMore'] += int(grams >= portions[key] / 2)
    if not counts['eligible']:
        raise ValueError('No accepted eligible trays')
    for t in totals.values():
        t['gramsPerTray'] = t['grams'] / counts['eligible']
        t['halfOrMoreShare'] = t['halfOrMore'] / counts['eligible']
    return dict(serviceId=str(service_id), observations=included, counts=counts, totals=totals, referencePortions=portions, gramsPerTray=sum(t['grams'] for t in totals.values()) / counts['eligible'], inclusionRules='accepted; eligible mixed and empty trays; unsupported grams and unsupported-only trays excluded', capturedAt=now())

def validate_recommendation(r):
    if r.get('ingredientAssumptions') != INGREDIENTS:
        raise ValueError('Persist the explicit planning ingredient assumptions')
    if not r.get('explanation') or not r.get('reusePolicy') or 'unserved' not in r['reusePolicy'].lower():
        raise ValueError('Explain change and reuse of unserved kitchen ingredients')
    menu = r.get('menu')
    if not isinstance(menu, list) or not 1 <= len(menu) <= 6:
        raise ValueError('One to six complete dishes required')
    ids = set()
    for dish in menu:
        key = dish.get('id', '')
        if not re.fullmatch(r'[a-z][a-z0-9_\-]{0,31}', key) or key in ids:
            raise ValueError('Invalid/duplicate menu ID')
        ids.add(key)
        if not isinstance(dish.get('displayName'), str) or not 1 <= len(dish['displayName']) <= 24 or not dish.get('name') or not dish.get('description'):
            raise ValueError('Name, short display label and description required')
        if type(dish.get('maxGrams')) is not int or dish['maxGrams'] <= 0 or type(dish.get('servings')) is not int or dish['servings'] <= 0:
            raise ValueError('Positive integer portions and servings required')
        if not isinstance(dish.get('tags'), list) or any(not isinstance(t, str) for t in dish['tags']):
            raise ValueError('Dietary tags required')
        originals = dish.get('originalFoodIds')
        if not isinstance(originals, list) or not originals or any(f not in BASELINE for f in originals) or dish.get('preferenceKey') not in originals:
            raise ValueError('Valid original ingredient and primary preference mappings required')
        if not dish.get('steps') or any(not isinstance(s, str) or not s for s in dish['steps']):
            raise ValueError('Practical recipe steps required')
        if not dish.get('ingredients'):
            raise ValueError('Ingredient quantities required')
        for i in dish['ingredients']:
            if not i.get('name') or i.get('unit') not in ('g', 'ml', 'count') or not isinstance(i.get('quantity'), (int, float)) or not math.isfinite(i['quantity']) or i['quantity'] <= 0 or type(i.get('addition')) is not bool:
                raise ValueError('Each ingredient needs quantity, unit and explicit addition flag')
        if not isinstance(dish.get('yieldGrams'), (int, float)) or not math.isfinite(dish['yieldGrams']) or dish['yieldGrams'] < dish['maxGrams'] * dish['servings']:
            raise ValueError('Recipe yield must cover all proposed portions')
        if key in BASELINE and key not in originals:
            raise ValueError('Retained dish ID must map to itself')
    mappings = r.get('mappings', {})
    if set(mappings) != set(BASELINE) or any(not v or any(i not in ids for i in v) for v in mappings.values()):
        raise ValueError('Complete baseline-to-candidate mappings required')
    for key, targets in mappings.items():
        if any(key not in next(d['originalFoodIds'] for d in menu if d['id'] == target) for target in targets):
            raise ValueError('Mapping must agree with ingredient origins')
    return r

def comparison(runs):
    means = []
    for run in runs:
        m = run['metrics']; count = m.get('completedReturns', {}).get('trays', 0)
        if run.get('status') != 'stopped' or m['entered'] != 40 or m['exited'] != 40 or count != 40:
            raise ValueError('Incomplete or timed-out runs cannot receive a verdict')
        means.append(sum(v['waste'] for v in m['completedReturns']['byFood'].values()) / count)
    baseline, repeat, candidate = means
    noise = abs(baseline - repeat); reduction = baseline - candidate
    verdict = 'no percentage comparison' if baseline == 0 else 'increased waste' if reduction < 0 else 'reduction observed' if reduction > noise else 'inconclusive'
    return dict(baseline=baseline, repeat=repeat, candidate=candidate, noiseGap=noise, reduction=reduction, savingsPercent=100 * reduction / baseline if baseline else None, verdict=verdict)

class Store:
    def __init__(self, directory=RUNTIME):
        self.directory = Path(directory); self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / 'records.sqlite'
        with self.connect() as db:
            db.executescript('''
              CREATE TABLE IF NOT EXISTS record(id TEXT PRIMARY KEY, kind TEXT NOT NULL, parent TEXT REFERENCES record(id), evidence TEXT REFERENCES record(id), json TEXT NOT NULL, created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS job(id TEXT PRIMARY KEY, job_key TEXT UNIQUE NOT NULL, json TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS selection(slot INTEGER PRIMARY KEY CHECK(slot=1), test TEXT REFERENCES record(id), recommendation TEXT REFERENCES record(id), preview TEXT);
            ''')
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30); db.execute('PRAGMA foreign_keys=ON'); db.execute('PRAGMA journal_mode=WAL'); return db
    def save(self, kind, payload, parent=None, evidence_id=None, record_id=None):
        if kind not in ('evidence','finding','recommendation','test'):raise ValueError('Unknown record kind')
        if kind == 'recommendation': validate_recommendation(payload)
        data = json.dumps(payload, sort_keys=True, allow_nan=False)
        record_id = record_id or f'{kind}-' + hashlib.sha256((data + str(parent) + str(evidence_id)).encode()).hexdigest()[:24]
        with self.connect() as db:
            old = db.execute('SELECT kind,parent,evidence,json FROM record WHERE id=?', (record_id,)).fetchone()
            if old and old != (kind, parent, evidence_id, data): raise ValueError('Immutable record conflict')
            if kind == 'finding':
                e = self.get(evidence_id); target = max(e['totals'], key=lambda k: e['totals'][k]['gramsPerTray'])
                if payload.get('evidenceId') != evidence_id or payload['targetFood'] != target or payload['gramsPerTray'] != e['totals'][target]['gramsPerTray']: raise ValueError('Finding must use exact highest-waste evidence')
            if kind == 'recommendation' and self.kind(parent) != 'finding': raise ValueError('Recommendation needs finding')
            if kind == 'test':
                if self.kind(parent) != 'recommendation': raise ValueError('Test needs exact recommendation')
                rec = self.get(parent); finding = self.get(self.parent(parent))
                if evidence_id != finding['evidenceId']: raise ValueError('Test/evidence mismatch')
                if payload.get('recommendationId', parent) != parent: raise ValueError('Test cannot inherit another recommendation result')
                if payload['configurations'].get('repeat', payload['configurations'].get('baseline')) != payload['configurations'].get('baseline'): raise ValueError('Baseline repeat configuration must be identical')
                if payload['configurations']['candidate']['menu'] != simulation_menu(rec): raise ValueError('Candidate menu differs from saved recommendation')
                candidate_run=payload['runs'][2]['runId']
                for previous_parent,previous_json in db.execute("SELECT parent,json FROM record WHERE kind='test'"):
                    if previous_parent != parent and json.loads(previous_json)['runs'][2]['runId'] == candidate_run:
                        raise ValueError('A new recommendation cannot inherit an older candidate run')
                if payload['comparison'] != comparison(payload['runs']): raise ValueError('Comparison must be computed from runs')
            db.execute('INSERT OR IGNORE INTO record VALUES(?,?,?,?,?,?)', (record_id, kind, parent, evidence_id, data, now()))
        return record_id
    def kind(self, record_id):
        with self.connect() as db:
            row = db.execute('SELECT kind FROM record WHERE id=?', (record_id,)).fetchone()
        if not row: raise KeyError(record_id)
        return row[0]
    def parent(self, record_id):
        with self.connect() as db: return db.execute('SELECT parent FROM record WHERE id=?', (record_id,)).fetchone()[0]
    def get(self, record_id):
        with self.connect() as db: row = db.execute('SELECT json FROM record WHERE id=?', (record_id,)).fetchone()
        if not row: raise KeyError(record_id)
        return json.loads(row[0])
    def job(self, key, options=None):
        jid = 'job-' + hashlib.sha256(key.encode()).hexdigest()[:20]
        with self.connect() as db:
            db.execute('INSERT OR IGNORE INTO job VALUES(?,?,?)', (jid, key, json.dumps(dict(id=jid, stage='evidence', status='pending', options=options or {}, records={}, runs={}, startedAt=now()))))
        return self.get_job(jid)
    def get_job(self, jid):
        with self.connect() as db: row = db.execute('SELECT json FROM job WHERE id=?', (jid,)).fetchone()
        if not row: raise KeyError(jid)
        return json.loads(row[0])
    def update_job(self, job):
        with self.connect() as db: db.execute('UPDATE job SET json=? WHERE id=?', (json.dumps(job), job['id']))
    def select(self, test_id, preview=None):
        if preview is not None and not re.fullmatch('[-a-zA-Z0-9_]{1,80}',preview):raise ValueError('Invalid preview run ID')
        if self.kind(test_id) != 'test': raise ValueError('Select a completed test')
        with self.connect() as db:
            old = db.execute('SELECT test,preview FROM selection WHERE slot=1').fetchone()
            db.execute('INSERT OR REPLACE INTO selection VALUES(1,?,?,?)', (test_id, self.parent(test_id), preview if preview is not None else old[1] if old and old[0] == test_id else None))
        bundle = self.demo(); (self.directory / 'demo.json').write_text(json.dumps(bundle, indent=2)); return bundle
    def demo(self):
        with self.connect() as db: row = db.execute('SELECT test,recommendation,preview FROM selection WHERE slot=1').fetchone()
        if not row: raise KeyError('No selected completed test')
        test_id, rid, preview = row; test = self.get(test_id); fid = self.parent(rid); finding = self.get(fid); evidence_id = finding['evidenceId']
        return dict(testId=test_id, recommendationId=rid, findingId=fid, evidenceId=evidence_id, test=test, recommendation=self.get(rid), finding=finding, cameraReference=self.get(evidence_id), previewRunId=preview, previewConfiguration={**test['configurations']['candidate'], 'cohortSize':80, 'population':20})

def simulation_menu(rec):
    return [dict(id=d['id'], name=d['displayName'], description=d['description'], maxGrams=d['maxGrams'], tags=d['tags'], preferenceKey=d['preferenceKey']) for d in rec['menu']]
