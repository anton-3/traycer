"""Ring the owner once so they can try a call. Run after the agent restarted with call support.

Usage: call_owner.py <character>
"""
import asyncio
import json
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from relaymessenger import Relay

from characters import CHARACTERS

ROOT = Path(__file__).resolve().parent


async def main(character):
    load_dotenv(ROOT / '.env')
    if character.calls is None:
        raise SystemExit(f'{character.name} does not take calls')
    owner = json.loads((character.runtime / 'owner.json').read_text())
    if not (character.runtime / 'ready.json').exists():
        raise SystemExit('The agent is not connected; start agent.py first so it can join the call')
    relay = Relay(os.environ[character.token_env], base_url=os.environ.get('RELAY_API_URL', 'https://api.relayapp.im'))
    me = await relay.me.retrieve()
    if not me['calls_enabled']:
        raise SystemExit('Calls are off for this agent')
    response = await relay.calls.create(owner['chat_id'], to=[owner['handle']],
                                        idempotency_key=f'call-owner-{int(time.time())}')
    call = response['call']
    print(json.dumps({'call_id': call['id'], 'status': call['status']}))


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in CHARACTERS:
        raise SystemExit(f'Usage: call_owner.py <{"|".join(CHARACTERS)}>')
    asyncio.run(main(CHARACTERS[sys.argv[1]]))
