# Agent simulation

A continuous simulation of the cafeteria demo with independent fictional students. OpenAI chooses food quantities, eating batches, invitations, dialogue, and when to finish. Deterministic rules handle movement, queues, seats, proximity, timing, and waste accounting.

## How it runs

- `packages/sim-core/` contains shared types, configuration, navigation, and rules.
- `spacetimedb/src/index.ts` stores checkpoints and public state, validates decisions, and advances the world every 200 ms by default.
- `src/service.ts` claims durable decision jobs, calls OpenAI concurrently, records usage, and submits actions. Transient failures retry; invalid or failed decisions fall back to deterministic actions.
- The TUI and browser subscribe to the same database. Closing the browser does not stop the simulation.

Defaults: 20 active students, rice/pizza/bagels, eight concurrent requests, and a 256,000-token limit per student visit. Departing students are replaced. Each student keeps their full personal visit history. Configurations live in `config/`; defaults are defined in `packages/sim-core/src/config.ts`.

The worker renews a 15-second lease. If it disappears, the database changes the run to `awaiting_worker`. Ctrl-C checkpoints and pauses the run. Completed visits are exported to `sim/archives/<run>/` before database retention removes old records.

## Character cast

New runs use thirteen specials (Spacetime Fan, MHacks Organizer, Clyde, Relay Fan,
Sustainability Sally, Hungry Hal, Social Sam, Picky Pam, Persuadable Penny,
Hasty Hannah, Bottomless Ben, Fast Finn, and MHacks Competitor) and random students for remaining
places. The default population gives one of each special and seven random students.
Special names are exact; visit IDs stay unique. Every special has a complete fixed
persona and outfit, while all body colors remain independently seeded.

Runs below fourteen places rotate specials without concurrent duplicates and reserve
one random place. A single-place run alternates a random visit and a rotating special.
The cursor, character IDs, outfits, and personas survive checkpoints and archives.
Old checkpoints are normalized additively without resetting active visits.

The shared catalog is `packages/sim-core/src/characters.ts`. Fan talking points are
curated from official SpacetimeDB and Relay docs, with URLs and a review date; no
runtime browsing occurs. Model prompts include only the selected character's facts.
Speech rules are validated by the worker and authoritative engine: Clyde begins each
spoken sentence with "Back in 'nam", and fans mention their product every response.
Invalid responses get the existing repair attempt and then a compliant scripted
fallback. Failure fallbacks do not initiate new invitations from potentially stale
peer context. Offline mode shares the rules with a richer scripted decision policy.

## Setup

From the repository root:

```sh
npm ci
spacetime login
```

Use Node.js 24 and SpacetimeDB CLI 2.10.2. Set `OPENAI_API_KEY` in the root `.env`. If it is unset, the simulation falls back to OpenRouter using `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`; `start` fails immediately if that model is unset or not in OpenRouter's model list. `sim/.env.example` lists simulation settings, but the loader reads the root `.env`, not `sim/.env`.

Export settings in each terminal that runs simulation commands:

```sh
export SPACETIMEDB_URI=ws://127.0.0.1:3100
export SPACETIMEDB_DATABASE=traycer-agent-sim
export OPENAI_MODEL=gpt-6-luna
```

For Maincloud, replace the URI with `wss://maincloud.spacetimedb.com`. Shell settings take precedence over the root `.env`.

## Local database

In a dedicated terminal:

```sh
npm run db:start --workspace @traycer/sim
```

This binds `127.0.0.1:3100` and keeps data in `sim/.runtime/database`. Project commands use an explicit server URL. To align your personal CLI alias too:

```sh
spacetime server edit local --url http://127.0.0.1:3100 --no-fingerprint --yes
```

In another terminal, with the settings above:

```sh
npm run db:publish --workspace @traycer/sim
npm run start --workspace @traycer/sim -- --run cafeteria --population 20
```

Publishing typechecks and builds the module, then regenerates client bindings. Start grants the SDK identity through the logged-in CLI identity, creates the run if needed, and attaches the worker. An existing run retains its stored configuration.

## Maincloud

No local SpacetimeDB process is needed:

```sh
export SPACETIMEDB_URI=wss://maincloud.spacetimedb.com
export SPACETIMEDB_DATABASE=traycer-agent-sim
export OPENAI_MODEL=gpt-6-luna
npm run db:publish --workspace @traycer/sim
npm run start --workspace @traycer/sim -- --run cafeteria --population 20
```

The Node worker must stay running even when the database is hosted on Maincloud. The CLI identity must already have permission to grant operators on this database.

## Dashboard and controls

Start the browser with the same endpoint:

```sh
VITE_SPACETIMEDB_URI=ws://127.0.0.1:3100 pnpm --dir web dev
# Maincloud:
VITE_SPACETIMEDB_URI=wss://maincloud.spacetimedb.com pnpm --dir web dev
```

Open http://localhost:5183/?run=cafeteria. The localhost dev server automatically grants its browser using the logged-in CLI identity and the browser database endpoint. Hosted builds require a manual grant. The Live panel includes the endpoint in its command; for Maincloud:

```sh
npm run grant --workspace @traycer/sim -- --uri wss://maincloud.spacetimedb.com --database traycer-agent-sim --identity YOUR_BROWSER_IDENTITY
```

Other commands:

```sh
npm run doctor --workspace @traycer/sim
npm run attach --workspace @traycer/sim -- --run cafeteria --observer
npm run control --workspace @traycer/sim -- pause --run cafeteria
npm run control --workspace @traycer/sim -- resume --run cafeteria
npm run control --workspace @traycer/sim -- drain --run cafeteria
npm run control --workspace @traycer/sim -- delete --run cafeteria
npm run report --workspace @traycer/sim -- cafeteria
```

Resume requires an active worker. After stopping the worker, rerun `start` with the same run ID. `drain` stops admissions and lets current students exit. Use `--headless` on `start` to omit the TUI, `--fake` to run without OpenAI, or `--population 1` for a small new run.

`delete` permanently removes the run, checkpoint, students, decisions, messages, visit records, and scheduled ticks from the database. It preserves operator grants. Local exports in `sim/archives/<run>/` must be removed separately.

## Verification

```sh
npm run test:sim
npm run typecheck:sim
npm run db:build --workspace @traycer/sim
npm run test:integration --workspace @traycer/sim
```

Integration tests require a published database and create a test run. They use a fake provider and exercise authorization, claims, retries, pause/resume, reconnection, and student replacement.
