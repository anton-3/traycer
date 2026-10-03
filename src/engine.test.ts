import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSimulation,
  stepSimulation,
  runSummary,
  type Settings,
} from "./engine";
const settings = {
  seed: 42,
  population: 30,
  menu: "baseline" as const,
  layout: "classic" as const,
};
function finish(options: Settings = settings) {
  const s = createSimulation(options);
  for (let i = 0; i < 18000 && !runSummary(s).finished; i++)
    stepSimulation(s, 1 / 30);
  return s;
}
test("a full crowd completes, accounts once per diner, and releases every seat", () => {
  const s = finish();
  assert.equal(s.completed, 30);
  assert.equal(s.events.length, 30);
  assert.equal(new Set(s.events.map((e) => e.diner)).size, 30);
  assert.equal(s.reservations.size, 0);
  assert.ok(s.events.every((e) => e.grams >= 0));
});
test("identical inputs reproduce events and reset starts with empty results", () => {
  assert.deepEqual(finish().events, finish().events);
  const reset = createSimulation(settings);
  assert.equal(reset.time, 0);
  assert.equal(reset.events.length, 0);
});
test("proposed menu keeps diner food choices consistent and reduces assumed waste", () => {
  const a = finish(),
    b = finish({ ...settings, menu: "proposed" });
  assert.deepEqual(
    a.diners.map((d) => d.food),
    b.diners.map((d) => d.food),
  );
  assert.ok(runSummary(b).waste < runSummary(a).waste);
});
test("alternate layout completes without leaving reservations", () => {
  const s = finish({ ...settings, layout: "communal" });
  assert.equal(s.completed, 30);
  assert.equal(s.reservations.size, 0);
});
