# Traycer website

The public landing page and product workspace share one pastel-green, navy-ink,
warm-paper visual system with small leaf marks wherever the sustainability thread surfaces:

1. `/` Landing: the Traycer story, interactive 3D food-service scene, and entry to the workspace.
2. `/live` Live camera: the feed, what the detector sees now, tray captures with accept and reject.
3. `/dashboard` Dashboard: totals for the service, food left per five minutes, waste by food,
   tray returns, latest trays, environmental impact, next-service recipes. Capture metrics are computed
   in the browser from capture records queried directly over HTTPS from SpacetimeDB Cloud
   (`traycer-camera` on Maincloud). Reads refresh every three seconds and when the tab becomes
   visible. Cloud errors retain the last successful snapshot with a connection warning;
   sample data is used only for an explicit `file:` preview.
4. `/simulation` Simulation: the cafeteria demo simulation (its own app, loaded on request), the
   baseline-versus-proposed scenario, and recipes for the next service.

Camera ingest, detection, and the vision API live separately in `../vision/`.

## Public website

The landing page is hosted on Vercel's Hobby plan in Alan Tai's account as
`trayitforward`, with `trayitforward.tech` and `www.trayitforward.tech` attached.
It needs no running laptop or vision service. The public export preserves the
landing's assets and interactions; app links open a short live-demo notice.

To rebuild and publish changes from the repository root:

```sh
python3 frontend/scripts/build_public.py
cd frontend/public-dist
npx vercel deploy --prod --scope alan-tais-projects-7881093d
```

The generated `public-dist/` is ignored by Git. Its `.vercel/` project link is
preserved across rebuilds. On a fresh checkout, sign in with `npx vercel login`
and run `npx vercel link --project trayitforward --scope alan-tais-projects-7881093d`
in that directory before deploying. Deployments are manual; the private team
repository is not connected for automatic deployments.

Only the landing page, its static assets, and the demo notice are exported.
Camera endpoints, capture records, the live dashboard, and environment files
are not included.

## Develop

From the repository root:

```sh
python3 frontend/scripts/build.py
cd vision
uv sync
uv run python -m traycer_vision.server
```

Open http://localhost:8000 for the landing page, or http://localhost:8000/live for the
camera workspace. Edit the files in `frontend/src/`, rebuild, and refresh.
The build uses Python's standard library; no frontend package installation is
required. An already-running vision service does not need to restart for template edits.
This route migration adds `/live` and `/assets`: older processes need a restart
to serve these routes, or use the separate proxy below to keep camera ingest running.

### View shared cloud captures on another machine

Pull `main`, rebuild the ignored output, and serve it over HTTP:

```sh
git pull origin main
python3 frontend/scripts/build.py
python3 -m http.server 8014 --directory frontend/dist
```

Open http://localhost:8014/dashboard.html. Every machine reads the same
`traycer-camera` cloud database; no local camera process, API key, or SpacetimeDB
login is needed for capture records, totals, and charts. Do not open the HTML as
a `file:` URL, which intentionally shows sample data.

Photo files and Gemini generation still require the camera service. Use the
shared running website for those features, or run the website proxy with that
service as its `--upstream` rather than the plain static server.

If the vision service is already running an older version without the website
routes, run a website proxy from the repository root. Port 8014 is useful for a
separate review session without stopping an existing server:

```sh
vision/.venv/bin/python frontend/scripts/serve.py --port 8014
```

Open http://localhost:8014. This server serves the current website and forwards
HTTP APIs, camera video, and WebSockets to the vision service on port 8000, keeping
the connected camera and captures available. A plain static file server cannot
provide the camera endpoints. Use `--upstream http://HOST:PORT` to select another
vision service, or `--port` to change the website port (default: 8010).

To run the separate interactive cafeteria, first run `npm ci` from the repository
root (the live-agent bindings use the shared `spacetimedb` dependency), then run
`pnpm install --frozen-lockfile` and `pnpm dev --host 127.0.0.1` in `web/`. It runs at
http://localhost:5183. The simulation workspace loads it on request; a
`?sim=http://HOST:PORT` query parameter selects another simulator. If the agent
service is unavailable, use the simulator's **Offline demo** control for its
browser-based scenario. The default live-agent configuration remains unchanged.

## Files

- `src/landing.html` + `src/landing.css` + `src/landing.js`: public landing page
- `src/index.html` + `src/app.js`: live camera source, built to `dist/live.html`
- `src/dashboard.html` + `src/dashboard.js`: dashboard page (aggregation, charts, timeline)
- `src/cloud-observations.js`: reusable Maincloud SQL reads, anonymous browser identity, capture polling and cleanup
- `src/simulation-menu.js`: direct simulation menus and persisted run selection
- `src/simulation.html` + `src/simulation.js`: simulation and recipes page
- `src/styles.css`: shared visual styles, layout, and animations for all pages
- `src/navigation.js` and `src/appearance.js`: workspace navigation, resource cleanup, and subtle card motion
- `assets/fonts/`: self-hosted Manrope; older Aspekta and Roboto Mono files remain as unused assets
- `assets/`: generated mascot art, the procedural 3D scene, and self-hosted dependencies
- `scripts/build.py`: bundles each page with CSS and fonts into `dist/`, copies `assets/`
- `tests/live-camera.cjs`, `tests/dashboard.cjs`: UI state, capture and aggregation contract checks
- `tests/cafeteria-routes.mjs`: diner paths, furniture clearance, tray lifecycle and sustained traffic checks
- `dist/`: generated output, ignored by Git; rebuild after a fresh clone

The service serves all website pages and `/assets/`, so camera HTTP and
WebSocket requests use the same origin. Dashboard capture queries go directly to
`https://maincloud.spacetimedb.com/v1/database/traycer-camera/sql`, using a browser-created
anonymous token cached separately from server credentials. Snapshot images still come
from the camera service. `/camera` remains the vision service's
phone capture utility. `vision/static/index.html` is a compatibility symlink to
the build output for existing server processes; it contains no website source.

USB setup stays in the documentation so it does not clutter the live page.
For the demo's Wi-Fi fallback, connect a USB data
cable, enable USB debugging on the phone, and run
`python3 vision/scripts/connect_usb.py` from the repository root. The helper opens
the camera page in the phone's Chrome browser through USB. Keep the desktop viewer
on `http://localhost:8000/live`. See the [USB setup and rehearsal instructions](../vision/README.md#android-over-usb-wi-fi-fallback).
Camera video and local detection can work offline; Gemini and cloud dashboard
reads still need Internet.

Navigation between the three product pages replaces only the main content. The
header remains mounted, and browser history, fragments,
page titles, active navigation, and keyboard focus follow the destination. Normal
links still work without JavaScript; modified clicks, external links, and the
camera connection page keep their browser behavior. Each build embeds the three
trusted page templates and controller functions, so navigation never evaluates
scripts from fetched HTML. Leaving a page stops its timers, requests, sockets,
resize observers, streaming image, and any loaded simulation frame.

Dashboard updates ease numbers and chart values over 600 ms. New tray rows fade
in while existing rows move into place without reloading their snapshots. Rapid
updates continue from the values currently on screen. Reduced motion applies
updates immediately, including when the preference changes during an animation;
hidden tabs and page navigation stop pending dashboard motion.

The compact Gemini insights card summarizes the actual captures counted by the
dashboard (pending included, rejected excluded). Its "At a glance" figures come
directly from those totals. Sample data never goes to Gemini. Set `GEMINI_API_KEY`
in `vision/.env` and restart the vision service to enable `/insights`; the dashboard
POSTs its cloud capture snapshot to this endpoint for validation and server-side
summarization, keeping the API key on the server. Unchanged
totals reuse the summary. Changes are batched for 800 ms with a 15-second
cooldown between generations. Further arrivals do not postpone a scheduled batch;
data arriving during generation gets one follow-up using the latest totals.
The last summary stays visible between generations, with shimmer bars while a
request is running. The shimmer respects reduced motion.
The dashboard remains usable when Gemini is unavailable.

The **Next service** card reads `sim_run.config_json.menu` directly from Maincloud
`traycer-agent-sim`, using the browser's anonymous read identity. It shows the
selected run's dish names, descriptions, and serving ceilings, refreshing every
five seconds and when the tab becomes visible. It also works on a plain static
website server without the local core-loop service.

Select a run in the card or open `/dashboard?run=RUN_ID`. The selection is saved
for this website origin and carried into `/simulation` and its embedded simulator.
The embedded simulator reports run changes back to its parent, which validates
the frame, origin, database, and run ID before saving the selection. Explicit URL
run selections take priority over remembered selections. With no selected run,
the card asks for a selection; it never guesses the latest run. An unavailable
selection clears its menu. Failed cloud reads retain only that same run's last
loaded menu, with a warning.

The database projection has no ingredient quantities, steps, recipe servings,
or recommendation explanation, so the dashboard does not invent those fields
or savings. Full recipe cards on the simulation page still use the separate
local `/core-loop/demo` handoff. Selecting a simulation run does not generate
recipes or start/resume a run.

## Verify

```sh
node --check frontend/src/app.js
node --check frontend/src/dashboard.js
node --check frontend/src/simulation.js
node --check frontend/src/landing.js
node frontend/tests/live-camera.cjs
node frontend/tests/dashboard.cjs
node frontend/tests/dashboard-recommendation.cjs
node frontend/tests/dashboard-insights.cjs
node frontend/tests/dashboard-motion.cjs
node frontend/tests/navigation.cjs
node frontend/tests/simulation.cjs
node frontend/tests/cafeteria-routes.mjs
vision/.venv/bin/python frontend/tests/routes.py
```

Manrope, sentence-case labels, capsule buttons, and warm-paper surfaces now match
the landing across all three workspaces and the embedded simulator. Measurements
use tabular numerals without a monospace font. The build embeds only Manrope.
The cafeteria supplies the current palette and capsule character; the public
landing adapts the scroll pacing of `at350/mind-robotics`. Motion respects the user's
reduced-motion preference and the landing's motion control. The full implementation
plan is in [`docs/design-plan.md`](../docs/design-plan.md).
