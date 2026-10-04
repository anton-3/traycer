# Traycer web

React and Three.js dashboard for the cafeteria demo simulation. It shows students moving, collecting food, eating, talking, and returning trays, with live waste totals and student inspection.

Live mode reads SpacetimeDB state by default. The browser interpolates movement for rendering; the database and Node worker control behavior. The offline demo runs the same shared rules with deterministic scripted decisions and dialogue, without network calls.

## Setup

From the repository root:

```sh
npm ci
pnpm --dir web install --frozen-lockfile
```

The frontend imports generated bindings from `sim/src/module_bindings/` and shared code from `packages/sim-core/`. See [simulation setup](../sim/README.md) to publish the database and start a worker.

## Local SpacetimeDB

```sh
VITE_SPACETIMEDB_URI=ws://127.0.0.1:3100 pnpm --dir web dev
```

## Maincloud SpacetimeDB

```sh
VITE_SPACETIMEDB_URI=wss://maincloud.spacetimedb.com pnpm --dir web dev
```

Open http://localhost:5183. Use `?run=cafeteria` to select a specific run, or select one in the Live panel. Both modes use `traycer-agent-sim` unless `VITE_SPACETIMEDB_DATABASE` is set. `VITE_SIM_RUN` also selects a run. Restart Vite after changing environment settings.

When opened on localhost, the dev server automatically grants the browser through your logged-in SpacetimeDB CLI identity. It uses the same `VITE_SPACETIMEDB_URI` and database as the browser. Set `VITE_AUTO_GRANT=false` to disable this. Hosted builds remain read-only until granted permission; the Live panel shows a manual command with the correct endpoint. Tokens are stored in browser local storage. Never put OpenAI or other service keys in `VITE_*` variables.

## Offline demo

```sh
VITE_SIM_MODE=local pnpm --dir web dev
```

This needs neither SpacetimeDB nor OpenAI. Its menu comparison and emissions factors are illustrative. Live mode does not estimate emissions from the simulation.

## Code

- `src/data/remote.ts`: database subscriptions, reconnection, state projection, and interpolation.
- `src/data/source.ts`: source interface and offline engine adapter.
- `src/store.ts`: mode, run selection, controls, and dashboard state.
- `src/scene/`: 3D cafeteria and students.
- `src/hud/`: metrics, conversations, student details, and controls.
- `src/config/` and `src/sim/`: offline demo configuration and rules.

Camera observations, recipes, supplier search, Relay calls, and conversation audio are not connected to this dashboard.

## Characters and clothing

The default 20-person cast contains thirteen unique specials and seven random students.
`packages/sim-core/src/characters.ts` defines the exact names, complete fixed trait
profiles, appearance IDs, speech rules, scripted lines, and documentation-backed fan
facts. Other students have seeded random traits and wear no shirts or hats. The
MHacks Competitor wears the Michigan shirt and snapback. Every student's body color is seeded independently.

Small populations reserve one random student and rotate the other places through
specials. A one-person run alternates random and special visits. The rotation cursor
and resolved outfits are persisted with the simulation. Old students keep their
existing identities, traits, trays and memories; new admissions gradually fill the
special roster. Named characters start fresh memories on each replacement visit.

`src/config/wardrobe.ts` contains named shirt and hat assets. Add a character by
adding a shared catalog entry referencing existing wardrobe IDs. Add clothing by
registering a shirt/hat definition. Shirts support solid colors, fabric patterns,
polygon or image chest graphics, print placement, and hem height. Snapbacks support
surface-printed graphics; new hat silhouettes need a geometry factory in
`src/scene/clothing.ts` and a `HatDefinition` shape entry. All prints are part of the
curved material, and body color remains below the hem. Supplied fan logos live in
`public/wardrobe/`. Clothing is batched by style, not rendered individually per student.

An agent's saved `appearance` selects catalog IDs, for example
`{ shirt: 'mhacks', hat: 'michigan-snapback' }`; `hat: null` removes the hat.
Unknown appearance IDs fall back to the bare body. Random students are always
bare, including old saved random visits that previously had Michigan outfits. There is no wardrobe editor.

Offline mode uses the same queues, movement, invitations, conversations, eating,
and waste accounting as live mode. Scripted choices use each persona and personally
heard food opinions. Menu portion values are ceilings; old take-rate/mean-consumption
fields do not drive the new engine. Menu comparisons run the shared engine in a
worker to keep the UI responsive. Totals are illustrative and no longer match the
previous browser engine. The offline service drains after 600 simulation seconds.

## Checks

```sh
pnpm --dir web test
pnpm --dir web build
```

The dev server uses port 5183 and fails if it is occupied. Local SpacetimeDB uses port 3100. The separate vision viewer uses port 8000.
