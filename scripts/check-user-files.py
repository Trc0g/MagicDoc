"""Run from the repository root: python3 scripts/check-user-files.py."""
import io
import json
from email.message import Message
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'studio' / 'markdown'))
import knowledge
import office_files
import rich_documents
import server
import user_files


class Request(server.Handler):
    def __init__(self, path, body=None):
        self.path = path
        self.command = 'GET' if body is None else 'POST'
        self.headers = Message()
        self.headers['X-MagicDoc-Office-Client'] = '127.0.0.1'
        raw = json.dumps(body).encode()
        self.headers['Content-Type'] = 'application/json'
        self.headers['Content-Length'] = str(len(raw))
        self.headers['X-User-Id'] = 'untrusted'
        self.rfile = io.BytesIO(raw)

    def reply(self, status, value):
        return status, value


class UserFilesTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.path = root / 'state.sqlite3'
        for override in (patch.object(server, 'DB', self.path), patch.object(office_files, 'STORAGE_ROOT', root)):
            override.start()
            self.addCleanup(override.stop)
        bucket = root / '127.0.0.1'
        bucket.mkdir()
        self.storage = 'a' * 32 + '.xlsx'
        (bucket / self.storage).write_bytes(b'test')
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.executescript('CREATE TABLE docs(id TEXT PRIMARY KEY,name TEXT UNIQUE,text TEXT,version INTEGER);')
        for schema in (knowledge.SCHEMA, office_files.SCHEMA, rich_documents.SCHEMA, user_files.SCHEMA):
            self.db.executescript(schema)
        knowledge.initialize(self.db)
        self.alice = user_files.create_user(self.db, '甲')
        self.bob = user_files.create_user(self.db, '乙')
        self.db.commit()

    def create_file(self, path, body):
        status, result = Request(path, body).handle_request()
        self.assertEqual(status, 201)
        return result['id']

    def test_personal_state_is_persistent_and_scoped(self):
        key = 'md:' + self.create_file('/', {'name': '测试.md', 'text': ''})
        user_files.set_favorite(self.db, self.alice, key, True)
        user_files.record_open(self.db, self.alice, key)
        self.assertEqual(user_files.get_state(self.db, self.bob), {})
        user_files.record_open(self.db, self.bob, key)
        self.db.commit()
        with sqlite3.connect(self.path) as second:
            a = user_files.get_state(second, self.alice)[key]
            b = user_files.get_state(second, self.bob)[key]
            self.assertTrue(a['favorite'])
            self.assertFalse(b['favorite'])
            self.assertIsNotNone(a['last_opened_at'])
            self.assertIsNotNone(b['last_opened_at'])
            user_files.set_favorite(second, self.alice, key, False)
            self.assertEqual(user_files.get_state(second, self.alice)[key]['last_opened_at'], a['last_opened_at'])
            self.assertEqual(user_files.get_state(second, self.bob)[key], b)
            with self.assertRaises(ValueError):
                user_files.get_state(second, None)
            with self.assertRaises(ValueError):
                user_files.record_open(second, self.alice, 'md:' + 'f' * 32)

    def test_creator_uses_trusted_actor_and_is_not_reassigned(self):
        legacy = self.create_file('/', {'name': '旧文件.md', 'text': '', 'user_id': self.alice})
        office = {'storageName': self.storage, 'name': '表格.xlsx'}
        with patch.object(user_files, 'current_user_id', return_value=self.alice):
            expected = {
                '/': self.create_file('/', {'name': '笔记.md', 'text': ''}),
                '/rich/': self.create_file('/rich/', {'name': '文档', 'content': {'type': 'doc', 'content': []}}),
                '/office/': self.create_file('/office/', office),
            }
        with patch.object(user_files, 'current_user_id', return_value=self.bob):
            self.assertEqual(self.create_file('/office/', office), expected['/office/'])
        for path, file_id in expected.items():
            status, rows = Request(path).handle_request()
            self.assertEqual(status, 200)
            self.assertEqual({row['id']: row['creator'] for row in rows}[file_id], '甲')
        self.assertIsNone({row['id']: row['creator'] for row in Request('/').handle_request()[1]}[legacy])
        self.assertEqual(Request('/user-files/').handle_request()[0], 404)


    def test_trash_restore_preserves_documents(self):
        node = Request('/knowledge/', {'action': 'create', 'name': '归档验收'}).handle_request()[1]['id']
        content = {'type': 'doc', 'content': []}
        for kind, path, body, edit in (
            ('md', '/', {'name': '验收.md', 'text': '正文'}, {'version': 0, 'updates': []}),
            ('rich', '/rich/', {'name': '验收', 'content': content}, {'name': '修改', 'content': content, 'version': 0}),
            ('office', '/office/', {'name': '验收.xlsx', 'storageName': self.storage}, {'name': '修改.xlsx'}),
        ):
            with self.subTest(kind=kind):
                file_id = self.create_file(path, dict(body, node=node))
                key = f'{kind}:{file_id}'
                detail = path + file_id
                original = Request(detail).handle_request()
                self.assertEqual(original[0], 200)

                def action(name):
                    return Request('/knowledge/', {'action': name, 'key': key}).handle_request()[0]

                self.assertEqual(action('trash-file'), 200)
                self.assertEqual(action('trash-file'), 200)
                self.assertNotIn(file_id, {row['id'] for row in Request(path).handle_request()[1]})
                self.assertEqual(Request(detail).handle_request()[0], 404)
                self.assertEqual(Request(detail, edit).handle_request()[0], 404)
                self.assertEqual(Request('/resolve-document/' + file_id).handle_request()[0], 404)
                catalog = Request('/knowledge/').handle_request()[1]
                self.assertEqual([item['key'] for item in catalog['trash']], [key])
                self.assertEqual(catalog['files'][key], node)
                self.assertEqual(action('restore-file'), 200)
                self.assertEqual(Request(detail).handle_request(), original)
                self.assertEqual(Request('/resolve-document/' + file_id).handle_request(), (200, {'kind': kind}))
                self.assertEqual(Request('/knowledge/').handle_request()[1]['trash'], [])


if __name__ == '__main__':
    unittest.main()
