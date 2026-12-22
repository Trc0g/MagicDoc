package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/minio/minio-go/v7"
)

func checkDirectMedia(t *testing.T, owner, viewer browser, viewerID string, stranger browser) {
	t.Helper()
	a := owner.a
	old := a.storage
	t.Setenv("MAGICDOC_STORAGE_DRIVER", "s3")
	t.Setenv("MAGICDOC_S3_ENDPOINT", os.Getenv("MAGICDOC_TEST_S3"))
	t.Setenv("MAGICDOC_S3_PUBLIC_ENDPOINT", os.Getenv("MAGICDOC_TEST_S3"))
	t.Setenv("MAGICDOC_S3_DIRECT_UPLOAD", "true")
	t.Setenv("MAGICDOC_S3_DIRECT_DOWNLOAD", "true")
	t.Setenv("MAGICDOC_S3_BUCKET", "magicdoc-direct-"+id())
	t.Setenv("MAGICDOC_S3_ACCESS_KEY", os.Getenv("MAGICDOC_TEST_S3_ACCESS_KEY"))
	t.Setenv("MAGICDOC_S3_SECRET_KEY", os.Getenv("MAGICDOC_TEST_S3_SECRET_KEY"))
	a.storage = newStorage(a.db)
	d := a.storage.direct
	ctx := context.Background()
	check(d.client.MakeBucket(ctx, d.bucket, minio.MakeBucketOptions{}))
	defer func() {
		a.storage = old
		for item := range d.client.ListObjects(ctx, d.bucket, minio.ListObjectsOptions{Recursive: true}) {
			check(item.Err)
			check(d.client.RemoveObject(ctx, d.bucket, item.Key, minio.RemoveObjectOptions{}))
		}
		check(d.client.RemoveBucket(ctx, d.bucket))
	}()
	var buf bytes.Buffer
	check(png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 1230, 750))))
	inline := "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	content := block("doc", block("paragraph", M{"type": "image", "attrs": M{"src": inline}}))
	doc := str(owner.api("/rich/", M{"name": "直传", "content": content}, 201)["id"])
	root := "/rich/" + doc
	path := root + "/attachments"
	owner.api("/personal/share/rich:"+doc, M{"action": "grant", "ids": []string{viewerID}, "role": "viewer"}, 200)
	data := []byte("direct media")
	sum := sha256.Sum256(data)
	checksum := base64.StdEncoding.EncodeToString(sum[:])
	init := M{"action": "init", "name": "文件.html", "size": len(data), "checksum": checksum}
	viewer.send(path, init, 403)
	owner.send(path, M{"action": "init", "size": a.storage.attachmentLimit + 1}, 413)
	grant := owner.api(path, init, 200)
	finish := M{"action": "complete", "ticket": grant["ticket"]}
	owner.send(path, finish, 409)
	put := func(link string, payload []byte) int {
		req, err := http.NewRequest("PUT", link, bytes.NewReader(payload))
		check(err)
		req.Header.Set("Content-Type", "application/octet-stream")
		req.Header.Set("X-Amz-Checksum-Sha256", checksum)
		resp, err := http.DefaultClient.Do(req)
		check(err)
		resp.Body.Close()
		return resp.StatusCode
	}
	if put(str(grant["url"]), bytes.Repeat([]byte("a"), len(data))) < 400 || put(str(grant["url"]), data) != 200 {
		t.Fatal("S3 checksum validation failed")
	}
	owner.send(root+"/images", finish, 409)
	other := str(owner.api("/rich/", M{"name": "other", "content": block("doc", block("paragraph"))}, 201)["id"])
	owner.send("/rich/"+other+"/attachments", finish, 409)
	viewer.send(path, finish, 403)
	item := owner.api(path, finish, 201)
	owner.send(path, finish, 409)
	download := path + "/" + str(item["id"])
	stranger.send(download, nil, 403)
	viewer.send(download, nil, 403)
	mediaRequest(owner, "HEAD", download, "Accept", "*/*", 200)
	redirect := owner.send(download, nil, 302)
	signed := redirect.Header().Get("Location")
	if !strings.Contains(signed, "X-Amz-Signature=") || strings.Contains(signed, "uploads/") || redirect.Body.Len() != 0 {
		t.Fatal("invalid download redirect")
	}
	resp, err := http.Get(signed)
	check(err)
	body, err := io.ReadAll(resp.Body)
	check(err)
	resp.Body.Close()
	if !bytes.Equal(body, data) || !strings.HasPrefix(resp.Header.Get("Content-Disposition"), "attachment;") {
		t.Fatal("invalid direct download")
	}
	d.download = false
	if !bytes.Equal(owner.send(download, nil, 200).Body.Bytes(), data) {
		t.Fatal("relay fallback")
	}
	d.download = true
	bad := owner.api(root+"/images", init, 200)
	if put(str(bad["url"]), data) != 200 {
		t.Fatal("PUT")
	}
	owner.send(root+"/images", M{"action": "complete", "ticket": bad["ticket"]}, 415)
	_, err = a.db.Exec("UPDATE media_uploads SET expires_at=now()-interval '2 hours' WHERE id=$1", bad["ticket"])
	check(err)
	owner.send(root+"/images", M{"action": "complete", "ticket": bad["ticket"]}, 409)
	a.collectDirect(ctx)
	if _, err = d.client.StatObject(ctx, d.bucket, d.prefix+stagingKey(str(bad["ticket"])), minio.StatObjectOptions{}); minio.ToErrorResponse(err).StatusCode != 404 {
		t.Fatal("expired upload retained")
	}
	// An existing document image keeps its stable URL and serves a signed thumbnail.
	img := imageHrefRE.FindStringSubmatch(encode(owner.api(root, nil, 200)["content"]))
	if img == nil {
		t.Fatal("missing image")
	}
	loc := viewer.send(root+"/images/"+img[2]+"?thumbnail=1", nil, 302).Header().Get("Location")
	preview, err := http.Get(loc)
	check(err)
	cfg, err := png.DecodeConfig(preview.Body)
	preview.Body.Close()
	if err != nil || cfg.Width != 960 {
		t.Fatal("missing direct thumbnail")
	}
	if os.Getenv("STUDIO_BROWSER_TEST") == "1" {
		checkMarkdownBrowser(t, owner)
		checkMediaBrowser(t, owner, doc, inline)
	}
}
