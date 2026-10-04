"""Gemini insights contract checks, with no network or camera required."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from traycer_vision.insights import GeminiInsights, waste_totals
from traycer_vision.schema import FoodItem, TrayObservation


def tray(oid="a", status="accepted", **food_fields):
    foods = [FoodItem(cls="rice", display="rice", conf=.8, bbox=[0, 0, 1, 1],
                      area_frac=.3, **food_fields)] if food_fields else []
    return TrayObservation(id=oid, frame_id=1, bbox=[0, 0, 1, 1], status=status, foods=foods,
                           snapshot_path="/private/camera.jpg")


class InsightsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.env = patch.dict(os.environ, {"GEMINI_API_KEY": "test-private-key"})
        self.env.start()
        self.dotenv = patch("traycer_vision.insights.load_dotenv")
        self.dotenv.start()
        self.calls = []

        async def respond(request):
            self.calls.append(request)
            await asyncio.sleep(0)
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
                "parts": [{"text": json.dumps({"summary": "Rice accounts for the leftovers in this service."})}]}}]})

        self.client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
        self.service = GeminiInsights({}, client=self.client)

    async def asyncTearDown(self):
        await self.client.aclose()
        self.env.stop()
        self.dotenv.stop()

    def test_dashboard_counting_and_fallbacks(self):
        observations = [tray(est_mass_g=100), tray("b", "pending", leftover_level="most"),
                        tray("c", "rejected", est_mass_g=999), tray("d"),
                        tray("e", est_mass_g=-10)]
        totals = waste_totals(observations)
        self.assertEqual(totals["trays"], 4)
        self.assertEqual(totals["pending"], 1)
        self.assertEqual(totals["grams"], 208)
        self.assertEqual(totals["per_tray_g"], 52)
        self.assertEqual(totals["foods"], [{"name": "rice", "grams": 208}])

    async def test_totals_only_and_cached_concurrent_requests(self):
        observations = [tray(est_mass_g=100)]
        a, b = await asyncio.gather(self.service.get(observations), self.service.get(observations))
        self.assertEqual(a, b)
        self.assertEqual(a["status"], "ready")
        self.assertEqual(a["refresh_after"], 15, "default cooldown supports live batches")
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(await self.service.get(observations), a)
        body = json.loads(self.calls[0].content)
        self.assertEqual(json.loads(body["contents"][0]["parts"][0]["text"]), a["totals"])
        self.assertNotIn("camera.jpg", self.calls[0].content.decode())
        self.assertNotIn("test-private-key", json.dumps(a))
        self.assertNotIn("key=", str(self.calls[0].url))

    async def test_changed_totals_wait_then_regenerate(self):
        await self.service.get([tray(est_mass_g=100)])
        waiting = await self.service.get([tray(est_mass_g=200)])
        self.assertEqual(waiting["status"], "waiting")
        self.assertLessEqual(waiting["retry_after"], 15)
        self.assertNotIn("summary", waiting, "never label an old summary as current")
        self.assertEqual(waiting["totals"]["grams"], 200)
        self.service.next_call = 0
        self.assertEqual((await self.service.get([tray(est_mass_g=200)]))["status"], "ready")
        self.assertEqual(len(self.calls), 2)

    async def test_empty_and_missing_key_skip_gemini(self):
        self.assertEqual((await self.service.get([]))["status"], "empty")
        self.assertEqual((await self.service.get([tray("x", "rejected", est_mass_g=999)]))["status"], "empty")
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            self.assertEqual((await self.service.get([tray(est_mass_g=100)]))["status"], "unavailable")
        self.assertEqual(self.calls, [])

    async def test_zero_waste_return_is_valid(self):
        result = await self.service.get([tray()])
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["totals"]["grams"], 0)

    async def test_failure_is_bounded_and_does_not_expose_provider_message(self):
        for response in [httpx.Response(429, text="private-provider-error"),
                         httpx.Response(200, json={"candidates": []}),
                         httpx.Response(200, json={"candidates": [{"finishReason": "MAX_TOKENS"}]}),
                         httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
                             "parts": [{"text": json.dumps({"summary": "x" * 401})}]}}]})]:
            with self.subTest(status=response.status_code):
                async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: response)) as client:
                    service = GeminiInsights({}, client=client)
                    result = await service.get([tray(est_mass_g=100)])
                    self.assertEqual(result["status"], "unavailable")
                    self.assertNotIn("private-provider-error", json.dumps(result))
                    self.assertEqual((await service.get([tray(est_mass_g=100)]))["status"], "waiting")

    async def test_timeout(self):
        def timeout(request):
            raise httpx.ReadTimeout("provider timeout", request=request)
        async with httpx.AsyncClient(transport=httpx.MockTransport(timeout)) as client:
            result = await GeminiInsights({}, client=client).get([tray(est_mass_g=100)])
            self.assertEqual(result["status"], "unavailable")


class EndpointTests(unittest.TestCase):
    def test_endpoint_uses_observer_not_browser_supplied_totals(self):
        from traycer_vision.server import app
        class Observer:
            def list(self, limit):
                self.limit = limit
                return [tray(est_mass_g=100)]
        class Insights:
            async def get(self, observations):
                return {"status": "ready", "summary": "Actual totals.", "totals": waste_totals(observations)}
        observer = Observer()
        svc = SimpleNamespace(cfg={}, observer=observer, insights=Insights())
        client = TestClient(app)  # No lifespan: no detector or camera starts.
        try:
            with patch.object(app.state, "svc", svc, create=True):
                response = client.get("/insights?grams=999999")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["totals"]["grams"], 100)
            self.assertEqual(observer.limit, 1000)
            self.assertIn("no-store", response.headers["cache-control"])
        finally:
            client.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
