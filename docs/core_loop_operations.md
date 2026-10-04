# Saved core-loop operations

The operator laptop uses Maincloud camera database `traycer-camera` and simulation database `traycer-agent-sim`. Local camera database `traycer` and existing run `cafeteria` stay intact. Preparation and presentation have separate lifecycles. Starting services never imports observations, generates a recipe, or launches a measured test.

## Setup and explicit commands

From the repository root, install the locked dependencies with `uv sync --locked` and `npm ci`. The camera environment is separate (`cd vision && uv sync --locked`). Build the existing pages with `python frontend/scripts/build.py`; build/check the simulator with `npm --prefix web run build`. Keep the existing project `.env` credentials and logged-in `spacetime` CLI identity. No internal token belongs in a browser. The shared API binds only `127.0.0.1:8787` and generates `.runtime/core-loop/internal-token` with mode 0600.

```sh
# Explicit generation/import; these never run during startup.
cd vision
uv run python scripts/seed_demo_observations.py --dry-run
uv run python scripts/seed_demo_observations.py --import
cd ..

# Cold start: camera serves the existing website at :8000; 3D app at :5183.
.venv/bin/python -m core_loop.cli start
# Add --agents only when Relay texts/calls are wanted and credentials/clips exist.

# Explicit preparation. Repeating this key resumes the same saved work.
.venv/bin/python -m core_loop.cli prepare --key demo-42 --run-minutes 15 --preparation-minutes 60
.venv/bin/python -m core_loop.cli job JOB_ID

# Warm candidate preview to >=8 returns and pause it, keeping its worker attached.
.venv/bin/python -m core_loop.cli preview
.venv/bin/python -m core_loop.cli ready
# Resume immediately before presenting. A preview left running pauses itself after five minutes
# without a break (PREVIEW_PAUSE_AFTER_MS); it is never stopped automatically and can be resumed again.
.venv/bin/python -m core_loop.cli resume
.venv/bin/python -m core_loop.cli stop-preview
.venv/bin/python -m core_loop.cli stop
```

A standalone shared service can be run with `.venv/bin/python -m core_loop.service`. Logs and selected bundle live in `.runtime/core-loop/`. The supervisor reuses healthy services and shuts down only processes it owns. If a reused shared service owns the preview, explicitly stop the preview before stopping that shared service. On restart, the supervisor attaches the selected preview without automatically starting a paid test.

`ready` prints selected finding/recommendation/test/run IDs, saved verdict, shared health, camera health, credential presence (never values), and preview status/counts. `demoReady` requires a selected test, healthy screens, and an active, paused preview with at least eight returned trays. Phone-camera connection and actual inference latency need separate rehearsal.

The 200 observations imported on 2026-10-04 are deterministic batch `demo-42`; manifest, source payloads and frozen generator reference are retained in `.runtime/core-loop/camera-seed/`. Re-import checks collisions and skips matching IDs. It preserves originals, food-row reducers and accepted-plus-pending dashboard counting. It records system-reviewed synthetic source metadata and leaves VLM inference null.

## Preparation and persistence

SQLite stores immutable evidence, findings, recommendation versions, completed comparisons, jobs and demo selection, with transactions and foreign keys. Mutations require the runtime internal token; vision exposes only read proxies. Separate character conversation databases remain unchanged. Gordon preparation uses the configured OpenRouter model when its credential is present, otherwise OpenAI. The operator approved sending saved camera context and quotes to OpenRouter after automatic review rejection. The first request and its single formatting repair returned no usable JSON; the operator approved a fresh attempt through the corrected structured-function adapter, which validated on its first request. Failed-attempt usage from the original adapter was unavailable and is recorded as unknown; the corrected response and usage are retained. Baseline results are persisted and need no rerun. New recommendations do not inherit an older test. Text and video calls advertise the same role-specific dispatcher and retrieve the selected test through its exact recommendation link; incidental conversations cannot start preparation. Agent handoffs contain linked records, metrics, retained quotes and observation references; full visit histories and payloads stay in SQLite. Observation lookup accepts an evidence ID to retrieve the exact frozen revision.

Accepted evidence includes eligible mixed trays and empty trays. Unsupported-only trays and unsupported grams are excluded. Aliases `hot dog`, `hotdog` and `hot_dog` map to `hot_dog`. Findings freeze payloads/revisions, denominators, portion weights and timestamps. Dashboard totals retain accepted-plus-pending behavior.

Scripted calibration fits baseline preference shifts between -0.75 and 0.75 with one coarse coordinate pass and two refinements. It records achieved metrics, normalized loss and residuals. It does not force agreement with the camera: save both scripted residuals and actual model-run residuals. Half-or-more-left shares use reference weights as a diagnostic; original servings are unknown to the camera.

Three measured runs use 20 concurrent students, exactly 40 admissions/completions, seed 42, normal clock speed and full conversations. The same named/random cohort is assigned by visit ordinal; replacement dishes inherit an original food's preference and calibration shift. Gordon sees the first baseline's actual quotes and produces one validated ingredient-based complete menu. Only one formatting repair is permitted. Replacement ingredients are planning assumptions and apply to unserved kitchen stock; additions must be explicit. Quantities, serving counts, labels, portions and menu mappings are validated.

Jobs checkpoint each stage and stable run IDs. Timeout pauses a run and leaves the job resumable; incomplete runs have no successful verdict. The CLI defaults to 15 minutes per measured run and 60 minutes preparation. Worker attachment first reads its existing `my_access` grant; it only invokes the logged-in CLI when a grant is missing. Failed setup disconnects the coordinator so the job can resume. Resume uses the original job options; use a new key for a distinct preparation. No additional paid calibration or candidate search runs automatically. Recommendation request starts and responses are logged before network calls; a restart recovers a valid saved response without a model call and cannot silently repeat a failed paid recipe request. If formatting is exhausted, explicitly approve a new attempt before archiving the old request log and resuming; preserve that log with the job. Selected results retain metrics, usage, forced exits, fallbacks and quotes indefinitely, independently of simulation archive retention.

Primary metric is completed-return leftover grams / completed-return trays. The baseline-repeat absolute mean difference is the noise gap. Positive reduction above that gap is `reduction observed`; a smaller positive reduction is `inconclusive`; negative reduction is `increased waste`. Zero baseline has no percentage comparison. Whole-menu waste is compared across replacements, not unpaired per-dish waste.

## Presentation and fallback

The existing simulation page loads saved comparison/input/recipe values. Its recipe button reloads the saved recommendation and never generates a new untested menu. Unsupported environmental calculations show `—`. The embedded 3D view uses real configured dish IDs, short names, inherited colors and generic station geometry.

The completed result appears immediately and remains frozen. A separate running estimate compares candidate preview completed-return grams per tray with the frozen camera reference, including the returned-tray count. Before any returns it is `—`. Negative savings are displayed as an increase. Camera grams/tray are never compared with simulation waste-as-share-of-served percentages.

Local cache holds the camera service snapshot and selected bundle. Camera failures use that snapshot and merge locally captured revisions by ID. Simulation connection failure uses the shared scripted engine with the exact cached candidate configuration; fallback metrics never overwrite the completed test. Failed recipe/result reads retain loaded values. Technical errors go to the console. Relay failures mean calls can be omitted.

## Validation and rehearsal

```sh
npm run test:sim
npm run typecheck:sim
node --import tsx sim/scripts/verify-core-loop.ts
.venv/bin/python -m pytest test_core_loop.py test_agent.py test_call.py -q
(cd vision && uv run python scripts/test_demo_seed.py && uv run python scripts/test_spacetime.py)
node frontend/tests/simulation.cjs
node frontend/tests/dashboard.cjs
npm --prefix web run test
npm --prefix web run build
npm run db:build --workspace @traycer/sim
```

The isolated fake-provider check does not call models, write cloud runs, or select its fixture as a demo. Publish additive simulation changes via the existing workflow:

```sh
SPACETIMEDB_URI=wss://maincloud.spacetimedb.com SPACETIMEDB_DATABASE=traycer-agent-sim npm run db:publish --workspace @traycer/sim
```

Camera synthetic extracted-method support needs a database owner/collaborator to publish `vision/spacetimedb` without deleting data, then call `refresh_synthetic_metadata`. Payload source/provenance already survive import; the older published camera module otherwise labels its extracted method as box-area. The current CLI identity received a Maincloud collaborator 403 for that module update.

Rehearse from cold start with existing `/live`, `/dashboard`, `/simulation` tabs. Target 0–20 seconds introduction, 20–50 scan, 50–80 dashboard, 80–125 optional calls, 125–165 saved recipes/candidate and both captions, 165–180 close. Measure phone camera-to-dashboard latency and actual call setup/reply durations. Use the no-Relay version if combined calls exceed 45 seconds; spend that interval explaining the saved ingredient change. Acceptance requires under 180 seconds and no waiting for preview completion. Physical camera capture and Relay call timing require the operator's camera/phone and cannot be inferred from software tests. Visual verification is unavailable for this implementation; API contracts and automated frontend checks are used instead.

## Current rehearsal state

The cloud import and a 40-visit measured baseline are complete. Gordon context transfer and a corrected fresh attempt were approved. The saved recommendation changes rice to a 150 g herb pilaf and retains the other baseline dishes. All three measured runs completed 40 visits with zero forced exits. Baseline means were 13.35 and 33.175 g/tray (noise gap 19.825 g/tray); candidate waste was 30.825 g/tray, or 130.9% more than the first baseline. The saved verdict is `increased waste`. The separate preview is warm and paused at eight completed returns with 20 active students. Cold restart, worker reattachment, brief resume and pause, saved-result lookup, and existing-page HTTP reads passed. The scripted fit did not reproduce camera rice waste well; stored calibration and model residuals retain that limitation. Software screen reads have been rehearsed, but physical camera latency and Relay timings are unmeasured. `.runtime/core-loop/rehearsal.json` records those as null and `underThreeMinutesVerified` as false. The completed comparison is saved and displayed immediately; an under-three-minute physical presentation has not been verified.
