"""Relay calls for a Traycer character: one Pipecat pipeline per call.

caller's voice -> ElevenLabs Scribe (speech to text) -> OpenAI Responses -> ElevenLabs
(text to speech, eleven_v4_turbo) -> caller, with the talking loop on camera while the
character speaks and the listening loop otherwise.

eleven_v4_turbo is refused by ElevenLabs' text-to-speech WebSocket endpoint
(HTTP 400 unsupported_model), so the HTTP streaming service carries the same model.
"""
import asyncio
import contextlib
import logging
import os
import shutil

import aioice
import aiohttp
import aiortc.codecs.opus
import aiortc.rtcicetransport
import av
from pipecat.audio.turn.smart_turn.base_smart_turn import SmartTurnParams
from pipecat.audio.turn.smart_turn.local_smart_turn_v3 import LocalSmartTurnAnalyzerV3
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    CancelFrame,
    EndFrame,
    ErrorFrame,
    InterimTranscriptionFrame,
    LLMFullResponseEndFrame,
    LLMFullResponseStartFrame,
    LLMRunFrame,
    OutputImageRawFrame,
    StartFrame,
    TranscriptionFrame,
    TTSStartedFrame,
    TTSStoppedFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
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
from pipecat.turns.user_mute.mute_until_first_bot_complete_user_mute_strategy import (
    MuteUntilFirstBotCompleteUserMuteStrategy,
)
from pipecat.turns.user_start.min_words_user_turn_start_strategy import MinWordsUserTurnStartStrategy
from pipecat.turns.user_stop.turn_analyzer_user_turn_stop_strategy import TurnAnalyzerUserTurnStopStrategy
from pipecat.turns.user_turn_strategies import UserTurnStrategies
from pipecat.workers.runner import WorkerRunner
from relaymessenger_pipecat import RelayParams, RelayTransport

WIDTH, HEIGHT, FPS = 720, 1280, 15  # 9:16 fills a phone
TTS_MODEL = 'eleven_v4_turbo'
# When the end-of-turn model keeps judging a pause as mid-sentence, the turn closes after
# this much silence anyway. Pipecat's default of 3 s left the caller waiting 8 s for a
# recipe (call 01a10349, 2026-10-03).
TURN_SILENCE_SECS = 2.0
FFMPEG = os.environ.get('FFMPEG', shutil.which('ffmpeg') or 'ffmpeg')
LOG = logging.getLogger('traycer.call')


class RelayOnlyIce(aioice.Connection):
    """A call's ICE agent with no direct path: when it has a TURN server, media goes through it.

    aioice checks its host socket and its TURN allocation against Relay's media server
    and nominates whichever answers first. The direct path answers the check and then
    carries nothing out: the caller gets a black, silent call, consent to send expires
    30 s later and the SDK does not replace a closed peer (Lebron's call 01a104e5-25d4
    and Gordon's 01a10325, 2026-10-03; every call that nominated the TURN path worked).
    aiortc has no iceTransportPolicy, and aioice's relay policy still checks from host
    sockets, so the agent gets no host address to bind. Without a TURN server the
    direct path is all there is and it stays.
    """

    def __init__(self, *args, **kwargs):
        if kwargs.get('turn_server'):
            kwargs.update(use_ipv4=False, use_ipv6=False)
        super().__init__(*args, **kwargs)


# aiortc builds every peer's ICE agent from this name and takes no other hook for it.
aiortc.rtcicetransport.Connection = RelayOnlyIce

_decode_opus = aiortc.codecs.opus.OpusDecoder.decode


def decode_caller_audio(decoder, encoded_frame):
    """Decode one packet of the caller's voice without letting a bad packet end the call's hearing.

    A phone sometimes sends an audio packet with no payload. libopus reads an empty packet as the
    end of the stream, so the next real packet raised EOFError, which killed aiortc's decoder
    thread: the character heard nothing for the rest of the call and never greeted, because the
    greeting waits for the caller's first audio (Lebron's calls 01a10732-0ee8 and 01a1072c-6bde
    and Gordon's 01a1072e-9157, 2026-10-04). Empty packets are skipped, and a decoder that
    fails anyway is rebuilt so one bad packet costs 20 ms of audio, not the call.
    """
    if not encoded_frame.data:
        return []
    try:
        return _decode_opus(decoder, encoded_frame)
    except av.error.FFmpegError as exc:
        LOG.warning('Caller audio packet dropped error=%s; decoder rebuilt', type(exc).__name__)
        aiortc.codecs.opus.OpusDecoder.__init__(decoder)
        return []


# aiortc builds one OpusDecoder per call inside its decoder thread and takes no other hook for it.
aiortc.codecs.opus.OpusDecoder.decode = decode_caller_audio

CALL_ADDENDUM = (
    'You are now on a live Relay voice or video call, and the caller hears you spoken '
    'aloud by a text-to-speech voice. Answer in one or two short spoken sentences. No '
    'lists, headings, emoji, markdown, stage directions or capitals for emphasis. Keep '
    'your personality in the words themselves. If the caller is silent, wait.'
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


def ended_call_id(event):
    """The Call a ``call.ended`` event is about; otherwise None."""
    if event.get('event_type') != 'call.ended':
        return None
    call = event.get('data', {}).get('call', {})
    return str(call['id']) if call.get('id') is not None else None


class CallAnswerer:
    """Starts one call task per ringing event and keeps the tasks alive.

    Never await call work inside ``on_event``: the SDK acknowledges the event when
    ``on_event`` returns, and the Call must be joined within the 32-second ring.

    ``run(call_id, ended)`` receives an event that is set when Relay reports the
    Call ended, so an answer in progress for a Call that was declined or cancelled
    stops at once instead of trying to join a room that no longer exists.
    """

    def __init__(self, run):
        self._run = run
        self._seen = set()
        self._ended = {}
        self.tasks = set()

    def answer(self, event):
        if event['event_id'] in self._seen:
            return None
        self._seen.add(event['event_id'])
        ended_id = ended_call_id(event)
        if ended_id is not None:
            ended = self._ended.get(ended_id)
            if ended is not None:
                ended.set()
            return None
        call_id = ringing_call_id(event)
        if call_id is None:
            return None
        ended = self._ended.setdefault(call_id, asyncio.Event())
        task = asyncio.create_task(self._guarded(call_id, ended))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    async def _guarded(self, call_id, ended):
        LOG.info('Answering call_id=%s', call_id)
        try:
            await self._run(call_id, ended)
            LOG.info('Call finished call_id=%s', call_id)
        except Exception as exc:
            # Do not log exception bodies: provider errors can contain keys.
            LOG.error('Call failed call_id=%s error=%s status=%s',
                      call_id, type(exc).__name__, getattr(exc, 'status_code', None))
        finally:
            self._ended.pop(call_id, None)

    async def close(self):
        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)


class CallTrace(FrameProcessor):
    """One INFO line per call milestone, so a call can be audited from agent.log.

    Transcripts are the caller's words and are logged in full; model output is not,
    only its timing, since the voice carries it to the caller anyway.
    """

    TRACED = {
        UserStartedSpeakingFrame: 'caller started speaking',
        UserStoppedSpeakingFrame: 'caller stopped speaking',
        LLMFullResponseStartFrame: 'model started replying',
        LLMFullResponseEndFrame: 'model finished replying',
        TTSStartedFrame: 'voice started',
        TTSStoppedFrame: 'voice stopped',
        BotStartedSpeakingFrame: 'character audible',
        BotStoppedSpeakingFrame: 'character silent',
    }

    def __init__(self, call_id):
        super().__init__()
        self._call_id = call_id

    def describe(self, frame):
        if isinstance(frame, TranscriptionFrame):
            return f'heard: {frame.text!r}'
        if isinstance(frame, ErrorFrame):
            return f'error: {type(frame).__name__}'  # never the body; provider errors can carry keys
        if isinstance(frame, InterimTranscriptionFrame):
            return None
        for kind, label in self.TRACED.items():
            if isinstance(frame, kind):
                return label
        return None

    async def process_frame(self, frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        line = self.describe(frame)
        if line:
            LOG.info('Call %s %s', self._call_id, line)
        await self.push_frame(frame, direction)


def describe_room_state(frame):
    """One line for a Relay roomState: the call status and what reaches each participant."""
    participants = []
    for person in frame.get('participants', []):
        receiving = person.get('receiving') or []
        flags = [
            'connected' if person.get('connected') else 'not connected',
            'receiving ' + ('+'.join(receiving) if receiving else 'nothing'),
        ]
        if person.get('video') is True:
            flags.append('camera on')
        participants.append(f"{person.get('kind')}: {', '.join(flags)}")
    return f"status={frame.get('call', {}).get('status')} " + ' | '.join(participants)


class CallMonitor:
    """Logs what Relay's call transport sees, so a silent or black call can be read from agent.log.

    The SDK's diagnostics say whether media connected, how many audio and video packets
    left and arrived, whether the agent's audio is held, and whether the person's phone
    is receiving the agent's tracks; none of that is visible from the pipeline.
    """

    def __init__(self, call_id, transport, interval=5.0):
        self._call_id = call_id
        self._transport = transport
        self._interval = interval

    async def run(self):
        while self._transport.call is None:
            await asyncio.sleep(0.1)
        call = self._transport.call
        self._attach(call)
        try:
            while True:
                await asyncio.sleep(self._interval)
                self.snapshot(call)
        finally:
            self.snapshot(call, final=True)

    def _attach(self, call):
        call_id = self._call_id
        call.on('connected', lambda: LOG.info('Call %s media connected', call_id))
        call.on('restarted', lambda event: LOG.warning(
            'Call %s media restarted reason=%s restarts=%s delay_ms=%s replaced: %s',
            call_id, event.reason, event.restarts, event.delay_ms, event.summary))
        call.on('room_state', lambda frame: LOG.info('Call %s room %s', call_id, describe_room_state(frame)))
        call.on('remote_video', lambda on: LOG.info('Call %s caller camera %s', call_id, 'on' if on else 'off'))
        call.on('error', lambda error: LOG.warning(
            'Call %s transport error=%s code=%s', call_id, type(error).__name__, getattr(error, 'code', None)))
        call.on('ended', lambda frame: LOG.info('Call %s room ended reason=%s', call_id, frame.get('reason')))
        call.on('close', lambda event: LOG.info('Call %s room socket closed code=%s reason=%r', call_id,
                                                getattr(event, 'code', None), getattr(event, 'reason', None)))

    def snapshot(self, call, final=False):
        LOG.info('Call %s media%s: %s; agent audio subscribed=%s; camera %s',
                 self._call_id, ' final' if final else '', call.diagnostics().summary,
                 call.subscribed, call.video_stats().outbound)


class LoopCamera(FrameProcessor):
    """The agent's camera: the talking clip while it speaks, the listening clip otherwise.

    One ffmpeg per clip loops in real time as raw RGB with the sound dropped; each tick
    reads a frame from both so the clips stay in step and switching is instant.
    """

    def __init__(self, talking, listening, width=WIDTH, height=HEIGHT, fps=FPS):
        super().__init__()
        self._files = (str(talking), str(listening))
        self._size = (width, height)
        self._fps = fps
        self.speaking = False
        self.frames = 0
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
                self.frames += 1
                if self.frames == 1:
                    LOG.info('Camera is pushing frames')
        except asyncio.IncompleteReadError:
            LOG.error('Camera clip ended unexpectedly; the call continues without video')
        finally:
            LOG.info('Camera stopped after %d frames', self.frames)
            for p in players:
                if p.returncode is None:
                    p.kill()


def build(call_id, *, token, openai_key, elevenlabs_key, session, persona, model,
          profile, base_url='https://api.relayapp.im', dispatcher=None):
    """The transport, pipeline worker and context for one Call. Nothing connects until the worker runs.

    ``profile`` is the character's CallProfile: its voice, voice settings and camera clips.
    """
    transport = RelayTransport(
        api_key=token,
        call_id=call_id,
        base_url=base_url,
        on_warning=lambda message: LOG.warning('Call %s transport warning: %s', call_id, message),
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
            system_instruction=call_persona(persona) + ('\n' + dispatcher.instructions() if dispatcher else ''),
        ),
    )
    tts = ElevenLabsHttpTTSService(
        api_key=elevenlabs_key,
        aiohttp_session=session,
        settings=ElevenLabsHttpTTSService.Settings(
            voice=profile.voice,
            model=TTS_MODEL,
            stability=profile.stability,
            similarity_boost=0.75,
            style=0.0,
            use_speaker_boost=True,
            speed=profile.speed,
        ),
    )
    context = LLMContext(tools=dispatcher.pipecat_tools()) if dispatcher else LLMContext()
    # Raw voice activity cut every reply off within half a second on a speakerphone
    # (call 01a10341, 2026-10-03): the caller is muted until the greeting has been
    # heard in full, and interrupting the character takes two transcribed words,
    # not a burst of sound. One word still starts a turn while the character is silent.
    aggregators = LLMContextAggregatorPair(
        context,
        user_params=LLMUserAggregatorParams(
            vad_analyzer=SileroVADAnalyzer(),
            user_mute_strategies=[MuteUntilFirstBotCompleteUserMuteStrategy()],
            user_turn_strategies=UserTurnStrategies(
                start=[MinWordsUserTurnStartStrategy(min_words=2)],
                stop=[TurnAnalyzerUserTurnStopStrategy(turn_analyzer=LocalSmartTurnAnalyzerV3(
                    params=SmartTurnParams(stop_secs=TURN_SILENCE_SECS)))],
            ),
        ))
    worker = PipelineWorker(
        Pipeline([transport.input(), stt, aggregators.user(), llm, tts, LoopCamera(profile.talking, profile.listening),
                  CallTrace(call_id), transport.output(), aggregators.assistant()]),
        params=PipelineParams(audio_in_sample_rate=16_000, audio_out_sample_rate=24_000),
        cancel_on_idle_timeout=False,
    )

    @transport.event_handler('on_first_participant_joined')
    async def on_first_participant_joined(transport, participant_id):
        LOG.info('Call %s caller joined; greeting', call_id)
        context.add_message(GREETING_CUE)
        await worker.queue_frame(LLMRunFrame())

    @transport.event_handler('on_participant_left')
    async def on_participant_left(transport, participant_id, reason):
        LOG.info('Call ended call_id=%s reason=%s', call_id, reason)
        await worker.cancel()

    return transport, worker, context


async def run_call(call_id, *, token, openai_key, elevenlabs_key, persona, model,
                   profile, base_url='https://api.relayapp.im', ended=None, dispatcher=None):
    """Answer one Call and run its pipeline until the Call ends.

    ``ended`` is set by the agent when Relay's ``call.ended`` event arrives; the
    pipeline is then cancelled whether it is still joining or already talking.
    """
    async with aiohttp.ClientSession() as session:
        transport, worker, _ = build(call_id, token=token, openai_key=openai_key,
                                     elevenlabs_key=elevenlabs_key, session=session, persona=persona,
                                     model=model, profile=profile, base_url=base_url, dispatcher=dispatcher)
        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(worker)

        async def stop_when_ended():
            await ended.wait()
            LOG.info('Call %s ended per Relay; stopping', call_id)
            # A worker still setting up ignores the runner's cancel until the join
            # times out (20 s), so the join itself is aborted: closing the room makes
            # the transport's connect fail at once and the SDK release its media.
            for _ in range(40):
                if transport.call is not None:
                    transport.call.room.close()
                    break
                await asyncio.sleep(0.05)
            await runner.cancel('call ended')

        helpers = [asyncio.create_task(CallMonitor(call_id, transport).run())]
        if ended is not None:
            helpers.append(asyncio.create_task(stop_when_ended()))
        try:
            await runner.run()
        finally:
            for helper in helpers:
                helper.cancel()
            await asyncio.gather(*helpers, return_exceptions=True)
