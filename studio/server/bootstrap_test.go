package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func (b browser) bootstrap(key string, status int, headers map[string]string) M {
	b.t.Helper()
	r := httptest.NewRequest("GET", "/bootstrap/"+key, nil)
	r.Header.Set("X-MagicDoc-Initial", "1")
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	for _, cookie := range b.cookies {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	b.a.ServeHTTP(w, r)
	if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
		b.t.Fatalf("bootstrap: got %d expected %d, cache %q", w.Code, status, w.Header().Get("Cache-Control"))
	}
	var result M
	check(json.Unmarshal(w.Body.Bytes(), &result))
	if status != 200 && (len(result) != 1 || result["error"] == nil) {
		b.t.Fatal("document information in error response")
	}
	return result
}

func TestOfficeMode(t *testing.T) {
	for _, tc := range []struct{ ext, role, requested, want string }{
		{".xlsx", "editor", "", "edit"}, {".docx", "admin", "", "edit"},
		{".pptx", "legacy", "", "edit"}, {".docx", "owner", "review", "review"},
		{".xlsx", "editor", "review", "view"}, {".docx", "viewer", "review", "view"},
		{".pdf", "owner", "", "view"}, {".vsdx", "owner", "", "view"},
		{".docx", "viewer", "edit", "view"}, {".docx", "owner", "view", "view"},
	} {
		f := file{storage: id() + tc.ext, role: tc.role}
		if got := f.officeMode(tc.requested); got != tc.want {
			t.Errorf("%v: got %s", tc, got)
		}
	}
}

type editorTransport func(*http.Request) (*http.Response, error)

func (fn editorTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func checkOfficeBootstrap(t *testing.T, owner, reader browser, ownerID, readerID string) {
	root := t.TempDir()
	const bucket = "192.0.2.1"
	key, storage, secret := id(), id()+".xlsx", token()
	t.Setenv("STUDIO_OFFICE_ROOT", root)
	t.Setenv("STUDIO_DS_CONFIG", filepath.Join(root, "ds.json"))
	check(os.Mkdir(filepath.Join(root, bucket), 0700))
	check(os.WriteFile(filepath.Join(root, bucket, storage), []byte("sheet"), 0600))
	settings := M{"services": M{"CoAuthoring": M{"secret": M{"browser": M{"string": secret}}}}}
	check(os.WriteFile(os.Getenv("STUDIO_DS_CONFIG"), []byte(encode(settings)), 0600))
	db := owner.a.db
	_, err := db.Exec("INSERT INTO files(id,kind,name,storage_name,created,updated_at,owner_id) VALUES($1,'office','test.xlsx',$2,'',0,$3)", key, storage, ownerID)
	check(err)
	_, err = db.Exec("INSERT INTO office_drafts VALUES($1)", key)
	check(err)
	draft := func() bool {
		var exists bool
		check(db.QueryRow("SELECT EXISTS(SELECT FROM office_drafts WHERE doc=$1)", key).Scan(&exists))
		return exists
	}

	wantMode, title, signingKey := "view", storage, secret
	calls := 0
	original := officeClient
	defer func() { officeClient = original }()
	officeClient = &http.Client{Transport: editorTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		q := r.URL.Query()
		if r.URL.Host != "127.0.0.1:3000" || r.URL.Path != "/editor" || q.Get("mode") != wantMode ||
			q.Get("fileName") != storage || r.Header.Get("X-Forwarded-For") != bucket || r.Header.Get("Cookie") != "" {
			t.Fatal("unexpected editor request")
		}
		doc := M{"title": title, "permissions": M{"edit": true, "copy": true, "download": true, "print": false}}
		editor := M{"mode": "edit", "user": M{"id": "local"}}
		claims := jwt.MapClaims{"document": doc, "editorConfig": editor, "exp": time.Now().Unix() + 60}
		signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(signingKey))
		check(err)
		html := "var config = " + encode(M{"token": signed, "document": doc, "editorConfig": editor}) + ";"
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(html))}, nil
	})}
	reader.bootstrap(key, 403, nil)
	owner.send("/bootstrap/"+key, nil, 400)
	if calls != 0 || !draft() {
		t.Fatal("unapproved editor request")
	}
	_, err = db.Exec("INSERT INTO file_grants VALUES($1,$2,'viewer')", "office:"+key, readerID)
	check(err)
	_, err = db.Exec("INSERT INTO policies(file_key,copy_level) VALUES($1,'owner')", "office:"+key)
	check(err)
	office := obj(reader.bootstrap(key+"?mode=edit", 200, nil)["office"])
	cfg := obj(office["config"])
	verified := signedClaims(str(cfg["token"]), []byte(secret))
	perms, editor := obj(obj(verified["document"])["permissions"]), obj(verified["editorConfig"])
	if office["mode"] != "view" || editor["mode"] != "view" || obj(editor["user"])["id"] != readerID ||
		perms["edit"] != false || perms["copy"] != false || perms["print"] != false ||
		encode(cfg["document"]) != encode(verified["document"]) || encode(cfg["editorConfig"]) != encode(editor) {
		t.Fatal("incorrect viewer permissions or identity")
	}
	owner.bootstrap(key+"?mode=view", 200, nil)
	wantMode = ""
	for _, mismatch := range []bool{true, false} {
		title, signingKey = storage, token()
		if mismatch {
			title, signingKey = id()+".xlsx", secret
		}
		reply := owner.bootstrap(key, 200, nil)
		if reply["office"] != nil || obj(obj(reply["resolved"])["initial"])["storageName"] != storage || !draft() {
			t.Fatal("unverified config returned or draft consumed")
		}
	}
	title, signingKey = storage, secret
	office = obj(owner.bootstrap(key, 200, nil)["office"])
	if office["mode"] != "edit" || draft() {
		t.Fatal("editing did not close the draft")
	}
	// Opening the canonical address must apply organization rights to the
	// signed editor config too, even for a member with an explicit view grant.
	share := "/personal/share/office:" + key
	policy := obj(owner.api(share, nil, 200)["policy"])
	policy["scope"] = "orgEdit"
	owner.api(share, M{"action": "settings", "policy": policy}, 200)
	office = obj(reader.bootstrap(key, 200, nil)["office"])
	verified = signedClaims(str(obj(office["config"])["token"]), []byte(secret))
	if office["mode"] != "edit" || obj(obj(verified["document"])["permissions"])["edit"] != true ||
		obj(obj(verified["editorConfig"])["user"])["id"] != readerID {
		t.Fatal("organization editor missing signed Office rights")
	}
	html := owner.send("/native?fileName="+storage+"&lang=zh", nil, 200).Body.String()
	if !strings.Contains(html, `"id":"`+ownerID+`"`) || !strings.HasSuffix(html, "};") {
		t.Fatal("legacy editor config rewrite failed")
	}
	_, err = db.Exec("UPDATE files SET owner_id=NULL WHERE id=$1", key)
	check(err)
	local := browser{t: t, a: &app{db: db}}
	local.bootstrap(key, 404, nil)
	reply := local.bootstrap(key, 200, map[string]string{"X-MagicDoc-Office-Client": bucket})
	if obj(reply["session"])["enabled"] != false || obj(obj(obj(obj(reply["office"])["config"])["editorConfig"])["user"])["id"] != "local" {
		t.Fatal("standalone user changed")
	}
}
