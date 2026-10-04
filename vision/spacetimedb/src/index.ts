import { schema, table, t, SenderError, type InferSchema, type ReducerCtx } from 'spacetimedb/server';
import { FACTORS, LEVEL_FRAC, LANDFILL_KG_PER_KG, DEFAULT_FOOD } from './factors';

// Camera observations from the vision service. The vision service is the only writer; it calls upsert_observation
// with a full TrayObservation snapshot (plus rev, service_id, service_name, ts_ms, snapshot_url) on every change.
// Optional values use sentinels ('' / -1 / 0) instead of t.option so SQL rows stay flat.

const service = table(
  { name: 'service', public: true },
  {
    id: t.u64().primaryKey(), // ms epoch at open, assigned by the writer so a replay can recreate it
    name: t.string(),
    startedMs: t.u64(),
    endedMs: t.u64(), // 0 while open
    isOpen: t.bool().index('btree'),
  }
);

const trayObservation = table(
  { name: 'tray_observation', public: true },
  {
    id: t.string().primaryKey(),
    serviceId: t.u64().index('btree'),
    rev: t.u32(), // snapshots with rev <= this are ignored
    tsMs: t.u64().index('btree'),
    ts: t.string(),
    cameraId: t.string(),
    source: t.string(), // live | recorded | synthetic
    trigger: t.string(), // auto | manual
    status: t.string().index('btree'), // pending | accepted | rejected
    trayTrackId: t.i64(), // -1 when null
    frameId: t.u64(),
    bbox: t.array(t.f64()),
    snapshotPath: t.string(),
    snapshotUrl: t.string(),
    foodsMethod: t.string(), // synthetic for generated observations; otherwise vlm or box-area
    vlmProvider: t.string(),
    vlmModel: t.string(),
    vlmLatencyMs: t.f64(),
    vlmError: t.string(),
    json: t.string(), // the payload exactly as received
  }
);

const foodItem = table(
  {
    name: 'food_item',
    public: true,
    indexes: [{ accessor: 'byServiceFood', algorithm: 'btree', columns: ['serviceId', 'display'] }],
  },
  {
    id: t.u64().primaryKey().autoInc(),
    observationId: t.string().index('btree'),
    serviceId: t.u64(),
    idx: t.u16(), // position in the observation's foods list; the first item of a food decides the tray's leftover flag
    display: t.string(), // lower-cased label
    cls: t.string(),
    conf: t.f64(),
    leftoverFrac: t.f64(), // -1 when null
    leftoverLevel: t.string(), // none | some | most | full | ''
    estMassG: t.f64(), // grams counted toward totals, fallbacks applied
    method: t.string(), // box-area | vlm | synthetic
    containerCls: t.string(),
    bbox: t.array(t.f64()),
  }
);

const impactFactor = table(
  { name: 'impact_factor', public: true },
  {
    food: t.string().primaryKey(),
    carbonKgPerKg: t.f64(),
    priceUsdPerKg: t.f64(),
    waterLPerKg: t.f64(),
    portionG: t.f64(),
    source: t.string(),
  }
);

const foodTotal = table(
  { name: 'food_total', public: true },
  {
    key: t.string().primaryKey(), // `${serviceId}:${food}`
    serviceId: t.u64().index('btree'),
    food: t.string(),
    grams: t.f64(),
    carbonKg: t.f64(),
    costUsd: t.f64(),
    waterL: t.f64(),
    trays: t.u32(), // non-rejected trays the food appeared on
    traysLeftover: t.u32(), // of those, trays where the first item of the food was at least half left
  }
);

const serviceTotal = table(
  { name: 'service_total', public: true },
  {
    serviceId: t.u64().primaryKey(),
    trays: t.u32(), // non-rejected
    pending: t.u32(),
    grams: t.f64(),
    carbonKg: t.f64(),
    landfillKg: t.f64(),
    costUsd: t.f64(),
    waterL: t.f64(),
    updatedMs: t.u64(),
  }
);

// Immutable JPEGs are fetched independently of the small, frequently revised observations.
const traySnapshot = table({ name: 'tray_snapshot', public: true }, {
  observationId: t.string().primaryKey(),
  serviceId: t.u64().index('btree'),
  mimeType: t.string(),
  sha256: t.string(),
  byteSize: t.u32(),
  uploadedMs: t.u64(),
  jpeg: t.byteArray(),
});
const snapshotWriter = table({ name: 'snapshot_writer' }, { identity: t.identity().primaryKey() });
// A durable tombstone prevents pending/offline uploads from undoing retention.
const snapshotPurge = table({ name: 'snapshot_purge' }, { serviceId: t.u64().primaryKey(), purgedMs: t.u64() });
// Never populated/scheduled: binding makes the grant operation owner/team-only in 2.x.
// This also permits safe provisioning after an additive upgrade (init does not rerun).
const snapshotWriterGrant = table({ name: 'snapshot_writer_grant' }, {
  id: t.u64().primaryKey(), scheduledAt: t.scheduleAt(), identity: t.identity(), enabled: t.bool(),
});
const spacetimedb = schema({ service, trayObservation, foodItem, impactFactor, foodTotal, serviceTotal,
  traySnapshot, snapshotWriter, snapshotWriterGrant, snapshotPurge });
export default spacetimedb;
type Ctx = ReducerCtx<InferSchema<typeof spacetimedb>>;

// ---- payload parsing ----

type Payload = Record<string, unknown>;
type Observation = {
  id: string; rev: number; status: string; serviceId: bigint; serviceName: string;
  tsMs: bigint; ts: string; cameraId: string; source: string; trigger: string;
  trayTrackId: bigint; frameId: bigint; bbox: number[]; snapshotPath: string; snapshotUrl: string;
  foods: Payload[]; vlm: Payload | null;
};

const U32_MAX = 0xffffffff;
const invalid = (why: string) => new SenderError(`traycer:invalid: ${why}`);
const isObject = (v: unknown): v is Payload => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const levelFrac = (level: string) => (Object.prototype.hasOwnProperty.call(LEVEL_FRAC, level) ? LEVEL_FRAC[level] : undefined);

// Integers arrive as JSON numbers; anything outside the safe range would already have lost precision.
function int(v: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((v === undefined || v === null) && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
    throw invalid(`${field} must be an integer in [${min}, ${max}], got ${JSON.stringify(v)}`);
  }
  return v;
}

function numbers(v: unknown, field: string): number[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every(x => typeof x === 'number' && Number.isFinite(x))) throw invalid(`${field} must be an array of numbers`);
  return v;
}

function parseObservation(obsJson: string): Observation {
  let o: unknown;
  try {
    o = JSON.parse(obsJson);
  } catch (e) {
    throw invalid(`bad JSON (${(e as Error).message})`);
  }
  if (!isObject(o)) throw invalid('payload must be a JSON object');
  if (typeof o.id !== 'string' || !o.id) throw invalid('id must be a non-empty string');
  if (typeof o.status !== 'string' || !o.status) throw invalid('status must be a non-empty string');
  const foods = o.foods ?? [];
  if (!Array.isArray(foods) || !foods.every(isObject)) throw invalid('foods must be an array of objects');
  if (foods.length > 0xffff) throw invalid('too many foods');
  foods.forEach((f, i) => numbers(f.bbox, `foods[${i}].bbox`));
  const safe = Number.MAX_SAFE_INTEGER;
  return {
    id: o.id,
    rev: int(o.rev, 'rev', 0, U32_MAX),
    status: o.status,
    serviceId: BigInt(int(o.service_id, 'service_id', 0, safe, 0)),
    serviceName: str(o.service_name),
    tsMs: BigInt(int(o.ts_ms, 'ts_ms', 0, safe)),
    ts: str(o.ts),
    cameraId: str(o.camera_id),
    source: str(o.source),
    trigger: str(o.trigger),
    trayTrackId: BigInt(int(o.tray_track_id, 'tray_track_id', -safe, safe, -1)),
    frameId: BigInt(int(o.frame_id, 'frame_id', 0, safe, 0)),
    bbox: numbers(o.bbox, 'bbox'),
    snapshotPath: str(o.snapshot_path),
    snapshotUrl: str(o.snapshot_url),
    foods,
    vlm: isObject(o.vlm) ? o.vlm : null,
  };
}

// ---- rows ----

function nowMs(ctx: Ctx) {
  return ctx.timestamp.microsSinceUnixEpoch / 1000n;
}

const DEFAULT_FACTOR = FACTORS.find(f => f.food === DEFAULT_FOOD)!;
function factorRow(ctx: Ctx, food: string) {
  return ctx.db.impactFactor.food.find(food) ?? ctx.db.impactFactor.food.find(DEFAULT_FOOD) ?? DEFAULT_FACTOR;
}

// Same rules as foodGrams/summarize in frontend/src/dashboard.js, with the portion looked up by the lower-cased name.
function foodRow(ctx: Ctx, serviceId: bigint, observationId: string, idx: number, f: Payload) {
  const display = String(f.display || f.cls || 'other').toLowerCase();
  const leftoverFrac = finite(f.leftover_frac);
  const leftoverLevel = str(f.leftover_level);
  const mass = finite(f.est_mass_g);
  let estMassG = 0;
  if (mass !== undefined) estMassG = Math.max(0, mass);
  else {
    const frac = leftoverFrac ?? levelFrac(leftoverLevel);
    if (frac !== undefined) estMassG = frac * factorRow(ctx, display).portionG;
  }
  return {
    id: 0n, observationId, serviceId, idx, display,
    cls: str(f.cls),
    conf: finite(f.conf) ?? 0,
    leftoverFrac: leftoverFrac ?? -1,
    leftoverLevel, estMassG,
    method: str(f.method),
    containerCls: str(f.container_cls),
    bbox: numbers(f.bbox, `foods[${idx}].bbox`),
  };
}

function observationRow(serviceId: bigint, o: Observation, json: string) {
  const vlm = o.vlm;
  return {
    id: o.id, serviceId, rev: o.rev, tsMs: o.tsMs, ts: o.ts, cameraId: o.cameraId, source: o.source,
    trigger: o.trigger, status: o.status, trayTrackId: o.trayTrackId, frameId: o.frameId, bbox: o.bbox,
    snapshotPath: o.snapshotPath, snapshotUrl: o.snapshotUrl,
    foodsMethod: o.source === 'synthetic' ? 'synthetic' : o.foods.some(f => f.method === 'vlm') ? 'vlm' : 'box-area',
    vlmProvider: str(vlm?.provider),
    vlmModel: str(vlm?.model),
    vlmLatencyMs: finite(vlm?.latency_ms) ?? 0,
    vlmError: str(vlm?.error),
    json,
  };
}

// ---- services ----

function zeroTotal(serviceId: bigint, updatedMs: bigint) {
  return { serviceId, trays: 0, pending: 0, grams: 0, carbonKg: 0, landfillKg: 0, costUsd: 0, waterL: 0, updatedMs };
}

function ensureTotal(ctx: Ctx, serviceId: bigint) {
  if (!ctx.db.serviceTotal.serviceId.find(serviceId)) ctx.db.serviceTotal.insert(zeroTotal(serviceId, nowMs(ctx)));
}

function openServices(ctx: Ctx) {
  return [...ctx.db.service.isOpen.filter(true)];
}

function closeOpen(ctx: Ctx, keep?: bigint) {
  for (const s of openServices(ctx)) if (s.id !== keep) ctx.db.service.id.update({ ...s, isOpen: false, endedMs: nowMs(ctx) });
}

// An unused id at or after nowMs, for services the module opens itself.
function freshServiceId(ctx: Ctx) {
  let id = nowMs(ctx);
  while (ctx.db.service.id.find(id)) id += 1n;
  return id;
}

// id 0 means "whatever service is open" (opened here if none); any other id is trusted and recreated if missing,
// so a replay into a wiped database lands rows in the service they were recorded under.
function ensureService(ctx: Ctx, id: bigint, name: string) {
  if (id === 0n) {
    const open = openServices(ctx)[0];
    if (open) return open;
    const row = ctx.db.service.insert({ id: freshServiceId(ctx), name: name || 'Service', startedMs: nowMs(ctx), endedMs: 0n, isOpen: true });
    ensureTotal(ctx, row.id);
    return row;
  }
  const found = ctx.db.service.id.find(id);
  if (found) return found;
  const row = ctx.db.service.insert({ id, name: name || 'Service', startedMs: id, endedMs: 0n, isOpen: openServices(ctx).length === 0 });
  ensureTotal(ctx, id);
  return row;
}

// ---- totals ----

function recomputeFoodTotal(ctx: Ctx, serviceId: bigint, food: string) {
  const byObservation = new Map<string, Array<{ idx: number; estMassG: number; leftoverFrac: number; leftoverLevel: string }>>();
  for (const row of ctx.db.foodItem.byServiceFood.filter([serviceId, food])) {
    const rows = byObservation.get(row.observationId);
    if (rows) rows.push(row);
    else byObservation.set(row.observationId, [row]);
  }
  let grams = 0, trays = 0, traysLeftover = 0;
  for (const [observationId, rows] of byObservation) {
    const obs = ctx.db.trayObservation.id.find(observationId);
    if (!obs || obs.status === 'rejected') continue;
    rows.sort((a, b) => a.idx - b.idx);
    for (const row of rows) grams += row.estMassG;
    trays += 1;
    const first = rows[0];
    const frac = first.leftoverFrac >= 0 ? first.leftoverFrac : (levelFrac(first.leftoverLevel) ?? 0);
    if (frac >= 0.5) traysLeftover += 1;
  }
  const key = `${serviceId}:${food}`;
  const existing = ctx.db.foodTotal.key.find(key);
  if (trays === 0) {
    if (existing) ctx.db.foodTotal.key.delete(key);
    return;
  }
  const f = factorRow(ctx, food);
  const row = {
    key, serviceId, food, grams,
    carbonKg: (grams * f.carbonKgPerKg) / 1000,
    costUsd: (grams * f.priceUsdPerKg) / 1000,
    waterL: (grams * f.waterLPerKg) / 1000,
    trays, traysLeftover,
  };
  if (existing) ctx.db.foodTotal.key.update(row);
  else ctx.db.foodTotal.insert(row);
}

function recomputeServiceTotal(ctx: Ctx, serviceId: bigint) {
  const total = zeroTotal(serviceId, nowMs(ctx));
  for (const o of ctx.db.trayObservation.serviceId.filter(serviceId)) {
    if (o.status === 'rejected') continue;
    total.trays += 1;
    if (o.status === 'pending') total.pending += 1;
  }
  for (const f of ctx.db.foodTotal.serviceId.filter(serviceId)) {
    total.grams += f.grams;
    total.carbonKg += f.carbonKg;
    total.costUsd += f.costUsd;
    total.waterL += f.waterL;
  }
  total.landfillKg = (total.grams * LANDFILL_KG_PER_KG) / 1000;
  if (ctx.db.serviceTotal.serviceId.find(serviceId)) ctx.db.serviceTotal.serviceId.update(total);
  else ctx.db.serviceTotal.insert(total);
}

// ---- reducers ----

export const init = spacetimedb.init(ctx => {
  for (const f of FACTORS) if (!ctx.db.impactFactor.food.find(f.food)) ctx.db.impactFactor.insert(f);
});

// The only reducer the vision service calls: a full snapshot of one observation. Idempotent by rev, so retries and
// replays are harmless; the observation's food rows are replaced, never appended, so a VLM rewrite cannot double count.
export const upsertObservation = spacetimedb.reducer({ obsJson: t.string() }, (ctx, { obsJson }) => {
  const o = parseObservation(obsJson);
  const existing = ctx.db.trayObservation.id.find(o.id);
  if (existing && existing.rev >= o.rev) return;
  const svc = ensureService(ctx, o.serviceId, o.serviceName);

  // Foods to recompute, per service (an observation only moves service if the writer's stamp changed).
  const affected = new Map<bigint, Set<string>>([[svc.id, new Set()]]);
  const touch = (serviceId: bigint, food: string) => {
    const foods = affected.get(serviceId);
    if (foods) foods.add(food);
    else affected.set(serviceId, new Set([food]));
  };
  if (existing && !affected.has(existing.serviceId)) affected.set(existing.serviceId, new Set());
  for (const f of ctx.db.foodItem.observationId.filter(o.id)) touch(f.serviceId, f.display);
  ctx.db.foodItem.observationId.delete(o.id);
  o.foods.forEach((f, idx) => {
    const row = foodRow(ctx, svc.id, o.id, idx, f);
    touch(svc.id, row.display);
    ctx.db.foodItem.insert(row);
  });

  const row = observationRow(svc.id, o, obsJson);
  if (existing) ctx.db.trayObservation.id.update(row);
  else ctx.db.trayObservation.insert(row);

  for (const [serviceId, foods] of affected) {
    for (const food of foods) recomputeFoodTotal(ctx, serviceId, food);
    recomputeServiceTotal(ctx, serviceId);
  }
});

// Opens a service (id 0 = now) and closes any other open one. Calling it again with the same id reopens that
// service instead of failing, so a replay can re-run it.
export const startService = spacetimedb.reducer({ id: t.u64(), name: t.string() }, (ctx, { id, name }) => {
  const serviceId = id === 0n ? freshServiceId(ctx) : id;
  closeOpen(ctx, serviceId);
  const existing = ctx.db.service.id.find(serviceId);
  if (existing) ctx.db.service.id.update({ ...existing, name: name || existing.name, endedMs: 0n, isOpen: true });
  else ctx.db.service.insert({ id: serviceId, name: name || 'Service', startedMs: serviceId, endedMs: 0n, isOpen: true });
  ensureTotal(ctx, serviceId);
});

export const endService = spacetimedb.reducer(ctx => {
  closeOpen(ctx);
});

// Additive metadata backfill after publishing synthetic-source support. Never rewrites payloads or totals.
export const refresh_synthetic_metadata = spacetimedb.reducer({ batchPrefix: t.string() }, (ctx, { batchPrefix }) => {
  if (!batchPrefix || !batchPrefix.startsWith('demo-')) throw invalid('expected demo batch prefix');
  for (const row of ctx.db.trayObservation.iter()) {
    if (row.source === 'synthetic' && row.id.startsWith(`${batchPrefix}-`) && row.foodsMethod !== 'synthetic') {
      ctx.db.trayObservation.id.update({ ...row, foodsMethod: 'synthetic' });
    }
  }
});

export const setSnapshotWriter = spacetimedb.reducer({ onSchedule: snapshotWriterGrant },
  { grant: snapshotWriterGrant.rowType }, (ctx, { grant }) => {
    if (grant.enabled && !ctx.db.snapshotWriter.identity.find(grant.identity)) {
      ctx.db.snapshotWriter.insert({ identity: grant.identity });
    } else if (!grant.enabled) ctx.db.snapshotWriter.identity.delete(grant.identity);
  });

export const uploadSnapshot = spacetimedb.reducer({ observationId: t.string(), sha256: t.string(), jpeg: t.byteArray() },
  (ctx, { observationId, sha256, jpeg }) => {
    if (!ctx.db.snapshotWriter.identity.find(ctx.sender)) throw new SenderError('traycer:snapshot:unauthorized');
    if (!/^[a-f0-9]{64}$/.test(sha256) || jpeg.length < 4 || jpeg.length > 256 * 1024
      || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[jpeg.length - 2] !== 0xff || jpeg[jpeg.length - 1] !== 0xd9) {
      throw invalid('snapshot must be a JPEG <= 256 KiB with a SHA-256 digest');
    }
    const observation = ctx.db.trayObservation.id.find(observationId);
    if (!observation) throw new SenderError('traycer:snapshot:observation_pending');
    if (ctx.db.snapshotPurge.serviceId.find(observation.serviceId)) throw invalid('service snapshots were purged');
    const existing = ctx.db.traySnapshot.observationId.find(observationId);
    if (existing) {
      if (existing.sha256 !== sha256 || existing.jpeg.length !== jpeg.length
        || existing.jpeg.some((byte, i) => byte !== jpeg[i])) throw invalid('snapshot is immutable');
      return;
    }
    ctx.db.traySnapshot.insert({ observationId, serviceId: observation.serviceId, mimeType: 'image/jpeg',
      sha256, byteSize: jpeg.length, uploadedMs: nowMs(ctx), jpeg });
  });

// Explicit retention operation: never remove an active service's photos automatically.
export const purgeServiceSnapshots = spacetimedb.reducer({ serviceId: t.u64() }, (ctx, { serviceId }) => {
  if (!ctx.db.snapshotWriter.identity.find(ctx.sender)) throw new SenderError('traycer:snapshot:unauthorized');
  if (ctx.db.service.id.find(serviceId)?.isOpen) throw invalid('close service before purging snapshots');
  ctx.db.traySnapshot.serviceId.delete(serviceId);
  if (!ctx.db.snapshotPurge.serviceId.find(serviceId)) ctx.db.snapshotPurge.insert({ serviceId, purgedMs: nowMs(ctx) });
});
