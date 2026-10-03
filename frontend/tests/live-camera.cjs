// Deterministic UI contract checks without sending test captures to a real camera.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
class Node {
  constructor() { this.dataset = {}; this.children = []; this.events = {}; this.className = ''; }
  addEventListener(name, handler) { this.events[name] = handler; }
  replaceChildren() { this.children = []; this.innerHTML = ''; }
  insertBefore(child, sibling) {
    const old = this.children.indexOf(child);
    if (old >= 0) this.children.splice(old, 1);
    const index = sibling ? this.children.indexOf(sibling) : this.children.length;
    this.children.splice(index, 0, child);
  }
  remove() {}
}
const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, new Node()]));
const get = id => { assert.ok(nodes.has(id), 'UI references missing element: ' + id); return nodes.get(id); };
let health = { connected: false, frames: 0, fps: 0, observations: 0, detector: 'yolo-world', mode: 'live' };
let failHealth = false;
let captureCalls = 0;
const timers = [], sockets = [];
const tick = () => new Promise(setImmediate);
const ctx = {
  console, Date, Map, Number, String, Math, JSON, Error, AbortController,
  document: { getElementById: get, createElement: () => new Node() },
  location: { protocol: 'http:', host: 'localhost:8000' },
  setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
  clearTimeout() {}, setInterval() {},
  WebSocket: class { constructor(url) { this.url = url; sockets.push(this); } },
  fetch: async (url, options) => {
    if (url === '/health' && failHealth) throw new Error('offline');
    let data = url === '/health' ? health : [];
    if (url === '/capture') {
      captureCalls++;
      assert.equal(options.method, 'POST');
      data = { id: 'test-capture', ts: new Date().toISOString(), foods: [], trigger: 'manual', status: 'pending' };
    }
    return { ok: true, json: async () => data };
  }
};
vm.runInNewContext(source, ctx);
const frame = () => sockets[0].onmessage({ data: JSON.stringify({ ts: new Date().toISOString(), frame_id: 4, detections: [{ cls: 'pizza', conf: .64 }] }) });
const poll = async () => { const index = timers.findIndex(t => t.ms === 2000); assert.ok(index >= 0); timers.splice(index, 1)[0].fn(); await tick(); };
(async () => {
  await tick();
  assert.equal(get('captureBtn').disabled, true, 'disconnected source cannot capture');
  frame();
  assert.equal(get('itemCount').textContent, '', 'a cached frame must not appear live while disconnected');
  health = { ...health, connected: true, frames: 4, fps: 12 };
  await poll();
  frame();
  assert.equal(get('feedOverlay').hidden, true);
  assert.equal(get('itemCount').textContent, 1);
  assert.match(get('dets').innerHTML, /64%/);
  assert.equal(get('captureBtn').disabled, false);
  const capturing = get('captureBtn').events.click();
  assert.equal(get('captureBtn').disabled, true, 'capture cannot be submitted twice');
  await capturing;
  assert.equal(captureCalls, 1);
  assert.equal(get('obsList').children.length, 1, 'new capture appears in review log');
  sockets[0].onmessage({ data: JSON.stringify({ ts: '2000-01-01T00:00:00Z', frame_id: 1, detections: [] }) });
  assert.equal(get('captureBtn').disabled, true);
  assert.equal(get('itemCount').textContent, '');
  failHealth = true;
  await poll();
  assert.equal(get('cameraStatus').textContent, 'Service unavailable');
  assert.equal(get('feedOverlay').hidden, false);
  assert.equal(get('liveIndicator').hidden, true);
  failHealth = false;
  await poll();
  frame();
  assert.equal(get('feedOverlay').hidden, true);
  assert.equal(get('liveIndicator').hidden, false);
  assert.equal(get('liveBadge').textContent, 'Live');
  console.log('PASS: live/disconnected/stale/offline/recovery states; confidence; capture submission and review log');
})().catch(error => { console.error(error); process.exitCode = 1; });
