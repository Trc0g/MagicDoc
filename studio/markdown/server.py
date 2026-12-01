"""Local workspace Markdown store. SQLite commits text and its CM change log atomically."""
import json
import re
import sqlite3
import uuid
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

DB = Path("/var/lib/euro-office/documentserver/markdown/workspace.sqlite3")
LIMIT = 2 * 1024 * 1024


def apply_change(text, sections):
    # CodeMirror offsets count UTF-16 code units, including two for emoji.
    source = text.encode("utf-16-le")
    result, cursor = bytearray(), 0
    if not isinstance(sections, list):
        raise ValueError()
    for section in sections:
        keep = type(section) is int
        if not keep and not (isinstance(section, list) and section):
            raise ValueError()
        n = section if keep else section[0]
        if type(n) is not int or n < 0 or cursor + 2*n > len(source):
            raise ValueError()
        end = cursor + 2*n
        result.extend(source[cursor:end] if keep else "\n".join(section[1:]).encode("utf-16-le"))
        cursor = end
    if cursor != len(source):
        raise ValueError()
    value = result.decode("utf-16-le")
    if len(value.encode()) > LIMIT:
        raise ValueError("文档超过 2 MiB")
    return value


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def handle_request(self):
        u = urlsplit(self.path)
        with closing(sqlite3.connect(DB, timeout=10)) as db, db:
            if self.command == "POST":
                size = int(self.headers.get("Content-Length", 0))
                if self.headers.get_content_type() != "application/json" or not 0 < size <= LIMIT*3:
                    return self.reply(400, {"error": "无效的文档请求"})
                body = json.loads(self.rfile.read(size))
                db.execute("BEGIN IMMEDIATE")
            if u.path == "/":
                if self.command == "GET":
                    return self.reply(200, [{"id": i, "name": n} for i,n in db.execute("SELECT id,name FROM docs ORDER BY rowid DESC")])
                text, name = body["text"], body["name"].strip()
                if not name.lower().endswith(".md") or not 3 < len(name) <= 180 or re.search(r"[/\\\x00-\x1f]", name) or len(text.encode()) > LIMIT:
                    raise ValueError("文件名或文件大小不符合要求")
                i = uuid.uuid4().hex
                orig, idx = name[:-3], 1
                while db.execute("SELECT 1 FROM docs WHERE name=?", (name,)).fetchone():
                    idx += 1
                    name = f"{orig} ({idx}).md"
                db.execute("INSERT INTO docs VALUES(?,?,?,0)", (i,name,text.replace("\r\n","\n").replace("\r","\n")))
                db.commit()
                return self.reply(201, {"id": i, "name": name})
            if not re.fullmatch(r"/[a-f0-9]{32}", u.path):
                return self.reply(404, {"error":"找不到文档"})
            i = u.path[1:]
            if self.command == "GET":
                db.execute("BEGIN")
            row = db.execute("SELECT name,text,version FROM docs WHERE id=?", (i,)).fetchone()
            if not row:
                return self.reply(404, {"error":"找不到文档"})
            name, text, version = row
            if self.command == "GET" and not u.query:
                return self.reply(200, {"name":name,"text":text,"version":version})
            base = body["version"] if self.command == "POST" else int(parse_qs(u.query)["since"][0])
            if type(base) is not int or not 0 <= base <= version:
                raise ValueError()
            if self.command == "POST" and base == version:
                changes = body["updates"]
                if not isinstance(changes,list) or not 1 <= len(changes) <= 100:
                    raise ValueError()
                for update in changes:
                    if not re.fullmatch(r"[0-9a-f-]{36}", update["clientID"]):
                        raise ValueError()
                    text = apply_change(text, update["changes"])
                    version += 1
                    db.execute("INSERT INTO edits VALUES(?,?,?)", (i,version,json.dumps(update,separators=(",",":"))))
                db.execute("UPDATE docs SET text=?,version=? WHERE id=?", (text,version,i))
            updates = [json.loads(raw) for raw, in db.execute("SELECT data FROM edits WHERE id=? AND version>? ORDER BY version LIMIT 100",(i,base))]
            db.commit()
            self.reply(200, {"updates":updates,"version":version})

    def dispatch(self):
        try:
            self.handle_request()
        except (ValueError, TypeError, KeyError, AttributeError, IndexError):
            self.reply(400, {"error":"无效的 Markdown 文档或编辑内容"})
        except sqlite3.Error:
            self.reply(503, {"error":"暂时无法保存 Markdown 文档"})

    do_GET = do_POST = dispatch


if __name__ == "__main__":
    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DB)) as db:
        db.executescript("""PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,name TEXT UNIQUE,text TEXT NOT NULL,version INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS edits(id TEXT,version INTEGER,data TEXT NOT NULL,PRIMARY KEY(id,version));""")
    ThreadingHTTPServer(("127.0.0.1", 3017), Handler).serve_forever()
