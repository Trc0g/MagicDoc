package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// These handlers are on Studio's loopback listener only, never on the browser
// proxy. The capability is scoped to a single operation and editor generation.
func officeCapability(path string) string {
	h := hmac.New(sha256.New, dsSecret("outbox"))
	h.Write([]byte("magicdoc-office:" + path))
	return hex.EncodeToString(h.Sum(nil))
}
func internalOfficeURL(doc, key, op string) string {
	path := "/office-internal/" + doc + "/" + key + "/" + op
	return "http://127.0.0.1:3017" + path + "?signature=" + officeCapability(path)
}

func (c *request) storedOfficeConfig(f *file, mode string) M {
	requested := mode
	ext := strings.TrimPrefix(filepath.Ext(f.storage), ".")
	typ := map[string]string{"docx": "word", "xlsx": "cell", "pptx": "slide", "pdf": "pdf", "vsdx": "diagram"}[ext]
	found(typ != "")
	edit := f.editable() && mode != "view" && ext != "vsdx"
	rights := f.rights()
	perms := M{"edit": edit, "comment": edit, "review": edit, "fillForms": edit, "modifyContentControl": edit, "modifyFilter": edit, "protect": edit, "copy": rights["copy"], "print": rights["print"], "download": rights["download"]}
	if mode == "review" {
		perms["edit"] = false
		mode = "edit"
	}
	if !edit {
		mode = "view"
	}
	doc := M{"title": f.name, "fileType": ext, "key": f.officeKey, "url": internalOfficeURL(f.id, f.officeKey, "source"), "permissions": perms}
	uid, name := c.uid, c.name
	if uid == "" {
		uid = "guest-" + id()
		name = "访客"
	}
	ed := M{"lang": "zh", "mode": mode, "user": M{"id": uid, "name": name, "image": c.avatar},
		"coEditing":     M{"mode": "fast", "change": true},
		"customization": M{"autosave": true, "forcesave": true, "about": false, "feedback": false, "features": M{"featuresTips": false}}}
	if edit {
		ed["callbackUrl"] = internalOfficeURL(f.id, f.officeKey, "save")
		c.closeDraft(f, mode)
	}
	config := M{"type": "desktop", "width": "100%", "height": "100%", "documentType": typ, "document": doc, "editorConfig": ed}
	claims := jwt.MapClaims{}
	for k, v := range config {
		claims[k] = v
	}
	claims["exp"] = time.Now().Add(15 * time.Minute).Unix()
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(dsSecret("browser"))
	check(err)
	config["token"] = signed
	return M{"config": config, "mode": requested}
}

func (c *request) officeInternal() {
	r := c.r
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	allow(err == nil && net.ParseIP(host).IsLoopback())
	p := strings.Split(strings.TrimPrefix(r.URL.Path, "/office-internal/"), "/")
	found(len(p) == 3 && docID.MatchString(p[0]) && docID.MatchString(p[1]))
	doc, key := p[0], p[1]
	allow(hmac.Equal([]byte(r.URL.Query().Get("signature")), []byte(officeCapability(r.URL.Path))))
	if p[2] == "source" && (r.Method == "GET" || r.Method == "HEAD") {
		var o storedObject
		var name string
		found(exists(c.db.QueryRowContext(r.Context(), `SELECT s.id,s.backend,s.size,f.storage_name FROM office_objects a
   JOIN storage_objects s ON s.id=a.object_id JOIN files f ON f.id=a.doc WHERE a.doc=$1 AND a.edit_key=$2 AND f.deleted_at IS NULL`, doc, key).Scan(&o.id, &o.backend, &o.size, &name)))
		src := c.storage.open(r.Context(), o)
		defer src.Close()
		c.w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeContent(c.w, r, name, time.Time{}, src)
		return
	}
	found(p[2] == "save" && c.post)
	bearer, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	allow(ok)
	claims := signedClaims(bearer, dsSecret("outbox"))
	payload := obj(claims["payload"])
	allow(str(payload["key"]) == key)
	var body M
	checkBody := json.NewDecoder(http.MaxBytesReader(c.w, r.Body, 8<<20))
	valid(checkBody.Decode(&body) == nil)
	// Only consume values authenticated by the document server, never a URL
	// supplied solely in the POST body.
	allow(body["key"] == key && body["status"] == payload["status"] && str(body["url"]) == str(payload["url"]))
	status := number(payload["status"])
	switch status {
	case 1, 4: // Editing or closed without edits.
	case 2, 6:
		stamp := number(claims["iat"])
		c.app.storageTx(r.Context(), func(tx *request) {
			tx.commitOfficeSave(doc, key, status, stamp, str(payload["url"]))
		})
	case 3, 7:
		fail(502, "office_save_failed")
	default:
		fail(400, "unknown_office_status")
	}
	respond(c.w, 200, M{"error": 0})
}

// Only the signed DocumentServer cache path is used. Never dial the host in
// the callback (including the public WAF), or follow an HTTP redirect.
func officeOutputURL(raw, key string) string {
	u, err := url.Parse(raw)
	allow(err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.User == nil && u.Fragment == "")
	const prefix = "/cache/files/data/"
	allow(strings.HasPrefix(u.Path, prefix) && !strings.ContainsAny(u.Path, "\\\x00"))
	parts := strings.Split(strings.TrimPrefix(u.Path, prefix), "/")
	allow(len(parts) >= 2 && (parts[0] == key || strings.HasPrefix(parts[0], key+"_")))
	for _, part := range parts {
		allow(part != "" && part != "." && part != "..")
	}
	u.Scheme = "http"
	u.Host = "127.0.0.1"
	return u.String()
}

var officeOutputClient = &http.Client{Timeout: 2 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (c *request) commitOfficeSave(doc, key string, status, stamp int64, raw string) {
	var name string
	if !exists(c.row("SELECT storage_name FROM files WHERE id=$1 AND kind='office' FOR UPDATE", doc).Scan(&name)) {
		return
	}
	var current string
	var last int64
	found(exists(c.row("SELECT edit_key,force_time FROM office_objects WHERE doc=$1 AND slot='current' FOR UPDATE", doc).Scan(&current, &last)))
	if current != key || (status == 6 && stamp < last) {
		return
	}
	endpoint := officeOutputURL(raw, key)
	receipt := digest(encode([]any{status, endpoint}))
	if c.exec("INSERT INTO office_saves(doc,edit_key,receipt) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", doc, key, receipt) == 0 {
		return
	}
	req, err := http.NewRequestWithContext(c.r.Context(), "GET", endpoint, nil)
	check(err)
	res, err := officeOutputClient.Do(req)
	check(err)
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		fail(502, "office_output_unavailable")
	}
	if res.ContentLength > officeLimit {
		fail(413, "office_output_too_large")
	}
	o := c.storage.saveOffice(c.r, io.LimitReader(res.Body, officeLimit+1), filepath.Ext(name))
	c.storage.verify(c.r.Context(), o)
	c.replaceOffice(doc, o, status == 2, stamp)
	if status == 2 {
		// Late retries are rejected by the new key, so the receipts can expire.
		c.exec("DELETE FROM office_saves WHERE doc=$1 AND edit_key=$2", doc, key)
	}
}
