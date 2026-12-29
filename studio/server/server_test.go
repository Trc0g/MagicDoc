package main

import (
	"crypto/rand"
	"crypto/rsa"

	"database/sql"
	"encoding/json"

	"github.com/golang-jwt/jwt/v5"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCodeMirrorUTF16(t *testing.T) {
	if apply("文🙂档", []any{float64(3), []any{float64(1), "字", "a"}}) != "文🙂字\na" {
		t.Fatal("UTF-16 offsets lost")
	}
	defer func() {
		if recover() == nil {
			t.Fatal("split surrogate accepted")
		}
	}()
	apply("🙂", []any{float64(1), []any{float64(1)}})
}

type browser struct {
	t       *testing.T
	a       *app
	cookies map[string]*http.Cookie
}

func (b browser) send(path string, data any, status int) *httptest.ResponseRecorder {
	return b.sendAs(path, data, status, "")
}
func (b browser) sendAs(path string, data any, status int, account string) *httptest.ResponseRecorder {
	method, content, payload := "GET", "", ""
	if data != nil {
		method = "POST"
		if f, ok := data.(url.Values); ok {
			payload = f.Encode()
			content = "application/x-www-form-urlencoded"
		} else {
			payload = encode(data)
			content = "application/json"
		}
	}
	r := httptest.NewRequest(method, b.a.auth.origin+path, strings.NewReader(payload))
	r.Header.Set("Origin", b.a.auth.origin)
	if account != "" {
		r.Header.Set("X-MagicDoc-Account", account)
	}
	r.Header.Set("Content-Type", content)
	for _, cookie := range b.cookies {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	b.a.ServeHTTP(w, r)
	if w.Code != status {
		b.t.Fatalf("%s %s: got %d expected %d", method, strings.Split(path, "?")[0], w.Code, status)
	}
	for _, v := range w.Result().Cookies() {
		b.cookies[v.Name] = v
	}
	return w
}
func (b browser) api(path string, data any, status int) M {
	w := b.send(path, data, status)
	var result M
	check(json.Unmarshal(w.Body.Bytes(), &result))
	return result
}
func testDatabase(t *testing.T) *sql.DB {
	if os.Getenv("STUDIO_TEST_DATABASE") == "" {
		t.Skip("set STUDIO_TEST_DATABASE to an isolated PostgreSQL database")
	}
	t.Setenv("DB_NAME", os.Getenv("STUDIO_TEST_DATABASE"))
	db := connect()
	t.Cleanup(func() { db.Close() })
	return db
}
func TestMarkdownSameName(t *testing.T) {
	db := testDatabase(t)
	server := httptest.NewServer(http.HandlerFunc(mockSessions))
	defer server.Close()
	p := &provider{issuer: server.URL, origin: "https://docs.invalid", cookie: "test", client: "unit", http: server.Client(), sessions: checkQueue{token: serviceToken{value: "unit", until: now() + 60000}}}
	uid, code := id(), token()
	_, err := db.Exec("INSERT INTO workspace_users VALUES($1,$1)", uid)
	check(err)
	_, err = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'unit',$3,'test',$3,'',$4,$4)", digest(p.origin+"|"+code), p.issuer, uid, time.Now().Unix()+120)
	check(err)
	b := browser{t, &app{db: db, auth: p}, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}
	create := func(body string) string {
		result := b.api("/", M{"name": "README.md", "text": body}, 201)
		if result["name"] != "README.md" {
			t.Fatal("title changed", result["name"])
		}
		return str(result["id"])
	}
	first, second := create("one"), create("two")
	if first == second {
		t.Fatal("reused document")
	}
	b.api("/"+second, M{"rename": "其他"}, 200)
	b.api("/"+second, M{"rename": "README"}, 200)
	for key, body := range map[string]string{first: "one", second: "two"} {
		doc := b.api("/"+key, nil, 200)
		if doc["name"] != "README.md" || doc["text"] != body {
			t.Fatal("lost independent title or content")
		}
	}
}

func TestSharing(t *testing.T) {
	db := testDatabase(t)
	server := httptest.NewServer(http.HandlerFunc(mockSessions))
	defer server.Close()
	issuer := server.URL
	a := &app{db: db, auth: &provider{issuer: issuer, origin: "https://docs.invalid", cookie: "test", client: "unit", http: server.Client(), sessions: checkQueue{token: serviceToken{value: "unit", until: now() + 60000}}}}
	member := func() (browser, string) {
		uid, code := id(), token()
		_, e := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$2)", issuer, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'unit',$3,'test',$3,'',$4,$4)", digest(a.auth.origin+"|"+code), issuer, uid, time.Now().Unix()+120)
		check(e)
		return browser{t, a, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}, uid
	}
	owner, ownerID := member()
	writer, uid := member()
	t.Run("OfficeStorage", func(t *testing.T) {
		checkManagedOffice(t, owner, writer, uid)
	})
	t.Run("OfficeBootstrap", func(t *testing.T) {
		checkOfficeBootstrap(t, owner, writer, ownerID, uid)
	})
	t.Run("InitialSnapshot", func(t *testing.T) {
		key := str(owner.api("/", M{"name": "加载.md", "text": "private snapshot"}, 201)["id"])
		reply := owner.bootstrap(key+"?mode=view", 200, map[string]string{"X-MagicDoc-Account": ownerID})
		if reply["office"] != nil || encode(reply["session"]) != encode(owner.api("/auth/session", nil, 200)) ||
			obj(obj(reply["resolved"])["initial"])["text"] != "private snapshot" {
			t.Fatal("bootstrap snapshot or login differs")
		}
		owner.bootstrap(key, 401, map[string]string{"X-MagicDoc-Account": uid})
		owner.bootstrap(key+"?mode=edit&mode=view", 400, nil)
		owner.bootstrap(key+"?fileName=other", 400, nil)
		owner.send("/bootstrap/"+key, M{}, 405)
		writer.bootstrap(key, 403, nil)
		owner.bootstrap(id(), 404, nil)
		path := "/resolve-document/" + key
		if owner.api(path, nil, 200)["initial"] != nil {
			t.Fatal("unexpected content without opt-in")
		}
		for _, b := range []browser{owner, writer} {
			req := httptest.NewRequest("GET", a.auth.origin+path, nil)
			req.Header.Set("X-MagicDoc-Initial", "1")
			req.AddCookie(b.cookies["test"])
			res := httptest.NewRecorder()
			a.ServeHTTP(res, req)
			if b.cookies["test"] == owner.cookies["test"] {
				var result M
				check(json.Unmarshal(res.Body.Bytes(), &result))
				if res.Code != 200 || obj(result["initial"])["text"] != "private snapshot" {
					t.Fatal("missing snapshot")
				}
			} else if res.Code != 403 || strings.Contains(res.Body.String(), "private snapshot") {
				t.Fatal("unauthorized snapshot", res.Code)
			}
		}
	})
	const dir = "/knowledge/"
	lib := str(owner.api(dir, M{"action": "create", "name": "研发"}, 201)["id"])
	folder := str(owner.api(dir, M{"action": "create", "name": "子目录", "parent": lib}, 201)["id"])
	owner.api(dir, M{"action": "permissions", "node": lib}, 200)
	owner.api(dir, M{"action": "grant", "principal": uid, "node": lib, "role": "viewer"}, 200)
	if !strings.Contains(encode(writer.api(dir, nil, 200)["nodes"]), folder) {
		t.Fatal("missing inherited folder")
	}
	writer.api(dir, M{"action": "create", "parent": folder, "name": "不可写"}, 403)
	writer.api(dir, M{"action": "rename", "node": lib, "name": "不可写"}, 403)
	owner.api(dir, M{"action": "relocate", "node": lib, "parent": folder}, 400)
	owner.api(dir, M{"action": "inherit", "node": folder, "mode": "restricted"}, 200)
	if strings.Contains(encode(writer.api(dir, nil, 200)["nodes"]), folder) {
		t.Fatal("restricted")
	}
	owner.api(dir, M{"action": "delete", "node": lib}, 409)
	owner.api(dir, M{"action": "delete", "node": folder}, 200)
	owner.api(dir, M{"action": "transfer", "node": lib, "principal": uid}, 200)
	writer.api(dir, M{"action": "delete", "node": lib}, 200)
	reader, other := member()
	t.Run("LibraryBoundary", func(t *testing.T) {
		root := str(owner.api(dir, M{"action": "create", "name": "移入测试"}, 201)["id"])
		grant := M{"action": "grant", "node": root, "principal": uid, "role": "editor"}
		owner.api(dir, grant, 200)
		k := str(writer.api("/rich/", M{"name": "个人文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
		key := "rich:" + k
		move := func(b browser, target string, status int) {
			b.api(dir, M{"action": "move", "key": key, "node": target}, status)
		}
		move(writer, root, 200)
		move(writer, "default", 403)
		grant["role"] = "none"
		owner.api(dir, grant, 200)
		writer.api("/rich/"+k, nil, 403)
		owner.api(dir, M{"action": "transfer", "node": root, "principal": other}, 200)
		owner.api("/rich/"+k, nil, 403)
		if m := reader.api("/personal/share/"+key, nil, 200); m["creator"] != uid || m["owner"] != other || m["library"] != true {
			t.Fatal(m)
		}
		move(reader, "default", 200)
		writer.api("/rich/"+k, nil, 403)
		if m := reader.api("/rich/"+k, nil, 200); m["creator"] != uid || m["role"] != "owner" {
			t.Fatal(m)
		}
	})
	t.Run("KnowledgeManagers", func(t *testing.T) {
		root := str(owner.api(dir, M{"action": "create", "name": "知识库"}, 201)["id"])
		grantRole := func(b browser, node, who, role string, status int) {
			b.api(dir, M{"action": "grant", "node": node, "principal": who, "role": role}, status)
		}
		grantRole(owner, root, uid, "editor", 200)
		child := str(writer.api(dir, M{"action": "create", "parent": root, "name": "受限"}, 201)["id"])
		writer.api(dir, M{"action": "inherit", "node": child, "mode": "restricted"}, 403)
		grantRole(writer, child, other, "admin", 403)
		deep := str(writer.api(dir, M{"action": "create", "parent": child, "name": "下级"}, 201)["id"])
		k := str(writer.api("/rich/", M{"node": deep, "name": "下级文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
		key := "rich:" + k
		if m := writer.api("/rich/"+k, nil, 200); m["creator"] != uid || m["role"] != "editor" {
			t.Fatal(m)
		}
		writer.api(dir, M{"action": "trash-file", "key": key}, 403)
		owner.api(dir, M{"action": "trash-file", "key": key}, 200)
		writer.api(dir, M{"action": "restore-file", "key": key}, 403)
		owner.api(dir, M{"action": "restore-file", "key": key}, 200)
		writer.api(dir, M{"action": "move", "key": key, "node": "default"}, 403)
		writer.api(dir, M{"action": "relocate", "node": deep, "parent": "default"}, 403)
		owner.api(dir, M{"action": "transfer", "node": child, "principal": uid}, 409)
		grantRole(owner, root, uid, "none", 200)
		writer.api("/rich/"+k, nil, 403)
		if strings.Contains(encode(writer.api(dir, nil, 200)), k) || strings.Contains(encode(writer.api(dir, nil, 200)), deep) {
			t.Fatal("creator still sees assets")
		}
		grantRole(owner, root, uid, "editor", 200)
		owner.api(dir, M{"action": "inherit", "node": child, "mode": "restricted"}, 200)
		writer.api("/rich/"+k, nil, 403)
		_, err := db.Exec("INSERT INTO restricted_files VALUES($1)", key)
		check(err)
		share := "/personal/share/" + key
		reader.api("/rich/"+k, nil, 403)
		grantRole(owner, root, other, "admin", 200)
		for idx, b := range []browser{owner, reader} {
			if r := b.api(share, nil, 200); r["role"] != []string{"owner", "admin"}[idx] || r["manager"] != true || r["restricted"] != true {
				t.Fatal(r)
			}
			b.api(dir, M{"action": "rename", "node": deep, "name": "重新命名"}, 200)
			b.api(dir, M{"action": "permissions", "node": child}, 200)
			b.api(dir, M{"action": "trash-file", "key": key}, 200)
			b.api(dir, M{"action": "restore-file", "key": key}, 200)
		}
		grantRole(reader, root, uid, "admin", 403)
		grantRole(reader, root, ownerID, "viewer", 403)
		reader.api(dir, M{"action": "delete", "node": root}, 403)
		reader.api(dir, M{"action": "transfer", "node": root, "principal": uid}, 403)
		reader.api(dir, M{"action": "relocate", "node": root, "parent": "default"}, 403)
		grantRole(reader, root, uid, "viewer", 200)
		reader.api(share, M{"ids": []string{ownerID}, "role": "viewer"}, 403)
		grantRole(owner, root, other, "none", 200)
		reader.api("/rich/"+k, nil, 403)
		reader.api(dir, M{"action": "rename", "node": child, "name": "禁止"}, 403)
		grantRole(owner, root, other, "admin", 200)
		owner.api(dir, M{"action": "relocate", "node": root, "parent": "default"}, 200)
		reader.api("/rich/"+k, nil, 403)
		owner.api(dir, M{"action": "relocate", "node": root, "promote": true}, 200)
		reader.api("/rich/"+k, nil, 403)
		writer.api(share, nil, 403)
		if m := owner.api("/rich/"+k, nil, 200); m["creator"] != uid || m["role"] != "owner" {
			t.Fatal(m)
		}
		reader.api(dir, M{"action": "rename", "node": deep, "name": "拒绝"}, 403)
		grantRole(owner, root, other, "admin", 200)
		reader.api(dir, M{"action": "relocate", "node": child, "parent": "default"}, 200)
		writer.api("/rich/"+k, nil, 403)
		if m := reader.api("/rich/"+k, nil, 200); m["creator"] != uid || m["role"] != "owner" {
			t.Fatal(m)
		}
		owner.api("/rich/"+k, nil, 403)

	})
	t.Run("DocumentAdminMoveBoundary", func(t *testing.T) {
		libA := str(owner.api(dir, M{"action": "create", "name": "源知识库"}, 201)["id"])
		libB := str(writer.api(dir, M{"action": "create", "name": "目标知识库"}, 201)["id"])
		docInLib := str(owner.api("/rich/", M{"node": libA, "name": "库内文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
		keyInLib := "rich:" + docInLib
		owner.api("/personal/share/"+keyInLib, M{"ids": []string{uid}, "role": "admin"}, 200)

		// Document-level admin without source library admin rights cannot move the doc out or across libraries.
		if rights := obj(obj(writer.api(dir, nil, 200)["rights"])[keyInLib]); rights["move"] != false || rights["delete"] != true {
			t.Fatalf("unexpected doc-level admin rights: %v", rights)
		}
		writer.api(dir, M{"action": "move", "key": keyInLib, "node": "default"}, 403)
		writer.api(dir, M{"action": "move", "key": keyInLib, "node": libB}, 403)
		if m := owner.api("/rich/"+docInLib, nil, 200); m["role"] != "owner" {
			t.Fatalf("source owner lost access: %v", m)
		}
		if obj(owner.api(dir, nil, 200)["files"])[keyInLib] != libA {
			t.Fatal("document left source library")
		}

		// Document-level admin on a personal document also cannot hijack it into their own library.
		personalDoc := str(owner.api("/rich/", M{"name": "个人私有文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
		personalKey := "rich:" + personalDoc
		owner.api("/personal/share/"+personalKey, M{"ids": []string{uid}, "role": "admin"}, 200)
		if rights := obj(obj(writer.api(dir, nil, 200)["rights"])[personalKey]); rights["move"] != false {
			t.Fatalf("personal doc-level admin should not have move right: %v", rights)
		}
		writer.api(dir, M{"action": "move", "key": personalKey, "node": libB}, 403)
		if m := owner.api("/rich/"+personalDoc, nil, 200); m["role"] != "owner" {
			t.Fatalf("personal owner lost access: %v", m)
		}

		// Once appointed as source library admin, moving out of libA is permitted.
		owner.api(dir, M{"action": "grant", "node": libA, "principal": uid, "role": "admin"}, 200)
		if rights := obj(obj(writer.api(dir, nil, 200)["rights"])[keyInLib]); rights["move"] != true {
			t.Fatalf("library admin missing move right: %v", rights)
		}
		writer.api(dir, M{"action": "move", "key": keyInLib, "node": "default"}, 200)
		if m := writer.api("/rich/"+docInLib, nil, 200); m["role"] != "owner" {
			t.Fatalf("expected library admin to own exported doc: %v", m)
		}
	})
	guest := browser{t, a, map[string]*http.Cookie{}}
	doc := str(owner.api("/rich/", M{"name": "测试", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
	route, share, link := "/rich/"+doc, "/personal/share/rich:"+doc, "/links/"+doc
	writer.api(route, nil, 403)
	writer.api(link, M{"action": "request", "role": "editor"}, 200)
	if len(arr(owner.api(share, nil, 200)["pending"])) != 1 {
		t.Fatal("request missing")
	}
	owner.api(share, M{"ids": []string{uid}, "role": "editor"}, 200)
	grant := M{"ids": []string{other}, "role": "viewer"}
	p := obj(owner.api(share, nil, 200)["policy"])
	if p["reshare"] != true || p["requests"] != true || p["copy"] != "editor" || p["download"] != "editor" || p["print"] != "editor" {
		t.Fatalf("unexpected default policy: %v", p)
	}
	// Editor can add a new collaborator as viewer or editor, never admin, and cannot modify/remove existing grants.
	writer.api(share, M{"ids": []string{other}, "role": "admin"}, 403)
	writer.api(share, M{"ids": []string{other}, "role": "editor"}, 200)
	writer.api(share, grant, 403)
	writer.api(share, M{"ids": []string{other}, "role": "none"}, 403)
	owner.api(share, M{"ids": []string{other}, "role": "none"}, 200)
	writer.api(share, grant, 200)
	writer.api(share, M{"ids": []string{other}, "role": "editor"}, 403)
	if rights := obj(reader.api(route, nil, 200)["rights"]); rights["copy"] != false || rights["download"] != false || rights["print"] != false {
		t.Fatalf("unexpected default viewer rights: %v", rights)
	}
	save := func() M {
		m := owner.api(share, M{"action": "settings", "policy": p, "password": "secret123"}, 200)
		p = obj(m["policy"])
		return m
	}
	owner.api(share, M{"ids": []string{other}, "role": "none"}, 200)
	p["reshare"] = false
	save()
	writer.api(share, grant, 403)
	p["scope"] = "public"
	p["protected"] = true
	p["copy"] = "owner"
	p["reshare"] = true
	settings := save()
	writer.api(share, grant, 200)
	writer.api(share, M{"ids": []string{other}, "role": "editor"}, 403)
	if m := writer.api(share, nil, 200); obj(m["policy"])["scope"] != "public" || m["token"] != settings["token"] {
		t.Fatalf("editor missing share scope/token: %v", m)
	}
	if m := reader.api(share, nil, 200); obj(m["policy"])["scope"] != "public" || m["token"] != settings["token"] {
		t.Fatalf("viewer missing public share scope/token: %v", m)
	}
	if obj(reader.api(route, nil, 200)["rights"])["copy"] != false {
		t.Fatal("copy allowed")
	}
	reader.api(route, M{"sync": true, "version": 0, "client": strings.Repeat("a", 36), "meta": M{"name": "x"}}, 403)
	guest.api(link, M{"token": settings["token"], "password": "bad"}, 403)
	shareHeaders := map[string]string{"X-MagicDoc-Share": "1"}
	guest.bootstrap(doc, 401, shareHeaders)
	guest.api(link, M{"token": settings["token"], "password": "secret123"}, 200)
	guest.bootstrap(doc, 401, nil)
	shared := guest.bootstrap(doc, 200, shareHeaders)
	if obj(shared["session"])["user"] != nil || obj(obj(shared["resolved"])["initial"])["role"] != "viewer" {
		t.Fatal("guest ticket not honored")
	}
	guest.api(route, nil, 200)
	guest.api("/knowledge/", nil, 401)
	guest.api(route, M{"version": 0}, 403)
	p["scope"] = "orgEdit"
	p["protected"] = false
	settings = save()
	if settings["token"] != nil {
		t.Fatal("organization URL should not return a secret")
	}
	for _, member := range []browser{writer, reader} {
		if m := member.api(share, nil, 200); obj(m["policy"])["scope"] != "orgEdit" || m["token"] != nil {
			t.Fatalf("unexpected organization link: %v", m)
		}
	}
	guest.api(route, nil, 403)
	guest.bootstrap(doc, 403, shareHeaders)
	if guest.api(link, M{"token": "old-organization-link"}, 200)["login"] != true {
		t.Fatal("organization link accepted guest")
	}
	if reader.api(route, nil, 200)["role"] != "editor" {
		t.Fatal("ordinary URL did not apply organization editing rights")
	}
	if rights := obj(reader.api(route, nil, 200)["rights"]); rights["delete"] != false || rights["share"] != false {
		t.Fatalf("link granted elevated rights: %v", rights)
	}
	reader.api(dir, M{"action": "trash-file", "key": "rich:" + doc}, 403)
	reader.api(share, M{"ids": []string{uid}, "role": "viewer"}, 403)
	_, e := db.Exec("UPDATE policies SET expires=1 WHERE file_key=$1", "rich:"+doc)
	check(e)
	if reader.api(route, nil, 200)["role"] != "viewer" {
		t.Fatal("expired link overrode direct grant")
	}
	reader.api(link, M{"token": "old-organization-link"}, 410)
	owner.api(share, M{"ids": []string{other}, "role": "none"}, 200)
	reader.api(route, nil, 403)
	p["scope"] = "private"
	p["requests"] = false
	save()
	reader.api(link, M{"action": "request", "role": "editor"}, 403)
	// Plain editor cannot trash documents; document-level admin can manage permissions, trash, and restore.
	if obj(obj(writer.api(dir, nil, 200)["rights"])["rich:"+doc])["delete"] != false {
		t.Fatal("editor should not have trash permission")
	}
	writer.api(dir, M{"action": "trash-file", "key": "rich:" + doc}, 403)
	owner.api(share, M{"ids": []string{uid}, "role": "admin"}, 200)
	writer.api(share, M{"ids": []string{other}, "role": "editor"}, 200)
	writer.api(share, M{"ids": []string{other}, "role": "none"}, 200)
	writer.api(share, M{"ids": []string{ownerID}, "role": "viewer"}, 403)
	if os.Getenv("STUDIO_BROWSER_TEST") == "1" {
		checkTrashBrowser(t, a, owner, writer, uid)
	}
	if obj(obj(writer.api(dir, nil, 200)["rights"])["rich:"+doc])["delete"] != true {
		t.Fatal("admin missing trash permission")
	}
	writer.api(dir, M{"action": "trash-file", "key": "rich:" + doc}, 200)
	trash := arr(owner.api(dir, nil, 200)["trash"])
	if len(trash) != 1 || obj(trash[0])["deletedBy"] != uid || number(obj(trash[0])["deletedAt"]) == 0 {
		t.Fatal(trash)
	}
	writer.api(route, nil, 404)
	writer.api("/knowledge/", M{"action": "restore-file", "key": "rich:" + doc}, 200)
	writer.api(route, nil, 200)
}

func TestLegacyPolicyUpgrade(t *testing.T) {
	db := testDatabase(t)
	// Simulate upgrading an older database that used legacy column defaults (reshare=false,
	// copy/download/print='viewer') and contained both documents without policies rows and
	// documents with explicit policies rows.
	server := httptest.NewServer(http.HandlerFunc(mockSessions))
	defer server.Close()
	issuer := server.URL
	a := &app{db: db, auth: &provider{issuer: issuer, origin: "https://docs.invalid", cookie: "test", client: "unit", http: server.Client(), sessions: checkQueue{token: serviceToken{value: "unit", until: now() + 60000}}}}
	member := func() (browser, string) {
		uid, code := id(), token()
		_, e := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$2)", issuer, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'unit',$3,'test',$3,'',$4,$4)", digest(a.auth.origin+"|"+code), issuer, uid, time.Now().Unix()+120)
		check(e)
		return browser{t, a, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}, uid
	}
	owner, ownerID := member()
	editor, editorID := member()
	viewer, viewerID := member()
	_, inviteeID := member()

	// 1. Pre-upgrade legacy document WITHOUT any row in policies.
	legacyImplicit := id()
	_, err := db.Exec(`INSERT INTO files(id,kind,name,content,created,updated_at,node,owner_id,creator_id)
 VALUES($1,'rich','存量默认文档','{"type":"doc","content":[{"type":"paragraph"}]}','2025-01-01T00:00:00Z',1,'default',$2,$2)`, legacyImplicit, ownerID)
	check(err)
	_, err = db.Exec("INSERT INTO file_grants VALUES($1,$2,'editor'),($1,$3,'viewer')", "rich:"+legacyImplicit, editorID, viewerID)
	check(err)

	// 2. Pre-upgrade legacy document WITH an explicit policies row (including split download/print).
	legacyExplicit := id()
	_, err = db.Exec(`INSERT INTO files(id,kind,name,content,created,updated_at,node,owner_id,creator_id)
 VALUES($1,'rich','存量显式策略文档','{"type":"doc","content":[{"type":"paragraph"}]}','2025-01-01T00:00:00Z',2,'default',$2,$2)`, legacyExplicit, ownerID)
	check(err)
	_, err = db.Exec("INSERT INTO file_grants VALUES($1,$2,'editor'),($1,$3,'viewer')", "rich:"+legacyExplicit, editorID, viewerID)
	check(err)
	_, err = db.Exec(`INSERT INTO policies(file_key,scope,reshare,requests,copy_level,download_level,print_level,revision)
 VALUES($1,'private',false,true,'owner','viewer','owner',2)`, "rich:"+legacyExplicit)
	check(err)

	// Re-apply schema.sql as an in-place upgrade.
	_, err = db.Exec(schema)
	check(err)

	// Verify legacyImplicit kept original pre-upgrade permissions (reshare=false, copy/download/print='viewer').
	impPol := obj(owner.api("/personal/share/rich:"+legacyImplicit, nil, 200)["policy"])
	if impPol["reshare"] != false || impPol["requests"] != true || impPol["copy"] != "viewer" || impPol["download"] != "viewer" || impPol["print"] != "viewer" {
		t.Fatalf("legacy implicit policy drifted after upgrade: %v", impPol)
	}
	impViewerRights := obj(viewer.api("/rich/"+legacyImplicit, nil, 200)["rights"])
	if impViewerRights["copy"] != true || impViewerRights["download"] != true || impViewerRights["print"] != true {
		t.Fatalf("legacy implicit viewer lost permissions: %v", impViewerRights)
	}
	impEditorRights := obj(editor.api("/rich/"+legacyImplicit, nil, 200)["rights"])
	if impEditorRights["share"] != false {
		t.Fatalf("legacy implicit editor gained share permission: %v", impEditorRights)
	}
	editor.api("/personal/share/rich:"+legacyImplicit, M{"ids": []string{inviteeID}, "role": "editor"}, 403)

	// Verify legacyExplicit kept its exact explicit policy and rights.
	expPol := obj(owner.api("/personal/share/rich:"+legacyExplicit, nil, 200)["policy"])
	if expPol["reshare"] != false || expPol["copy"] != "owner" || expPol["download"] != "viewer" || expPol["print"] != "owner" || number(expPol["revision"]) != 2 {
		t.Fatalf("legacy explicit policy drifted after upgrade: %v", expPol)
	}
	expViewerRights := obj(viewer.api("/rich/"+legacyExplicit, nil, 200)["rights"])
	if expViewerRights["copy"] != false || expViewerRights["download"] != true || expViewerRights["print"] != false {
		t.Fatalf("legacy explicit viewer rights wrong: %v", expViewerRights)
	}
	expEditorRights := obj(editor.api("/rich/"+legacyExplicit, nil, 200)["rights"])
	if expEditorRights["copy"] != false || expEditorRights["download"] != true || expEditorRights["print"] != false || expEditorRights["share"] != false {
		t.Fatalf("legacy explicit editor rights wrong: %v", expEditorRights)
	}

	// 3. Newly created document after upgrade receives the new default policy (reshare=true, editor-level copy/download/print)
	// without emitting a spurious policy.changed activity event.
	newDoc := str(owner.api("/rich/", M{"name": "新建文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
	var policyEvents int
	check(db.QueryRow("SELECT count(*) FROM activity WHERE resource=$1 AND event_type='policy.changed'", newDoc).Scan(&policyEvents))
	if policyEvents != 0 {
		t.Fatalf("expected no policy.changed event on initial creation, got %d", policyEvents)
	}
	owner.api("/personal/share/rich:"+newDoc, M{"ids": []string{editorID}, "role": "editor"}, 200)
	owner.api("/personal/share/rich:"+newDoc, M{"ids": []string{viewerID}, "role": "viewer"}, 200)
	newPol := obj(owner.api("/personal/share/rich:"+newDoc, nil, 200)["policy"])
	if newPol["reshare"] != true || newPol["requests"] != true || newPol["copy"] != "editor" || newPol["download"] != "editor" || newPol["print"] != "editor" {
		t.Fatalf("new document policy wrong: %v", newPol)
	}
	newViewerRights := obj(viewer.api("/rich/"+newDoc, nil, 200)["rights"])
	if newViewerRights["copy"] != false || newViewerRights["download"] != false || newViewerRights["print"] != false {
		t.Fatalf("new document viewer rights wrong: %v", newViewerRights)
	}
	newEditorRights := obj(editor.api("/rich/"+newDoc, nil, 200)["rights"])
	if newEditorRights["copy"] != true || newEditorRights["download"] != true || newEditorRights["print"] != true || newEditorRights["share"] != true {
		t.Fatalf("new document editor rights wrong: %v", newEditorRights)
	}
	editor.api("/personal/share/rich:"+newDoc, M{"ids": []string{inviteeID}, "role": "editor"}, 200)
}
func TestOIDC(t *testing.T) {
	db := testDatabase(t)
	key, e := rsa.GenerateKey(rand.Reader, 2048)
	check(e)
	p := &provider{cookie: "test", client: "doc", secret: "local-test", origin: "https://doc.invalid"}
	nonce := ""
	sign := func(m jwt.MapClaims) string {
		for k, v := range (M{"sub": "member", "sid": "session", "iss": p.issuer, "aud": p.client, "iat": time.Now().Unix(), "exp": time.Now().Unix() + 120}) {
			m[k] = v
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, m)
		tok.Header["kid"] = "test"
		value, e := tok.SignedString(key)
		check(e)
		return value
	}
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var reply M
		switch r.URL.Path {
		case "/oidc/jwks":
			reply = M{"keys": []M{{"kid": "test", "kty": "RSA", "n": raw(key.N.Bytes()), "e": "AQAB"}}}
		case "/oidc/token":
			cl, sec, ok := r.BasicAuth()
			if !ok || cl != "doc" || sec != p.secret {
				t.Error("missing client credentials")
			}
			reply = M{"access_token": "test", "expires_in": 60, "id_token": sign(jwt.MapClaims{"nonce": nonce})}
		case "/oidc/userinfo":
			reply = M{"name": "用户", "sub": "member"}
		case "/integrations/v1/sessions/check":
			reply = M{"valid_until": time.Now().Add(5 * time.Second), "sessions": []M{{"parent_valid_until": time.Now().Add(time.Minute), "subject": "member", "sid": "session", "active": true, "client_approved": true, "parent_active": true, "account_active": true, "valid_until": time.Now().Add(time.Minute)}}}
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
		}
		respond(w, 200, reply)
	}))
	defer mock.Close()
	p.directory = true
	p.issuer = mock.URL
	p.http = mock.Client()
	b := browser{t, &app{db: db, auth: p}, map[string]*http.Cookie{}}
	u, e := url.Parse(b.send("/auth/login?next=//evil.invalid", nil, 303).Header().Get("Location"))
	check(e)
	q := u.Query()
	if q.Get("scope") != "openid profile directory.users.read directory.groups.read" {
		t.Fatal("unexpected permissions")
	}
	nonce = q.Get("nonce")
	if q.Get("code_challenge_method") != "S256" || nonce == "" {
		t.Fatal("missing PKCE or nonce")
	}
	callback := "/auth/callback?code=testing&state=" + q.Get("state")
	if b.send(callback, nil, 303).Header().Get("Location") != "/studio/" {
		t.Fatal("unsafe return target")
	}
	b.send(callback, nil, 400)
	if obj(b.api("/auth/session", nil, 200)["user"])["name"] != "用户" {
		t.Fatal("profile missing")
	}
	uid := str(obj(b.api("/auth/session", nil, 200)["user"])["id"])
	cookie := b.cookies[p.cookie]
	if cookie.MaxAge != 604800 || !cookie.HttpOnly || !cookie.Secure {
		t.Fatal("initial cookie")
	}
	sk := digest(p.origin + "|" + cookie.Value)
	update := func(q string) { _, err := db.Exec("UPDATE oidc_sessions SET "+q+" WHERE digest=$1", sk); check(err) }
	activity := func() *http.Cookie {
		w := b.sendAs("/auth/activity", M{}, 200, uid)
		for _, cookie := range w.Result().Cookies() {
			if cookie.Name == p.cookie {
				return cookie
			}
		}
		return nil
	}
	if activity() != nil {
		t.Fatal("renewed early")
	}
	update("expires=extract(epoch FROM now())+60")
	b.sendAs("/auth/activity", M{}, 401, "wrong")
	b.send("/auth/activity", M{}, 401)
	if len(b.send("/auth/session", nil, 200).Result().Cookies()) > 0 {
		t.Fatal("idle renewal")
	}
	p.policyConfig = defaultSession
	p.policyConfig.sliding = false
	if activity() != nil {
		t.Fatal("renewed fixed session")
	}
	p.policyConfig.sliding = true
	if v := activity(); v == nil || v.MaxAge != 604800 || v.Value != cookie.Value {
		t.Fatal("activity failed")
	}
	update("issued_at=extract(epoch FROM now())-2592000+300,expires=extract(epoch FROM now())+60")
	if v := activity(); v == nil || v.MaxAge < 298 || v.MaxAge > 301 {
		t.Fatal("hard cap failed")
	}
	renew := func() string {
		var m M
		check(json.Unmarshal(b.sendAs("/auth/renew", M{}, 200, uid).Body.Bytes(), &m))
		return str(m["url"])
	}
	if renew() != "" {
		t.Fatal("renewed valid grant")
	}
	_, e = db.Exec("DELETE FROM oauth_tokens WHERE digest=$1", sk)
	check(e)
	if b.api("/auth/session", nil, 200)["grantExpired"] != true {
		t.Fatal("missing credentials")
	}
	silent := func() string {
		u, err := url.Parse(renew())
		check(err)
		if u.Query().Get("prompt") != "none" || renew() != "" {
			t.Fatal("silent flow or cooldown")
		}
		nonce = u.Query().Get("nonce")
		return "/auth/callback?code=testing&state=" + u.Query().Get("state")
	}
	cb := silent()
	b.send(cb, nil, 200)
	b.send(cb, nil, 400)
	if b.api("/auth/session", nil, 200)["renewGrant"] != false || b.cookies[p.cookie].MaxAge > 301 {
		t.Fatal("grant recovery or deadline")
	}
	if b.api("/auth/silent", M{}, 200)["url"] != nil {
		t.Fatal("replaced active session")
	}
	startSilent := func(expected string) string {
		var m M
		check(json.Unmarshal(b.sendAs("/auth/silent", M{}, 200, expected).Body.Bytes(), &m))
		u, err := url.Parse(str(m["url"]))
		check(err)
		if u.Query().Get("prompt") != "none" {
			t.Fatal("interactive iframe")
		}
		nonce = u.Query().Get("nonce")
		return "/auth/callback?state=" + u.Query().Get("state")
	}
	update("expires=0")
	b.send(startSilent(uid)+"&error=login_required", nil, 200)
	b.send(startSilent(id())+"&code=testing", nil, 400)
	if b.api("/auth/session", nil, 200)["user"] != nil {
		t.Fatal("switched account")
	}
	stale := startSilent(uid)
	b.cookies[p.cookie] = &http.Cookie{Name: p.cookie, Value: token()}
	b.send(stale+"&code=testing", nil, 400)
	for _, expected := range []string{"", uid} {
		result := b.send(startSilent(expected)+"&code=testing", nil, 200)
		if result.Header().Get("Location") != "" || obj(b.api("/auth/session", nil, 200)["user"])["id"] != uid {
			t.Fatal("iframe login failed")
		}
		sk = digest(p.origin + "|" + b.cookies[p.cookie].Value)
		if expected == "" {
			update("expires=0")
		}
	}
	update("authorized_at=extract(epoch FROM now())-83000")
	cb = silent()
	update("sid='changed'")
	b.send(cb, nil, 400)
	update("sid='session',retry_after=0")
	cb = silent()
	b.send("/auth/backchannel", url.Values{"logout_token": {"invalid"}}, 400)
	logout := sign(jwt.MapClaims{"jti": id(), "events": M{"http://schemas.openid.net/event/backchannel-logout": M{}}})
	for i := 0; i < 2; i++ {
		b.send("/auth/backchannel", url.Values{"logout_token": {logout}}, 200)
	}
	if b.api("/auth/session", nil, 200)["user"] != nil {
		t.Fatal("backchannel failed")
	}
	b.send(cb, nil, 400)
	if b.api("/auth/session", nil, 200)["user"] != nil {
		t.Fatal("revived revoked session")
	}
}

func TestGroupsAndCards(t *testing.T) {
	db := testDatabase(t)
	var removed, unavailable atomic.Bool
	var calls, lists atomic.Int32
	var card M
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oidc/token":
			respond(w, 200, M{"access_token": r.FormValue("scope"), "expires_in": 300})
			return
		case "/integrations/v1/sessions/check":
			mockSessions(w, r)
			return
		case "/integrations/v1/memberships/check":
			calls.Add(1)
			if r.Header.Get("Authorization") != "Bearer directory.memberships.check" {
				t.Error("invalid service token")
			}
			var req struct{ Checks []checkKey }
			check(json.NewDecoder(r.Body).Decode(&req))
			k := req.Checks[0]
			respond(w, 200, M{"items": []M{{"subject": k.Subject, "sid": k.SID, "group_id": k.Group, "member": !removed.Load(), "valid_until": time.Now().Add(5 * time.Second)}}})
			return
		}
		if r.Header.Get("Authorization") != "Bearer fake" {
			t.Error("missing directory bearer")
		}
		switch r.URL.Path {
		case "/integrations/v1/groups":
			lists.Add(1)
			respond(w, 200, M{"items": []M{{"id": "g", "name": "群聊", "member": true, "can_share": true, "can_notify": true}}})
		case "/integrations/v1/users":
			respond(w, 200, M{"items": []M{{"sub": "contact", "name": "通讯录成员"}}})
		case "/integrations/v1/notifications":
			if unavailable.Load() {
				w.WriteHeader(503)
				return
			}
			if r.Method != "POST" || r.Header.Get("Idempotency-Key") != "" {
				t.Error("wrong notification request")
			}
			card = nil
			check(json.NewDecoder(r.Body).Decode(&card))
			if len(arr(card["targets"])) == 2 {
				respond(w, 200, M{"sent": 1, "results": []M{{"type": "user", "id": "contact", "status": "sent", "message_id": "m1"}, {"type": "group", "id": "g", "status": "failed", "code": "group_muted", "retryable": false}}})
				return
			}
			respond(w, 200, M{"sent": 1})
		default:
			t.Error("unknown directory call")
		}
	}))
	defer mock.Close()
	p := &provider{issuer: mock.URL, origin: "https://docs.invalid", client: "test", cookie: "unit", directory: true, http: mock.Client(), cards: true, secret: "test-secret", groupCache: map[string]*directorySession{}}
	a := &app{db: db, auth: p}
	member := func() browser {
		uid, code := id(), token()
		sk := digest(p.origin + "|" + code)
		_, e := db.Exec("INSERT INTO workspace_users VALUES($1,$2)", uid, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_users VALUES($1,$2,$2)", p.issuer, uid)
		check(e)
		_, e = db.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'test',$3,'test',$3,'',$4,$4)", sk, p.issuer, uid, time.Now().Unix()+120)
		check(e)
		tx, e := db.Begin()
		check(e)
		p.remember(tx, sk, M{"access_token": "fake", "expires_in": float64(300)})
		check(tx.Commit())
		return browser{t, a, map[string]*http.Cookie{"unit": {Name: "unit", Value: code}}}
	}
	owner, reader := member(), member()
	name := id() + ".md"
	doc := str(owner.api("/", M{"name": name, "text": "🙂"}, 201)["id"])
	route := "/personal/share/md:" + doc
	listing := owner.api(route, nil, 200)
	if listing["directory"] != true || len(arr(listing["targets"])) != 2 {
		t.Fatal("directory failed")
	}
	recipient := "contact:" + digest("contact")
	sent := owner.api(route, M{"ids": []string{recipient}, "role": "viewer", "notify": true}, 200)
	if number(sent["sent"]) != 1 || obj(arr(card["targets"])[0])["id"] != "contact" || obj(arr(card["targets"])[0])["type"] != "user" {
		t.Fatal("wrong direct notification")
	}
	owner.api(route, M{"ids": []string{"group:" + mock.URL + "|g"}, "role": "editor", "notify": true}, 200)
	if card["integration_id"] != p.client || card["title"] != name || card["format"] != "markdown" || card["message_type"] != "document" || str(card["operation_key"]) == "" || card["url"] != nil || card["resource_id"] != doc || obj(arr(card["targets"])[0])["id"] != "g" {
		t.Fatal("wrong notification")
	}
	var contactID string
	check(db.QueryRow("SELECT user_id FROM oidc_users WHERE issuer=$1 AND subject='contact'", mock.URL).Scan(&contactID))
	owner.api(route, M{"action": "notify", "ids": []string{"unknown"}}, 403)
	resend := owner.api(route, M{"action": "notify", "ids": []string{contactID}}, 200)
	var preserved string
	check(db.QueryRow("SELECT role FROM file_grants WHERE file_key=$1 AND principal=$2", "md:"+doc, contactID).Scan(&preserved))
	if number(resend["sent"]) != 1 || preserved != "viewer" {
		t.Fatal("card only changed ACL")
	}
	lastKey := card["operation_key"]
	partial := owner.api(route, M{"ids": []string{contactID, "group:" + mock.URL + "|g"}, "role": "editor", "notify": true}, 200)
	if card["operation_key"] == lastKey || number(partial["sent"]) != 1 || len(arr(partial["results"])) != 2 {
		t.Fatal("invalid partial notification result")
	}
	unavailable.Store(true)
	failure := owner.api(route, M{"ids": []string{contactID}, "role": "viewer", "notify": true}, 200)
	var role string
	check(db.QueryRow("SELECT role FROM file_grants WHERE file_key=$1 AND principal=$2", "md:"+doc, contactID).Scan(&role))
	if role != "viewer" || failure["sent"] != nil {
		t.Fatal("notification outage changed authorization or reported delivery")
	}
	sessionKey := digest(p.origin + "|" + owner.cookies["unit"].Value)
	blob, _, _ := p.seal(sessionKey, M{"access_token": "fake", "expires_in": float64(300)}, false)
	_, err := db.Exec("UPDATE oauth_tokens SET sealed=$1 WHERE digest=$2", blob, sessionKey)
	check(err)
	legacy := owner.api(route, M{"action": "notify", "ids": []string{contactID}}, 200)
	if legacy["cards"] != false || legacy["notificationError"] != "reauthorize" {
		t.Fatal("old login must request consent")
	}
	result := reader.api("/"+doc, M{"version": 0, "updates": []M{{"clientID": strings.Repeat("a", 36), "changes": []any{2, []any{0, "!"}}}}}, 200)
	if number(result["version"]) != 1 || owner.api("/"+doc, nil, 200)["text"] != "🙂!" {
		t.Fatal("group edit failed")
	}
	reader.api("/"+doc, nil, 200)
	if calls.Load() != 1 || lists.Load() != 1 {
		t.Fatal("single document requested directory or repeated check", calls.Load(), lists.Load())
	}
	reader.send("/", nil, 200)
	if calls.Load() != 1 || lists.Load() != 2 {
		t.Fatal("list did not reuse memberships")
	}
	removed.Store(true)
	p.memberships.mu.Lock()
	for _, entry := range p.memberships.entries {
		entry.until = 0
	}
	p.memberships.mu.Unlock()
	reader.api("/"+doc, nil, 403)
	if strings.Contains(reader.send("/", nil, 200).Body.String(), doc) {
		t.Fatal("stale directory exposed file")
	}
	uid := str(obj(reader.api("/auth/session", nil, 200)["user"])["id"])
	_, err = db.Exec("INSERT INTO file_grants VALUES($1,$2,'viewer')", "md:"+doc, uid)
	check(err)
	if reader.api("/"+doc, nil, 200)["role"] != "viewer" {
		t.Fatal("direct grant lost after group removal")
	}
	reader.api("/"+doc, M{"rename": "blocked"}, 403)
	_, err = db.Exec("UPDATE file_grants SET role='editor' WHERE file_key=$1 AND principal=$2", "md:"+doc, uid)
	check(err)
	before := calls.Load()
	p.memberships.mu.Lock()
	for _, entry := range p.memberships.entries {
		entry.until = 0
	}
	p.memberships.mu.Unlock()
	reader.api("/"+doc, M{"rename": id()}, 200)
	if calls.Load() != before {
		t.Fatal("unnecessary group check for direct editor")
	}

	// Only current group managers see inbox rows. Polling does not require
	// loading the user's entire address book or listing their groups.
	private := str(owner.api("/", M{"name": "待审批.md", "text": ""}, 201)["id"])
	member().api("/links/"+private, M{"action": "request", "role": "viewer"}, 200)
	owner.api("/personal/share/md:"+private, M{"ids": []string{"group:" + mock.URL + "|g"}, "role": "admin"}, 200)
	const inbox = "/personal/access-requests"
	listCalls := lists.Load()
	removed.Store(false)
	result = reader.api(inbox, nil, 200)
	if number(result["total"]) != 1 || lists.Load() != listCalls {
		t.Fatal("group manager missing or unexpected directory lookup", result)
	}
	item := obj(arr(result["items"])[0])
	item["action"] = "approve"
	removed.Store(true)
	p.memberships.mu.Lock()
	for _, entry := range p.memberships.entries {
		entry.until = 0
	}
	p.memberships.mu.Unlock()
	if number(reader.api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("former member can still see inbox")
	}
	reader.api(inbox, item, 403)
	owner.api(inbox, item, 200)

	// An inherited editor group enables approvals only for the creator.
	removed.Store(false)
	p.memberships.invalidate(uid, "test")
	const dir = "/knowledge/"
	root := str(owner.api(dir, M{"action": "create", "name": "群协作库"}, 201)["id"])
	owner.api(dir, M{"action": "grant", "node": root, "principal": "group:" + mock.URL + "|g", "role": "editor"}, 200)
	created := str(reader.api("/", M{"node": root, "name": "群协作.md", "text": ""}, 201)["id"])
	removed.Store(true)
	applicant := member()
	applicant.api("/links/"+created, M{"action": "request", "role": "viewer"}, 200)
	removed.Store(false)
	p.memberships.invalidate(uid, "test")
	result = reader.api(inbox, nil, 200)
	if number(result["total"]) != 1 || number(member().api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("inherited group editor approval was not scoped to creator")
	}
	item = obj(arr(result["items"])[0])
	item["action"] = "approve"
	removed.Store(true)
	p.memberships.invalidate(uid, "test")
	if number(reader.api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("creator retained inbox access after leaving the group")
	}
	reader.api(inbox, item, 403)
	owner.api(inbox, item, 200)
	if applicant.api("/"+created, nil, 200)["role"] != "viewer" {
		t.Fatal("owner could not approve after the creator lost group access")
	}
}

func mockSessions(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/oidc/authorize" {
		http.Error(w, "login_required", 401)
		return
	}
	var body struct{ Sessions []checkKey }
	check(json.NewDecoder(r.Body).Decode(&body))
	var items []M
	for _, k := range body.Sessions {
		items = append(items, M{"subject": k.Subject, "sid": k.SID, "active": true, "account_active": true, "parent_active": true, "client_approved": true, "parent_valid_until": time.Now().Add(time.Minute), "valid_until": time.Now().Add(5 * time.Second)})
	}
	respond(w, 200, M{"sessions": items, "valid_until": time.Now().Add(5 * time.Second)})
}

func TestDocumentNotificationMetadata(t *testing.T) {
	for _, tc := range []struct{ kind, storage, want string }{
		{"rich", "", "document"}, {"md", "", "markdown"}, {"office", "a.docx", "document"},
		{"office", "a.XLSX", "spreadsheet"}, {"office", "a.pptx", "presentation"},
		{"office", "a.pdf", "pdf"}, {"office", "a.vsdx", "diagram"},
	} {
		if got := notificationFormat(&file{kind: tc.kind, storage: tc.storage}); got != tc.want {
			t.Errorf("%s %s: %s", tc.kind, tc.storage, got)
		}
	}
	if notificationTitle(" \t\n") != "无标题文档" || notificationTitle(" A\nB ") != "A B" || size(notificationTitle(strings.Repeat("文", 501))) != 500 {
		t.Fatal("invalid title")
	}
}

func TestSessionConfig(t *testing.T) {
	t.Setenv("MAGICDOC_SESSION_TTL", "12h")
	t.Setenv("MAGICDOC_SESSION_RENEW_BEFORE", "45m")
	t.Setenv("MAGICDOC_SESSION_MAX_AGE", "48h")
	t.Setenv("MAGICDOC_SESSION_SLIDING", "1")
	if s, e := sessionConfig(); e != nil || s != (sessionPolicy{43200, 2700, 172800, true}) {
		t.Fatal(s, e)
	}
	for key, bad := range map[string]string{"TTL": "72h", "MAX_AGE": "1h", "RENEW_BEFORE": "12h", "SLIDING": "unknown"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv("MAGICDOC_SESSION_"+key, bad)
			if _, e := sessionConfig(); e == nil {
				t.Fatal("accepted invalid policy")
			}
		})
	}
}
