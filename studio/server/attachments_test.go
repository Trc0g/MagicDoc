package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAttachmentHelpers(t *testing.T) {
	doc := strings.Repeat("a", 32)
	att := strings.Repeat("b", 32)

	if d, a, ok := parseAttachmentPath("/rich/" + doc + "/attachments"); !ok || d != doc || a != "" {
		t.Fatalf("upload path parse failed: %q %q %v", d, a, ok)
	}
	if !isAttachmentUpload("/rich/" + doc + "/attachments") {
		t.Fatal("expected upload path to match")
	}
	if d, a, ok := parseAttachmentPath("/rich/" + doc + "/attachments/" + att); !ok || d != doc || a != att {
		t.Fatalf("download path parse failed: %q %q %v", d, a, ok)
	}
	if isAttachmentUpload("/rich/" + doc + "/attachments/" + att) {
		t.Fatal("download path must not be treated as upload")
	}
	for _, bad := range []string{
		"/rich/" + doc,
		"/rich/" + doc + "/attachments/",
		"/rich/" + doc + "/attachments/" + att + "/extra",
		"/office/" + doc + "/attachments",
	} {
		if _, _, ok := parseAttachmentPath(bad); ok {
			t.Fatalf("unexpected match for %q", bad)
		}
	}
	if got := attachmentExt("Archive.TAR.GZ"); got != "gz" {
		t.Fatalf("expected gz, got %q", got)
	}
	if got := attachmentExt("README"); got != "" {
		t.Fatalf("expected empty ext, got %q", got)
	}
	md := markdownDoc(M{
		"type": "doc",
		"content": []any{
			M{"type": "fileCard", "attrs": M{"name": "需求包.zip", "href": attachmentHref(doc, att)}},
		},
	})
	if !strings.Contains(md, "[需求包.zip]("+attachmentHref(doc, att)+")") {
		t.Fatalf("unexpected markdown export: %q", md)
	}
}

func (b browser) uploadAttachment(docID, filename string, payload []byte, status int) *httptest.ResponseRecorder {
	return b.uploadMedia(docID, "attachments", filename, payload, status)
}

func (b browser) uploadMedia(docID, kind, filename string, payload []byte, status int) *httptest.ResponseRecorder {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, err := mw.CreateFormFile("file", filename)
	check(err)
	_, err = part.Write(payload)
	check(err)
	check(mw.Close())

	r := httptest.NewRequest("POST", b.a.auth.origin+"/rich/"+docID+"/"+kind, &body)
	r.Header.Set("Origin", b.a.auth.origin)
	r.Header.Set("Content-Type", mw.FormDataContentType())
	for _, cookie := range b.cookies {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	b.a.ServeHTTP(w, r)
	if w.Code != status {
		b.t.Fatalf("POST /rich/%s/%s: got %d expected %d (%s)", docID, kind, w.Code, status, w.Body.String())
	}
	return w
}

func TestDocumentAttachments(t *testing.T) {
	db := testDatabase(t)
	server := httptest.NewServer(http.HandlerFunc(mockSessions))
	defer server.Close()
	issuer := server.URL
	store := testStorage(t, db)
	a := &app{db: db, storage: store, auth: &provider{
		issuer:   issuer,
		origin:   "https://docs.invalid",
		cookie:   "test",
		client:   "unit",
		http:     server.Client(),
		sessions: checkQueue{token: serviceToken{value: "unit", until: now() + 60000}},
	}}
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

	owner, _ := member()
	viewer, viewerID := member()
	stranger, _ := member()
	checkMarkdownMedia(t, owner, viewer, viewerID, stranger)
	checkDocumentMedia(t, owner, viewer, viewerID, stranger)
	if os.Getenv("MAGICDOC_TEST_S3") != "" {
		checkDirectMedia(t, owner, viewer, viewerID, stranger)
	}

	docA := str(owner.api("/rich/", M{"name": "方案文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
	docB := str(owner.api("/rich/", M{"name": "其他文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])

	// 1. Upload non-Office binary & HTML files; verify metadata and workspace isolation.
	zipBytes := []byte("PK\x03\x04dummy-zip-content")
	w := owner.uploadAttachment(docA, "设计资源.zip", zipBytes, 201)
	var up M
	check(json.Unmarshal(w.Body.Bytes(), &up))
	attID := str(up["id"])
	if !docID.MatchString(attID) || up["name"] != "设计资源.zip" || up["ext"] != "zip" || up["href"] != attachmentHref(docA, attID) {
		t.Fatalf("unexpected upload response: %#v", up)
	}
	if int(up["size"].(float64)) != len(zipBytes) {
		t.Fatalf("unexpected size: %#v", up["size"])
	}

	htmlBytes := []byte("<script>alert(1)</script>")
	wHTML := owner.uploadAttachment(docA, "demo.html", htmlBytes, 201)
	var upHTML M
	check(json.Unmarshal(wHTML.Body.Bytes(), &upHTML))
	htmlAttID := str(upHTML["id"])

	// Attachments must NOT appear in workspace lists (rich / md / office / knowledge).
	for _, listPath := range []string{"/rich/", "/", "/office/", "/knowledge/"} {
		body := owner.send(listPath, nil, 200).Body.String()
		if strings.Contains(body, "设计资源.zip") || strings.Contains(body, attID) {
			t.Fatalf("attachment leaked into workspace list %s", listPath)
		}
	}

	// 2. Download headers & payload verification (always safe octet-stream + attachment).
	dl := owner.send("/rich/"+docA+"/attachments/"+htmlAttID, nil, 200)
	if !bytes.Equal(dl.Body.Bytes(), htmlBytes) {
		t.Fatal("downloaded bytes mismatch")
	}
	if ct := dl.Header().Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("expected application/octet-stream, got %q", ct)
	}
	if nosniff := dl.Header().Get("X-Content-Type-Options"); nosniff != "nosniff" {
		t.Fatalf("expected nosniff, got %q", nosniff)
	}
	if cd := dl.Header().Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment;") || !strings.Contains(cd, "demo.html") {
		t.Fatalf("unexpected Content-Disposition: %q", cd)
	}

	// 3. Cross-document IDOR protection.
	owner.send("/rich/"+docB+"/attachments/"+attID, nil, 404)

	// 4. Access control: stranger rejected, viewer cannot upload, viewer respects download policy.
	stranger.uploadAttachment(docA, "nope.txt", []byte("x"), 403)
	stranger.send("/rich/"+docA+"/attachments/"+attID, nil, 403)

	sharePath := "/personal/share/rich:" + docA
	owner.api(sharePath, M{"action": "grant", "ids": []string{viewerID}, "role": "viewer"}, 200)
	viewer.uploadAttachment(docA, "nope.txt", []byte("x"), 403)
	// Default download policy restricts downloads to editors and owners -> viewer must get 403.
	viewer.send("/rich/"+docA+"/attachments/"+attID, nil, 403)
	owner.send("/rich/"+docA+"/attachments/"+attID, nil, 200)

	// Allow viewers to download -> viewer must get 200.
	state := owner.api(sharePath, nil, 200)
	pol := obj(state["policy"])
	pol["download"] = "viewer"
	state = owner.api(sharePath, M{"action": "settings", "policy": pol}, 200)
	dlViewer := viewer.send("/rich/"+docA+"/attachments/"+attID, nil, 200)
	if !bytes.Equal(dlViewer.Body.Bytes(), zipBytes) {
		t.Fatal("viewer download mismatch")
	}

	// 5. Public share link anonymous reader can download when policy permits, never upload.
	pol = obj(state["policy"])
	pol["scope"] = "public"
	pol["download"] = "viewer"
	shareInfo := owner.api(sharePath, M{"action": "settings", "policy": pol}, 200)
	linkTok := str(shareInfo["token"])
	anon := browser{t, a, map[string]*http.Cookie{}}
	anon.api("/links/"+docA, M{"token": linkTok}, 200)
	if !bytes.Equal(anon.send("/rich/"+docA+"/attachments/"+attID, nil, 200).Body.Bytes(), zipBytes) {
		t.Fatal("public link reader download failed")
	}
	anon.uploadAttachment(docA, "anon.txt", []byte("x"), 403)

	// 6. Document copy clones attachments independently; trashing source keeps copy's attachment working.
	docContent := M{
		"type": "doc",
		"content": []any{
			M{"type": "fileCard", "attrs": M{
				"name": "设计资源.zip",
				"href": attachmentHref(docA, attID),
				"ext":  "zip",
				"size": len(zipBytes),
				"mode": "attachment",
			}},
		},
	}
	docC := str(owner.api("/rich/", M{"name": "方案副本", "content": docContent, "copyFrom": docA}, 201)["id"])
	copied := owner.api("/rich/"+docC, nil, 200)
	copiedJSON := encode(copied["content"])
	if strings.Contains(copiedJSON, attachmentHref(docA, attID)) {
		t.Fatalf("copied document still points to source attachment: %s", copiedJSON)
	}
	m := attachmentHrefRE.FindStringSubmatch(copiedJSON)
	if m == nil || m[1] != docC || m[2] == attID {
		t.Fatalf("expected rewritten attachment href for copy, got %s", copiedJSON)
	}
	clonedAttID := m[2]

	// Trash docA -> docA attachment becomes 404, docC cloned attachment still downloads 200.
	owner.api("/knowledge/", M{"action": "trash-file", "key": "rich:" + docA}, 200)
	owner.send("/rich/"+docA+"/attachments/"+attID, nil, 404)
	if !bytes.Equal(owner.send("/rich/"+docC+"/attachments/"+clonedAttID, nil, 200).Body.Bytes(), zipBytes) {
		t.Fatal("cloned attachment did not survive source trash")
	}

	// 7. Copy permission vs attachment download permission (with and without attachments).
	editor, editorID := member()
	plainDoc := str(owner.api("/rich/", M{"name": "无附件文档", "content": M{"type": "doc", "content": []M{{"type": "paragraph"}}}}, 201)["id"])
	attDoc := str(owner.api("/rich/", M{"name": "含附件文档", "content": M{"type": "doc", "content": []M{}}}, 201)["id"])
	wAtt := owner.uploadAttachment(attDoc, "清单.zip", zipBytes, 201)
	var upAtt M
	check(json.Unmarshal(wAtt.Body.Bytes(), &upAtt))
	attDocID := str(upAtt["id"])
	attDocContent := M{
		"type": "doc",
		"content": []any{
			M{"type": "fileCard", "attrs": M{
				"name": "清单.zip",
				"href": attachmentHref(attDoc, attDocID),
				"ext":  "zip",
				"size": len(zipBytes),
				"mode": "attachment",
			}},
		},
	}
	owner.api("/rich/"+attDoc, M{"version": 0, "name": "含附件文档", "content": attDocContent}, 200)

	for _, doc := range []string{plainDoc, attDoc} {
		sp := "/personal/share/rich:" + doc
		owner.api(sp, M{"action": "grant", "ids": []string{editorID}, "role": "editor"}, 200)
		s := owner.api(sp, nil, 200)
		p := obj(s["policy"])
		p["copy"] = "editor"
		p["download"] = "owner"
		p["print"] = "owner"
		owner.api(sp, M{"action": "settings", "policy": p}, 200)
	}

	// Without attachments: copy=true, download=false -> duplicate allowed and rights.duplicate=true.
	editorKnowledge := editor.api("/knowledge/", nil, 200)
	plainRights := obj(obj(editorKnowledge["rights"])["rich:"+plainDoc])
	attRights := obj(obj(editorKnowledge["rights"])["rich:"+attDoc])
	if plainRights["copy"] != true || plainRights["download"] != false || plainRights["duplicate"] != true {
		t.Fatalf("unexpected plain doc rights: %v", plainRights)
	}
	if attRights["copy"] != true || attRights["download"] != false || attRights["duplicate"] != false {
		t.Fatalf("unexpected attached doc rights: %v", attRights)
	}
	editor.api("/rich/", M{"name": "无附件副本", "content": M{"type": "doc", "content": []M{{"type": "paragraph"}}}, "copyFrom": plainDoc}, 201)

	// With attachments: copy=true, download=false -> copying attachment fails with 403.
	editor.api("/rich/", M{"name": "禁止复制附件副本", "content": attDocContent, "copyFrom": attDoc}, 403)

	// Enabling download for editor makes rights.duplicate=true and cloning succeed.
	attShare := "/personal/share/rich:" + attDoc
	attPol := obj(owner.api(attShare, nil, 200)["policy"])
	attPol["download"] = "editor"
	owner.api(attShare, M{"action": "settings", "policy": attPol}, 200)
	if r := obj(editor.api("/rich/"+attDoc, nil, 200)["rights"]); r["duplicate"] != true {
		t.Fatalf("expected duplicate=true once download enabled, got %v", r)
	}
	clonedByEditor := str(editor.api("/rich/", M{"name": "允许附件副本", "content": attDocContent, "copyFrom": attDoc}, 201)["id"])
	clonedMeta := editor.api("/rich/"+clonedByEditor, nil, 200)
	if m := attachmentHrefRE.FindStringSubmatch(encode(clonedMeta["content"])); m == nil || m[1] != clonedByEditor || m[2] == attDocID {
		t.Fatalf("editor copy did not clone attachment: %s", encode(clonedMeta["content"]))
	}

	// Copy disabled even when download allowed -> duplicate=false and 403.
	plainShare := "/personal/share/rich:" + plainDoc
	plainPol := obj(owner.api(plainShare, nil, 200)["policy"])
	plainPol["copy"] = "owner"
	plainPol["download"] = "editor"
	owner.api(plainShare, M{"action": "settings", "policy": plainPol}, 200)
	if r := obj(editor.api("/rich/"+plainDoc, nil, 200)["rights"]); r["duplicate"] != false {
		t.Fatalf("expected duplicate=false when copy restricted, got %v", r)
	}
	editor.api("/rich/", M{"name": "禁止复制无附件副本", "content": M{"type": "doc", "content": []M{}}, "copyFrom": plainDoc}, 403)
}
