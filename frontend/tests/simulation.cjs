// Simulator loading is a network boundary: reject unsafe addresses and retain
// the preview until the separate service responds and its frame has loaded.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/simulation.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/simulation.html'), 'utf8');

class Node {
  constructor() {
    this.dataset = {}; this.events = {}; this.children = []; this.attributes = {};
    this.hidden = false; this.disabled = false; this.textContent = ''; this.innerHTML = '';
    this.parentElement = { dataset: {} };
    const classes = new Set();
    this.classList = { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) };
  }
  addEventListener(name, callback) { this.events[name] = callback; }
  appendChild(child) { this.children.push(child); queueMicrotask(() => child.events.load?.()); }
  setAttribute(key, value) { this.attributes[key] = value; }
  remove() { this.removed = true; }
  focus() { this.focused = true; }
}
function setup(address = 'http://localhost:8010/simulation', online = true, body = '<title>Traycer Agent Sim</title>', responseType = 'cors', bundle = null) {
  const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, new Node()]));
  const get = id => { assert.ok(nodes.has(id), `Missing simulation UI element: ${id}`); return nodes.get(id); };
  get('simEmbed').dataset.simUrl = 'http://localhost:5183';
  const requests = [];
  const timers = new Map(); let timerId = 0;
  vm.runInNewContext(source, {
    localStorage: {getItem:()=>bundle ? JSON.stringify(bundle) : null,setItem(){}},
    console: {warn(){},log:console.log,error:console.error}, URL, URLSearchParams, String, Error, Array, Promise, AbortController,
    location: new URL(address),
    document: { getElementById: get, createElement: () => new Node() },
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    fetch: async (url, options) => {
      if (url === '/core-loop/demo') return {ok:online && !!bundle,json:async()=>bundle || {error:'no saved bundle'}};
      requests.push({ url, options });
      if (!online || url === '/recipes') throw new Error('offline');
      return { ok: true, type: responseType, text: async () => body };
    },
  });
  return { get, requests };
}

(async () => {
  for (const unsafe of ['javascript:alert(1)', 'data:text/html,test', 'https://user:password@example.com']) {
    const { get, requests } = setup(`http://localhost:8010/simulation?sim=${encodeURIComponent(unsafe)}`);
    assert.equal(get('simLoad').disabled, true);
    assert.equal(get('simOpen').hidden, true);
    await get('simLoad').events.click();
    assert.equal(requests.length, 0, 'unsafe addresses never produce a request');
  }
  const secure = setup('https://example.com/simulation');
  assert.equal(secure.get('simLoad').disabled, true, 'mixed-content frames are rejected');

  for (const wrong of [setup(undefined, true, '<title>Error</title>'), setup(undefined, true, undefined, 'opaque')]) {
    await wrong.get('simLoad').events.click();
    assert.equal(wrong.get('simEmbed').children.length, 0, 'wrong apps and opaque responses cannot be declared connected');
    assert.equal(wrong.get('simPlaceholder').hidden, false);
  }

  const offline = setup('http://localhost:8010/simulation', false);
  await offline.get('simLoad').events.click();
  assert.equal(offline.get('simPlaceholder').hidden, false, 'unavailable simulator preserves the preview');
  assert.equal(offline.get('simEmbed').children.length, 0, 'unavailable simulator never mounts an error iframe');
  assert.equal(offline.get('simLoad').disabled, false, 'a failed connection can be retried');
  assert.equal(offline.get('simStatus').hidden, true, 'technical failure stays in console');
  await offline.get('generate').events.click();
  assert.equal(offline.get('recipeMsg').textContent, '', 'failed reads retain the last loaded recipe values');

  const connected = setup('http://192.168.1.10:8010/simulation');
  const { get } = connected;
  const first = get('simLoad').events.click();
  await get('simLoad').events.click();
  await first;
  assert.equal(connected.requests.length, 1, 'double clicks do not mount duplicate frames');
  assert.equal(connected.requests[0].url, 'http://192.168.1.10:5183/', 'other devices use the same host for the simulator');
  const frame = get('simEmbed').children[0];
  assert.match(frame.attributes.sandbox, /allow-scripts/);
  assert.equal(frame.referrerPolicy, 'no-referrer');
  assert.equal(frame.hidden, false);
  assert.equal(get('simPlaceholder').hidden, true);
  assert.equal(get('simSessionBar').hidden, false);
  get('simReset').events.click();
  assert.equal(frame.removed, true);
  assert.equal(get('simPlaceholder').hidden, false);
  assert.equal(get('simSessionBar').hidden, true);
  assert.equal(get('simLoad').focused, true, 'returning to preview restores keyboard focus');
  const bundle={previewRunId:'saved-preview',test:{seed:42,comparison:{baseline:100,candidate:110,savingsPercent:-10,verdict:'increased waste'},runs:[{metrics:{completedReturns:{byFood:{pizza:{waste:4000}}}}},{},{metrics:{completedReturns:{byFood:{flatbread:{waste:4400}}}}}]},cameraReference:{counts:{eligible:202},gramsPerTray:92},recommendation:{explanation:'Reuse unserved dough.',menu:[{name:'Small flatbread',servings:40,maxGrams:100,ingredients:[{name:'Dough',quantity:4000,unit:'g',addition:false}],steps:['Bake unserved dough.']} ]}};
  const saved=setup(undefined,false,undefined,'cors',bundle);
  assert.match(saved.get('completedSavings').textContent,/10.0% more waste/);
  assert.match(saved.get('comparisonRows').innerHTML,/110.0/);
  assert.match(saved.get('recipes').innerHTML,/Dough, 4000 g/);
  assert.match(saved.get('simOpen').href,/run=saved-preview/);
  const before=saved.get('recipes').innerHTML;await saved.get('generate').events.click();
  assert.equal(saved.get('recipes').innerHTML,before,'request failures preserve cached recommendation');
  console.log('PASS: simulation address validation, unavailable service, retry, duplicate prevention, embedding, preview restoration, recipe labels');
})().catch(error => { console.error(error); process.exitCode = 1; });
