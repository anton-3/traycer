# Traycer

## Repository layout

- [`frontend/`](frontend/README.md): main website, including the live camera page and future dashboard pages
- [`vision/`](vision/README.md): camera ingest, food detection, and HTTP/WebSocket APIs
- Root Python files: Relay chef agent and voice/video calls

## Run the website

```sh
python3 frontend/scripts/build.py
cd vision
uv sync
uv run python -m traycer_vision.server
```

Open http://localhost:8000. The website is served by the vision service and connects
to its camera and detection endpoints. Frontend sources and assets live in
`frontend/`; rebuild after editing and refresh the browser.

## Traycer Relay chef

**Gordon Ramsay** is a fictional AI chef character on Relay:
https://go.relayapp.im/@gordon_ramsay

The profile uses `output/imagegen/character-profile-final.png`. Its text
replies use the OpenAI Responses API with `gpt-4.1-mini` and the persona in
`persona.txt`. Credentials live in `.env`, excluded from Git. Change
`OPENAI_MODEL` to select another model available to your OpenAI project.

## Run

Install dependencies with `uv sync`, then run `uv run agent.py`. Only one
instance can run at a time. The active process keeps running while this
computer is awake and connected; it is not a cloud deployment.

To start in the background:

```sh
mkdir -p .runtime
nohup .venv/bin/python -u agent.py > .runtime/agent.log 2>&1 &
```

Read `.runtime/agent.log` to check connection and reply status. The PID is
in `.runtime/agent.pid`; stop that process before restarting. The owner
greeting is sent once, with its delivery state in `.runtime/owner.json`.

Tests: `.venv/bin/python -m unittest discover -v`.

## Calls

People can voice or video call Gordon from Relay. The same process answers:
`agent.py` spawns one Pipecat pipeline per ringing `call.created` event
(`call.py`). On a call the caller's speech goes through ElevenLabs Scribe,
OpenAI Responses answers with the persona plus spoken-call rules, and
ElevenLabs `eleven_v4_turbo` speaks it with the "George" voice. The agent's
camera shows `output/video/talking-loop.mp4` while it speaks and
`output/video/listening-loop.mp4` otherwise, 720x1280 at 15 fps, through two
looping ffmpeg readers, so `ffmpeg` must be on the PATH.

`OPENAI_CALL_MODEL` selects the brain on calls (default `OPENAI_MODEL`);
`ELEVENLABS_VOICE_ID` selects another voice. `eleven_v4_turbo` is not
accepted by ElevenLabs' text-to-speech WebSocket endpoint, so the HTTP
streaming service carries it.

Turn-taking: the caller is muted until the greeting has been heard in full,
interrupting Gordon takes two transcribed words (a burst of sound does not),
and a pause closes the caller's turn after at most 2 seconds of silence when
the end-of-turn model is unsure (`TURN_SILENCE_SECS` in `call.py`).

Every call writes a trace to `.runtime/agent.log`: `Call <id> ...` lines mark
who is speaking, what the caller said, and, every five seconds, the Relay
SDK's media summary (connection states, audio and video packets each way,
whether the caller's phone is receiving the agent's audio and video). Read it
with `grep "Call <id>" .runtime/agent.log` when a call is silent or black.
Relay's `call.ended` event stops an answer in progress, so a declined ring
does not leave a pipeline trying to join a room that is gone.

To ring the owner once after a restart: `.venv/bin/python call_owner.py`.
Only run it when the owner asked to be called; the agent never places calls
by itself.

## Behavior

Replies are brief, blunt, funny, and practical, with British chef phrasing
and occasional profanity. The character is identified as fictional AI in
its Contact Card and introduction. It never claims to be the real person.

Each chat has its own durable history. Incoming events are saved before
acknowledgement; prepared replies and stable send keys protect against
duplicates on retries. Group messages require a mention or addressing Gordon.

This version supports text chat and voice or video calls. Traycer camera
data, dashboard tools, and supplier search are not connected yet. The agent
does not read the caller's camera.

References: [Relay skill](/Users/aslanwang/.agents/skills/relay/SKILL.md),
[OpenAI Python SDK](https://developers.openai.com/api/docs/libraries).
