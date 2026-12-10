"""Versioned native documents in the local workspace database."""
import json
import re
import uuid
import rich_sync
import knowledge
import user_files
from datetime import datetime, timezone
from time import time_ns

MAX_BYTES = 16 * 1024 * 1024
SCHEMA = """CREATE TABLE IF NOT EXISTS rich_documents(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, content TEXT NOT NULL,
    created TEXT NOT NULL, version INTEGER NOT NULL)"""


def handle(request, db, path):
    collection = path == "/rich/"
    doc_id = path.removeprefix("/rich/")
    if not collection and not re.fullmatch(r"[a-f0-9]{32}", doc_id):
        return request.reply(404, {"error": "找不到文档"})
    if request.command == "GET":
        if collection:
            rows = db.execute("SELECT id,name FROM rich_documents WHERE NOT EXISTS (SELECT 1 FROM document_trash WHERE file_key='rich:' || rich_documents.id) ORDER BY rowid DESC")
            creators = user_files.creator_names(db, 'rich')
            return request.reply(200, [{"id": i, "name": n or "无标题文档", "creator": creators.get('rich:' + i)}
                                       for i, n in rows])
        row = db.execute("SELECT name,icon,content,created,version,updated_at FROM rich_documents WHERE id=? AND NOT EXISTS (SELECT 1 FROM document_trash WHERE file_key='rich:' || rich_documents.id)", (doc_id,)).fetchone()
        if not row:
            return request.reply(404, {"error": "找不到文档"})
        name, icon, content, created, version, updated_at = row
        creator = user_files.creator_names(db, 'rich').get('rich:' + doc_id)
        return request.reply(200, dict(name=name, icon=icon, content=json.loads(content), created=created, version=version, updatedAt=updated_at, creator=creator))

    size = int(request.headers.get("Content-Length", 0))
    if size > MAX_BYTES * 3:
        return request.reply(413, {"error": "文档超过 16 MiB"})
    if size <= 0 or request.headers.get_content_type() != "application/json":
        raise ValueError()
    body = json.loads(request.rfile.read(size))
    if not collection and body.get("sync") is True:
        return rich_sync.sync(request, db, doc_id, body, MAX_BYTES)
    if size > MAX_BYTES:
        return request.reply(413, {"error": "文档超过 16 MiB"})
    name, icon, content = body["name"], body.get("icon", ""), body["content"]
    if not isinstance(name, str) or len(name) > 160 or not isinstance(icon, str) or len(icon) > 16:
        raise ValueError()
    if content.get("type") != "doc" or not isinstance(content.get("content"), list):
        raise ValueError()
    data = json.dumps(content, ensure_ascii=False, separators=(",", ":"))
    db.execute("BEGIN IMMEDIATE")
    if collection:
        node = body.get('node', knowledge.DEFAULT_NODE)
        if not knowledge.target_exists(db, node):
            return request.reply(404, {'error': '目标目录不存在'})
        doc_id = uuid.uuid4().hex
        created = datetime.now(timezone.utc).isoformat()
        db.execute("INSERT INTO rich_documents(id,name,icon,content,created,version,updated_at) VALUES (?,?,?,?,?,0,?)", (doc_id, name, icon, data, created, time_ns() // 1_000_000))
        knowledge.assign(db, 'rich:' + doc_id, node)
        user_files.record_creator(db, 'rich:' + doc_id, user_files.current_user_id(request))
        db.commit()
        return request.reply(201, {"id": doc_id})
    if knowledge.is_trashed(db, 'rich:' + doc_id):
        return request.reply(404, {'error': '找不到文档'})
    version = body["version"]
    if type(version) is not int or version < 0:
        raise ValueError()
    row = db.execute("UPDATE rich_documents SET name=?,icon=?,content=?,version=version+1,updated_at=MAX(?,COALESCE(updated_at,0)+1) WHERE id=? AND version=?",
                     (name, icon, data, time_ns() // 1_000_000, doc_id, version))
    if not row.rowcount:
        current = db.execute("SELECT name,icon,content,version FROM rich_documents WHERE id=?", (doc_id,)).fetchone()
        if not current:
            return request.reply(404, {"error": "找不到文档"})
        if current != (name, icon, data, version + 1):
            return request.reply(409, {"error": "另一窗口已保存修改，请将当前编辑保存为副本"})
    db.commit()
    request.reply(200, {"version": version + 1})
