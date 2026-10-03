# Traycer web

React and Three.js dashboard for the cafeteria simulation. It shows students moving, collecting food, eating, talking, and returning trays, with live waste totals and student inspection.

Live mode reads SpacetimeDB state by default. The browser interpolates movement for rendering; the database and Node worker control behavior. An offline demo uses a separate deterministic browser engine with fixed dialogue and assumed consumption.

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

Camera observations, recipes, supplier search, and Relay calls are not connected to this dashboard. Conversation audio remains a placeholder.

## Checks

```sh
pnpm --dir web test
pnpm --dir web build
```

The dev server uses port 5183 and fails if it is occupied. Local SpacetimeDB uses port 3100. The separate vision viewer uses port 8000.
