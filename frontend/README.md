# Traycer website

The product frontend, three pages on one visual system:

1. `/` Live camera: the feed, what the detector sees now, tray captures with accept and reject.
2. `/dashboard` Dashboard: totals for the service, food left per five minutes, waste by food,
   tray returns, latest trays, environmental impact, next-service changes. Everything is computed
   in the browser from `/observations` and `/ws/observations`; when the vision service cannot be
   reached the page shows labeled fixture data so the design can be reviewed.
3. `/simulation` Simulation: the cafeteria simulation (its own app, loaded on request), the
   baseline-versus-proposed scenario, and recipes for the next service.

Camera ingest, detection, and the vision API live separately in `../vision/`.

## Develop

From the repository root:

```sh
python3 frontend/scripts/build.py
cd vision
uv sync
uv run python -m traycer_vision.server
```

Open http://localhost:8000. Edit the files in `frontend/src/`, rebuild, and refresh.
The build uses Python's standard library; no frontend package installation is
required. An already-running vision service does not need to restart for UI edits.

If the vision service is already running an older version without the dashboard
routes, run this from the repository root:

```sh
vision/.venv/bin/python frontend/scripts/serve.py
```

Open http://localhost:8010. This server serves the current website and forwards
HTTP APIs, camera video, and WebSockets to the vision service on port 8000, keeping
the connected camera and captures available. A plain static file server cannot
provide the camera endpoints. Use `--upstream http://HOST:PORT` to select another
vision service, or `--port` to change the website port.

## Files

- `src/index.html` + `src/app.js`: live camera page
- `src/dashboard.html` + `src/dashboard.js`: dashboard page (aggregation, charts, timeline)
- `src/simulation.html` + `src/simulation.js`: simulation and recipes page
- `src/styles.css`: shared visual styles, layout, and animations for all pages
- `src/appearance.js`: subtle pointer-responsive card borders and scroll reveals
- `src/navigation.js`: persistent header shell, internal navigation, and page resource cleanup
- `assets/fonts/`: local Manrope variable, Aspekta, and Roboto Mono font files; Manrope's SIL Open Font License is included as `Manrope-OFL.txt`
- `scripts/build.py`: bundles each page with the shared CSS and fonts into `dist/`
- `tests/live-camera.cjs`, `tests/dashboard.cjs`: UI state, capture and aggregation contract checks
- `tests/navigation.cjs`: internal routing, history, and page resource lifetime checks
- `dist/`: generated output, ignored by Git; rebuild after a fresh clone

The service currently serves the built website at `/`, so all camera HTTP and
WebSocket requests use the same origin. `/camera` remains the vision service's
phone capture utility. `vision/static/index.html` is a compatibility symlink to
the build output for existing server processes; it contains no website source.

Navigation between the three product pages replaces only the main content. The
header remains mounted, and browser history, fragments,
page titles, active navigation, and keyboard focus follow the destination. Normal
links still work without JavaScript; modified clicks, external links, and the
camera connection page keep their browser behavior. Each build embeds the three
trusted page templates and controller functions, so navigation never evaluates
scripts from fetched HTML. Leaving a page stops its timers, requests, sockets,
resize observers, streaming image, and any loaded simulation frame.

## Verify

```sh
node --check frontend/src/app.js frontend/src/dashboard.js frontend/src/simulation.js
node --check frontend/src/appearance.js
node --check frontend/src/navigation.js
node frontend/tests/live-camera.cjs
node frontend/tests/dashboard.cjs
node frontend/tests/navigation.cjs
```

The visual refresh draws on [`at350/mind-robotics`](https://github.com/at350/mind-robotics)
for tightly tracked Manrope headings and subtle card, pointer, and scroll response.
The original cream / evergreen / lime palette, cards, and navigation from the
[`at350/integrated-bio`](https://github.com/at350/integrated-bio) direction are retained,
along with the dashboard's layout and copy. Manrope is bundled locally under the
SIL Open Font License; the existing Aspekta and Roboto Mono files remain bundled.
Motion respects the user's reduced-motion preference, and route changes preserve
the header while transitioning the main content.
