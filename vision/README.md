# Traycer vision service

Phone camera -> JPEG frames over WebSocket -> YOLO-World (open-vocabulary, runs locally on the Mac) -> OpenCV boxes -> MJPEG stream + detection JSON that the dashboard consumes.

## Run

From the repository root:

```bash
python3 frontend/scripts/build.py
cd vision
uv sync
uv run python -m traycer_vision.server
```

Open http://localhost:8000 for the Traycer live camera site. It includes the annotated feed, real-time classifications, camera status, and tray capture review. The site uses the existing vision endpoints directly; no separate frontend server is needed. The Captures navigation jumps to the review log. Health: http://localhost:8000/health

## Cloud JPEG snapshots

Cropped JPEGs are stored once per observation in a separate SpacetimeDB table. A durable disk outbox retries uploads; dashboard cards read photos on demand from Maincloud. See [provisioning, recovery, retention and tests](../docs/spacetimedb-jpeg-storage.md). After publishing the module, grant the cached camera identity with `vision/.venv/bin/python vision/scripts/stdb_snapshot_writer.py` from the repository root and restart vision to enable uploads/backfill.

## Phone on any network (Option A)

In a second terminal:

```bash
cloudflared tunnel --url http://localhost:8000
```

Copy the printed `https://....trycloudflare.com` URL. On the phone open `<url>/camera`, tap Start camera. Anyone can open `<url>/` to watch the annotated feed. The URL changes each time cloudflared restarts.

Keep the phone's camera page visible while streaming. The page never queues more
than about one frame on the socket: when the uplink cannot keep up it skips
captures (shown as `skipped` in the status bar) instead of buffering, so the frames
that do arrive are fresh and the server's keepalive pings are answered promptly. A
deep queue is what made the stream flap on congested Wi-Fi: the server closes a
socket whose pong is late, and the phone reconnects, over and over. If the uplink is
weak, pick 640 px or quality 0.5 on the phone. The page reconnects on its own only
when a frame it sent goes unacknowledged for 20 seconds (a socket a network change
left open but dead) or a handshake hangs for eight seconds. After camera-page edits,
refresh `/camera` on the phone and tap Start camera; the vision server does not need
to restart.

Check the phone's recovery behavior without camera hardware or network traffic:

```sh
node frontend/tests/phone-camera.cjs  # from the repository root
```

Same Wi-Fi only: open `http://<laptop-lan-ip>:8000/camera` instead (HTTP getUserMedia is blocked on non-localhost origins by most phone browsers, so the tunnel is the reliable path).

## Android over USB (Wi-Fi fallback)

Use a USB-C **data** cable between the Android phone and this Mac. The phone's
browser sends the same JPEG frames through an ADB USB connection to the existing
vision service. No phone webcam app, Wi-Fi, cellular service, tunnel, or service
restart is needed to switch from the network camera to USB.

Prepare once, while Internet is available:

1. Install Android SDK Platform Tools on the Mac: `brew install --cask android-platform-tools`.
2. On the phone, enable Developer options (tap **Build number** seven times in
   Settings → About phone; some phones put it under Software information), then
   turn on **USB debugging**. Connect the cable, unlock the phone, and accept
   **Allow USB debugging?** for this computer.
3. Have Chrome installed on the phone and the normal vision service running on
   the Mac with `source.kind: push` (the default).

From the repository root, run:

```sh
python3 vision/scripts/connect_usb.py
```

The helper checks the USB device and local service, creates and verifies
`adb -d reverse tcp:8000 tcp:8000`, and opens Chrome on the phone at
`http://localhost:8000/camera?transport=usb`. Stop the old network camera tab,
tap **Start camera** on the new page, and allow camera access. Watch on the Mac at
**http://localhost:8000/live**, using the local address instead of the tunnel.
The phone page displays **USB · localhost** to identify the setup URL; a green
**connected** status means frames are being acknowledged by the server.

The helper always selects a USB device, even when wireless ADB or an emulator is
available. The browser uses `ws://localhost:8000/ws/push`; it never falls back to
the public tunnel. `localhost` allows camera access without setting up an HTTPS
certificate. See [Chrome's USB port-forwarding guide](https://developer.chrome.com/docs/devtools/remote-debugging/local-server),
[Android's ADB reference](https://android.googlesource.com/platform/packages/modules/adb/+/HEAD/docs/user/adb.1.md),
and [camera secure-context requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security).

Keep the phone's camera page visible and the cable connected. After unplugging,
reconnecting, or restarting the phone, rerun the command to restore the forwarding
rule; the open camera page will retry its socket. If no phone appears, check USB
debugging, its authorization prompt, and the cable; try **File transfer** in the
phone's USB preferences. Connect only one Android USB device at a time.

Options:

```sh
python3 vision/scripts/connect_usb.py --port 8010              # a different local service/proxy port
python3 vision/scripts/connect_usb.py --phone-port 9000        # phone port 8000 already used
python3 vision/scripts/connect_usb.py --no-open                # print the URL; open Chrome yourself
python3 vision/scripts/connect_usb.py --disconnect             # remove only this forwarding rule
```

For a custom mapping, pass the same port flags when disconnecting. Existing
unrelated forwarding rules are preserved. The helper also finds ADB under
`ANDROID_HOME`, `ANDROID_SDK_ROOT`, or the usual Android Studio SDK folders; use
`--adb /path/to/adb` if needed.

**Rehearse before the demo:** connect and start the camera, turn off Wi-Fi and
mobile data on the phone, and confirm that the local `/live` feed and **Capture
tray** still work. Unplug the cable, confirm the disconnected state, reconnect,
rerun the helper, and confirm recovery. Camera streaming, cached local YOLO
detection, and local capture review work without Internet. Vision-model
estimates, Gemini summaries, and the cloud dashboard still need Internet; captures are
journaled locally for later cloud sync. This fallback does not make those cloud
features available offline.

Automated checks (no phone, no live captures):

```sh
python3 vision/scripts/test_connect_usb.py
node frontend/tests/phone-camera.cjs
```

## Other sources

Set `source.kind` in `config.yaml` or override with env vars:

```bash
TRAYCER_SOURCE_KIND=file TRAYCER_SOURCE_FILE=samples/demo.mp4 uv run python -m traycer_vision.server   # recorded fallback
TRAYCER_SOURCE_KIND=camera TRAYCER_SOURCE_CAMERA_INDEX=1 uv run python -m traycer_vision.server        # Continuity Camera / webcam
TRAYCER_SOURCE_KIND=url TRAYCER_SOURCE_URL=http://PHONE_IP:8080/video uv run python -m traycer_vision.server  # Android IP Webcam
```

## Endpoints

| Path | What |
| --- | --- |
| `/` | Viewer page |
| `/camera` | Phone push page |
| `/stream.mjpg` | Annotated MJPEG, embed with `<img src>` |
| `/snapshot.jpg` | Latest annotated frame |
| `/detections` | Latest `FrameObservation` JSON |
| `/ws/detections` | WebSocket, one `FrameObservation` per processed frame |
| `/ws/push` | WebSocket, phone sends binary JPEG frames |
| `/health` | Status |

## Detection contract

See `traycer_vision/schema.py`. Boxes are normalized `[x1, y1, x2, y2]`. Downstream (tray dedup, quantity, SpacetimeDB) should key on `track_id`: a stationary tray keeps one id.

## Tray observations

`traycer_vision/observations.py` (`TrayObserver`) turns per-frame detections into one `TrayObservation` per tray (the hand-off to SpacetimeDB; contract in `schema.py`). Rules, tuned in `config.yaml` `observations:`:

- **stable**: a tray track whose box center stays within `max_motion` (fraction of frame) for `stable_seconds` is emitted once.
- **exit**: a tray track that disappears for `track_timeout_seconds` without ever becoming stable is emitted from its last frame, if it was seen for at least `emit_on_exit_min_frames` frames.
- **concurrent tracker IDs**: overlapping same-kind boxes (IoU at least 0.7) whose detection lifetimes overlap are treated as one return unless they were observed separately in a common frame. Aliases share this distinction and retain their counted state after the original track expires. Containing trays take precedence over dishes; within each group, stable captures take precedence over exit captures. A counted tray also claims contained dish tracks, including those expiring in that frame, so their older snapshots cannot be counted again. Earlier separation still protects a dish moving into an absent tray's stale position; observing the dish together inside a tray allows supersession when it was later placed onto that tray. This uses position and track continuity, not food labels or a fixed capture cooldown; a later return with a separate detection lifetime still counts.
- **once per tray**: a track id is emitted at most once. A new track id appearing where a recently lost tray was (IoU >= `relink_iou`) counts as a tracker id switch, not a new tray. An emitted id the tracker brings back after the observer forgot it (ByteTrack's `track_buffer` outlives `track_timeout_seconds`) is remembered for a minute and not counted again. Tray boxes smaller than `min_tray_area` (partial trays at the frame edge) are ignored. Exit observations use the sharpest frame the track produced, since the last frame of something leaving the view is usually motion-blurred.
- **plates and bowls off a tray** (`emit_plates: true`) are anchors too, one observation per dish, after `plate_stable_seconds` (a little longer than trays so a slow tray detection can still claim them). A dish whose center sits inside any tray box, even a sliver too small to anchor, or inside a clearly larger dish (a bowl on a plate) is *covered*: the outer container is the observation and the covered dish never emits. Covered is sticky for the life of the track, so a tray detection that flickers cannot let its plates through. If a plate was counted on its own and a tray then emits with that plate inside it, the plate's pending or AI-accepted observation is rejected (superseded) so the dish is counted once; staff-reviewed observations are left alone. `TrayObservation.anchor` says what each observation is anchored on (`tray`, `plate`, `bowl`, or `frame`).
- **Capture tray** (`POST /capture`) captures the largest tray in the current frame, else the single plate/bowl in view, else the whole frame, and marks every dish in that region as counted so no automatic observation follows for it.

Each observation lists the foods whose box center lies inside the anchor box (cups, forks and `detector.always_keep` drinks are excluded), saves a JPEG crop to `snapshots/<id>.jpg`, and starts as `pending`. If `vlm.enabled` and `traycer_vision/vlm.py` loads, a VLM estimate is attached asynchronously and rewrites `foods` (`method: "vlm"`).

The live overlay can label cups, soda cans, soda bottles, and water bottles, including beside a tray. These containers are excluded from food-waste totals, and liquid quantities are not estimated. Soda and water bottle labels compete in the detector; similar shapes or obscured branding can still cause confusion.

`FoodItem` fields: `cls` (raw prompt), `display` (short label), `conf`, `track_id`, `bbox` (normalized), `area_frac`, `container_cls` (smallest plate/bowl containing the food center, else tray), `container_area_ratio` (food box area / container box area), `leftover_frac` (`min(1, ratio / quantity.full_ratio)`), `leftover_level` (`none`/`some`/`most`/`full` per `quantity.levels`), `est_mass_g`, `method` (`box-area` | `vlm`).

`est_mass_g` is an **estimate**: `leftover_frac` times the configured full-portion weight in `quantity.full_portion_grams` (not a measurement). The box-area heuristic is coarse (a full bowl and a bowl-shaped box look the same); the VLM refines it.

One bagel serving means a whole bagel, or both horizontally sliced halves together. The VLM is instructed to check cut surfaces and thickness: one ring-shaped sliced half is 0.5 of a serving (about 50 g at the configured 100 g whole-bagel reference). Obscured thickness or stacked halves should lower quantity confidence. These remain visual estimates.

| Path | What |
| --- | --- |
| `GET /observations?limit=50&status=pending` | Newest first; `status` = pending, accepted or rejected |
| `GET /observations/{id}` | One `TrayObservation` |
| `GET /observations/{id}/snapshot.jpg` | Tray crop |
| `POST /observations/{id}/accept`, `/reject` | Set status, returns the updated observation |
| `POST /capture` | Manual observation from the current frame |
| `WS /ws/observations` | Pushes each new or updated `TrayObservation` (status change, VLM result) |

`/health` also reports `observations` and `pending` counts. Quick checks: `uv run python scripts/test_quantity.py`, `uv run python scripts/test_observer.py`, and `uv run python scripts/test_observer_dedup.py`.

## SpacetimeDB mirror

Every change of a tray observation (new tray, VLM rewrite, accept/reject) is mirrored into the SpacetimeDB
module in [`spacetimedb/`](spacetimedb/) (cloud database `traycer-camera`, tables `service`, `tray_observation`, `food_item`,
`impact_factor`, `food_total`, `service_total`). `traycer_vision/spacetime.py` does it journal-first and
write-behind, so the camera pipeline never waits on the database:

1. `TrayObserver` gives each observation a revision (`rev`, +1 per change) and calls `on_change(snapshot, rev)`.
2. The mirror appends the snapshot to `.runtime/observations.jsonl`, then posts it to the reducer
   `upsert_observation` over HTTP (`POST /v1/database/traycer-camera/call/upsert_observation`, body `["<json>"]`).
   The reducer replaces the observation's food rows atomically and recomputes the per-food and per-service
   totals with the dashboard's counting rules, and ignores a snapshot whose `rev` is not newer.
3. On startup the service hydrates the open service's rows from SpacetimeDB, merges the journal by `rev`, reloads
   them into memory (snapshots relink to `snapshots/`), re-sends anything without an ack, and resubmits
   observations that never got a VLM result. If SpacetimeDB is unreachable it hydrates from the journal alone.

The live configuration targets `https://maincloud.spacetimedb.com`, database
`traycer-camera`, with a separate `.runtime/spacetimedb_cloud_token`. The camera
database is a child of `traycer-agent-sim` and inherits its team permissions. The
original local database remains available for rollback. Capture records, food
estimates, review decisions, and totals are stored in the cloud; JPEG crops remain
in `vision/snapshots/` and are served by the vision service.

Publish cloud module updates without deleting data:

```bash
cd spacetimedb
spacetime publish --env maincloud --delete-data=never --yes=remote,skip-login
```

When moving an existing pipeline to another database, back up the journal and
snapshots, replay the journal into the destination, and compare observation IDs,
revisions, payloads, and totals before switching the URL and database. Journal
acknowledgements belong to the previous destination, so changing the URL alone
does not backfill older captures. Replay is idempotent:

```bash
uv run python scripts/stdb_replay.py --url https://maincloud.spacetimedb.com --database traycer-camera
```

Local development (use these environment overrides when starting the vision service):

```bash
spacetime start --listen-addr 127.0.0.1:3100                       # the team's local server, once
cd spacetimedb && ./publish.sh                                      # build + publish (destructive reset: --delete-data=always --yes=delete-data)
TRAYCER_SPACETIMEDB_URL=http://127.0.0.1:3100 TRAYCER_SPACETIMEDB_DATABASE=traycer TRAYCER_SPACETIMEDB_TOKEN_FILE=.runtime/spacetimedb_token uv run python -m traycer_vision.server
uv run python scripts/stdb_smoke.py                                # insert -> VLM rewrite -> reject against the module
spacetime sql traycer "SELECT * FROM service_total" -s local3100   # totals the agent and the sim read
curl -X POST 'localhost:8000/service/start?name=Lunch'             # reset: new service, memory cleared, pages re-fetch
uv run python scripts/stdb_replay.py                               # rebuild the database from the journal after a wipe
```

`/health.spacetimedb` reports `connected`, `pending`, `sent`, `failed`, `hydrated`, `service_id` and `last_error`.
Response handling: 200 ok; 400 or 530 with `traycer:invalid` quarantines the snapshot; other 530 three tries;
402/404/401/403 hold the backlog; network errors retry forever. `TRAYCER_SPACETIMEDB_ENABLED=0` turns the
mirror off (the journal still runs). One vision service per checkout: `.runtime/vision.lock` refuses a second.

## Tuning

`config.yaml` `detector.classes` are the open-vocabulary prompts; `conf_per_class` the thresholds. Test on a still:

```bash
uv run python scripts/detect_still.py samples/mockup_tray_cam.jpg --out samples/out.jpg
```

## VLM estimate (optional)

The prompt defines **one serving in units** per food (`quantity.serving_units`: "one slice of pizza", "one bagel", "one scoop of rice", ...) next to its weight from `quantity.full_portion_grams`, and asks for `leftover_fraction` against that unit (a whole untouched slice = 1.0, half a slice = 0.5) with `est_mass_g` consistent with it. Without that, the model picked its own idea of a serving: a partially eaten slice came back as 0.12 of a serving and 17 g.

Once per tray observation, `traycer_vision/vlm.py` sends the cropped snapshot (longer side downscaled to `vlm.max_crop_side`) to a vision model with the YOLO food guesses as hints, and gets back `{items: [{name, leftover_fraction, est_mass_g, confidence, notes}], summary}` as a `VlmEstimate` on the observation (`obs.vlm`). Failures show up as `vlm.error` and never block the pipeline.

The same call also reviews capture validity. With `vlm.auto_review: true`, a
decision at or above `vlm.review_min_confidence` (default 0.85) automatically accepts
or rejects a still-pending capture. Clear trays, plates, bowls, and food in meal
containers are valid; empty dishes are accepted as zero-waste returns. Clearly
unrelated scenes are rejected. Blur, obstruction, uncertain framing, low
confidence, invalid responses, and VLM failures leave the capture pending for a
person to review. Food-estimation confidence is separate from capture validity.

Live capture cards show **Accepted by AI** or **Rejected by AI** and the reason;
Accept and Reject remain available as overrides. Staff decisions always stand
when a late VLM result arrives. `reviewed_by`, `review_reason`, and `vlm.review`
are included in the stored observation JSON and its WebSocket updates. A
successful empty food estimate clears detector guesses; failed estimates preserve
them. Dish observations automatically accepted before a later containing tray
appears can still be superseded, avoiding double counts.

Set `TRAYCER_VLM_AUTO_REVIEW=0` to keep all review decisions manual. These backend
configuration and code changes require a vision-service restart. Existing reviewed
captures are preserved; historical captures are not automatically re-reviewed.

The shipped `config.yaml` sets `vlm.provider: openai` and `vlm.model: gpt-6.1-sol`, so `OPENAI_API_KEY` is the key it needs. Change those two keys, or set `TRAYCER_VLM_PROVIDER` and `TRAYCER_VLM_MODEL`, to use another provider:

- `vlm.provider: anthropic` - Claude (`vlm.model`, default `claude-sonnet-5-5`), `ANTHROPIC_API_KEY`, JSON enforced with structured outputs (`output_config.format`).
- `vlm.provider: openai` - OpenAI chat completions, `OPENAI_API_KEY`, JSON enforced with a strict `json_schema` response format. A Claude id in `vlm.model` is replaced by `gpt-6.1-sol`; set `TRAYCER_VLM_MODEL=...` to pick another OpenAI model.
- `vlm.provider: auto` - Anthropic if its key is set, else OpenAI, else off.

Keys can live in `vision/.env` (`KEY=VALUE` lines, loaded without overriding the environment; keep it out of git). Enable with `TRAYCER_VLM_ENABLED=1` (optional `TRAYCER_VLM_PROVIDER=openai`, `TRAYCER_VLM_EFFORT=low|medium|high`, default `low`). Effort is sent to Claude and GPT-6.1 Sol; legacy OpenAI model overrides keep their existing request shape.

GPT-6.1 Sol supports image input, strict structured outputs, and Chat Completions without tools ([model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-sol)). The default uses low reasoning effort, a 4,096-token completion budget (including reasoning), and a 30-second SDK timeout. Override these with `TRAYCER_VLM_EFFORT`, `TRAYCER_VLM_MAX_TOKENS`, and `TRAYCER_VLM_TIMEOUT_SECONDS`. SDK retries may extend total elapsed time beyond that timeout. Restart the vision service to load the new settings.

[Validation on existing tray images](samples/vlm_eval_2026-10-04/README.md) recorded successful API responses and expected capture decisions on seven images. One pizza quantity check failed; this migration does not establish better portion accuracy.

```bash
uv run python scripts/vlm_still.py samples/mockup_tray_cam.jpg --crop 0.36,0.30,0.71,0.72 --hint fries,chicken,rice [--provider openai]
uv run python scripts/test_vlm.py   # offline tests with fake clients
```

## Main website

The main product website lives in [`../frontend/`](../frontend/README.md). Its
source, styles, fonts, build script, and UI tests are owned there. This service
serves the generated `frontend/dist/index.html` at `/`; the phone camera utility
stays in `static/camera.html` at `/camera`.

After frontend edits, run `python3 frontend/scripts/build.py` from the repository
root and refresh. The running vision service does not need to restart. Build the
website after a fresh clone before opening `/`.

## Additional demo observations

`seed_demo_observations.py` queries the existing open Maincloud Lunch service and
creates exactly 200 additional, system-accepted observations for pizza, rice,
salad, and hot dog. It does not create/reset services or modify existing payloads.
The default seed is 42. Twenty records are empty returns; other records mix mains
and sides, with correlated appetite and food-specific variation. Pizza estimates
use accepted reference captures; other food distributions are recorded assumptions.

Run from `vision/` with the existing logged-in SpacetimeDB CLI grant (or set
`SPACETIMEDB_TOKEN` / pass `--token-file`; credentials are never printed):

```sh
uv run python scripts/seed_demo_observations.py --dry-run
uv run python scripts/seed_demo_observations.py --import
uv run python scripts/seed_demo_observations.py --import # verifies and skips matching records
uv run python scripts/test_demo_seed.py
```

Artifacts initially live in `/tmp/traycer-demo-seed`. Successful imports retain
`manifest.json`, `reference.json`, and `observations.json` under the project's
`.runtime/core-loop/camera-seed/`; later imports restore these after `/tmp` cleanup.
Use `--artifact-dir`, `--runtime-dir`, `--batch`, and `--concurrency` when needed.
`--reference-json reference.json --dry-run` supports isolated fixture generation.
Explicit import queries the service again and refuses a changed service or an
unrelated ID collision. Partial imports resume the frozen batch, with bounded
concurrency and transient retries; the final payload set, food-row count, original
records, and accepted-plus-pending service aggregate are checked independently.

Generated payloads retain `source="synthetic"`, batch provenance, synthetic food
methods, and `vlm=null` through hydration. They do not submit inference calls.
Their normal snapshot URL returns a shared neutral empty-tray thumbnail. Existing
snapshot references and dashboard counting policy remain unchanged.

Publish the camera module additively as its owner/collaborator, without delete-data:

```sh
spacetime publish traycer-camera --module-path spacetimedb --server https://maincloud.spacetimedb.com --yes=remote,skip-login
spacetime generate --module-path spacetimedb --lang typescript --out-dir ../web/src/observation_bindings --yes
```

If records were imported before synthetic metadata support was published, invoke
`refresh_synthetic_metadata` with their manifest batch prefix. This scoped reducer
updates only extracted `foods_method`; it leaves payload revisions, food rows,
and aggregates unchanged. A camera-module publish requires database collaborator
access, separately from access to its observation reducers.
