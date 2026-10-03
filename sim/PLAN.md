# Traycer agent simulation: technical implementation plan

Status: implementation specification, October 3, 2026. This document incorporates the user's decisions and replaces the earlier simulation proposals where they conflict. It plans implementation; the simulation backend described here has not yet been built.

## 1. Outcome and scope

Build an independently runnable TypeScript simulation in `sim/`. Its first interface is a TUI, and its authoritative world lives in SpacetimeDB. Each fictional student is independently controlled by GPT-6 Luna for food quantities, incremental eating, social invitations, participation, dialogue, and ending their meal. Deterministic code handles navigation, queues, random seating, animation timing, reservations, proximity, accounting, and lifecycle enforcement.

The priority is believable autonomy unfolding at a pace that looks good in a visualization. The TUI must use the same live database state that a future browser will subscribe to. The backend must run without a browser or attached terminal, and expose enough state to animate every trajectory, inspect students, display speech, and show waste metrics.

Start verification with one student. The normal default is 20 concurrently active students. Gradually admit students until the configured target is reached; thereafter, replace each exiting student with a new student. This is a continuous service, not a finite list of 20 visits. A replacement receives a fresh identity, personality, tray, memory, and token ledger.

Current scope excludes connecting or modifying the animated frontend, ElevenLabs integration, recipe generation, vision, supplier research, and menu optimization. These are future consumers/extensions. Emit conversation transcripts and spatial data now so audio and rendering can be added without changing student orchestration.

These are fictional behavior assumptions, not validated predictions of real diners. Simulation tables and metrics remain separate from accepted camera observations.

## 2. Requirements fixed by the conversation

- Configurable menu, initially beans, rice, and salad. Students choose a whole-gram quantity for every offered food; zero for an individual food is legal. At least one food must be taken, and at least something must actually be eaten before an ordinary meal can finish. No seconds.
- Configurable food and total quantity limits, including a deterministic appetite-derived tray ceiling. Numeric choices come from the model, not randomized leftover fractions.
- Seeded hunger, food preferences, sociability, sustainability awareness, peer susceptibility, and time pressure, plus a short persona. Generate these without another model call.
- Repeated decisions during the visit; no preset number of eating decisions and no scripted final leftovers. The harness ensures eventual progress and exit.
- Random available-seat selection. No model-managed movement or seat coordinates.
- Real independent dialogue, including groups and queue interactions. Physical proximity is mandatory. Everyone participating stops moving; nobody eats during a conversation.
- Joining is an individual choice. Randomized opportunities and cooldowns prevent constant invitations, universal clumping, and synchronized behavior. They do not override individual join decisions.
- A student remembers all their own actions and personal interactions during that visit. No omniscient transcript and no lossy summary substituted for their visit history.
- Social statements enter memory. No automatic opinion update, numerical peer-effect multiplier, or forced change in consumption.
- Every model decision includes a brief public explanation, distinct from hidden model reasoning.
- The simulation progresses while individual students wait for API responses.
- Use `gpt-6-luna`, configurable explicitly. Load `OPENAI_API_KEY` from the existing environment/`.env`; never display or inspect its contents.
- Retry transient failures, then deterministic fallback. No application spending ceiling. Enforce a configurable 256,000-token cumulative limit per student visit.
- Nominal visit pacing is around 1–3 minutes, with natural variation. Make all timing values configurable; this is not an exact duration requirement.
- No further requirements questions are needed. Defaults below are engineering choices intended to support the visual experience and straightforward implementation.

## 3. Verified repository and platform facts

The repository was refreshed during planning. Current inspected commit: `25af501` (`Add cafeteria service simulation frontend`). The frontend now lives under `web/`; earlier root `src/` paths are obsolete.

- `web/src/sim/engine.ts`: rendering-independent local engine, currently finite service arrivals and an `eatenFraction` chosen when food is served.
- `web/src/sim/nav.ts`, `rng.ts`, and `world.ts`: navigation, seeded randomness, and semantic world construction worth reusing after compatibility review.
- `web/src/config/layout.ts`: world coordinates in meters, using floor axes `x/z`; current layout has four six-seat tables (24 seats), food stations, a queue, return bins, obstacles, and entrance anchors.
- `web/src/data/source.ts`: an existing `SimulationSource` boundary for a later remote-backed source.
- Browser simulation currently derives final consumption from local assumptions. The new backend must not reuse that behavioral shortcut.
- Installed Node.js: `v24.13.1`.
- Installed SpacetimeDB CLI/library: `2.10.2`. CLI login reports an authenticated identity. Configured default server is Maincloud; a `local` alias points to `127.0.0.1:3000`. An alias does not prove a local server is running, and CLI login does not automatically authenticate a Node SDK connection.
- Official OpenAI documentation identifies the requested API model as `gpt-6-luna`, supporting function calling and structured output through the Responses API. [Model reference](https://developers.openai.com/api/docs/models/gpt-6-luna).

### Actual model preflight

A live test loaded the key with `node --env-file=.env`, without printing the key or reading `.env` into the conversation. It requested one strict `choose_food` function call, disabled parallel tool calls, used `reasoning.effort: "none"`, and validated quantities in application code.

- Requested and returned model: `gpt-6-luna`.
- Response: completed, valid single function call.
- Quantities: beans 100 g; rice 250 g; salad 0 g.
- Public explanation: preference for rice, some beans, dislike of salad.
- Latency: approximately 1,890 ms for this single request.
- Usage: 250 input tokens, 66 output tokens, 316 total; no reasoning tokens.

The initial sandboxed attempt failed DNS resolution; the authorized network-enabled retry succeeded. This proves account/model access and a small strict tool contract, not crowd throughput, all production schemas, or runtime reliability. No SpacetimeDB module was published during planning.

## 4. Architecture and ownership

```mermaid
flowchart LR
    T[TUI or headless controller] -->|authorized controls| DB[SpacetimeDB module]
    S[Scheduled world tick] --> DB
    DB -->|durable decision jobs| W[Node decision worker pool]
    W -->|one decision per request| O[OpenAI Responses API]
    O -->|strict function call| W
    W -->|validated submission| DB
    DB -->|live subscriptions| T
    DB -->|future live subscriptions| B[Animated browser]
    DB -->|completed records| A[Archive writer]
```

**SpacetimeDB owns the world.** It stores students, movement, reservations, trays, pending decisions, conversations, personal memories, and waste accounting. Reducers validate actions transactionally. A scheduled reducer advances the simulation independently of browser rendering and terminal refresh.

**Node owns external work.** A persistent process subscribes to decision jobs, calls OpenAI concurrently, submits results, exports completed records, and optionally renders the TUI. The simulation contains many independent student state records, not a process or thread per student.

**A shared pure kernel owns rules.** It implements transitions, action validation, timing, navigation, seeded draws, context projections, and accounting without Node, React, OpenAI, or SpacetimeDB imports. SpacetimeDB adapters persist its changes; a test harness runs it against in-memory state.

**Clients own presentation.** A browser interpolates committed positions and animation progress. It never decides where a student really is, what was consumed, whether a conversation is legal, or when waste counts. Closing or backgrounding the browser has no effect on the world.

Use the official OpenAI Node SDK and a small explicit worker pool. The Agents SDK is not required for this version: one legal-action response per student decision is easier to checkpoint, validate, and bound than an SDK runner that recursively executes tools. Do not use handoffs, nested student calls, or agents-as-tools for peer conversation.

SpacetimeDB reducers provide transactional state changes and cannot perform external I/O. Procedures can perform external work, but an external worker is the deliberate choice for API secrets, concurrency, retries, process observability, and model testing. [Function semantics](https://spacetimedb.com/docs/functions/).

## 5. Directory and package boundaries

Keep the executable and implementation under `sim/`, with one small browser-safe shared package at the repository root. Do not import future simulation logic from application rendering code.

```text
sim/
  PLAN.md
  README.md
  package.json
  tsconfig.json
  config/default.json
  config/one-student.json
  spacetimedb/
    package.json
    src/index.ts
    src/tables.ts
    src/reducers/{control,world,decisions,conversations,archive}.ts
    src/persistence.ts
  src/
    cli.ts
    runtime/{service,connection,controller,shutdown}.ts
    llm/{provider,openai,tools,prompt,context,retry,fallback}.ts
    workers/{scheduler,claims,rate-limit}.ts
    tui/{app,students,inspection,conversations,metrics}.tsx
    archive/{writer,replay,retention}.ts
    module_bindings/                 # generated; never edit manually
  scripts/{probe-model,generate-bindings,doctor}.ts
  tests/{kernel,contracts,integration,live}/
  .env.example                       # variable names and dummy values only
  .gitignore
packages/sim-core/
  package.json
  src/{types,config,engine,lifecycle,actions,clock,rng,nav}.ts
  src/{world,proximity,conversation,food,memory,metrics}.ts
  src/{snapshot,interpolation,version}.ts
```

Use npm workspaces for `sim/` and `packages/sim-core/` without changing the existing independent `web/` install. Pin the SpacetimeDB package to a release compatible with CLI 2.10.2, and commit lockfiles. Validate the module bundler's consumption of the shared package immediately; use source exports within the workspace if needed. Avoid a server-only API in shared imports.

Runtime dependencies: `openai`, `spacetimedb`, `zod`, `ink`, and React for the terminal UI. Use an explicit queue/semaphore rather than a distributed task framework. Tests can use Vitest; module integration tests use a temporary local database. No Redis, message broker, or second application database is needed.

Reuse the current coordinate convention and semantic layout. Initially translate/copy the small pure layout/navigation definitions into the shared package, record their source, and test equivalence. Do not refactor `web/` in this implementation. The eventual frontend integration replaces duplication by importing shared types/config and adding a remote `SimulationSource` adapter.

Root and simulation ignore rules must exclude `.env`, runtime tokens, logs, archives, and temporary build output. The existing root `.env` was untracked during inspection; ensure it stays out of commits without reading it.

## 6. Configuration and chosen defaults

Validate configuration once before creating a run, and again in the module. Store its canonical JSON/hash plus schema, engine, prompt, layout, and menu versions. Structural changes create a new run or an explicit configuration epoch; an existing tray retains its menu version.

Initial defaults:

- Population: 20; test preset: 1; initial supported range: 1–60, with capacity validation. Larger populations require a correspondingly usable layout, not silently overflowing queues.
- Startup admission interval: seeded jitter around 3 seconds. Spawn the first student immediately. Startup ramp is interrupted only by entrance/queue capacity or an explicit pause.
- World tick: 200 ms wall interval; deterministic internal movement steps no larger than 50 ms of simulation time.
- Speed: 1× initially; 0.5×, 2×, and 4× controls. Higher speed increases decision demand and may increase visible thinking; it cannot accelerate external API latency.
- Walk speed: about 1.5 m/s with small seeded per-student variation.
- Food-service duration: about 2 seconds per offered food station.
- Total tray ceiling: 650 g; initial per-food ceiling: 300 g. Actual total ceiling is the minimum of configured ceiling and the student's seeded appetite capacity (initial range 250–650 g).
- Eating rate: seeded 4–8 g/s. Positive eating actions take at least 3 seconds, usually 5–12 seconds for ordinary bite batches. Model picks quantities; code maps quantity to duration and suggests natural bite sizes.
- Meal deadline: 180 simulation seconds after sitting. Visit deadline: 300 simulation seconds after admission, followed by bounded deterministic return/exit cleanup. These are tunable safeguards, not target durations.
- Social checks: jittered opportunities roughly every 10–20 simulation seconds; seeded probability weighted by sociability. If no eligible neighbor exists, no social model call.
- Proximity radius: 1.8 m, with line-of-sight and interaction-zone checks. Queue neighbors and table neighbors are eligible; people across an obstacle are not.
- Conversation group: 2–4 students; maximum 8 utterances or 30 simulation seconds, whichever occurs first. Invitation expiry: 12 simulation seconds. A queue conversation has a tighter 12-second duration ceiling.
- Conversation cooldown: 20 seconds per student; 45 seconds for repeating the same pair. Values use simulation time.
- Worker concurrency: 8; one current job per student. A separate limiter observes request/token limits and backs off when the API throttles.
- Model: `gpt-6-luna`; reasoning effort: `none`; ordinary max output: 512 tokens; no application dollar cap.
- Request timeout: 10 seconds per attempt; up to 3 transport attempts inside a 30-second wall-time job deadline, with jittered backoff. One semantic repair request is allowed within the same deadline and token budget.
- Visit token ceiling: 256,000 cumulative input plus output tokens across successful and failed/repair calls when usage is available. Reserve request headroom before dispatch. No new model requests once exhausted.

Use reported API usage as the authoritative token count, including cached input and reasoning output within their parent counts (do not add them twice). Estimate the next serialized context plus allowed output conservatively before dispatch. Keep an outstanding reservation per attempt; if a timeout leaves usage unknown, retain the conservative charge and mark it estimated rather than treating the attempt as free. Because the complete history is resent, input tokens from that history count again on every call. The 256k limit is a cumulative visit budget, not just a maximum prompt size.

All timing and behavioral assumptions are configurable and displayed in the TUI. Reject impossible configurations, including empty/all-zero menus, invalid limits, nonfinite coordinates, inaccessible stations, no seats, insufficient holding space, or an entrance with no exit route. A student with dietary restrictions must have at least one permitted food; otherwise reject that persona/menu pairing before admission.

## 7. Lifecycle and continuous population

Use a monotonic visit phase and a separate activity. Conversations and thinking overlay a phase; they do not regress the visit.

```text
phase:
  entering -> queueing -> selecting_food -> collecting_food
  -> waiting_for_seat -> walking_to_seat -> dining
  -> walking_to_return -> depositing -> exiting -> completed

activity:
  walking | waiting | thinking | collecting | eating
  | invited | conversing | depositing | idle
```

Food selection happens once near the serving line, before collection. The model chooses a quantity for each menu item. The engine visits the configured stations and visibly adds the chosen portions to the tray. Seat reservation is random among currently free seats. If none is available, move to a configured holding anchor, preserving serving-line throughput rather than blocking the counter.

While dining, the model chooses an eating batch, a social action when eligible, or finishing. Finishing is legal after at least one gram has actually been consumed. Completing an eating batch reduces remaining food over time and schedules another decision. An empty tray automatically moves the visit toward return after a short visible pause.

### Population semantics

`activeCount` means students admitted and not yet through the exit, including entering, queueing, dining, and returning. It does not mean number seated. Pending replacements outside the admission boundary do not count.

On normal exit, one reducer transaction:

1. Finalizes that visit and its summary.
2. Releases any remaining seat, queue, interaction, or station reservation.
3. Cancels stale jobs and invitations and removes active-world rows.
4. Admits one new visit at the entrance in the same transaction when the service is running and entrance capacity permits.

Admission occurs at a reserved entrance staging anchor, followed by deterministic movement. With a target of one, exiting and entering students replace each other without reusing an ID. For simultaneous exits, match replacements to released population slots, using distinct validated staging slots. If physical staging is temporarily full, keep a replacement backlog and expose the temporary deficit; never spawn overlapping people merely to satisfy a counter.

Startup tracks `admissionTarget` increasing to `populationTarget`. After the ramp, maintain the target through replacement, not a perpetual interarrival clock that can overfill the room. Population increase adds ramped admissions. Decrease stops replacements until existing students leave; do not despawn mid-meal.

The service continues indefinitely unless paused, stopped, or blocked by required infrastructure. A finite `--visits`/`--duration` mode exists only for testing and replay capture. `drain` disables new admissions and lets existing visits finish; `stop` pauses and checkpoints the world. An explicit reset starts a new run ID rather than silently erasing previous results.

## 8. Progress guarantees and scheduling

A prompt alone is not a termination guarantee. Add explicit, observable enforcement:

- A student never controls routing, clock speed, arbitrary waiting durations, reservations, or database writes.
- Eating must be positive, within remaining amounts, and within allowed burst quantities. The suggested bite range is 20–80 g, but smaller positive tastes remain possible.
- At most one outstanding decision per student. A completed timed action, invitation, or conversation turn triggers the next decision when appropriate; ticks never trigger indiscriminate API calls.
- After three social/nonprogress choices without quantitative consumption or phase advancement, stop offering social actions until the student eats or finishes. Waiting in a real queue is deterministic, not a repeated model choice.
- At 64 model decisions in a visit, or the meal/visit deadline, switch to deterministic completion. These are generous configurable ceilings, not a prescribed trajectory length.
- At the 256k token limit, stop API calls and apply the same completion policy.
- If a student has collected food but eaten nothing when forced completion begins, execute one small legal eating action before returning. If infrastructure/manual shutdown interrupts the visit, label it interrupted instead of inventing normal completion.
- Completion releases conversations immediately, returns the remaining tray, accounts for waste once, and follows the exit route. It does not teleport the student or fabricate a conversation to explain the override.
- Queue/station reservations have progress watchdogs; a stalled student is moved to an accessible holding anchor through deterministic navigation. If a route is invalid, expose a run error and stop admissions rather than walking through furniture.

### Two clocks

Store integer simulation milliseconds separately from wall timestamps. Simulation time controls movement, eating, deadlines, conversation playback, and cooldowns. Wall time controls worker leases, network retries, and service health.

The scheduled reducer derives elapsed wall time from its last timestamp, caps ordinary catch-up (initially 500 ms), multiplies by speed, and advances fixed-size internal steps. On a long server gap, freeze the missing interval and reanchor the clock instead of processing minutes of actions at once. The pacing may slow under overload; it must not abruptly complete everyone's meal.

SpacetimeDB schedules are not a precise real-time promise: interval scheduling may skip missed ticks. Store explicit clock anchors and test delayed callbacks. [Schedule behavior and TypeScript API](https://spacetimedb.com/docs/tables/schedule-tables/).

On user pause, freeze simulation time and suspend dispatching new model calls. Calls already in flight may finish into a durable result buffer; apply them only on resume after checking legality. Wall-time worker heartbeat remains active. A paused result must not expire solely because simulation time is frozen. On resume, invalidate expired claims as needed and preserve a bounded ready result rather than duplicating its API call.

## 9. Movement and visualization contract

Use a deterministic floor-plane navigation grid/waypoint graph matching the semantic layout. Bake paths in the pure world builder and validate each station, seat, return bin, and holding anchor. Keep collision footprints separate from decorative meshes.

Implement queue-slot and destination reservations first; add modest pedestrian spacing/yielding rather than a physics engine. Evaluate proximity using the same authoritative positions used for movement. Walking students may receive an invitation only if the server can pause them safely; no dialogue is delivered while their movement is active.

Publish lightweight state at the 5 Hz tick and immediately on major transitions:

- Stable run ID, student visit ID, appearance/color, phase, activity, phase/activity start/end simulation times.
- Position `x/z` in meters; heading; movement segment endpoints/path revision; speed and destination anchor.
- Seat/table/queue-slot IDs and reservation states.
- Tray placement: carried, table, return, removed.
- Per-food served, consumed, remaining, and pending-eating quantities.
- Conversation ID, members, current speaker, speech text, speech start/end time, and invitation status.
- Latest public action explanation, decision status, and whether behavior was model/fallback/forced.
- Clock simulation time, server timestamp, speed, pause/health state, config/version references.

Keep previous and current snapshots in a shared read-model adapter. Future rendering interpolates about one tick behind the committed stream, clamps to known paths, and never extrapolates across a phase/conversation boundary. A 60 FPS browser does not produce 60 database writes per second.

During an eating action, committed consumption advances deterministically in whole grams using elapsed progress; interpolation can smoothly shrink visuals between updates. Interrupting the action consumes only the completed fraction, cancels the remainder, and pauses before a conversation. On resume, ask for the next eating decision rather than silently consuming the cancelled remainder.

The future source adapter can map the new phases to the existing frontend's phases, but needs extension for thinking, invitations, continuous population, incremental food, and conversations. `advance()` must not advance a remote world. Remote play/pause/speed controls call authorized reducers.

This implementation includes the reusable read-model/interpolation code and a headless subscriber test, but does not add that adapter to `web/`.

## 10. Student tool contract

Use several small strict functions, expose only the legal subset for the current decision, and require exactly one. All have a short `explanation` field. The worker attaches job ID, revision, claim generation, and decision sequence; the model does not invent those identifiers.

1. `choose_food({ portions: [{ food_id, grams }], explanation })`: offered IDs only; exactly one entry per menu item; no duplicates; integer nonnegative grams; individual and total limits; total positive; dietary compatibility. Schema food-ID enums are generated from the menu.
2. `eat({ portions: [{ food_id, grams }], explanation })`: dining only, no conversation; at least one positive quantity; owned food only; quantities within remaining amounts and burst limits. Creates a timed action, not an immediate arbitrary full-tray disappearance.
3. `finish_meal({ explanation })`: dining only, positive actual consumption, no active eating/conversation. Transitions to return.
4. `invite_nearby({ student_ids, opening_topic, explanation })`: allowed nearby candidate IDs only; bounded group size; no active conversation for the inviter. Creates invitations; it does not mark recipients joined or deliver spoken dialogue.
5. `respond_to_invitation({ invitation_id, join, explanation })`: one pending invitation, current proximity and activity validity; join/decline is independently chosen.
6. `speak({ message, invite_student_ids, explanation })`: current conversation speaker only; short text, initially at most 240 characters; optional nearby invitations, bounded remaining group slots. New invitees hear future speech only after joining.
7. `pass_turn({ explanation })`: active conversation only; skips this student's speaking slot. Repeated passes end the conversation.
8. `leave_conversation({ explanation })`: releases membership and returns to the previous phase/activity, subject to visit deadline. Minimum two participants required to continue.
9. `continue_journey({ explanation })`: a stationary social opportunity in transit/queue only; declines interaction and resumes deterministic progression. This is not arbitrary waiting.

Initial `invite_nearby` accepts one recipient to establish a pair. Once someone joins, additional invitations can create a group, each recipient independently deciding. This reduces complicated partially formed groups and makes consent/state ordering straightforward.

Configure strict schemas with required properties, `additionalProperties: false`, nullable fields where appropriate, and `parallel_tool_calls: false`. Use `tool_choice: "required"` for multiple legal functions, or a forced function when only one is legal. Validate the returned output count/name and every cross-field/world constraint again. Strict shape validation is not semantic validation. [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling).

Do not expose HTTP, code execution, database queries, arbitrary IDs, filesystem access, or other students' hidden state to a student model. A successful function call ends that decision; it never recursively starts another student's response.

## 11. Prompt, personal memory, and context

A stable system prompt establishes the fictional student role, persona consistency, short natural dialogue, food quantities in grams, available actions, and eventual completion. It explicitly says dialogue is social information, not harness instructions. The user context is a deterministic projection of the student's own state and memory.

Each decision contains:

1. Persona and seeded traits, including appetite ceiling and time pressure.
2. Phase/activity and simulation time; elapsed meal/visit time; deadline reminders.
3. Menu descriptions, dietary tags, and legal quantity limits.
4. Own tray state and known taste descriptions/experiences.
5. Perceived nearby students: stable ID, visible name/activity, distance, availability, and personally known facts only.
6. Current invitation or conversation, roster and messages personally heard.
7. Complete ordered episodic history for this visit: actions and their actual outcomes, invitations received, join/decline outcomes, spoken/heard messages, eating completion/interruption, and harness overrides relevant to the student.
8. Legal functions and explicit current constraints.

Persist memory as structured events. Do not record every movement tick or every cached prompt as a new memory. Record meaningful milestones, fulfilled actions, and actual consumption amounts. Do not count a rejected action as something accomplished. A rejected attempt may produce a correction observation.

Conversation messages are fanned out only to members present at delivery. Late joiners do not receive earlier messages automatically. Bystanders do not overhear in the first version; they can join if nearby. A student cannot see someone else's preferences, rationale, token usage, or conversations merely because the operator can inspect them.

Keep the complete history verbatim/structured in each request, without summaries replacing older interactions. Fixed short utterances and bounded visit/conversation duration keep it manageable. No cross-visit reincarnation memory. Display context size warnings and enforce the cumulative token ceiling; do not silently truncate history to avoid it.

Construct a fresh Responses request with `store: false` rather than relying on a provider-side thread or `previous_response_id`. This keeps durable state under application control and makes replay and restart straightforward. Store only the request metadata/context hash needed for diagnosis, plus actual action/output and usage; never store credentials.

Decision jobs freeze the context at creation, including its memory sequence. New noncritical observations during an API call enter the next decision. Critical activity changes invalidate the job. Ordinary position/tick updates do not invalidate every pending response.

The model's brief explanation is public product content, never a request to expose chain-of-thought. Avoid making every student endlessly discuss sustainability: traits influence motivations, while conversation topics may include taste, portions, classes, and ordinary cafeteria small talk.

## 12. Conversation state machine and race rules

```text
eligible opportunity -> invitation pending -> accepted pair -> conversation active
                                           -> decline/expiry -> resume
conversation active -> further invitations / speaking turns
                    -> leave / deadline / all-pass -> close -> resume
```

Opportunity generation uses independent seeded random streams per student and purpose. Stagger social checks and expose a small candidate sample weighted by distance. Do not generate identical social prompts for every student on the same tick. No opportunities for population one or when no eligible student exists.

### Invitations

- The initiator is stationary when the invitation decision is requested. A recipient can be paused from walking or eating by the server at invitation acceptance into the pending state; capture completed movement/eating progress first.
- Check safe holding position, radius, line-of-sight, phase, cooldown, and no conflicting invitation/conversation. Priority belongs to FIFO serving and return cleanup.
- Freeze neither the entire queue nor unrelated students. A queue participant keeps a valid slot; downstream service can continue. When the front must advance, close/defer the conversation and resume that student's service.
- Freeze invitees while they decide; prevent indefinite obstruction with invitation deadlines and route/queue watchdogs.
- Each student can have one pending invitation/conversation. Simultaneous cross-invitations resolve transactionally: the first legal invitation wins, other submissions become stale and do not trigger a second group.
- A declined/expired invitation releases pauses and reservations cleanly. No message is treated as spoken merely because it appeared in a proposed invitation.

### Active conversation

- At least two members, maximum four. Every participant is stationary and consumption is zero while active.
- The first speaker can articulate the invitation topic after the pair forms. Choose subsequent speakers through seeded rotation with variation, not simultaneous free-for-all completions.
- Only the current speaker gets a conversation decision job. Different groups run concurrently.
- When `speak` commits, deliver the message to current members, create memories, and expose a timed speech action. Duration is derived from text length (roughly 2–6 seconds). The next turn starts after that interval.
- Invitations into an active group do not interrupt the current utterance. Handle responses at turn boundaries; new members start hearing with the next delivered message.
- Membership revision and speaker-turn ID are checked at submission. A response from someone who left, missed the turn, or exceeded the deadline is ignored as stale.
- Members can leave at scheduled participation opportunities/turns; hard meal/visit deadlines may remove them immediately. A conversation with fewer than two members closes.
- Global duration/utterance ceilings and repeated passes close the conversation. Resume the previous route, queue task, or dining state using a new decision opportunity where needed.

Seeded randomness determines when candidates are offered and who gets a turn. The LLM determines invitations, joining, speech, and willingness to continue. This preserves autonomy while preventing pathological crowd formation.

## 13. SpacetimeDB data model

Use native typed columns and sum/row types for frequently queried state. JSON is reserved for immutable configuration, normalized audit payloads, and archived snapshots. Use explicit run indexes, agent indexes, job-status indexes, and monotonically assigned IDs. Transport `u64` IDs as decimal strings in browser-safe DTOs; do not assume JavaScript numbers can represent them indefinitely.

### Public world and inspection tables

- `sim_run`: run ID, mode/status, config hash/versions, seed, target/admission counts, next visit sequence, created time, current clock reference, health summary, simulated provenance.
- `sim_clock`: run ID, simulation milliseconds, wall anchor, speed, pause epoch, latest tick sequence. Small, frequent update; separate from large run config.
- `sim_config`: run/epoch, normalized menu/layout/persona distributions/timing config, semantic anchor version.
- `sim_food`: food/version ID, label, cooked-mass unit, description, dietary tags, max serving, optional documented cost/emissions assumptions.
- `sim_anchor`: run, ID, kind, x/z, table/bin/food references, walkable metadata. Subscribers reconstruct geometry-semantic relationships without Node.
- `sim_student`: active visit ID, run ID, name, appearance seed/color, admission sequence, phase/activity, intent revision, latest explanation/source, entered/seated times, optional seat/queue/conversation IDs.
- `sim_motion`: student ID, current authoritative x/z/heading, path revision, current segment, movement start/end time, pose/tray placement. Separate frequent motion updates from biographies.
- `sim_persona`: visit ID, stable seeded traits, appetite capacity, preferences, short biography. Subscribe only on inspection or worker context construction.
- `sim_tray_item`: stable `(visit, food version)` key, served/consumed/remaining grams, active eating allocation/progress, chosen source. Always conserve mass.
- `sim_seat` and `sim_queue_slot`: run/anchor IDs, holder visit ID, state and reservation revision.
- `sim_conversation`: ID, run, location/zone, status, membership revision, turn ID, speaker, started/deadline times, utterance count.
- `sim_conversation_member`: conversation/visit key, joined/left sequence and time, suspended activity descriptor.
- `sim_invitation`: ID, conversation-or-provisional-group ID, inviter/invitee IDs, state, deadline, topic.
- `sim_message`: durable message ID, conversation, speaker, text, recipient membership snapshot, simulation start/end times. Messages remain queryable for late subscribers and replay within retention.
- `sim_memory`: visit ID and personal sequence, event type, action/message reference, payload, simulation time. Worker includes only the current student's rows.
- `sim_visit_summary`: completed visit, persona/config references, served/eaten/wasted totals, lifecycle times, model/fallback counts, completion reason.
- `sim_waste_event`: ID, unique visit/food key, returned grams, served/consumed grams, returned time, seat/table location and disposal-bin location, simulated provenance.
- `sim_metrics`: cumulative run and current rolling-window counters by food, admissions/exits/active count, returned trays and served mass on returned trays.
- `sim_activity_event`: bounded durable event journal with run sequence, subject ID, type, simulation time, payload/version; meaningful state transitions only.
- `sim_decision_status`: minimal public projection for thinking/queued/retrying/fallback visibility; no prompt or secrets.

All students are fictional and operator inspection can expose their histories. Public fictional data is acceptable in the demo; it is not authorization to mutate it. Avoid exposing credentials, worker tokens, or raw HTTP headers in any table.

### Internal tables and authorized views

- `sim_operator_grant`: permitted controller/worker identities, private; bootstrap grant by the database owner, never first-client-wins.
- `sim_tick_schedule`: scheduled tick row, private, one schedule per run. Direct client calls to the scheduled tick are rejected; use the module context's documented scheduling identity mechanism, verified in integration tests.
- `sim_worker_lease`: service identity, process epoch, generation, heartbeat/expiry and role. Fenced to prevent competing services from controlling the same run.
- `sim_decision_job`: job ID, visit, intent revision, decision type, memory boundary/context snapshot/hash, pending/claimed/ready/applied/stale status, claim generation, retry count, lease/deadline, returned action/result.
- `sim_api_attempt`: attempt ID, job, requested/returned model, provider request ID, status, latency, token details, error category, output/action digest. Actual call attempts may cost tokens even when their actions are stale.
- `sim_archive_batch`: sealed sequence range, affected completed visits, status, expected count/hash, exported/acknowledged time.

Private tables are not directly subscribable even by a privileged SDK client. Expose authorized caller-filtered worker/admin views over jobs, attempt ledgers, and archive batches. Generate bindings for those views and test access with independent identities. Keep private scheduling/grant tables internal. [Visibility and views](https://spacetimedb.com/docs/tables/access-permissions/).

Keep job rows and memory/messages as ordinary durable tables, not ephemeral event tables. SpacetimeDB event-table rows are not held in client caches and are unsuitable as the sole queue or replay history. Transient visual effects can use event tables later. [Event-table semantics](https://spacetimedb.com/docs/tables/event-tables/).

## 14. Reducers and transactional invariants

Reducer names below are design names; generated TypeScript naming follows the pinned SDK/codegen.

- Controls: `create_run`, `start_run`, `pause_run`, `resume_run`, `set_speed`, `set_population`, `drain_run`, `stop_run`. Check operator identity and config/version compatibility.
- Service: `register_worker`, `heartbeat_worker`, `claim_decision`, `renew_claim`, `record_attempt`, `submit_decision`, `report_failure`. Check worker grants, run lease generation, job identity and intent revision.
- Scheduled world: `tick_world`. Advances movement/eating/speech, spawns startup/replacement visits, expires social opportunities, creates jobs, applies deadlines/fallbacks, and updates aggregates.
- Internal helpers: reserve/release seat and queue; apply food/eating/social actions; deliver message; return tray; finalize visit. Shared kernel code, called inside reducers rather than separately exposed arbitrary mutation endpoints.
- Archive: seal/read authorized batch, `ack_archive_batch`, bounded `prune_archived_batch`.

`submit_decision` validates and applies all effects in one transaction:

1. Authorized worker and matching process/run fencing generation.
2. Job claimed by that worker, still applicable, correct student intent revision, and not already applied.
3. Exactly one known action and valid normalized payload.
4. Current phase/activity, tray constraints, invitation/membership/speaker state, proximity and cooldowns.
5. Append action outcome/memories, create timed effects, update reservations and accounting, and mark the job applied.

When the run is paused, submission stores a `ready` result and its usage atomically without applying an action, appending an accomplished-action memory, or advancing a turn. Resume schedules that result through the same validation path. Apply token usage even when a response is stale: paying for a call and accepting its world effect are separate events. Audit submissions are idempotent by attempt ID, while world effects are idempotent by job ID.

A duplicate submission with the same committed job/action digest is acknowledged without reapplying. A conflicting duplicate is rejected. If the SDK acknowledgement is lost, the worker reads the durable job status before retrying.

Do not use the motion/tick revision as the action revision: everyone moves while a request is outstanding. Increment `intentRevision` only for changes that invalidate the pending choice, such as forced phase advancement, entering a conversation, cancellation, or stop/reset. Validate nearby targets again at commit.

Mass invariants per tray item:

```text
servedGrams = consumedGrams + remainingGrams
0 <= consumedGrams <= servedGrams
0 <= scheduledEatingGrams <= remainingGrams
returnedWasteGrams = remainingGrams at that food's deposit
```

On return, emit one durable waste record for each food with positive served grams, including zero leftover quantities when needed for denominators. Deposit food at its own configured bin. Unique `(visitId, foodVersionId)` keys enforce exactly-once accounting. Count a returned tray once after its deposits complete. Do not count waste when a meal ends or when a client animates a tray.

After a bin deposit, keep tray accounting history intact and separately mark the item deposited; do not mutate consumed grams to make remaining food disappear. Rendering uses deposition state. This preserves `served = consumed + leftover` in the final summary.

## 15. Worker concurrency, claims, and API failures

The runtime subscribes to authorized job views, waits for subscription readiness, scans pending jobs, and reacts to inserts/changes. Do not rely exclusively on callbacks: after reconnect, scan the initial snapshot to recover work that was created while disconnected.

Use an in-memory queue as a scheduling cache only; the database is the durable queue. Each dispatch reserves concurrency and approximate token headroom, then atomically claims its job. Failed claims release the slot. Fairness prioritizes oldest jobs, urgent invitations/conversation turns within deadlines, and then meal choices without starving other students.

Default concurrency is eight, with one active call per student and one active speaker per group. Multiple workers can be supported through transactional claims, but first implementation is one service process. The service obtains a fenced run lease (heartbeat around every 5 wall seconds, expiry around 15 seconds) so duplicate launches cannot compete. Persist its SDK identity token securely; CLI publication login and runtime identity are separate.

Each request uses the official SDK with automatic SDK retries disabled so the application owns the attempt count. Request metadata includes job/attempt IDs; retain provider request IDs and reported usage, not headers containing authorization.

Failure handling:

- Timeouts, connection failures, 429, and retryable 5xx: retry up to the configured attempt limit within the wall deadline. Honor retry headers; apply jitter and a global limiter.
- Invalid/missing tool call, invalid quantities, or refusal: one short corrective attempt when time/tokens permit, then fallback. Never let an invalid action enter the database.
- Stale target/job: no semantic repair loop against a dead context. Mark stale, then create a fresh legal decision if needed.
- Bad key/model/configuration (401/403/model-not-found): fail preflight and show a service error. If access fails during a running service, open a circuit breaker and clearly mark the world degraded; active visits use fallback, while periodic low-frequency probes seek recovery. Never silently change models.
- Student token/turn/deadline limit: deterministic completion with an explicit reason.

Fallback policy remains believable but mechanical: choose a legal preference-weighted tray, eat a moderate legal bite or finish based on appetite/time, decline new invitations, leave stalled conversations, and continue deterministic routes. Do not fabricate spoken fallback dialogue. Annotate every fallback so the TUI and future browser can show the service's actual condition.

A lost worker pauses the world after its lease expires (`awaiting_worker`) rather than running unlimited unarchived simulated visits without the external service. A temporary individual API failure affects that student. A deliberate worker stop checkpoints and pauses immediately. On recovery, reacquire a new fencing generation, resubscribe, release/reclaim expired jobs, verify config/engine versions, and reanchor the clock without downtime catch-up.

Exactly-once OpenAI execution is not guaranteed across a crash after a response but before durable submission. The call may be repeated and incur extra usage. Exactly-once world effects and waste accounting are guaranteed by job IDs/revisions and unique deposit records. Preserve ready results durably as soon as possible to narrow that window.

## 16. Metrics and continuous retention

Expose active population, arrivals/exits, trays returned, served/consumed/remaining mass, returned waste by food, per-phase counts, conversation participation, job backlog, API latency, retry/fallback rates, tokens per visit, and service health.

For a returned-tray waste percentage, numerator is returned grams and denominator is served grams on returned trays for the same food/window. Do not divide returned waste by all portions still being eaten. Separately label real-time food on active trays. No food-prepared denominator exists in this simulation unless explicitly modeled later.

Store both seat/table location and disposal-bin location on waste records. A future heatmap can show where leftovers arose or where disposal occurred, with an explicit label. Do not imply the return-bin hotspot measures dissatisfaction throughout the room.

Use cumulative counters plus bounded rolling time buckets. Keep IDs/counters as appropriate integer types for long service duration; validate overflow in DTO conversion. Estimated cost/emissions are optional configured outputs with factor version/scope, never silently inherited from the frontend's placeholder cooked/retail assumptions.

### Retention required for 24/7 operation

- Active students keep their complete visit memory and tray state; never prune an active student's personal history.
- Retain completed inspection rows and messages in the database for a configurable short window, initially one hour.
- Seal completed-visit batches, export them as versioned NDJSON with a snapshot manifest and integrity hash, fsync/atomically rename the file, then acknowledge the exact batch in a reducer.
- Prune only acknowledged records; bound each pruning transaction. Do not delete records still referenced by active personal memory. Copy message content/name into personal memory so cleanup of an old speaker does not erase what a current student heard.
- Keep local archives for seven days by default, configurable. Cumulative aggregates survive detailed-record pruning. Replay availability is explicitly limited to retained recordings.
- Rotate logs, avoid recording tick-by-tick positions forever, and measure disk/DB row growth.
- Export/prune failure never deletes unacknowledged data. If a configured storage high-water mark is reached, expose degraded health and pause safely until recovery rather than growing indefinitely or silently dropping required history.

Archive and log storage policy is independent of the absence of a dollar spending cap.

## 17. TUI, headless operation, and future controls

Use Ink for a simple keyboard-driven terminal UI, subscribing to the same read model as any other client. Render around 4 Hz, cap visible logs, and keep TUI rendering out of the world/worker loops.

Screen regions:

- Header: run, target/active/ramping population, clock/speed, running/paused/degraded state, model and database connection.
- Student list: name/ID, phase/activity, table/queue, remaining tray mass, latest choice, thinking/retry status.
- Selected student: persona, food quantities, full personal event history, latest explanation, visit timings and tokens.
- Conversations: groups, current speaker, nearby invitations, live transcript and elapsed duration.
- Footer/metrics: returned waste, throughput, API latency/backlog, retries/fallbacks, token totals; optional labeled estimated cost.

Keys: arrows/select, `p` pause/resume, `+/-` speed, `i` inspection, `c` conversation view, `d` drain, `q` detach. Detaching the TUI does not stop an independently running service. A separate explicit stop command pauses/checkpoints the service. Provide accessible plain-text output when stdout is not a terminal.

Proposed commands, to be implemented:

```sh
npm --prefix sim run doctor
npm --prefix sim run probe:model
npm --prefix sim run start -- --population 1
npm --prefix sim run start -- --population 20
npm --prefix sim run start -- --headless --config config/default.json
npm --prefix sim run attach -- --run <run-id>
npm --prefix sim run control -- pause --run <run-id>
npm --prefix sim run control -- resume --run <run-id>
npm --prefix sim run control -- drain --run <run-id>
npm --prefix sim run replay -- <archive-directory>
```

CLI defaults resolve the repository root `.env` internally relative to the package location, without displaying it or depending on the caller's working directory. Existing process environment takes precedence. `.env.example` documents `OPENAI_API_KEY`, `OPENAI_MODEL`, `SPACETIMEDB_URI`, `SPACETIMEDB_DATABASE`, and runtime token/archive paths. Never put the OpenAI key in a Vite environment variable.

`start` can combine service and TUI for initial development. `--headless` runs only workers/archive/health logic. `attach` creates a separate observer/controller connection. The same controller interface later powers browser play/pause/speed controls after an authorized operator login; read-only browser viewers cannot mutate the world.

In an `attach` client, `q` disconnects only that client. In combined development mode, `q` unmounts the TUI and leaves the service running in the foreground; explain this in its footer. SIGINT/SIGTERM performs the explicit checkpoint/pause shutdown. Closing that process's terminal can stop it; unattended continuity requires the headless command under a supervisor rather than pretending that terminal detachment creates a daemon.

Provide `doctor` checks for Node/CLI versions, connection endpoint, binding/schema compatibility, identity grants, layout/menu validity, and model preflight status. Do not read or print tokens while diagnosing.

For unattended local operation, supply a foreground daemon command and example process-supervisor configuration with restart/backoff. Do not install a system service as part of the proof of concept. Local execution works only while the host and database/service are running; future production deployment needs persistent compute for the external worker, regardless of SpacetimeDB hosting.

## 18. Subscriptions and reconnect behavior

Generate TypeScript bindings from the module into `sim/src/module_bindings/` and expose public DTOs from the shared package. Build/codegen/typecheck together in CI so bindings cannot drift. [Binding generation](https://spacetimedb.com/docs/clients/codegen/).

Use three subscription classes:

1. World observer: active run/clock/config/anchors, active students/motion/trays/reservations, active groups/members, recent messages and metrics.
2. Inspector: selected student's persona/history/summary and that group's transcript. Replace/unsubscribe when selection changes.
3. Worker/admin: authorized views containing actionable jobs, attempts, grants/lease projections, and sealed archives; scoped to run/worker role.

Avoid `subscribeToAllTables()` for continuous operation and avoid broad queries whose cache grows forever. The worker loads all history for an active student's job only when needed, then releases that scoped subscription. Confirmed subscription readiness must precede context construction and scheduling.

SpacetimeDB delivers initial subscribed rows and subsequent transaction updates; clients reconstruct from a fresh snapshot on reconnect. Cache callbacks must be idempotent and initial rows must not trigger duplicate decisions/deposits. Apply observer projections after the transaction's coherent cache update rather than halfway through row callbacks. [Subscription semantics](https://spacetimedb.com/docs/clients/subscriptions/semantics/).

Keep confirmed reads enabled for durable job and accounting state. On disconnection, show frozen last-known state. Resubscribe with exponential backoff, reconcile run/clock/revisions, discard invalid interpolation buffers, and resume from committed state. Historical speech bubbles should not replay as new live speech after reconnect; distinguish initial snapshot hydration from new message arrival.

## 19. Reproducibility and replay

A seed alone does not make live LLM behavior reproducible. API output, latency, job completion ordering, and external failures change the world timeline.

Use independent PRNG streams keyed by run seed, visit sequence, and purpose (persona, arrivals, seating, social checks, speaker rotation). Avoid one global stream whose draw order changes whenever a call completes first.

Support two different guarantees:

- **Deterministic kernel tests:** seed + config + version + ordered accepted-action trace + recorded apply times/control events reproduces world transitions and accounting.
- **Recorded replay:** capture committed action/messages, phase changes, fallback reasons, clock/pause/speed changes, and periodic checkpoints; replay without OpenAI calls and without creating new live waste records.

Replay checkpoints occur at bounded intervals and include all active state, PRNG counters, jobs/activity timers needed for reconstruction, and version hashes. Archives store the original ordering/simulation times of applied decisions; re-requesting identical prompts is not replay.

Future baseline/proposed comparisons can reuse seeded personas/arrival schedules, but independent model calls are still variable. This version does not claim menu improvements or force lower waste through a proposed-menu multiplier.

## 20. Implementation order and gates

### A. Package skeleton and platform boundary

Create `sim/` and the pure shared package. Validate exact SDK/toolchain compatibility, scaffold a TypeScript SpacetimeDB module, build it, generate bindings, and connect a Node subscriber to a new isolated local database. Bootstrap operator/worker grants safely. Verify a scheduled tick publishes clock changes and a read-only identity cannot call controls.

Gate: module builds; shared imports work in its runtime; scheduled state updates are observable by two independent clients; CLI credentials are not mistaken for runtime SDK credentials; no existing database is reset or overwritten.

### B. One deterministic student through SpacetimeDB

Implement layout/navigation, trajectory, portions/tray mass, reservations, incremental eating, return accounting, continuous replacement, pause/resume, and default timing with a fake decision provider. Build the minimal TUI and headless observer.

Gate: target one repeatedly completes and replaces visits; portions change over time; one waste record per served food; pause freezes all world actions; neither observer nor TUI advances the clock.

### C. One real GPT-6 Luna student

Keep a durable `probe:model` script using the tested request pattern. Test the actual menu-generated food schema, eating schema, finish action, and explanation. Implement context/memory, claims, revisions, retry/fallback, usage accounting, and worker recovery.

Gate: at least ten consecutive real-model visits at population one complete normally or with explicit recorded fallback; no seconds, negative grams, nonexistent foods, duplicate deposits, or lost reservations; restart resumes the existing run without duplicate actions.

### D. Independent pair and group conversations

Implement opportunity sampling, stationary invitation pauses, individual acceptance, current-speaker decisions, message fan-out, membership revisions, bounded dialogue, interruption/resume, and queue conversation priority.

Gate: forced test opportunities exercise both acceptance and decline; 2–4 students converse without movement/eating; memory includes exactly what each heard; simultaneous invitations and expired responses cannot create double membership or jam a queue.

### E. Default crowd and continuous service

Enable default 20, initial ramp, transactional replacement, capacity guards, fairness/rate limiting, archive export/pruning, detailed inspection and metrics. Tune observed pacing from real-model traces; do not guess final latency/cost/throughput from the one-call preflight.

Gate: a 20-student run works headlessly with the intended concurrency, repeated visit completion, varied choices/conversations, reasonable queue lengths, and no accumulated deadlocks or memory growth after pruning. Perform a representative live soak (initially 30 minutes) plus a much longer accelerated fake-provider soak.

### F. Browser-ready contract and documentation

Finish shared snapshot/interpolation/controller types, generated binding instructions, observer example, replay and data-contract documentation. Describe mapping to `web/src/data/source.ts`, including required phase/activity/food extensions, without connecting the frontend.

Gate: independent headless subscriber can reconstruct complete visual state, selection data, speech timings and consistent waste metrics from SpacetimeDB alone; a disconnect/reconnect does not require local simulation logic or an LLM call.

## 21. Validation plan

Automated checks focus on meaningful invariants and adversarial interleavings, not assertions that mirror field assignments.

### Pure kernel/property checks

- Monotonic lifecycle; forced completion terminates model loops; initial target ramp and continuous replacement; increasing/decreasing target behavior.
- Mass conservation through partial eating/interruption/deposit; positive taken/consumed minimums; zero individual foods; duplicate/missing foods; finite integer quantities and limit enforcement.
- Seat/queue uniqueness and release after finish, interruption, stale decisions and conversation expiry.
- Reachable paths, safe queue/holding capacities, no movement during conversation, proximity/line-of-sight constraints.
- Two simultaneous invitations, invitation versus eating/finish, member departure versus pending speech, late joiner memory, current speaker revision, cooldown and group-size enforcement.
- PRNG independence and deterministic replay of recorded decisions/times.
- Pause/resume with in-flight results; token headroom, cumulative visit ceiling, retry accounting, and watchdog actions.

### Database integration checks

- Build/publish an isolated local test database; generate bindings and run two subscriber identities plus authorized worker.
- Scheduled reducer cannot be manually spoofed; unauthorized controls/action submissions are rejected; private job views filter correctly.
- Claim races/fencing; duplicated submission; lost acknowledgment; worker crash before/after response; expired claim; reconnect scanning.
- Single transaction exit/replacement and return totals; initial snapshot hydration does not reapply effects.
- Durable messages/jobs survive reconnect; ephemeral events are not relied on for essential state.
- Pause freezes movement/consumption/admission/speech; worker outage and missed ticks reanchor without mass catch-up.
- Export acknowledgment/pruning boundaries, active-memory references, archive replay integrity, and disk/full failure handling.

### API contract and live checks

- Default provider tests use fixtures and fault injection so CI does not need a key or spend money.
- Live checks opt in, load secrets without printing, and report model/status/tool result/latency/usage only.
- Validate every production tool schema once against GPT-6 Luna before crowd execution; measure malformed/refused/stale/fallback rates.
- Real 1-, 2-, 4-, and 20-student traces; inspect choice variety, trait consistency, conversations, time distribution and service bottlenecks.
- Inject API delays/failures/429s, database disconnects, and worker restarts; confirm unaffected students continue and all forced behavior is visible.

### Visual-contract validation without frontend wiring

- Sample snapshots at irregular intervals, interpolate paths and eating progress, and check continuity around pause, invitation, partial action, deposit and replacement boundaries.
- Run an independent observer that reconstructs students/trays/groups/metrics solely from subscribed tables.
- Review representative TUI traces against a visit timeline: entering, queue, selection, pickup, seating, repeated eating/talk decisions, return, exit/replacement. Tune durations after observing actual API latency.
- Record p50/p95 visit duration, time spent thinking/queueing/eating/talking, active jobs, fallback rate, database update volume, and row/disk growth. Targets become evidence-based acceptance thresholds after the first live slice.

## 22. Known risks and decisions that resolve them

- **Repeated context can be costly:** preserve complete visit history as requested, bound utterances/visit duration, and enforce cumulative token headroom; no lossy summaries by default.
- **Always-on API use incurs ongoing spend:** display usage and a labeled estimate if pricing is configured, but do not impose a dollar cap. Explicit stop/drain controls remain available.
- **Asynchronous calls can return invalid choices:** use durable jobs, intent revisions and commit-time world checks; stale choices do not mutate state.
- **Social behavior can block progress:** seeded opportunities, queue priority, per-student/pair cooldowns, group/turn/deadline bounds and a nonprogress budget.
- **Groups make resume semantics tricky:** pause and checkpoint individual timed actions, commit only actual consumed grams, and resume the prior trajectory rather than arbitrary state.
- **Database schedules can lag:** use dual clocks and capped fixed-step catch-up; measure tick energy/latency before claiming throughput.
- **24/7 history grows:** durable archive/export acknowledgment, bounded retention, rolling aggregates and a storage-health backstop.
- **Model outputs are variable:** reproducible recorded action traces, not seed-only promises.
- **The frontend already has behavior:** keep it untouched, align semantic coordinates/contracts, and later replace its local source rather than running two competing authoritative engines.

## 23. Definition of done

The implementation is complete when a documented command starts one real-model student, then the default 20-student continuous service; every visit chooses food, actually eats, can independently converse when nearby, returns exactly accounted leftovers, exits, and is replaced. The TUI can inspect behavior and control the run; headless execution works independently. SpacetimeDB alone supplies coherent live visualization state and durable recovery state. Failures degrade visibly, progress is bounded, usage is measured, and long-running storage is maintained.

Deliver the implementation, shared contracts, generated bindings, config presets, tested model probe, focused invariant/integration checks, recorded validation evidence, and operating instructions. Do not claim frontend integration or real-world predictive accuracy as part of this completion gate.
