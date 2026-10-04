# Traycer

Traycer is food-waste intelligence for food operations: cameras identify what gets wasted, a dashboard estimates cost and environmental impact, and recommendations help operators change what they buy, prepare, and serve. It applies to restaurants, hotels, catering, cafeterias, and institutional kitchens. The current demo uses a cafeteria as its first setting.

This repository has a live camera website, an agent simulation of the cafeteria demo, and two fictional characters on Relay.

## Project parts

- [Website](frontend/README.md): camera feed, tray capture and review, waste dashboard, and a simulation page. The pages are served by the vision service.
- [Agent simulation](sim/README.md): a separate 3D app that simulates the cafeteria demo. Node workers ask OpenAI to make individual student decisions; SpacetimeDB stores and advances the world. Shared rules are in `packages/sim-core/`.
- [Vision service](vision/README.md): Python camera ingest, food detection, tray tracking, and optional vision-model estimates.
- [Web simulation app](web/README.md): React and Three.js live or offline simulation dashboard. The website's simulation page can load this app in an iframe.
- Relay characters: the fictional Gordon Ramsay chef and Lebron, a food waste consultant, defined in `characters.py` and run by `agent.py` and `call.py`.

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

Put credentials in the root `.env`, based on `.env.example`. Set `OPENAI_API_KEY` for the simulation and the relevant Relay and ElevenLabs credentials for the Relay characters. Vision-specific keys can go in `vision/.env`. Keep credentials out of Git and browser environment variables.

## Run the camera website

```sh
(cd vision && uv run python -m traycer_vision.server)
```

Open http://localhost:8000. This serves the camera website and the vision API. See [website instructions](frontend/README.md) for the port 8010 proxy option.

For an Android phone connected by USB-C, enable USB debugging and run
`python3 vision/scripts/connect_usb.py` from the repository root. This opens the
phone camera over the cable so the live feed works without Wi-Fi. One-time setup
and the pre-demo check are in the [USB camera guide](vision/README.md#android-over-usb-wi-fi-fallback).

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

## Run the Relay characters

Two fictional AI characters live on Relay, each its own Relay agent and its own process. `characters.py` defines them; `agent.py <character>` runs one.

| Character | Relay | Role | Persona | Token in `.env` | Runtime |
| --- | --- | --- | --- | --- | --- |
| `gordon` | [@gordon_ramsay](https://go.relayapp.im/@gordon_ramsay) | Chef: recipes and cooking | `personas/gordon.txt` | `RELAY_AGENT_TOKEN` | `.runtime/` |
| `lebron` | [@lebron](https://go.relayapp.im/@lebron) | Food waste consultant for cafeterias | `personas/lebron.txt` | `LEBRON_RELAY_AGENT_TOKEN` | `.runtime/lebron/` |

```sh
uv run agent.py gordon
uv run agent.py lebron
```

Only one instance of a character can run at a time; the two characters run side by side. To start one in the background (Lebron shown; Gordon's runtime is `.runtime`):

```sh
mkdir -p .runtime/lebron
nohup .venv/bin/python -u agent.py lebron > .runtime/lebron/agent.log 2>&1 &
```

`agent.log` in the character's runtime shows connection and reply status, and `agent.pid` beside it holds the PID; stop that process before restarting. The owner greeting is sent once, with its delivery state in `owner.json`. Group messages require a mention or addressing the character by name. Each character is identified as fictional AI and never claims to be a real person.

Texts use `gpt-4.1-mini` by default (`OPENAI_MODEL`). Both characters take voice and video calls, which also need ElevenLabs credentials and ffmpeg: ElevenLabs Scribe hears the caller, OpenAI answers (`OPENAI_CALL_MODEL`, default `OPENAI_MODEL`), ElevenLabs `eleven_v4_turbo` speaks, and the camera shows the character's talking loop while it speaks and its listening loop otherwise.

| Character | Voice | Voice override in `.env` | Camera loops |
| --- | --- | --- | --- |
| `gordon` | "George": expressive (stability 0.3) | `ELEVENLABS_VOICE_ID` | `output/video/` |
| `lebron` | "Eric": steady and calm (stability 0.6) | `LEBRON_ELEVENLABS_VOICE_ID` | `output/lebron/video/` |

- `eleven_v4_turbo` is refused by ElevenLabs' text-to-speech WebSocket endpoint, so the HTTP streaming service carries it. It also ignored the `speed` voice setting when tested, so a character's pace comes from its voice and its persona's phrasing.
- Turn-taking: the caller is muted until the greeting has been heard in full, interrupting takes two transcribed words, and a pause closes the caller's turn after at most 2 seconds of silence (`TURN_SILENCE_SECS` in `call.py`).
- Every call writes `Call <id> ...` lines to `agent.log`: who is speaking, the Relay SDK's media summary every five seconds, and which network path carried the call. Read them when a call is silent or black.
- To ring the owner once: `.venv/bin/python call_owner.py <character>`. Only run it when the owner asked to be called.

Traycer camera data, dashboard tools, simulation, and research are not connected to either character yet, and neither reads the caller's camera. The simulation commands above explicitly set `gpt-6-luna`.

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
