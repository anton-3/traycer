"""Durable event inbox and separate conversation history for each Relay chat."""
import json
import sqlite3


class StateStore:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS inbox (
                id TEXT PRIMARY KEY, event TEXT NOT NULL, done INTEGER DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS replies (
                id TEXT PRIMARY KEY, chat_id TEXT NOT NULL,
                user_text TEXT NOT NULL, reply TEXT NOT NULL
            );
        ''')
        self.db.commit()

    def accept(self, event):
        with self.db:
            self.db.execute('INSERT OR IGNORE INTO inbox(id,event) VALUES(?,?)',
                            (event['event_id'], json.dumps(event)))

    def pending(self):
        return [json.loads(row[0]) for row in self.db.execute(
            'SELECT event FROM inbox WHERE done=0 ORDER BY rowid LIMIT 100')]

    def complete(self, event_id):
        with self.db:
            self.db.execute('UPDATE inbox SET done=1 WHERE id=?', (event_id,))

    def reply(self, event_id):
        row = self.db.execute('SELECT reply FROM replies WHERE id=?', (event_id,)).fetchone()
        return row[0] if row else None

    def prepare(self, event_id, chat_id, user_text, reply):
        with self.db:
            self.db.execute('INSERT OR IGNORE INTO replies VALUES(?,?,?,?)',
                            (event_id, chat_id, user_text, reply))

    def history(self, chat_id):
        rows = self.db.execute(
            'SELECT user_text,reply FROM replies WHERE chat_id=? ORDER BY rowid DESC LIMIT 20',
            (chat_id,)).fetchall()
        return [message for user, reply in reversed(rows) for message in (
            {'role': 'user', 'content': user}, {'role': 'assistant', 'content': reply})]

    def close(self):
        self.db.close()


def inbound_text(data, handle, aliases=()):
    """The text of an inbound message meant for the agent; in a group it must be addressed to it."""
    if data.get('direction') != 'inbound':
        return None
    parts = data.get('parts', [])
    text = '\n'.join(p['value'] for p in parts if p.get('type') == 'text').strip()
    if data.get('chat', {}).get('is_group'):
        mentioned = any(p.get('mention') == handle for p in parts)
        lowered = text.lower()
        if not mentioned and f'@{handle}'.lower() not in lowered and not any(a in lowered for a in aliases):
            return None
    return text or None
