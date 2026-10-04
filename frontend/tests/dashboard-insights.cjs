// Bounded live batching, shimmer lifetimes, service resets and safe model text.
const assert = require('node:assert/strict');
const { createHarness, routeTemplates } = require('./navigation.cjs');

const tray = (id, grams, status = 'accepted', display = 'rice') => ({ id, status,
  ts: new Date().toISOString(), foods: [{ display, est_mass_g: grams, leftover_frac: .5 }] });
const resolve = (request, data) => request.resolve({ ok: true, json: async () => data });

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
  const socket = h.sockets.find(s => s.url.endsWith('/ws/observations'));
  const send = observation => socket.onmessage({ data: JSON.stringify(observation) });
  resolve(h.requests.find(r => r.url.pathname === '/observations'), [tray('a', 100), tray('b', 50, 'pending', 'salad'), tray('c', 999, 'rejected')]);
  resolve(h.requests.find(r => r.url.pathname === '/health'), { connected: true });
  await h.settle();
  assert.equal(node('insightsTitle').textContent, 'Insights (powered by Gemini)');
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
  assert.equal(requests()[0].init.body, undefined, 'the server reads actual captures itself');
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

  const offline = createHarness('/dashboard', { deferAPI: true });
  offline.run('navigation.js'); offline.run('dashboard.js');
  offline.context.TraycerNavigation.start({ routes: routeTemplates(offline.files) });
  offline.requests.filter(r => ['/observations', '/health'].includes(r.url.pathname)).forEach(r => r.reject(new Error('offline')));
  await offline.settle();
  assert.match(offline.document.getElementById('insightsSummary').textContent, /Connect the camera service/);
  assert.ok(!offline.requests.some(r => r.url.pathname === '/insights'), 'fixtures never go to Gemini');
  console.log('PASS: bounded bursts, one in-flight request, cooldowns, latest-data follow-up, shimmer, safe text, reset and disposal');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
