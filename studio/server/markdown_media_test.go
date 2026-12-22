package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"strings"
	"testing"

	"github.com/gen2brain/avif"
	"github.com/gen2brain/webp"
)

func modernImage(t *testing.T, kind string) []byte {
	t.Helper()
	pic := image.NewNRGBA(image.Rect(0, 0, 24, 18))
	for y := 0; y < 18; y++ {
		for x := 0; x < 24; x++ {
			pic.Set(x, y, color.NRGBA{25, 100, 200, 200})
		}
	}
	var buf bytes.Buffer
	switch kind {
	case "webp":
		check(webp.Encode(&buf, pic))
	case "avif":
		check(avif.Encode(&buf, pic))
	default:
		t.Fatal(kind)
	}
	return buf.Bytes()
}

func checkMarkdownMedia(t *testing.T, owner, viewer browser, viewerID string, stranger browser) {
	doc := str(owner.api("/", M{"name": "资源.md", "text": ""}, 201)["id"])
	share := "/personal/share/md:" + doc
	owner.api(share, M{"action": "grant", "ids": []string{viewerID}, "role": "viewer"}, 200)
	var pic, att M
	raw := modernImage(t, "avif")
	check(json.Unmarshal(owner.uploadMedia(doc, "images", "图.avif", raw, 201).Body.Bytes(), &pic))
	check(json.Unmarshal(owner.uploadAttachment(doc, "报价单.txt", []byte("hello"), 201).Body.Bytes(), &att))
	body := "![预览](" + str(pic["href"]) + ")\n\n[报价](" + str(att["href"]) + ")"
	write := func(version int, old, next string) {
		row := []any{len([]rune(old))}
		for _, s := range strings.Split(next, "\n") {
			row = append(row, s)
		}
		owner.api("/"+doc, M{"version": version, "updates": []any{M{"clientID": id() + "-000", "changes": []any{row}}}}, 200)
	}
	write(0, "", body)
	path := "/rich/" + doc
	viewer.uploadMedia(doc, "images", "图.avif", raw, 403)
	stranger.send(path+"/images/"+str(pic["id"]), nil, 403)
	viewer.send(path+"/attachments/"+str(att["id"]), nil, 403)
	img := viewer.send(path+"/images/"+str(pic["id"]), nil, 200)
	if !bytes.Equal(raw, img.Body.Bytes()) || img.Header().Get("Content-Type") != "image/avif" {
		t.Fatal("AVIF bytes or MIME changed")
	}
	copyBody := M{"name": "副本.md", "text": body, "copyFrom": doc}
	viewer.send("/", copyBody, 403)
	clone := str(owner.api("/", copyBody, 201)["id"])
	copied := str(owner.api("/"+clone, nil, 200)["text"])
	if strings.Contains(copied, doc) || strings.Count(copied, clone) != 2 {
		t.Fatal(copied)
	}
	for _, m := range resourceURL.FindAllString(copied, -1) {
		owner.send(strings.Replace(m, "/studio/api/documents/", "/rich/", 1), nil, 200)
	}
	count := func(want int) {
		var n int
		check(owner.a.db.QueryRow("SELECT count(*) FROM document_attachments WHERE doc_id=$1 AND unlinked_at IS NULL", doc).Scan(&n))
		if n != want {
			t.Fatalf("linked=%d want %d", n, want)
		}
	}
	count(2)
	write(1, body, "")
	count(0)
	write(2, "", body)
	count(2)
}
