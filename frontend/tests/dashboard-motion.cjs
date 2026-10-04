// Deterministic live-update tests with the actual dashboard controller and DOM.
const assert = require('node:assert/strict');
const { createHarness, routeTemplates, Events, Element } = require('./navigation.cjs');

Element.prototype.getBoundingClientRect = function () {
  return { left: parseFloat(this.style.left) || 0,
    top: this.className === 'tray' ? this.parentNode.children.indexOf(this) * 85 : parseFloat(this.style.top) || 0,
    width: 90, height: 36 };
};
Object.defineProperty(Element.prototype, 'offsetWidth', { get() { return 90; } });

async function main() {
  const h = createHarness('/dashboard', { deferAPI: true });
  const media = Object.assign(new Events(), { matches: false });
  h.context.matchMedia = () => media;
  let now = 0;
  h.context.performance = { now: () => now };
  const animations = [];
  Element.prototype.animate = function (keyframes) {
    let reject;
    const animation = { element: this, keyframes, cancelled: false,
      finished: new Promise((resolve, rejectPromise) => { reject = rejectPromise; }),
      cancel() { this.cancelled = true; reject(new Error('Cancelled')); } };
    animations.push(animation);
    return animation;
  };
  h.run('navigation.js'); h.run('dashboard.js');
  // Mount through the normal router so disposal uses the same lifetime as the app.
  const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
  const start = Date.now() - 20 * 60000;
  const tray = (id, grams, food = 'rice', status = 'accepted') => ({ id, status,
    ts: new Date(start + Number(id) * 60000).toISOString(),
    foods: [{ display: food, est_mass_g: grams, leftover_frac: .7 }] });
  const initial = [tray('1', 100), tray('2', 200, 'salad'), tray('3', 100), tray('4', 200, 'salad')];
  assert.equal(h.sockets.length, 0, 'the dashboard opens no sockets');
  let list = [...initial], serviceId = 1000;
  const deliver = () => h.cloud.snapshot([...list].reverse(), { id: String(serviceId), name: 'Lunch' });
  deliver();
  await h.settle();
  const node = id => h.document.getElementById(id);
  // A cloud poll returns the whole service; `send` is one capture arriving or changing, { reset } a new service.
  const send = o => {
    if (o.reset) { serviceId++; list = []; } else {
      const at = list.findIndex(x => x.id === o.id);
      if (at >= 0) list[at] = o; else list.push(o);
    }
    deliver();
  };
  const step = ms => {
    now = ms;
    const pending = [...h.frames.values()]; h.frames.clear();
    pending.forEach(fn => fn(now));
  };
  const rows = () => node('trayList').querySelectorAll('.tray');
  const oldRow = rows()[0], oldImage = oldRow.querySelector('img');
  const oldRate = node('rateRows').querySelector('.rate');
  const oldBar = oldRate.querySelector('.bar span');
  const oldBins = node('bins').innerHTML, oldDonut = node('donut').innerHTML;
  assert.equal(node('kMass').textContent, '600g');
  deliver();
  assert.equal(node('kMass').textContent, '600g', 'an identical poll changes nothing');
  assert.equal(h.frames.size, 0, 'identical polls start no motion');
  send(tray('5', 400));
  assert.equal(node('kMass').textContent, '600g', 'updates start at the displayed value');
  assert.strictEqual(rows()[1], oldRow, 'new returns preserve existing tray identity');
  assert.strictEqual(rows()[1].querySelector('img'), oldImage, 'loaded snapshots are reused');
  assert.ok(node('rateRows').querySelectorAll('.rate').find(row => row.dataset.key === oldRate.dataset.key).querySelector('.bar span') === oldBar, 'rate bars persist across updates');
  assert.ok(animations.some(a => a.element === oldRow), 'existing rows move into position');
  assert.ok(animations.some(a => a.element === rows()[0] && a.keyframes[0].opacity === 0), 'new arrivals fade in');
  step(200);
  assert.equal(node('kMass').textContent, '881g', 'numbers pass through eased intermediate values');
  assert.notEqual(node('bins').innerHTML, oldBins, 'bar geometry interpolates');
  assert.notEqual(node('donut').innerHTML, oldDonut, 'donut proportions interpolate');
  const intermediate = node('kMass').textContent;
  send(tray('6', 400, 'salad'));
  assert.equal(node('kMass').textContent, intermediate, 'bursts retarget without a numeric jump');
  step(800);
  assert.equal(node('kMass').textContent, '1.40kg', 'units change and exact final totals land');
  assert.equal(node('kTrays').textContent, '6');
  assert.equal(h.frames.size, 0, 'frames stop when settled');

  const animationCount = animations.length;
  send(tray('6', 400, 'salad'));
  assert.equal(h.frames.size, 0, 'unchanged updates do not restart metrics');
  assert.equal(animations.length, animationCount, 'unchanged updates do not restart row motion');
  const reviewedRow = rows()[0], reviewedImage = reviewedRow.querySelector('img');
  send(tray('6', 400, 'salad', 'pending'));
  assert.ok(rows()[0] === reviewedRow && rows()[0].querySelector('img') === reviewedImage, 'review changes preserve the row and its image');
  assert.equal(node('kTraysNote').textContent, '1 pending review', 'review metadata stays current');

  send(tray('7', 800)); step(900);
  media.matches = true; media.dispatchEvent({ type: 'change' });
  assert.equal(node('kMass').textContent, '2.20kg', 'enabling reduced motion settles active values');
  assert.equal(h.frames.size, 0);
  assert.ok(animations.every(a => a.cancelled), 'enabling reduced motion cancels row animations');
  const reducedCount = animations.length;
  send(tray('8', 200));
  assert.equal(node('kMass').textContent, '2.40kg', 'reduced-motion updates are immediate');
  assert.equal(animations.length, reducedCount, 'reduced motion creates no row animations');
  assert.equal(h.frames.size, 0);

  media.matches = false; media.dispatchEvent({ type: 'change' });
  send(tray('9', 200));
  h.document.hidden = true; h.document.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(node('kMass').textContent, '2.60kg', 'hidden tabs settle without a delayed replay');
  assert.equal(h.frames.size, 0);
  h.document.hidden = false;
  send({ reset: true });
  assert.equal(node('kMass').textContent, '0g', 'service reset clears immediately');
  assert.equal(rows().length, 0, 'reset removes stale rows');

  // Supply a fresh service to test leaving while an animation is running.
  list = [...initial];
  deliver();
  await h.settle();
  send(tray('5', 400, 'chicken'));
  step(1600);
  assert.equal(node('kMass').textContent, '1.00kg');
  assert.ok(node('donut').innerHTML.includes('--f-chicken'), 'new food categories grow into the donut');
  send(tray('2', 200, 'salad', 'rejected')); send(tray('4', 200, 'salad', 'rejected'));
  step(2200);
  assert.equal(node('kMass').textContent, '600g', 'rejections animate decreasing totals');
  assert.ok(!node('donut').innerHTML.includes('--f-salad'), 'removed food categories shrink out of the donut');
  assert.ok(rows().every(row => !['2', '4'].includes(row.dataset.key)), 'rejections remove the correct tray rows');
  send(tray('6', 400));
  assert.ok(h.frames.size > 0);
  const oldMain = h.document.querySelector('main'), oldText = node('kMass').textContent;
  h.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(h.frames.size, 0, 'page disposal cancels pending dashboard frames');
  step(3000);
  assert.equal(oldMain.querySelector('#kMass').textContent, oldText, 'disposed content cannot be changed by late frames');
  assert.equal(router.scope.active, false);
  await h.settle();
  assert.equal(h.requests.filter(r => ['/observations', '/health'].includes(r.url.pathname)).length, 0, 'no local camera API calls');
  console.log('PASS: dashboard interpolation, burst retargeting, stable trays and images, review updates, reduced motion, visibility, reset and disposal');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
