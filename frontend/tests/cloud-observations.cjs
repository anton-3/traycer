// The real browser reader for SpacetimeDB Cloud, with a scripted fetch: anonymous identity, SQL contract,
// strict validation, polling, cancellation. Nothing here touches the network or the camera API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/cloud-observations.js'), 'utf8');
const tick = () => new Promise(setImmediate);
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

const BASE = 'https://maincloud.spacetimedb.com';
const SQL = `${BASE}/v1/database/traycer-camera/sql`;
const table = (columns, rows) => [{ schema: { elements: columns.map(name => ({ name: { some: name }, algebraic_type: {} })) }, rows }];
const serviceTable = rows => table(['id', 'name', 'started_ms', 'ended_ms', 'is_open'], rows);
const captureTable = rows => table(['json'], rows.map(o => [typeof o === 'string' ? o : JSON.stringify(o)]));
const obs = (id, minute, extra = {}) => ({ id, ts: new Date(Date.UTC(2026, 9, 3, 12, minute)).toISOString(), status: 'accepted', foods: [], ...extra });

function setup({ storage = new Map(), withStorage = true, responses } = {}) {
  const calls = [], timers = new Map(), disposers = [];
  let nextTimer = 0;
  const scope = {
    fetch(url, init = {}) {
      const call = { url, init, method: init.method || 'GET' };
      calls.push(call);
      return new Promise((resolve, reject) => {
        call.aborted = false;
        init.signal?.addEventListener('abort', () => { call.aborted = true; reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); });
        const reply = responses(call);
        if (reply === 'hang') { call.resolve = r => resolve(r); return; }
        const { status = 200, body } = reply;
        resolve({ ok: status >= 200 && status < 300, status, json: async () => body });
      });
    },
    timeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    onDispose(fn) { disposers.push(fn); },
  };
  const allocated = [], revoked = [];
  const context = { console, AbortController, Date, JSON, Map, Number, String, Object, Array, Promise, Error, RegExp, Math,
    Uint8Array, Blob, URL: { createObjectURL(blob) { const url = 'blob:photo-' + allocated.length; allocated.push({ url, blob }); return url; },
      revokeObjectURL(url) { revoked.push(url); } } };
  context.globalThis = context;
  if (withStorage) context.localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { if (withStorage === 'throw') throw new Error('blocked'); storage.set(key, value); },
  };
  if (withStorage === 'throw') context.localStorage.getItem = () => { throw new Error('blocked'); };
  vm.runInNewContext(source, context);
  const snapshots = [], errors = [];
  const reader = context.TraycerCloudObservations.create(scope, { onSnapshot: s => snapshots.push(s), onError: e => errors.push(e) });
  const fire = ms => {
    const entry = [...timers].find(([, t]) => t.ms === ms);
    assert.ok(entry, `a ${ms}ms timer is scheduled`);
    timers.delete(entry[0]); entry[1].fn();
  };
  return { reader, scope, calls, timers, snapshots, errors, storage, disposers, fire, context, allocated, revoked,
    dispose: () => disposers.forEach(fn => fn()) };
}

const queries = calls => calls.filter(c => c.url === SQL).map(c => c.init.body);
const happy = (services, captures) => call => {
  if (call.url === `${BASE}/v1/identity`) return { body: { token: 'anon-token', identity: '0xabc' } };
  if (call.url === SQL) return { body: /FROM service/i.test(call.init.body) ? services : captures };
  throw new Error('unexpected request ' + call.url);
};

async function testHappyPath() {
  const t = setup({ responses: happy(
    serviceTable([[1767268800000, 'Lunch', 1767268800000, 0, true]]),
    captureTable([obs('old', 1), obs('new', 9), obs('mid', 5, { status: 'pending' })])) });
  await settle();
  assert.deepEqual(t.errors, []);
  assert.equal(t.snapshots.length, 1);
  const [snap] = t.snapshots;
  assert.equal(snap.service.id, 1767268800000);
  assert.equal(snap.service.name, 'Lunch', 'service columns are returned by name');
  assert.deepEqual(snap.observations.map(o => o.id), ['new', 'mid', 'old'], 'newest capture first');
  assert.equal(snap.observations[1].status, 'pending', 'the JSON payload is returned as stored');

  const [identity, ...rest] = t.calls;
  assert.equal(identity.url, `${BASE}/v1/identity`);
  assert.equal(identity.method, 'POST', 'anonymous identity is minted by the browser');
  assert.equal(identity.init.headers?.Authorization, undefined, 'minting an identity sends no credential');
  assert.equal(t.storage.get([...t.storage.keys()][0]), 'anon-token', 'the token is remembered for later visits');
  assert.equal(rest.length, 2);
  for (const call of rest) {
    assert.equal(call.url, SQL);
    assert.equal(call.method, 'POST');
    assert.equal(call.init.headers.Authorization, 'Bearer anon-token');
    assert.equal(typeof call.init.body, 'string', 'SQL is sent as the request text');
    assert.equal(call.init.cache, 'no-store');
  }
  assert.match(rest[0].init.body, /^SELECT \* FROM service WHERE is_open = true$/);
  assert.match(rest[1].init.body, /^SELECT json FROM tray_observation WHERE service_id = 1767268800000$/);
  assert.ok(t.calls.every(c => c.url.startsWith(BASE + '/')), 'only SpacetimeDB Cloud is contacted: no camera API');
  assert.ok(![...t.calls].some(c => /\/observations|\/health|\/ws|\/insights/.test(c.url)));
  assert.equal(t.timers.size, 1);
  assert.ok([...t.timers.values()].some(x => x.ms === 3000), 'next poll in 3 seconds');
}

async function testStoredTokenAndStorageFailures() {
  let t = setup({ storage: new Map([['traycer:cloud-reader:https://maincloud.spacetimedb.com:traycer-camera', 'saved']]),
    responses: happy(serviceTable([[7, 'S', 7, 0, true]]), captureTable([])) });
  await settle();
  assert.ok(!t.calls.some(c => c.url.endsWith('/v1/identity')), 'a stored token is reused');
  assert.equal(t.calls[0].init.headers.Authorization, 'Bearer saved');
  assert.equal(t.snapshots.length, 1);
  for (const withStorage of [false, 'throw']) {
    t = setup({ withStorage, responses: happy(serviceTable([[7, 'S', 7, 0, true]]), captureTable([obs('a', 1)])) });
    await settle();
    assert.equal(t.snapshots.length, 1, `works without usable storage (${withStorage})`);
    assert.equal(t.errors.length, 0);
  }
}

async function testNoOpenService() {
  const t = setup({ responses: happy(serviceTable([]), captureTable([obs('never', 1)])) });
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(t.snapshots)), [{ service: null, observations: [] }]);
  assert.equal(queries(t.calls).length, 1, 'no capture query without an open service');
}

async function testLatestOpenServiceWins() {
  const t = setup({ responses: happy(
    serviceTable([['9007199254740993', 'Big', 1, 0, true], ['9007199254740992', 'Smaller', 1, 0, true], [999, 'Short', 1, 0, true]]),
    captureTable([])) });
  await settle();
  assert.equal(t.snapshots[0].service.name, 'Big', 'ids compare as unsigned integers, not floats or lexically');
  assert.match(queries(t.calls)[1], /service_id = 9007199254740993$/, 'the id is interpolated verbatim, never rounded');
}

async function testMalformedResponsesBecomeErrors() {
  const bad = [
    ['not an array', { status: 200, body: { rows: [] } }],
    ['no schema', { body: [{ rows: [] }] }],
    ['row/column mismatch', { body: table(['id', 'name', 'started_ms', 'ended_ms', 'is_open'], [[1, 'x']]) }],
    ['unnamed column', { body: [{ schema: { elements: [{ name: {} }] }, rows: [] }] }],
  ];
  for (const [label, services] of bad) {
    const t = setup({ responses: call => call.url.endsWith('/identity') ? { body: { token: 't' } } : services });
    await settle();
    assert.equal(t.snapshots.length, 0, label + ' produces no snapshot');
    assert.equal(t.errors.length, 1, label + ' reports an error');
    assert.ok([...t.timers.values()].some(x => x.ms === 3000), label + ' keeps polling');
  }
  // Service ids reach SQL text, so only digits may pass.
  for (const id of ['1; DROP TABLE service', '1 OR 1=1', '-5', '1.5', '', null, 1.5, -1, Number.MAX_SAFE_INTEGER + 2, {}, true]) {
    const t = setup({ responses: happy(serviceTable([[id, 'x', 1, 0, true]]), captureTable([])) });
    await settle();
    assert.equal(t.snapshots.length, 0, `service id ${JSON.stringify(id)} is rejected`);
    assert.equal(t.errors.length, 1);
    assert.equal(queries(t.calls).length, 1, 'no capture query with an unsafe id');
  }
  const services = serviceTable([[1, 'S', 1, 0, true]]);
  const badCaptures = [
    'not json', '[]', 'null', JSON.stringify({ ts: new Date().toISOString(), status: 'accepted', foods: [] }),
    JSON.stringify({ id: '', ts: new Date().toISOString(), status: 'accepted', foods: [] }),
    JSON.stringify({ id: 'a', ts: 'yesterday', status: 'accepted', foods: [] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'maybe', foods: [] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted', foods: 'rice' }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted' }),
    JSON.stringify({ id: 'a', ts: 1767268800000, status: 'accepted', foods: [] }),
    JSON.stringify({ id: 'a', ts: null, status: 'accepted', foods: [] }),
    JSON.stringify({ id: 'a', ts: [new Date().toISOString()], status: 'accepted', foods: [] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted', foods: [null] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted', foods: ['rice'] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted', foods: [[]] }),
    JSON.stringify({ id: 'a', ts: new Date().toISOString(), status: 'accepted', foods: [{ display: 'rice' }, 7] }),
  ];
  for (const text of badCaptures) {
    const t = setup({ responses: happy(services, captureTable([obs('good', 1), text])) });
    await settle();
    assert.equal(t.snapshots.length, 0, `capture ${text.slice(0, 30)} rejects the whole snapshot`);
    assert.equal(t.errors.length, 1, 'one invalid capture is an error, never a partial dashboard');
  }
}

async function testHttpFailuresAndAuthRetry() {
  // 401 then success: a fresh identity is minted once and the query retried.
  let queriesSeen = 0, identities = 0;
  let t = setup({ storage: new Map([['traycer:cloud-reader:https://maincloud.spacetimedb.com:traycer-camera', 'expired']]),
    responses: call => {
      if (call.url.endsWith('/v1/identity')) { identities++; return { body: { token: 'fresh' } }; }
      queriesSeen++;
      if (call.init.headers.Authorization === 'Bearer expired') return { status: 401, body: null };
      return { body: /FROM service/i.test(call.init.body) ? serviceTable([[3, 'S', 3, 0, true]]) : captureTable([]) };
    } });
  await settle();
  assert.equal(identities, 1);
  assert.equal(t.snapshots.length, 1);
  assert.equal([...t.storage.values()][0], 'fresh', 'the replacement token is stored');
  // Persistent 401/403: one retry, then an error; no loop within a read.
  for (const status of [401, 403]) {
    identities = 0;
    t = setup({ responses: call => call.url.endsWith('/v1/identity') ? (identities++, { body: { token: 'x' } }) : { status, body: null } });
    await settle();
    assert.equal(identities, 2, `status ${status}: initial identity plus one renewal`);
    assert.equal(t.errors.length, 1);
    assert.equal(t.snapshots.length, 0);
  }
  for (const status of [500, 404, 429]) {
    t = setup({ responses: call => call.url.endsWith('/v1/identity') ? { body: { token: 'x' } } : { status, body: null } });
    await settle();
    assert.equal(t.errors.length, 1, `HTTP ${status} is an error`);
    assert.equal(queries(t.calls).length, 1, 'non-auth failures are not retried inside a read');
  }
  t = setup({ responses: call => ({ status: 503, body: null }) });
  await settle();
  assert.equal(t.errors.length, 1, 'identity outage is an error');
  t = setup({ responses: () => ({ body: { token: '' } }) });
  await settle();
  assert.equal(t.errors.length, 1, 'an empty token is invalid');
  t = setup({ responses: () => ({ body: {} }) });
  await settle();
  assert.equal(t.errors.length, 1);
}

async function testErrorBodiesAndBodyDeadline() {
  // Plain-text error bodies make json() throw; that must not mask the HTTP failure or leak a controller.
  const plain = { ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token B'); } };
  let t = setup({ responses: call => call.url.endsWith('/identity') ? { body: { token: 't' } } : 'hang' });
  await settle();
  t.calls.at(-1).resolve(plain);
  await settle();
  assert.equal(t.errors.length, 1);
  assert.match(t.errors[0].message, /Cloud query unavailable/, 'the HTTP failure is reported, not the body parse error');
  assert.equal(t.timers.size, 1, 'only the next poll remains: deadline cleared');
  t.dispose();
  assert.equal(t.timers.size, 0);

  // A body that never arrives is covered by the same 8 s deadline.
  t = setup({ responses: call => call.url.endsWith('/identity') ? { body: { token: 't' } } : 'hang' });
  await settle();
  const stalled = t.calls.at(-1);
  // Like a real response body, reading fails once the request's signal aborts.
  stalled.resolve({ ok: true, status: 200, json: () => new Promise((_, reject) =>
    stalled.init.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })))) });
  await settle();
  const deadline = [...t.timers].find(([, x]) => x.ms === 8000);
  assert.ok(deadline, 'the deadline stays armed while the body is read');
  assert.equal(t.errors.length, 0);
  deadline[1].fn();
  await settle();
  assert.equal(t.calls.at(-1).aborted, true, 'the stalled body is aborted');
  assert.equal(t.snapshots.length, 0);
  assert.equal(t.errors.length, 1, 'the stalled body surfaces as one error');
  assert.ok([...t.timers.values()].some(x => x.ms === 3000), 'polling continues');
}

async function testPollingRecoveryAndRefresh() {
  let healthy = true, serviceSeq = 0;
  const t = setup({ responses: call => {
    if (call.url.endsWith('/v1/identity')) return { body: { token: 't' } };
    if (!healthy) throw new Error('network down');
    if (/FROM service/i.test(call.init.body)) return { body: serviceTable([[5, 'S', 5, 0, true]]) };
    return { body: captureTable([obs('a' + serviceSeq++, 1)]) };
  } });
  await settle();
  assert.equal(t.snapshots.length, 1);
  healthy = false;
  t.fire(3000);
  await settle();
  assert.equal(t.snapshots.length, 1, 'a failed poll delivers no snapshot');
  assert.equal(t.errors.length, 1);
  assert.match(t.errors[0].message, /network down/);
  assert.ok([...t.timers.values()].some(x => x.ms === 3000), 'polling continues after an error');
  healthy = true;
  t.fire(3000);
  await settle();
  assert.equal(t.snapshots.length, 2, 'polling recovers on its own');
  assert.equal(t.timers.size, 1, 'exactly one pending poll');

  // refresh() mid-poll joins it; refresh() while idle replaces the pending timer.
  const before = queries(t.calls).length;
  const first = t.reader.refresh();
  const second = t.reader.refresh();
  assert.strictEqual(first, second, 'overlapping refreshes share one read');
  await first; await settle();
  assert.equal(queries(t.calls).length, before + 2, 'one service query and one capture query');
  assert.equal(t.snapshots.length, 3);
  assert.equal(t.timers.size, 1, 'refresh does not stack timers');
}

async function testDeadlineAndDisposal() {
  // 8 s request deadline.
  let t = setup({ responses: call => call.url.endsWith('/v1/identity') ? { body: { token: 't' } } : 'hang' });
  await settle();
  const deadline = [...t.timers].find(([, x]) => x.ms === 8000);
  assert.ok(deadline, 'each request has an 8 second deadline');
  deadline[1].fn();
  await settle();
  assert.equal(t.calls.at(-1).aborted, true);
  assert.equal(t.errors.length, 1);
  assert.equal(t.snapshots.length, 0);

  // Disposal aborts in-flight requests, stops polling, and swallows late responses.
  t = setup({ responses: call => call.url.endsWith('/v1/identity') ? { body: { token: 't' } } : 'hang' });
  await settle();
  const pending = t.calls.at(-1);
  t.dispose();
  await settle();
  assert.equal(pending.aborted, true, 'dispose aborts the request in flight');
  assert.equal(t.timers.size, 0, 'dispose clears the deadline and the poll timer');
  assert.deepEqual([t.snapshots.length, t.errors.length], [0, 0], 'a disposed reader is silent');
  assert.equal(t.reader.refresh() instanceof Promise, true);
  await settle();
  assert.equal(t.calls.length, 2, 'refresh after dispose makes no requests');

  // Disposed between the service query and the capture query.
  let release;
  t = setup({ responses: call => {
    if (call.url.endsWith('/v1/identity')) return { body: { token: 't' } };
    return { body: /FROM service/i.test(call.init.body) ? serviceTable([[1, 'S', 1, 0, true]]) : captureTable([obs('a', 1)]) };
  } });
  t.dispose();
  await settle();
  assert.deepEqual([t.snapshots.length, t.errors.length, t.timers.size], [0, 0, 0], 'no snapshot after dispose');
  t.reader.dispose();
}

async function testCapAtOneThousand() {
  const many = Array.from({ length: 1200 }, (_, i) => obs('o' + i, i % 60, { ts: new Date(Date.UTC(2026, 9, 3, 0, 0, i)).toISOString() }));
  const t = setup({ responses: happy(serviceTable([[1, 'S', 1, 0, true]]), captureTable(many)) });
  await settle();
  assert.equal(t.snapshots[0].observations.length, 1000);
  assert.equal(t.snapshots[0].observations[0].id, 'o1199', 'the newest 1000 are kept');
}

async function testOnDemandPhotos() {
  const jpeg = table(['jpeg', 'mime_type', 'byte_size'], [['ffd86162ffd9', 'image/jpeg', 6]]);
  const t = setup({ responses: call => /FROM tray_snapshot/.test(call.init.body || '') ? { body: jpeg }
    : happy(serviceTable([[1, 'S', 1, 0, true]]), captureTable([obs('a', 1)]))(call) });
  await settle();
  assert.equal(queries(t.calls).some(q => q.includes('tray_snapshot')), false, 'polls never fetch JPEGs');
  const [first, duplicate] = await Promise.all([t.reader.getSnapshot('a'), t.reader.getSnapshot('a')]);
  assert.equal(first, duplicate);
  assert.equal(queries(t.calls).filter(q => q.includes('tray_snapshot')).length, 1, 'concurrent requests deduplicate');
  assert.equal(await t.reader.getSnapshot('a'), first, 'immutable image is cached');
  assert.equal(t.allocated[0].blob.type, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await t.allocated[0].blob.arrayBuffer())], [255, 216, 97, 98, 255, 217]);
  assert.equal(await t.reader.getSnapshot("a' OR 1=1"), null, 'unsafe ID never reaches SQL');
  for (let i = 0; i < 20; i++) await t.reader.getSnapshot('image-' + i);
  assert.equal(t.allocated.length - t.revoked.length, 16, 'object URL cache is bounded');
  t.reader.clearPhotos();
  assert.equal(t.allocated.length, t.revoked.length, 'service switch releases object URLs');
  await t.reader.getSnapshot('a');
  t.dispose();
  assert.equal(t.allocated.length, t.revoked.length, 'navigation releases all object URLs');
  const before = t.calls.length;
  assert.equal(await t.reader.getSnapshot('a'), null);
  assert.equal(t.calls.length, before);
}

async function testMissingInvalidAndCancelledPhotos() {
  for (const row of [[], [['xx', 'image/jpeg', 1]], [['ffd86162ffd9', 'image/png', 6]], [['ffd86162ffd9', 'image/jpeg', 1048577]]]) {
    const t = setup({ responses: call => /FROM tray_snapshot/.test(call.init.body || '')
      ? { body: table(['jpeg', 'mime_type', 'byte_size'], row) } : happy(serviceTable([]), captureTable([]))(call) });
    await settle();
    assert.equal(await t.reader.getSnapshot('a'), null);
    assert.equal(await t.reader.getSnapshot('a'), null);
    assert.equal(queries(t.calls).filter(q => q.includes('tray_snapshot')).length, 1, 'missing/bad photos have a retry cooldown');
    assert.equal(t.allocated.length, 0);
    t.dispose();
  }
  const t = setup({ responses: call => /FROM tray_snapshot/.test(call.init.body || '') ? 'hang'
    : happy(serviceTable([]), captureTable([]))(call) });
  await settle();
  const pending = t.reader.getSnapshot('a');
  await settle();
  t.dispose();
  assert.equal(await pending, null);
  assert.equal(t.calls.at(-1).aborted, true, 'navigation aborts a photo read');
  assert.equal(t.allocated.length, 0);
}

(async () => {
  await testHappyPath();
  await testStoredTokenAndStorageFailures();
  await testNoOpenService();
  await testLatestOpenServiceWins();
  await testMalformedResponsesBecomeErrors();
  await testHttpFailuresAndAuthRetry();
  await testPollingRecoveryAndRefresh();
  await testDeadlineAndDisposal();
  await testErrorBodiesAndBodyDeadline();
  await testCapAtOneThousand();
  await testOnDemandPhotos();
  await testMissingInvalidAndCancelledPhotos();
  console.log('PASS: cloud reader identity, SQL contract, validation, auth retry, polling, deadline, cancellation');
})().catch(error => { console.error(error); process.exitCode = 1; });
