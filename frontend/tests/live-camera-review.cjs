// Live capture cards: automatic VLM review labels, reasons (escaped), legacy compatibility.
// Same mock-socket harness as live-camera.cjs; never touches a real camera.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
class Node {
  constructor() { this.dataset = {}; this.children = []; this.events = {}; this.className = ''; this.innerHTML = ''; }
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
let stored = [];
const ts = n => new Date(Date.UTC(2026, 0, 1, 12, 0, n)).toISOString();
const obs = (id, n, extra = {}) => ({ id, ts: ts(n), foods: [], trigger: 'auto', status: 'pending', ...extra });
const timers = [], sockets = [];
const tick = () => new Promise(setImmediate);
const ctx = {
  console, Date, Map, Number, String, Math, JSON, Error, AbortController,
  document: { getElementById: get, createElement: () => new Node() },
  location: { protocol: 'http:', host: 'localhost:8000' },
  setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
  clearTimeout() {}, setInterval() {},
  WebSocket: class { constructor(url) { this.url = url; sockets.push(this); } },
  fetch: async url => ({ ok: true, json: async () => (url === '/health' ? { connected: true, frames: 1, fps: 10, observations: 0, detector: 'yolo-world', mode: 'live' } : url.startsWith('/observations') ? stored : []) })
};
vm.runInNewContext(source, ctx);
const obsSocket = () => sockets.find(s => /observations/.test(s.url)) || sockets[sockets.length - 1];
const push = o => obsSocket().onmessage({ data: JSON.stringify(o) });
const card = id => get('obsList').children.find(c => c.dataset.id === id);
const ai = { reviewed_by: 'vlm', review_reason: 'Tray with rice and chicken' };
(async () => {
  await tick();
  // Legacy payloads (no review metadata) render exactly as before, with no AI label.
  push(obs('legacy', 1));
  assert.match(card('legacy').innerHTML, /Pending review/);
  assert.doesNotMatch(card('legacy').innerHTML, /by AI|AI review|undefined|null/);

  // VLM auto accept / reject: status pill, AI attribution and the model's reason are visible.
  push(obs('acc', 2, { status: 'accepted', ...ai }));
  assert.match(card('acc').innerHTML, /Accepted by AI/);
  assert.match(card('acc').innerHTML, /AI review:/);
  assert.match(card('acc').innerHTML, /Tray with rice and chicken/);
  assert.match(card('acc').className, /accepted/);
  push(obs('rej', 3, { status: 'rejected', reviewed_by: 'vlm', review_reason: 'Not a food item' }));
  assert.match(card('rej').innerHTML, /Rejected by AI/);
  assert.match(card('rej').innerHTML, /Not a food item/);

  // Staff and system decisions are not attributed to the AI.
  push(obs('man', 4, { status: 'accepted', reviewed_by: 'manual', review_reason: null }));
  assert.match(card('man').innerHTML, /Accepted/);
  assert.doesNotMatch(card('man').innerHTML, /by AI|AI review/);
  assert.doesNotMatch(card('man').innerHTML, /null|undefined/);
  push(obs('sys', 5, { status: 'rejected', reviewed_by: 'system', review_reason: 'Counted on the tray instead' }));
  assert.doesNotMatch(card('sys').innerHTML, /by AI|AI review/);
  assert.match(card('sys').innerHTML, /Counted on the tray instead/);

  // A pending observation with a reason (low confidence) shows why it still needs staff.
  push(obs('unsure', 6, { status: 'pending', review_reason: 'Blurry, two dishes overlap' }));
  assert.match(card('unsure').innerHTML, /Pending review/);

  // Reasons are model text: they must be escaped.
  const evil = '<img src=x onerror=alert(1)>"&';
  push(obs('xss', 7, { status: 'rejected', reviewed_by: 'vlm', review_reason: evil }));
  assert.doesNotMatch(card('xss').innerHTML, /<img src=x onerror/);
  assert.match(card('xss').innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);

  // A later update with the same status but a new reviewer/reason re-renders the card (cache key covers it).
  push(obs('acc', 2, { status: 'accepted', reviewed_by: 'manual', review_reason: null }));
  assert.doesNotMatch(card('acc').innerHTML, /Tray with rice and chicken/);
  assert.doesNotMatch(card('acc').innerHTML, /by AI|AI review/);
  push(obs('acc', 2, { status: 'rejected', reviewed_by: 'system', review_reason: 'Counted on the tray instead' }));
  assert.match(card('acc').innerHTML, /Rejected/);
  assert.match(get('obsMeta').textContent, /\d+ total · \d+ pending/);
  assert.equal(get('obsMeta').textContent, '7 total · 2 pending');

  // Zero-food accepted captures (empty dish) read as a valid zero-waste return; failures keep the plain label.
  const est = (items, error) => ({ provider: 'anthropic', model: 'm', latency_ms: 1, items, summary: null, error: error || null });
  push(obs('empty', 9, { status: 'accepted', ...ai, vlm: est([]) }));
  assert.match(card('empty').innerHTML, /No food left/);
  push(obs('emptyfail', 10, { status: 'pending', vlm: est([], 'timeout') }));
  assert.match(card('emptyfail').innerHTML, /No food identified/);
  assert.doesNotMatch(card('emptyfail').innerHTML, /No food left/);
  assert.match(card('emptyfail').innerHTML, /Automatic review unavailable/);
  push(obs('manempty', 11, { status: 'accepted', reviewed_by: 'manual', vlm: est([]) }));
  assert.match(card('manempty').innerHTML, /No food left|No food identified/);
  // Pending cards surface the VLM's own review reason even when its decision was not applied.
  push(obs('lowconf', 12, { status: 'pending', vlm: { ...est([]), review: { decision: 'accepted', confidence: 0.5, reason: 'Maybe a tray' } } }));
  assert.match(card('lowconf').innerHTML, /Maybe a tray/);
  assert.doesNotMatch(card('lowconf').innerHTML, /by AI/);

  // Staff controls stay available on auto-reviewed cards so a human can override the AI.
  push(obs('ovr', 8, { status: 'accepted', ...ai }));
  assert.match(card('ovr').innerHTML, /data-act="reject"/);
  assert.match(card('ovr').innerHTML, /data-act="accept"/);
  console.log('PASS: VLM auto-review labels, reasons, escaping, legacy and override rendering');
})().catch(error => { console.error(error); process.exitCode = 1; });
