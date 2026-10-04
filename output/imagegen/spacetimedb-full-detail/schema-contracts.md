# Current deployed schema and callable contracts

Inspected 2026-10-04 08:17 UTC; checkout 657e107.

## traycer-camera · 7 public / 3 private

### food_item

PUBLIC

```text
id: u64  PK  autoInc
observation_id: string
service_id: u64
idx: u16
display: string
cls: string
conf: f64
leftover_frac: f64
leftover_level: string
est_mass_g: f64
method: string
container_cls: string
bbox: f64[]

BTree indexes:
(id)
(observation_id)
(service_id, display)
```

### food_total

PUBLIC

```text
key: string  PK
service_id: u64
food: string
grams: f64
carbon_kg: f64
cost_usd: f64
water_l: f64
trays: u32
trays_leftover: u32

BTree indexes:
(key)
(service_id)
```

### impact_factor

PUBLIC

```text
food: string  PK
carbon_kg_per_kg: f64
price_usd_per_kg: f64
water_l_per_kg: f64
portion_g: f64
source: string

BTree indexes:
(food)
```

### service

PUBLIC

```text
id: u64  PK
name: string
started_ms: u64
ended_ms: u64
is_open: bool

BTree indexes:
(id)
(is_open)
```

### service_total

PUBLIC

```text
service_id: u64  PK
trays: u32
pending: u32
grams: f64
carbon_kg: f64
landfill_kg: f64
cost_usd: f64
water_l: f64
updated_ms: u64

BTree indexes:
(service_id)
```

### tray_observation

PUBLIC

```text
id: string  PK
service_id: u64
rev: u32
ts_ms: u64
ts: string
camera_id: string
source: string
trigger: string
status: string
tray_track_id: i64
frame_id: u64
bbox: f64[]
snapshot_path: string
snapshot_url: string
foods_method: string
vlm_provider: string
vlm_model: string
vlm_latency_ms: f64
vlm_error: string
json: string

BTree indexes:
(service_id)
(ts_ms)
(id)
(status)
```

### tray_snapshot

PUBLIC

```text
observation_id: string  PK
service_id: u64
mime_type: string
sha_256: string
byte_size: u32
uploaded_ms: u64
jpeg: u8[]

BTree indexes:
(observation_id)
(service_id)
```

### snapshot_purge

PRIVATE

```text
service_id: u64  PK
purged_ms: u64

BTree indexes:
(service_id)
```

### snapshot_writer

PRIVATE

```text
identity: Identity  PK

BTree indexes:
(identity)
```

### snapshot_writer_grant

PRIVATE

```text
id: u64  PK
scheduled_at: ScheduleAt
identity: Identity
enabled: bool

BTree indexes:
(id)
```

## traycer-agent-sim · 10 public / 5 private

### sim_activity_event

PUBLIC

```text
id: string  PK
run_id: string
student_id: string
time: f64
wall: f64
json: string

BTree indexes:
(run_id)
(id)
```

### sim_conversation

PUBLIC

```text
id: string  PK
run_id: string
json: string

BTree indexes:
(run_id)
(id)
```

### sim_inspection

PUBLIC

```text
id: string  PK
run_id: string
persona_json: string
memory_json: string

BTree indexes:
(id)
(run_id)
```

### sim_invitation

PUBLIC

```text
id: string  PK
run_id: string
json: string

BTree indexes:
(id)
(run_id)
```

### sim_message

PUBLIC

```text
id: string  PK
run_id: string
conversation_id: string
time: f64
wall: f64
json: string

BTree indexes:
(conversation_id)
(run_id)
(id)
```

### sim_run

PUBLIC

```text
run_id: string  PK
status: string
version: string
time: f64
speed: f64
active: u32
target: u32
config_json: string
world_json: string
metrics_json: string
last_wall: f64
lease_until: f64
worker_epoch: string
worker_identity: string

BTree indexes:
(run_id)
```

### sim_student

PUBLIC

```text
id: string  PK
run_id: string
name: string
phase: string
activity: string
x: f64
z: f64
heading: f64
state_json: string

BTree indexes:
(id)
(run_id)
```

### sim_tray_item

PUBLIC

```text
id: string  PK
run_id: string
student_id: string
food_id: string
served: u32
consumed: u32
remaining: u32
deposited: bool

BTree indexes:
(id)
(run_id)
(student_id)
```

### sim_visit_summary

PUBLIC

```text
id: string  PK
run_id: string
wall: f64
json: string
archived: bool

BTree indexes:
(id)
(run_id)
```

### sim_waste_event

PUBLIC

```text
id: string  PK
run_id: string
student_id: string
time: f64
wall: f64
json: string

BTree indexes:
(id)
(run_id)
(student_id)
```

### sim_api_attempt

PRIVATE

```text
id: string  PK
run_id: string
job_id: string
student_id: string
tokens: u32
latency_ms: u32
status: string
model: string
request_id: string
estimated: bool
wall: f64

BTree indexes:
(id)
(run_id)
```

### sim_checkpoint

PRIVATE

```text
run_id: string  PK
json: string

BTree indexes:
(run_id)
```

### sim_decision_job

PRIVATE

```text
id: string  PK
run_id: string
student_id: string
status: string
revision: u32
context_json: string
result_json: string
source: string
owner: string
epoch: string
generation: u32
deadline: f64
wall: f64

BTree indexes:
(run_id)
(id)
(status)
```

### sim_grant

PRIVATE

```text
identity: Identity  PK

BTree indexes:
(identity)
```

### sim_tick_schedule

PRIVATE

```text
scheduled_id: u64  PK  autoInc
scheduled_at: ScheduleAt
run_id: string

BTree indexes:
(scheduled_id)
```

## Camera reducers · 6 + init

```text
end_service()
  client callable

init()
  private / scheduled or lifecycle

purge_service_snapshots(serviceId: u64)
  client callable

set_snapshot_writer(grant: SnapshotWriterGrant)
  private / scheduled or lifecycle

start_service(id: u64, name: string)
  client callable

upload_snapshot(observationId: string, sha256: string, jpeg: u8[])
  client callable

upsert_observation(obsJson: string)
  client callable

```

## Simulation reducers · 12 + init

```text
acknowledge_archive(runId: string, epoch: string, visitIds: string[])
  client callable

claim_decision(runId: string, epoch: string, jobId: string)
  client callable

control_run(runId: string, command: string, value: f64)
  client callable

create_run(runId: string, configJson: string)
  client callable

grant_operator(identity: Identity)
  client callable

heartbeat_worker(runId: string, epoch: string)
  client callable

init()
  private / scheduled or lifecycle

prune_archive(runId: string, epoch: string)
  client callable

record_attempt(runId: string, epoch: string, attemptId: string, jobId: string, tokens: u32, latencyMs: u32, status: string, model: string, requestId: string, estimated: bool)
  client callable

register_worker(runId: string, epoch: string)
  client callable

release_worker(runId: string, epoch: string)
  client callable

submit_decision(runId: string, epoch: string, jobId: string, generation: u32, action: StudentAction, source: string)
  client callable

tick_world(timer: SimTickSchedule)
  private / scheduled or lifecycle

```

## Wire types and views

StudentAction: {kind:string, explanation:string, portions:FoodPortion[], targets:string[], invitation_id:string,
  join:bool, message:string, topic:string}. FoodPortion: {food_id:string, grams:u32}.
SimTickSchedule / SnapshotWriterGrant reducer row arguments have the fields shown in their corresponding private tables.
worker_jobs → SimDecisionJob[]; worker_attempts → SimApiAttempt[]: empty for callers without sim_grant.
my_access → {id:string PK, allowed:bool}[]: one caller-specific row; all three views are public, identity-dependent.
ScheduleAt = Interval(TimeDuration) | Time(Timestamp). Identity wraps u256. JPEG = u8[] (HTTP JSON encodes hex).
Camera grant schedule table remains empty: set_snapshot_writer is manually invoked by owner/team, never scheduled.
upsert_observation/start_service/end_service do not check writer grants; snapshot upload/purge do check ctx.sender.
