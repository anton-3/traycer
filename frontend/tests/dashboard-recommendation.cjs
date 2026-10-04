// Direct Maincloud menus, explicit run selection, refresh recovery and page lifetimes.
const assert = require('node:assert/strict');
const { createHarness, routeTemplates } = require('./navigation.cjs');
const BASE = 'https://maincloud.spacetimedb.com';
const SQL = BASE + '/v1/database/traycer-agent-sim/sql';
const KEY = 'traycer:selected-run:wss://maincloud.spacetimedb.com:traycer-agent-sim';
const dish = name => ({ id: 'rice', name, description: '<img src=x onerror=alert(1)>', maxGrams: 95, preferenceKey: 'rice' });
const row = (id, name) => [id, 'paused', JSON.stringify({ menu: [dish(name)] })];
const table = rows => [{ schema: { elements: ['run_id', 'status', 'config_json'].map(name => ({ name: { some: name } })) }, rows }];
const resolve = (req, rows) => req.resolve({ ok: true, status: 200, json: async () => table(rows) });

function mount(url = '/dashboard', stored = {}) {
  const h = createHarness(url, { deferAPI: true, rejectAborted: false, ...(url.startsWith('file:') ? { pageFile: 'dashboard.html' } : {}) });
  const storage = new Map(Object.entries(stored));
  h.context.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const camera = h.context.TraycerCloudObservations.create;
  h.run('navigation.js'); h.run('cloud-observations.js');
  h.context.TraycerCloudObservations.create = camera;
  h.run('simulation-menu.js'); h.run('dashboard.js'); h.run('simulation.js');
  const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files), initialPath: '/dashboard' });
  const node = id => h.document.getElementById(id);
  const requests = () => h.requests.filter(r => r.url.href === SQL);
  const firePoll = () => {
    const entry = [...h.timers].find(([, t]) => t.ms === 5000);
    assert.ok(entry, 'menus refresh every five seconds');
    h.timers.delete(entry[0]); entry[1].fn();
  };
  const choose = id => { node('nextRun').value = id; node('nextRun').dispatchEvent({ type: 'change' }); };
  return { h, router, node, requests, firePoll, choose, storage };
}

async function main() {
  const { h, router, node, requests, firePoll, choose, storage } = mount('/dashboard?run=chosen');
  assert.equal(h.requests[0].url.href, BASE + '/v1/identity');
  h.requests[0].resolve({ ok: true, status: 200, json: async () => ({ token: 'anonymous' }) });
  await h.settle();
  assert.equal(requests().length, 1);
  assert.equal(requests()[0].init.headers.Authorization, 'Bearer anonymous');
  assert.equal(requests()[0].init.body, 'SELECT run_id, status, config_json FROM sim_run');
  assert.equal(node('changes').textContent, '');
  assert.ok(!h.requests.some(r => r.url.pathname === '/core-loop/demo'), 'dashboard never reads the local recipe endpoint');
  resolve(requests()[0], [row('other', 'Wrong menu'), row('chosen', 'Golden Savory Rice')]);
  await h.settle();
  assert.equal(node('nextSource').textContent, 'SpacetimeDB menu');
  assert.match(node('changes').textContent, /Golden Savory Rice/);
  assert.doesNotMatch(node('changes').textContent, /Wrong menu|Serves|Expected|CO₂e/);
  assert.match(node('changes').textContent, /Up to 95 g per serving/);
  assert.equal(node('changes').querySelector('img'), null);
  assert.equal(node('changes').querySelector('button'), null);
  assert.equal(node('nextSimulation').getAttribute('href'), '/simulation?run=chosen');
  const before = node('changes').innerHTML;
  h.cloud.snapshot([{ id: 'new', status: 'accepted', ts: new Date().toISOString(), foods: [{ display: 'rice', est_mass_g: 80 }] }]);
  assert.equal(node('changes').innerHTML, before, 'camera counts cannot rewrite a run menu');

  firePoll(); requests().at(-1).resolve({ ok: false, status: 503, json: async () => ({}) }); await h.settle();
  assert.equal(node('changes').innerHTML, before);
  assert.equal(node('nextSource').textContent, 'Last loaded menu');
  choose('missing'); await h.settle();
  assert.equal(node('changes').textContent, '', 'a new run cannot inherit the old menu');
  assert.equal(node('nextSource').textContent, 'Run unavailable');
  resolve(requests().at(-1), [row('other', 'Wrong menu'), row('chosen', 'Golden Savory Rice')]); await h.settle();
  assert.equal(node('changes').textContent, '', 'missing selection never falls back to another run');
  choose('other'); resolve(requests().at(-1), [row('other', 'Herb Pilaf Rice'), row('chosen', 'Golden Savory Rice')]); await h.settle();
  assert.match(node('changes').textContent, /Herb Pilaf Rice/);
  assert.equal(storage.get(KEY), 'other');
  assert.equal(new URL(h.location.href).searchParams.get('run'), 'other', 'reload/deep links preserve the chosen run');
  assert.equal(h.context.TraycerSimulationMenu.selectRun("x' OR 1=1"), false, 'unsafe selection is rejected');

  firePoll(); const pending = requests().at(-1);
  choose('chosen');
  resolve(pending, [row('other', 'Other late menu'), row('chosen', 'Newest chosen menu')]); await h.settle();
  assert.match(node('changes').textContent, /Newest chosen menu/, 'completion uses the current selection');
  assert.doesNotMatch(node('changes').textContent, /Other late menu/);
  firePoll(); resolve(requests().at(-1), [['chosen', 'paused', '{bad json']]); await h.settle();
  assert.match(node('changes').textContent, /Newest chosen menu/, 'malformed refresh retains this run only');
  h.document.hidden = false; h.document.dispatchEvent({ type: 'visibilitychange' });
  resolve(requests().at(-1), [row('chosen', 'Recovered menu')]); await h.settle();
  assert.equal(node('nextSource').textContent, 'SpacetimeDB menu');
  // A different website tab selects a run.
  storage.set(KEY, 'other'); h.window.dispatchEvent({ type: 'storage', key: KEY });
  resolve(requests().at(-1), [row('other', 'Other tab selection')]); await h.settle();
  assert.match(node('changes').textContent, /Other tab selection/);
  assert.equal(new URL(h.location.href).searchParams.get('run'), 'other', 'cross-tab selection also updates the reload URL');

  firePoll(); const leaving = requests().at(-1);
  await router.navigate('/simulation');
  assert.equal(leaving.init.signal.aborted, true);
  leaving.resolve({ ok: true, status: 200, json: async () => table([row('other', 'Late menu')]) }); await h.settle();
  assert.equal(node('nextStatus'), null);
  assert.equal(new URL(node('simOpen').href).searchParams.get('run'), 'other', 'simulation navigation preserves selection');
  // Exercise the real embedded selection message, including source and origin guards.
  node('simLoad').dispatchEvent({ type: 'click' }); await h.settle();
  const probe = h.requests.find(r => r.url.port === '5183');
  probe.resolve({ ok: true, type: 'cors', text: async () => '<title>Traycer Agent Sim</title>' }); await h.settle();
  const frame = node('simEmbed').querySelector('iframe');
  frame.contentWindow = {};
  frame.dispatchEvent({ type: 'load' }); await h.settle();
  const message = { type: 'message', origin: new URL(frame.src).origin, source: frame.contentWindow,
    data: { type: 'traycer:simulation-run', runId: 'chosen', uri: 'wss://maincloud.spacetimedb.com', database: 'traycer-agent-sim' } };
  h.window.dispatchEvent({ ...message, origin: 'https://evil.example' });
  h.window.dispatchEvent({ ...message, source: {} });
  assert.equal(storage.get(KEY), 'other');
  h.window.dispatchEvent(message);
  assert.equal(storage.get(KEY), 'chosen', 'the embedded simulator updates the website selection');
  assert.equal(new URL(node('simOpen').href).searchParams.get('run'), 'chosen');
  await router.navigate('/dashboard'); await h.settle();
  resolve(requests().at(-1), [row('chosen', 'Embedded run menu')]); await h.settle();
  assert.match(node('changes').textContent, /Embedded run menu/);

  const blank = mount(); blank.h.requests[0].resolve({ ok: true, status: 200, json: async () => ({ token: 'a' }) }); await blank.h.settle();
  resolve(blank.requests()[0], [row('other', 'Never automatically selected')]); await blank.h.settle();
  assert.equal(blank.node('changes').textContent, '');
  assert.match(blank.node('nextStatus').textContent, /Select a simulation run/);
  const preview = mount('file:///tmp/dashboard.html'); await preview.h.settle();
  assert.equal(preview.requests().length, 0, 'file previews do not read menus');
  console.log('PASS: direct Maincloud menu, explicit selection, cross-run isolation, embedding, recovery, validation and disposal');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
