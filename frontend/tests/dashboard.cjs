// Aggregation contract for the dashboard: what counts, how grams become CO2e and cost, how bins fall.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/dashboard.js'), 'utf8');
class Node {
  constructor() { this.dataset = {}; this.style = { setProperty() {} }; this.classList = { toggle() {}, add() {}, remove() {} }; this.innerHTML = ''; this.textContent = ''; this.hidden = false; this.className = ''; this.clientWidth = 800; }
  addEventListener() {} setAttribute() {} querySelectorAll() { return []; } insertAdjacentHTML() {} appendChild() {}
}
const nodes = new Map();
const ctx = {
  console, Date, Map, Set, Number, String, Math, JSON, Error, Array, Object, Promise, AbortController, Intl,
  document: { getElementById: id => nodes.get(id) || nodes.set(id, new Node()).get(id), querySelectorAll: () => [], createElement: () => new Node() },
  location: { protocol: 'file:', host: '', search: '' },
  matchMedia: () => ({ matches: true }),
  setTimeout: () => 0, clearTimeout() {}, setInterval() {},
  fetch: async () => { throw new Error('offline'); },
  WebSocket: class {}, ResizeObserver: class { observe() {} },
  window: {},
};
ctx.globalThis = ctx;
vm.runInNewContext(source, ctx);
const { summarize, foodGrams, fixtures } = ctx.TraycerDashboard;

const t = min => new Date(Date.UTC(2026, 9, 3, 12, min)).toISOString();
const obs = [
  { id: 'a', ts: t(2), status: 'accepted', foods: [{ display: 'rice', est_mass_g: 100, leftover_frac: 0.6 }, { display: 'fries', est_mass_g: 50, leftover_frac: 0.4 }] },
  { id: 'b', ts: t(7), status: 'pending', foods: [{ display: 'chicken', leftover_level: 'most' }] },
  { id: 'c', ts: t(9), status: 'rejected', foods: [{ display: 'rice', est_mass_g: 999 }] },
];
const s = summarize(obs, { now: Date.UTC(2026, 9, 3, 12, 12), serviceStart: Date.UTC(2026, 9, 3, 12, 0) });
assert.equal(s.trays, 2, 'rejected trays are not counted');
assert.equal(s.pending, 1);
assert.equal(foodGrams(obs[1].foods[0]), 0.6 * 150, 'leftover level falls back to the portion table');
assert.equal(foodGrams({ display: 'Chicken', leftover_frac: 0.6 }), 0.6 * 150, 'portion lookup ignores label case (the SpacetimeDB module does too)');
assert.equal(foodGrams({ display: 'rice', est_mass_g: -5 }), 0, 'negative masses clamp to zero');
assert.equal(Math.round(s.grams), 240);
assert.ok(Math.abs(s.co2e - (0.1 * 1.3 + 0.05 * 1.5 + 0.09 * 7.5)) < 1e-9, 'CO2e uses per-food factors');
assert.ok(Math.abs(s.landfill - 0.24 * 0.55) < 1e-9);
assert.equal(s.foods[0].name, 'rice', 'foods sort by grams');
assert.equal(s.foods[0].leftover, 1, 'rice counted as a leftover tray at 0.6');
assert.equal(s.foods.find(f => f.name === 'fries').leftover, 0, 'fries at 0.4 is not a leftover tray');
assert.equal(s.bins.length, 3, 'three five-minute bins up to 12:12');
assert.equal(Math.round(s.bins[0].grams), 150);
assert.equal(Math.round(s.bins[1].grams), 90);
assert.equal(s.bins[2].grams, 0);
const fx = fixtures();
assert.equal(fx.length, 20);
assert.ok(summarize(fx).grams > 1000, 'fixtures produce a kilogram-scale total');
console.log('PASS: counting rule, gram fallback, factors, leftover rate, five-minute bins, fixtures');
