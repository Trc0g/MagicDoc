package main

import (
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"
)

type apiContent struct {
	Format string `json:"format"`
	Value  string `json:"value"`
}

func (c *request) initialContent(kind string, in apiContent) {
	valid(in.Format == "markdown" && len(in.Value) <= 2<<20)
	switch kind {
	case "rich":
		c.body["content"] = importRich(c.r.Context(),in.Value)
	case "md":
		c.body["text"] = in.Value
	default:
		valid(false)
	}
}
func (c *request) apiContent(f *file, op string) M {
	valid(f.kind == "rich" || f.kind == "md")
	old := c.content(f)
	if !c.post {
		allow(f.perm(f.Copy))
		format := c.r.URL.Query().Get("format")
		valid(format == "" || format == "markdown" || format == "tiptap" && f.kind == "rich")
		if format == "markdown" {
			if f.kind == "md" {
				return M{"version": f.version, "format": format, "value": old, "sections": sourceSections(old), "length": len(strings.Split(old, "\n"))}
			}
			doc := readRich(old)
			return M{"version": f.version, "format": format, "value": markdownDoc(doc), "sections": sectionIndex(doc), "length": len(kids(doc))}
		}
		if f.kind == "rich" {
			return M{"version": f.version, "format": "tiptap", "value": json.RawMessage(old)}
		}
		return M{"version": f.version, "format": "markdown", "value": old}
	}
	allow(f.editable())
	var b struct {
		Version *int64
		Content apiContent
		Index   *int
	}
	c.decodeAPI(&b)
	valid(b.Version != nil)
	if *b.Version != f.version {
		fail(409, "version_conflict")
	}
	c.body = M{}
	c.initialContent(f.kind, b.Content)
	c.editRange(f, old, op, b.Index)
	if f.kind == "md" {
		s := strings.ReplaceAll(strings.ReplaceAll(str(c.body["text"]), "\r\n", "\n"), "\r", "\n")
		valid(len(s) <= 16<<20)
		cid := id()
		cid += "-000"
		row := []any{len(utf16.Encode([]rune(old)))}
		for _, line := range strings.Split(s, "\n") {
			row = append(row, line)
		}
		c.save(f, cid, encode(M{"clientID": cid, "changes": []any{row}}), s)
	} else {
		// Full replacement is a revision barrier. Stale ProseMirror clients reload.
		c.save(f, "", "", snapshot(c.body["content"]))
	}
	return M{"id": f.id, "version": f.version}
}

type exportData struct {
	name   string
	data   []byte
	reader *os.File
}

func (e *exportData) send(w http.ResponseWriter) {
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": e.name}))
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if e.reader != nil {
		io.Copy(w, e.reader)
		return
	}
	w.Write(e.data)
}
func (c *request) officePath(f *file) string {
	b := c.officeBucket(f.storage)
	found(b != "")
	return filepath.Join(env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files"), b, f.storage)
}
func stageOffice(storage string, data io.Reader, staged *[]string) {
	dir := filepath.Join(env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files"), "127.0.0.1")
	check(os.MkdirAll(dir, 0750))
	path := filepath.Join(dir, storage)
	fh, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0640)
	check(e)
	*staged = append(*staged, path)
	_, e = io.Copy(fh, data)
	closeErr := fh.Close()
	check(e)
	check(closeErr)
}
func (c *request) copyDocument(f *file, staged *[]string) M {
	allow(f.perm(f.Copy) && f.perm(f.Download))
	var b struct {
		Title  string
		Folder string `json:"folder_id"`
	}
	c.decodeAPI(&b)
	k := c.replay(b)
	if k == "" {
		k = c.duplicate(f, c.apiFolder(b.Folder), title(b.Title, 160), staged)
		c.recordCreation(b, k)
	}
	return c.documentInfo(c.apiFile(k))
}

func (c *request) duplicate(f *file, parent, name string, staged *[]string) string {
	allow(f.perm(f.Copy) && f.perm(f.Download))
	c.body = M{"node": parent, "name": name}
	switch f.kind {
	case "office":
		ext := filepath.Ext(f.storage)
		storage := id() + ext
		data, e := os.Open(c.officePath(f))
		check(e)
		defer data.Close()
		stageOffice(storage, data, staged)
		c.r.Header.Set("X-MagicDoc-Office-Client", "127.0.0.1")
		c.body["storageName"] = storage
		c.body["name"] = withExtension(name, ext)
	case "md":
		c.body["text"] = c.content(f)
		c.body["name"] = withExtension(name, ".md")
	case "rich":
		var content M
		check(json.Unmarshal([]byte(c.content(f)), &content))
		c.body["content"] = content
		c.body["copyFrom"] = f.id
	}
	return str(c.create(f.kind)["id"])
}

func (c *request) editRange(f *file, old string, op string, index *int) {
	if op == "" {
		valid(index == nil)
		return
	}
	valid(op == "append" || op == "insert" || strings.HasPrefix(op, "sections/"))
	var doc M
	var blocks []any
	var lines []string
	size := 0
	if f.kind == "rich" {
		doc = readRich(old)
		blocks = kids(doc)
		size = len(blocks)
	} else {
		lines = strings.Split(old, "\n")
		size = len(lines)
	}
	i, j := size, size
	switch op {
	case "append":
		valid(index == nil)
	case "insert":
		valid(index != nil && *index >= 0 && *index <= size)
		i = *index
		j = i
	default:
		valid(index == nil)
		key := strings.TrimPrefix(op, "sections/")
		n, e := strconv.Atoi(key)
		valid(e == nil && n >= 0 && n < size)
		i = n
		if f.kind == "rich" {
			j = sectionEnd(blocks, i)
		} else {
			level := 0
			for _, section := range sourceSections(old) {
				if section["id"] == key {
					level = section["level"].(int)
					continue
				}
				if level > 0 && section["level"].(int) <= level {
					j, _ = strconv.Atoi(str(section["id"]))
					break
				}
			}
			valid(level > 0)
		}
	}
	if f.kind == "rich" {
		doc["content"] = slices.Replace(blocks, i, j, kids(obj(c.body["content"]))...)
		c.body["content"] = doc
	} else {
		value := strings.ReplaceAll(strings.ReplaceAll(str(c.body["text"]), "\r\n", "\n"), "\r", "\n")
		c.body["text"] = strings.Join(slices.Replace(lines, i, j, value), "\n")
	}
}
