"""Post sample observations to the SpacetimeDB module through the same HTTP path the mirror uses.

    uv run python scripts/stdb_smoke.py                       # insert -> vlm -> reject, checks totals after each
    uv run python scripts/stdb_smoke.py --mode insert         # one step only (insert | vlm | reject | bad | badargs)
    uv run python scripts/stdb_smoke.py --url http://127.0.0.1:3100 --database traycer samples/observation.json

samples/observation.json holds {"insert": payload, "vlm": payload, "reject": payload, "bad": payload,
"expected": {step: {...}}}. Exit status 1 if an expected number does not match.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.spacetime import DEFAULTS, call_reducer, mint_token, sql  # noqa: E402

STEPS = ("insert", "vlm", "reject")


def totals(client: httpx.Client, url: str, db: str, token: str | None, service_id: int, oid: str) -> dict:
    food = sql(client, url, db, f"SELECT * FROM food_total WHERE service_id = {service_id}", token)
    service = sql(client, url, db, f"SELECT * FROM service_total WHERE service_id = {service_id}", token)
    items = sql(client, url, db, f"SELECT COUNT(*) AS n FROM food_item WHERE observation_id = '{oid}'", token)
    obs = sql(client, url, db, f"SELECT rev, status, foods_method FROM tray_observation WHERE id = '{oid}'", token)
    return {
        "food_total": {str(r.get("food")): r for r in food},
        "service_total": service[0] if service else None,
        "food_item_count": int(next(iter(items[0].values()))) if items else 0,
        "observation": obs[0] if obs else None,
    }


def close(a: float, b: float, tol: float = 1e-6) -> bool:
    return abs(float(a) - float(b)) <= tol


def check(step: str, got: dict, expected: dict) -> list[str]:
    """expected[step] = {"food_total": {food: {col: value}}, "service_total": {col: value}, "food_item_count": n}"""
    problems: list[str] = []
    exp = expected.get(step) or {}
    for food, cols in (exp.get("food_total") or {}).items():
        row = got["food_total"].get(food)
        if cols is None:
            if row is not None:
                problems.append(f"{step}: food_total[{food}] should be absent")
            continue
        if row is None:
            problems.append(f"{step}: food_total[{food}] missing")
            continue
        for col, val in cols.items():
            if not close(row.get(col, float("nan")), val):
                problems.append(f"{step}: food_total[{food}].{col} = {row.get(col)} expected {val}")
    for col, val in (exp.get("service_total") or {}).items():
        row = got["service_total"] or {}
        if not close(row.get(col, float("nan")), val):
            problems.append(f"{step}: service_total.{col} = {row.get(col)} expected {val}")
    if "food_item_count" in exp and got["food_item_count"] != exp["food_item_count"]:
        problems.append(f"{step}: food_item count {got['food_item_count']} expected {exp['food_item_count']}")
    return problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("fixture", nargs="?", default=str(ROOT / "samples" / "observation.json"))
    ap.add_argument("--mode", default="all", choices=("all", "insert", "vlm", "reject", "bad", "badargs"))
    ap.add_argument("--url", default=DEFAULTS["url"])
    ap.add_argument("--database", default=DEFAULTS["database"])
    ap.add_argument("--reducer", default=DEFAULTS["reducer"])
    ap.add_argument("--anonymous", action="store_true", help="no Authorization header")
    args = ap.parse_args()

    fixture = json.loads(Path(args.fixture).read_text(encoding="utf-8"))
    client = httpx.Client(timeout=10.0)
    token = None if args.anonymous else mint_token(client, args.url)
    if args.mode == "badargs":
        r = client.post(f"{args.url}/v1/database/{args.database}/call/{args.reducer}",
                        content=json.dumps({"obsJson": "x"}), headers={"Content-Type": "application/json"})
        print(f"badargs -> {r.status_code} {r.text[:200]!r}")
        return 0
    steps = list(STEPS) if args.mode == "all" else [args.mode]
    problems: list[str] = []
    for step in steps:
        payload = fixture[step]
        r = call_reducer(client, args.url, args.database, args.reducer,
                         [json.dumps(payload, separators=(",", ":"))], token)
        print(f"{step:7s} -> HTTP {r.status_code} {r.text[:200]!r}")
        if step == "bad":
            continue
        got = totals(client, args.url, args.database, token, int(payload.get("service_id") or 0), str(payload["id"]))
        print(json.dumps(got, indent=1, default=str))
        problems += check(step, got, fixture.get("expected") or {})
    for p in problems:
        print("MISMATCH:", p)
    print("PASS" if not problems else f"FAIL ({len(problems)} mismatch(es))")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
