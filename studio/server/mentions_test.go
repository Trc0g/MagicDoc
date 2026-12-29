package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestMentionPathAndExports(t *testing.T) {
	docID := id()
	if got, ok := parseMentionPath("/rich/" + docID + "/mentions"); !ok || got != docID {
		t.Fatalf("expected %q, got %q (%v)", docID, got, ok)
	}
	for _, bad := range []string{"/rich/" + docID, "/rich/short/mentions", "/md/" + docID + "/mentions", "/rich/" + docID + "/mentions/extra"} {
		if _, ok := parseMentionPath(bad); ok {
			t.Fatalf("unexpected match for %q", bad)
		}
	}

	doc := M{
		"type": "doc",
		"content": []any{
			M{
				"type": "paragraph",
				"content": []any{
					M{"type": "text", "text": "请 "},
					M{"type": "mention", "attrs": M{"id": "u-1", "label": "张明_A<1>"}},
					M{"type": "text", "text": " 确认"},
				},
			},
		},
	}
	if md := markdownDoc(doc); md != "请 @张明\\_A\\<1> 确认\n" {
		t.Fatalf("unexpected markdown export: %q", md)
	}
	if txt := strings.TrimSpace(renderDoc(doc, "txt", 0)); txt != "请 @张明_A<1> 确认" {
		t.Fatalf("unexpected text render: %q", txt)
	}
	if h := renderDoc(doc, "html", 0); !strings.Contains(h, `<span class="mention">@张明_A&lt;1&gt;</span>`) {
		t.Fatalf("unexpected html render: %q", h)
	}
}

func TestMentionCandidatesAndNotify(t *testing.T) {
	db := testDatabase(t)
	var card M
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oidc/token":
			respond(w, 200, M{"access_token": r.FormValue("scope"), "expires_in": 300})
		case "/integrations/v1/sessions/check":
			mockSessions(w, r)
		case "/integrations/v1/groups":
			respond(w, 200, M{"items": []M{}})
		case "/integrations/v1/users":
			respond(w, 200, M{"items": []M{
				{"sub": "sub-owner", "name": "张明", "can_share": true, "can_notify": true},
				{"sub": "sub-editor", "name": "林悦", "can_share": true, "can_notify": true},
				{"sub": "sub-viewer", "name": "周意", "can_share": true, "can_notify": true},
				{"sub": "sub-org", "name": "陈浩", "can_share": true, "can_notify": true},
				{"sub": "sub-new", "name": "新成员", "can_share": true, "can_notify": true},
				{"sub": "sub-quiet", "name": "免打扰成员", "can_share": true, "can_notify": false},
			}})
		case "/integrations/v1/notifications":
			card = nil
			check(json.NewDecoder(r.Body).Decode(&card))
			respond(w, 200, M{"sent": len(arr(card["targets"]))})
		default:
			t.Errorf("unexpected mock request: %s", r.URL.Path)
		}
	}))
	defer mock.Close()

	p := &provider{
		issuer: mock.URL, origin: "https://docs.invalid", client: "magicdoc", cookie: "unit",
		directory: true, cards: true, secret: "test-secret", http: mock.Client(),
		groupCache: map[string]*directorySession{},
	}
	a := &app{db: db, auth: p}
	member := func(sub, name string) (string, browser) {
		uid, code := id(), token()
		sk := digest(p.origin + "|" + code)
		_, e := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, name)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$3)", p.issuer, sub, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'magicdoc',$3,'sid',$4,'',$5,$5)", sk, p.issuer, sub, uid, time.Now().Unix()+120)
		check(e)
		tx, e := db.Begin()
		check(e)
		p.remember(tx, sk, M{"access_token": "fake", "expires_in": float64(300)})
		check(tx.Commit())
		return uid, browser{t, a, map[string]*http.Cookie{"unit": {Name: "unit", Value: code}}}
	}

	_, owner := member("sub-owner", "张明")
	editorUID, editor := member("sub-editor", "林悦")
	viewerUID, viewer := member("sub-viewer", "周意")

	docID := str(owner.api("/rich/", M{"name": "需求评审", "content": M{"type": "doc", "content": []any{M{"type": "paragraph"}}}}, 201)["id"])
	owner.api("/personal/share/rich:"+docID, M{"ids": []string{editorUID}, "role": "editor"}, 200)
	owner.api("/personal/share/rich:"+docID, M{"ids": []string{viewerUID}, "role": "viewer"}, 200)

	// Viewer cannot query or send mentions.
	viewer.send("/rich/"+docID+"/mentions", nil, 403)
	viewer.send("/rich/"+docID+"/mentions", M{"ids": []string{"contact:" + digest("sub-org")}}, 403)

	// Non-manager editor can still query all directory members (including ungranted org member 陈浩).
	listing := editor.api("/rich/"+docID+"/mentions", nil, 200)
	if listing["directory"] != true || listing["cards"] != true {
		t.Fatalf("unexpected mention flags: %#v", listing)
	}
	users := arr(listing["users"])
	if len(users) != 6 {
		t.Fatalf("expected 6 org users, got %d: %#v", len(users), users)
	}
	orgID := "contact:" + digest("sub-org")
	ownerContactID := "contact:" + digest("sub-owner")
	var foundOrg, foundOwnerContact bool
	for _, raw := range users {
		u := obj(raw)
		if u["id"] == orgID && u["name"] == "陈浩" && u["canNotify"] == true {
			foundOrg = true
		}
		if u["name"] == "张明" && u["contactId"] == ownerContactID {
			foundOwnerContact = true
		}
	}
	if !foundOrg || !foundOwnerContact {
		t.Fatalf("missing expected mention entries: %#v", users)
	}

	// Mentioning self sends nothing.
	selfRes := editor.api("/rich/"+docID+"/mentions", M{"ids": []string{editorUID}}, 200)
	if number(selfRes["sent"]) != 0 || card != nil {
		t.Fatalf("self mention should not notify: %#v %#v", selfRes, card)
	}

	// Mentioning an org member triggers the same document notification payload as sharing.
	res := editor.api("/rich/"+docID+"/mentions", M{"ids": []string{orgID}}, 200)
	if number(res["sent"]) != 1 || card == nil {
		t.Fatalf("expected notification sent: %#v %#v", res, card)
	}
	if card["integration_id"] != "magicdoc" || card["message_type"] != "document" || card["resource_id"] != docID || card["format"] != "document" || card["title"] != "需求评审" {
		t.Fatalf("unexpected card payload: %#v", card)
	}
	targets := arr(card["targets"])
	if len(targets) != 1 || obj(targets[0])["type"] != "user" || obj(targets[0])["id"] != "sub-org" {
		t.Fatalf("unexpected card targets: %#v", targets)
	}

	// In app mode the notification is a queued app message, even without
	// delegated message scopes. The recipient must be able to open the file.
	a.chat = &chatConfig{id: "test-app"}
	p.cards = false
	card = nil
	entry := editor.api("/rich/"+docID+"/mentions", nil, 200)
	if entry["app"] != true || entry["cards"] != true || entry["reauthorize"] != false {
		t.Fatal(entry)
	}
	newID := "contact:" + digest("sub-new")
	quietID := "contact:" + digest("sub-quiet")
	content := block("doc", block("paragraph",
		M{"type": "mention", "attrs": M{"id": orgID, "label": "陈浩", "mentionKey": "m_org"}},
		M{"type": "mention", "attrs": M{"id": quietID, "label": "免打扰成员", "mentionKey": "m_quiet"}},
		M{"type": "mention", "attrs": M{"id": newID, "label": "新成员", "mentionKey": "m_new"}}))
	editor.api("/rich/"+docID, M{"name": "需求评审", "content": content, "version": 0}, 200)
	quiet := M{"ids": []string{quietID}, "occurrence": "m_quiet", "grantRole": "viewer"}
	if res = editor.api("/rich/"+docID+"/mentions/access", quiet, 200); res["granted"] != "viewer" || res["queued"] != nil {
		t.Fatal("can_notify must not be required for a silent grant", res)
	}
	if res = editor.api("/rich/"+docID+"/mentions", quiet, 200); res["notificationError"] != "target_unavailable" {
		t.Fatal("a grant must not enable notifications to an unavailable recipient", res)
	}
	post := M{"ids": []string{orgID}, "occurrence": "m_org"}
	if res = editor.api("/rich/"+docID+"/mentions", post, 200); res["notificationError"] != "access_required" || res["canGrant"] != true {
		t.Fatal(res)
	}
	var contacts int
	check(db.QueryRow("SELECT count(*) FROM oidc_users WHERE issuer=$1 AND subject IN ('sub-org','sub-new')", p.issuer).Scan(&contacts))
	if contacts != 0 {
		t.Fatal("a prompt alone must not create local accounts")
	}
	invite := M{"ids": []string{newID}, "occurrence": "m_new", "grantRole": "viewer"}
	if res = editor.api("/rich/"+docID+"/mentions", invite, 200); res["granted"] != "viewer" || number(res["queued"]) != 1 {
		t.Fatal("could not invite a new directory contact", res)
	}
	var count int
	check(db.QueryRow(`SELECT count(*) FROM chat_outbox n JOIN file_grants g ON g.file_key=n.file_key AND g.principal=n.recipient
 WHERE n.file_key=$1 AND n.subject='sub-new' AND g.role='viewer' AND n.occurrence='m_new'`, "rich:"+docID).Scan(&count))
	if count != 1 {
		t.Fatal("new contact should have one matching grant and reminder")
	}
	if res = editor.api("/rich/"+docID+"/mentions", invite, 200); number(res["duplicate"]) != 1 || res["granted"] != nil {
		t.Fatal("replaying the directory contact invitation must not notify twice", res)
	}
	share := "/personal/share/rich:" + docID
	policy := obj(owner.api(share, nil, 200)["policy"])
	policy["scope"] = "orgView"
	owner.api(share, M{"action": "settings", "policy": policy}, 200)
	if res = editor.api("/rich/"+docID+"/mentions", post, 200); number(res["queued"]) != 1 || card != nil {
		t.Fatal("expected app notification without a delegated card", res, card)
	}
	var recipient string
	check(db.QueryRow("SELECT recipient FROM chat_outbox WHERE file_key=$1 AND kind='mention' AND subject='sub-org'", "rich:"+docID).Scan(&recipient))
	post["ids"] = []string{recipient}
	if res = editor.api("/rich/"+docID+"/mentions", post, 200); number(res["duplicate"]) != 1 {
		t.Fatal("contact alias should match the same saved occurrence", res)
	}
	var granted bool
	check(db.QueryRow("SELECT EXISTS(SELECT FROM file_grants WHERE file_key=$1 AND principal=$2)", "rich:"+docID, recipient).Scan(&granted))
	if granted {
		t.Fatal("mention granted file access")
	}
}

func TestMentionNotifyDoesNotBlockSaveAndRechecksAccess(t *testing.T) {
	db := testDatabase(t)
	var mu sync.Mutex
	var card M
	var entered chan struct{}
	var release chan struct{}
	armPause := func() (chan struct{}, chan struct{}) {
		mu.Lock()
		defer mu.Unlock()
		e, r := make(chan struct{}), make(chan struct{})
		entered, release = e, r
		return e, r
	}

	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oidc/token":
			respond(w, 200, M{"access_token": r.FormValue("scope"), "expires_in": 300})
		case "/integrations/v1/sessions/check":
			mockSessions(w, r)
		case "/integrations/v1/groups":
			respond(w, 200, M{"items": []M{}})
		case "/integrations/v1/users":
			mu.Lock()
			e, rel := entered, release
			entered, release = nil, nil
			mu.Unlock()
			if e != nil {
				close(e)
				<-rel
			}
			respond(w, 200, M{"items": []M{
				{"sub": "sub-owner", "name": "张明", "can_share": true, "can_notify": true},
				{"sub": "sub-editor", "name": "林悦", "can_share": true, "can_notify": true},
				{"sub": "sub-org", "name": "陈浩", "can_share": true, "can_notify": true},
			}})
		case "/integrations/v1/notifications":
			var got M
			check(json.NewDecoder(r.Body).Decode(&got))
			mu.Lock()
			card = got
			mu.Unlock()
			respond(w, 200, M{"sent": len(arr(got["targets"]))})
		default:
			t.Errorf("unexpected mock request: %s", r.URL.Path)
		}
	}))
	defer mock.Close()

	p := &provider{
		issuer: mock.URL, origin: "https://docs.invalid", client: "magicdoc", cookie: "unit",
		directory: true, cards: true, secret: "test-secret", http: mock.Client(),
		groupCache: map[string]*directorySession{},
	}
	a := &app{db: db, auth: p}
	member := func(sub, name string) (string, browser) {
		uid, code := id(), token()
		sk := digest(p.origin + "|" + code)
		_, e := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, name)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$3)", p.issuer, sub, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'magicdoc',$3,'sid',$4,'',$5,$5)", sk, p.issuer, sub, uid, time.Now().Unix()+120)
		check(e)
		tx, e := db.Begin()
		check(e)
		p.remember(tx, sk, M{"access_token": "fake", "expires_in": float64(300)})
		check(tx.Commit())
		return uid, browser{t, a, map[string]*http.Cookie{"unit": {Name: "unit", Value: code}}}
	}

	_, owner := member("sub-owner", "张明")
	editorUID, editor := member("sub-editor", "林悦")
	orgID := "contact:" + digest("sub-org")

	docID := str(owner.api("/rich/", M{"name": "并发测试", "content": M{"type": "doc", "content": []any{M{"type": "paragraph"}}}}, 201)["id"])
	owner.api("/personal/share/rich:"+docID, M{"ids": []string{editorUID}, "role": "editor"}, 200)

	type postReply struct {
		code int
		body M
	}
	doPost := func(b browser, path string, data M) postReply {
		r := httptest.NewRequest("POST", b.a.auth.origin+path, strings.NewReader(encode(data)))
		r.Header.Set("Origin", b.a.auth.origin)
		r.Header.Set("Content-Type", "application/json")
		for _, cookie := range b.cookies {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		b.a.ServeHTTP(w, r)
		var out M
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return postReply{code: w.Code, body: out}
	}

	// 1. Slow directory lookup during mention POST must not hold a row lock that blocks collaborative saves.
	e1, rel1 := armPause()
	done1 := make(chan postReply, 1)
	go func() {
		done1 <- doPost(editor, "/rich/"+docID+"/mentions", M{"ids": []string{orgID}})
	}()
	select {
	case <-e1:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for mention directory lookup")
	}

	saveDone := make(chan postReply, 1)
	go func() {
		saveDone <- doPost(owner, "/rich/"+docID, M{
			"sync":    true,
			"client":  "11111111-1111-1111-1111-111111111111",
			"version": 0,
			"steps":   []M{{"stepType": "replace", "from": 1, "to": 1, "slice": M{"content": []M{{"type": "text", "text": "hello"}}}}},
			"content": M{"type": "doc", "content": []any{M{"type": "paragraph", "content": []any{M{"type": "text", "text": "hello"}}}}},
		})
	}()
	select {
	case saved := <-saveDone:
		if saved.code != 200 || number(saved.body["version"]) != 1 {
			t.Fatalf("expected saved 200/version 1, got %d %#v", saved.code, saved.body)
		}
	case <-time.After(3 * time.Second):
		close(rel1)
		t.Fatal("collaborative save blocked while mention directory lookup was in flight")
	}
	close(rel1)
	if res := <-done1; res.code != 200 || number(res.body["sent"]) != 1 {
		t.Fatalf("expected mention notification 200/sent=1, got %d %#v", res.code, res.body)
	}

	// 2. If editor is downgraded to viewer while directory lookup is in flight, POST must recheck ACL and send nothing.
	mu.Lock()
	card = nil
	mu.Unlock()
	e2, rel2 := armPause()
	done2 := make(chan postReply, 1)
	go func() {
		done2 <- doPost(editor, "/rich/"+docID+"/mentions", M{"ids": []string{orgID}})
	}()
	select {
	case <-e2:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for second mention directory lookup")
	}
	owner.api("/personal/share/rich:"+docID, M{"ids": []string{editorUID}, "role": "viewer"}, 200)
	close(rel2)
	select {
	case res := <-done2:
		if res.code != 403 {
			t.Fatalf("expected 403 for downgraded editor, got %d %#v", res.code, res.body)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for downgraded mention request")
	}
	mu.Lock()
	gotCard := card
	mu.Unlock()
	if gotCard != nil {
		t.Fatalf("downgraded editor must not trigger notification: %#v", gotCard)
	}
}

func TestChatMentionInvite(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, _ := member("owner")
	editor, eid := member("editor")
	reader, uid := member("reader")
	_, other := member("other")
	mention := M{"type": "mention", "attrs": M{"id": uid, "mentionKey": "mention1"}}
	doc := str(owner.api("/rich/", M{"name": "邀请测试", "content": block("doc", block("paragraph", mention))}, 201)["id"])
	key, path := "rich:"+doc, "/rich/"+doc+"/mentions"
	share := "/personal/share/" + key
	owner.api(share, M{"role": "editor", "ids": []string{eid}}, 200)
	invite := M{"ids": []string{uid}, "occurrence": "mention1"}
	if r := editor.api(path, invite, 200); r["notificationError"] != "access_required" || r["canGrant"] != true {
		t.Fatal("missing invitation prompt", r)
	}
	for _, invalid := range []M{
		{"grantRole": "admin", "ids": []string{uid}},
		{"grantRole": "viewer", "ids": []string{uid, other}},
		{"grantRole": "none", "ids": []string{uid}},
	} {
		owner.send(path, invalid, 400)
	}
	if r := owner.api(path, M{"ids": []string{other}, "occurrence": "mention1", "grantRole": "editor"}, 200); r["notificationError"] != "mention_missing" {
		t.Fatal("invited the wrong user", r)
	}
	reshare := func(enabled bool) {
		p := obj(owner.api(share, nil, 200)["policy"])
		p["reshare"] = enabled
		owner.api(share, M{"action": "settings", "policy": p}, 200)
	}
	reshare(false)
	invite["grantRole"] = "viewer"
	if r := editor.api(path, invite, 200); r["notificationError"] != "access_required" || r["canGrant"] != false {
		t.Fatal("invitation permission was not rechecked", r)
	}
	var grants, notices, events int
	verify := func(want int) {
		t.Helper()
		check(a.db.QueryRow(`SELECT
 (SELECT count(*) FROM file_grants WHERE file_key=$1 AND principal<>$2),
 (SELECT count(*) FROM chat_outbox WHERE file_key=$1),
 (SELECT count(*) FROM activity WHERE event_type='permissions.changed' AND resource=$3 AND actor=$2)`,
			key, eid, doc).Scan(&grants, &notices, &events))
		if grants != want || notices != want || events != want {
			t.Fatal("unexpected grants, notices or audit entries", grants, notices, events)
		}
	}
	verify(0)
	reshare(true)
	if r := editor.api(path, invite, 200); r["granted"] != "viewer" || number(r["queued"]) != 1 {
		t.Fatal("could not confirm invitation", r)
	}
	invite["grantRole"] = "editor"
	if r := editor.api(path, invite, 200); number(r["duplicate"]) != 1 || r["granted"] != nil {
		t.Fatal("changed an existing grant", r)
	}
	verify(1)
	if reader.api("/rich/"+doc, nil, 200)["role"] != "viewer" {
		t.Fatal("confirmation must not upgrade existing permissions")
	}
	owner.api(share, M{"ids": []string{uid}, "role": "none"}, 200)
	if r := editor.api(path, invite, 200); r["notificationError"] != "mention_already_sent" {
		t.Fatal("replayed a revoked invitation", r)
	}
	reader.bootstrap(doc, 403, nil)
	owner.api("/rich/"+doc, M{"name": "邀请测试", "content": block("doc", block("paragraph")), "version": 0}, 200)
	if r := editor.api(path, invite, 200); r["notificationError"] != "mention_missing" {
		t.Fatal("removed mention should never grant access", r)
	}
	reader.bootstrap(doc, 403, nil)
}

func TestChatSavedMentions(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "test-app"}
	owner, oid := member("发起者")
	reader, uid := member("收件人")
	_, unmentioned := member("其他人")
	mention := func(target, key string) M {
		return M{"type": "mention", "attrs": M{"id": target, "label": "任意显示名", "mentionKey": key}}
	}
	content := block("doc", block("paragraph", mention(oid, "m_self")), M{"type": "paragraph", "attrs": M{"blockId": "target123"}, "content": []M{mention(uid, "m_1a")}})
	doc := str(owner.api("/rich/", M{"name": "测试提醒", "content": content}, 201)["id"])
	key := "rich:" + doc
	share := "/personal/share/" + key
	owner.api(share, M{"ids": []string{uid, unmentioned}, "role": "viewer"}, 200)
	path := "/rich/" + doc + "/mentions"
	body := M{"ids": []string{uid}, "occurrence": "m_1a"}
	reader.api(path, body, 403)
	entry := owner.api(path, nil, 200)
	if entry["app"] != true {
		t.Fatal("missing app flag")
	}
	for _, item := range arr(entry["users"]) {
		u := obj(item)
		if u["canNotify"] != (u["id"] != oid) {
			t.Fatal("invalid notification capability", item)
		}
	}
	for _, bad := range []M{
		{"ids": []string{uid}, "occurrence": "m_XX"},
		{"ids": []string{unmentioned}, "occurrence": "m_1a"},
	} {
		if m := owner.api(path, bad, 200); m["notificationError"] != "mention_missing" {
			t.Fatal("unverified mention", m)
		}
	}
	if m := owner.api(path, M{"ids": []string{oid}}, 200); m["notificationError"] != "target_unavailable" {
		t.Fatal("self mention should not notify", m)
	}
	if m := owner.api(path, body, 200); number(m["queued"]) != 1 {
		t.Fatal(m)
	}
	if m := owner.api(path, body, 200); number(m["duplicate"]) != 1 {
		t.Fatal(m)
	}
	var n chatNotice
	check(a.db.QueryRow("SELECT kind,file_key,actor,recipient,subject,occurrence,block_id FROM chat_outbox WHERE file_key=$1", key).Scan(&n.kind, &n.key, &n.actor, &n.recipient, &n.subject, &n.occurrence, &n.block))
	message := func() M {
		c := &request{app: a, r: httptest.NewRequest(http.MethodGet, "/", nil)}
		c.begin()
		defer c.tx.Rollback()
		return c.chatMessage(n)
	}
	if m := message(); n.actor != oid || n.recipient != uid || !strings.Contains(str(m["content"]), "/studio/docs/"+doc+"#block-target123") {
		t.Fatal(n, m)
	}
	owner.api(share, M{"ids": []string{uid}, "role": "none"}, 200)
	if message() != nil {
		t.Fatal("revoked reader received a delayed mention")
	}
	owner.api(share, M{"ids": []string{uid}, "role": "viewer"}, 200)
	owner.api("/rich/"+doc, M{"name": "测试提醒", "content": block("doc", block("paragraph")), "version": 0}, 200)
	if message() != nil {
		t.Fatal("removed mention triggered a delayed send")
	}
}

// No application connection is opened. Chrome exercises the real save and
// enqueue paths, and the queued reminder must point to the persisted block.
func TestChatMentionBrowser(t *testing.T) {
	if os.Getenv("STUDIO_BROWSER_TEST") != "1" {
		t.Skip("set STUDIO_BROWSER_TEST=1 for Chrome integration tests")
	}
	a, member := collaborationFixture(t)
	owner, _ := member("协作甲")
	_, uid := member("协作乙")
	viewer, viewerID := member("协作丙")
	editor, editorID := member("协作丁")
	silent, silentID := member("协作戊")
	a.chat = &chatConfig{id: "test-app"}
	doc := str(owner.api("/rich/", M{"name": "提醒测试", "content": block("doc", block("paragraph", txt("Review", nil)))}, 201)["id"])
	key := "rich:" + doc
	owner.api("/personal/share/"+key, M{"ids": []string{uid}, "role": "viewer"}, 200)
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/check-mentions.cjs")
	cmd.Env = append(os.Environ(), "DOC_URL="+workspaceTestServer(t, a)+"/studio/docs/"+doc, "LEFT="+owner.cookies["test"].Value)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	var count, blocks int
	check(a.db.QueryRow("SELECT count(*),count(DISTINCT nullif(block_id,'')) FROM chat_outbox WHERE file_key=$1 AND kind='mention' AND recipient=$2", key, uid).Scan(&count, &blocks))
	if count != 2 || blocks != 1 {
		t.Fatalf("expected two reminders in the same block, got %d reminders in %d blocks", count, blocks)
	}
	if viewer.api("/rich/"+doc, nil, 200)["role"] != "viewer" || editor.api("/rich/"+doc, nil, 200)["role"] != "editor" {
		t.Fatal("the two recipients did not receive their selected document permissions")
	}
	for _, recipient := range []string{viewerID, editorID} {
		check(a.db.QueryRow("SELECT count(*),count(nullif(block_id,'')) FROM chat_outbox WHERE file_key=$1 AND recipient=$2", key, recipient).Scan(&count, &blocks))
		if count != 1 || blocks != 1 {
			t.Fatalf("expected exactly one anchored reminder per grant, got %d notices with %d anchors", count, blocks)
		}
	}
	if silent.api("/rich/"+doc, nil, 200)["role"] != "viewer" {
		t.Fatal("grant without notification did not give viewer access")
	}
	check(a.db.QueryRow("SELECT count(*) FROM chat_outbox WHERE file_key=$1 AND recipient=$2", key, silentID).Scan(&count))
	if count != 0 {
		t.Fatalf("grant without notification queued %d messages", count)
	}
}
