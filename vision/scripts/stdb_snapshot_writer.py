"""Grant/revoke the cached camera identity using the owner's logged-in SpacetimeDB CLI.

No bearer token is printed or passed to a subprocess. The public identity is read
from the cached token; SpacetimeDB verifies that token on actual upload calls.
"""
from __future__ import annotations
import argparse
import base64
import json
import os
import re
import shutil
import subprocess
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='https://maincloud.spacetimedb.com')
    parser.add_argument('--database', default='traycer-camera')
    parser.add_argument('--token-file', type=Path, default=Path(__file__).resolve().parent.parent / '.runtime/spacetimedb_cloud_token')
    parser.add_argument('--revoke', action='store_true')
    args = parser.parse_args()
    token = os.environ.get('SPACETIMEDB_TOKEN') or args.token_file.read_text().strip()
    payload = token.split('.')[1]
    identity = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4))).get('hex_identity', '')
    if not re.fullmatch('[a-fA-F0-9]{64}', identity):
        parser.error('camera token has no valid hex_identity; start the mirror once to cache its identity')
    cli = shutil.which('spacetime') or str(Path.home() / '.local/bin/spacetime')
    grant = {'id': 0, 'scheduled_at': {'Time': [0]}, 'identity': ['0x' + identity], 'enabled': not args.revoke}
    print(f"{'Revoking' if args.revoke else 'Granting'} snapshot writer {identity} in {args.database}")
    return subprocess.call([cli, 'call', args.database, 'set_snapshot_writer', json.dumps(grant),
                            '--server', args.url, '--no-config'])


if __name__ == '__main__':
    raise SystemExit(main())
