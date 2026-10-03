import tempfile
import unittest
from pathlib import Path

from agent_state import StateStore, inbound_text


class StateTests(unittest.TestCase):
    def test_replayed_event_is_not_queued_twice_after_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'state.sqlite'
            event = {'event_id': 'e1', 'event_type': 'message.received', 'data': {}}
            state = StateStore(path)
            state.accept(event)
            state.close()
            state = StateStore(path)
            state.accept(event)
            self.assertEqual([e['event_id'] for e in state.pending()], ['e1'])
            state.complete('e1')
            state.accept(event)
            self.assertEqual(state.pending(), [])
            state.close()

    def test_prepared_reply_survives_restart_and_history_is_per_chat(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'state.sqlite'
            state = StateStore(path)
            state.prepare('e1', 'chat-a', 'My rice is mushy', 'Use less water.')
            state.close()
            state = StateStore(path)
            self.assertEqual(state.reply('e1'), 'Use less water.')
            self.assertEqual(state.history('chat-b'), [])
            self.assertEqual(state.history('chat-a'), [
                {'role': 'user', 'content': 'My rice is mushy'},
                {'role': 'assistant', 'content': 'Use less water.'},
            ])
            state.close()

    def test_group_chats_require_addressing_and_outbound_is_ignored(self):
        data = {'direction': 'inbound', 'chat': {'id': 'c', 'is_group': True},
                'parts': [{'type': 'text', 'value': 'Hello everyone'}]}
        self.assertIsNone(inbound_text(data, 'gordon.agent'))
        data['parts'][0]['value'] = '@gordon.agent my sauce split'
        self.assertEqual(inbound_text(data, 'gordon.agent'), '@gordon.agent my sauce split')
        data['direction'] = 'outbound'
        self.assertIsNone(inbound_text(data, 'gordon.agent'))


if __name__ == '__main__':
    unittest.main()
