// On-demand dashboard snapshot reads and photo lifetime guards.
const assert = require('node:assert/strict');
const { createHarness, routeTemplates } = require('./navigation.cjs');

class PhotoObserver {
  constructor(callback) { this.callback = callback; this.nodes = new Set(); this.disconnected = false; }
  observe(node) { this.nodes.add(node); }
  unobserve(node) { this.nodes.delete(node); }
  disconnect() { this.disconnected = true; this.nodes.clear(); }
  show(node, isIntersecting = true) {
    this.callback([{ target: node, isIntersecting }]);
  }
}

const deferred = () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
};

async function main() {
  const h = createHarness('/dashboard', { deferAPI: true });
  const observers = [];
  h.context.IntersectionObserver = class extends PhotoObserver {
    constructor(callback, options) { super(callback, options); observers.push(this); }
  };
  h.run('navigation.js');
  h.run('dashboard.js');
  const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
  const reader = h.cloud.live();
  const observer = observers[0];
  assert.ok(reader && observer, 'dashboard mounts its cloud reader and visibility observer');

  const pending = [];
  const photoCalls = [];
  reader.getSnapshot = id => {
    photoCalls.push(id);
    const item = deferred();
    pending.push(item);
    return item.promise;
  };
  let clears = 0, disposals = 0;
  const clearPhotos = reader.clearPhotos.bind(reader), dispose = reader.dispose.bind(reader);
  reader.clearPhotos = () => { clears++; clearPhotos(); };
  reader.dispose = () => { disposals++; dispose(); };

  const service = { id: 'one', name: 'Lunch' };
  const capture = (id, serviceId = 'one') => ({ id, status: 'accepted', ts: '2026-10-04T12:00:00.000Z', foods: [], service: { id: serviceId, name: 'Lunch' } });
  const deliver = (ids, serviceId = 'one') => h.cloud.snapshot(ids.map(id => capture(id, serviceId)), { id: serviceId, name: 'Lunch' });

  deliver(['a', 'b']);
  await h.settle();
  const images = h.document.querySelectorAll('#trayList img[data-snapshot-id]');
  assert.equal(images.length, 2);
  assert.deepEqual(photoCalls, [], 'snapshot images are not fetched until the observer reports visibility');

  observer.show(images[0]);
  await h.settle();
  assert.deepEqual(photoCalls, ['b'], 'only the visible photo is fetched');
  pending[0].resolve('blob:loaded-photo');
  await h.settle();
  assert.equal(images[0].src, 'blob:loaded-photo');

  deliver(['a', 'b']);
  await h.settle();
  assert.strictEqual(h.document.querySelector('#trayList img[data-snapshot-id="b"]'), images[0], 'metadata polling preserves loaded image nodes');
  assert.deepEqual(photoCalls, ['b'], 'metadata polls do not re-fetch an image with a URL');

  // A missing photo is eligible for another read after a later metadata poll.
  observer.show(images[1]);
  await h.settle();
  assert.deepEqual(photoCalls, ['b', 'a']);
  pending[1].resolve(null);
  await h.settle();
  deliver(['a', 'b']);
  await h.settle();
  assert.deepEqual(photoCalls, ['b', 'a', 'a'], 'a missing visible photo is retried on the next poll');
  pending[2].resolve('blob:retried-photo');
  await h.settle();
  assert.equal(images[1].src, 'blob:retried-photo');

  // A new service removes old rows, revokes cached photos through the reader,
  // and ignores a response that finishes for a detached image.
  deliver(['late'], 'one');
  await h.settle();
  const lateImage = h.document.querySelector('#trayList img[data-snapshot-id="late"]');
  observer.show(lateImage);
  await h.settle();
  assert.equal(photoCalls.at(-1), 'late');
  const clearsBeforeServiceChange = clears;
  deliver([], 'two');
  await h.settle();
  assert.equal(clears, clearsBeforeServiceChange + 1, 'changing service clears the prior photo cache');
  assert.equal(lateImage.isConnected, false);
  pending.at(-1).resolve('blob:late-service-photo');
  await h.settle();
  assert.equal(lateImage.src, '', 'a completed request cannot assign a photo to a detached row');

  // Generated captures keep their neutral local thumbnail, without a cloud JPEG upload.
  h.cloud.snapshot([{ ...capture('synthetic', 'two'), source: 'synthetic' }], { id: 'two', name: 'Lunch' });
  await h.settle();
  const syntheticImage = h.document.querySelector('#trayList img[data-snapshot-id="synthetic"]');
  assert.equal(syntheticImage.src, '/observations/synthetic/snapshot.jpg');
  const readsBeforeSynthetic = photoCalls.length;
  observer.show(syntheticImage);
  await h.settle();
  assert.equal(photoCalls.length, readsBeforeSynthetic);

  // Navigation disposal disconnects observation and drops late completions.
  deliver(['nav-late'], 'two');
  await h.settle();
  const navigationImage = h.document.querySelector('#trayList img[data-snapshot-id="nav-late"]');
  observer.show(navigationImage);
  await h.settle();
  assert.equal(photoCalls.at(-1), 'nav-late');
  h.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(observer.disconnected, true, 'navigation cleanup disconnects the visibility observer');
  assert.equal(disposals, 1, 'navigation cleanup disposes the cloud reader');
  pending.at(-1).resolve('blob:late-navigation-photo');
  await h.settle();
  assert.equal(navigationImage.src, '', 'a completed request cannot assign a photo after navigation cleanup');
  assert.equal(router.scope.active, false);
  console.log('PASS: on-demand snapshot reads, loaded-image reuse, missing-photo retry, service cleanup and late-result guards');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
