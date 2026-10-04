"""Build and exercise public/workspace routes without starting camera hardware.

Run with the existing vision dependencies:
    vision/.venv/bin/python frontend/tests/routes.py
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

import httpx
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "vision"))


def load_script(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build_module = load_script("website_build", ROOT / "frontend/scripts/build.py")
proxy_module = load_script("website_proxy", ROOT / "frontend/scripts/serve.py")


class WebsiteRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.outputs = build_module.build()
        from traycer_vision.server import app

        # Deliberately do not enter TestClient as a context manager: lifespan would
        # start the detector and camera; these route checks need neither.
        cls.vision = TestClient(app)
        cls.proxy_app = proxy_module.create_app()
        cls.proxy = TestClient(cls.proxy_app)

    @classmethod
    def tearDownClass(cls):
        cls.vision.close()
        cls.proxy.close()

    def test_build_outputs_and_markers(self):
        self.assertEqual({path.name for path in self.outputs},
                         {"index.html", "live.html", "dashboard.html", "simulation.html"})
        for output in self.outputs:
            with self.subTest(page=output.name):
                self.assertNotIn("/* BUILD:", output.read_text())

    def test_landing_and_camera_are_distinct_on_both_servers(self):
        for name, client in (("vision", self.vision), ("proxy", self.proxy)):
            with self.subTest(server=name):
                landing = client.get("/")
                live = client.get("/live")
                self.assertEqual(landing.status_code, 200)
                self.assertEqual(live.status_code, 200)
                self.assertNotEqual(landing.content, live.content)
                self.assertNotIn('id="stream"', landing.text)
                self.assertIn('id="stream"', live.text)
                self.assertIn('src="/stream.mjpg"', live.text)
                self.assertIn("no-store", landing.headers["cache-control"])
                for route in ("/dashboard", "/simulation"):
                    self.assertEqual(client.get(route).status_code, 200)

    def test_assets_are_local_and_cannot_escape_the_assets_directory(self):
        asset = Path("brand/traycer-mark.svg")
        expected = (ROOT / "frontend/assets" / asset).read_bytes()
        self.assertEqual((ROOT / "frontend/dist/assets" / asset).read_bytes(), expected)
        for name, client in (("vision", self.vision), ("proxy", self.proxy)):
            with self.subTest(server=name):
                response = client.get(f"/assets/{asset.as_posix()}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.content, expected)
                self.assertIn("image/svg+xml", response.headers["content-type"])
                self.assertEqual(client.head(f"/assets/{asset.as_posix()}").status_code, 200)
                self.assertEqual(client.get("/assets/missing-file.png").status_code, 404)
                self.assertEqual(client.get("/assets/%2e%2e/index.html").status_code, 404)

        # A local symlink must not expose files beyond the public asset tree.
        with tempfile.TemporaryDirectory() as tmp:
            secret = Path(tmp) / "private.txt"
            secret.write_text("not public")
            link = ROOT / "frontend/dist/assets/.route-test-outside.txt"
            try:
                link.symlink_to(secret)
                for client in (self.vision, self.proxy):
                    self.assertEqual(client.get("/assets/.route-test-outside.txt").status_code, 404)
            finally:
                link.unlink(missing_ok=True)

    def test_phone_camera_utility_remains_available(self):
        response = self.vision.get("/camera")
        self.assertEqual(response.status_code, 200)
        self.assertIn("getUserMedia", response.text)

    def test_landing_images_and_3d_module_are_self_hosted(self):
        for asset in ("landing-scene.js", "hero-bubble.js", "hero-bubble-capture.js", "cafeteria-routes.js", "vendor/canvas-ui-bubble.js", "vendor/three.module.min.js", "vendor/three.core.min.js",
                      "mascots/traycer-mascot.png", "cafeteria-preview.png"):
            with self.subTest(asset=asset):
                response = self.proxy.get(f"/assets/{asset}")
                self.assertEqual(response.status_code, 200)
                self.assertIn("javascript" if asset.endswith(".js") else "image/png",
                              response.headers["content-type"])

    def test_proxy_keeps_camera_and_api_requests_upstream(self):
        received = []

        class ResponseStream(httpx.AsyncByteStream):
            def __init__(self, path):
                self.body = json.dumps({"upstream": path}).encode()

            async def __aiter__(self):
                yield self.body

        async def upstream(request):
            received.append((request.method, request.url.path, await request.aread()))
            return httpx.Response(200, stream=ResponseStream(request.url.path),
                                  headers={"content-type": "application/json"})

        client = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        self.proxy_app.state.client = client
        for route in ("/camera", "/health", "/observations"):
            self.assertEqual(self.proxy.get(route).json(), {"upstream": route})
        self.assertEqual(self.proxy.post("/capture", json={"tray": 1}).status_code, 200)
        self.assertEqual([item[:2] for item in received],
                         [("GET", "/camera"), ("GET", "/health"),
                          ("GET", "/observations"), ("POST", "/capture")])
        self.assertIn(b'"tray":1', received[-1][2])
        import asyncio
        asyncio.run(client.aclose())


if __name__ == "__main__":
    unittest.main(verbosity=2)
