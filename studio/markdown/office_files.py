"""Persistent document IDs for files managed by the Office editor."""

import json
import re
import knowledge
import user_files
from ipaddress import ip_address
from pathlib import Path
from uuid import uuid4
from time import time_ns

SCHEMA = """
CREATE TABLE IF NOT EXISTS office_files (
    id TEXT PRIMARY KEY,
    storage_name TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
);
"""

OFFICE_ID = re.compile(r"[a-f0-9]{32}")
STORAGE_NAME = re.compile(r"[a-f0-9]{32}\.(docx|xlsx|pptx|pdf|vsdx)")
STORAGE_ROOT = Path('/var/lib/euro-office/documentserver-example/files')


def record(row):
    return {"id": row[0], "storageName": row[1], "name": row[2], "updatedAt": row[3]}


def list_files(db):
    return [record(row) for row in db.execute(
        "SELECT id, storage_name, name, updated_at FROM office_files ORDER BY rowid DESC"
    )]


def get_file(db, file_id):
    if not OFFICE_ID.fullmatch(file_id):
        return None
    row = db.execute(
        "SELECT id, storage_name, name, updated_at FROM office_files WHERE id = ?", (file_id,)
    ).fetchone()
    return record(row) if row else None


def validate_name(name, storage_name):
    if (not isinstance(name, str) or not name.strip() or len(name) > 255
            or re.search(r'[/\\\x00-\x1f\x7f]', name)
            or '.' not in name or not name.rsplit(".", 1)[0].strip()
            or name.rsplit(".", 1)[-1].lower() != storage_name.rsplit(".", 1)[-1]):
        raise ValueError("Invalid Office display name")


def register_file(db, data, user_id=None):
    storage_name, name = data.get("storageName"), data.get("name")
    if not isinstance(storage_name, str) or not STORAGE_NAME.fullmatch(storage_name):
        raise ValueError("Invalid Office storage name")
    validate_name(name, storage_name)
    file_id = uuid4().hex
    inserted = db.execute(
        "INSERT INTO office_files (id, storage_name, name) VALUES (?, ?, ?) "
        "ON CONFLICT(storage_name) DO NOTHING", (file_id, storage_name, name)
    )
    if inserted.rowcount:
        user_files.record_creator(db, 'office:' + file_id, user_id)
    return record(db.execute(
        "SELECT id, storage_name, name, updated_at FROM office_files WHERE storage_name = ?", (storage_name,)
    ).fetchone())


def client_bucket(request):
    return STORAGE_ROOT / str(ip_address(request.headers.get('X-MagicDoc-Office-Client', '')))


def storage_available(request, name):
    return bool(STORAGE_NAME.fullmatch(name) and (client_bucket(request) / name).is_file())


def handle(request, db, path):
    bucket = client_bucket(request)
    def available(file):
        return file and (bucket / file['storageName']).is_file() and not knowledge.is_trashed(db, 'office:' + file['id'])

    file_id = path.removeprefix('/office/')
    if request.command == 'GET':
        if not file_id:
            creators = user_files.creator_names(db, 'office')
            return request.reply(200, [dict(file, creator=creators.get('office:' + file['id']))
                                       for file in list_files(db) if available(file)])
        file = get_file(db, file_id)
        if not available(file):
            return request.reply(404, {'error': '找不到 Office 文件'})
        try:
            modified = (bucket / file['storageName']).stat().st_mtime_ns // 1_000_000
        except FileNotFoundError:
            return request.reply(404, {'error': '找不到 Office 文件'})
        return request.reply(200, dict(file, updatedAt=max(modified, file['updatedAt'] or 0)))
    size = int(request.headers.get('Content-Length', 0))
    if not 0 < size <= 8192 or request.headers.get_content_type() != 'application/json':
        raise ValueError()
    data = json.loads(request.rfile.read(size))
    if not file_id:
        storage_name = data.get('storageName')
        if not isinstance(storage_name, str) or not STORAGE_NAME.fullmatch(storage_name):
            raise ValueError()
        if not (bucket / storage_name).is_file():
            return request.reply(404, {'error': '找不到已上传的 Office 文件'})
        db.execute('BEGIN IMMEDIATE')
        node = data.get('node', knowledge.DEFAULT_NODE)
        if not knowledge.target_exists(db, node):
            return request.reply(404, {'error': '目标目录不存在'})
        result = register_file(db, data, user_files.current_user_id(request))
        db.execute('INSERT OR IGNORE INTO knowledge_files VALUES(?,?)', ('office:' + result['id'], node))
        db.commit()
        return request.reply(201, result)
    db.execute('BEGIN IMMEDIATE')
    file = get_file(db, file_id)
    if not available(file):
        return request.reply(404, {'error': '找不到 Office 文件'})
    name = data.get('name')
    if isinstance(name, str):
        name = name.strip()
        extension = '.' + file['storageName'].rsplit('.', 1)[1]
        if name and not name.lower().endswith(extension):
            name += extension
    validate_name(name, file['storageName'])
    if name != file['name']:
        updated_at = max(time_ns() // 1_000_000, (file['updatedAt'] or 0) + 1)
        db.execute('UPDATE office_files SET name=?,updated_at=? WHERE id=?', (name, updated_at, file_id))
        file = dict(file, name=name, updatedAt=updated_at)
    db.commit()
    return request.reply(200, file)
