package main

import (
	"archive/zip"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"github.com/golang-jwt/jwt/v5"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestOpenAPI(t *testing.T) {
	db := testDatabase(t)
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	check(err)
	const owner = "00000000-0000-4000-8000-000000000001"
	const other = "00000000-0000-4000-8000-000000000002"
	const group = "00000000-0000-4000-8000-000000000003"
	source := newSource()
	var issued sync.Map
	t.Setenv("MAGICDOC_DELEGATION_CLIENTS", "magicchat")
	var revoked, left atomic.Bool
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			respond(w, 200, mockDiscovery("https://"+r.Host))
		case "/oidc/jwks":
			if r.URL.RequestURI() != delegationKeys {
				t.Error("unexpected signing purpose")
			}
			respond(w, 200, M{"keys": []M{{"kid": "test", "kty": "RSA", "n": raw(key.N.Bytes()), "e": "AQAB"}}})
		case "/oidc/token":
			respond(w, 200, M{"access_token": r.FormValue("scope"), "expires_in": 300})
		case "/integrations/v1/sessions/check":
			var req struct{ Sessions []checkKey }
			check(json.NewDecoder(r.Body).Decode(&req))
			var items []M
			for _, k := range req.Sessions {
				if (req.Sessions[0].TokenID == "") != (k.TokenID == "") {
					t.Error("mixed check modes")
				}
				until := time.Now().Add(5 * time.Second)
				if k.TokenID == "" {
					items = append(items, M{"subject": k.Subject, "sid": k.SID, "active": true, "account_active": true, "parent_active": true, "client_approved": true, "parent_valid_until": until, "valid_until": until})
					continue
				}
				claims, known := issued.Load(k.TokenID)
				active := known && !revoked.Load()
				m := M{"subject": k.Subject, "sid": k.SID, "token_id": k.TokenID, "active": active, "delegation_active": active, "valid_until": until}
				if active {
					x := claims.(jwt.MapClaims)
					m["scope"] = x["scope"]
					m["client_id"] = x["client_id"]
					m["audience"] = x["aud"]
					m["dpop_jkt"] = source.thumb
					m["token_expires_at"] = time.Unix(x["exp"].(int64), 0)
				}
				items = append(items, m)
			}
			respond(w, 200, M{"sessions": items, "valid_until": time.Now().Add(5 * time.Second)})
		case "/integrations/v1/memberships/check":
			var req struct{ Checks []checkKey }
			check(json.NewDecoder(r.Body).Decode(&req))
			k := req.Checks[0]
			respond(w, 200, M{"items": []M{{"subject": k.Subject, "sid": k.SID, "token_id": k.TokenID, "group_id": k.Group, "member": k.Group == group && !left.Load(), "valid_until": time.Now().Add(5 * time.Second)}}})
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	}))
	defer mock.Close()
	p := &provider{cookie: "test", client: "magicdoc", issuer: mock.URL, http: mock.Client(), origin: "https://doc.invalid", directory: true}
	p.replay.init(db, t.TempDir())
	a := &app{db: db, storage: testStorage(t, db), auth: p}
	root := t.TempDir()
	t.Setenv("STUDIO_OFFICE_ROOT", root)
	t.Setenv("STUDIO_TEMPLATE_ROOT", "../public/templates")
	adminGroup := ""
	sign := func(sub, scope, typ, aud string, ttl int64) string {
		n := time.Now().Unix()
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"iss": mock.URL, "aud": aud, "sub": sub, "client_id": "magicchat", "sid": strings.Repeat("a", 64), "iat": n, "exp": n + ttl, "admin_group_id": adminGroup, "jti": id(), "scope": scope})
		claims := tok.Claims.(jwt.MapClaims)
		claims["cnf"] = M{"jkt": source.thumb}
		issued.Store(claims["jti"], claims)
		tok.Header["kid"] = "test"
		tok.Header["typ"] = typ
		v, e := tok.SignedString(key)
		check(e)
		return v
	}
	call := func(status int, method, path, bearer, op string, b M) M {
		t.Helper()
		r := httptest.NewRequest(method, "https://doc.invalid/openapi/v1/"+path, strings.NewReader(encode(b)))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "DPoP "+bearer)
		r.Header.Set("DPoP", source.proof(method, p.origin+r.URL.EscapedPath(), bearer, nil))
		r.Header.Set("Idempotency-Key", op)
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s expected %d got %d %s", path, status, w.Code, w.Body)
		}
		if w.Header().Get("Content-Disposition") != "" {
			return M{"data": w.Body.String()}
		}
		var m M
		check(json.Unmarshal(w.Body.Bytes(), &m))
		return m
	}
	scope := "magicdoc.folders.create magicdoc.folders.read magicdoc.documents.create magicdoc.documents.read magicdoc.permissions.write magicdoc.permissions.read magicdoc.permissions.check"
	token := func(u, s string) string { return sign(u, s, "at+jwt", "magicdoc-api", 300) }
	alice, bob := token(owner, scope), token(other, scope)
	t.Setenv("MAGICDOC_OPENAPI", "0")
	call(404, "GET", "folders/default", alice, "", nil)
	t.Setenv("MAGICDOC_OPENAPI", "1")
	for _, s := range []string{"bad", sign(owner, scope, "JWT", "magicdoc-api", 300), sign(owner, scope, "at+jwt", "magicdoc", 300), sign(owner, scope, "at+jwt", "magicdoc-api", -1), sign(owner, scope, "at+jwt", "magicdoc-api", 301)} {
		call(401, "GET", "folders/default", s, "", nil)
	}
	// A successful request must spend this proof. A second request
	// using another valid proof may reuse the same access token.
	proof := source.proof("GET", p.origin+"/openapi/v1/folders/default", alice, nil)
	for _, status := range []int{200, 401} {
		r := httptest.NewRequest("GET", p.origin+"/openapi/v1/folders/default", nil)
		r.Header.Set("Authorization", "DPoP "+alice)
		r.Header.Set("DPoP", proof)
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("proof replay: %d", w.Code)
		}
	}
	folder := str(call(201, "POST", "folders", alice, "folder", M{"name": "个人"})["id"])
	call(404, "GET", "folders/"+folder, bob, "", nil)
	call(404, "POST", "documents", bob, "attempt", M{"title": "越权", "type": "rich", "folder_id": folder})
	call(409, "POST", "folders", alice, "folder", M{"name": "另一个"})
	g := M{"principal_type": "user", "principal_id": other, "role": "editor"}
	body := M{"title": "季度计划", "type": "sheet", "grants": []M{g}, "folder_id": folder}
	if call(403, "POST", "documents", token(owner, "magicdoc.documents.create"), "sheet", body)["required_scope"] != "magicdoc.permissions.write" {
		t.Fatal("missing scope")
	}
	k := str(call(201, "POST", "documents", alice, "sheet", body)["id"])
	if call(200, "POST", "documents", alice, "sheet", body)["id"] != k {
		t.Fatal("replay")
	}
	for _, typ := range []string{"rich", "markdown", "slide"} {
		call(201, "POST", "documents", alice, typ, M{"title": "测试", "type": typ, "folder_id": folder})
	}
	call(403, "POST", "documents", alice, "rollback", M{"title": "拒绝", "type": "slide", "folder_id": folder, "grants": []M{{"principal_type": "user", "principal_id": owner, "role": "viewer"}}})
	rows, err := db.Query("SELECT f.storage_name,s.id FROM office_objects a JOIN storage_objects s ON s.id=a.object_id JOIN files f ON f.id=a.doc WHERE s.backend=$1 AND a.slot='current'", a.storage.active)
	check(err)
	files := map[string]string{}
	for rows.Next() {
		var file string
		var o storedObject
		check(rows.Scan(&file, &o.id))
		files[file] = filepath.Join(string(a.storage.backend(a.storage.active).(diskBackend)), o.key())
	}
	check(rows.Err())
	check(rows.Close())
	if len(files) != 2 || len(arr(call(200, "GET", "folders/"+folder+"/children", alice, "", nil)["items"])) != 4 {
		t.Fatal("rollback")
	}
	for file, path := range files {
		z, e := zip.OpenReader(path)
		check(e)
		part := "xl/workbook.xml"
		if filepath.Ext(file) == ".pptx" {
			part = "ppt/presentation.xml"
		}
		_, e = z.Open(part)
		check(e)
		check(z.Close())
	}
	// Simulate a later Studio login for the same subject.
	studio := func(sub string) browser {
		code := id()
		_, e := db.Exec("INSERT INTO oidc_sessions SELECT $1,issuer,'magicdoc',subject,'browser',user_id,'',$2,$2 FROM oidc_users WHERE issuer=$3 AND subject=$4", digest(p.origin+"|"+code), time.Now().Unix()+120, p.issuer, sub)
		check(e)
		return browser{t, a, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}
	}
	if os.Getenv("STUDIO_BROWSER_TEST") == "1" {
		rich := call(201, "POST", "documents", token(owner, scope+" magicdoc.content.write"), "browser", M{"content": M{"format": "markdown", "value": sampleMD + "\n末尾段落"}, "title": "浏览器协同", "type": "rich", "grants": []M{g}})
		checkBrowser(t, a, str(rich["id"]), studio(owner), studio(other))
		output := str(call(200, "POST", "documents/"+str(rich["id"])+"/export?format=md", token(owner, scope+" magicdoc.documents.export"), "", nil)["data"])
		for _, fragment := range []string{"[x] 嵌套", "协同甲", "协同乙", "[!TIP]", "$x^2$", "flowchart LR", "[TOC]", "---:", "[^note]: 备注"} {
			if !strings.Contains(output, fragment) {
				t.Errorf("missing %s after browser editing: %s", fragment, output)
			}
		}
	}
	workspace := studio(owner).api("/knowledge/", nil, 200)
	if !strings.Contains(encode(workspace["nodes"]), folder) || obj(workspace["files"])["office:"+k] != folder {
		t.Fatal("created document missing from Studio")
	}
	if strings.Contains(encode(studio(other).api("/knowledge/", nil, 200)["nodes"]), folder) {
		t.Fatal("private folder exposed")
	}
	path := "resources/document/" + k + "/permissions"
	call(200, "GET", "documents/"+k, bob, "", nil)
	call(403, "PATCH", path, bob, "", M{})
	if len(arr(call(200, "GET", path, alice, "", nil)["grants"])) != 1 {
		t.Fatal("grants")
	}
	checkPermissions := func(doc string, view, edit, share bool) {
		t.Helper()
		m := call(200, "POST", "permissions/check", bob, "", M{"checks": []M{{"type": "document", "id": doc, "actions": []string{"view", "edit", "delete", "manage", "share"}}}})
		actions := obj(obj(arr(m["results"])[0])["allowed"])
		if actions["view"] != view || actions["edit"] != edit || actions["delete"] != false || actions["manage"] != false || actions["share"] != share {
			t.Fatalf("unexpected permissions for %s: %v", doc, actions)
		}
	}
	checkPermissions(k, true, true, true)
	call(200, "PATCH", path, alice, "", M{"operations": []M{{"action": "revoke", "principal_type": "user", "principal_id": other}}})
	call(404, "GET", "documents/"+k, bob, "", nil)
	checkPermissions(k, false, false, false)
	call(200, "PATCH", path, alice, "", M{"operations": []M{{"action": "grant", "principal_type": "group", "principal_id": group, "role": "editor"}}})
	checkPermissions(k, true, true, true)
	call(403, "DELETE", "documents/"+k, bob, "", nil)
	scope += " magicdoc.documents.delete magicdoc.documents.export magicdoc.documents.write magicdoc.folders.write magicdoc.folders.delete magicdoc.content.read magicdoc.content.write magicdoc.links.read magicdoc.links.write magicdoc.spaces.create magicdoc.spaces.read magicdoc.spaces.manage"
	alice, bob = token(owner, scope), token(other, scope)
	call(403, "DELETE", "documents/"+k, bob, "", nil)
	call(200, "PATCH", path, alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "admin"}}})
	call(200, "DELETE", "documents/"+k, bob, "", nil)
	call(200, "POST", "documents/"+k+"/restore", bob, "", nil)
	sub := str(call(201, "POST", "folders", alice, "sub", M{"name": "子目录", "parent_id": folder})["id"])
	prefix := "folders/" + sub
	call(200, "PATCH", prefix, alice, "", M{"name": "二级"})
	call(400, "POST", "folders/"+folder+"/move", alice, "", M{"parent_id": sub})
	for _, kind := range []string{"rich", "markdown"} {
		makeBody := func(version int, value string) M {
			return M{"version": version, "content": M{"format": "markdown", "value": value}}
		}
		created := call(201, "POST", "documents", alice, "sections-"+kind, M{"title": "章节", "type": kind, "content": makeBody(0, "# 甲\n\n## 乙\n\n删除\n\n# 丙\n\n保留")["content"]})
		endpoint := "documents/" + str(created["id"]) + "/content"
		read := func() M { return call(200, "GET", endpoint+"?format=markdown", alice, "", nil) }
		sections := arr(read()["sections"])
		key := str(obj(sections[1])["id"])
		call(200, "PATCH", endpoint+"/sections/"+key, alice, "", makeBody(0, "## 替换"))
		call(409, "POST", endpoint+"/append", alice, "", makeBody(0, "冲突"))
		call(200, "POST", endpoint+"/append", alice, "", makeBody(1, "尾部"))
		insert := makeBody(2, "开始")
		insert["index"] = 0
		call(200, "POST", endpoint+"/insert", alice, "", insert)
		output := str(read()["value"])
		if strings.Contains(output, "删除") || !strings.Contains(output, "保留") || !strings.Contains(output, "替换") || !strings.HasPrefix(output, "开始") || !strings.HasSuffix(strings.TrimSpace(output), "尾部") {
			t.Fatal(output)
		}
	}
	doc := str(call(201, "POST", "documents", alice, "from-md", M{"folder_id": sub, "title": "项目", "type": "rich", "content": M{"format": "markdown", "value": "# 标题\n\n- **正文**"}})["id"])
	dp := "documents/" + doc
	if !strings.Contains(encode(call(200, "GET", dp+"/content", alice, "", nil)), "heading") {
		t.Fatal("markdown conversion")
	}
	call(200, "PUT", dp+"/content", alice, "", M{"version": 0, "content": M{"format": "markdown", "value": "# 新内容"}})
	call(409, "PUT", dp+"/content", alice, "", M{"version": 0})
	if !strings.Contains(str(call(200, "POST", dp+"/export", alice, "", nil)["data"]), "新内容") {
		t.Fatal("export")
	}
	call(200, "PATCH", "resources/folder/"+folder+"/permissions", alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "viewer"}}})
	call(200, "GET", dp, bob, "", nil)
	call(403, "PUT", dp+"/content", bob, "", M{})
	call(403, "DELETE", dp, bob, "", nil)
	call(200, "PATCH", "resources/document/"+doc+"/permissions", alice, "", M{"permission_mode": "restricted"})
	call(404, "GET", dp, bob, "", nil)
	call(200, "PATCH", dp, alice, "", M{"title": "改名"})
	call(201, "POST", dp+"/copy", alice, "copy", M{"title": "副本"})
	call(200, "PATCH", "resources/document/"+doc+"/policy", alice, "", M{"revision": 0, "copy": "editor"})
	t.Setenv("STUDIO_PUBLIC_LINKS", "1")
	webURL := p.origin + "/studio/docs/" + doc
	link := call(200, "PUT", dp+"/link", alice, "", M{"scope": "orgView", "revision": 1, "rotate": true})
	if link["url"] != webURL || call(200, "GET", dp+"/link", alice, "", nil)["url"] != webURL {
		t.Fatal("organization viewing must use the document address")
	}
	call(200, "GET", dp, bob, "", nil)
	checkPermissions(doc, true, false, false)
	link = call(200, "PUT", dp+"/link", alice, "", M{"scope": "orgEdit", "revision": link["revision"]})
	checkPermissions(doc, true, true, false)
	_, err = db.Exec("UPDATE policies SET expires=1 WHERE file_key=$1", "rich:"+doc)
	check(err)
	call(404, "GET", dp, bob, "", nil)
	checkPermissions(doc, false, false, false)
	link = call(200, "PUT", dp+"/link", alice, "", M{"scope": "orgEdit", "revision": link["revision"], "password": "abc123", "expires": 0})
	if link["url"] != webURL || link["protected"] != true {
		t.Fatal("password-protected organization editing must use the document address")
	}
	call(404, "GET", dp, bob, "", nil)
	checkPermissions(doc, false, false, false)
	call(200, "PATCH", "resources/document/"+doc+"/permissions", alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "viewer"}}})
	checkPermissions(doc, true, false, false)
	call(200, "PATCH", "resources/document/"+doc+"/permissions", alice, "", M{"operations": []M{{"action": "revoke", "principal_type": "user", "principal_id": other}}})
	link = call(200, "PUT", dp+"/link", alice, "", M{"scope": "public", "revision": link["revision"], "password": ""})
	checkPermissions(doc, false, false, false)
	publicURL := str(link["url"])
	if !strings.HasPrefix(publicURL, webURL+"#share=") || publicURL == webURL+"#share=" || link["protected"] != false {
		t.Fatal("public link missing its token or still protected")
	}
	link = call(200, "PUT", dp+"/link", alice, "", M{"scope": "public", "revision": link["revision"], "rotate": true})
	if !strings.HasPrefix(str(link["url"]), webURL+"#share=") || link["url"] == publicURL {
		t.Fatal("public link not rotated")
	}
	if closed := call(200, "DELETE", dp+"/link", alice, "", nil); closed["scope"] != "private" || closed["url"] != nil {
		t.Fatal("closed link must not expose a URL")
	}
	call(200, "DELETE", prefix, alice, "", nil)
	call(404, "GET", dp, alice, "", nil)
	call(200, "POST", prefix+"/restore", alice, "", nil)
	call(200, "POST", dp+"/move", alice, "", M{"folder_id": "default"})
	call(200, "DELETE", dp, alice, "", nil)
	call(200, "POST", dp+"/restore", alice, "", nil)

	// Document-level admin cannot change library ownership via OpenAPI move; library admin can.
	srcKB := str(studio(owner).api("/knowledge/", M{"action": "create", "name": "来源库"}, 201)["id"])
	dstKB := str(studio(other).api("/knowledge/", M{"action": "create", "name": "目标库"}, 201)["id"])
	kbDoc := str(call(201, "POST", "documents", alice, "kb-doc", M{"folder_id": srcKB, "title": "库内机密", "type": "rich"})["id"])
	call(200, "PATCH", "resources/document/"+kbDoc+"/permissions", alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "admin"}}})
	call(403, "POST", "documents/"+kbDoc+"/move", bob, "", M{"folder_id": "default"})
	call(403, "POST", "documents/"+kbDoc+"/move", bob, "", M{"folder_id": dstKB})
	if got := call(200, "GET", "documents/"+kbDoc, alice, "", nil); got["folder_id"] != srcKB {
		t.Fatalf("kbDoc moved unexpectedly: %v", got)
	}
	call(200, "PATCH", "resources/folder/"+srcKB+"/permissions", alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "admin"}}})
	call(200, "POST", "documents/"+kbDoc+"/move", bob, "", M{"folder_id": "default"})

	// Copy policy for rich documents: plain rich doc allowed when copy=true & download=false; attached rich doc blocked.
	copyDoc := str(call(201, "POST", "documents", alice, "copy-plain", M{"title": "可复制无附件", "type": "rich"})["id"])
	call(200, "PATCH", "resources/document/"+copyDoc+"/permissions", alice, "", M{"operations": []M{{"action": "grant", "principal_type": "user", "principal_id": other, "role": "editor"}}})
	call(200, "PATCH", "resources/document/"+copyDoc+"/policy", alice, "", M{"revision": 0, "copy": "editor", "download": "owner", "print": "owner"})
	call(201, "POST", "documents/"+copyDoc+"/copy", bob, "copy-plain-ok", M{"title": "无附件副本"})
	attID := id()
	_, err = db.Exec("INSERT INTO document_attachments(id,doc_id,name,size,content_type,data,created_at) VALUES($1,$2,'a.zip',3,'application/octet-stream',$3,$4)", attID, copyDoc, []byte("zip"), now())
	check(err)
	_, err = db.Exec("UPDATE files SET content=$1 WHERE id=$2", encode(M{"type": "doc", "content": []any{M{"type": "fileCard", "attrs": M{"name": "a.zip", "href": attachmentHref(copyDoc, attID), "mode": "attachment"}}}}), copyDoc)
	check(err)
	call(403, "POST", "documents/"+copyDoc+"/copy", bob, "copy-att-blocked", M{"title": "附件禁止副本"})

	// Legacy document without policies row preserves reshare=false in OpenAPI permissions/check.
	legacyDoc := id()
	_, err = db.Exec(`INSERT INTO files(id,kind,name,created,updated_at,node,owner_id,creator_id,content)
 SELECT $1,'rich','存量文档','2025-01-01T00:00:00Z',1,'default',user_id,user_id,'{"type":"doc","content":[{"type":"paragraph"}]}'
 FROM oidc_users WHERE issuer=$2 AND subject=$3`, legacyDoc, p.issuer, owner)
	check(err)
	_, err = db.Exec(`INSERT INTO file_grants(file_key,principal,role)
 SELECT $1,user_id,'editor' FROM oidc_users WHERE issuer=$2 AND subject=$3`, "rich:"+legacyDoc, p.issuer, other)
	check(err)
	legacyCheck := call(200, "POST", "permissions/check", bob, "", M{"checks": []M{{"type": "document", "id": legacyDoc, "actions": []string{"view", "edit", "share"}}}})
	legacyAllowed := obj(obj(arr(legacyCheck["results"])[0])["allowed"])
	if legacyAllowed["view"] != true || legacyAllowed["edit"] != true || legacyAllowed["share"] != false {
		t.Fatalf("legacy doc share right drifted: %v", legacyAllowed)
	}
	sp := "spaces/by-external/group/" + group
	call(403, "PUT", sp, bob, "", M{"name": "未获准"})
	adminGroup = group
	alice = token(owner, scope)
	rootID := str(call(201, "PUT", sp, alice, "", M{"name": "群空间"})["id"])
	if call(200, "PUT", sp, bob, "", M{"name": "忽略"})["id"] != rootID {
		t.Fatal("group binding")
	}
	manager := "spaces/" + rootID + "/manager"
	call(403, "PUT", manager, bob, "", nil)
	call(200, "PUT", manager, token(other, scope), "", nil)
	call(200, "PUT", manager, alice, "", nil)
	call(200, "GET", "spaces", bob, "", nil)
	sheet := str(call(201, "POST", "documents", bob, "group-document", M{"title": "群纪要", "type": "markdown", "folder_id": rootID})["id"])
	duplicate := call(201, "POST", "documents", bob, "group-document-2", M{"title": "群纪要", "type": "markdown", "folder_id": rootID})
	if duplicate["title"] != "群纪要" || duplicate["id"] == sheet {
		t.Fatal("same-title Markdown creation")
	}
	call(200, "PUT", "documents/"+sheet+"/content", alice, "", M{"version": 0, "content": M{"format": "markdown", "value": "你好"}})
	call(200, "PUT", "documents/"+sheet+"/link", bob, "", M{"scope": "orgEdit", "revision": 0})
	call(200, "POST", "spaces/"+rootID+"/archive", alice, "", nil)
	call(404, "GET", "documents/"+sheet, bob, "", nil)
	checkPermissions(sheet, false, false, false)
	call(200, "POST", "spaces/"+rootID+"/restore", alice, "", nil)
	call(200, "GET", "documents/"+sheet, bob, "", nil)
	call(200, "GET", "spaces/"+rootID, bob, "", nil)
	call(200, "PATCH", "spaces/"+rootID, alice, "", M{"name": "新群名"})
	call(200, "POST", "spaces", alice, "", M{"name": "忽略", "group_id": group})
	call(200, "GET", "documents", alice, "", nil)
	call(200, "GET", "resources/document/"+doc+"/policy", alice, "", nil)
	call(200, "GET", dp+"/link", alice, "", nil)
	call(200, "GET", "resources/folder/"+folder+"/permissions", alice, "", nil)
	call(200, "GET", "resources/space/"+rootID+"/permissions", alice, "", nil)
	call(200, "POST", prefix+"/move", alice, "", M{"parent_id": "default"})
	cp := call(201, "POST", "folders/"+folder+"/copy", alice, "tree", M{"name": "复制"})
	call(200, "GET", "folders/"+str(cp["id"])+"/children", alice, "", nil)
	call(200, "GET", "folders/"+sub, alice, "", nil)
	call(403, "GET", dp+"/content", token(owner, "magicdoc.documents.read"), "", nil)
	call(403, "GET", dp+"/link", token(owner, "magicdoc.permissions.read"), "", nil)
	var count int
	check(db.QueryRow("SELECT count(*) FROM activity WHERE resource=$1 AND event_type='document.renamed' AND actor IS NOT NULL AND request_id IS NOT NULL", doc).Scan(&count))
	if count != 1 {
		t.Fatal("audit record missing")
	}
	if !strings.HasPrefix(str(call(200, "POST", "documents/"+k+"/export", alice, "", nil)["data"]), "PK") {
		t.Fatal("office export")
	}
	sheetURL := "documents/" + k + "/sheets"
	sheetName := str(arr(call(200, "GET", sheetURL, alice, "", nil)["sheets"])[0])
	valuesURL := sheetURL + "/" + url.PathEscape(sheetName) + "/values"
	cells := M{"version": 0, "range": "A1:B1", "values": [][]any{{42, M{"formula": "A1*2"}}}}
	call(200, "PUT", valuesURL, alice, "", cells)
	call(409, "PUT", valuesURL, alice, "", cells)
	if got := encode(call(200, "GET", valuesURL+"?range=A1:B1", alice, "", nil)["values"]); got != `[["42","=A1*2"]]` {
		t.Fatal(got)
	}
	_, err = db.Exec("DELETE FROM office_drafts WHERE doc=$1", k)
	check(err)
	cells["version"] = 1
	call(409, "PUT", valuesURL, alice, "", cells)
	word := str(call(201, "POST", "documents", alice, "word", M{"title": "合同", "type": "word"})["id"])
	wp := "documents/" + word + "/word"
	call(200, "PUT", wp, alice, "", M{"version": 0, "paragraphs": []string{"合同"}, "tables": [][][]string{{{"甲方", "乙方"}}}})
	if !strings.Contains(encode(call(200, "GET", wp, alice, "", nil)), "甲方") {
		t.Fatal("table lost")
	}
	ppt := str(call(201, "POST", "documents", alice, "ppt", M{"title": "演示", "type": "slide"})["id"])
	slidesURL := "documents/" + ppt + "/slides"
	fresh := call(200, "POST", slidesURL, alice, "", M{"version": 0, "texts": []string{"演示"}})
	slideURL := slidesURL + "/" + str(fresh["slide_id"])
	call(200, "PATCH", slideURL, alice, "", M{"version": 1, "texts": []string{"修改过"}})
	if !strings.Contains(encode(call(200, "GET", slidesURL, alice, "", nil)), "修改过") {
		t.Fatal("missing text")
	}
	if os.Getenv("STUDIO_X2T") != "" {
		for _, file := range []string{ppt, word, k, doc} {
			pdf := str(call(200, "POST", "documents/"+file+"/export?format=pdf", alice, "", nil)["data"])
			if !strings.HasPrefix(pdf, "%PDF-") {
				t.Fatalf("missing PDF for %s", file)
			}
		}
	}
	call(200, "DELETE", slideURL, alice, "", M{"version": 2})
	if len(arr(call(200, "GET", "folders/"+folder+"/path", alice, "", nil)["items"])) != 2 {
		t.Fatal("folder path")
	}
	if len(arr(call(200, "GET", "documents?ids="+word+","+ppt, alice, "", nil)["items"])) != 2 {
		t.Fatal("batch metadata")
	}
	if len(arr(call(200, "GET", "documents?ids="+word+","+ppt, bob, "", nil)["items"])) != 0 {
		t.Fatal("private metadata")
	}
	pg := call(200, "GET", "documents?limit=1", alice, "", nil)
	pg2 := call(200, "GET", "documents?limit=1&cursor="+str(pg["next_cursor"]), alice, "", nil)
	if pg["has_more"] != true || encode(pg["items"]) == encode(pg2["items"]) {
		t.Fatal("pagination")
	}
	_, err = db.Exec(`INSERT INTO files(id,kind,name,created,updated_at,node,owner_id,content)
 SELECT md5($1||i::text),'rich','doc'||i,'2026',i,$1,owner_id,'{"type":"doc","content":[{"type":"paragraph"}]}' FROM folder_owners CROSS JOIN generate_series(1,105)i WHERE node=$1`, folder)
	check(err)
	job := str(call(202, "POST", "folders/"+folder+"/copy", alice, "copy-async", M{"name": "副本任务"})["task_id"])
	if !a.runJob() {
		t.Fatal(call(200, "GET", "tasks/"+job, alice, "", nil))
	}
	if call(200, "GET", "tasks/"+job, alice, "", nil)["status"] != "completed" {
		t.Fatal(call(200, "GET", "tasks/"+job, alice, "", nil))
	}
	call(404, "GET", "tasks/"+job, bob, "", nil)
	task := str(call(202, "POST", dp+"/export?format=html&async=true", alice, "html", nil)["task_id"])
	_, err = db.Exec("UPDATE api_jobs SET state='running',ready=now()-interval '1 second',attempt=1 WHERE id=$1", task)
	check(err)
	if !a.runJob() {
		t.Fatal("recover stalled export job")
	}
	if !strings.Contains(str(call(200, "GET", "tasks/"+task+"/download", alice, "", nil)["data"]), "新内容") {
		t.Fatal("exported content")
	}
	task = str(call(202, "POST", dp+"/export?format=md&async=true", alice, "cancel", nil)["task_id"])
	call(200, "POST", "tasks/"+task+"/cancel", alice, "", nil)
	if a.runJob() {
		t.Fatal("cancelled task executed")
	}
	expired := str(call(202, "POST", dp+"/export?format=md&async=true", alice, "expire-job", nil)["task_id"])
	_, err = db.Exec("UPDATE api_jobs SET token_exp=1 WHERE id=$1", expired)
	check(err)
	if a.runJob() || call(200, "GET", "tasks/"+expired, alice, "", nil)["status"] != "failed" {
		t.Fatal("expired delegation executed")
	}
	left.Store(true)
	p.invalidate(checkKey{Subject: other, SID: strings.Repeat("a", 64)})
	call(404, "GET", "documents/"+sheet, bob, "", nil)
	checkPermissions(sheet, false, false, false)
	call(404, "GET", "spaces/"+rootID, bob, "", nil)
	revoked.Store(true)
	p.invalidate(checkKey{Subject: owner, SID: strings.Repeat("a", 64)})
	call(401, "GET", "folders/default", alice, "", nil)
}
