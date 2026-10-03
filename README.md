# Traycer

Traycer is a food waste project with a live camera website, a cafeteria agent simulation, and a fictional chef on Relay.

## Project parts

- [Website](frontend/README.md): camera feed, tray capture and review, waste dashboard, and a simulation page. The pages are served by the vision service.
- [Agent simulation](sim/README.md): a separate 3D cafeteria app. Node workers ask OpenAI to make individual student decisions; SpacetimeDB stores and advances the world. Shared rules are in `packages/sim-core/`.
- [Vision service](vision/README.md): Python camera ingest, food detection, tray tracking, and optional vision-model estimates.
- [Web simulation app](web/README.md): React and Three.js live or offline simulation dashboard. The website's simulation page can load this app in an iframe.
- Relay chef: the fictional Gordon Ramsay character implemented in `agent.py` and `call.py`.

These services run separately. Camera observations and Relay tools are not connected to the simulation. Simulated behavior and estimated food mass do not measure real diners or waste.

## Setup

Use Node.js 24, SpacetimeDB CLI 2.10.2, pnpm, uv, and Python 3.13. Relay video calls also need ffmpeg.

```sh
npm ci
pnpm --dir web install --frozen-lockfile
uv sync
(cd vision && uv sync)
```

Build the camera website:

```sh
python3 frontend/scripts/build.py
```

Put credentials in the root `.env`, based on `.env.example`. Set `OPENAI_API_KEY` for the simulation and the relevant Relay and ElevenLabs credentials for the chef. Vision-specific keys can go in `vision/.env`. Keep credentials out of Git and browser environment variables.

## Run the camera website

```sh
(cd vision && uv run python -m traycer_vision.server)
```

Open http://localhost:8000. This serves the camera website and the vision API. See [website instructions](frontend/README.md) for the port 8010 proxy option.

## Run the simulation

Start local SpacetimeDB in one terminal:

```sh
npm run db:start --workspace @traycer/sim
```

Publish the module and start the worker in another terminal:

```sh
SPACETIMEDB_URI=ws://127.0.0.1:3100 npm run db:publish --workspace @traycer/sim
SPACETIMEDB_URI=ws://127.0.0.1:3100 OPENAI_MODEL=gpt-6-luna npm run start --workspace @traycer/sim -- --run cafeteria --population 20
```

Start the simulation dashboard in a third terminal:

```sh
VITE_SPACETIMEDB_URI=ws://127.0.0.1:3100 pnpm --dir web dev
```

For Maincloud, skip the local database and use `wss://maincloud.spacetimedb.com` for `SPACETIMEDB_URI` and `VITE_SPACETIMEDB_URI`. The Maincloud module is already published. Keep the Node worker running on your computer. Open http://localhost:5183/?run=cafeteria. The local website dev server grants browser access automatically through the logged-in SpacetimeDB CLI identity.

See [simulation instructions](sim/README.md) for database publishing, access, controls, and verification.

## Run the Relay chef

```sh
uv run agent.py
```

Only one instance can run at a time. The chef uses `gpt-4.1-mini` by default; calls also need ElevenLabs credentials and ffmpeg. The simulation commands above explicitly set `gpt-6-luna`.

## Checks

```sh
node frontend/tests/live-camera.cjs
node frontend/tests/dashboard.cjs
npm run test:sim
npm run typecheck:sim
pnpm --dir web test
pnpm --dir web build
uv run python -m unittest discover -v
```
