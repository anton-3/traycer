# Traycer vision service

Phone camera -> JPEG frames over WebSocket -> YOLO-World (open-vocabulary, runs locally on the Mac) -> OpenCV boxes -> MJPEG stream + detection JSON that the dashboard consumes.

## Run

```bash
cd vision
uv sync
uv run python -m traycer_vision.server
```

Open http://localhost:8000 for the annotated viewer. Health: http://localhost:8000/health

## Phone on any network (Option A)

In a second terminal:

```bash
cloudflared tunnel --url http://localhost:8000
```

Copy the printed `https://....trycloudflare.com` URL. On the phone open `<url>/camera`, tap Start camera. Anyone can open `<url>/` to watch the annotated feed. The URL changes each time cloudflared restarts.

Same Wi-Fi only: open `http://<laptop-lan-ip>:8000/camera` instead (HTTP getUserMedia is blocked on non-localhost origins by most phone browsers, so the tunnel is the reliable path).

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

## Tuning

`config.yaml` `detector.classes` are the open-vocabulary prompts; `conf_per_class` the thresholds. Test on a still:

```bash
uv run python scripts/detect_still.py samples/mockup_tray_cam.jpg --out samples/out.jpg
```
