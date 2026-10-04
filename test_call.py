import asyncio
import unittest

import aiohttp
from aiortc import RTCIceServer
from aiortc.rtcicetransport import RTCIceGatherer
from pipecat.frames.frames import (BotStartedSpeakingFrame, BotStoppedSpeakingFrame, ErrorFrame,
                                   InterimTranscriptionFrame, StartFrame, TranscriptionFrame)

from characters import CallProfile
from call import (CallAnswerer, CallTrace, LoopCamera, build, call_persona, describe_room_state,
                  ended_call_id, ringing_call_id, CALL_ADDENDUM)


def ringing(event_id, call_id, status='ringing', event_type='call.created'):
    return {'event_id': event_id, 'event_type': event_type,
            'data': {'call': {'id': call_id, 'status': status}}}


def ended(event_id, call_id):
    return ringing(event_id, call_id, status='ended', event_type='call.ended')


class RoutingTests(unittest.TestCase):
    def test_only_ringing_call_created_events_are_answered(self):
        self.assertEqual(ringing_call_id(ringing('e1', 'c1')), 'c1')
        self.assertIsNone(ringing_call_id(ringing('e2', 'c1', status='in-progress')))
        self.assertIsNone(ringing_call_id(ringing('e3', 'c1', event_type='call.updated')))
        self.assertIsNone(ringing_call_id({'event_id': 'e4', 'event_type': 'message.received', 'data': {}}))
        self.assertEqual(ended_call_id(ended('e5', 'c1')), 'c1')
        self.assertIsNone(ended_call_id(ringing('e6', 'c1')))

    def test_call_persona_keeps_the_persona_and_adds_the_spoken_rules(self):
        persona = call_persona('You are Gordon.\n')
        self.assertTrue(persona.startswith('You are Gordon.'))
        self.assertIn(CALL_ADDENDUM, persona)


class AnswererTests(unittest.IsolatedAsyncioTestCase):
    async def test_one_task_per_ring_and_a_failed_call_does_not_stop_others(self):
        answered = []
        second_started = asyncio.Event()

        async def run(call_id, ended):
            answered.append(call_id)
            if call_id == 'c1':
                await asyncio.wait_for(second_started.wait(), 1)
                raise RuntimeError('the call failed')
            second_started.set()

        answerer = CallAnswerer(run)
        first = answerer.answer(ringing('e1', 'c1'))
        self.assertIsNone(answerer.answer(ringing('e1', 'c1')))  # redelivered
        self.assertIsNone(answerer.answer(ringing('e2', 'c1', status='in-progress')))
        second = answerer.answer(ringing('e3', 'c2'))
        with self.assertLogs('traycer.call', level='ERROR') as logs:
            await asyncio.gather(first, second)
        self.assertEqual(answered, ['c1', 'c2'])
        self.assertTrue(any('call_id=c1' in line and 'RuntimeError' in line for line in logs.output))
        self.assertNotIn('the call failed', ''.join(logs.output))
        self.assertEqual(answerer.tasks, set())

    async def test_call_ended_stops_an_answer_in_progress(self):
        stopped = []

        async def run(call_id, ended):
            await asyncio.wait_for(ended.wait(), 1)
            stopped.append(call_id)

        answerer = CallAnswerer(run)
        task = answerer.answer(ringing('e1', 'c1'))
        self.assertIsNone(answerer.answer(ended('e2', 'unknown')))  # a call that was never answered
        self.assertIsNone(answerer.answer(ended('e3', 'c1')))
        await task
        self.assertEqual(stopped, ['c1'])
        self.assertEqual(answerer.tasks, set())


class CameraTests(unittest.TestCase):
    def test_camera_shows_talking_only_while_the_bot_speaks(self):
        camera = LoopCamera(talking='talking.mp4', listening='listening.mp4')
        self.assertEqual(camera.active_clip, 'listening.mp4')
        self.assertTrue(camera.observe(BotStartedSpeakingFrame()))
        self.assertEqual(camera.active_clip, 'talking.mp4')
        self.assertFalse(camera.observe(BotStartedSpeakingFrame()))
        self.assertFalse(camera.observe(StartFrame()))
        self.assertEqual(camera.active_clip, 'talking.mp4')
        self.assertTrue(camera.observe(BotStoppedSpeakingFrame()))
        self.assertEqual(camera.active_clip, 'listening.mp4')


class TraceTests(unittest.TestCase):
    def test_trace_logs_milestones_and_transcripts_but_never_error_bodies(self):
        trace = CallTrace('c1')
        self.assertEqual(trace.describe(BotStartedSpeakingFrame()), 'character audible')
        self.assertEqual(trace.describe(TranscriptionFrame('my sauce split', 'u', '0')), "heard: 'my sauce split'")
        self.assertIsNone(trace.describe(InterimTranscriptionFrame('my sau', 'u', '0')))
        self.assertIsNone(trace.describe(StartFrame()))
        described = trace.describe(ErrorFrame(error='401 key sk-secret'))
        self.assertIn('error', described)
        self.assertNotIn('sk-secret', described)


class MonitorTests(unittest.TestCase):
    def test_room_state_says_what_each_participant_receives(self):
        frame = {'call': {'status': 'in-progress'}, 'participants': [
            {'kind': 'agent', 'connected': True, 'receiving': ['audio']},
            {'kind': 'user', 'connected': True, 'receiving': [], 'video': True},
        ]}
        self.assertEqual(describe_room_state(frame),
                         'status=in-progress agent: connected, receiving audio | '
                         'user: connected, receiving nothing, camera on')
        self.assertEqual(describe_room_state({}), 'status=None ')


class IceTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_call_with_a_turn_server_has_no_direct_path_to_nominate(self):
        turn = RTCIceServer(urls='turn:turn.example.com:3478?transport=udp', username='u', credential='p')
        ice = RTCIceGatherer(iceServers=[turn])._connection
        self.assertEqual((ice._use_ipv4, ice._use_ipv6), (False, False))
        self.assertEqual(ice.turn_server, ('turn.example.com', 3478))

    async def test_a_call_without_a_turn_server_keeps_its_direct_path(self):
        gatherer = RTCIceGatherer(iceServers=[])
        await gatherer.gather()
        self.assertIn('host', {candidate.type for candidate in gatherer.getLocalCandidates()})


class CallerAudioTests(unittest.TestCase):
    def packet(self, timestamp, data):
        from aiortc.jitterbuffer import JitterFrame
        return JitterFrame(data=data, timestamp=timestamp)

    def voice(self):
        import fractions
        from aiortc.codecs.opus import OpusEncoder
        from av import AudioFrame
        frame = AudioFrame(format='s16', layout='stereo', samples=960)
        frame.sample_rate = 48000
        frame.pts = 0
        frame.time_base = fractions.Fraction(1, 48000)
        for plane in frame.planes:
            plane.update(bytes(plane.buffer_size))
        return OpusEncoder().encode(frame)[0][0]

    def test_an_empty_audio_packet_does_not_deafen_the_character_for_the_rest_of_the_call(self):
        from aiortc.codecs.opus import OpusDecoder
        voice = self.voice()
        decoder = OpusDecoder()
        self.assertEqual(len(decoder.decode(self.packet(0, voice))), 1)
        self.assertEqual(decoder.decode(self.packet(960, b'')), [])
        self.assertEqual(len(decoder.decode(self.packet(1920, voice))), 1)

    def test_a_packet_the_decoder_rejects_is_dropped_and_the_next_one_is_heard(self):
        from aiortc.codecs.opus import OpusDecoder
        voice = self.voice()
        decoder = OpusDecoder()
        decoder.codec.decode(None)  # the state an empty packet used to leave: every later packet raised EOFError
        with self.assertLogs('traycer.call', level='WARNING'):
            self.assertEqual(decoder.decode(self.packet(0, voice)), [])
        self.assertEqual(len(decoder.decode(self.packet(960, voice))), 1)


class BuildTests(unittest.IsolatedAsyncioTestCase):
    async def test_the_pipeline_builds_offline(self):
        async with aiohttp.ClientSession() as session:
            transport, worker, context = build(
                '00000000-0000-0000-0000-000000000000', token='t', openai_key='k',
                elevenlabs_key='k', session=session, persona='You are Gordon.', model='gpt-4.1-mini',
                profile=CallProfile(voice='v', talking='talking.mp4', listening='listening.mp4',
                                    stability=0.5))
        self.assertIsNotNone(transport)
        self.assertIsNotNone(worker)
        self.assertEqual(context.messages, [])


if __name__ == '__main__':
    unittest.main()
