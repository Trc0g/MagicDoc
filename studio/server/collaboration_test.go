package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func collaborationFixture(t *testing.T) (*app, func(string) (browser, string)) {
	t.Helper()
	db := testDatabase(t)
	issuer := httptest.NewServer(http.HandlerFunc(mockSessions))
	t.Cleanup(issuer.Close)
	p := &provider{issuer: issuer.URL, origin: "https://docs.invalid", cookie: "test", client: "unit",
		http: issuer.Client(), sessions: checkQueue{token: serviceToken{value: "unit", until: now() + 60000}}}
	a := &app{db: db, auth: p, storage: testStorage(t, db)}
	member := func(name string) (browser, string) {
		uid, code := id(), token()
		_, err := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, name)
		check(err)
		_, err = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$2)", p.issuer, uid)
		check(err)
		_, err = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'unit',$3,'test',$3,'',$4,$4)", digest(p.origin+"|"+code), p.issuer, uid, time.Now().Unix()+120)
		check(err)
		return browser{t, a, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}, uid
	}
	return a, member
}

func collaborationTestUsers(t *testing.T) (*app, browser, string, browser, string) {
	t.Helper()
	a, member := collaborationFixture(t)
	left, owner := member("协作甲")
	right, uid := member("协作乙")
	return a, left, owner, right, uid
}

func TestCollaborationSocket(t *testing.T) {
	for _, kind := range []string{"md", "rich"} {
		t.Run(kind, func(t *testing.T) {
			a, owner, leftID, editor, rightID := collaborationTestUsers(t)
			srv := httptest.NewServer(a)
			defer srv.Close()
			path, body := "/", M{"name": "文档.md", "text": ""}
			if kind == "rich" {
				path, body = "/rich/", M{"name": "文档", "content": block("doc", block("paragraph"))}
			}
			doc := str(owner.api(path, body, 201)["id"])
			connect := func(b browser, account, origin string, want int) *websocket.Conn {
				t.Helper()
				ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
				defer cancel()
				h := http.Header{}
				h.Set("Origin", origin)
				h.Set("Cookie", b.cookies["test"].String())
				ws, res, err := websocket.Dial(ctx, srv.URL+"/collaboration/"+kind+"/"+doc+"?account="+account, &websocket.DialOptions{HTTPHeader: h})
				if ws != nil {
					t.Cleanup(func() { ws.CloseNow() })
				}
				if res == nil || res.StatusCode != want || want == 101 && err != nil {
					t.Fatalf("upgrade wanted %d got %v (%v)", want, res, err)
				}
				return ws
			}
			origin := a.auth.origin
			connect(owner, leftID, "https://other.invalid", 403)
			connect(owner, leftID, "", 403)
			connect(owner, rightID, origin, 401)
			connect(editor, rightID, origin, 403)
			share := func(role string) {
				owner.api("/personal/share/"+kind+":"+doc, M{"action": "grant", "ids": []string{rightID}, "role": role}, 200)
			}
			share("editor")
			left, right := connect(owner, leftID, origin, 101), connect(editor, rightID, origin, 101)
			receive := func(ws *websocket.Conn) M {
				t.Helper()
				ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
				defer cancel()
				var msg M
				if err := wsjson.Read(ctx, ws, &msg); err != nil {
					t.Fatal(err)
				}
				return msg
			}
			hint := func(ws *websocket.Conn, kind string) {
				t.Helper()
				msg := receive(ws)
				if len(msg) != 1 || msg["type"] != kind {
					t.Fatalf("expected %s notification only, got %v", kind, msg)
				}
			}
			exchange := func(ws *websocket.Conn, req M, status int) M {
				t.Helper()
				ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
				defer cancel()
				if err := wsjson.Write(ctx, ws, req); err != nil {
					t.Fatal(err)
				}
				res := receive(ws)
				if res["status"] != float64(status) {
					t.Fatalf("expected %d, got %v", status, res)
				}
				return obj(res["body"])
			}
			lid, rid := id()+"-000", id()+"-000"
			poll := func(client string, version int) M {
				if kind == "rich" {
					return M{"version": version, "sync": true, "client": client, "caret": M{"head": 1}}
				}
				return M{"version": version, "updates": []M{}, "cursor": M{"clientID": client, "anchor": 0, "head": 0}}
			}
			exchange(left, poll(lid, 0), 200)
			hint(right, "presence")
			res := exchange(right, poll(rid, 0), 200)
			if len(arr(res["peers"])) != 1 || len(arr(res["people"])) != 2 {
				t.Fatal(res)
			}
			hint(left, "presence")
			// Expiry refresh alone must not trigger a ping-pong of notifications.
			exchange(right, poll(rid, 0), 200)
			exchange(left, poll(lid, 0), 200)
			edit := poll(lid, 0)
			rev := 1
			if kind == "md" {
				rev = 2
				edit["updates"] = []M{
					{"clientID": lid, "changes": []any{[]any{0, "🙂"}}},
					{"clientID": lid, "changes": []any{2, []any{0, "文"}}},
				}
			} else {
				edit["meta"] = M{"name": "改名"}
			}
			if res := exchange(left, edit, 200); number(res["version"]) != int64(rev) {
				t.Fatal(res)
			}
			hint(right, "changed")
			// An acknowledgement lost in transit is safe to retry via HTTP.
			if res := owner.api(path+doc, edit, 200); number(res["version"]) != int64(rev) {
				t.Fatal(res)
			}
			if kind == "md" && owner.api(path+doc, nil, 200)["text"] != "🙂文" {
				t.Fatal("batch snapshot")
			}
			stream := poll(rid, 0)
			stream["stream"] = true
			if res := exchange(right, stream, 200); number(res["version"]) != int64(rev) {
				t.Fatal(res)
			}
			// Keep mixed clients (HTTP fallback + WebSocket tabs) in sync.
			v := poll(id()+"-000", rev)
			if kind == "rich" {
				v["meta"] = M{"name": "HTTP"}
			} else {
				v["updates"] = []M{{"clientID": obj(v["cursor"])["clientID"], "changes": []any{3, []any{0, "!"}}}}
			}
			owner.api(path+doc, v, 200)
			rev++
			hint(left, "changed")
			delta := receive(right)
			if delta["type"] != "changed" || delta["status"] != float64(200) || delta["from"] != float64(rev-1) || obj(delta["body"])["version"] != float64(rev) {
				t.Fatalf("unexpected delta: %v", delta)
			}
			field := "changes"
			if kind == "md" {
				field = "updates"
			}
			if len(arr(obj(delta["body"])[field])) != 1 {
				t.Fatal(delta)
			}
			// The reader must not receive another delta after losing access.
			share("none")
			v = poll(id()+"-000", rev)
			if kind == "rich" {
				v["meta"] = M{"name": "private"}
			} else {
				v["updates"] = []M{{"clientID": obj(v["cursor"])["clientID"], "changes": []any{4, []any{0, "!"}}}}
			}
			owner.api(path+doc, v, 200)
			rev++
			hint(left, "changed")
			hint(right, "changed")
			// Do not rely on the handshake's original permissions or login.
			share("viewer")
			denied := poll(rid, rev)
			if kind == "rich" {
				denied["meta"] = M{"name": "不可写"}
			} else {
				denied["updates"] = []M{{"clientID": rid, "changes": []any{5, []any{0, "!"}}}}
			}
			exchange(right, denied, 403)
			_, err := a.db.Exec("DELETE FROM oidc_sessions WHERE user_id=$1", leftID)
			check(err)
			// A final presence hint may be queued as the other socket exits.
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			check(wsjson.Write(ctx, left, poll(lid, rev)))
			for {
				msg := receive(left)
				if msg["type"] == "presence" {
					continue
				}
				if msg["status"] != float64(401) {
					t.Fatal(msg)
				}
				break
			}
		})
	}
}

func TestMarkdownBatchConflict(t *testing.T) {
	a, b, _, _, _ := collaborationTestUsers(t)
	doc := str(b.api("/", M{"name": "合并.md", "text": ""}, 201)["id"])
	client := id() + "-000"
	batch := []M{{"clientID": client, "changes": []any{[]any{0, "a"}}}, {"clientID": client, "changes": []any{2}}}
	b.api("/"+doc, M{"version": 0, "updates": batch}, 400)
	if v := b.api("/"+doc, nil, 200); number(v["version"]) != 0 || v["text"] != "" {
		t.Fatal("partial batch committed")
	}
	batch[1]["changes"] = []any{1, []any{0, "b"}}
	res := b.api("/"+doc, M{"version": 0, "updates": batch}, 200)
	if encode(res["updates"]) != encode(batch) {
		t.Fatal(res)
	}
	_, err := a.db.Exec("DELETE FROM changes WHERE doc=$1 AND version=1", doc)
	check(err)
	b.api("/"+doc, M{"version": 0, "updates": []M{}}, 409)
}
