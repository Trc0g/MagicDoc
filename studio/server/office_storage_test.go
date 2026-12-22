package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func officePackage(value string) []byte {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range []string{"[Content_Types].xml", "xl/workbook.xml"} {
		f, err := w.Create(name)
		check(err)
		_, err = io.WriteString(f, value)
		check(err)
	}
	check(w.Close())
	return buf.Bytes()
}

func checkManagedOffice(t *testing.T, owner, reader browser, readerID string) {
	a := *owner.a
	owner.a, reader.a = &a, &a
	owner.t, reader.t = t, t
	a.storage = testStorage(t, a.db)
	t.Setenv("STUDIO_DS_CONFIG", filepath.Join(t.TempDir(), "local.json"))
	secrets := M{"browser": M{"string": token()}, "outbox": M{"string": token()}}
	check(os.WriteFile(os.Getenv("STUDIO_DS_CONFIG"), []byte(encode(M{"services": M{"CoAuthoring": M{"secret": secrets}}})), 0600))
	upload := func(data []byte, status int) M {
		t.Helper()
		var body bytes.Buffer
		m := multipart.NewWriter(&body)
		part, err := m.CreateFormFile("file", "测试.xlsx")
		check(err)
		_, err = part.Write(data)
		check(err)
		check(m.Close())
		r := httptest.NewRequest("POST", "/office/upload", &body)
		r.Header.Set("Content-Type", m.FormDataContentType())
		r.Header.Set("Origin", a.auth.origin)
		for _, cookie := range owner.cookies {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("upload returned %d: %s", w.Code, w.Body)
		}
		var out M
		check(json.Unmarshal(w.Body.Bytes(), &out))
		return out
	}
	upload([]byte("not an xlsx"), 415)
	original := officePackage("first")
	f := upload(original, 201)
	doc := str(f["id"])
	download := "/office/download/" + str(f["storageName"])
	if f["managedOffice"] != true || !bytes.Equal(owner.send(download, nil, 200).Body.Bytes(), original) {
		t.Fatal("missing Office source")
	}
	_, err := a.db.Exec("INSERT INTO file_grants VALUES($1,$2,'viewer')", "office:"+doc, readerID)
	check(err)
	if got := mediaRequest(owner, "GET", download, "Range", "bytes=0-3", 206); !bytes.Equal(got.Body.Bytes(), original[:4]) {
		t.Fatal("Office range download mismatch")
	}
	reader.send(download, nil, 403)
	reader.send("/office/copy/"+doc, M{"name": "copy.xlsx"}, 403)
	copyFile := owner.api("/office/copy/"+doc, M{"name": "copy.xlsx"}, 201)
	config := func(b browser) M {
		cfg := obj(obj(b.bootstrap(doc, 200, nil)["office"])["config"])
		return M(signedClaims(str(cfg["token"]), dsSecret("browser")))
	}
	v := config(reader)
	if obj(v["editorConfig"])["callbackUrl"] != nil || obj(obj(v["document"])["permissions"])["edit"] != false {
		t.Fatal("viewer can save")
	}
	cfg := config(owner)
	key := str(obj(cfg["document"])["key"])
	source := str(obj(cfg["document"])["url"])
	callback := str(obj(cfg["editorConfig"])["callbackUrl"])
	internal := func(method, url string, body M, bearer string, status int) []byte {
		t.Helper()
		r := httptest.NewRequest(method, url, bytes.NewBufferString(encode(body)))
		r.RemoteAddr = "127.0.0.1:3456"
		r.Header.Set("Authorization", "Bearer "+bearer)
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("internal %s returned %d, want %d", method, w.Code, status)
		}
		return w.Body.Bytes()
	}
	internal("GET", source+"x", nil, "", 403)
	if !bytes.Equal(internal("GET", source, nil, "", 200), original) {
		t.Fatal("source mismatch")
	}
	prior := officeOutputClient
	defer func() { officeOutputClient = prior }()
	result := officePackage("force")
	calls := 0
	officeOutputClient = &http.Client{Transport: editorTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "127.0.0.1" {
			t.Fatal("used external host")
		}
		return &http.Response{Body: io.NopCloser(bytes.NewReader(result)), StatusCode: 200}, nil
	})}
	save := func(status, stamp int, path string, tamper bool, expected int) {
		t.Helper()
		body := M{"key": key, "status": status, "url": "https://docs.invalid/cache/files/data/" + key + "_output/" + path}
		claims := jwt.MapClaims{"payload": body, "iat": time.Now().Unix() + int64(stamp), "exp": time.Now().Unix() + 60}
		bearer, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(dsSecret("outbox"))
		check(err)
		if tamper {
			body["url"] = "https://other.invalid/"
		}
		internal("POST", callback, body, bearer, expected)
	}
	save(6, -2, "file", true, 403)
	save(6, -2, "../file", false, 403)
	save(6, -2, "file", false, 200)
	save(6, -2, "file", false, 200)
	save(6, -5, "stale", false, 200)
	if calls != 1 || str(obj(config(owner)["document"])["key"]) != key {
		t.Fatal("duplicate force save or session reset")
	}
	force := result
	result = []byte("incomplete")
	save(2, 0, "final", false, 415)
	if !bytes.Equal(owner.send(download, nil, 200).Body.Bytes(), force) {
		t.Fatal("failed save overwrote current version")
	}
	result = officePackage("final")
	save(2, 0, "final", false, 200)
	save(6, 0, "late", false, 200)
	internal("GET", source, nil, "", 404)
	if calls != 3 || str(obj(config(owner)["document"])["key"]) == key || !bytes.Equal(owner.send(download, nil, 200).Body.Bytes(), result) {
		t.Fatal("final save or stale callback handling failed")
	}
	if !bytes.Equal(owner.send("/office/download/"+str(copyFile["storageName"]), nil, 200).Body.Bytes(), original) {
		t.Fatal("copy changed with source")
	}
}

func TestLegacyOfficeMigration(t *testing.T) {
	db := testDatabase(t)
	a := &app{db: db, storage: testStorage(t, db)}
	ctx := context.Background()
	root := t.TempDir()
	t.Setenv("STUDIO_OFFICE_ROOT", root)
	doc, name := id(), id()+".xlsx"
	path := filepath.Join(root, "192.0.2.1", name)
	history := path + "-history"
	check(os.MkdirAll(filepath.Join(history, "1"), 0700))
	check(os.WriteFile(path, officePackage("data"), 0600))
	check(os.WriteFile(filepath.Join(history, "1", "diff.zip"), []byte("old history bytes"), 0600))
	_, err := db.Exec("INSERT INTO files(id,kind,name,storage_name,created,updated_at) VALUES($1,'office','old.xlsx',$2,'',0)", doc, name)
	check(err)
	symlink := filepath.Join(history, "link")
	check(os.Symlink(path, symlink))
	if optional(func() { a.storageTx(ctx, func(c *request) { c.importOffice(doc, name) }) }) {
		t.Fatal("accepted symbolic link")
	}
	var count int
	check(db.QueryRow("SELECT count(*) FROM office_objects WHERE doc=$1", doc).Scan(&count))
	if count != 0 {
		t.Fatal("partially imported document")
	}
	check(os.Remove(symlink))
	a.storageTx(ctx, func(c *request) { c.importOffice(doc, name) })
	_, err = db.Exec("UPDATE storage_objects SET touched_at=now()-interval '2 days' WHERE backend=$1", a.storage.active)
	check(err)
	a.collectStorage(ctx)
	a.storageTx(ctx, func(c *request) {
		testObject(t, a.storage, c.officeObject(doc), officePackage("data"))
		var o storedObject
		check(c.row("SELECT id,backend,sha256,size FROM storage_objects JOIN office_objects ON object_id=id WHERE doc=$1 AND slot='history/1/diff.zip'", doc).Scan(&o.id, &o.backend, &o.hash, &o.size))
		testObject(t, a.storage, o, []byte("old history bytes"))
	})
	// A standalone legacy editor URL must not resurrect the archived source.
	req := httptest.NewRequest("GET", "/native?fileName="+name, nil)
	w := httptest.NewRecorder()
	a.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatalf("managed file opened via archived source: %d", w.Code)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal("deleted legacy file")
	}
}
