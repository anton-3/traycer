# Deployed SpacetimeDB schema inventory

Simulation schema inspected by 07:30 UTC on 2026-10-04. Camera schema refreshed after the additive JPEG rollout at 08:01 UTC; the pre-rollout dump is retained in camera-schema-before-jpeg.json. Types and indexes come from `spacetime describe --json`. These are ordinary persisted tables: neither module declares an event table. References between IDs are application relationships; the schemas do not declare foreign-key constraints.

## Camera: `traycer-camera`

10 tables (7 public, 3 private); six original metadata tables below, followed by four JPEG/grant/retention additions.

### `food_item`

Access: **public**. Source accessor: `foodItem`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `u64` | primary key, auto increment |
| `observation_id` | `string` |  |
| `service_id` | `u64` |  |
| `idx` | `u16` |  |
| `display` | `string` |  |
| `cls` | `string` |  |
| `conf` | `f64` |  |
| `leftover_frac` | `f64` |  |
| `leftover_level` | `string` |  |
| `est_mass_g` | `f64` |  |
| `method` | `string` |  |
| `container_cls` | `string` |  |
| `bbox` | `f64[]` |  |

Indexes:

- `id`: BTree, (`id`)
- `observationId`: BTree, (`observation_id`)
- `byServiceFood`: BTree, (`service_id`, `display`)

### `food_total`

Access: **public**. Source accessor: `foodTotal`.

| Column | Type | Key / generation |
|---|---|---|
| `key` | `string` | primary key |
| `service_id` | `u64` |  |
| `food` | `string` |  |
| `grams` | `f64` |  |
| `carbon_kg` | `f64` |  |
| `cost_usd` | `f64` |  |
| `water_l` | `f64` |  |
| `trays` | `u32` |  |
| `trays_leftover` | `u32` |  |

Indexes:

- `key`: BTree, (`key`)
- `serviceId`: BTree, (`service_id`)

### `impact_factor`

Access: **public**. Source accessor: `impactFactor`.

| Column | Type | Key / generation |
|---|---|---|
| `food` | `string` | primary key |
| `carbon_kg_per_kg` | `f64` |  |
| `price_usd_per_kg` | `f64` |  |
| `water_l_per_kg` | `f64` |  |
| `portion_g` | `f64` |  |
| `source` | `string` |  |

Indexes:

- `food`: BTree, (`food`)

### `service`

Access: **public**. Source accessor: `service`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `u64` | primary key |
| `name` | `string` |  |
| `started_ms` | `u64` |  |
| `ended_ms` | `u64` |  |
| `is_open` | `bool` |  |

Indexes:

- `id`: BTree, (`id`)
- `isOpen`: BTree, (`is_open`)

### `service_total`

Access: **public**. Source accessor: `serviceTotal`.

| Column | Type | Key / generation |
|---|---|---|
| `service_id` | `u64` | primary key |
| `trays` | `u32` |  |
| `pending` | `u32` |  |
| `grams` | `f64` |  |
| `carbon_kg` | `f64` |  |
| `landfill_kg` | `f64` |  |
| `cost_usd` | `f64` |  |
| `water_l` | `f64` |  |
| `updated_ms` | `u64` |  |

Indexes:

- `serviceId`: BTree, (`service_id`)

### `tray_observation`

Access: **public**. Source accessor: `trayObservation`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `service_id` | `u64` |  |
| `rev` | `u32` |  |
| `ts_ms` | `u64` |  |
| `ts` | `string` |  |
| `camera_id` | `string` |  |
| `source` | `string` |  |
| `trigger` | `string` |  |
| `status` | `string` |  |
| `tray_track_id` | `i64` |  |
| `frame_id` | `u64` |  |
| `bbox` | `f64[]` |  |
| `snapshot_path` | `string` |  |
| `snapshot_url` | `string` |  |
| `foods_method` | `string` |  |
| `vlm_provider` | `string` |  |
| `vlm_model` | `string` |  |
| `vlm_latency_ms` | `f64` |  |
| `vlm_error` | `string` |  |
| `json` | `string` |  |

Indexes:

- `serviceId`: BTree, (`service_id`)
- `tsMs`: BTree, (`ts_ms`)
- `id`: BTree, (`id`)
- `status`: BTree, (`status`)

### Camera reducers

| Name (TypeScript / callable snake case) | Visibility | Parameters |
|---|---|---|
| `endService` / `end_service` | ClientCallable | `none` |
| `init` / `init` | Private | `none` |
| `startService` / `start_service` | ClientCallable | `id: u64, name: string` |
| `upsertObservation` / `upsert_observation` | ClientCallable | `obsJson: string` |

## Camera JPEG storage additions (deployed 08:01 UTC)

Camera now has **10 tables: seven public, three private**. These four additions come directly from the refreshed Maincloud schema.

### `tray_snapshot` — public

**Primary key:** `observation_id`

| Column | Type |
|---|---|
| `observation_id` | `string` |
| `service_id` | `u64` |
| `mime_type` | `string` |
| `sha_256` | `string` |
| `byte_size` | `u32` |
| `uploaded_ms` | `u64` |
| `jpeg` | `array<u8>` |

**Indexes:**
- `traySnapshot_observationId_idx_btree` (BTree): `observation_id`
- `traySnapshot_serviceId_idx_btree` (BTree): `service_id`

### `snapshot_writer_grant` — private

**Primary key:** `id`

| Column | Type |
|---|---|
| `id` | `u64` |
| `scheduled_at` | `Interval: TimeDuration (i64 µs) | Time: Timestamp (i64 µs)` |
| `identity` | `Identity (U256)` |
| `enabled` | `bool` |

**Indexes:**
- `snapshotWriterGrant_id_idx_btree` (BTree): `id`

**Schedule:** targets private `set_snapshot_writer`; deliberately no schedule rows are inserted.

### `snapshot_writer` — private

**Primary key:** `identity`

| Column | Type |
|---|---|
| `identity` | `Identity (U256)` |

**Indexes:**
- `snapshotWriter_identity_idx_btree` (BTree): `identity`

### `snapshot_purge` — private

**Primary key:** `service_id`

| Column | Type |
|---|---|
| `service_id` | `u64` |
| `purged_ms` | `u64` |

**Indexes:**
- `snapshotPurge_serviceId_idx_btree` (BTree): `service_id`

### Additional reducer contracts

| Name | Arguments | Visibility |
|---|---|---|
| `upload_snapshot` | `observationId: string, sha256: string, jpeg: array<u8>` | Client callable; writer grant checked |
| `purge_service_snapshots` | `serviceId: u64` | Client callable; writer grant + closed service checked |
| `set_snapshot_writer` | `grant: snapshot_writer_grant` row | Private; owner/team manual invocation only |

## Simulation: `traycer-agent-sim`

15 tables; deployed table visibility shown below.

### `sim_activity_event`

Access: **public**. Source accessor: `journal`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `student_id` | `string` |  |
| `time` | `f64` |  |
| `wall` | `f64` |  |
| `json` | `string` |  |

Indexes:

- `runId`: BTree, (`run_id`)
- `id`: BTree, (`id`)

### `sim_api_attempt`

Access: **private**. Source accessor: `attempt`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `job_id` | `string` |  |
| `student_id` | `string` |  |
| `tokens` | `u32` |  |
| `latency_ms` | `u32` |  |
| `status` | `string` |  |
| `model` | `string` |  |
| `request_id` | `string` |  |
| `estimated` | `bool` |  |
| `wall` | `f64` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)

### `sim_checkpoint`

Access: **private**. Source accessor: `checkpoint`.

| Column | Type | Key / generation |
|---|---|---|
| `run_id` | `string` | primary key |
| `json` | `string` |  |

Indexes:

- `runId`: BTree, (`run_id`)

### `sim_conversation`

Access: **public**. Source accessor: `conversation`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `json` | `string` |  |

Indexes:

- `runId`: BTree, (`run_id`)
- `id`: BTree, (`id`)

### `sim_decision_job`

Access: **private**. Source accessor: `job`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `student_id` | `string` |  |
| `status` | `string` |  |
| `revision` | `u32` |  |
| `context_json` | `string` |  |
| `result_json` | `string` |  |
| `source` | `string` |  |
| `owner` | `string` |  |
| `epoch` | `string` |  |
| `generation` | `u32` |  |
| `deadline` | `f64` |  |
| `wall` | `f64` |  |

Indexes:

- `runId`: BTree, (`run_id`)
- `id`: BTree, (`id`)
- `status`: BTree, (`status`)

### `sim_grant`

Access: **private**. Source accessor: `grant`.

| Column | Type | Key / generation |
|---|---|---|
| `identity` | `Identity` | primary key |

Indexes:

- `identity`: BTree, (`identity`)

### `sim_inspection`

Access: **public**. Source accessor: `inspection`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `persona_json` | `string` |  |
| `memory_json` | `string` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)

### `sim_invitation`

Access: **public**. Source accessor: `invitation`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `json` | `string` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)

### `sim_message`

Access: **public**. Source accessor: `message`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `conversation_id` | `string` |  |
| `time` | `f64` |  |
| `wall` | `f64` |  |
| `json` | `string` |  |

Indexes:

- `conversationId`: BTree, (`conversation_id`)
- `runId`: BTree, (`run_id`)
- `id`: BTree, (`id`)

### `sim_run`

Access: **public**. Source accessor: `run`.

| Column | Type | Key / generation |
|---|---|---|
| `run_id` | `string` | primary key |
| `status` | `string` |  |
| `version` | `string` |  |
| `time` | `f64` |  |
| `speed` | `f64` |  |
| `active` | `u32` |  |
| `target` | `u32` |  |
| `config_json` | `string` |  |
| `world_json` | `string` |  |
| `metrics_json` | `string` |  |
| `last_wall` | `f64` |  |
| `lease_until` | `f64` |  |
| `worker_epoch` | `string` |  |
| `worker_identity` | `string` |  |

Indexes:

- `runId`: BTree, (`run_id`)

### `sim_student`

Access: **public**. Source accessor: `student`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `name` | `string` |  |
| `phase` | `string` |  |
| `activity` | `string` |  |
| `x` | `f64` |  |
| `z` | `f64` |  |
| `heading` | `f64` |  |
| `state_json` | `string` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)

### `sim_tick_schedule`

Access: **private**. Source accessor: `timer`.

| Column | Type | Key / generation |
|---|---|---|
| `scheduled_id` | `u64` | primary key, auto increment |
| `scheduled_at` | `Interval(TimeDuration) | Time(Timestamp)` |  |
| `run_id` | `string` |  |

Indexes:

- `scheduledId`: BTree, (`scheduled_id`)

### `sim_tray_item`

Access: **public**. Source accessor: `tray`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `student_id` | `string` |  |
| `food_id` | `string` |  |
| `served` | `u32` |  |
| `consumed` | `u32` |  |
| `remaining` | `u32` |  |
| `deposited` | `bool` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)
- `studentId`: BTree, (`student_id`)

### `sim_visit_summary`

Access: **public**. Source accessor: `summary`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `wall` | `f64` |  |
| `json` | `string` |  |
| `archived` | `bool` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)

### `sim_waste_event`

Access: **public**. Source accessor: `waste`.

| Column | Type | Key / generation |
|---|---|---|
| `id` | `string` | primary key |
| `run_id` | `string` |  |
| `student_id` | `string` |  |
| `time` | `f64` |  |
| `wall` | `f64` |  |
| `json` | `string` |  |

Indexes:

- `id`: BTree, (`id`)
- `runId`: BTree, (`run_id`)
- `studentId`: BTree, (`student_id`)

### Simulation reducers

| Name (TypeScript / callable snake case) | Visibility | Parameters |
|---|---|---|
| `acknowledgeArchive` / `acknowledge_archive` | ClientCallable | `runId: string, epoch: string, visitIds: string[]` |
| `claimDecision` / `claim_decision` | ClientCallable | `runId: string, epoch: string, jobId: string` |
| `controlRun` / `control_run` | ClientCallable | `runId: string, command: string, value: f64` |
| `createRun` / `create_run` | ClientCallable | `runId: string, configJson: string` |
| `grantOperator` / `grant_operator` | ClientCallable | `identity: Identity` |
| `heartbeatWorker` / `heartbeat_worker` | ClientCallable | `runId: string, epoch: string` |
| `init` / `init` | Private | `none` |
| `pruneArchive` / `prune_archive` | ClientCallable | `runId: string, epoch: string` |
| `recordAttempt` / `record_attempt` | ClientCallable | `runId: string, epoch: string, attemptId: string, jobId: string, tokens: u32, latencyMs: u32, status: string, model: string, requestId: string, estimated: bool` |
| `registerWorker` / `register_worker` | ClientCallable | `runId: string, epoch: string` |
| `releaseWorker` / `release_worker` | ClientCallable | `runId: string, epoch: string` |
| `submitDecision` / `submit_decision` | ClientCallable | `runId: string, epoch: string, jobId: string, generation: u32, action: { kind: string, explanation: string, portions: { food_id: string, grams: u32 }[], targets: string[], invitation_id: string, join: bool, message: string, topic: string }, source: string` |
| `tickWorld` / `tick_world` | Private | `timer: { scheduled_id: u64, scheduled_at: Interval(TimeDuration) | Time(Timestamp), run_id: string }` |

### Simulation views

| View | Caller-dependent result |
|---|---|
| `worker_jobs` | Current jobs for a granted identity; empty otherwise |
| `worker_attempts` | API attempts for a granted identity; empty otherwise |
| `my_access` | `{id: "self", allowed: boolean}` for this sender |

Views are public, caller-dependent (`is_anonymous=false`). Their table-like results are filtered by the module using `ctx.sender`. The worker views expose records across runs to a granted identity; the worker narrows to its selected run locally.

Scheduled mapping: `sim_tick_schedule` → `tick_world` using `scheduled_at`.
