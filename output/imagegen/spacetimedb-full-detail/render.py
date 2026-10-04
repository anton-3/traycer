"""Render an engineering diagram and full live-schema appendix with exact labels.

Reuses the checked-in overview layout, preserving its directed flow semantics.
No application state is modified. Schemas are read-only Maincloud exports.
"""
from pathlib import Path
import json
import re
import textwrap

HERE = Path(__file__).resolve().parent
snapshot = json.loads((HERE / 'runtime-snapshot.json').read_text())
stamp = snapshot['observed_at_utc'][:16].replace('T', ' ') + ' UTC'
base = (HERE.parent / 'render_spacetimedb_architecture.py').read_text()
base = base.split("parts.append('</svg>')")[0]
base = base.replace('JPEG storage implementation · 2026-10-04 · SDK / CLI 2.10.2',
                    f"Current checkout {snapshot['checkout']} · {stamp} · SDK / CLI 2.10.2")
base = base.replace('FastAPI capture / review / service APIs also have no application auth check.',
                    'Metadata/service reducers + FastAPI capture/review/service: no app auth check.')
base = base.replace('JPEG rollout verified 2026-10-04 08:01 UTC:', f'Rechecked read-only: {stamp}')
base = base.replace('Maincloud: 24 JPEGs backfilled; metadata preserved.', 'Cloud: 224 observations / 24 JPEGs; local observer: 24.')
base = base.replace('Earlier 07:30 simulation: paused; 20 active / 20 target.', 'Simulation: paused; 20 active / 20 target.')
base = base.replace('Schema visibility and inventories checked read-only; runtime values may change.',
                    'Deployed schemas checked; reducer-body equality unproven.')
exec(compile(base, str(HERE.parent / 'render_spacetimedb_architecture.py'), 'exec'))

def write_svg(path, height):
    head = f'<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="{height}" viewBox="0 0 3840 {height}">'
    content = '\n'.join(parts + ['</svg>']).replace(parts[0], head, 1)
    content = content.replace('<rect width="3840" height="3840" fill="#fbfcfd"/>',
                              f'<rect width="3840" height="{height}" fill="#fbfcfd"/>', 1)
    path.write_text(content)

write_svg(HERE / 'architecture-overview.svg', 3840)

def sections(path):
    return {k: v for s in json.loads(path.read_text())['sections'] for k, v in s.items()}

def names(s, category):
    return {v['source_name']: v['canonical_name']
            for entry in s['ExplicitNames']['entries']
            for k, v in entry.items() if k == category}

def type_name(t, s):
    key, value = next(iter(t.items()))
    if key == 'Array': return type_name(value, s) + '[]'
    if key == 'Ref':
        return next((x['source_name']['source_name'] for x in s['Types'] if x['ty'] == value), f'type#{value}')
    if key == 'Product':
        e = value['elements']
        if len(e) == 1:
            n = e[0]['name'].get('some', '')
            if n == '__identity__': return 'Identity'
            if n == '__timestamp_micros_since_unix_epoch__': return 'Timestamp'
            if n == '__time_duration_micros__': return 'TimeDuration'
        return '{' + ', '.join(x['name'].get('some', '?') + ': ' + type_name(x['algebraic_type'], s) for x in e) + '}'
    if key == 'Sum':
        if [v['name'].get('some') for v in value['variants']] == ['Interval', 'Time']: return 'ScheduleAt'
        return ' | '.join(v['name'].get('some', '?') for v in value['variants'])
    return key.lower()

def table_lines(table, s):
    elems = s['Typespace']['types'][table['product_type_ref']]['Product']['elements']
    fields = [e['name']['some'] for e in elems]
    seqs = {x['column'] for x in table['sequences']}
    lines = []
    for i, e in enumerate(elems):
        flags = ('  PK' if i in table['primary_key'] else '') + ('  autoInc' if i in seqs else '')
        lines.append(e['name']['some'] + ': ' + type_name(e['algebraic_type'], s) + flags)
    lines.extend(['', 'BTree indexes:'])
    for index in table['indexes']:
        algo, columns = next(iter(index['algorithm'].items()))
        assert algo == 'BTree', algo
        lines.extend(textwrap.wrap('(' + ', '.join(fields[i] for i in columns) + ')', 44,
                                   break_long_words=False, break_on_hyphens=False))
    return lines

camera = sections(HERE / 'camera-schema.json')
simulation = sections(HERE / 'simulation-schema.json')
assert len(camera['Tables']) == 10 and len(simulation['Tables']) == 15
assert len(simulation['Views']) == 3
assert not any(t['is_event'] for s in [camera, simulation] for t in s['Tables'])

y = 3890
text(80, y, 'C · COMPLETE DEPLOYED SCHEMA', 46, weight=700)
text(80, y+50, 'Every column, wire type, primary key, auto-increment field and index — generated from live schema exports.', 28)
text(80, y+93, 'Persisted relational tables; ID relationships are application-enforced. Neither module declares foreign keys or event tables.', 26, GRAY)
y += 160
inventory = ['# Current deployed schema and callable contracts', '', f'Inspected {stamp}; checkout {snapshot["checkout"]}.', '']

for label, s, color, fill in [('traycer-camera · 7 public / 3 private', camera, TEAL, '#effaf7'),
                              ('traycer-agent-sim · 10 public / 5 private', simulation, BLUE, '#f0f5ff')]:
    canonical = names(s, 'Table')
    tables = sorted(s['Tables'], key=lambda t: (list(t['table_access'])[0] != 'Public', canonical[t['source_name']]))
    rect(40,y,3760,90,fill,color)
    text(72,y+57,label,36,color,700)
    inventory += ['## '+label, '']
    y += 115
    for start in range(0,len(tables),5):
        group = tables[start:start+5]
        height = max(124+len(table_lines(t,s))*35 for t in group)
        for col,t in enumerate(group):
            x,w = 80+col*741,716
            title = canonical[t['source_name']]
            access = list(t['table_access'])[0].upper()
            lines = table_lines(t,s)
            rect(x,y,w,height,'#fff',color,width=2)
            text(x+20,y+43,title,29,color,700,mono=True)
            text(x+20,y+78,access+' · persisted table',23,GRAY,600)
            for i,line in enumerate(lines):
                text(x+20,y+119+i*35,line,23,NAVY,mono=True)
            inventory += ['### '+title, '', access, '', '```text', *lines, '```', '']
        y += height+24
    y += 35

text(80,y+35,'D · REDUCER CONTRACTS & CUSTOM PAYLOADS',46,weight=700)
text(80,y+83,'HTTP / CLI canonical names. Arguments retain source names; reducers commit transactions rather than return query rows.',26,GRAY)
y += 125

def reducer_lines(s):
    canonical = names(s, 'Function')
    rows = []
    for r in sorted(s['Reducers'],key=lambda r:canonical.get(r['source_name'],r['source_name'])):
        name = canonical.get(r['source_name'],r['source_name'])
        args = ', '.join(e['name']['some']+': '+type_name(e['algebraic_type'],s) for e in r['params']['elements'])
        visibility = list(r['visibility'])[0]
        rows.append(name+'('+args+')')
        rows.append('  '+('private / scheduled or lifecycle' if visibility=='Private' else 'client callable'))
        rows.append('')
    return rows

maxheight = 0
for col,(label,s,color) in enumerate([('Camera reducers · 6 + init',camera,TEAL),('Simulation reducers · 12 + init',simulation,BLUE)]):
    rows = reducer_lines(s)
    lines = [line for row in rows for line in textwrap.wrap(row,126,break_long_words=False,break_on_hyphens=False) or ['']]
    height = 112+len(lines)*34
    maxheight = max(maxheight,height)
    rect(80+col*1870,y,1830,height,'#fff',color,width=2)
    text(102+col*1870,y+49,label,34,color,700)
    for i,line in enumerate(lines): text(102+col*1870,y+103+i*34,line,23,mono=True)
    inventory += ['## '+label,'','```text',*rows,'```','']
y += maxheight+35

details = [
    'StudentAction: {kind:string, explanation:string, portions:FoodPortion[], targets:string[], invitation_id:string,',
    '  join:bool, message:string, topic:string}. FoodPortion: {food_id:string, grams:u32}.',
    'SimTickSchedule / SnapshotWriterGrant reducer row arguments have the fields shown in their corresponding private tables.',
    'worker_jobs → SimDecisionJob[]; worker_attempts → SimApiAttempt[]: empty for callers without sim_grant.',
    'my_access → {id:string PK, allowed:bool}[]: one caller-specific row; all three views are public, identity-dependent.',
    'ScheduleAt = Interval(TimeDuration) | Time(Timestamp). Identity wraps u256. JPEG = u8[] (HTTP JSON encodes hex).',
    'Camera grant schedule table remains empty: set_snapshot_writer is manually invoked by owner/team, never scheduled.',
    'upsert_observation/start_service/end_service do not check writer grants; snapshot upload/purge do check ctx.sender.',
]
box(80,y,3680,420,'Wire types, views, schedules and permission boundaries',details,NAVY,size=27)
inventory += ['## Wire types and views','',*details,'']
y += 470
text(80,y,'Evidence: read-only Maincloud describe + SQL and local /health. Runtime values are a dated snapshot.',27,GRAY)
text(80,y+45,'Source: vision/spacetimedb/src/index.ts · sim/spacetimedb/src/index.ts · companion architecture reference.',27,GRAY)
H = y+100
write_svg(HERE / 'architecture-full-detail.svg', H)
(HERE/'schema-contracts.md').write_text('\n'.join(inventory))
print(json.dumps({'width':3840,'height':H,'tables':25,'views':3,'files':['architecture-overview.svg','architecture-full-detail.svg','schema-contracts.md']}))
