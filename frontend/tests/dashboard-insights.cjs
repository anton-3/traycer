// Bounded live batching, shimmer lifetimes, service resets and safe model text.
const assert = require('node:assert/strict');
const { createHarness, routeTemplates } = require('./navigation.cjs');

const tray = (id, grams, status = 'accepted', display = 'rice') => ({ id, status,
  ts: new Date().toISOString(), foods: [{ display, est_mass_g: grams, leftover_frac: .5 }] });
const resolve = (request, data) => request.resolve({ ok: true, json: async () => data });

async function mount(url = '/dashboard', options = {}) {
  const h = createHarness(url, { deferAPI: true, ...options });
  h.run('navigation.js'); h.run('dashboard.js');
  h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
  return h;
}

async function cloudStates() {
  const text = (h, id) => h.document.getElementById(id).textContent;
  // A failed first read: no sample data on a live page, no Gemini calls, and recovery on its own.
  let h = await mount();
  assert.equal(text(h, 'serviceMeta'), 'Connecting to cloud…');
  h.cloud.error();
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), '—');
  assert.equal(h.document.getElementById('sourceTag').hidden, true, 'no sample-data tag on a live page');
  assert.equal(h.document.getElementById('trayList').querySelectorAll('.tray').length, 0, 'sample trays are never shown after a live error');
  assert.equal(text(h, 'kTrays'), '0');
  assert.equal(text(h, 'kMass'), '0g');
  assert.ok(!h.requests.some(r => r.url.pathname === '/insights'), 'sample data never goes to Gemini');
  assert.ok(![...h.timers.values()].some(t => t.interval), 'no fixture ticker');
  const cachedRead = h.requests.find(r => r.url.pathname === '/core-loop/camera');
  assert.ok(cachedRead, 'cloud failure requests the saved camera cache');
  resolve(cachedRead, { service: h.cloud.service, observations: [] });
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'Lunch service', 'cached data does not claim a live cloud connection');
  const tray1 = tray('a', 100);
  h.cloud.snapshot([tray1]);
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'Lunch service · Cloud connected');
  assert.equal(text(h, 'kTrays'), '1');

  // Errors keep the last snapshot on screen and say so.
  const mass = text(h, 'kMass'), rows = h.document.getElementById('trayList').querySelectorAll('.tray').length;
  h.cloud.error(new Error('offline'));
  h.cloud.error(new Error('offline again'));
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'Lunch service');
  assert.equal(text(h, 'kMass'), mass, 'the last snapshot is preserved');
  assert.equal(text(h, 'kTrays'), '1');
  assert.equal(h.document.getElementById('trayList').querySelectorAll('.tray').length, rows);
  assert.equal(h.document.getElementById('sourceTag').hidden, true);
  h.cloud.snapshot([tray1, tray('b', 50)]);
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'Lunch service · Cloud connected', 'a later snapshot restores the connected state');
  assert.equal(text(h, 'kTrays'), '2');

  for (const request of h.requests.filter(r => r.url.pathname === '/core-loop/camera' && r !== cachedRead)) resolve(request, { service: h.cloud.service, observations: [tray1] });
  await h.settle();
  assert.equal(text(h, 'kTrays'), '2', 'late cache reads cannot replace newer live data');

  // No open service clears the page; a new service id replaces the old data at once.
  h.cloud.snapshot([], null);
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'No open service');
  assert.equal(text(h, 'kTrays'), '0');
  assert.equal(h.document.getElementById('trayList').querySelectorAll('.tray').length, 0);
  h.cloud.snapshot([tray('z', 10)], { id: '2', name: 'Dinner' });
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), 'Dinner service · Cloud connected');
  assert.equal(text(h, 'kTrays'), '1');

  // Returning to a hidden tab refreshes immediately; hiding does not.
  const reader = h.cloud.live();
  h.document.hidden = true; h.document.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(reader.refreshes, 0);
  h.document.hidden = false; h.document.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(reader.refreshes, 1, 'visible again triggers a cloud refresh');
  h.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(reader.disposed, true, 'page disposal disposes the reader');

  // The cloud script failed to load: say so, never fabricate trays.
  h = await mount('/dashboard', { cloud: false });
  await h.settle();
  assert.equal(text(h, 'serviceMeta'), '—');
  assert.equal(h.document.getElementById('sourceTag').hidden, true);
  assert.equal(text(h, 'kTrays'), '0');
  assert.equal(h.requests.length, 0, 'no fallback to the local camera API');

  // Opening the HTML file directly is the only sample-data preview.
  h = createHarness('file:///tmp/dashboard.html', { pageFile: 'dashboard.html' });
  h.run('navigation.js'); h.run('dashboard.js');
  h.context.TraycerNavigation.start({ routes: routeTemplates(h.files), initialPath: '/dashboard' });
  await h.settle();
  assert.equal(h.cloud.instances.length, 0, 'file previews never contact the cloud');
  assert.equal(text(h, 'serviceMeta'), 'Sample service');
  assert.equal(h.document.getElementById('sourceTag').hidden, false);
  assert.ok(!h.requests.some(r => r.url.pathname === '/insights'));
}

async function main() {
  const h = createHarness('/dashboard', { deferAPI: true });
  let now = Date.now();
  h.context.Date = class extends Date { static now() { return now; } };
  const timer = ms => [...h.timers].find(([, t]) => t.ms === ms && !t.interval);
  const fire = ms => {
    const entry = timer(ms);
    assert.ok(entry, `a ${ms}ms timer is scheduled`);
    now += ms;
    h.timers.delete(entry[0]); entry[1].fn();
  };
  h.run('navigation.js'); h.run('dashboard.js');
  h.context.TraycerNavigation.register('/simulation', () => {});
  const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
  const node = id => h.document.getElementById(id);
  const requests = () => h.requests.filter(r => r.url.pathname === '/insights');
  assert.equal(h.sockets.length, 0, 'no observation socket');
  let list = [tray('a', 100), tray('b', 50, 'pending', 'salad'), tray('c', 999, 'rejected')], serviceId = 1;
  const deliver = () => h.cloud.snapshot([...list].reverse(), { id: String(serviceId), name: 'Lunch' });
  // One capture arriving or changing in the next cloud poll; { reset } is a new service.
  const send = observation => {
    if (observation.reset) { serviceId++; list = []; } else {
      const at = list.findIndex(o => o.id === observation.id);
      if (at >= 0) list[at] = observation; else list.push(observation);
    }
    deliver();
  };
  assert.equal(requests().length, 0, 'nothing is sent before the first snapshot');
  assert.equal(node('serviceMeta').textContent, 'Connecting to cloud…');
  deliver();
  await h.settle();
  assert.equal(node('serviceMeta').textContent, 'Lunch service · Cloud connected');
  // The Gemini attribution is a wordmark image, so its name lives in the alt text, not the heading text.
  assert.equal(node('insightsTitle').textContent, 'Insights (powered by )');
  assert.equal(node('insightsTitle').querySelector('img').getAttribute('alt'), 'Gemini', 'the wordmark names Gemini');
  assert.equal(node('insightsNote'), null, 'metadata line is removed');
  assert.match(node('insightsGlance').textContent, /150 g/);
  assert.match(node('insightsGlance').textContent, /67%/);
  assert.equal(node('insightsLoading').hidden, false);
  assert.equal(node('insightsOutput').getAttribute('aria-busy'), 'true');
  const initialTimer = timer(800)[0];
  for (let i = 0; i < 100; i++) send(tray('a', 100 + i));
  assert.equal(timer(800)[0], initialTimer, 'continuous arrivals cannot postpone the first batch');
  fire(800);
  assert.equal(requests().length, 1);
  const first = requests()[0];
  assert.equal(first.init.method, 'POST', 'the cloud snapshot is posted for summarizing');
  assert.equal(new Headers(first.init.headers).get('content-type'), 'application/json');
  const sent = JSON.parse(first.init.body);
  assert.deepEqual(Object.keys(sent), ['observations'], 'only the captures are sent; totals are the server\'s job');
  assert.deepEqual(sent.observations.map(o => o.id).sort(), ['a', 'b', 'c'], 'the whole snapshot is sent, rejected included');
  assert.deepEqual(sent.observations.find(o => o.id === 'a').foods, list.find(o => o.id === 'a').foods);
  assert.ok(sent.observations.every(o => !('label' in o) && !('_new' in o)), 'display-only fields never leave the browser');
  assert.ok(requests().every(r => r.url.pathname === '/insights'));
  resolve(requests()[0], { status: 'ready', summary: '<script>plain text only</script>', refresh_after: 15 });
  await h.settle();
  assert.equal(node('insightsSummary').textContent, '<script>plain text only</script>');
  assert.equal(node('insightsSummary').children.length, 0, 'model text never becomes HTML');
  assert.equal(node('insightsLoading').hidden, true);
  assert.equal(node('insightsOutput').getAttribute('aria-busy'), 'false');
  assert.ok(!timer(15000), 'unchanged totals do not poll Gemini');

  send(tray('d', 100));
  const cooldownTimer = timer(15000)[0];
  for (let i = 0; i < 100; i++) send(tray('d', 100 + i));
  assert.equal(timer(15000)[0], cooldownTimer, 'bursts join one cooldown batch');
  assert.equal(node('insightsSummary').hidden, false, 'completed summary stays visible during cooldown');
  fire(15000);
  assert.equal(requests().length, 2);
  assert.equal(node('insightsLoading').hidden, false, 'generation shows shimmer');
  for (let i = 0; i < 100; i++) send(tray('e', i + 1));
  assert.equal(requests().length, 2, 'only one request is in flight');
  assert.equal(JSON.parse(requests()[1].init.body).observations.find(o => o.id === 'd').foods[0].est_mass_g, 199, 'a request carries the data as of sending');
  resolve(requests()[1], { status: 'ready', summary: 'Completed snapshot.', refresh_after: 15 });
  await h.settle();
  assert.equal(node('insightsSummary').textContent, 'Completed snapshot.', 'incoming data does not starve completed summaries');
  assert.ok(timer(15000), 'one follow-up includes data arriving during generation');
  fire(15000);
  resolve(requests()[2], { status: 'waiting', retry_after: 6 });
  await h.settle();
  assert.equal(node('insightsSummary').textContent, 'Completed snapshot.');
  assert.equal(node('insightsSummary').hidden, false, 'server cooldown preserves completed text');
  fire(6000);
  assert.ok(JSON.parse(requests()[3].init.body).observations.some(o => o.id === 'e'), 'the follow-up includes captures that arrived during generation');
  resolve(requests()[3], { status: 'ready', summary: 'Latest totals.', refresh_after: 15 });
  await h.settle();
  assert.ok(!timer(15000), 'follow-up stops once current totals are summarized');

  send(tray('f', 100));
  fire(15000);
  const stale = requests().at(-1);
  send({ reset: true });
  resolve(stale, { status: 'ready', summary: 'PREVIOUS SERVICE' });
  await h.settle();
  assert.equal(node('insightsSummary').textContent, 'Waiting for tray captures.');
  assert.equal(node('insightsLoading').hidden, true, 'reset removes loading state');
  await router.navigate('/simulation');
  assert.equal(h.timers.size, 0, 'navigation removes all dashboard timers');

  await cloudStates(routeTemplates);
  console.log('PASS: cloud snapshot posts, bounded bursts, one in-flight request, cooldowns, latest-data follow-up, shimmer, safe text, reset and disposal');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
