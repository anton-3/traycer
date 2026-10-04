"""Rebuild the SpacetimeDB `traycer` database from the vision service's journal.

    uv run python scripts/stdb_replay.py                     # .runtime/observations.jsonl -> http://127.0.0.1:3100
    uv run python scripts/stdb_replay.py --dry-run           # show what would be sent
    uv run python scripts/stdb_replay.py --journal path.jsonl --url ... --database ...

Use after `spacetime publish --delete-data always` wiped the rows. Services are recreated first, in journal
order (the last one ends open), then the latest revision of every observation is upserted; the reducer
accepts stamped service ids and ignores revisions it already has, so replaying twice is harmless. Quarantined
revisions are skipped. The journal itself is not modified.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.spacetime import DEFAULTS, _path, call_reducer, mint_token, read_journal  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--journal", default=str(_path(DEFAULTS["journal"])))
    ap.add_argument("--url", default=DEFAULTS["url"])
    ap.add_argument("--database", default=DEFAULTS["database"])
    ap.add_argument("--reducer", default=DEFAULTS["reducer"])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    journal = read_journal(Path(args.journal))
    if journal.bad_lines:
        print(f"skipped {journal.bad_lines} unreadable line(s)")
    services = {int(s["id"]): s for s in journal.services}  # keeps first-seen order, dedups repeats
    records = [(oid, rev, pj) for oid, (rev, pj) in journal.records.items()
               if journal.quarantined.get(oid) != rev]
    records.sort(key=lambda r: (json.loads(r[2]).get("service_id") or 0, json.loads(r[2]).get("ts_ms") or 0))
    print(f"{len(services)} service(s), {len(records)} observation(s) to replay from {args.journal}")
    if args.dry_run:
        for s in services.values():
            print(f"  start_service {s['id']} {s.get('name')!r}")
        for oid, rev, _ in records:
            print(f"  upsert {oid} rev {rev}")
        return 0

    client = httpx.Client(timeout=10.0)
    token = mint_token(client, args.url)
    failures = 0
    for s in services.values():
        r = call_reducer(client, args.url, args.database, "start_service", [int(s["id"]), str(s.get("name") or "Service")], token)
        print(f"start_service {s['id']} -> {r.status_code} {r.text[:120]!r}")
        failures += r.status_code // 100 != 2
    for oid, rev, pj in records:
        r = call_reducer(client, args.url, args.database, args.reducer, [pj], token)
        ok = r.status_code // 100 == 2
        failures += not ok
        print(f"upsert {oid} rev {rev} -> {r.status_code}{'' if ok else ' ' + r.text[:120]!r}")
    print("done" if not failures else f"done with {failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
