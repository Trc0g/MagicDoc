package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/minio/minio-go/v7"
)

func TestAdminFiles(t *testing.T) {
	db := testDatabase(t)
	a := &app{db: db, auth: &provider{issuer: "https://file-admin.invalid", origin: "https://docs.invalid"}}
	a.storage = testStorage(t, db)
	t.Run("disk", func(t *testing.T) { checkAdminFiles(t, a) })
	if os.Getenv("MAGICDOC_TEST_S3") == "" {
		return
	}
	t.Run("s3", func(t *testing.T) {
		t.Setenv("MAGICDOC_STORAGE_DRIVER", "s3")
		t.Setenv("MAGICDOC_S3_ENDPOINT", os.Getenv("MAGICDOC_TEST_S3"))
		t.Setenv("MAGICDOC_S3_BUCKET", "admin-test-"+id())
		t.Setenv("MAGICDOC_S3_ACCESS_KEY", os.Getenv("MAGICDOC_TEST_S3_ACCESS_KEY"))
		t.Setenv("MAGICDOC_S3_SECRET_KEY", os.Getenv("MAGICDOC_TEST_S3_SECRET_KEY"))
		a.storage = newStorage(db)
		b := a.storage.backend(a.storage.active).(*s3Backend)
		ctx := context.Background()
		check(b.client.MakeBucket(ctx, b.bucket, minio.MakeBucketOptions{}))
		defer func() {
			for item := range b.client.ListObjects(ctx, b.bucket, minio.ListObjectsOptions{Recursive: true}) {
				check(item.Err)
				check(b.client.RemoveObject(ctx, b.bucket, item.Key, minio.RemoveObjectOptions{}))
			}
			check(b.client.RemoveBucket(ctx, b.bucket))
		}()
		checkAdminFiles(t, a)
	})
}

func checkAdminFiles(t *testing.T, a *app) {
	t.Helper()
	const owner = "10000000-0000-4000-8000-000000000001"
	const creator = "10000000-0000-4000-8000-000000000002"
	const base = "/admin/v1/"
	h, err := a.adminHandler("127.0.0.1")
	check(err)
	call := func(method, path, key, typ string, body io.Reader, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, base+path, body)
		req.RemoteAddr = "127.0.0.1:1234"
		req.Header.Set("Content-Type", typ)
		req.Header.Set("Idempotency-Key", key)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: got %d, want %d: %.128s", path, w.Code, status, w.Body.String())
		}
		return w
	}
	result := func(w *httptest.ResponseRecorder) M { var r M; check(json.Unmarshal(w.Body.Bytes(), &r)); return r }
	post := func(path string, b M, status int) M {
		t.Helper()
		return result(call("POST", path, "", "application/json", strings.NewReader(encode(b)), status))
	}
	get := func(path string) *httptest.ResponseRecorder { t.Helper(); return call("GET", path, "", "", nil, 200) }
	kb := str(post("folders", M{"type": "knowledge_base", "owner_sub": owner, "title": "知识库"}, 201)["id"])
	folder := str(post("folders", M{"owner_sub": owner, "title": "资料", "folder_id": kb}, 201)["id"])
	upload := func(path, name, key string, raw []byte, status int) M {
		t.Helper()
		var buf bytes.Buffer
		m := multipart.NewWriter(&buf)
		f, err := m.CreateFormFile("file", name)
		check(err)
		_, err = f.Write(raw)
		check(err)
		if path == "documents/upload" {
			check(m.WriteField("owner_sub", creator))
			check(m.WriteField("folder_id", folder))
			check(m.WriteField("title", "会议资料"))
		}
		check(m.Close())
		return result(call("POST", path, key, m.FormDataContentType(), &buf, status))
	}
	var office string
	for _, file := range []string{"blank.docx", "grid.xlsx", "presentation.pptx", "blank.pdf", "示例.md"} {
		raw := []byte("# 示例\n")
		if file != "示例.md" {
			raw, err = os.ReadFile(filepath.Join("../public/templates", file))
			check(err)
		}
		key := id()
		item := upload("documents/upload", file, key, raw, 201)
		k := str(item["id"])
		if !docID.MatchString(k) || item["creator_sub"] != creator || item["owner_sub"] != owner || item["folder_id"] != folder || int(number(item["size"])) != len(raw) || item["extension"] != attachmentExt(file) || item["web_url"] != a.auth.origin+"/studio/docs/"+k {
			t.Fatal(item)
		}
		if upload("documents/upload", file, key, raw, 200)["id"] != k {
			t.Fatal("duplicate")
		}
		if item["type"] == "markdown" {
			upload("documents/upload", file, key, []byte("changed"), 409)
		} else {
			office = k
		}
		if info := result(get("documents/" + k)); encode(info) != encode(item) {
			t.Fatal(info, item)
		}
		dl := get("documents/" + k + "/download")
		if !bytes.Equal(dl.Body.Bytes(), raw) || !strings.HasPrefix(dl.Header().Get("Content-Disposition"), "attachment") {
			t.Fatal("download mismatch", file)
		}
	}
	upload("documents/upload", "test.exe", "", []byte("file"), 415)
	upload("documents/upload", "test.xlsx", "", []byte("not a workbook"), 415)
	upload("documents/upload", "test.md", "", []byte{0xff}, 400)
	upload("documents/upload", "big.md", "", make([]byte, (2<<20)+1), 413)
	upload("documents/"+office+"/attachments", "test.txt", "", []byte("hello"), 400)
	call("GET", "documents/"+id(), "", "", nil, 404)
	rich := str(post("documents", M{"owner_sub": owner, "title": "插入", "markdown": "原文"}, 201)["id"])
	path := "documents/" + rich
	upload(path+"/images", "bad.png", "", []byte("<svg/>"), 415)
	var img bytes.Buffer
	check(png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 30, 30))))
	imgUp := upload(path+"/images?append=true", "test.png", "", img.Bytes(), 201)
	k := id()
	att := upload(path+"/attachments?append=true", "备注.txt", k, []byte("hello"), 201)
	if imgUp["thumbnail_url"] != a.auth.origin+str(imgUp["href"])+"?thumbnail=1" || att["url"] != a.auth.origin+str(att["href"]) {
		t.Fatal("unstable URL")
	}
	if upload(path+"/attachments?append=true", "备注.txt", k, []byte("hello"), 200)["id"] != att["id"] {
		t.Fatal("duplicate attachment")
	}
	upload(path+"/attachments?append=true", "备注.txt", k, []byte("changed"), 409)
	tmp := upload(path+"/attachments", "other.txt", "", []byte("tmp"), 201)
	doc := get(path + "/download").Body.String()
	if !strings.Contains(doc, "原文") || !strings.Contains(doc, str(imgUp["href"])) || strings.Count(doc, str(att["href"])) != 1 || strings.Contains(doc, str(tmp["href"])) {
		t.Fatal(doc)
	}
	var n int
	check(a.db.QueryRow("SELECT count(*) FROM document_attachments WHERE doc_id=$1 AND unlinked_at IS NULL", rich).Scan(&n))
	if n != 2 {
		t.Fatal("wrong reference count", n)
	}

	// Upload to an empty Markdown document, substitute URLs and submit one revision.
	md := str(post("markdown", M{"owner_sub": owner, "title": "独立资源"}, 201)["id"])
	mp := "documents/" + md
	content := "开头🙂"
	for _, kind := range []string{"webp", "avif"} {
		raw := modernImage(t, kind)
		upload(mp+"/images", "bad."+kind, "", []byte("not an image"), 415)
		file := upload(mp+"/images", "图."+kind, "", raw, 201)
		if number(file["version"]) != 0 {
			t.Fatal("reference-only upload changed revision")
		}
		content += "\n\n![" + kind + "](" + str(file["href"]) + ")"
		upload(path+"/images", "图."+kind, "", raw, 201)
	}
	b := M{"version": 0, "content": M{"format": "markdown", "value": content}}
	call("PUT", mp+"/content", "", "application/json", strings.NewReader(encode(b)), 200)
	call("PUT", mp+"/content", "", "application/json", strings.NewReader(encode(b)), 409)
	a.storageTx(t.Context(), func(c *request) {
		doc := readRich(encode(richMarkdown(content)))
		c.embedForExport(md, doc)
		if !strings.Contains(encode(doc), "data:image/webp;") || !strings.Contains(encode(doc), "data:image/avif;") {
			t.Fatal("missing exported images")
		}
		officeCompatibleImages(t.Context(), doc)
		if strings.Count(encode(doc), "data:image/png;") != 2 {
			t.Fatal("missing Office PNG fallback")
		}
	})
	for _, kind := range []string{"images", "attachments"} {
		url := mp + "/" + kind + "?append=true"
		key := id()
		raw := modernImage(t, "webp")
		file := upload(url, "a[b].webp", key, raw, 201)
		if upload(url, "a[b].webp", key, raw, 200)["id"] != file["id"] {
			t.Fatal("replayed append duplicated")
		}
		next := get(mp + "/download").Body.String()
		marker := "[a\\[b\\].webp](" + str(file["href"]) + ")"
		if kind == "images" {
			marker = "!" + marker
		}
		if next != strings.TrimRight(content, "\n")+"\n\n"+marker+"\n" {
			t.Fatal(next)
		}
		var delta string
		check(a.db.QueryRow("SELECT data FROM changes WHERE doc=$1 AND version=$2", md, number(file["version"])).Scan(&delta))
		var update M
		check(json.Unmarshal([]byte(delta), &update))
		if apply(content, arr(update["changes"])) != next {
			t.Fatal("bad collaborative append")
		}
		content = next
	}
	check(a.db.QueryRow("SELECT count(*) FROM document_attachments WHERE doc_id=$1 AND unlinked_at IS NULL", md).Scan(&n))
	if n != 4 {
		t.Fatal("Markdown references not linked", n)
	}
	post("documents/import", M{"owner_sub": creator, "filename": "t.md", "source_url": "https://unlisted.invalid/private"}, 403)
	post("documents/import", M{"owner_sub": creator, "filename": "t.md", "source_url": "http://127.0.0.1/a"}, 400)
	for _, path := range []string{"documents/upload", "documents/import", path + "/images", path + "/attachments", path, path + "/download"} {
		method := "POST"
		if path == "documents/"+rich || strings.HasSuffix(path, "/download") {
			method = "GET"
		}
		r := httptest.NewRequest(method, base+path, nil)
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != 404 {
			t.Fatalf("public listener accepted %s: %d", path, w.Code)
		}
		r.RemoteAddr = "192.0.2.1:1000"
		w = httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatalf("untrusted admin peer for %s: %d", path, w.Code)
		}
	}

	// Use an isolated trusted TLS fixture for the success path. Production dialers reject loopback.
	var calls atomic.Int32
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("forwarded credentials")
		}
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "/file", 302)
			return
		}
		io.WriteString(w, "# 来源\n")
	}))
	defer srv.Close()
	client := srv.Client()
	client.CheckRedirect = markdownImageClient("").CheckRedirect
	importURL := func(link, key string, client *http.Client, status int) M {
		t.Helper()
		b := M{"owner_sub": creator, "filename": "原稿.md", "source_url": link, "folder_id": folder}
		req := httptest.NewRequest("POST", base+"documents/import", strings.NewReader(encode(b)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "private")
		req.Header.Set("Idempotency-Key", key)
		w := httptest.NewRecorder()
		a.serve(w, req, func(c *request) { c.adminImport(srv.URL, client) })
		if w.Code != status {
			t.Fatal(w.Code, w.Body.String())
		}
		return result(w)
	}
	importURL(srv.URL+"/file", "", markdownImageClient(srv.URL), 502)
	importURL(srv.URL+"/redirect", "", client, 502)
	key := id()
	link := srv.URL + "/file?temporary=1"
	first := importURL(link, key, client, 201)
	second := importURL(link, key, client, 200)
	if first["id"] != second["id"] || calls.Load() != 2 || get("documents/"+str(first["id"])+"/download").Body.String() != "# 来源\n" {
		t.Fatal("unexpected import or retry")
	}
}
