"""User-scoped file data, independent of the login provider."""
from datetime import datetime, timezone
import re
from uuid import uuid4

from knowledge import TABLES

SCHEMA = """
CREATE TABLE IF NOT EXISTS workspace_users (
    id TEXT PRIMARY KEY NOT NULL, display_name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_file_state (
    user_id TEXT NOT NULL REFERENCES workspace_users(id),
    file_key TEXT NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
    last_opened_at TEXT,
    PRIMARY KEY(user_id, file_key)
);
CREATE TABLE IF NOT EXISTS file_creators (
    file_key TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES workspace_users(id)
);
"""


def current_user_id(request):
    # TODO: resolve and verify a server-side session when identity is integrated.
    # Never infer the actor from request headers, body, IP or collab nickname.
    return None


def create_user(db, display_name):
    name = display_name.strip()
    if not 0 < len(name) <= 160:
        raise ValueError('无效的用户显示名称')
    user_id = uuid4().hex
    db.execute('INSERT INTO workspace_users VALUES (?,?)', (user_id, name))
    return user_id


def require_user(db, user_id):
    if not user_id or not db.execute('SELECT 1 FROM workspace_users WHERE id=?', (user_id,)).fetchone():
        raise ValueError('未识别的用户')


def require_file(db, file_key):
    kind, sep, file_id = file_key.partition(':')
    table = TABLES.get(kind)
    if not sep or not table or not re.fullmatch(r'[a-f0-9]{32}', file_id) or not db.execute(
        f'SELECT 1 FROM {table} WHERE id=?', (file_id,)
    ).fetchone():
        raise ValueError('文件不存在')


def get_state(db, user_id):
    require_user(db, user_id)
    return {key: {'favorite': bool(favorite), 'last_opened_at': opened}
            for key, favorite, opened in db.execute(
                'SELECT file_key,favorite,last_opened_at FROM user_file_state WHERE user_id=?', (user_id,))}


def set_favorite(db, user_id, file_key, favorite):
    require_user(db, user_id)
    require_file(db, file_key)
    if type(favorite) is not bool:
        raise ValueError('无效的收藏状态')
    db.execute('''INSERT INTO user_file_state(user_id,file_key,favorite) VALUES (?,?,?)
                  ON CONFLICT(user_id,file_key) DO UPDATE SET favorite=excluded.favorite''',
               (user_id, file_key, int(favorite)))


def record_open(db, user_id, file_key):
    require_user(db, user_id)
    require_file(db, file_key)
    now = datetime.now(timezone.utc).isoformat(timespec='microseconds')
    db.execute('''INSERT INTO user_file_state(user_id,file_key,last_opened_at) VALUES (?,?,?)
                  ON CONFLICT(user_id,file_key) DO UPDATE SET last_opened_at=excluded.last_opened_at
                  WHERE last_opened_at IS NULL OR last_opened_at < excluded.last_opened_at''',
               (user_id, file_key, now))


def record_creator(db, file_key, user_id):
    if user_id is None:
        return
    require_user(db, user_id)
    require_file(db, file_key)
    db.execute('INSERT INTO file_creators VALUES (?,?) ON CONFLICT(file_key) DO NOTHING', (file_key, user_id))


def creator_names(db, kind):
    return dict(db.execute('''SELECT c.file_key,u.display_name FROM file_creators c
                              JOIN workspace_users u ON u.id=c.user_id WHERE c.file_key LIKE ?''',
                           (kind + ':%',)))
