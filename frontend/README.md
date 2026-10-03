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
- `assets/fonts/`: local Aspekta and Roboto Mono font files
- `scripts/build.py`: bundles each page with the shared CSS and fonts into `dist/`
- `tests/live-camera.cjs`, `tests/dashboard.cjs`: UI state, capture and aggregation contract checks
- `dist/`: generated output, ignored by Git; rebuild after a fresh clone

The service currently serves the built website at `/`, so all camera HTTP and
WebSocket requests use the same origin. `/camera` remains the vision service's
phone capture utility. `vision/static/index.html` is a compatibility symlink to
the build output for existing server processes; it contains no website source.

## Verify

```sh
node --check frontend/src/app.js frontend/src/dashboard.js frontend/src/simulation.js
node frontend/tests/live-camera.cjs
node frontend/tests/dashboard.cjs
```

The visual direction and bundled fonts come from `at350/integrated-bio`:
Aspekta, Roboto Mono, cream / evergreen / lime, masked heading reveals, and split
button transitions. Motion respects the user's reduced-motion preference.
