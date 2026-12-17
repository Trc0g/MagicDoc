package main

import (
	"bytes"
	"encoding/json"
	"github.com/golang-jwt/jwt/v5"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

func dsSecret(name string) []byte {
	data, e := os.ReadFile(env("STUDIO_DS_CONFIG", "/etc/euro-office/documentserver/local.json"))
	check(e)
	var config M
	check(json.Unmarshal(data, &config))
	for _, k := range []string{"services", "CoAuthoring", "secret", name} {
		config = obj(config[k])
	}
	s := stringOf(config["string"])
	allow(s != "")
	return []byte(s)
}
func signedClaims(value string, key []byte) jwt.MapClaims {
	t, e := jwt.Parse(value, func(t *jwt.Token) (any, error) { return key, nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	allow(e == nil && t.Valid)
	return t.Claims.(jwt.MapClaims)
}
func (c *request) nativeFile(q url.Values) *file {
	for k, v := range q {
		allow(len(v) == 1 && (k == "fileName" || k == "lang" || k == "mode"))
	}
	mode := q.Get("mode")
	allow(mode == "" || mode == "view" || mode == "edit" || mode == "review")
	name := q.Get("fileName")
	allow(storageRE.MatchString(name))
	var key string
	allow(exists(c.row("SELECT id FROM files WHERE storage_name=$1", name).Scan(&key)))
	f := c.file(key, false)
	allow(f.role != "")
	return f
}
func (c *request) native() M {
	u, e := url.ParseRequestURI(c.r.Header.Get("X-MagicDoc-Original"))
	allow(e == nil)
	if u.Path == "/example/upload" {
		allow(c.uid != "" && c.r.Header.Get("Origin") == c.auth.origin && u.RawQuery == "")
		return M{}
	}
	allow(strings.ReplaceAll(u.Path, "//", "/") == "/example/download")
	q, e := url.ParseQuery(u.RawQuery)
	allow(e == nil)
	// Only the local document converter can retrieve the source without a browser session.
	client := c.r.Header.Get("X-MagicDoc-Client")
	if (client == "127.0.0.1" || client == "::1") && q.Has("useraddress") && storageRE.MatchString(q.Get("fileName")) {
		return M{}
	}
	f := c.nativeFile(q)
	allow(f.perm(f.Download))
	bucket := c.officeBucket(f.storage)
	allow(bucket != "")
	c.w.Header().Set("X-Office-Bucket", bucket)
	return M{}
}
func (c *request) editor() any {
	allow(!c.post)
	q, e := url.ParseQuery(c.r.URL.RawQuery)
	valid(e == nil)
	var f *file
	if c.auth != nil {
		f = c.nativeFile(q)
		if f.editable() && q.Get("mode") != "view" {
			c.exec("DELETE FROM office_drafts WHERE doc=$1", f.id)
		}
		allow(f.editable() || q.Get("mode") == "view")
	}
	r, e := http.NewRequestWithContext(c.r.Context(), "GET", "http://127.0.0.1:3000/editor?"+q.Encode(), nil)
	check(e)
	for _, k := range []string{"X-Forwarded-Host", "X-Forwarded-Proto", "X-Forwarded-Path", "X-Forwarded-For", "User-Agent", "Accept-Language"} {
		r.Header.Set(k, c.r.Header.Get(k))
	}
	if f != nil {
		bucket := c.officeBucket(f.storage)
		found(bucket != "")
		r.Header.Set("X-Forwarded-For", bucket)
	}
	res, e := (&http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(r)
	check(e)
	defer res.Body.Close()
	found(res.StatusCode == 200)
	data, e := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	check(e)
	if f != nil {
		data = c.restrictConfig(data, f)
	}
	c.after = func() { c.w.Header().Set("Content-Type", "text/html; charset=utf-8"); c.w.Write(data) }
	return nil
}

// Only rewrite a verified config from the local, pinned DocumentServer example.
// Never sign JSON supplied by a browser. Set both SDK and signed permissions.
func (c *request) restrictConfig(data []byte, f *file) []byte {
	index := bytes.Index(data, []byte("config = {"))
	found(index >= 0)
	start := index + len("config = ")
	dec := json.NewDecoder(bytes.NewReader(data[start:]))
	var cfg M
	check(dec.Decode(&cfg))
	key := dsSecret("browser")
	claims := signedClaims(str(cfg["token"]), key)
	doc, editor := obj(claims["document"]), obj(claims["editorConfig"])
	allow(doc["title"] == f.storage)
	perm := obj(doc["permissions"])
	for _, k := range []string{"copy", "download", "print"} {
		perm[k] = f.rights()[k] == true && perm[k] != false
	}
	if !f.editable() {
		for _, k := range []string{"edit", "review", "comment", "fillForms", "modifyContentControl", "protect", "modifyFilter"} {
			perm[k] = false
		}
		editor["mode"] = "view"
	}
	name, uid := c.name, c.uid
	if uid == "" {
		name = "访客"
		uid = "guest-" + id()
	}
	editor["user"] = M{"id": uid, "name": name, "image": c.avatar}
	cfg["document"] = doc
	cfg["editorConfig"] = editor
	value, e := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(key)
	check(e)
	cfg["token"] = value
	tail := data[start+int(dec.InputOffset()):]
	return bytes.Join([][]byte{data[:start], []byte(encode(cfg)), tail}, nil)
}

var mediaName = regexp.MustCompile(`^/slide-media/([a-zA-Z0-9_-]+)\.(mp3|mp4)$`)
var cacheName = regexp.MustCompile(`^[a-zA-Z0-9_.=-]{1,240}$`)

func (c *request) media() {
	bearer, ok := strings.CutPrefix(c.r.Header.Get("Authorization"), "Bearer ")
	allow(ok)
	claims := signedClaims(bearer, dsSecret("session"))
	doc, editor := obj(claims["document"]), obj(claims["editorConfig"])
	key := str(doc["key"])
	allow(cacheName.MatchString(key) && key != "." && key != ".." && editor["ds_isCloseCoAuthoring"] == false && editor["ds_sessionTimeConnect"] != nil)
	m := mediaName.FindStringSubmatch(c.r.URL.Path)
	valid(m != nil)
	base := "/var/lib/euro-office/documentserver/App_Data/cache/files/data/" + key + "/media/"
	stem, ext := m[1], m[2]
	if !c.post {
		c.w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeFile(c.w, c.r, base+stem+"."+ext)
		return
	}
	allow(obj(doc["permissions"])["edit"] == true && editor["mode"] != "view")
	valid(docID.MatchString(stem))
	n := c.r.ContentLength
	if n < 12 || n > 100<<20 {
		fail(413, "媒体文件须在 100 MiB 以内")
	}
	head := make([]byte, 12)
	_, e := io.ReadFull(c.r.Body, head)
	check(e)
	if ext == "mp4" && string(head[4:8]) != "ftyp" || ext == "mp3" && string(head[:3]) != "ID3" && !(head[0] == 255 && head[1]&224 == 224) {
		fail(415, "请选择 MP4 视频或 MP3 音频")
	}
	tmp, e := os.CreateTemp(base, ".media")
	check(e)
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	_, e = tmp.Write(head)
	check(e)
	_, e = io.CopyN(tmp, c.r.Body, n-12)
	check(e)
	check(tmp.Close())
	preview := "display8image" + stem + ".png"
	target := "display8image" + stem + "." + ext
	if e = os.Link(base+stem+".png", base+preview); e != nil {
		if os.IsNotExist(e) {
			fail(404, "找不到预览")
		}
		fail(409, "预览已关联媒体")
	}
	if e = os.Link(tmp.Name(), base+target); e != nil {
		os.Remove(base + preview)
		fail(409, "媒体已存在")
	}
	respond(c.w, 201, M{"name": filepath.Base(target), "preview": preview})
}
