"""A Traycer character's Relay runtime: texts and calls. Credentials stay in the project .env.

Usage: agent.py <character>, one process per character (see characters.py).
"""
import asyncio
import contextlib
import dataclasses
import fcntl
import json
import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from openai import AsyncOpenAI
from relaymessenger import Relay
from relaymessenger.errors import RelayAPIError
from relaymessenger.websocket import run_websocket

from agent_state import StateStore, inbound_text
from call import CallAnswerer, run_call
from characters import CHARACTERS
from core_loop.tools import Dispatcher

ROOT = Path(__file__).resolve().parent
LOG = logging.getLogger('traycer.agent')


async def model_reply(client, model, persona, text, history=(), dispatcher=None):
    inputs = [*history, {'role': 'user', 'content': text}]
    for _ in range(6):
        response = await client.responses.create(
            model=model, instructions=persona + ('\n'+dispatcher.instructions() if dispatcher else ''), input=inputs,
            tools=dispatcher.response_tools() if dispatcher else [], max_output_tokens=1400, store=False,
        )
        calls = [item for item in response.output if item.type == 'function_call']
        if not calls:
            reply = response.output_text.strip()
            if not reply: raise RuntimeError('Model returned no text')
            return reply
        inputs.extend(response.output)
        for item in calls:
            result = await dispatcher.dispatch(item.name, json.loads(item.arguments))
            inputs.append({'type':'function_call_output','call_id':item.call_id,'output':json.dumps(result)})
    raise RuntimeError('Tool turn limit reached')


def api_status(exc):
    return getattr(exc, 'status_code', None) or getattr(exc, 'status', None)


async def send_hello(relay, reply_to, state, me, character):
    owner_file = character.runtime / 'owner.json'
    if owner_file.exists():
        return
    owners = me.get('owner_people', [])
    if not owners:
        LOG.warning('No owner is available for a greeting')
        return
    owner = owners[0]['handle']
    hello_id = f"hello-{me['handle']}"
    hello = state.reply(hello_id)
    if hello is None:
        hello = await reply_to(character.greeting)
        state.prepare(hello_id, '__greeting__', character.greeting, hello)
    try:
        sent = await relay.messages.create(
            to=[owner],
            message={'parts': [{'type': 'text', 'value': hello}], 'idempotency_key': hello_id},
        )
    except RelayAPIError as exc:
        if exc.status != 409 or exc.code != 1005:
            raise
        # Relay has already used this greeting key. Do not send a duplicate with a new key.
        owner_file.write_text(json.dumps({'handle': owner, 'greeting_status': 'prior-key-conflict',
                                         'idempotency_key': hello_id}))
        LOG.info('Owner greeting key already used; continuing without another greeting')
        return
    owner_file.write_text(json.dumps({'handle': owner, 'chat_id': sent['chat_id']}))
    LOG.info('Owner greeting sent chat_id=%s', sent['chat_id'])


async def main(character):
    load_dotenv(ROOT / '.env')
    required = ['OPENAI_API_KEY', character.token_env]
    if character.calls:
        required.append('ELEVENLABS_API_KEY')
    for key in required:
        if not os.environ.get(key):
            raise RuntimeError(f'Missing {key} in .env')
    runtime = character.runtime
    runtime.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = (runtime / 'agent.lock').open('w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit(f'{character.name} is already running')
    (runtime / 'agent.pid').write_text(str(os.getpid()))
    token = os.environ[character.token_env]
    persona = character.persona()
    dispatcher = Dispatcher(character.key)
    origin = os.environ.get('RELAY_API_URL', 'https://api.relayapp.im')
    # Keep the credential bound to the production origin used at provisioning.
    if origin != 'https://api.relayapp.im':
        raise RuntimeError('Unexpected Relay API origin')
    relay = Relay(token, base_url=origin)
    client = AsyncOpenAI(timeout=45.0, max_retries=2)
    state = StateStore(runtime / 'state.sqlite')
    me = await relay.me.retrieve()
    if me['handle'] != character.handle:
        raise RuntimeError('The Relay token belongs to a different agent')
    if (await relay.webhook_subscriptions.list())['subscriptions']:
        raise RuntimeError('This agent has webhooks; WebSocket delivery is unavailable')
    model = os.environ.get('OPENAI_MODEL', 'gpt-4.1-mini')
    call_model = os.environ.get('OPENAI_CALL_MODEL') or model
    LOG.info('Authenticated handle=%s model=%s call_model=%s calls_enabled=%s takes_calls=%s',
             me['handle'], model, call_model, me.get('calls_enabled'), bool(character.calls))
    wake = asyncio.Event()

    async def reply_to(text, history=()):
        return await model_reply(client, model, persona, text, history, dispatcher)

    async def answer_call(call_id, ended):
        profile = character.calls
        if profile is None:
            # Ending a Call while it rings declines it, so the caller is not left ringing out.
            await relay.calls.end(call_id)
            LOG.info('Declined call_id=%s: %s does not take calls', call_id, character.name)
            return
        voice = os.environ.get(character.voice_env)
        if voice:
            profile = dataclasses.replace(profile, voice=voice)
        await run_call(call_id, token=token, openai_key=os.environ['OPENAI_API_KEY'],
                       elevenlabs_key=os.environ['ELEVENLABS_API_KEY'], persona=persona,
                       model=call_model, profile=profile, base_url=origin, ended=ended, dispatcher=dispatcher)

    answerer = CallAnswerer(answer_call)

    async def on_event(event, context):
        state.accept(event)  # Commit before returning and letting the SDK ACK.
        LOG.info('Event accepted id=%s type=%s', event['event_id'], event['event_type'])
        answerer.answer(event)  # Joins a ringing call as its own task, stops it on call.ended; never awaited here.
        wake.set()

    async def on_full_sync(context):
        # Preserve a complete canonical snapshot before completing a full sync.
        snapshot = []
        cursor = None
        while True:
            page = await relay.chats.list_chats(cursor=cursor, limit=100)
            for chat in page['chats']:
                messages = []
                message_cursor = None
                while True:
                    batch = await relay.chats.messages.list(
                        chat['id'], cursor=message_cursor, limit=100, order='asc')
                    messages.extend(batch['messages'])
                    message_cursor = batch.get('next_cursor')
                    if not message_cursor:
                        break
                snapshot.append({'chat': chat, 'messages': messages})
            cursor = page.get('next_cursor')
            if not cursor:
                break
        # SQLite commit is atomic; no partial snapshot can be observed.
        with state.db:
            state.db.execute('CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, data TEXT)')
            state.db.execute('INSERT OR REPLACE INTO snapshot VALUES(1,?)', (json.dumps(snapshot),))
        LOG.info('Canonical full sync saved chats=%d', len(snapshot))

    async def work():
        while True:
            events = state.pending()
            if not events:
                wake.clear()
                await wake.wait()
                continue
            event = events[0]
            event_id = event['event_id']
            try:
                text = inbound_text(event.get('data', {}), me['handle'], character.aliases) if event['event_type'] == 'message.received' else None
                if text:
                    chat_id = event['data']['chat']['id']
                    await relay.chats.start_typing(chat_id)
                    try:
                        reply = state.reply(event_id)
                        if reply is None:
                            reply = await reply_to(text, state.history(chat_id))
                            state.prepare(event_id, chat_id, text, reply)
                        try:
                            await relay.chats.messages.send(chat_id, {'message': {
                                'parts': [{'type': 'text', 'value': reply}],
                                'idempotency_key': f'reply-{event_id}',
                            }})
                            LOG.info('Reply sent event_id=%s chat_id=%s', event_id, chat_id)
                        except RelayAPIError as exc:
                            if exc.status != 409 or exc.code != 1005:
                                raise
                            # Another instance of this character already answered this message with
                            # different words. Retrying can never succeed and would block every later
                            # message, so the event is finished here.
                            LOG.warning('Reply already sent by another instance event_id=%s chat_id=%s',
                                        event_id, chat_id)
                    finally:
                        with contextlib.suppress(Exception):
                            await relay.chats.stop_typing(chat_id)
                state.complete(event_id)
            except Exception as exc:
                # Do not log exception bodies: authentication errors can contain keys.
                LOG.error('Reply failed event_id=%s error=%s status=%s',
                          event_id, type(exc).__name__, api_status(exc))
                await asyncio.sleep(10)

    def on_ready(frame):
        (runtime / 'ready.json').write_text(json.dumps({
            'handle': me['handle'], 'pid': os.getpid(), 'connected': True,
        }))
        LOG.info('WebSocket ready: %s is receiving events', character.name)

    def on_error(exc):
        LOG.warning('WebSocket error=%s', type(exc).__name__)

    worker = asyncio.create_task(work())
    wake.set()
    try:
        try:
            await send_hello(relay, reply_to, state, me, character)
        except Exception as exc:
            LOG.warning('Optional greeting failed error=%s status=%s; starting event delivery',
                        type(exc).__name__, api_status(exc))
        await run_websocket(origin, token, on_event=on_event,
                            on_full_sync=on_full_sync, on_ready=on_ready, on_error=on_error)
    finally:
        worker.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await worker
        await answerer.close()
        await client.close()
        state.close()
        (runtime / 'ready.json').unlink(missing_ok=True)
        lock.close()


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in CHARACTERS:
        raise SystemExit(f'Usage: agent.py <{"|".join(CHARACTERS)}>')
    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    from loguru import logger as pipecat_logger  # Pipecat logs through loguru at DEBUG by default
    pipecat_logger.remove()
    pipecat_logger.add(sys.stderr, level=os.environ.get('PIPECAT_LOG_LEVEL', 'INFO'))
    logging.getLogger('httpx').setLevel(logging.WARNING)
    logging.getLogger('httpx2').setLevel(logging.WARNING)
    logging.getLogger('openai').setLevel(logging.WARNING)
    # aiortc decodes the caller's camera even though the pipeline never reads it, and warns per
    # undecodable packet. Only that is noise: a sender that dies warns through aiortc too.
    for handler in logging.getLogger().handlers:
        handler.addFilter(lambda record: not (record.name == 'aiortc.codecs.h264' and record.levelno < logging.ERROR))
    # aioice says at INFO which candidate pair carries a call and when consent to send expires,
    # which CallMonitor's summary does not show.
    logging.getLogger('aioice').setLevel(os.environ.get('AIOICE_LOG_LEVEL', 'INFO'))
    try:
        asyncio.run(main(CHARACTERS[sys.argv[1]]))
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        LOG.error('Agent stopped error=%s status=%s', type(exc).__name__, api_status(exc))
        raise SystemExit(1)
