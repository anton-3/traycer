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


class CloudSnapshotEndpointTests(unittest.TestCase):
    """POST /insights summarizes the dashboard's SpacetimeDB snapshot, independent of the camera observer."""

    def setUp(self):
        from traycer_vision.server import app

        class Untouched:  # any use of the live observer by the cloud path is a bug
            def __getattr__(self, name):
                raise AssertionError(f"POST /insights touched observer.{name}")

        class Insights:
            def __init__(self):
                self.calls = []

            async def get(self, observations):
                self.calls.append(observations)
                return {"status": "ready", "summary": "From cloud.", "totals": waste_totals(observations)}

        self.insights = Insights()
        self.app = app
        self.svc = SimpleNamespace(cfg={}, observer=Untouched(), insights=self.insights)
        self.client = TestClient(app)  # No lifespan: no detector or camera starts.
        self.patch = patch.object(app.state, "svc", self.svc, create=True)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.client.close()

    def post(self, body):
        return self.client.post("/insights", json=body)

    @staticmethod
    def wire(*trays):
        return {"observations": [t.model_dump(mode="json") for t in trays]}

    def test_cloud_snapshot_is_summarized_without_the_observer(self):
        response = self.post(self.wire(tray("a", est_mass_g=100), tray("b", est_mass_g=40)))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["totals"]["grams"], 140)
        self.assertIn("no-store", response.headers["cache-control"])
        [received] = self.insights.calls
        self.assertTrue(all(isinstance(o, TrayObservation) for o in received), "captures are validated into models")
        self.assertEqual([o.id for o in received], ["a", "b"])

    def test_totals_are_recomputed_not_taken_from_the_browser(self):
        body = self.wire(tray("a", est_mass_g=100))
        body.update({"grams": 999999, "totals": {"grams": 999999}, "summary": "injected"})
        response = self.post(body)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["totals"]["grams"], 100)
        self.assertEqual(len(self.insights.calls), 1)

    def test_mixed_sources_preserve_provenance_and_dashboard_totals(self):
        body = self.wire(tray("live", est_mass_g=100), tray("recorded", est_mass_g=40),
                         tray("synthetic", "pending", est_mass_g=60),
                         tray("rejected", "rejected", est_mass_g=900))
        sources = ["live", "recorded", "synthetic", "synthetic"]
        for observation, source in zip(body["observations"], sources):
            observation["source"] = source
        response = self.post(body)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["totals"]["trays"], 3)
        self.assertEqual(result["totals"]["pending"], 1)
        self.assertEqual(result["totals"]["grams"], 200)
        [received] = self.insights.calls
        self.assertEqual([o.source for o in received], sources)

    def test_rejected_captures_do_not_count(self):
        response = self.post(self.wire(tray("a", est_mass_g=100), tray("x", status="rejected", est_mass_g=900)))
        self.assertEqual(response.json()["totals"]["grams"], 100)

    def test_empty_snapshot_and_exactly_the_limit_are_accepted(self):
        self.assertEqual(self.post({"observations": []}).status_code, 200)
        many = self.wire(*[tray(f"t{i}", est_mass_g=1) for i in range(1000)])
        response = self.post(many)
        self.assertEqual(response.status_code, 200, response.text[:200])
        self.assertEqual(len(self.insights.calls[-1]), 1000)

    def test_oversized_snapshot_is_rejected_before_insights_run(self):
        response = self.post(self.wire(*[tray(f"t{i}") for i in range(1001)]))
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.insights.calls, [])

    def test_malformed_bodies_are_422_and_never_reach_insights(self):
        good = tray("a", est_mass_g=10).model_dump(mode="json")
        bad_status = {**good, "status": "maybe"}
        bad_source = {**good, "source": "unknown"}
        bad_id = {k: v for k, v in good.items() if k != "id"}
        bad_bbox = {**good, "bbox": [0, 0, 1]}
        bad_food = {**good, "foods": [{"display": "rice"}]}
        bad_conf = {**good, "foods": [{**good["foods"][0], "conf": 2}]}
        for label, body in [
            ("missing observations", {}),
            ("null observations", {"observations": None}),
            ("not a list", {"observations": "rice"}),
            ("object instead of list", {"observations": {"a": good}}),
            ("scalar entry", {"observations": [1]}),
            ("bad status", {"observations": [bad_status]}),
            ("bad source", {"observations": [bad_source]}),
            ("missing id", {"observations": [bad_id]}),
            ("bad bbox", {"observations": [bad_bbox]}),
            ("bad food", {"observations": [bad_food]}),
            ("confidence out of range", {"observations": [bad_conf]}),
            ("one bad among good", {"observations": [good, bad_status]}),
        ]:
            response = self.post(body)
            self.assertEqual(response.status_code, 422, label)
        self.assertEqual(self.insights.calls, [], "invalid snapshots never reach Gemini")
        for raw in (b"not json", b"[]", b"null", b""):
            response = self.client.post("/insights", content=raw, headers={"content-type": "application/json"})
            self.assertEqual(response.status_code, 422, raw)

    def test_snapshot_does_not_mutate_server_state(self):
        before = dict(vars(self.svc))
        self.post(self.wire(tray("a", est_mass_g=100)))
        self.assertEqual(vars(self.svc).keys(), before.keys())
        self.assertIs(self.svc.insights, self.insights)
        self.assertIs(self.svc.observer, before["observer"], "observer object untouched and never read")

    def test_legacy_snapshot_without_review_metadata_is_accepted(self):
        o = tray("a", est_mass_g=10).model_dump(mode="json")
        for key in ("reviewed_by", "review_reason", "vlm"):
            o.pop(key, None)
        self.assertEqual(self.post({"observations": [o]}).status_code, 200)

    def test_get_still_reads_the_observer(self):
        class Observer:
            def list(self, limit):
                return [tray(est_mass_g=70)]
        self.svc.observer = Observer()
        response = self.client.get("/insights")
        self.assertEqual(response.json()["totals"]["grams"], 70)

    def test_post_works_when_the_camera_has_no_observations(self):
        class Empty:
            def list(self, limit):
                return []
        self.svc.observer = Empty()
        response = self.post(self.wire(tray("a", est_mass_g=55)))
        self.assertEqual(response.json()["totals"]["grams"], 55, "cloud data does not depend on camera captures")


if __name__ == "__main__":
    unittest.main(verbosity=2)
