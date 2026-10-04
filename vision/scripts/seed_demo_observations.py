"""Generate 200 accepted observations; only --import writes to the camera database.

uv run python scripts/seed_demo_observations.py --dry-run
uv run python scripts/seed_demo_observations.py --import
Offline generation: --reference-json reference.json --dry-run
Credentials: SPACETIMEDB_TOKEN or --token-file (existing CLI token configuration accepted).
"""
from __future__ import annotations
import argparse
import json
import os
import shutil
import sys
import tomllib
from pathlib import Path
import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from traycer_vision.config import load_config
from traycer_vision.demo_seed import camera_reference, digest, generate, import_records


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true')
    mode.add_argument('--import', dest='do_import', action='store_true')
    parser.add_argument('--url', default='https://maincloud.spacetimedb.com')
    parser.add_argument('--database', default='traycer-camera')
    parser.add_argument('--reference-json', type=Path)
    parser.add_argument('--artifact-dir', type=Path, default=Path('/tmp/traycer-demo-seed'))
    parser.add_argument('--runtime-dir', type=Path, default=ROOT.parent / '.runtime/core-loop/camera-seed')
    parser.add_argument('--token-file', type=Path)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--batch')
    parser.add_argument('--concurrency', type=int, default=4)
    args = parser.parse_args()
    token = os.environ.get('SPACETIMEDB_TOKEN')
    if args.token_file:
        raw = args.token_file.read_text().strip()
        if raw.startswith('{'):
            raw = json.loads(raw).get('token')
        token = raw
    if not token:
        cli_config = Path.home() / '.config/spacetime/cli.toml'
        if cli_config.exists():
            token = tomllib.loads(cli_config.read_text()).get('spacetimedb_token')
    cfg = load_config(ROOT / 'config.yaml')
    if args.do_import and args.reference_json:
        parser.error('--import queries its own current camera reference; offline references are dry-run only')
    manifest_path = args.artifact_dir / 'manifest.json'
    if args.do_import and not manifest_path.exists() and (args.runtime_dir / 'manifest.json').exists():
        args.artifact_dir.mkdir(parents=True, exist_ok=True)
        for name in ('manifest.json', 'reference.json', 'observations.json'):
            shutil.copyfile(args.runtime_dir / name, args.artifact_dir / name)
    with httpx.Client(timeout=15) as client:
        # The saved manifest freezes reference and generated payloads for partial-import resume.
        if args.do_import and manifest_path.exists():
            manifest = json.loads(manifest_path.read_text())
            if manifest['database'] != args.database or manifest['url'] != args.url:
                raise ValueError('Saved batch target differs from requested database')
            records = json.loads((args.artifact_dir / 'observations.json').read_text())
            if digest(records) != manifest['record_hash']:
                raise ValueError('Saved observations do not match manifest')
            reference = json.loads((args.artifact_dir / 'reference.json').read_text())
            current = camera_reference(client, args.url, args.database, token)
            if int(current['service']['id']) != int(reference['service']['id']):
                raise ValueError('Lunch service changed; refusing to import old batch into another service')
        else:
            reference = json.loads(args.reference_json.read_text()) if args.reference_json else camera_reference(client, args.url, args.database, token)
            records = generate(reference, cfg, args.seed, args.batch)
            args.artifact_dir.mkdir(parents=True, exist_ok=True)
            manifest = {'version': 1, 'url': args.url, 'database': args.database, 'batch': records[0]['provenance']['batch'],
                        'seed': args.seed, 'count': 200, 'record_hash': digest(records), 'reference_hash': digest(reference),
                        'provenance': records[0]['provenance'], 'mode': 'generated'}
            for name, value in [('reference.json', reference), ('observations.json', records), ('manifest.json', manifest)]:
                (args.artifact_dir / name).write_text(json.dumps(value, indent=2) + '\n')
        if args.do_import:
            result = import_records(client, args.url, args.database, token, records, args.concurrency)
            manifest.update(result=result, mode='imported')
            manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
            args.runtime_dir.mkdir(parents=True, exist_ok=True)
            for name in ('manifest.json', 'reference.json', 'observations.json'):
                shutil.copyfile(args.artifact_dir / name, args.runtime_dir / name)
            print(json.dumps({k: v for k, v in result.items() if k != 'verified_ids'}))
        else:
            print(json.dumps({'mode': 'dry-run', 'count': len(records), 'batch': manifest['batch'], 'artifacts': str(args.artifact_dir)}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
