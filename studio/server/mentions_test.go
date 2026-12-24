package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
	if len(users) != 4 {
		t.Fatalf("expected 4 org users, got %d: %#v", len(users), users)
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
