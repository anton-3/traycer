"""Relay calls for Gordon Ramsay: one Pipecat pipeline per call.

caller's voice -> ElevenLabs Scribe (speech to text) -> OpenAI Responses -> ElevenLabs
(text to speech, eleven_v4_turbo) -> caller, with the talking loop on camera while the
character speaks and the listening loop otherwise.

eleven_v4_turbo is refused by ElevenLabs' text-to-speech WebSocket endpoint
(HTTP 400 unsupported_model), so the HTTP streaming service carries the same model.
"""
import asyncio
import logging
import os
import shutil
from pathlib import Path

import aiohttp
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    CancelFrame,
    EndFrame,
    LLMRunFrame,
    OutputImageRawFrame,
    StartFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.services.elevenlabs.stt import ElevenLabsRealtimeSTTService
from pipecat.services.elevenlabs.tts import ElevenLabsHttpTTSService
from pipecat.services.openai.responses.llm import OpenAIResponsesHttpLLMService
from pipecat.workers.runner import WorkerRunner
from relaymessenger_pipecat import RelayParams, RelayTransport

ROOT = Path(__file__).resolve().parent
VIDEO = ROOT / 'output' / 'video'
TALKING = VIDEO / 'talking-loop.mp4'
LISTENING = VIDEO / 'listening-loop.mp4'
WIDTH, HEIGHT, FPS = 720, 1280, 15  # 9:16 fills a phone
TTS_MODEL = 'eleven_v4_turbo'
DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb'  # "George", a British premade voice on every plan
FFMPEG = os.environ.get('FFMPEG', shutil.which('ffmpeg') or 'ffmpeg')
LOG = logging.getLogger('gordon.call')

CALL_ADDENDUM = (
    'You are now on a live Relay voice or video call, and the caller hears you spoken '
    'aloud by a text-to-speech voice. Answer in one or two short spoken sentences. No '
    'lists, headings, emoji, markdown, stage directions or capitals for emphasis. Keep '
    'the fire and the humour in the words themselves. If the caller is silent, wait.'
)
# The cue joins the context as a developer message so the persona stays the one system
# instruction and the model greets in its own words.
GREETING_CUE = {'role': 'developer', 'content': 'The caller just picked up. Greet them.'}


def call_persona(persona):
    return persona.rstrip() + '\n\n' + CALL_ADDENDUM


def ringing_call_id(event):
    """The Call to answer for a ringing ``call.created`` event; otherwise None."""
    if event.get('event_type') != 'call.created':
        return None
    call = event.get('data', {}).get('call', {})
    if call.get('status') != 'ringing':
        return None
    return str(call['id'])


class CallAnswerer:
    """Starts one call task per ringing event and keeps the tasks alive.

    Never await call work inside ``on_event``: the SDK acknowledges the event when
    ``on_event`` returns, and the Call must be joined within the 32-second ring.
    """

    def __init__(self, run):
        self._run = run
        self._seen = set()
        self.tasks = set()

    def answer(self, event):
        call_id = ringing_call_id(event)
        if call_id is None or event['event_id'] in self._seen:
            return None
        self._seen.add(event['event_id'])
        task = asyncio.create_task(self._guarded(call_id))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    async def _guarded(self, call_id):
        LOG.info('Answering call_id=%s', call_id)
        try:
            await self._run(call_id)
            LOG.info('Call finished call_id=%s', call_id)
        except Exception as exc:
            # Do not log exception bodies: provider errors can contain keys.
            LOG.error('Call failed call_id=%s error=%s status=%s',
                      call_id, type(exc).__name__, getattr(exc, 'status_code', None))

    async def close(self):
        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)


class LoopCamera(FrameProcessor):
    """The agent's camera: the talking clip while it speaks, the listening clip otherwise.

    One ffmpeg per clip loops in real time as raw RGB with the sound dropped; each tick
    reads a frame from both so the clips stay in step and switching is instant.
    """

    def __init__(self, talking=TALKING, listening=LISTENING, width=WIDTH, height=HEIGHT, fps=FPS):
        super().__init__()
        self._files = (str(talking), str(listening))
        self._size = (width, height)
        self._fps = fps
        self.speaking = False
        self._task = None

    def observe(self, frame):
        """Track whether the character is speaking. Returns True when the state changed."""
        if isinstance(frame, BotStartedSpeakingFrame) and not self.speaking:
            self.speaking = True
            return True
        if isinstance(frame, BotStoppedSpeakingFrame) and self.speaking:
            self.speaking = False
            return True
        return False

    @property
    def active_clip(self):
        return self._files[0] if self.speaking else self._files[1]

    async def process_frame(self, frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        await self.push_frame(frame, direction)
        self.observe(frame)
        if isinstance(frame, StartFrame):
            self._task = self.create_task(self._play())
        elif isinstance(frame, (EndFrame, CancelFrame)) and self._task:
            await self.cancel_task(self._task)
            self._task = None

    async def _play(self):
        width, height = self._size
        frame_bytes = width * height * 3
        players = [await asyncio.create_subprocess_exec(
            FFMPEG, '-v', 'error', '-stream_loop', '-1', '-re', '-i', path, '-an',
            '-vf', f'scale={width}:{height},fps={self._fps}', '-pix_fmt', 'rgb24',
            '-f', 'rawvideo', '-', stdout=asyncio.subprocess.PIPE) for path in self._files]
        try:
            while True:
                talking, listening = [await p.stdout.readexactly(frame_bytes) for p in players]
                image = talking if self.speaking else listening
                await self.push_frame(OutputImageRawFrame(image=image, size=self._size, format='RGB'))
        except asyncio.IncompleteReadError:
            LOG.error('Camera clip ended unexpectedly; the call continues without video')
        finally:
            for p in players:
                if p.returncode is None:
                    p.kill()


def build(call_id, *, token, openai_key, elevenlabs_key, session, persona, model,
          voice=DEFAULT_VOICE, base_url='https://api.relayapp.im'):
    """The transport, pipeline worker and context for one Call. Nothing connects until the worker runs."""
    transport = RelayTransport(
        api_key=token,
        call_id=call_id,
        base_url=base_url,
        params=RelayParams(
            audio_in_enabled=True, audio_out_enabled=True,
            video_out_enabled=True, video_out_is_live=True,
            video_out_width=WIDTH, video_out_height=HEIGHT, video_out_framerate=FPS,
        ),
    )
    stt = ElevenLabsRealtimeSTTService(api_key=elevenlabs_key)
    llm = OpenAIResponsesHttpLLMService(
        api_key=openai_key,
        settings=OpenAIResponsesHttpLLMService.Settings(
            model=model,
            system_instruction=call_persona(persona),
        ),
    )
    tts = ElevenLabsHttpTTSService(
        api_key=elevenlabs_key,
        aiohttp_session=session,
        settings=ElevenLabsHttpTTSService.Settings(
            voice=voice,
            model=TTS_MODEL,
            stability=0.3,
            similarity_boost=0.75,
            style=0.0,
            use_speaker_boost=True,
            speed=1.1,
        ),
    )
    context = LLMContext()
    aggregators = LLMContextAggregatorPair(
        context, user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()))
    worker = PipelineWorker(
        Pipeline([transport.input(), stt, aggregators.user(), llm, tts, LoopCamera(),
                  transport.output(), aggregators.assistant()]),
        params=PipelineParams(audio_in_sample_rate=16_000, audio_out_sample_rate=24_000),
        cancel_on_idle_timeout=False,
    )

    @transport.event_handler('on_first_participant_joined')
    async def on_first_participant_joined(transport, participant_id):
        context.add_message(GREETING_CUE)
        await worker.queue_frame(LLMRunFrame())

    @transport.event_handler('on_participant_left')
    async def on_participant_left(transport, participant_id, reason):
        LOG.info('Call ended call_id=%s reason=%s', call_id, reason)
        await worker.cancel()

    return transport, worker, context


async def run_call(call_id, *, token, openai_key, elevenlabs_key, persona, model,
                   voice=DEFAULT_VOICE, base_url='https://api.relayapp.im'):
    async with aiohttp.ClientSession() as session:
        _, worker, _ = build(call_id, token=token, openai_key=openai_key,
                             elevenlabs_key=elevenlabs_key, session=session, persona=persona,
                             model=model, voice=voice, base_url=base_url)
        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(worker)
        await runner.run()
