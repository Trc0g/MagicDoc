import json
import re
from uuid import uuid4

DEFAULT_NODE = 'default'
TABLES = {'rich': 'rich_documents', 'md': 'docs', 'office': 'office_files'}
SCHEMA = """
CREATE TABLE IF NOT EXISTS knowledge_nodes (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, parent TEXT REFERENCES knowledge_nodes(id)
);
CREATE TABLE IF NOT EXISTS knowledge_files (
    file_key TEXT PRIMARY KEY, node TEXT NOT NULL REFERENCES knowledge_nodes(id)
);
CREATE TABLE IF NOT EXISTS document_trash (
    file_key TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL
);
"""


def is_trashed(db, key):
    return db.execute('SELECT 1 FROM document_trash WHERE file_key=?', (key,)).fetchone() is not None


def initialize(db):
    db.execute('''INSERT INTO knowledge_nodes(id, name, parent) VALUES(?, ?, NULL)
                  ON CONFLICT(id) DO UPDATE SET name=excluded.name
                  WHERE knowledge_nodes.name != excluded.name''', (DEFAULT_NODE, '我的文档'))
    for kind, table in TABLES.items():
        db.execute(f'INSERT OR IGNORE INTO knowledge_files SELECT ? || id, ? FROM {table}',
                   (kind + ':', DEFAULT_NODE))


def target_exists(db, node):
    return isinstance(node, str) and db.execute('SELECT 1 FROM knowledge_nodes WHERE id=?', (node,)).fetchone() is not None


def assign(db, key, node):
    db.execute('INSERT INTO knowledge_files VALUES(?,?) ON CONFLICT(file_key) DO UPDATE SET node=excluded.node', (key, node))


def checked_name(value):
    if not isinstance(value, str):
        raise ValueError()
    name = value.strip()
    if not 0 < len(name) <= 100 or any(ord(c) < 32 for c in name):
        raise ValueError()
    return name


def handle(request, db, path, office_available):
    if path != '/knowledge/':
        return request.reply(404, {'error': '接口不存在'})
    if request.command == 'GET':
        nodes = [dict(id=i, name=n, parent=p) for i, n, p in db.execute(
            'SELECT id,name,parent FROM knowledge_nodes ORDER BY name,id')]
        trash = []
        for kind, table in TABLES.items():
            storage = ', f.storage_name' if kind == 'office' else ''
            rows = db.execute(f'''SELECT t.file_key,f.name,t.deleted_at{storage}
                                  FROM document_trash t JOIN {table} f ON t.file_key=? || f.id''', (kind + ':',))
            trash.extend(dict(key=key, name=name or '无标题文档', deletedAt=ts)
                         for key, name, ts, *extra in rows if not extra or office_available(extra[0]))
        return request.reply(200, dict(nodes=nodes, trash=trash, files=dict(db.execute(
            'SELECT file_key,node FROM knowledge_files'))))
    size = int(request.headers.get('Content-Length', 0))
    if not 0 < size <= 8192 or request.headers.get_content_type() != 'application/json':
        raise ValueError()
    body = json.loads(request.rfile.read(size))
    db.execute('BEGIN IMMEDIATE')
    if body['action'] in ('trash-file', 'restore-file'):
        key = body.get('key')
        match = re.fullmatch(r'(rich|md|office):([a-f0-9]{32})', key) if isinstance(key, str) else None
        if not match:
            raise ValueError()
        kind, file_id = match.groups()
        field = 'storage_name' if kind == 'office' else 'id'
        row = db.execute(f'SELECT {field} FROM {TABLES[kind]} WHERE id=?', (file_id,)).fetchone()
        if not row or kind == 'office' and not office_available(row[0]):
            return request.reply(404, {'error': '找不到文档'})
        if body['action'] == 'trash-file':
            db.execute("INSERT INTO document_trash VALUES (?, CAST(strftime('%s','now') AS INTEGER) * 1000) ON CONFLICT(file_key) DO NOTHING", (key,))
        else:
            db.execute('DELETE FROM document_trash WHERE file_key=?', (key,))
        db.commit()
        return request.reply(200, {'ok': True})
    if body['action'] == 'create':
        name = checked_name(body['name'])
        parent = body.get('parent')
        if parent is not None and not target_exists(db, parent):
            return request.reply(404, {'error': '上级目录不存在'})
        key = uuid4().hex
        db.execute('INSERT INTO knowledge_nodes VALUES(?,?,?)', (key, name, parent))
        db.commit()
        return request.reply(201, dict(id=key, name=name, parent=parent))
    if body['action'] in ('rename', 'delete'):
        node = body.get('node')
        if node == DEFAULT_NODE:
            return request.reply(403, {'error': '「我的文档」不能重命名或删除'})
        if not isinstance(node, str) or not db.execute(
            'SELECT 1 FROM knowledge_nodes WHERE id=? AND parent IS NULL', (node,)
        ).fetchone():
            return request.reply(404, {'error': '知识库不存在'})
        if body['action'] == 'rename':
            name = checked_name(body['name'])
            db.execute('UPDATE knowledge_nodes SET name=? WHERE id=?', (name, node))
            db.commit()
            return request.reply(200, dict(id=node, name=name, parent=None))
        if db.execute('SELECT 1 FROM knowledge_nodes WHERE parent=?', (node,)).fetchone() or db.execute(
            'SELECT 1 FROM knowledge_files WHERE node=?', (node,)
        ).fetchone():
            return request.reply(409, {'error': '只能删除空知识库，请先移走文件并清空文件夹'})
        db.execute('DELETE FROM knowledge_nodes WHERE id=?', (node,))
        db.commit()
        return request.reply(200, {'ok': True})
    if body['action'] == 'move':
        key, node = body['key'], body['node']
        if not isinstance(key, str) or not re.fullmatch(r'[^/\\\x00-\x1f]{1,512}', key):
            raise ValueError()
        prefix, sep, file_id = key.partition(':')
        if not sep or prefix not in TABLES or is_trashed(db, key) or not db.execute(
            f'SELECT 1 FROM {TABLES[prefix]} WHERE id=?', (file_id,)
        ).fetchone():
            return request.reply(404, {'error': '文件不存在'})
        if node is None:
            return request.reply(400, {'error': '文档必须归属一个知识库'})
        if not target_exists(db, node):
            return request.reply(404, {'error': '目标目录不存在'})
        assign(db, key, node)
        db.commit()
        return request.reply(200, {'ok': True})
    raise ValueError()
