# Traycer

Traycer explores food waste in a cafeteria: detect leftovers on trays, inspect waste, and watch simulated students choose food, eat, talk, and return their trays.

## Components

- [Web dashboard](web/README.md): React and Three.js cafeteria, student inspection, conversations, and waste totals. Reads live SpacetimeDB state by default; includes an offline demo.
- [Agent simulation](sim/README.md): Node workers call OpenAI for individual student decisions. SpacetimeDB owns the world and advances it on scheduled ticks. Shared rules live in `packages/sim-core/`.
- [Vision service](vision/README.md): Python camera ingestion, food detection, tray tracking, and optional vision-model estimates. Includes a viewer and observation review API.
- Relay chef: fictional Gordon Ramsay character for text, voice, and video calls, implemented in `agent.py` and `call.py`.

The simulation, vision service, and Relay chef run separately. Camera observations and chef tools are not connected to the simulation. Simulated behavior and estimated food mass are not measurements of real diners.

## Setup

Use Node.js 24, SpacetimeDB CLI 2.10.2, pnpm, uv, and Python 3.13. Relay video calls also need ffmpeg.

```sh
npm ci
pnpm --dir web install --frozen-lockfile
uv sync
(cd vision && uv sync)
```

Create a root `.env` using `.env.example` as a reference. Set `OPENAI_API_KEY` for the simulation, plus Relay and ElevenLabs credentials if using the chef. Keep credentials out of Git and browser environment variables. Simulation commands load the root `.env`; vision uses `vision/.env`.

## Run the simulation and dashboard

Local database, in separate terminals from the repository root:

```sh
npm run db:start --workspace @traycer/sim
```

```sh
SPACETIMEDB_URI=ws://127.0.0.1:3100 npm run db:publish --workspace @traycer/sim
SPACETIMEDB_URI=ws://127.0.0.1:3100 OPENAI_MODEL=gpt-6-luna npm run start --workspace @traycer/sim -- --run cafeteria --population 20
```

```sh
VITE_SPACETIMEDB_URI=ws://127.0.0.1:3100 pnpm --dir web dev
```

For Maincloud, skip the local server and use:

```sh
SPACETIMEDB_URI=wss://maincloud.spacetimedb.com npm run db:publish --workspace @traycer/sim
SPACETIMEDB_URI=wss://maincloud.spacetimedb.com OPENAI_MODEL=gpt-6-luna npm run start --workspace @traycer/sim -- --run cafeteria --population 20
```

```sh
VITE_SPACETIMEDB_URI=wss://maincloud.spacetimedb.com pnpm --dir web dev
```

Open http://localhost:5183. The database name defaults to `traycer-agent-sim`. Publishing requires `spacetime login` with an authorized identity. Maincloud hosts the database; the Node worker still runs on your machine. See [simulation instructions](sim/README.md) for controls and browser permissions.

## Run vision and Relay

Vision viewer on http://localhost:8000:

```sh
(cd vision && uv run python -m traycer_vision.server)
```

Relay chef:

```sh
uv run agent.py
```

Only one chef process can run at a time. It saves chat history and delivery state under `.runtime/`. Calls use ElevenLabs transcription and speech, OpenAI responses, and listening/talking video loops in `output/video/`. `OPENAI_MODEL` defaults to `gpt-4.1-mini` for the chef; `OPENAI_CALL_MODEL` and `ELEVENLABS_VOICE_ID` override call settings. The simulation commands above explicitly select `gpt-6-luna`.

## Checks

```sh
npm run test:sim
npm run typecheck:sim
pnpm --dir web test
pnpm --dir web build
uv run python -m unittest discover -v
```
