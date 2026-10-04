import tempfile
import unittest
from pathlib import Path

from agent_state import StateStore, inbound_text
from characters import CHARACTERS, GORDON, LEBRON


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

    def test_a_group_message_naming_a_character_reaches_only_that_character(self):
        data = {'direction': 'inbound', 'chat': {'id': 'c', 'is_group': True},
                'parts': [{'type': 'text', 'value': 'Lebron, why is so much rice coming back?'}]}
        self.assertEqual(inbound_text(data, LEBRON.handle, LEBRON.aliases),
                         'Lebron, why is so much rice coming back?')
        self.assertIsNone(inbound_text(data, GORDON.handle, GORDON.aliases))


class CharacterTests(unittest.TestCase):
    def test_characters_do_not_share_a_token_a_handle_or_a_runtime(self):
        characters = list(CHARACTERS.values())
        for field in ('token_env', 'voice_env', 'handle', 'runtime'):
            values = [getattr(c, field) for c in characters]
            self.assertEqual(len(set(values)), len(characters), field)

    def test_every_character_has_a_persona_and_callers_have_their_clips(self):
        for character in CHARACTERS.values():
            self.assertIn(character.name.split()[0], character.persona())
            if character.calls:
                self.assertTrue(character.calls.talking.is_file(), character.calls.talking)
                self.assertTrue(character.calls.listening.is_file(), character.calls.listening)


if __name__ == '__main__':
    unittest.main()
