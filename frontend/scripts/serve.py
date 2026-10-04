"""Serve the website and proxy camera APIs to the running vision service.

From the repository root:
    vision/.venv/bin/python frontend/scripts/serve.py
"""
from __future__ import annotations

import argparse
import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import uvicorn
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.background import BackgroundTask
from starlette.staticfiles import StaticFiles
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

DIST = Path(__file__).resolve().parents[1] / "dist"
PAGES = {"/": "index.html", "/live": "live.html", "/dashboard": "dashboard.html", "/simulation": "simulation.html"}
# Transport headers describe the upstream connection, not the downstream one.
HOP_HEADERS = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
               "te", "trailer", "transfer-encoding", "upgrade", "host"}


def create_app(upstream: str = "http://127.0.0.1:8000") -> FastAPI:
    upstream = upstream.rstrip("/")

    @asynccontextmanager
    async def lifespan(app):
        # The MJPEG response stays open as long as the viewer does.
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, read=None)) as client:
            app.state.client = client
            yield

    app = FastAPI(lifespan=lifespan)
    # StaticFiles confines requests to this directory, including encoded traversal
    # and symlink checks. Mount before the API proxy so assets never hit vision.
    app.mount("/assets", StaticFiles(directory=DIST / "assets", check_dir=False), name="website-assets")

    @app.api_route("/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    async def serve(request: Request, path: str):
        page = PAGES.get(request.url.path)
        if page and request.method in {"GET", "HEAD"}:
            return FileResponse(DIST / page, headers={"Cache-Control": "no-store"})
        target = upstream + request.url.path
        if request.url.query:
            target += "?" + request.url.query
        headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP_HEADERS}
        proxy_request = app.state.client.build_request(request.method, target, headers=headers,
                                                       content=await request.body())
        try:
            response = await app.state.client.send(proxy_request, stream=True)
        except httpx.RequestError:
            return JSONResponse({"error": "Vision service unavailable. Start the service on port 8000."},
                                status_code=502)
        headers = {k: v for k, v in response.headers.items() if k.lower() not in HOP_HEADERS}
        return StreamingResponse(response.aiter_raw(), status_code=response.status_code, headers=headers,
                                 background=BackgroundTask(response.aclose))

    @app.websocket("/ws/{channel}")
    async def websocket_proxy(ws: WebSocket, channel: str):
        if channel not in {"detections", "observations", "push"}:
            await ws.close(code=1008)
            return
        target = upstream.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
        tasks = []
        try:
            async with connect(target + ws.url.path, max_size=None) as remote:
                await ws.accept()

                async def to_vision():
                    while True:
                        message = await ws.receive()
                        if message["type"] == "websocket.disconnect":
                            return
                        await remote.send(message.get("bytes") if message.get("bytes") is not None
                                          else message["text"])

                async def to_browser():
                    async for message in remote:
                        if isinstance(message, bytes):
                            await ws.send_bytes(message)
                        else:
                            await ws.send_text(message)

                tasks = [asyncio.create_task(to_vision()), asyncio.create_task(to_browser())]
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
        except (OSError, ConnectionClosed, WebSocketDisconnect):
            pass
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            if ws.client_state.name != "DISCONNECTED":
                await ws.close(code=1011)

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8010)
    parser.add_argument("--upstream", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    uvicorn.run(create_app(args.upstream), host="127.0.0.1", port=args.port)
