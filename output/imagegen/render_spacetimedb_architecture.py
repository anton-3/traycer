"""Create an exact, editable engineering poster from the verified architecture.

This draws a new vector diagram; it does not edit the imagegen drafts.
"""
from pathlib import Path
from html import escape
import textwrap

W, H = 3840, 3840
NAVY = '#13263c'
TEAL = '#008e85'
BLUE = '#2563d8'
PURPLE = '#7946ba'
AMBER = '#b66a07'
GRAY = '#617182'
parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
         '<defs>']
for name, color in [('write', TEAL), ('read', BLUE), ('ai', PURPLE), ('disk', AMBER), ('control', GRAY)]:
    parts.append(f'<marker id="{name}" markerWidth="13" markerHeight="13" refX="11" refY="6.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L12,6.5 L0,13 Z" fill="{color}"/></marker>')
parts.extend(['</defs>', '<rect width="3840" height="3840" fill="#fbfcfd"/>'])

def text(x, y, value, size=28, color=NAVY, weight=400, anchor='start', mono=False):
    family = 'Menlo,Consolas,monospace' if mono else 'Arial,Helvetica,sans-serif'
    parts.append(f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}" fill="{color}">{escape(value)}</text>')

def rect(x, y, w, h, fill='#fff', stroke='#d7e0e8', radius=18, width=2):
    parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"/>')

def wrapped(value, width, size):
    return textwrap.wrap(value, width=max(10, int(width / (size * .55))), break_long_words=False, break_on_hyphens=False) or ['']

def box(x, y, w, h, title, body, color=TEAL, fill='#fff', size=28):
    rect(x, y, w, h, fill, color, width=3)
    heading = wrapped(title, w-44, 31)
    for n, line in enumerate(heading):
        text(x+22, y+43+n*37, line, 31, color, 700)
    content_y = y+43+len(heading)*37+8
    raw = body if isinstance(body, list) else body.split('\n')
    while True:
        lines = [line for value in raw for line in wrapped(value, w-44, size)]
        step = round(size*1.32)
        if content_y+(len(lines)-1)*step <= y+h-22:
            break
        size -= 1
        if size < 21:
            raise ValueError(f'Content overflows {title!r}')
    for n, line in enumerate(lines):
        text(x+22, content_y+n*step, line, size)

def arrow(points, kind='write', label=None, lx=None, ly=None, label_size=24):
    color = {'write':TEAL, 'read':BLUE, 'ai':PURPLE, 'disk':AMBER, 'control':GRAY}[kind]
    dash = ' stroke-dasharray="12 8"' if kind=='read' else ''
    d = ' '.join(('M' if i==0 else 'L')+f'{x},{y}' for i,(x,y) in enumerate(points))
    parts.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="4"{dash} marker-end="url(#{kind})"/>')
    if label:
        for n,line in enumerate(label.split('\n')):
            text(lx, ly+n*(label_size+6), line, label_size, color, 600, anchor='middle')

def section(y,h,title,subtitle,color,fill):
    rect(40,y,W-80,h,fill,color,radius=24,width=3)
    text(72,y+55,title,42,color,700)
    text(72,y+100,subtitle,28)

text(72,82,'TRAYCER · SPACETIMEDB ARCHITECTURE',66,weight=700)
text(72,133,'JPEG storage implementation · 2026-10-04 · SDK / CLI 2.10.2',29)
text(3765,86,'2 modules · 25 tables · 3 views',32,TEAL,700,anchor='end')
text(3765,133,'No camera-to-simulation data bridge',29,anchor='end')

section(190,1110,'A · CAMERA OBSERVATIONS & WASTE DASHBOARD',
        'Python owns physical dedup and review. The camera module persists snapshots and totals. Dashboard reads use HTTPS SQL polling.',TEAL,'#effaf7')

box(80,330,350,255,'Frame sources',[
    'Phone /ws/push (JPEG)', 'Local camera / URL', 'Recorded clip', 'Live frames stay outside DB'],TEAL)
box(510,330,890,255,'Python vision service · FastAPI :8000',[
    'YOLO-World + ByteTrack → TrayObserver',
    'Stable/exit capture; track relinking; nested-container suppression',
    'Box-area quantity; pending / accepted / rejected; per-ID revision',
    'on_change → fsynced journal + JPEG stage → mirror queue'],TEAL)
box(1480,330,500,255,'SpacetimeMirror',[
    'Disk commit; no network in callback', 'Independent metadata / JPEG senders',
    'Full observation snapshot', 'rev + service_id + ts_ms'],TEAL)
box(2080,330,835,330,'Maincloud · traycer-camera',[
    'vision/spacetimedb/src/index.ts',
    'upsert_observation(obsJson):',
    'validate → ignore rev ≤ stored rev',
    'replace food rows → recompute totals',
    'one atomic reducer transaction',
    'start_service(id,name) / end_service()', 'upload_snapshot(id,sha256,jpeg): granted writer', 'JPEG immutable; byte-identical retry → no-op'],TEAL)
box(3040,330,720,255,'Website /dashboard',[
    'HTTPS POST SQL; every 3 s after read',
    'Read latest open service + observation JSON',
    'Newest 1,000; browser computes charts/totals',
    'Visible card → per-ID JPEG read → Blob URL', '16-photo cache; dispose aborts + revokes URLs'],TEAL)

arrow([(430,425),(510,425)],label='frames',lx=470,ly=408,label_size=21)
arrow([(1400,425),(1480,425)],label='change',lx=1440,ly=408,label_size=21)
arrow([(1980,425),(2080,425)],label='HTTPS',lx=2030,ly=408,label_size=21)
arrow([(2915,425),(3040,425)],'read','JSON reads',2978,408,21)
arrow([(1980,550),(2080,550)],'write','JPEG',2030,533,21)
arrow([(2915,550),(3040,550)],'read','JPEG',2978,533,21)

box(80,760,350,225,'Website /live',[
    'GET /observations', '/ws/observations',
    'capture / accept / reject', 'FastAPI observer feed'],TEAL,size=26)
arrow([(430,822),(470,822),(470,560),(510,560)],'control')
arrow([(510,530),(452,530),(452,870),(430,870)],'read')
text(451,1023,'FastAPI API / WS',22,GRAY,600,anchor='middle')

box(510,760,410,225,'Optional VLM',[
    'Claude / OpenAI outside DB',
    'Crop → food/quantity estimate',
    'Auto-review threshold 0.85',
    'Result → observer rev++'],PURPLE,'#f7f2fc',26)
arrow([(680,585),(680,760)],'ai','crop',630,683,23)
arrow([(760,760),(760,585)],'ai','result',818,683,23)

box(990,760,410,225,'Local JPEG snapshots',[
    'Crop stored locally', 'vision/snapshots/',
    'FastAPI / VLM use local copy', 'Also copied to DB outbox'],AMBER,'#fff9ec',26)
arrow([(1175,585),(1175,760)],'disk','save crop',1250,683,23)
arrow([(1400,910),(1480,910)],'disk','stage',1440,895,21)

box(1480,760,500,225,'Local durable outbox',[
    'vision/.runtime/observations.jsonl',
    'Journal fsync before enqueue', 'JPEG + manifest: atomic commit', 'Replay; ack then spool cleanup'],AMBER,'#fff9ec',26)
arrow([(1690,585),(1690,760)],'disk','append',1620,683,23)
arrow([(1760,760),(1760,585)],'disk','replay',1820,683,23)

box(2080,710,835,310,'Camera tables · PUBLIC (7) + PRIVATE (3)',[
    'service [PK id] → tray_observation [PK id; service_id, rev]',
    'tray_observation → food_item [autoInc id; observation_id]',
    'impact_factor [PK food; carbon, price, water, portion]',
    'food_item + impact_factor → food_total [PK service:food]',
    'food_total → service_total [PK service_id]',
    'tray_snapshot [PK observation_id; indexed service_id; JPEG bytes]', 'PRIVATE: snapshot_writer / snapshot_writer_grant / snapshot_purge'],TEAL,size=27)

box(3040,760,720,225,'Python /insights → Gemini',[
    'Part of FastAPI service; server-side key',
    'Dashboard POST sends its cloud snapshot',
    'Validate / summarize → Gemini → response',
    'Memory cache; no observer or DB write'],PURPLE,'#f7f2fc',27)
arrow([(3280,585),(3280,760)],'ai','POST snapshot',3168,681,23)
arrow([(3470,760),(3470,585)],'ai','summary',3560,681,23)

box(80,1080,1160,175,'Persistence and recovery',[
    'Startup: cloud rows + journal, highest revision wins; replay unacked.',
    'Retry backoff 0.5–8 s; invalid payloads quarantined; config errors hold backlog.',
    'Independent durable JPEG retries; metadata may arrive before its photo.'],AMBER,'#fff9ec',26)
box(1270,1080,1160,175,'Access and identity (current implementation)',[
    'JPEG writes / purge require granted sender; owner-only grant reducer.',
    '7 public camera tables; 3 private grant/retention tables.',
    'FastAPI capture / review / service APIs also have no application auth check.'],AMBER,'#fff9ec',26)
box(2460,1080,1300,175,'Read cohort and aggregate ownership',[
    'Dashboard reads raw JSON, not persisted food_total / service_total.',
    'Browser factors duplicate module factors; keep both synchronized.',
    '256 KiB JPEG cap; explicit purge for closed services; no automatic expiry.'],TEAL,size=27)

section(1350,1360,'B · AUTHORITATIVE CAFETERIA SIMULATION',
        'Database reducers run the deterministic engine. Node calls models. React and the TUI read the same replicated state.',BLUE,'#f0f5ff')
rect(1000,1480,1860,990,'#e7efff',BLUE,width=3)

box(80,1510,650,290,'Node worker · sim/src/service.ts',[
    'Granted SDK identity + process epoch',
    'Dispatch pending jobs from SDK cache',
    'Defaults: concurrency 8; request 10 s;',
    'job deadline 30 s; 256k tokens / visit',
    'Heartbeat every 5 s; lease lasts 15 s'],BLUE,size=29)
box(1030,1510,1800,290,'SpacetimeDB · traycer-agent-sim · Maincloud or local :3100',[
    'sim/spacetimedb/src/index.ts imports @traycer/sim-core',
    'Private checkpoint → shared engine → public projections + durable jobs → checkpoint',
    'tick_world: scheduled every 200 ms by default; dt capped at 500 ms × speed',
    'Authority: admissions, movement, queues, seats, eating, social rules, waste, action validation',
    'All persistence is transactional; external API requests execute outside these reducers'],BLUE,size=30)
box(3060,1510,700,290,'React + Three.js · :5183',[
    'WS subscriptions → typed local cache',
    'State projection → 3D scene + HUD',
    '200 ms local cache hydration',
    'Rendering interpolation only',
    'No authoritative local world advance'],BLUE,size=28)

arrow([(1000,1555),(730,1555)],'read','state +\nworker views',865,1511,23)
arrow([(730,1725),(1000,1725)],'control','claim / submit\nlease / usage',865,1652,23)
arrow([(2860,1555),(3060,1555)],'read','state push',2960,1528,23)
arrow([(3060,1725),(2860,1725)],'control','control_run',2960,1696,23)

box(80,1900,650,245,'External decision provider',[
    'OpenAI Responses / OpenRouter; --fake uses fallback',
    'Context → legal tool action; retry / one repair / fallback',
    'record_attempt tracks tokens, latency, status'],PURPLE,'#f7f2fc',27)
arrow([(300,1800),(300,1900)],'ai','context',216,1858,23)
arrow([(510,1900),(510,1800)],'ai','action',579,1858,23)
box(80,2190,650,255,'Local visit archives',[
    'sim/archives/<run>/*.ndjson',
    'SHA-256 envelope; file fsync → rename → directory fsync',
    'Acknowledge only after durable export',
    'DB retention 1 h; local cleanup 7 d'],AMBER,'#fff9ec',27)
arrow([(160,1800),(160,1850),(40,1850),(40,2300),(80,2300)],'disk')

box(1030,1900,595,385,'PUBLIC tables (10)',[
    'sim_run · config / world / metrics / lease',
    'sim_student · position / phase / state',
    'sim_inspection · persona / memory',
    'sim_tray_item · served / consumed / remaining',
    'sim_conversation / sim_invitation',
    'sim_message / sim_waste_event',
    'sim_activity_event / sim_visit_summary'],BLUE,size=27)
box(1650,1900,575,385,'PRIVATE tables (5)',[
    'sim_grant · operator identities',
    'sim_checkpoint · full serialized State',
    'sim_decision_job · context / claim / result',
    'sim_api_attempt · usage accounting',
    'sim_tick_schedule · repeating timer'],BLUE,size=27)
box(2250,1900,580,385,'Reducers (12, plus init)',[
    'grant_operator / create_run / control_run',
    'register_worker / heartbeat_worker / release_worker',
    'claim_decision / record_attempt / submit_decision',
    'tick_world (private scheduled)',
    'acknowledge_archive / prune_archive'],BLUE,size=27)
box(3060,1900,700,175,'CLI / Ink TUI',[
    'Same SDK subscription cache',
    'Run management / grants / controls',
    'No connection through React'],BLUE,size=27)
arrow([(2860,1930),(3060,1930)],'read')
arrow([(3060,2040),(2860,2040)],'control')
box(3060,2190,700,255,'Website /simulation',[
    'Embeds separate React app by iframe',
    'Embedded app opens its own DB connection',
    'Offline mode + comparisons use scripted engine',
    'Offline: no DB and no provider calls'],BLUE,size=27)

box(1030,2320,1800,140,'Caller-dependent views',[
    'worker_jobs: pending / claimed / ready jobs, granted callers only. worker_attempts: granted callers only.',
    'my_access: {id: self, allowed}. Worker views cover all runs; Node filters to its run.'],BLUE,size=28)

box(80,2490,1160,175,'Decision state and stale-result protection',[
    'pending → claimed → applied; paused result → ready → applied on resume.',
    'Missing engine job → stale; expired claimed job → deterministic fallback.',
    'Validate sender, worker lease, epoch, generation, student revision, action legality.'],BLUE,size=26)
box(1270,2490,1160,175,'Run states and recovery',[
    'running / paused / draining / stopped / awaiting_worker / storage_blocked.',
    'Lease expiry → awaiting_worker; reconnect / re-register / resume.',
    'Archive backlog ≥ 1,000 → storage_blocked; export / acknowledge / prune → resume.'],BLUE,size=26)
box(2460,2490,1300,175,'Permissions and controls',[
    'init grants publisher. CLI grants worker / browser. localhost Vite auto-grant only.',
    'Public reads; grant gates mutation and worker views. Grants are database-wide.',
    'control_run: pause / resume / drain / stop / speed / population / delete.'],BLUE,size=26)

section(2760,1040,'DEPLOYMENT, DURABILITY & BOUNDARIES',
        'Closing the browser does not stop the simulation. Maincloud still requires the external Node worker for decisions and archives.',NAVY,'#f5f7fa')
box(80,2900,900,315,'Endpoint configuration',[
    'Maincloud: https / wss://maincloud.spacetimedb.com',
    'Local: http / ws://127.0.0.1:3100',
    'Camera config: traycer-camera on Maincloud.',
    'Legacy local camera publish target: traycer.',
    'Simulation target: traycer-agent-sim; endpoint and name configurable.',
    'Local database data: sim/.runtime/database'],NAVY,size=27)
box(1010,2900,890,315,'Publishing, bindings and credentials',[
    'Schema → typecheck / additive publish → client bindings.', 'Owner grants cached camera identity once for JPEG writes.',
    'sim/src/module_bindings: Node + React.',
    'web/src/observation_bindings: generated; current dashboard uses HTTP SQL.',
    'SDK / HTTP identity tokens cached locally; provider keys remain in Python / Node.'],NAVY,size=27)
box(1930,2900,900,315,'Disconnected integrations',[
    'No camera↔simulation bridge or cross-module join.',
    'Relay characters: no camera / DB / simulation tools.',
    'Gemini insights: response + memory cache, no DB table.',
    'Recipes / supplier search: no implemented DB workflow.',
    'Conversation audio: no simulation DB workflow.'],NAVY,size=27)
box(2860,2900,900,315,'Verified runtime snapshot',[
    'JPEG rollout verified 2026-10-04 08:01 UTC:',
    'Maincloud: 24 JPEGs backfilled; metadata preserved.',
    'Uploader: zero pending / quarantined / staging errors.',
    'Earlier 07:30 simulation: paused; 20 active / 20 target.',
    'Schema visibility and inventories checked read-only; runtime values may change.'],NAVY,size=27)

text(80,3282,'ARROW KEY',27,weight=700)
for x,kind,title in [(325,'write','camera writes'),(950,'read','read / pushed state'),(1640,'ai','external AI'),(2190,'disk','local durability'),(2840,'control','controls / calls')]:
    arrow([(x,3272),(x+95,3272)],kind)
    text(x+120,3282,title,27)
text(80,3350,'Full engineering handoff: docs/spacetimedb-architecture-current.md',30,weight=700)
text(80,3397,'All deployed fields, types, primary keys, indexes and reducer arguments: docs/architecture/2026-10-04/schema-inventory.md',27)
text(3760,3397,'Editable source · exact labels and arrows',26,GRAY,anchor='end')
box(80,3470,1800,280,'Camera query and write contracts',[
    'SELECT * FROM service WHERE is_open = true',
    'SELECT json FROM tray_observation WHERE service_id = <open service>',
    'POST /v1/database/traycer-camera/call/upsert_observation  body: [obsJson]',
    'Payload: TrayObservation + rev, service_id, service_name, ts_ms, snapshot_url.',
    'upload_snapshot: [observationId, sha256, hex-encoded JPEG bytes].', 'Visible photo: SELECT jpeg,mime_type,byte_size FROM tray_snapshot WHERE observation_id=<id>'],TEAL,size=27)
box(1910,3470,1850,280,'Simulation subscription scopes',[
    'React: sim_run, sim_student, sim_inspection, sim_tray_item, sim_message, sim_waste_event, my_access.',
    'React subscribes all runs and selects its run from the local SDK cache.',
    'Node / TUI: all 10 public tables, run-filtered when selected.',
    'Granted worker additionally subscribes worker_jobs + worker_attempts; filters jobs locally.',
    'Read-only observers omit worker views; private job/attempt reads use granted views.'],BLUE,size=27)
parts.append('</svg>')
target=Path(__file__).with_name('traycer-spacetimedb-architecture-current.svg')
target.write_text('\n'.join(parts))
print(target)
