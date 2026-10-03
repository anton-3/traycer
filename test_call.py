import asyncio
import unittest

import aiohttp
from pipecat.frames.frames import BotStartedSpeakingFrame, BotStoppedSpeakingFrame, StartFrame

from call import CallAnswerer, LoopCamera, build, call_persona, ringing_call_id, CALL_ADDENDUM


def ringing(event_id, call_id, status='ringing', event_type='call.created'):
    return {'event_id': event_id, 'event_type': event_type,
            'data': {'call': {'id': call_id, 'status': status}}}


class RoutingTests(unittest.TestCase):
    def test_only_ringing_call_created_events_are_answered(self):
        self.assertEqual(ringing_call_id(ringing('e1', 'c1')), 'c1')
        self.assertIsNone(ringing_call_id(ringing('e2', 'c1', status='in-progress')))
        self.assertIsNone(ringing_call_id(ringing('e3', 'c1', event_type='call.updated')))
        self.assertIsNone(ringing_call_id({'event_id': 'e4', 'event_type': 'message.received', 'data': {}}))

    def test_call_persona_keeps_the_persona_and_adds_the_spoken_rules(self):
        persona = call_persona('You are Gordon.\n')
        self.assertTrue(persona.startswith('You are Gordon.'))
        self.assertIn(CALL_ADDENDUM, persona)


class AnswererTests(unittest.IsolatedAsyncioTestCase):
    async def test_one_task_per_ring_and_a_failed_call_does_not_stop_others(self):
        answered = []
        second_started = asyncio.Event()

        async def run(call_id):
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
        with self.assertLogs('gordon.call', level='ERROR') as logs:
            await asyncio.gather(first, second)
        self.assertEqual(answered, ['c1', 'c2'])
        self.assertTrue(any('call_id=c1' in line and 'RuntimeError' in line for line in logs.output))
        self.assertNotIn('the call failed', ''.join(logs.output))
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


class BuildTests(unittest.IsolatedAsyncioTestCase):
    async def test_the_pipeline_builds_offline(self):
        async with aiohttp.ClientSession() as session:
            transport, worker, context = build(
                '00000000-0000-0000-0000-000000000000', token='t', openai_key='k',
                elevenlabs_key='k', session=session, persona='You are Gordon.', model='gpt-4.1-mini')
        self.assertIsNotNone(transport)
        self.assertIsNotNone(worker)
        self.assertEqual(context.messages, [])


if __name__ == '__main__':
    unittest.main()
