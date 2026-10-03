# Relay calls for the Gordon Ramsay agent

Date: 2026-10-03. Status: approved by the owner.

## Goal

People who text the Gordon Ramsay Relay agent can also call it. On a call the
agent hears the caller, answers in character with an OpenAI model, speaks with
an ElevenLabs voice, and shows the talking loop while it speaks and the
listening loop otherwise. Text chat keeps working unchanged.

## Decisions

- Brain on calls: OpenAI Responses API, model from `OPENAI_CALL_MODEL`,
  defaulting to `OPENAI_MODEL` (`gpt-4.1-mini`). A spoken reply must start in
  well under a second, so a non-reasoning model is the default.
- Voice: ElevenLabs `eleven_v4_turbo`, voice "George" (`JBFqnCBsd6RMkjVDRZzb`),
  overridable with `ELEVENLABS_VOICE_ID`. Low stability for expressiveness.
- Speech to text: ElevenLabs Scribe realtime (`ElevenLabsRealtimeSTTService`),
  the Relay cookbook default, so no third provider key is needed.
- Camera: `output/video/talking-loop.mp4` while the bot speaks,
  `output/video/listening-loop.mp4` otherwise. 720x1280 at 15 fps. Two
  looping ffmpeg readers produce raw RGB; a frame processor picks one per tick.
- Framework: Pipecat with `relaymessenger-pipecat` `RelayTransport`, pinned to
  the same versions as the Relay cookbook `elevenlabs-voice-agent` bot.

## Architecture

One process, `agent.py`, as today. It owns the single Agent WebSocket.

- `agent.py`: on `call.created` whose call status is `ringing`, spawn
  `asyncio.create_task(run_call(call_id))` directly from `on_event`, keep the
  task in a set, and still record the event in the inbox so replay is
  idempotent. The text inbox worker marks non-message events complete without
  action, as it does now. Never await call work inside `on_event`.
- `call.py` (new): `build(call_id, ...)` returns the transport and
  `PipelineWorker` for one call; `run_call(call_id)` runs it with
  `WorkerRunner(handle_sigint=False)`. `LoopCamera` is the frame processor.
  `CALL_PERSONA` is `persona.txt` plus a spoken-call addendum: one or two short
  sentences, no lists, emoji or markdown, you are on a voice or video call.
- `call_owner.py` (new): one-shot script that rings the owner's chat from
  `.runtime/owner.json` with an idempotency key, used once after the restart.

Pipeline order: `transport.input()`, STT, user aggregator, LLM, TTS,
`LoopCamera`, `transport.output()`, assistant aggregator. Sample rates: 16 kHz
in, 24 kHz out. `cancel_on_idle_timeout=False`.

Events: `on_first_participant_joined` adds a developer cue ("The caller just
picked up. Greet them.") and queues `LLMRunFrame`; `on_participant_left`
cancels the worker.

## Persona change

`persona.txt` currently ends with "Text replies only; do not claim to be
capable of voice or video calls." That sentence is replaced with a note that
the character can take Relay voice and video calls.

## Error handling

- A call task that raises is logged by type and status only (never bodies,
  which can carry keys), and the process keeps serving texts and other calls.
- ffmpeg readers are killed in a `finally` when the pipeline ends.
- If `eleven_v4_turbo` refuses the streaming connection, use Pipecat's HTTP
  ElevenLabs class with the same model, never a different model (Relay rule).

## Testing

- `build()` constructs offline with fake keys.
- Call routing: one task per ringing `call.created`, a redelivered event does
  not start a second task, `call.updated` and non-ringing statuses do nothing.
- `LoopCamera` selects the talking image after `BotStartedSpeakingFrame` and the
  listening image after `BotStoppedSpeakingFrame`.
- One spoken sentence with the exact TTS model before the call is wired.
- End to end: restart the agent, run `call_owner.py`, the owner answers.

## Out of scope

Reading the caller's camera, Rive, cloud deployment, tools during calls.
