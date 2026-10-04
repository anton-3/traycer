# Traycer's current SpacetimeDB architecture

Implementation updated **2026-10-04** in working checkout **b80142d**, including the JPEG storage changes. The original runtime snapshot is dated **07:30 UTC**. JPEG rollout was verified at **08:01 UTC**: Maincloud has 24 backfilled JPEGs, existing metadata is preserved, and the restarted uploader has no backlog/errors. SpacetimeDB dependencies and the documented CLI version are **2.10.2**. This describes the implementation in this checkout. Read-only Maincloud schema inspection confirmed the table inventories, table visibility, reducers, views, and schedule described below. It did not prove that every deployed reducer body matches this checkout byte for byte.

![Architecture poster](../output/imagegen/traycer-spacetimedb-architecture-current.png)

There are **two independent database modules**, with **25 tables and three simulation views** (ten camera tables: seven public, three private) in total. Camera data does not feed the simulation. External model calls run in Python or Node, outside database reducers.

## Systems and endpoints

| System | Implementation | Database / transport | Current role |
|---|---|---|---|
| Live vision service | Python, FastAPI, YOLO-World, ByteTrack, optional VLM | HTTPS reducer calls to `traycer-camera` on `https://maincloud.spacetimedb.com` | Detect, deduplicate, estimate, review, journal, and mirror tray observations |
| Camera database | TypeScript module in `vision/spacetimedb/src/index.ts` | Maincloud database `traycer-camera` | Persist full snapshots and normalized foods; atomically maintain per-food and per-service totals |
| Camera website `/live` | Vanilla JavaScript in `frontend/src/app.js` | HTTP + FastAPI `/ws/observations` | Local capture/review UI; receives observer changes before cloud persistence necessarily completes |
| Waste website `/dashboard` | `frontend/src/cloud-observations.js` and `dashboard.js` | HTTPS SQL **polling**, hardcoded Maincloud database `traycer-camera` | Read the open service and raw observations, then calculate totals/charts in the browser |
| Simulation database | TypeScript module in `sim/spacetimedb/src/index.ts`, importing `@traycer/sim-core` | `traycer-agent-sim`; configurable Maincloud or local server | Authoritative world, checkpoints, decision queue, usage, public projections, scheduled ticks |
| Simulation worker | Node, `sim/src/service.ts` | Typed SDK over WS/WSS | Hold worker lease, consume jobs, call external models, submit decisions, export completed visits |
| Simulation app | React, Three.js, Vite, `web/src/data/remote.ts` | Typed SDK over WS/WSS | Render subscribed state, interpolate motion, inspect students, issue authorized controls |
| Simulation CLI / TUI | `sim/src/cli.ts`, `connection.ts`, `tui.tsx` | Same typed SDK and database | Start/attach, manage runs, grant access, observe, control |

The simulation defaults to `ws://127.0.0.1:3100` and database `traycer-agent-sim`. `SPACETIMEDB_URI` / `SPACETIMEDB_DATABASE` configure Node; `VITE_SPACETIMEDB_URI` / `VITE_SPACETIMEDB_DATABASE` configure React. Maincloud uses `wss://maincloud.spacetimedb.com` for the SDK. The local server is launched with data in `sim/.runtime/database`. The vision server is on port **8000** and the React development server on **5183**.

Camera configuration currently selects Maincloud `traycer-camera` in `vision/config.yaml`. Vision's fallback constants and `vision/spacetimedb/publish.sh` still name the legacy local database **`traycer`** at `http://127.0.0.1:3100`. `spacetime.maincloud.json` selects the cloud camera database. These targets must be chosen explicitly; the local publish script does not automatically publish to `traycer-camera`.

At inspection, `/health` reported the camera mirror enabled and connected to `traycer-camera`, no pending mirror records, and no last error. The local observer held 24 observations, three pending. A cloud SQL query showed simulation run `cafeteria` **paused**, with **20 active / 20 target** students. These values are a point-in-time observation, not a permanent property of the system.

## Camera write and review path

1. A phone sends JPEG frames to FastAPI `/ws/push`. Local camera, URL, and recorded-file sources are also implemented. The pipeline runs YOLO-World detection, ByteTrack tracking, and quantity estimation.
2. `TrayObserver` emits one observation per tracked anchor: tray, uncovered plate/bowl, or a manual full-frame capture. It handles stable/exit capture, track relinking, nested-container suppression, superseded dish rejection, and manual capture coordination. **Physical tray deduplication happens in Python**; the database's revision rule prevents repeated writes of an existing observation ID from double-counting.
3. An observation starts `pending`. Every new capture, VLM rewrite, manual accept/reject, or system review increments its per-ID revision and calls `on_change(snapshot, rev)`. Cropped JPEGs live under `vision/snapshots`; local paths remain available to FastAPI/VLM; immutable image bytes are uploaded into the separate `tray_snapshot` table.
4. The optional VLM worker receives a crop through `on_emit`. It calls Claude or OpenAI according to configuration/available keys, estimates foods/leftovers, and can auto-review high-confidence results. The configured review threshold is **0.85**. Uncertain/failed reviews remain pending; manually reviewed status is preserved. Its observer update produces another revision and enters the same mirror path.
5. The mirror callback captures the service stamp, appends and fsyncs the observation journal, stages an immutable JPEG in a disk outbox, then enqueues metadata. Network calls run in independent metadata and photo worker threads. Disk commits can briefly delay the callback; it never waits for a network call. Pending metadata revisions coalesce by observation ID. The photo is staged once, independently of review/VLM revisions.
6. The request is `POST /v1/database/traycer-camera/call/upsert_observation`, with JSON body `["<observation JSON>"]` and a bearer token. The payload adds `rev`, `service_id`, `service_name`, `ts_ms`, and a relative `snapshot_url` to the `TrayObservation` contract.
7. `upsertObservation` parses the payload, ignores `rev <= stored rev`, ensures its service exists, replaces **all** of that observation's food rows, writes the raw JSON/metadata row, and recomputes affected food/service totals. Moving an observation between services recalculates both cohorts. These changes commit as one reducer transaction.

The complete observation JSON contains ID, track ID, timestamps, camera/source/frame information, normalized bounding box, anchor type, food list, snapshot path, trigger, review status/reviewer/reason, and optional VLM result. Food JSON includes detector class/display/confidence, track/bounding box/area, container information, leftover fraction/level, estimated grams, and method. Raw JSON preserves fields that are not separate database columns. The typed Python contract is in [schema.py](../vision/traycer_vision/schema.py).

### Camera reducer contracts

The TypeScript SDK names are camelCase; HTTP/CLI callable names are snake_case.

| HTTP / CLI name | Arguments | Resulting behavior |
|---|---|---|
| `upsert_observation` | `obsJson: string` | Validate a full snapshot; ignore old/duplicate revision; replace food rows; recompute totals |
| `start_service` | `id: u64`, `name: string` | `id = 0` allocates a timestamp-based ID; close other open services; create or reopen selected service; ensure total row |
| `end_service` | none | Close every open service |
| `init` | lifecycle only | Seed missing impact-factor rows |
| `upload_snapshot` | `observationId: string`, `sha256: string`, `jpeg: byte[]` | Granted writer only; require existing observation; cap at 256 KiB, check JPEG markers/digest syntax; identical retry is a no-op, conflicting replacement fails |
| `set_snapshot_writer` | `grant: {id, scheduled_at, identity, enabled}` | Owner/team-only scheduled reducer invoked manually; grant or revoke camera identity |
| `purge_service_snapshots` | `serviceId: u64` | Granted writer only; remove photos of a closed service; preserve metadata |

When an observation has `service_id = 0`, the reducer selects an open service or creates one. A nonzero recorded service ID is recreated if missing, supporting replay after a wiped database. The ID is a writer-assigned epoch-millisecond value, not an auto-increment sequence.

FastAPI `POST /service/start` drains briefly, calls the mirror's service transition, clears the in-memory observer, clears cached insights, and broadcasts a reset to live clients. Previous database services remain queryable. If the service-opening call fails offline, the stamped ID is journaled; later observation upserts can recreate it, but do not themselves guarantee closure of the old open service. This is a recovery limitation, not a cross-service transaction.

### Camera totals

Both the module and browser exclude **rejected** observations and count **pending plus accepted** observations. The pending counter makes that inclusion visible.

| Quantity | Rule |
|---|---|
| Counted food grams | Finite `est_mass_g`, clamped to zero; otherwise leftover fraction × portion grams; otherwise coarse level fraction × portion grams; otherwise zero |
| Coarse fractions | `none=0.05`, `some=0.25`, `most=0.6`, `full=0.9` |
| Food carbon / cost / water | `grams / 1000 × factor per kg` |
| Landfill carbon | Total `grams / 1000 × 0.55` |
| Trays per food | Count each observation once for each distinct food |
| Trays with substantial leftovers | The first item of that food has fraction ≥ 0.5 |
| Food total key | `${serviceId}:${food}` |

The module uses persisted `impact_factor` rows seeded from [factors.ts](../vision/spacetimedb/src/factors.ts). The browser has its own matching factor constants in [dashboard.js](../frontend/src/dashboard.js). The two copies must remain synchronized. The dashboard's carbon KPI adds food-production carbon and landfill carbon; the database stores these in separate fields. These are estimated impacts, not measurements from a weighing device.

### Camera reads and AI summaries

The website dashboard does **not** use generated observation bindings or subscribe to SpacetimeDB. It:

1. Mints/caches an identity token with `POST /v1/identity` when needed.
2. Calls `POST /v1/database/traycer-camera/sql`, content type `text/plain`, for `SELECT * FROM service WHERE is_open = true`.
3. Selects the latest open service if more than one is returned.
4. Queries `SELECT json FROM tray_observation WHERE service_id = <id>`.
5. Validates and sorts the raw snapshots, retains the newest **1,000**, and recomputes totals, five-minute bins, food breakdowns, and presentation in JavaScript.
6. Refreshes **three seconds after completion** of the preceding read, and when the page becomes visible. Errors retain the last successful snapshot with a connection warning. Sample data is only for an explicit `file:` preview.

It currently reads **neither `food_total` nor `service_total`**. Therefore the dashboard's 1,000-observation cohort can differ from full-service database totals for a larger service. The service query and observation query are separate requests, not a single transactional snapshot.

The live page instead uses `GET /observations`, FastAPI `/ws/observations`, `POST /capture`, and `POST /observations/{id}/accept` or `/reject`. This WebSocket is a custom Python observer feed, separate from SpacetimeDB's SDK subscriptions. Snapshots are served from FastAPI `GET /observations/{id}/snapshot.jpg`; the cloud dashboard reads the separate JPEG table directly and does not depend on this local endpoint.

For AI insights, the dashboard sends its cloud observation cohort to **FastAPI `POST /insights`**. Python validates the observations, computes its summary inputs, calls Gemini with a server-side key, and caches the result in memory. The response goes back to the dashboard. It neither updates the observer nor writes an insights table in SpacetimeDB. `GET /insights` is also implemented for the Python observer's local cohort.

### Camera reliability and access

| Condition | Implemented behavior |
|---|---|
| Startup | Read open-service database JSON and local journal; merge by highest revision; hydrate observer without change callbacks; requeue unacknowledged, non-quarantined records |
| Token | `SPACETIMEDB_TOKEN` or cached token file; otherwise `POST /v1/identity`; cloud token file is `vision/.runtime/spacetimedb_cloud_token` |
| Successful send | Append acknowledgement; remove matching pending revision; reset backoff; resync unacknowledged records after an outage |
| Connection errors/timeouts/other server errors | Retry with backoff from **0.5 to 8 seconds**, while continuing to drain new changes into the journal |
| HTTP 400 / 530 with `traycer:invalid` | Quarantine payload and advance backlog |
| Other HTTP 530 | Retry three times, then quarantine module-failure record |
| HTTP 401/403 | Refresh identity once; subsequent failure holds backlog |
| HTTP 402/404 | Hold backlog for configuration correction |
| Shutdown | Stop producers and VLM first; drain mirror queue to journal; short send grace; unsent records replay on restart |
| Crash durability | Observation journal is fsynced in the callback before enqueue; JPEG outbox commits file data and manifests using fsync and atomic rename. On restart, pending photos retry; ack manifests suppress re-uploads. Disk failures are reported and remain a recovery limitation |

Seven camera tables are public, including JPEGs. `snapshot_writer`, `snapshot_writer_grant`, and `snapshot_purge` are private. Snapshot upload/purge enforce `ctx.sender` grants. The scheduled grant reducer is private in SpacetimeDB 2.10.2: database owner/team collaborators can invoke it manually, ordinary readers cannot. Its schedule table is deliberately never populated. Provision the cached camera identity with `vision/scripts/stdb_snapshot_writer.py`; a new/minted replacement identity must be granted again. The older observation/service reducers and FastAPI capture/review APIs retain their existing access behavior.

### JPEG storage and reads

| Table column | Type / role |
|---|---|
| `observation_id` | string primary key; one immutable photo per observation |
| `service_id` | u64, btree index; copied from the observation on initial photo upload |
| `mime_type` | string, always `image/jpeg` |
| `sha_256` | string, client-computed digest; outbox checks it against staged bytes before every send |
| `byte_size` | u32, actual JPEG length |
| `uploaded_ms` | u64, first successful database transaction timestamp |
| `jpeg` | `t.byteArray()`, binary `Uint8Array` in the module; hexadecimal string in HTTP JSON |

The outbox lives under `vision/.runtime/snapshot_outbox/maincloud-traycer-camera`. A URL/database hash always namespaces the configured outbox base. Disk staging errors remain scheduled for retry and are counted in health. Per-observation directory names are SHA-256 hashes of the opaque ID, avoiding path traversal. JPEG and manifest files commit before upload. The worker retries all pending entries with 0.5–8 second backoff and never blocks metadata behind a failed photo. A missing observation is retryable because the two workers commit independently. Authentication/configuration failures retain the backlog; malformed uploads quarantine that photo. A successful upload commits an `acked` manifest before deleting the spool JPEG. The original local crop is retained. On startup, the journal supplies backfill paths even for older services and already acknowledged metadata. Photos whose original files are unavailable cannot be backfilled.

The dashboard shows the latest four non-rejected trays. `IntersectionObserver` triggers a per-ID SQL query only for visible/near-visible photo cards (100 px margin); a browser without that API fetches just those four rendered cards. SQL selects `jpeg, mime_type, byte_size` from `tray_snapshot` using a validated observation ID. The reader validates the buffer, converts hex to `Uint8Array`, creates an `image/jpeg` Blob/object URL, deduplicates concurrent reads, and keeps at most 16 completed cached photos. Missing/failed photos have a ten-second retry cooldown. Three-second metadata polling never includes JPEG columns. Service changes clear photo URLs; navigation aborts requests and revokes URLs. Observation revisions reuse an already displayed immutable photo.

There is no automatic cloud JPEG expiry. An explicitly authorized writer may call `purge_service_snapshots` after closing a service; metadata and totals remain. A private `snapshot_purge` tombstone permanently rejects future uploads for that service, including delayed retries. Reopening that service does not clear the tombstone; use a new service ID for new captures. SQL JSON uses roughly two characters per JPEG byte; the 256 KiB app limit avoids exceeding the HTTP upload body limit.

See [JPEG rollout and verification](spacetimedb-jpeg-storage.md) for provisioning, backfill, retention, and tests.

## Simulation authority and persistence

The deterministic [shared engine](../packages/sim-core/src/engine.ts) runs inside the database module. It owns admissions/replacements, movement/navigation, queues, seats, meal/eating rules, conversations/invitations, time, waste, job generation, and action validation. Node supplies decisions; React presents results.

`sim_checkpoint` stores the full serialized `State` per run, including configuration, seed and cast cursor, active students, personal memory/persona/appearance, jobs, conversations, invitations, seats/pairs, simulation counters/timers, and metrics. `load()` normalizes restored characters. `persist()` derives relational/public projections, records newly emitted messages/events/waste/completed visits, clears those pending event buffers in the state, and writes the checkpoint in the same transaction. The checkpoint is the engine's durable internal state; the public tables are the client-facing projections and retained event history.

`create_run` starts paused and inserts a repeating `sim_tick_schedule` row. The interval is `config.tickMs`, default **200 ms**. Only the scheduled/module identity can invoke `tick_world`. A tick loads the checkpoint, checks the worker lease, applies ready/expired decisions as appropriate, checks archive backlog, advances the engine, persists projections/checkpoint, and updates `lastWall`. Time advance is clamped to **500 wall-clock milliseconds × speed**, limiting catch-up after a stall. Scheduled ticks still exist while paused; the engine does not advance the paused world.

### Durable decision loop

1. Engine reaches a decision point and creates a per-student job with context, student revision, legal action list, and unique job ID.
2. `persist()` inserts missing `sim_decision_job` rows as `pending`, and marks outstanding jobs absent from engine state `stale`.
3. Granted Node worker reads the `worker_jobs` view from its local SDK cache. Its 100 ms dispatch interval chooses pending jobs for the selected run, up to configured concurrency, default **8**.
4. `claim_decision` validates the active worker and run, changes job to `claimed`, stamps sender identity/epoch, increments generation, and assigns `now + jobMs`, default **30 seconds**, as the deadline.
5. Worker builds an external decision request using only the student's own context/history, nearby roster, legal actions, menu, and applicable speech rules. OpenAI Responses is the default; OpenRouter is selected when OpenAI credentials are absent; `--fake` uses deterministic fallback without a provider call. Default request timeout is **10 seconds**, visit budget **256,000 tokens**, and maximum decisions **64**.
6. Provider layer permits up to three attempts within the job budget and one malformed-action repair, then falls back. `record_attempt` persists token/latency/status/model/request ID and estimated-usage flag, idempotently by attempt ID; usage is added to engine state.
7. `submit_decision` validates granted sender, lease, epoch, owner, generation, run, and source. The shared engine validates student/job revision and action legality. A matching duplicate already applied result is ignored; a conflicting duplicate fails. If running/draining, it applies immediately and persists; if paused, it saves the result as `ready` for later application.
8. Scheduled tick applies ready results after resumption and deterministically resolves expired claimed jobs. Stale claims/results cannot advance a replaced student. If a ready result fails current validation, the job is reset to pending for reclamation.

Actions: `choose_food`, `eat`, `finish_meal`, `invite_nearby`, `respond_to_invitation`, `speak`, `pass_turn`, `leave_conversation`, and `continue_journey`. `submitDecision` carries a structured `StudentAction`, including portions, targets, invitation decision, text/topic, and public explanation; it does not carry arbitrary executable instructions.

### Simulation reducers

| HTTP / CLI name | Arguments, using TypeScript names | Authorization / effect |
|---|---|---|
| `grant_operator` | `identity: Identity` | Granted caller can grant another identity |
| `create_run` | `runId: string`, `configJson: string` | Granted caller; validate config/run ID; checkpoint, projections, schedule |
| `control_run` | `runId: string`, `command: string`, `value: f64` | Granted caller; pause/resume/drain/stop/speed/population/delete; resume requires lease |
| `register_worker` | `runId: string`, `epoch: string` | Granted caller; establish sender identity + epoch and 15-second lease; prevent competing epoch under active lease |
| `heartbeat_worker` | `runId: string`, `epoch: string` | Active worker; extend lease to now + 15 seconds |
| `release_worker` | `runId: string`, `epoch: string` | Active worker; clear lease |
| `claim_decision` | `runId: string`, `epoch: string`, `jobId: string` | Active worker; claim pending job for running/draining run |
| `record_attempt` | `runId`, `epoch`, `attemptId`, `jobId`: strings; `tokens`, `latencyMs`: u32; `status`, `model`, `requestId`: strings; `estimated: bool` | Active owning worker; idempotent attempt and usage accounting |
| `submit_decision` | `runId`, `epoch`, `jobId`: strings; `generation: u32`; `action: StudentAction`; `source: string` | Active owning worker and current generation; validate/apply or save ready |
| `tick_world` | scheduled timer row | Private scheduled invocation; lease/time/jobs/engine/persistence |
| `acknowledge_archive` | `runId`, `epoch`: strings; `visitIds: string[]` | Active worker; mark completed visit exports acknowledged, max 100 IDs |
| `prune_archive` | `runId`, `epoch`: strings | Active worker; delete acknowledged visits older than retention and related retained records |
| `init` | lifecycle only | Grant initial publisher identity |

Controls use speed choices **0.5, 1, 2, 4, 8**. Run status is one of `running`, `paused`, `draining`, `stopped`, `awaiting_worker`, and `storage_blocked`. `drain` stops admissions and lets current visits finish. `delete` removes run/checkpoint/projections/jobs/attempts/timers, preserving grants and local archive files. `stop` retains persisted records. Job status is `pending`, `claimed`, `ready`, `applied`, or `stale`.

### Simulation subscriptions and presentation

| Subscriber | SQL subscriptions | Scope |
|---|---|---|
| React live app | `sim_run`, `sim_student`, `sim_inspection`, `sim_tray_item`, `sim_message`, `sim_waste_event`, `my_access` | Unfiltered table subscriptions; selected run filtered in browser cache |
| Node worker and non-observer TUI | All ten public tables, plus `worker_jobs`, `worker_attempts` | Public table queries use `WHERE run_id = ...` when a run is specified; worker views subscribe unfiltered and worker filters run locally |
| CLI observer/TUI | All ten public tables | Run-filtered when requested; no private worker views |

SDK subscriptions populate an initial local typed cache and receive subsequent matching row changes over WS/WSS. React rereads this cache every **200 ms**; that is local hydration, not network SQL polling. It reconstructs students from `stateJson`, inspection, and tray rows, projects world/metrics/waste into HUD/scene data, and interpolates positions between authoritative motion snapshots. It does **not** advance the live world locally. Closing a browser leaves the database and Node worker running.

`worker_jobs` exposes pending/claimed/ready jobs only to a caller present in `sim_grant`; `worker_attempts` exposes attempt rows to granted callers; `my_access` returns a per-caller permission row. The grants are database-wide, not per run. Granted operators and workers share the same grant mechanism. Public `sim_inspection` includes persona and personal memory; those are intentionally visible to readers of this demo.

### Leases, connection recovery, and archives

The worker generates a process epoch UUID, registers its sender identity, and renews a **15-second lease** every **five seconds**. Tick changes an active run to `awaiting_worker` when the lease expires, retaining its prior running/draining status. Node reconnects using its cached token, resubscribes, registers its epoch, and resumes an `awaiting_worker` run. Reconnect delays back off from **0.5 to 10 seconds**. Browser reconnection uses the same delay range and rehydrates from a fresh subscription.

Every five seconds Node exports up to 50 unarchived visits to `sim/archives/<run>/*.ndjson`. Each envelope has a SHA-256 of its JSON record, plus run/version/config, visit summary, activity events, and messages heard by that student. It writes a temporary file, `fsync`s file data, renames it, `fsync`s the directory, then calls `acknowledge_archive`. Only acknowledged visits past the default **one-hour** database retention may be pruned. Local NDJSON files older than **seven days** are removed by the worker's cleanup. The export record does not separately copy API-attempt rows.

At the default **1,000 unacknowledged completed visits**, the database sets `storage_blocked`; after exports bring backlog below the configured limit, Node resumes it. Ctrl-C/SIGTERM attempts to pause/checkpoint, abort/wait for calls, finish archive work, release lease, and disconnect. A cloud-hosted database still needs the external Node worker for model decisions and archive exports.

### Identities, controls, and generated bindings

Node identity tokens are cached in permission-restricted `sim/.runtime/identity-<endpoint>-<database>*.json` files. Browser tokens live in localStorage keyed by endpoint/database. External provider keys stay in Python/Node environments.

The simulation module's `init` grants its publisher identity. CLI start uses that logged-in CLI identity to call `grant_operator` for the Node SDK identity. React can obtain operator access through a localhost-only Vite `POST /__traycer/operator` endpoint, which verifies loopback peer, host, matching origin, database/URI, and identity format before invoking the CLI grant. Hosted builds require a manual grant; `VITE_AUTO_GRANT=false` disables auto-grant. Public reads require no operator grant; control/worker mutations do.

The simulation publishing script typechecks, publishes the module, and generates `sim/src/module_bindings`. Node and React import those same bindings. Vision publishing generates `web/src/observation_bindings`, but the current camera dashboard uses its hand-written HTTP reader, and those generated camera bindings are unused in the current React simulation app.

## Boundaries that are not implemented

| Boundary | Current behavior |
|---|---|
| Camera database ↔ simulation database | No synchronization, shared service/run IDs, cross-module join, or authoritative transfer of observations |
| Website `/simulation` ↔ React app | Iframe embedding of a separate app; no shared database backend between camera and simulation |
| Offline simulation / comparisons | Browser/worker scripted shared-engine execution; no SpacetimeDB or model calls |
| Relay characters | Independent agents and local state; no camera/database/simulation tool connection |
| Gemini insights | Python memory cache and response; no persisted database workflow |
| Recipes and supplier research | Recipe button attempts `/recipes`, but current FastAPI has no matching implementation; no recipe/supplier database tables or reducers |
| Conversation audio | No database-connected voice workflow in the simulation |

## Evidence and handoff files

The final poster is a **3840 × 3840 PNG**, rendered from an [editable SVG](../output/imagegen/traycer-spacetimedb-architecture-current.svg) produced by [this reproducible renderer](../output/imagegen/render_spacetimedb_architecture.py). The built-in image tool produced initial drafts from [the saved architecture prompt](../output/imagegen/traycer-spacetimedb-architecture-current-prompt.txt); its connector/status inaccuracies led to rendering the final engineering diagram from vector source. No generated draft was used as the final deliverable. The field/index inventory below is generated directly from the read-only deployed schema exports, so it remains legible and exact when the poster is viewed at reduced size.

| Evidence | File |
|---|---|
| Camera deployed schema | [camera-schema.json](architecture/2026-10-04/camera-schema.json) |
| Simulation deployed schema | [simulation-schema.json](architecture/2026-10-04/simulation-schema.json) |
| Every deployed table field/type/key/index | [schema-inventory.md](architecture/2026-10-04/schema-inventory.md) |
| JPEG rollout, byte verification and camera health | [jpeg-runtime-snapshot.json](architecture/2026-10-04/jpeg-runtime-snapshot.json) |
| Camera live health and simulation run observation | [runtime-snapshot.json](architecture/2026-10-04/runtime-snapshot.json) |
| Camera module | [vision/spacetimedb/src/index.ts](../vision/spacetimedb/src/index.ts) |
| Mirror / recovery | [vision/traycer_vision/spacetime.py](../vision/traycer_vision/spacetime.py) |
| Physical dedup and revision management | [vision/traycer_vision/observations.py](../vision/traycer_vision/observations.py) |
| Python live API / insights orchestration | [vision/traycer_vision/server.py](../vision/traycer_vision/server.py) |
| Cloud SQL polling | [frontend/src/cloud-observations.js](../frontend/src/cloud-observations.js) |
| Browser totals and AI-insights requests | [frontend/src/dashboard.js](../frontend/src/dashboard.js) |
| Simulation module | [sim/spacetimedb/src/index.ts](../sim/spacetimedb/src/index.ts) |
| Typed worker subscriptions | [sim/src/connection.ts](../sim/src/connection.ts) |
| Worker loop / leases / reconnect | [sim/src/service.ts](../sim/src/service.ts) |
| Provider calls / action parsing | [sim/src/llm.ts](../sim/src/llm.ts) |
| Visit export / retention | [sim/src/archive.ts](../sim/src/archive.ts) |
| Shared engine state contract | [packages/sim-core/src/types.ts](../packages/sim-core/src/types.ts) |
| Default timing / budgets / retention | [packages/sim-core/src/config.ts](../packages/sim-core/src/config.ts) |
| React subscriptions and projection | [web/src/data/remote.ts](../web/src/data/remote.ts) |
| Localhost grant enforcement | [web/dev/operator-access.ts](../web/dev/operator-access.ts) |

This document and image are a dated handoff, not a live monitor. Re-check the code, configuration and deployed schemas when modifying either module.
