"""Ring the owner once so they can try a call. Run after the agent restarted with call support."""
import asyncio
import json
import os
import time
from pathlib import Path

from dotenv import load_dotenv
from relaymessenger import Relay

ROOT = Path(__file__).resolve().parent


async def main():
    load_dotenv(ROOT / '.env')
    owner = json.loads((ROOT / '.runtime' / 'owner.json').read_text())
    if not (ROOT / '.runtime' / 'ready.json').exists():
        raise SystemExit('The agent is not connected; start agent.py first so it can join the call')
    relay = Relay(os.environ['RELAY_AGENT_TOKEN'], base_url=os.environ.get('RELAY_API_URL', 'https://api.relayapp.im'))
    me = await relay.me.retrieve()
    if not me['calls_enabled']:
        raise SystemExit('Calls are off for this agent')
    response = await relay.calls.create(owner['chat_id'], to=[owner['handle']],
                                        idempotency_key=f'call-owner-{int(time.time())}')
    call = response['call']
    print(json.dumps({'call_id': call['id'], 'status': call['status']}))


if __name__ == '__main__':
    asyncio.run(main())
