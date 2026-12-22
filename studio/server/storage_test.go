package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
)

// Test databases are reused across runs, but t.TempDir is not.
func testStorage(t *testing.T, db *sql.DB) *storage {
	t.Helper()
	t.Setenv("MAGICDOC_STORAGE_PATH", t.TempDir())
	t.Setenv("MAGICDOC_STORAGE_DRIVER", "local")
	t.Setenv("MAGICDOC_S3_ENDPOINT", "")
	s := newStorage(db)
	s.active = "test-" + id()
	s.backends = map[string]objectBackend{s.active: s.backends["local"]}
	return s
}
func mediaRequest(b browser, method, path, header, value string, status int) *httptest.ResponseRecorder {
	b.t.Helper()
	r := httptest.NewRequest(method, b.a.auth.origin+path, nil)
	for _, cookie := range b.cookies {
		r.AddCookie(cookie)
	}
	r.Header.Set(header, value)
	w := httptest.NewRecorder()
	b.a.ServeHTTP(w, r)
	if w.Code != status {
		b.t.Fatalf("%s %s: got %d, expected %d", method, path, w.Code, status)
	}
	return w
}
func checkDocumentMedia(t *testing.T, owner, viewer browser, viewerID string, stranger browser) {
	a := owner.a
	db := a.db
	var buf bytes.Buffer
	check(png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 1230, 750))))
	inline := "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	content := block("doc", block("paragraph", M{"type": "image", "attrs": M{"src": inline}}))
	doc := str(owner.api("/rich/", M{"name": "媒体", "content": content}, 201)["id"])
	current := owner.api("/rich/"+doc, nil, 200)
	text := encode(current["content"])
	m := imageHrefRE.FindStringSubmatch(text)
	if m == nil || m[1] != doc || strings.Contains(text, "base64") {
		t.Fatal("inline image was not externalized")
	}
	path := "/rich/" + doc + "/images/" + m[2]
	share := "/personal/share/rich:" + doc
	owner.api(share, M{"action": "grant", "ids": []string{viewerID}, "role": "viewer"}, 200)
	viewer.uploadMedia(doc, "images", "test.png", buf.Bytes(), 403)
	owner.uploadMedia(doc, "images", "test.png", []byte("<svg/>"), 415)
	owner.send("/rich/"+doc+"/attachments/"+m[2], nil, 404)
	dl := viewer.send(path, nil, 200)
	if dl.Header().Get("Content-Type") != "image/png" || !bytes.Equal(dl.Body.Bytes(), buf.Bytes()) {
		t.Fatal("invalid original image")
	}
	etag := dl.Header().Get("ETag")
	if etag == "" {
		t.Fatal("missing ETag")
	}
	mediaRequest(viewer, "GET", path, "If-None-Match", etag, 304)
	mediaRequest(stranger, "GET", path, "If-None-Match", etag, 403)
	thumb := owner.send(path+"?thumbnail=1", nil, 200)
	cfg, err := png.DecodeConfig(thumb.Body)
	check(err)
	if cfg.Width != 960 {
		t.Fatalf("unexpected preview width %d", cfg.Width)
	}
	var up M
	check(json.Unmarshal(owner.uploadAttachment(doc, "file.png", buf.Bytes(), 201).Body.Bytes(), &up))
	att := str(up["id"])
	attachment := "/rich/" + doc + "/attachments/" + att
	mediaRequest(owner, "HEAD", attachment, "Accept", "*/*", 200)
	viewer.send(attachment, nil, 403)
	viewer.send("/rich/"+doc+"/images/"+att, nil, 404)
	parts := mediaRequest(owner, "GET", attachment, "Range", "bytes=2-9", 206)
	if !bytes.Equal(parts.Body.Bytes(), buf.Bytes()[2:10]) {
		t.Fatal("bad range")
	}
	prev := a.storage.attachmentLimit
	a.storage.attachmentLimit = 3
	owner.uploadAttachment(doc, "big", []byte("1234"), 413)
	a.storage.attachmentLimit = prev
	clone := str(owner.api("/rich/", M{"name": "图片副本", "content": current["content"], "copyFrom": doc}, 201)["id"])
	mc := imageHrefRE.FindStringSubmatch(encode(owner.api("/rich/"+clone, nil, 200)["content"]))
	if mc == nil || mc[1] != clone || mc[2] == m[2] {
		t.Fatal("incorrect cloned image URL")
	}
	var count int
	check(db.QueryRow("SELECT count(*) FROM document_attachments WHERE id IN ($1,$2,$3) AND data IS NULL AND object_id=(SELECT object_id FROM document_attachments WHERE id=$1)", att, m[2], mc[2]).Scan(&count))
	if count != 3 {
		t.Fatal("payload not shared between document, attachment and copy")
	}
	a.storageTx(t.Context(), func(c *request) {
		parsed := readRich(text)
		c.embedForExport(doc, parsed)
		if !strings.Contains(encode(parsed), inline) {
			t.Fatal("export lost original image")
		}
	})
	owner.api("/knowledge/", M{"action": "trash-file", "key": "rich:" + doc}, 200)
	owner.send(path, nil, 404)
	owner.send("/rich/"+clone+"/images/"+mc[2], nil, 200)
	_, err = db.Exec("UPDATE document_attachments SET unlinked_at=now()-interval '8 days' WHERE id=$1", att)
	check(err)
	a.collectStorage(t.Context())
	owner.api("/knowledge/", M{"action": "restore-file", "key": "rich:" + doc}, 200)
	owner.send(attachment, nil, 200)
	a.collectStorage(t.Context())
	owner.send(attachment, nil, 404)
	owner.send(path, nil, 200)
	legacyID := id()
	legacyPath := "/rich/" + doc + "/attachments/" + legacyID
	_, err = db.Exec("INSERT INTO document_attachments(id,doc_id,name,size,data,created_at) VALUES($1,$2,'legacy.bin',3,$3,$4)", legacyID, doc, []byte("old"), now())
	check(err)
	if owner.send(legacyPath, nil, 200).Body.String() != "old" {
		t.Fatal("legacy read failed")
	}
	a.storageTx(t.Context(), func(c *request) {
		if c.migrateMedia(legacyID[:31]) != legacyID {
			t.Fatal("missed legacy attachment")
		}
	})
	var migrated bool
	check(db.QueryRow("SELECT data IS NULL AND object_id IS NOT NULL FROM document_attachments WHERE id=$1", legacyID).Scan(&migrated))
	if !migrated || owner.send(legacyPath, nil, 200).Body.String() != "old" {
		t.Fatal("migration changed legacy link")
	}
	// Simulate a historical inline snapshot and migrate at a revision boundary.
	_, err = db.Exec("UPDATE files SET content=$1 WHERE id=$2", encode(content), doc)
	check(err)
	a.storageTx(t.Context(), func(c *request) {
		if c.migrateImages(doc[:31]) != doc {
			t.Fatal("migration missed snapshot")
		}
	})
	after := owner.api("/rich/"+doc, nil, 200)
	if strings.Contains(encode(after["content"]), "base64") || number(after["version"]) != number(current["version"])+1 {
		t.Fatal("missing image migration barrier")
	}
	if os.Getenv("STUDIO_BROWSER_TEST") == "1" {
		checkMarkdownBrowser(t, owner)
		checkMediaBrowser(t, owner, doc, inline)
		snapshot := encode(owner.api("/rich/"+doc, nil, 200)["content"])
		for _, value := range []string{"file.bin", "继续编辑", "粘贴图片", "drop.png"} {
			if !strings.Contains(snapshot, value) {
				t.Fatalf("missing %s", value)
			}
		}
		if strings.Contains(snapshot, "base64") {
			t.Fatal("inserted image still inlined")
		}
	}
}

func TestStorageBackends(t *testing.T) {
	db := testDatabase(t)
	local := testStorage(t, db)
	ctx := t.Context()
	data := []byte("legacy\x00payload")
	original := local.relocate(ctx, data, storedObject{size: int64(len(data))})
	testObject(t, local, original, data)
	if os.Getenv("MAGICDOC_TEST_S3") == "" {
		return
	}
	t.Setenv("MAGICDOC_STORAGE_DRIVER", "s3")
	t.Setenv("MAGICDOC_S3_ENDPOINT", os.Getenv("MAGICDOC_TEST_S3"))
	t.Setenv("MAGICDOC_S3_BUCKET", "magicdoc-test-"+id())
	t.Setenv("MAGICDOC_S3_ACCESS_KEY", os.Getenv("MAGICDOC_TEST_S3_ACCESS_KEY"))
	t.Setenv("MAGICDOC_S3_SECRET_KEY", os.Getenv("MAGICDOC_TEST_S3_SECRET_KEY"))
	remote := newStorage(db)
	b := remote.backend(remote.active).(*s3Backend)
	check(b.client.MakeBucket(ctx, b.bucket, minio.MakeBucketOptions{}))
	defer func() { check(b.client.RemoveBucket(context.Background(), b.bucket)) }()
	remote.backends[local.active] = local.backend(local.active)
	local.backends[remote.active] = b
	// Exercise an attachment above the old 32 MiB ceiling on both drivers.
	const largeSize = 33 << 20
	file, err := os.CreateTemp(t.TempDir(), "large")
	check(err)
	defer file.Close()
	check(file.Truncate(largeSize))
	large := local.save(ctx, file, local.attachmentLimit, "")
	largeRemote := remote.relocate(ctx, nil, large)
	defer b.remove(context.Background(), largeRemote.key())
	if largeRemote.size != largeSize || large.hash != largeRemote.hash {
		t.Fatal("large payload changed")
	}
	moved := remote.relocate(ctx, nil, original)
	defer b.remove(context.Background(), moved.key())
	testObject(t, remote, moved, data)
	if back := local.relocate(ctx, nil, moved); back.id != original.id {
		t.Fatal("roundtrip did not deduplicate")
	}
	empty := remote.save(ctx, strings.NewReader(""), 0, "")
	defer b.remove(context.Background(), empty.key())
	testObject(t, remote, empty, nil)
	_, err = db.Exec("UPDATE storage_objects SET touched_at=now()-interval '2 days' WHERE id IN ($1,$2,$3,$4,$5)", original.id, moved.id, empty.id, large.id, largeRemote.id)
	check(err)
	delete(remote.backends, "local")
	(&app{db: db, storage: remote}).collectStorage(ctx)
	for _, o := range []storedObject{original, moved, empty, large, largeRemote} {
		if r, err := remote.backend(o.backend).open(ctx, o.key()); err == nil {
			r.Close()
			t.Fatal("orphan object retained")
		}
	}
}
func testObject(t *testing.T, s *storage, o storedObject, data []byte) {
	ctx := t.Context()
	if dup := s.save(ctx, bytes.NewReader(data), o.size, o.hash); dup.id != o.id {
		t.Fatal("object deduplication failed")
	}
	r := s.open(ctx, o)
	defer r.Close()
	w := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/", nil)
	want := data
	if len(data) > 0 {
		req.Header.Set("Range", "bytes=1-4")
		want = data[1:5]
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, req, "file", time.Time{}, r)
	got, err := io.ReadAll(w.Result().Body)
	check(err)
	if w.Code >= 400 || !bytes.Equal(got, want) {
		t.Fatalf("backend %s: %d %q", o.backend, w.Code, got)
	}
}
