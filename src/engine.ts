export type Point = [number, number];
export type Phase =
  | "arriving"
  | "queueing"
  | "collecting"
  | "seating"
  | "eating"
  | "returning"
  | "depositing"
  | "leaving"
  | "done";
export type Layout = "classic" | "communal";
export interface Settings {
  seed: number;
  population: number;
  menu: "baseline" | "proposed";
  layout: Layout;
}
export interface Table {
  id: number;
  x: number;
  z: number;
}
export const tablesFor = (layout: Layout): Table[] =>
  layout === "classic"
    ? [
        { id: 0, x: -2.2, z: -1.25 },
        { id: 1, x: 2.2, z: -1.25 },
        { id: 2, x: -2.2, z: 2.05 },
        { id: 3, x: 2.2, z: 2.05 },
      ]
    : [
        { id: 0, x: -2.2, z: -1.25 },
        { id: 1, x: 2.2, z: -1.25 },
        { id: 2, x: -2.2, z: 2.25 },
      ];
export interface Seat {
  id: number;
  table: number;
  position: Point;
  heading: number;
}
export function seatsFor(layout: Layout): Seat[] {
  return tablesFor(layout).flatMap((t) =>
    [-1, 1].flatMap((side) =>
      [-0.65, 0.65].map((offset, i) => ({
        id: t.id * 4 + (side === 1 ? 2 : 0) + i,
        table: t.id,
        position: [t.x + offset, t.z + side * 0.91] as Point,
        heading: side === 1 ? Math.PI : 0,
      })),
    ),
  );
}
export interface Diner {
  id: number;
  color: string;
  phase: Phase;
  position: Point;
  heading: number;
  path: Point[];
  seat: number | null;
  elapsed: number;
  wait: number;
  served: number;
  leftover: number;
  food: number;
  group: number;
  counted: boolean;
}
export interface WasteEvent {
  diner: number;
  food: number;
  grams: number;
  time: number;
  position: Point;
}
export interface Simulation {
  settings: Settings;
  time: number;
  diners: Diner[];
  reservations: Map<number, number>;
  events: WasteEvent[];
  completed: number;
}
const colors = ["#48b8f0", "#f3b94e", "#f18eaa", "#7acda5", "#a99be5"];
function random(seed: number) {
  let a = seed | 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function createSimulation(settings: Settings): Simulation {
  if (
    !Number.isInteger(settings.seed) ||
    settings.population < 1 ||
    settings.population > 60 ||
    !Number.isInteger(settings.population)
  )
    throw new Error("Use a whole-number seed and 1–60 diners.");
  const rng = random(settings.seed);
  const diners = Array.from({ length: settings.population }, (_, id) => {
    const appetite = 0.65 + rng() * 0.35,
      waste = 0.12 + rng() * 0.23;
    const food = Math.floor(rng() * 3);
    const served = Math.round(
      (settings.menu === "proposed" ? 250 : 320) * appetite,
    );
    return {
      id,
      color: colors[id % colors.length],
      phase: "arriving" as Phase,
      position: [-5.15, 5.8] as Point,
      heading: Math.PI,
      path: [],
      seat: null,
      elapsed: 0,
      wait: id * 3.4,
      served,
      leftover: Math.round(
        served * waste * (settings.menu === "proposed" ? 0.65 : 1),
      ),
      food,
      group: id % 4,
      counted: false,
    };
  });
  return {
    settings: { ...settings },
    time: 0,
    diners,
    reservations: new Map(),
    events: [],
    completed: 0,
  };
}
function route(d: Diner, points: Point[], phase: Phase) {
  d.path = points.map((p) => [...p] as Point);
  d.phase = phase;
  d.elapsed = 0;
}
function move(d: Diner, dt: number) {
  let budget = dt * 1.15;
  while (d.path.length && budget > 0) {
    const p = d.path[0],
      dx = p[0] - d.position[0],
      dz = p[1] - d.position[1],
      dist = Math.hypot(dx, dz);
    if (dist > 0.001) d.heading = Math.atan2(dx, dz);
    if (dist <= budget) {
      d.position = [...p];
      d.path.shift();
      budget -= dist;
    } else {
      d.position[0] += (dx / dist) * budget;
      d.position[1] += (dz / dist) * budget;
      budget = 0;
    }
  }
  return !d.path.length;
}
export function stepSimulation(s: Simulation, dt: number) {
  if (dt <= 0 || !Number.isFinite(dt)) return;
  s.time += dt;
  const seats = seatsFor(s.settings.layout);
  const queue = s.diners
    .filter((d) => d.phase === "queueing")
    .sort((a, b) => a.id - b.id);
  const counterBusy = s.diners.some((d) => d.phase === "collecting");
  for (const d of s.diners) {
    if (d.phase === "done") continue;
    d.elapsed += dt;
    switch (d.phase) {
      case "arriving":
        if (s.time >= d.wait) {
          if (!d.path.length)
            d.path = [
              [-5.15, 3.8],
              [-5.15, -2.65],
            ];
          if (move(d, dt)) {
            d.phase = "queueing";
            d.elapsed = 0;
          }
        }
        break;
      case "queueing": {
        const index = queue.findIndex((q) => q.id === d.id);
        const target: Point = [-5.15, -2.65 + Math.max(0, index) * 0.52];
        d.path = [target];
        move(d, dt);
        if (
          index === 0 &&
          !counterBusy &&
          Math.hypot(d.position[0] - target[0], d.position[1] - target[1]) <
            0.05
        )
          route(d, [[-3.8, -2.65]], "collecting");
        break;
      }
      case "collecting":
        if (move(d, dt) && d.elapsed > 3) {
          const seat = seats.find((seat) => !s.reservations.has(seat.id));
          if (seat) {
            d.seat = seat.id;
            s.reservations.set(seat.id, d.id);
            route(
              d,
              [[0, -2.65], [0, seat.position[1]], [...seat.position]],
              "seating",
            );
          }
        }
        break;
      case "seating":
        if (move(d, dt)) {
          d.phase = "eating";
          d.elapsed = 0;
          d.heading = seats.find((seat) => seat.id === d.seat)!.heading;
        }
        break;
      case "eating":
        if (d.elapsed > 12 + (d.id % 4) * 2) {
          s.reservations.delete(d.seat!);
          route(
            d,
            [
              [0, d.position[1]],
              [0, 0.35],
              [5.1, 0.35],
              [5.1, -3.6 + d.food * 1.4],
              [5.35, -3.6 + d.food * 1.4],
            ],
            "returning",
          );
        }
        break;
      case "returning":
        if (move(d, dt)) {
          d.phase = "depositing";
          d.elapsed = 0;
        }
        break;
      case "depositing":
        if (d.elapsed > 2) {
          if (!d.counted) {
            s.events.push({
              diner: d.id,
              food: d.food,
              grams: d.leftover,
              time: s.time,
              position: [...d.position],
            });
            d.counted = true;
          }
          route(
            d,
            [
              [5.1, d.position[1]],
              [5.1, 4.3],
              [5.1, 5.8],
            ],
            "leaving",
          );
        }
        break;
      case "leaving":
        if (move(d, dt)) {
          d.phase = "done";
          s.completed++;
        }
        break;
    }
  }
}
export function runSummary(s: Simulation) {
  const waste = s.events.reduce((n, e) => n + e.grams, 0),
    served = s.diners
      .filter((d) => d.counted)
      .reduce((n, d) => n + d.served, 0);
  return {
    waste,
    served,
    percent: served ? Math.round((waste / served) * 100) : 0,
    returned: s.events.length,
    active: s.diners.filter((d) => d.phase !== "done" && s.time >= d.wait)
      .length,
    completed: s.completed,
    finished: s.completed === s.settings.population,
    byFood: [0, 1, 2].map((food) =>
      s.events.filter((e) => e.food === food).reduce((n, e) => n + e.grams, 0),
    ),
  };
}
