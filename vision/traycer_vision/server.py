"""FastAPI server: phone push ingest, MJPEG stream, detections JSON, tray observations.

Run:
    uv run python -m traycer_vision.server          # binds cfg.server.host/port
    uv run uvicorn traycer_vision.server:app --host 0.0.0.0 --port 8000

Then expose it to the phone over HTTPS (getUserMedia requires it):
    cloudflared tunnel --url http://localhost:8000
and open https://<tunnel>/camera on the phone, https://<tunnel>/ anywhere.
"""
from __future__ import annotations

import asyncio
import functools
import logging
import os
import socket
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.requests import HTTPConnection
from starlette.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from traycer_vision.capture import FrameSource, PushSource, make_source
from traycer_vision.config import PROJECT_DIR, Config, load_config
from traycer_vision.insights import GeminiInsights
from traycer_vision.observations import TrayObserver
from traycer_vision.pipeline import AnnotateFn, Pipeline
from traycer_vision.schema import SourceKind, TrayObservation

log = logging.getLogger("traycer_vision.server")

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
WEBSITE_INDEX = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "index.html"
MJPEG_BOUNDARY = "traycerframe"
NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0"}
ACK_INTERVAL_S = 1.0
WAIT_TIMEOUT_S = 1.0


@dataclass
class ServiceState:
    """Everything the request handlers need; one instance lives on app.state.svc."""

    cfg: Config
    source: FrameSource
    pipeline: Pipeline
    detector_name: str
    observer: TrayObserver
    vlm_worker: Any | None = None
    mirror: Any | None = None                                 # traycer_vision.spacetime.SpacetimeMirror
    ws_clients: set[WebSocket] = field(default_factory=set)   # open /ws/observations sockets (reset broadcast)
    lock_file: Any | None = None
    insights: GeminiInsights | None = None


def setup_logging() -> None:
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    elif root.level > logging.INFO or root.level == logging.NOTSET:
        root.setLevel(logging.INFO)


def load_detector(cfg: Config) -> tuple[Any | None, str]:
    """Try traycer_vision.detector.Detector(cfg); fall back to the null detector."""
    if not cfg.detector.get("enabled", True):
        log.warning("detector disabled by config (detector.enabled=false); using null detector")
        return None, "null"
    try:
        from traycer_vision.detector import Detector
    except Exception as e:
        log.warning("detector unavailable (%s: %s); using NULL detector, no boxes will be drawn", type(e).__name__, e)
        return None, "null"
    try:
        detector = Detector(cfg)
    except Exception:
        log.exception("Detector(cfg) failed to initialize; using NULL detector")
        return None, "null"
    log.info("detector loaded: %s", type(detector).__name__)
    return detector, "yolo-world"


def load_annotate(cfg: Config) -> AnnotateFn | None:
    try:
        from traycer_vision.annotate import annotate
    except Exception as e:
        log.warning("annotate unavailable (%s: %s); using fallback HUD-only annotator", type(e).__name__, e)
        return None
    # Bind the live config so env overrides (TRAYCER_*) reach the annotator too.
    return functools.partial(annotate, cfg=cfg)


def load_vlm_worker(cfg: Config, observer: TrayObserver) -> Any | None:
    """Optional VLM estimate per observation (traycer_vision.vlm); registers itself on observer.on_emit."""
    if not cfg.get("vlm", {}).get("enabled", False):
        log.info("VLM disabled (vlm.enabled=false); observations use the box-area estimate only")
        return None
    try:
        from traycer_vision.vlm import VlmWorker
    except Exception as e:
        log.info("VLM unavailable (%s: %s); observations use the box-area estimate only", type(e).__name__, e)
        return None
    try:
        worker = VlmWorker(cfg, observer)
    except Exception:
        log.exception("VlmWorker(cfg, observer) failed; continuing without VLM")
        return None
    log.info("VLM worker attached: %s", type(worker).__name__)
    return worker


def load_mirror(cfg: Config, observer: TrayObserver) -> Any | None:
    """SpacetimeDB mirror (traycer_vision/spacetime.py): journals every change and writes behind to the module.
    Hydrates the observer from SpacetimeDB and the journal before the pipeline starts; bounded, never fatal."""
    try:
        from traycer_vision.spacetime import SpacetimeMirror
    except Exception as e:
        log.warning("SpacetimeDB mirror unavailable (%s: %s); observations stay in memory only", type(e).__name__, e)
        return None
    try:
        mirror = SpacetimeMirror(cfg, observer)
        mirror.hydrate()
    except Exception:
        log.exception("SpacetimeMirror failed to initialize; continuing without it")
        return None
    return mirror


def acquire_process_lock(cfg: Config) -> Any:
    """One vision service per checkout: two writers would diverge. Raises SystemExit if another holds the lock."""
    import fcntl

    path = PROJECT_DIR / ".runtime" / "vision.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(path, "a+", encoding="utf-8")
    try:
        fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        fh.seek(0)
        other = fh.read().strip() or "?"
        fh.close()
        raise SystemExit(f"another vision service (pid {other}) holds {path}; stop it first "
                         f"(lsof -nP -iTCP:{int(cfg.server.port)} -sTCP:LISTEN)") from None
    fh.seek(0)
    fh.truncate()
    fh.write(str(os.getpid()))
    fh.flush()
    return fh


def build_service(cfg: Config) -> ServiceState:
    source = make_source(cfg)
    detector, detector_name = load_detector(cfg)
    observer = TrayObserver(cfg, camera_id=str(cfg.source.get("camera_id", "phone-1")), source_kind=source.kind)
    mirror = load_mirror(cfg, observer)  # hydrates before the pipeline can emit
    pipeline = Pipeline(cfg, source, detector=detector, annotate_fn=load_annotate(cfg), observer=observer)
    vlm_worker = load_vlm_worker(cfg, observer)
    if mirror is not None and vlm_worker is not None and cfg.get("vlm", {}).get("resubmit_on_start", True):
        try:
            mirror.resubmit_vlm(vlm_worker)
        except Exception:
            log.exception("VLM resubmission after hydration failed")
    return ServiceState(cfg=cfg, source=source, pipeline=pipeline, detector_name=detector_name,
                        observer=observer, vlm_worker=vlm_worker, mirror=mirror)


def lan_ip() -> str | None:
    """Best-guess LAN IP: connect a UDP socket (no packets sent) and read the local address."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
        except OSError:
            return None


def log_urls(cfg: Config) -> None:
    port = int(cfg.server.port)
    ip = lan_ip() or "localhost"
    log.info("viewer:      http://localhost:%d/   (LAN: http://%s:%d/)", port, ip, port)
    log.info("phone page:  http://%s:%d/camera  (phones need HTTPS: `cloudflared tunnel --url http://localhost:%d`)",
             ip, port, port)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    setup_logging()
    cfg = load_config()
    lock_file = acquire_process_lock(cfg)
    svc = await asyncio.to_thread(build_service, cfg)  # model load can take seconds
    svc.lock_file = lock_file
    app.state.svc = svc
    svc.source.start()
    svc.pipeline.start()
    if svc.mirror is not None:
        svc.mirror.start()
    log.info("source=%s (%s) detector=%s camera_id=%s", cfg.source.kind, svc.source.kind, svc.detector_name,
             svc.pipeline.camera_id)
    log_urls(cfg)
    try:
        yield
    finally:
        # Producers first, then the VLM, then the mirror (journals what is queued, brief grace to send).
        svc.pipeline.stop()
        svc.source.stop()
        vlm_close = getattr(svc.vlm_worker, "close", None)
        if callable(vlm_close):
            try:
                vlm_close()
            except Exception:
                log.exception("VLM worker close failed")
        if svc.mirror is not None:
            try:
                svc.mirror.close()
            except Exception:
                log.exception("SpacetimeDB mirror close failed")
        close = getattr(svc.pipeline.detector, "close", None)
        if callable(close):
            close()
        try:
            lock_file.close()
        except OSError:
            pass
        log.info("shutdown complete")


app = FastAPI(title="Traycer Vision", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def svc_of(conn: HTTPConnection) -> ServiceState:
    return conn.app.state.svc


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------


def _website_page(name: str) -> FileResponse:
    page = WEBSITE_INDEX.parent / name
    if not page.is_file():
        raise HTTPException(503, "Website not built. Run: python3 frontend/scripts/build.py from the repository root.")
    return FileResponse(page, headers=NO_CACHE)


@app.get("/", include_in_schema=False)
async def viewer_page() -> FileResponse:
    return _website_page("index.html")


@app.get("/live", include_in_schema=False)
async def live_page() -> FileResponse:
    return _website_page("live.html")


@app.get("/dashboard", include_in_schema=False)
async def dashboard_page() -> FileResponse:
    return _website_page("dashboard.html")


@app.get("/simulation", include_in_schema=False)
async def simulation_page() -> FileResponse:
    return _website_page("simulation.html")


@app.get("/camera", include_in_schema=False)
async def camera_page() -> FileResponse:
    return FileResponse(STATIC_DIR / "camera.html", headers=NO_CACHE)


app.mount("/assets", StaticFiles(directory=WEBSITE_INDEX.parent / "assets", check_dir=False), name="website-assets")


# ---------------------------------------------------------------------------
# Phone ingest
# ---------------------------------------------------------------------------


@app.websocket("/ws/push")
async def ws_push(ws: WebSocket) -> None:
    await ws.accept()
    svc = svc_of(ws)
    push = svc.source if isinstance(svc.source, PushSource) else None
    error = None if push else f"source kind is {svc.cfg.source.kind}"
    if error:
        await ws.send_json({"error": error})
    client = f"{ws.client.host}:{ws.client.port}" if ws.client else "?"
    log.info("push client connected: %s", client)
    received = 0
    last_ack = time.monotonic()
    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            data = msg.get("bytes")
            if data is None:
                continue  # text messages (hello/ping) are ignored
            received += 1
            if push:
                await asyncio.to_thread(push.feed, data)
            now = time.monotonic()
            if now - last_ack >= ACK_INTERVAL_S:
                last_ack = now
                await ws.send_json(_ack_payload(svc, received, error))
    except (WebSocketDisconnect, RuntimeError):
        pass
    log.info("push client disconnected: %s (%d frames)", client, received)


def _ack_payload(svc: ServiceState, received: int, error: str | None) -> dict[str, Any]:
    if error:
        return {"ack": received, "fps_in": 0.0, "error": error}
    return {"ack": received, "fps_in": round(svc.source.fps_in or 0.0, 1)}


# ---------------------------------------------------------------------------
# Outputs
# ---------------------------------------------------------------------------


async def _mjpeg_parts(pipeline: Pipeline, fps: float) -> AsyncIterator[bytes]:
    period = 1.0 / max(1.0, fps)
    last_seq = 0
    next_send = time.monotonic()
    while True:
        item = await asyncio.to_thread(pipeline.wait_for_new_jpeg, last_seq, WAIT_TIMEOUT_S)
        if item is None:
            continue
        jpeg, last_seq = item
        yield (f"--{MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: {len(jpeg)}\r\n\r\n").encode() \
            + jpeg + b"\r\n"
        next_send = max(next_send + period, time.monotonic())
        await asyncio.sleep(max(0.0, next_send - time.monotonic()))


@app.get("/stream.mjpg")
async def stream_mjpeg(conn: Request) -> StreamingResponse:
    svc = svc_of(conn)
    fps = float(svc.cfg.server.get("mjpeg_fps", 15))
    return StreamingResponse(
        _mjpeg_parts(svc.pipeline, fps),
        media_type=f"multipart/x-mixed-replace; boundary={MJPEG_BOUNDARY}",
        headers={**NO_CACHE, "X-Accel-Buffering": "no"},
    )


@app.get("/snapshot.jpg")
async def snapshot(conn: Request) -> Response:
    jpeg = svc_of(conn).pipeline.latest_annotated_jpeg
    if jpeg is None:
        return JSONResponse({"error": "no frame yet"}, status_code=503, headers=NO_CACHE)
    return Response(jpeg, media_type="image/jpeg", headers=NO_CACHE)


@app.get("/detections")
async def detections(conn: Request) -> Response:
    obs = svc_of(conn).pipeline.latest_observation
    if obs is None:
        return JSONResponse({"error": "no observation yet"}, status_code=503, headers=NO_CACHE)
    return Response(obs.model_dump_json(), media_type="application/json", headers=NO_CACHE)


@app.websocket("/ws/detections")
async def ws_detections(ws: WebSocket) -> None:
    await ws.accept()
    pipeline = svc_of(ws).pipeline
    closed = asyncio.create_task(_until_closed(ws))
    last_seq = 0
    try:
        while not closed.done():
            item = await asyncio.to_thread(pipeline.wait_for_new_observation, last_seq, WAIT_TIMEOUT_S)
            if item is None:
                continue
            obs, last_seq = item
            await ws.send_text(obs.model_dump_json())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        closed.cancel()


async def _until_closed(ws: WebSocket) -> None:
    """Drain client messages so we notice disconnects even when nothing is being sent."""
    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return
    except (WebSocketDisconnect, RuntimeError):
        return


# ---------------------------------------------------------------------------
# Tray observations (one per tray; see traycer_vision/observations.py)
# ---------------------------------------------------------------------------


def _obs_json(o: Any) -> Response:
    return Response(o.model_dump_json(), media_type="application/json", headers=NO_CACHE)


@app.get("/observations")
async def list_observations(conn: Request, limit: int = Query(50, ge=1, le=1000),
                            status: str | None = Query(None, pattern="^(pending|accepted|rejected)$")) -> Response:
    items = svc_of(conn).observer.list(limit=limit, status=status)
    body = "[" + ",".join(o.model_dump_json() for o in items) + "]"
    return Response(body, media_type="application/json", headers=NO_CACHE)


@app.get("/insights")
async def service_insights(conn: Request) -> Response:
    svc = svc_of(conn)
    if svc.insights is None:
        svc.insights = GeminiInsights(svc.cfg.get("insights", {}))
    # Exactly the same newest 1,000 captures requested by the dashboard.
    result = await svc.insights.get(svc.observer.list(limit=1000))
    return JSONResponse(result, headers=NO_CACHE)


class CloudInsightsObservation(TrayObservation):
    """Cloud demo records retain their provenance without widening camera ingest."""

    source: SourceKind | Literal["synthetic"] = "live"


class CloudInsightsRequest(BaseModel):
    observations: list[CloudInsightsObservation] = Field(..., max_length=1000)


@app.post("/insights")
async def cloud_insights(conn: Request, snapshot: CloudInsightsRequest) -> Response:
    """Summarize the dashboard's cloud snapshot; keep the Gemini key here.

    Validate captures and calculate totals server-side instead of trusting
    browser-supplied aggregate numbers. This does not mutate the observer.
    """
    svc = svc_of(conn)
    if svc.insights is None:
        svc.insights = GeminiInsights(svc.cfg.get("insights", {}))
    result = await svc.insights.get(snapshot.observations)
    return JSONResponse(result, headers=NO_CACHE)


@app.post("/capture")
async def capture(conn: Request) -> Response:
    o = await asyncio.to_thread(svc_of(conn).observer.capture_now)
    if o is None:
        return JSONResponse({"error": "no frame yet"}, status_code=503, headers=NO_CACHE)
    return _obs_json(o)


@app.get("/observations/{oid}")
async def get_observation(conn: Request, oid: str) -> Response:
    o = svc_of(conn).observer.get(oid)
    if o is None:
        raise HTTPException(404, "unknown observation")
    return _obs_json(o)


@app.get("/observations/{oid}/snapshot.jpg")
async def observation_snapshot(conn: Request, oid: str) -> Response:
    o = svc_of(conn).observer.get(oid)
    if o is not None and o.source == "synthetic":
        from traycer_vision.demo_seed import neutral_thumbnail
        return Response(neutral_thumbnail(), media_type="image/jpeg")
    if o is None or not o.snapshot_path or not Path(o.snapshot_path).is_file():
        raise HTTPException(404, "no snapshot")
    return FileResponse(o.snapshot_path, media_type="image/jpeg")


async def _set_status(conn: Request, oid: str, status: str) -> Response:
    o = svc_of(conn).observer.set_status(oid, status)
    if o is None:
        raise HTTPException(404, "unknown observation")
    return _obs_json(o)


@app.post("/observations/{oid}/accept")
async def accept_observation(conn: Request, oid: str) -> Response:
    return await _set_status(conn, oid, "accepted")


@app.post("/observations/{oid}/reject")
async def reject_observation(conn: Request, oid: str) -> Response:
    return await _set_status(conn, oid, "rejected")


@app.websocket("/ws/observations")
async def ws_observations(ws: WebSocket) -> None:
    """Pushes each new or updated TrayObservation (status change, VLM result) as JSON.
    After a service reset it pushes {"reset": true, "service_id": N}: clients drop their list and re-fetch."""
    await ws.accept()
    svc = svc_of(ws)
    observer = svc.observer
    svc.ws_clients.add(ws)
    closed = asyncio.create_task(_until_closed(ws))
    last_seq = observer.seq
    try:
        while not closed.done():
            item = await asyncio.to_thread(observer.wait_for_new, last_seq, WAIT_TIMEOUT_S)
            if item is None:
                continue
            changed, last_seq = item
            for o in changed:
                await ws.send_text(o.model_dump_json())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        svc.ws_clients.discard(ws)
        closed.cancel()


async def _broadcast(svc: ServiceState, message: dict[str, Any]) -> int:
    sent = 0
    for ws in list(svc.ws_clients):
        try:
            await ws.send_json(message)
            sent += 1
        except Exception:
            svc.ws_clients.discard(ws)
    return sent


@app.post("/service/start")
async def service_start(conn: Request, name: str = Query("Lunch", min_length=1, max_length=64)) -> dict[str, Any]:
    """Reset for the next service: flush the mirror, open a new SpacetimeDB service, forget the in-memory
    observations, and tell every connected page to re-fetch. Previous services stay queryable by service_id."""
    svc = svc_of(conn)
    if svc.mirror is not None:
        service_id = await asyncio.to_thread(svc.mirror.start_service, name)
    else:
        service_id = int(time.time() * 1000)
    cleared = svc.observer.clear()
    svc.insights = None
    notified = await _broadcast(svc, {"reset": True, "service_id": service_id, "name": name})
    log.info("service started: %s (%d) cleared %d observation(s), notified %d client(s)", name, service_id,
             cleared, notified)
    return {"service_id": service_id, "name": name, "cleared": cleared, "notified": notified}


@app.get("/health")
async def health(conn: Request) -> dict[str, Any]:
    svc = svc_of(conn)
    counts = svc.observer.counts()
    return {
        "ok": True,
        "source": svc.cfg.source.kind,
        "mode": svc.source.kind,
        "connected": svc.source.is_connected(),
        "fps": svc.pipeline.fps or 0.0,
        "fps_in": round(svc.source.fps_in or 0.0, 1),
        "detector": svc.detector_name,
        "frames": svc.pipeline.frames_processed,
        "camera_id": svc.pipeline.camera_id,
        "observations": counts["total"],
        "pending": counts["pending"],
        "vlm": svc.vlm_worker is not None,
        "spacetimedb": svc.mirror.status() if svc.mirror is not None else {"enabled": False},
    }


def main() -> None:
    import uvicorn

    setup_logging()
    cfg = load_config()
    # The phone reaches us through Cloudflare over campus Wi-Fi, where the uplink stalls for tens of seconds at a
    # time. uvicorn's default pong deadline (20 s) closed healthy phone sockets with 1011 during those stalls
    # (observed lifetimes were exact multiples of 20 s); give the pong a minute so TCP can ride the stall out.
    uvicorn.run(app, host=str(cfg.server.host), port=int(cfg.server.port), log_level="info",
                ws_ping_interval=20.0, ws_ping_timeout=60.0)


# Browser clients can only read the saved handoff. Internal mutation token stays server-side.
@app.get('/core-loop/demo')
async def core_loop_demo(conn: Request) -> Response:
    import json
    import urllib.request
    cache = Path(__file__).resolve().parents[2] / '.runtime/core-loop/demo.json'
    def read_bundle():
        try:
            with urllib.request.urlopen('http://127.0.0.1:8787/demo', timeout=2) as response:
                return json.load(response)
        except Exception as exc:
            log.warning('Saved handoff read failed: %s', exc)
            if cache.is_file(): return json.loads(cache.read_text())
            return None
    bundle = await asyncio.to_thread(read_bundle)
    if bundle is None: return JSONResponse({'error':'No selected completed test'}, status_code=404)
    # Keep the frozen comparison/evidence intact. A separate merged camera view can
    # incorporate local captures when Maincloud is unavailable.
    reference = bundle['cameraReference']
    merged = {o['id']:o for o in reference['observations']}
    for o in svc_of(conn).observer.list(limit=1000):
        payload = json.loads(o.model_dump_json())
        payload['rev'] = svc_of(conn).observer.rev_of(o.id)
        if str(payload.get('service_id', reference['serviceId'])) != str(reference['serviceId']): continue
        prior = merged.get(o.id)
        if prior is None or payload.get('rev', 0) > prior.get('rev', 0): merged[o.id] = payload
    bundle['cameraMergedObservations'] = list(merged.values())
    return JSONResponse(bundle, headers=NO_CACHE)


@app.get('/core-loop/camera')
async def core_loop_camera(conn: Request) -> Response:
    import json
    cache = Path(__file__).resolve().parents[2] / '.runtime/core-loop/camera-cache.json'
    if not cache.is_file(): return JSONResponse({'error':'No cached camera snapshot'}, status_code=404)
    snapshot = json.loads(cache.read_text())
    merged = {o['id']:o for o in snapshot['observations']}
    svc = svc_of(conn)
    # Hydrated local observations belong to the mirror's selected service.
    local_service = svc.mirror.status().get('service_id') if svc.mirror else None
    if str(local_service) == str(snapshot['service']['id']):
        for o in svc.observer.list(limit=1000):
            payload = json.loads(o.model_dump_json()); payload['rev'] = svc.observer.rev_of(o.id)
            prior = merged.get(o.id)
            if prior is None or payload['rev'] > prior.get('rev',0): merged[o.id] = payload
    snapshot['observations'] = list(merged.values())
    return JSONResponse(snapshot, headers=NO_CACHE)


if __name__ == "__main__":
    main()
