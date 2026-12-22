package main

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const officeLimit = int64(1 << 30)

func (c *request) officeObject(doc string) storedObject {
	var o storedObject
	found(exists(c.row(`SELECT s.id,s.backend,s.sha256,s.size FROM office_objects a
 JOIN storage_objects s ON s.id=a.object_id WHERE a.doc=$1 AND a.slot='current'`, doc).Scan(&o.id, &o.backend, &o.hash, &o.size)))
	return o
}

func (c *request) putOffice(doc string, o storedObject) {
	c.exec("INSERT INTO office_objects(doc,slot,object_id,edit_key) VALUES($1,'current',$2,$3)", doc, o.id, id())
}

// Caller holds the files row lock. Keep one collaboration key across force
// saves; only a final save or an API replacement opens a new generation.
func (c *request) replaceOffice(doc string, o storedObject, final bool, stamp int64) {
	c.exec(`INSERT INTO office_objects(doc,slot,object_id,created_at)
 SELECT a.doc,'version/'||f.version,a.object_id,a.created_at FROM office_objects a JOIN files f ON f.id=a.doc
 WHERE a.doc=$1 AND a.slot='current' AND a.object_id<>$2`, doc, o.id)
	if c.exec(`UPDATE office_objects SET object_id=$2,edit_key=CASE WHEN $3 THEN $4 ELSE edit_key END,
 force_time=CASE WHEN $3 THEN 0 ELSE $5 END,created_at=now() WHERE doc=$1 AND slot='current'`, doc, o.id, final, id(), stamp) != 1 {
		fail(409, "office_session_changed")
	}
	c.exec("UPDATE files SET version=version+1,updated_at=greatest(updated_at+1,$2) WHERE id=$1", doc, now())
}

func (c *request) officeReader(f *file) io.ReadSeekCloser {
	if f.officeKey != "" {
		return c.storage.open(c.r.Context(), c.officeObject(f.id))
	}
	r, err := os.Open(c.officePath(f))
	check(err)
	return r
}

// Only converters and OOXML tools require a filesystem path. Keep temporary
// files private, bounded and independent of the lifetime of the database row.
func (c *request) materializeOffice(f *file) (string, func()) {
	if f.officeKey == "" {
		return c.officePath(f), func() {}
	}
	o := c.officeObject(f.id)
	if o.size > 128<<20 {
		fail(413, "payload_too_large")
	}
	r := c.storage.open(c.r.Context(), o)
	defer r.Close()
	tmp, err := os.CreateTemp("", "magicdoc-office-*"+filepath.Ext(f.storage))
	check(err)
	cleanup := func() { os.Remove(tmp.Name()) }
	ok := false
	defer func() {
		if !ok {
			tmp.Close()
			cleanup()
		}
	}()
	_, err = io.CopyN(tmp, r, o.size)
	check(err)
	check(tmp.Close())
	ok = true
	return tmp.Name(), cleanup
}

func (c *request) copyOfficeObject(f *file) storedObject {
	allow(f.canDuplicate())
	if f.officeKey != "" {
		return c.officeObject(f.id)
	}
	r := c.officeReader(f)
	defer r.Close()
	return c.storage.save(c.r.Context(), r, officeLimit, "")
}

func (c *request) officeDownload(name string) any {
	f := c.nativeFile(map[string][]string{"fileName": {name}})
	allow(f.perm(f.Download))
	r := c.officeReader(f)
	c.closeOffice = r
	c.after = func() {
		h := c.w.Header()
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": f.name}))
		h.Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(c.w, c.r, f.name, time.Time{}, r)
	}
	return nil
}

func checkOfficeFormat(file *os.File, n int64, ext string) {
	var header [8]byte
	if _, err := file.ReadAt(header[:], 0); err != nil {
		fail(415, "Office 文件为空或不完整")
	}
	if ext == ".pdf" {
		valid(bytes.HasPrefix(header[:], []byte("%PDF-")))
		return
	}
	// Password-protected Office packages use an OLE container.
	if bytes.Equal(header[:], []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}) {
		return
	}
	part := map[string]string{".docx": "word/document.xml", ".xlsx": "xl/workbook.xml", ".pptx": "ppt/presentation.xml", ".vsdx": "visio/document.xml"}[ext]
	z, err := zip.NewReader(file, n)
	if err == nil {
		var content, main bool
		for _, entry := range z.File {
			content = content || entry.Name == "[Content_Types].xml"
			main = main || entry.Name == part
		}
		if content && main {
			return
		}
	}
	fail(415, "文件内容与 Office 格式不匹配")
}

func (s *storage) saveOffice(r *http.Request, src io.Reader, ext string) storedObject {
	tmp, o := s.stage(r.Context(), src, officeLimit)
	defer tmp.Close()
	checkOfficeFormat(tmp, o.size, ext)
	return s.persist(r.Context(), tmp, o)
}

func (c *request) prepareOfficeUpload() {
	allow(c.auth == nil || c.uid != "")
	node := c.r.URL.Query().Get("node")
	if node == "" {
		node = "default"
	}
	c.begin()
	c.node(node)
	c.checkAccess()
	check(c.tx.Rollback())
	c.tx = nil
	uid := c.uid
	c.r.Body = http.MaxBytesReader(c.w, c.r.Body, officeLimit+(2<<20))
	mr, err := c.r.MultipartReader()
	valid(err == nil)
	part, err := mr.NextPart()
	valid(err == nil && part.FormName() == "file")
	name := title(filepath.Base(strings.ReplaceAll(part.FileName(), "\\", "/")), 255)
	ext := strings.ToLower(filepath.Ext(name))
	storage := id() + ext
	valid(storageRE.MatchString(storage) && len(name) > len(ext))
	o := c.storage.saveOffice(c.r, part, ext)
	*c = request{app: c.app, w: c.w, r: c.r, post: true, status: 200, officeSource: o, body: M{"storageName": storage, "name": name, "node": node}}
	if c.authenticate(c.r.URL.Path) || c.uid != uid {
		fail(401, "登录状态已变化，请重新上传")
	}
}

func (c *request) copyOffice(doc string) M {
	f := c.file(doc, false)
	found(f.kind == "office")
	c.officeSource = c.copyOfficeObject(f)
	c.body["storageName"] = id() + filepath.Ext(f.storage)
	return c.create("office")
}

func legacyOfficePath(name string) string {
	if !storageRE.MatchString(name) {
		panic("invalid legacy Office storage name")
	}
	root := env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files")
	entries, err := os.ReadDir(root)
	check(err)
	var path string
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		p := filepath.Join(root, entry.Name(), name)
		info, err := os.Lstat(p)
		if os.IsNotExist(err) {
			continue
		}
		check(err)
		if !info.Mode().IsRegular() || path != "" {
			panic(fmt.Errorf("ambiguous or non-regular legacy Office file %s", name))
		}
		path = p
	}
	if path == "" {
		panic(fmt.Errorf("missing legacy Office file %s", name))
	}
	return path
}

// Import a registered document and its entire legacy history atomically.
// Never delete the Example directory. Offline migration requires drained editors.
func (c *request) importOffice(doc, name string) {
	ctx := c.r.Context()
	path := legacyOfficePath(name)
	importFile := func(p string) storedObject {
		before, err := os.Lstat(p)
		check(err)
		if !before.Mode().IsRegular() {
			panic("non-regular legacy history entry")
		}
		file, err := os.Open(p)
		check(err)
		defer file.Close()
		o := c.storage.save(ctx, file, before.Size(), "")
		after, err := os.Lstat(p)
		check(err)
		if o.size != before.Size() || !os.SameFile(before, after) || !before.ModTime().Equal(after.ModTime()) {
			panic("Office source changed during migration")
		}
		c.storage.verify(ctx, o)
		return o
	}
	original, err := os.Lstat(path)
	check(err)
	o := importFile(path)
	root := path + "-history"
	if _, err := os.Lstat(root); !os.IsNotExist(err) {
		check(err)
		check(filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			rel, err := filepath.Rel(root, p)
			check(err)
			history := importFile(p)
			c.exec("INSERT INTO office_objects(doc,slot,object_id) VALUES($1,$2,$3)", doc, "history/"+filepath.ToSlash(rel), history.id)
			return nil
		}))
	}
	c.putOffice(doc, o)
	stat, err := os.Lstat(path)
	check(err)
	if !os.SameFile(original, stat) || original.Size() != stat.Size() || !original.ModTime().Equal(stat.ModTime()) {
		panic("Office source changed during history import")
	}
	c.exec("UPDATE files SET updated_at=greatest(updated_at,$2) WHERE id=$1", doc, stat.ModTime().UnixMilli())
}

func (c *request) migrateOffice(after string) string {
	var doc, name string
	if !exists(c.row(`SELECT id,storage_name FROM files f WHERE kind='office' AND id>$1
 AND NOT EXISTS(SELECT FROM office_objects a WHERE a.doc=f.id AND a.slot='current')
 ORDER BY id LIMIT 1 FOR UPDATE`, after).Scan(&doc, &name)) {
		return ""
	}
	c.importOffice(doc, name)
	return doc
}

func (c *request) relocateOffice(after string) string {
	var o storedObject
	if !exists(c.row(`SELECT id,backend,sha256,size FROM storage_objects o WHERE id>$1 AND backend<>$2
 AND EXISTS(SELECT FROM office_objects a WHERE a.object_id=o.id) ORDER BY id LIMIT 1`, after, c.storage.active).Scan(&o.id, &o.backend, &o.hash, &o.size)) {
		return ""
	}
	dst := c.storage.relocate(c.r.Context(), nil, o)
	c.exec("UPDATE office_objects SET object_id=$1 WHERE object_id=$2", dst.id, o.id)
	return o.id
}
