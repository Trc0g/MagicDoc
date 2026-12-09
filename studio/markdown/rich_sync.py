"""Ordered ProseMirror transactions and short-lived presence for native documents."""
import json
import re
import knowledge
from threading import Lock
from time import monotonic, time_ns

SCHEMA = """CREATE TABLE IF NOT EXISTS rich_changes (
    doc TEXT NOT NULL, version INTEGER NOT NULL, client TEXT NOT NULL, steps TEXT NOT NULL,
    PRIMARY KEY(doc, version))"""
sessions = {}
lock = Lock()


def presence(doc, client, version, caret, accepted):
    now = monotonic()
    with lock:
        for key in [key for key, (seen, _, _) in sessions.items() if now - seen > 15]:
            del sessions[key]
        sessions[(doc, client)] = (now, version, caret if accepted else None)
        peers = [dict(caret, client=cid) for (d, cid), (_, v, caret) in sessions.items()
                 if d == doc and cid != client and v == version and caret]
        return {"online": sum(key[0] == doc for key in sessions), "peers": peers}


def sync(request, db, doc, body, limit):
    client, base = body["client"], body["version"]
    if not re.fullmatch(r"[0-9a-f-]{36}", client) or type(base) is not int or base < 0:
        raise ValueError()
    caret = body.get("caret")
    if caret is not None:
        name, head = caret["name"], caret["head"]
        if not isinstance(name, str) or not 0 < len(name) <= 24 or type(head) is not int or not 0 <= head <= limit:
            raise ValueError()
        caret = {"name": name, "head": head}
    steps, meta = body.get("steps", []), body.get("meta", {})
    if not isinstance(steps, list) or not all(isinstance(s, dict) and isinstance(s.get("stepType"), str) for s in steps):
        raise ValueError()
    if not isinstance(meta, dict) or not all(k in ("name", "icon") and isinstance(v, str)
                                            and len(v) <= (160 if k == "name" else 16) for k, v in meta.items()):
        raise ValueError()
    db.execute("BEGIN IMMEDIATE" if steps or meta else "BEGIN")
    row = db.execute("SELECT version,name,icon,updated_at FROM rich_documents WHERE id=?", (doc,)).fetchone()
    if not row or knowledge.is_trashed(db, 'rich:' + doc):
        return request.reply(404, {"error": "找不到文档"})
    version, name, icon, updated_at = row
    accepted = base == version
    if accepted and (steps or meta):
        if steps:
            snapshot = body["content"]
            if snapshot.get("type") != "doc" or not isinstance(snapshot.get("content"), list):
                raise ValueError()
            data = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))
            if len(data.encode()) > limit:
                return request.reply(413, {"error": "文档超过 16 MiB"})
            db.execute("UPDATE rich_documents SET content=? WHERE id=?", (data, doc))
        version += 1
        name, icon = meta.get("name", name), meta.get("icon", icon)
        updated_at = max(time_ns() // 1_000_000, (updated_at or 0) + 1)
        db.execute("UPDATE rich_documents SET name=?,icon=?,version=?,updated_at=? WHERE id=?", (name, icon, version, updated_at, doc))
        db.execute("INSERT INTO rich_changes VALUES(?,?,?,?)",
                   (doc, version, client, json.dumps(steps, ensure_ascii=False, separators=(",", ":"))))
    # A legacy full-document save has no steps to rebase across.
    changes = db.execute("SELECT version,client,steps FROM rich_changes WHERE doc=? AND version>? ORDER BY version LIMIT 16",
                         (doc, base)).fetchall()
    if base > version or len(changes) != min(16, version - base) or any(
            v != base + i for i, (v, _, _) in enumerate(changes, 1)):
        return request.reply(409, {"error": "文档已被旧版编辑器更新，请重新打开或保存当前副本"})
    db.commit()
    request.reply(200, {"version": version, "name": name, "icon": icon, "updatedAt": updated_at, **presence(doc, client, version, caret, accepted),
                        "changes": [{"client": c, "steps": json.loads(s)} for _, c, s in changes]})
