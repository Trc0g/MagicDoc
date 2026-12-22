package main

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

type adminFileInput struct {
	Owner    string `json:"owner_sub"`
	Folder   string `json:"folder_id,omitempty"`
	Title    string `json:"title,omitempty"`
	Filename string `json:"filename"`
	URL      string `json:"source_url,omitempty"`
}

func (b adminFileInput) extension() string {
	name := title(b.Filename, 255)
	ext := strings.ToLower(filepath.Ext(name))
	valid(len(name) > len(ext))
	switch ext {
	case ".md", ".docx", ".xlsx", ".pptx", ".pdf", ".vsdx":
	default:
		fail(415, "不支持的文档类型")
	}
	return ext
}

func (b *adminFileInput) validate() {
	valid(subjectID.MatchString(b.Owner))
	b.Filename = title(b.Filename, 255)
	ext := b.extension()
	if b.Title == "" {
		b.Title = b.Filename
	}
	b.Title = withExtension(strings.TrimSpace(b.Title), ext)
	limit := 255
	if ext == ".md" {
		limit = 180
	}
	b.Title = title(b.Title, limit)
	valid(len(b.Title) > len(ext))
	if b.Folder == "" {
		b.Folder = "default"
	}
}

func (c *request) adminFileDetails(f *file, m M) {
	m["filename"], m["version"], m["url"], m["kind"] = f.name, f.version, m["web_url"], f.kind
	var n int64
	switch f.kind {
	case "office":
		if f.officeKey != "" {
			n = c.officeObject(f.id).size
		} else {
			stat, err := os.Stat(c.officePath(f))
			check(err)
			n = stat.Size()
		}
		m["extension"] = attachmentExt(f.storage)
	default:
		check(c.row("SELECT octet_length(content) FROM files WHERE id=$1", f.id).Scan(&n))
		if f.kind == "md" {
			m["extension"] = "md"
		} else {
			m["extension"] = "json"
		}
	}
	m["size"] = n
}

type adminPayload struct {
	text   string
	object storedObject
}

func (c *request) readAdminFile(b adminFileInput, src io.Reader) adminPayload {
	ext := b.extension()
	if ext == ".md" {
		data, err := io.ReadAll(io.LimitReader(src, (2<<20)+1))
		if len(data) > 2<<20 {
			fail(413, "Markdown 文件不能超过 2 MiB")
		}
		valid(err == nil && utf8.Valid(data) && !bytes.ContainsRune(data, 0))
		return adminPayload{text: string(data)}
	}
	return adminPayload{object: c.storage.saveOffice(c.r, src, ext)}
}

// Multipart fields may follow the file. Never hold database locks during a transfer.
func (c *request) adminUpload() {
	c.r.Body = http.MaxBytesReader(c.w, c.r.Body, officeLimit+(2<<20))
	mr, err := c.r.MultipartReader()
	valid(err == nil)
	var b adminFileInput
	var data adminPayload
	fields := map[string]*string{"owner_sub": &b.Owner, "folder_id": &b.Folder, "title": &b.Title}
	for {
		p, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			fail(413, "文件过大")
		}
		valid(err == nil)
		key := p.FormName()
		if key == "file" {
			valid(b.Filename == "" && p.FileName() != "")
			b.Filename = filepath.Base(strings.ReplaceAll(p.FileName(), "\\", "/"))
			data = c.readAdminFile(b, p)
		} else {
			field := fields[key]
			valid(field != nil && p.FileName() == "")
			v, err := io.ReadAll(io.LimitReader(p, 4097))
			valid(err == nil && len(v) <= 4096 && utf8.Valid(v))
			*field = string(v)
			delete(fields, key)
		}
	}
	b.validate()
	// Bind retries to the actual bytes, not multipart boundaries or field order.
	hash := data.object.hash
	if hash == "" {
		hash = digest(data.text)
	}
	c.createAdminFile(b, data, M{"input": b, "digest": hash})
}

func (c *request) adminImport(origins string, client *http.Client) {
	var b adminFileInput
	c.decodeAPI(&b)
	b.validate()
	u, err := url.Parse(b.URL)
	valid(err == nil && len(b.URL) <= 16384 && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.Fragment == "")
	trusted := false
	for _, origin := range strings.Split(origins, ",") {
		if strings.TrimSuffix(strings.TrimSpace(origin), "/") == "https://"+u.Host {
			trusted = true
			break
		}
	}
	allow(trusted)

	// Replay a completed import even when the source signature has since expired.
	// Recheck destination and idempotency under lock after the slow network step.
	c.adminDestination(b.Owner, b.Folder)
	if c.r.Header.Get("Idempotency-Key") != "" {
		if k := c.replay(b); k != "" {
			c.adminCreated(k, b.Owner, false, true)
			return
		}
	}
	check(c.tx.Rollback())
	c.tx = nil
	req, err := http.NewRequestWithContext(c.r.Context(), "GET", b.URL, nil)
	valid(err == nil)
	req.Header.Set("Accept-Encoding", "identity")
	res, err := client.Do(req)
	if err != nil {
		fail(502, "无法获取源文件")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		fail(502, "源文件下载失败")
	}
	if res.ContentLength > officeLimit {
		fail(413, "文件过大")
	}
	data := c.readAdminFile(b, res.Body)
	c.createAdminFile(b, data, b)
}

func (c *request) createAdminFile(b adminFileInput, data adminPayload, fingerprint any) {
	parent := c.adminDestination(b.Owner, b.Folder)
	idem := c.r.Header.Get("Idempotency-Key") != ""
	var k string
	if idem {
		k = c.replay(fingerprint)
	}
	if k == "" {
		kind := "office"
		c.body = M{"name": b.Title}
		if ext := b.extension(); ext == ".md" {
			kind = "md"
			c.body["text"] = data.text
		} else {
			c.officeSource = data.object
			c.body["storageName"] = id() + ext
		}
		k = str(c.createAt(kind, parent)["id"])
		if idem {
			c.recordCreation(fingerprint, k)
		}
	}
	c.adminCreated(k, b.Owner, false, true)
}

// Validate the target before receiving media, then lock and resolve ownership
// again before linking. The document can be moved or deleted during transfer.
func (c *request) adminMedia() {
	k := c.r.PathValue("id")
	image := strings.HasSuffix(c.r.URL.Path, "/images")
	mode := c.r.URL.Query().Get("append")
	valid(mode == "" || mode == "true" || mode == "false")
	c.post = false
	c.begin()
	sub := c.adminOwner(k, false)
	c.uid = c.apiUser(sub)
	target := c.apiFile(k)
	allow(target.role == "owner")
	valid(target.supportsMedia())
	check(c.tx.Rollback())
	c.tx = nil
	up := c.readUpload(image)
	c.post = true
	c.sourceClient = "admin"
	c.begin()
	if c.adminOwner(k, false) != sub {
		fail(409, "文档所有者已变化")
	}
	c.actor()
	f := c.apiFile(k)
	allow(f.role == "owner")
	valid(f.supportsMedia())
	fingerprint := M{"name": up.name, "digest": up.object.hash, "append": mode == "true"}
	idem := c.r.Header.Get("Idempotency-Key") != ""
	var att string
	if idem {
		att = c.replay(fingerprint)
	}
	if att == "" {
		att = c.linkUpload(k, up)
		if idem {
			c.recordCreation(fingerprint, att)
		}
		c.status = 201
	} else {
		found(exists(c.row("SELECT id FROM document_attachments WHERE doc_id=$1 AND id=$2 AND is_image=$3", k, att, image).Scan(&att)))
	}
	result := uploadInfo(k, att, up)
	result["url"] = c.auth.origin + str(result["href"])
	if image {
		result["thumbnail_url"] = str(result["url"]) + "?thumbnail=1"
	}
	if mode == "true" && c.status == 201 {
		if f.kind == "md" {
			c.appendMarkdownMedia(f, up.name, str(result["href"]), image)
		} else {
			doc := readRich(c.content(f))
			node := M{"type": "fileCard", "attrs": M{"mode": "attachment", "name": up.name, "href": result["href"], "size": up.object.size, "ext": result["ext"]}}
			if image {
				node = block("paragraph", M{"type": "image", "attrs": M{"src": result["href"], "alt": up.name}})
			}
			doc["content"] = append(kids(doc), node)
			c.save(f, "", "", snapshot(doc))
		}
	}
	result["version"] = f.version
	c.adminFinish(k, result)
}

// Record an insertion at the UTF-16 offset expected by CodeMirror so that
// concurrent editors can rebase pending edits without replacing the document.
func (c *request) appendMarkdownMedia(f *file, name, href string, image bool) {
	old := c.content(f)
	var b strings.Builder
	if old != "" {
		if !strings.HasSuffix(old, "\n") {
			b.WriteByte('\n')
		}
		if !strings.HasSuffix(old, "\n\n") {
			b.WriteByte('\n')
		}
	}
	if image {
		b.WriteByte('!')
	}
	b.WriteByte('[')
	for _, r := range name {
		if strings.ContainsRune("\\[]`*_~<>|&", r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	b.WriteString("](" + href + ")\n")
	insert := b.String()
	if len(old)+len(insert) > 2<<20 {
		fail(413, "Markdown 文件不能超过 2 MiB")
	}
	var changes []any
	if old != "" {
		changes = append(changes, len(utf16.Encode([]rune(old))))
	}
	row := []any{0}
	for _, line := range strings.Split(insert, "\n") {
		row = append(row, line)
	}
	cid := id() + "-000"
	c.save(f, cid, encode(M{"clientID": cid, "changes": append(changes, row)}), old+insert)
}
