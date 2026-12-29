package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func chatAnswer(cursor int64, sender, conversation, message, option string) chatEvent {
	return chatEvent{Cursor: cursor, Event: "choice.response_created", Payload: json.RawMessage(encode(M{
		"sender": M{"id": sender, "type": "user"}, "conversation": M{"id": conversation},
		"choice_message": M{"id": message}, "response": M{"option_ids": []string{option}},
	}))}
}

// Exercise the full app loop with the real websocket, PostgreSQL, access
// request, approval and grant handlers. No real server or credentials.
func TestChatApplicationRoundTrip(t *testing.T) {
	a, member := collaborationFixture(t)
	owner, _ := member("owner")
	creator, cid := member("creator")
	reader, uid := member("reader")
	root := str(owner.api("/knowledge/", M{"action": "create", "name": "知识库"}, 201)["id"])
	owner.api("/knowledge/", M{"action": "grant", "node": root, "principal": cid, "role": "editor"}, 200)
	opened := make(chan *websocket.Conn, 4)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		opened <- conn
	}))
	defer srv.Close()
	a.chat = &chatConfig{id: "app-" + id(), secret: "test-secret", endpoint: "wss" + strings.TrimPrefix(srv.URL, "https") + "/api/app/ws", client: srv.Client()}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	doc := str(creator.api("/rich/", M{"name": "测试[文档](链接)", "node": root, "content": block("doc", block("paragraph"))}, 201)["id"])
	link := "/links/" + doc
	for range 2 {
		reader.api(link, M{"action": "request", "role": "editor"}, 200)
	}
	stopped := make(chan struct{})
	go func() { defer close(stopped); a.chatLoop(ctx) }()
	defer func() {
		cancel()
		select {
		case <-stopped:
		case <-time.After(3 * time.Second):
			t.Error("chat loop leaked after cancel")
		}
	}()
	connect := func() *websocket.Conn {
		t.Helper()
		select {
		case peer := <-opened:
			t.Cleanup(func() { _ = peer.CloseNow() })
			return peer
		case <-ctx.Done():
			t.Fatal(ctx.Err())
			return nil
		}
	}
	peer := connect()
	read := func(method string) M {
		t.Helper()
		var frame M
		if err := wsjson.Read(ctx, peer, &frame); err != nil || frame["method"] != method {
			t.Fatalf("expected %s, got %v, %v", method, frame, err)
		}
		return frame
	}
	send := func(frame M) {
		t.Helper()
		if err := wsjson.Write(ctx, peer, frame); err != nil {
			t.Fatal(err)
		}
	}
	ok := func(frame M, payload M) {
		send(M{"v": 1, "kind": "response", "reply_to": frame["id"], "ok": true, "payload": payload})
	}
	first := read("message.send")
	if err := a.runChat(ctx); err != nil || len(opened) != 0 {
		t.Fatal("second replica connected", err)
	}
	payload := obj(first["payload"])
	choice := obj(payload["message"])
	want := "**文档访问申请**\n\nreader 申请编辑 [《测试\\[文档\\]\\(链接\\)》](https://docs.invalid/studio/docs/" + doc + ")"
	if obj(payload["target"])["user_id"] != cid || choice["type"] != "choice" || choice["selection"] != "single" ||
		choice["content_type"] != "markdown" || choice["content"] != want {
		t.Fatal(payload)
	}
	options := arr(choice["options"])
	if len(options) != 2 || obj(options[0])["id"] != "approve" || obj(options[0])["label"] != "同意编辑" ||
		obj(options[1])["id"] != "reject" || obj(options[1])["label"] != "拒绝" {
		t.Fatal(options)
	}
	send(M{"v": 1, "kind": "response", "reply_to": first["id"], "ok": false, "error": M{"code": "rate_limited", "retry_after_seconds": 1}})
	second := read("message.send")
	if encode(first) != encode(second) {
		t.Fatal("rate limit changed send ID or body")
	}
	// Simulate a lost message.send receipt. The peer will replay a user
	// response before returning the original delivery receipt.
	_ = peer.CloseNow()
	peer = connect()
	event := chatAnswer(7, cid, "chat", "question", "approve")
	send(M{"v": 1, "kind": "event", "event": event.Event, "cursor": event.Cursor, "payload": event.Payload})
	ack := read("events.ack")
	if number(obj(ack["payload"])["cursor"]) != 7 {
		t.Fatal(ack)
	}
	ok(ack, M{"cursor": 7})
	reader.bootstrap(doc, 403, nil)
	resent := read("message.send")
	if encode(resent) != encode(first) {
		t.Fatal("lost response changed request")
	}
	ok(resent, M{"message": M{"id": "question"}, "conversation": M{"id": "chat"}})
	result := read("message.send")
	body := obj(result["payload"])
	if obj(body["target"])["user_id"] != uid || !strings.Contains(str(obj(body["message"])["content"]), "申请已通过") {
		t.Fatal(body)
	}
	ok(result, M{"message": M{"id": "decision"}, "conversation": M{"id": "chat2"}})
	if reader.api("/rich/"+doc, nil, 200)["role"] != "editor" {
		t.Fatal("chat approval was not applied")
	}
	send(M{"v": 1, "kind": "event", "event": event.Event, "cursor": 8, "payload": event.Payload})
	ok(read("events.ack"), M{"cursor": 8})
	var total int
	check(a.db.QueryRow("SELECT count(*) FROM chat_outbox WHERE app_id=$1", a.chat.id).Scan(&total))
	if total != 2 {
		t.Fatalf("duplicate approval or notification, got %d", total)
	}
}

func TestChatOwnerFallback(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, oid := member("owner")
	creator, cid := member("creator")
	reader, uid := member("reader")
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	create := func() string {
		doc := str(creator.api("/", M{"name": "已转移.md", "text": ""}, 201)["id"])
		_, err := a.db.Exec("UPDATE files SET owner_id=$2 WHERE id=$1", doc, oid)
		check(err)
		return doc
	}
	ask := func(b browser, doc string) { b.api("/links/"+doc, M{"action": "request", "role": "viewer"}, 200) }
	claim := func(actor, recipient string) chatNotice {
		t.Helper()
		n, msg, _, err := a.nextChat(ctx)
		if err != nil || msg == nil || msg["type"] != "choice" || n.recipient != recipient || n.actor != actor {
			t.Fatal("unexpected application recipient", n, msg, err)
		}
		return n
	}
	// The original author must never get their own request.
	ask(creator, create())
	claim(cid, oid)
	// The owner changes the share policy between submission and delivery.
	doc := create()
	share := "/personal/share/md:" + doc
	owner.api(share, M{"ids": []string{cid}, "role": "editor"}, 200)
	ask(reader, doc)
	p := obj(owner.api(share, nil, 200)["policy"])
	p["reshare"] = false
	owner.api(share, M{"action": "settings", "policy": p}, 200)
	if _, msg, worked, err := a.nextChat(ctx); err != nil || msg != nil || !worked {
		t.Fatal("sent to ineligible creator", msg, err)
	}
	claim(uid, oid)
	// A definitive refusal by the chat server can be retried for the
	// current owner. No approval payload may use the original RPC id.
	doc = create()
	owner.api("/personal/share/md:"+doc, M{"ids": []string{cid}, "role": "editor"}, 200)
	ask(reader, doc)
	w, peer := chatWirePeer(t, ctx)
	done := make(chan error, 1)
	go func() { _, _, err := a.sendNextChat(ctx, w); done <- err }()
	var frame M
	check(wsjson.Read(ctx, peer, &frame))
	if obj(obj(frame["payload"])["target"])["user_id"] != cid {
		t.Fatal("creator not selected", frame)
	}
	choice := obj(obj(frame["payload"])["message"])
	options := arr(choice["options"])
	if !strings.Contains(str(choice["content"]), "申请查看 [《") || len(options) != 2 || obj(options[0])["label"] != "同意查看" {
		t.Fatal("wrong permission in view request", choice)
	}
	check(wsjson.Write(ctx, peer, M{"v": 1, "kind": "response", "reply_to": frame["id"], "ok": false, "error": M{"code": "invalid_target"}}))
	check(<-done)
	if claim(uid, oid).id == frame["id"] {
		t.Fatal("owner reused creator RPC id")
	}
	if _, _, worked, err := a.nextChat(ctx); err != nil || worked {
		t.Fatal("unexpected extra recipient", err)
	}
}

func TestChatConcurrentApproval(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, _ := member("owner")
	creator, cid := member("creator")
	reader, uid := member("reader")
	const inbox = "/personal/access-requests"
	root := str(owner.api("/knowledge/", M{"action": "create", "name": "项目库"}, 201)["id"])
	owner.api("/knowledge/", M{"action": "grant", "node": root, "principal": cid, "role": "editor"}, 200)
	doc := str(creator.api("/", M{"node": root, "name": "设计.md", "text": ""}, 201)["id"])
	reader.api("/links/"+doc, M{"action": "request", "role": "viewer"}, 200)

	// The creator and the owner make opposing decisions on the same revision.
	start := make(chan struct{})
	submit := func(b browser, action string) <-chan int {
		item := obj(arr(b.api(inbox, nil, 200)["items"])[0])
		item["action"] = action
		req := httptest.NewRequest("POST", a.auth.origin+inbox, strings.NewReader(encode(item)))
		req.Header.Set("Origin", a.auth.origin)
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(b.cookies["test"])
		result := make(chan int, 1)
		go func() {
			w := httptest.NewRecorder()
			<-start
			a.ServeHTTP(w, req)
			result <- w.Code
		}()
		return result
	}
	approved, rejected := submit(creator, "approve"), submit(owner, "reject")
	close(start)
	approve, reject := <-approved, <-rejected
	var count int
	var result string
	check(a.db.QueryRow(`SELECT count(*),coalesce(min(kind),'') FROM chat_outbox
 WHERE app_id=$1 AND recipient=$2 AND kind IN ('approved','rejected')`, a.chat.id, uid).Scan(&count, &result))
	if count != 1 || number(owner.api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("expected a single decision and no pending request", count, result)
	}
	switch {
	case approve == 200 && reject == 409 && result == "approved":
		reader.bootstrap(doc, 200, nil)
	case reject == 200 && approve == 409 && result == "rejected":
		reader.bootstrap(doc, 403, nil)
	default:
		t.Fatal("inconsistent concurrent decisions", approve, reject, result)
	}
}

func TestChatDecisionBinding(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, oid := member("owner")
	_, aid := member("manager")
	reader, uid := member("reader")
	doc := str(owner.api("/", M{"name": "秘密.md", "text": "applicant cannot see this"}, 201)["id"])
	key := "md:" + doc
	link, share := "/links/"+doc, "/personal/share/"+key
	grant := func(role string) { owner.api(share, M{"ids": []string{aid}, "role": role}, 200) }
	grant("admin")
	ask := func(role string) { reader.api(link, M{"action": "request", "role": role}, 200) }
	ask("viewer")
	ctx := t.Context()
	bind := func(tag string) {
		_, e := a.db.Exec(`UPDATE chat_outbox SET state='sent',conversation_id='private',message_id=$2||recipient
 WHERE app_id=$1 AND kind='request' AND state='pending'`, a.chat.id, tag)
		check(e)
	}
	bind("first")
	// Old versions also sent this request to a second manager. Keep
	// previously issued cards bound to their original recipient and ACL.
	_, err := a.db.Exec(`INSERT INTO chat_outbox(issuer,app_id,kind,file_key,actor,recipient,subject,occurrence,role,state,conversation_id,message_id)
 SELECT issuer,app_id,kind,file_key,actor,$2,$2,occurrence,role,state,conversation_id,'first'||$2 FROM chat_outbox WHERE app_id=$1 AND kind='request'`, a.chat.id, aid)
	check(err)
	var cursor int64
	answer := func(sender, conv, msg, choice string, want bool) {
		t.Helper()
		cursor++
		check(a.recordChoice(ctx, chatAnswer(cursor, sender, conv, msg, choice)))
		got, err := a.applyChatReply(ctx)
		if err != nil || got != want {
			t.Fatal("processed", got, "expected", want, err)
		}
	}
	answer(uid, "private", "first"+oid, "approve", false)
	answer(oid, "wrong", "first"+aid, "approve", false)
	answer(oid, "private", "first"+oid, "admin", false)
	answer(aid, "private", "first"+oid, "approve", false)
	reader.bootstrap(doc, 403, nil)
	grant("none")
	answer(aid, "private", "first"+aid, "approve", true)
	reader.bootstrap(doc, 403, nil)
	ask("editor")
	answer(oid, "private", "first"+oid, "approve", true)
	reader.bootstrap(doc, 403, nil)
	bind("second")
	answer(oid, "private", "second"+oid, "reject", true)
	reader.bootstrap(doc, 403, nil)
	if number(owner.api("/personal/access-requests", nil, 200)["total"]) != 0 {
		t.Fatal("rejection did not clear request")
	}
	var rejected, stale int
	check(a.db.QueryRow(`SELECT count(*) FILTER(WHERE kind='rejected'),count(*) FILTER(WHERE kind='stale') FROM chat_outbox WHERE app_id=$1`, a.chat.id).Scan(&rejected, &stale))
	if rejected != 1 || stale != 2 {
		t.Fatal("missing outcome", rejected, stale)
	}
	ask("editor")
	bind("third")
	// The workbench wins, and the old application message cannot grant a
	// subsequent request even when it has the same applicant and role.
	item := obj(arr(owner.api("/personal/access-requests", nil, 200)["items"])[0])
	item["action"] = "reject"
	owner.api("/personal/access-requests", item, 200)
	ask("editor")
	answer(oid, "private", "third"+oid, "approve", true)
	reader.bootstrap(doc, 403, nil)
	item = obj(arr(owner.api("/personal/access-requests", nil, 200)["items"])[0])
	item["action"] = "approve"
	owner.api(share, item, 200)
	reader.bootstrap(doc, 200, nil)
	var approved int
	check(a.db.QueryRow(`SELECT count(*) FROM chat_outbox WHERE app_id=$1 AND kind='approved' AND recipient=$2`, a.chat.id, uid).Scan(&approved))
	if approved != 1 {
		t.Fatal("missing workbench decision")
	}
}

// A creator can be an ordinary group editor. The other members of a
// management group keep their inbox, but must not receive private copies.
func TestChatGroupCreator(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, oid := member("owner")
	creator, cid := member("creator")
	manager, mid := member("manager")
	reader, uid := member("reader")
	var offline, removed atomic.Bool
	base := a.auth.http.Transport
	a.auth.http = &http.Client{Transport: editorTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/integrations/v1/memberships/check" {
			return base.RoundTrip(r)
		}
		w := httptest.NewRecorder()
		if offline.Load() {
			w.WriteHeader(503)
			return w.Result(), nil
		}
		var b struct{ Checks []checkKey }
		check(json.NewDecoder(r.Body).Decode(&b))
		var items []M
		for _, k := range b.Checks {
			if (k.Group != "editors" && k.Group != "managers") || k.SID == "" {
				t.Error("unscoped check")
			}
			member := k.Subject == cid && k.Group == "editors" && !removed.Load() || k.Subject == mid && k.Group == "managers"
			items = append(items, M{"group_id": k.Group, "subject": k.Subject, "sid": k.SID, "member": member, "valid_until": time.Now().Add(5 * time.Second)})
		}
		respond(w, 200, M{"items": items})
		return w.Result(), nil
	})}
	a.auth.directory = true
	a.auth.memberships.token = serviceToken{value: "unit", until: now() + 60000}
	root := str(owner.api("/knowledge/", M{"action": "create", "name": "群编辑知识库"}, 201)["id"])
	prefix := "group:" + a.auth.issuer + "|"
	_, err := a.db.Exec("INSERT INTO folder_grants VALUES($1,$2,'editor')", root, prefix+"editors")
	check(err)
	doc := str(creator.api("/rich/", M{"name": "群管理", "node": root, "content": block("doc", block("paragraph"))}, 201)["id"])
	key := "rich:" + doc
	_, err = a.db.Exec("INSERT INTO file_grants VALUES($1,$2,'admin')", key, prefix+"managers")
	check(err)
	reader.api("/links/"+doc, M{"action": "request", "role": "viewer"}, 200)
	ctx := t.Context()
	if number(manager.api("/personal/access-requests", nil, 200)["total"]) != 1 || number(creator.api("/personal/access-requests", nil, 200)["total"]) != 1 {
		t.Fatal("group administrator or eligible creator missing from inbox")
	}
	var count int
	check(a.db.QueryRow("SELECT count(*) FROM chat_outbox WHERE app_id=$1", a.chat.id).Scan(&count))
	if count != 1 {
		t.Fatal("more than one candidate", count)
	}
	n, msg, _, err := a.nextChat(ctx)
	if err != nil || msg == nil || n.recipient != cid || n.actor != uid {
		t.Fatal("expected only creator", n, err)
	}
	_, err = a.db.Exec("UPDATE chat_outbox SET state='sent',conversation_id='private',message_id='question' WHERE app_id=$1 AND recipient=$2", a.chat.id, cid)
	check(err)
	check(a.recordChoice(ctx, chatAnswer(1, cid, "private", "question", "approve")))
	offline.Store(true)
	a.auth.memberships.invalidate(cid, "test")
	ok, err := a.applyChatReply(ctx)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	check(a.db.QueryRow("SELECT count(*) FROM chat_replies WHERE app_id=$1 AND processed_at IS NULL AND ready>now()", a.chat.id).Scan(&count))
	if count != 1 {
		t.Fatal("temporary membership outage permanently consumed answer")
	}
	offline.Store(false)
	removed.Store(true)
	a.auth.memberships.invalidate(cid, "test")
	_, err = a.db.Exec("UPDATE chat_replies SET ready=now() WHERE app_id=$1", a.chat.id)
	check(err)
	ok, err = a.applyChatReply(ctx)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	reader.bootstrap(doc, 403, nil)
	check(a.db.QueryRow("SELECT count(*) FROM access_requests WHERE file_key=$1", key).Scan(&count))
	if count != 1 {
		t.Fatal("former group member processed an application")
	}
	reader.api("/links/"+doc, M{"action": "request", "role": "editor"}, 200)
	for range 3 {
		n, msg, _, err = a.nextChat(ctx)
		check(err)
		if msg != nil && n.kind == "request" {
			if n.recipient != oid || n.actor != uid {
				t.Fatal("wrong fallback", n)
			}
			return
		}
	}
	t.Fatal("no owner fallback")
}

func TestChatLeaderHandoverAndReplay(t *testing.T) {
	a, _ := collaborationFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	opened := make(chan *websocket.Conn, 2)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peer, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		opened <- peer
	}))
	defer srv.Close()
	a.chat = &chatConfig{id: "app-" + id(), secret: "test-secret", endpoint: "wss" + strings.TrimPrefix(srv.URL, "https") + "/api/app/ws", client: srv.Client()}
	for replica := 1; replica <= 2; replica++ {
		life, stop := context.WithCancel(ctx)
		done := make(chan error, 1)
		go func() { done <- a.runChat(life) }()
		var peer *websocket.Conn
		select {
		case peer = <-opened:
		case err := <-done:
			stop()
			t.Fatal("leadership not acquired", replica, err)
		case <-ctx.Done():
			stop()
			t.Fatal(ctx.Err())
		}
		// Simulate a replay batch larger than the client buffer. Hold all ACK
		// responses until the server has finished writing that batch.
		const count = 170
		for i := 1; i <= count; i++ {
			frame := M{"v": 1, "kind": "event", "event": "message.created", "cursor": i}
			if i == count {
				e := chatAnswer(count, "subject", "thread", "message", "reject")
				frame["event"], frame["payload"] = e.Event, e.Payload
			}
			check(wsjson.Write(ctx, peer, frame))
		}
		var last int64
		for last < count {
			var frame M
			check(wsjson.Read(ctx, peer, &frame))
			if frame["method"] != "events.ack" {
				t.Fatal(frame)
			}
			value := number(obj(frame["payload"])["cursor"])
			if value <= last || value > count {
				t.Fatal("invalid cumulative ACK", value)
			}
			last = value
			check(wsjson.Write(ctx, peer, M{"v": 1, "kind": "response", "reply_to": frame["id"], "ok": true, "payload": M{"cursor": value}}))
		}
		var stored int
		check(a.db.QueryRow("SELECT count(*) FROM chat_replies WHERE app_id=$1", a.chat.id).Scan(&stored))
		if stored != 1 {
			t.Fatal("ACK before durable deduplication", stored)
		}
		stop()
		peer.CloseNow()
		select {
		case <-done:
		case <-ctx.Done():
			t.Fatal("leader failed to release session")
		}
	}
}
