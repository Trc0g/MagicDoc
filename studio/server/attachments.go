package main

import (
	"bytes"
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var (
	attachmentExtRE  = regexp.MustCompile(`^[a-z0-9]{1,16}$`)
	attachmentHrefRE = regexp.MustCompile(`/studio/api/documents/([a-f0-9]{32})/attachments/([a-f0-9]{32})`)
	imageHrefRE      = regexp.MustCompile(`/studio/api/documents/([a-f0-9]{32})/images/([a-f0-9]{32})`)
	mediaPath        = regexp.MustCompile(`^/rich/([a-f0-9]{32})/(attachments|images)(?:/([a-f0-9]{32}))?$`)
)

func parseAttachmentPath(path string) (doc, att string, ok bool) {
	m := mediaPath.FindStringSubmatch(path)
	if m == nil {
		return "", "", false
	}
	return m[1], m[3], true
}
func storedImageURL(src string) bool { return src != "" && imageHrefRE.FindString(src) == src }
func isImagePath(path string) bool   { return strings.Contains(path, "/images") }
func isAttachmentUpload(path string) bool {
	_, att, ok := parseAttachmentPath(path)
	return ok && att == ""
}
func attachmentExt(name string) string {
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
	if !attachmentExtRE.MatchString(ext) {
		return ""
	}
	return ext
}
func attachmentHref(doc, att string) string {
	return "/studio/api/documents/" + doc + "/attachments/" + att
}
func imageHref(doc, att string) string { return "/studio/api/documents/" + doc + "/images/" + att }

type mediaUpload struct {
	name, typ, ticket string
	object, thumb     storedObject
	image             bool
}

// Do not hold a document lock, database connection or an expired permission
// lease while the browser transfers the file. Check ACLs again before linking.
func (c *request) prepareUpload(path string) {
	doc, _, _ := parseAttachmentPath(path)
	c.prepareAccess(path)
	c.post = false
	c.begin()
	f := c.file(doc, false)
	found(f.supportsMedia())
	allow(f.editable())
	c.checkAccess()
	check(c.tx.Rollback())
	c.tx = nil
	uid := c.uid
	var up *mediaUpload
	if c.body != nil {
		up = c.finishDirect(doc, isImagePath(path))
	} else {
		up = c.readUpload(isImagePath(path))
	}
	*c = request{app: c.app, r: c.r, w: c.w, status: 200, post: true, upload: up}
	if c.authenticate(path) || c.uid != uid {
		fail(401, "登录状态已变化，请重新上传")
	}
}

func (c *request) readUpload(image bool) *mediaUpload {
	limit := c.storage.attachmentLimit
	if image {
		limit = c.storage.imageLimit
	}
	maxBody := limit + (2 << 20)
	if c.r.ContentLength > maxBody {
		fail(413, "上传内容超过大小限制")
	}
	c.r.Body = http.MaxBytesReader(c.w, c.r.Body, maxBody)
	mr, err := c.r.MultipartReader()
	valid(err == nil)
	for {
		part, err := mr.NextPart()
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			fail(413, "上传内容超过大小限制")
		}
		valid(err == nil)
		if part.FormName() != "file" {
			part.Close()
			continue
		}
		name := strings.TrimSpace(filepath.Base(strings.ReplaceAll(part.FileName(), "\\", "/")))
		valid(name != "" && name != "." && name != "..")
		up := &mediaUpload{name: title(name, 255), typ: "application/octet-stream", image: image}
		if image {
			c.storage.prepareImage(c.r.Context(), up, part, limit)
		} else {
			up.object = c.storage.save(c.r.Context(), part, limit, "")
		}
		return up
	}
}
func (c *request) linkUpload(doc string, u *mediaUpload) string {
	att := id()
	c.exec(`INSERT INTO document_attachments(id,doc_id,name,size,content_type,object_id,thumbnail_id,is_image,created_at,creator_id)
 VALUES($1,$2,$3,$4,$5,$6,nullif($7,''),$8,$9,nullif($10,''))`, att, doc, u.name, u.object.size, u.typ, u.object.id, u.thumb.id, u.image, now(), c.uid)
	return att
}
func (c *request) attachUpload(f *file) M {
	allow(f.editable())
	u := c.upload
	if u.ticket != "" {
		c.consumeDirect(f.id, u)
	}
	att := c.linkUpload(f.id, u)
	c.status = 201
	return uploadInfo(f.id, att, u)
}
func uploadInfo(doc, att string, u *mediaUpload) M {
	href := attachmentHref(doc, att)
	if u.image {
		href = imageHref(doc, att)
	}
	return M{"id": att, "name": u.name, "size": u.object.size, "ext": attachmentExt(u.name), "href": href}
}

func (c *request) downloadAttachment(f *file, att string, image bool) any {
	allow(f.role != "" && (image || f.perm(f.Download)))
	var name, typ string
	var legacy []byte
	var o storedObject
	thumb := image && c.r.URL.Query().Get("thumbnail") == "1"
	found(exists(c.row(`SELECT a.name,CASE WHEN $4 AND a.thumbnail_id IS NOT NULL AND a.content_type IN ('image/webp','image/avif')
 THEN 'image/png' ELSE a.content_type END,a.data,coalesce(o.id,''),coalesce(o.backend,''),coalesce(o.sha256,''),coalesce(o.size,a.size)
 FROM document_attachments a LEFT JOIN storage_objects o ON o.id=CASE WHEN $4 THEN coalesce(a.thumbnail_id,a.object_id) ELSE a.object_id END
 WHERE a.id=$1 AND a.doc_id=$2 AND a.is_image=$3`, att, f.id, image, thumb).Scan(&name, &typ, &legacy, &o.id, &o.backend, &o.hash, &o.size)))
	c.after = func() {
		h := c.w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if image {
			h.Set("Cache-Control", "private, no-cache")
			h.Set("Content-Type", typ)
			h.Set("ETag", `"`+o.hash+`"`)
			if c.r.Header.Get("If-None-Match") == h.Get("ETag") {
				c.w.WriteHeader(304)
				return
			}
		} else {
			h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
			h.Set("Content-Type", "application/octet-stream")
		}
		if d := c.storage.direct; d != nil && d.download && o.id != "" && o.backend == c.storage.active {
			d.redirect(c, o)
			return
		}
		var src io.ReadSeeker = bytes.NewReader(legacy)
		if o.id != "" {
			r := c.storage.open(c.r.Context(), o)
			defer r.Close()
			src = r
		}
		http.ServeContent(c.w, c.r, name, time.Time{}, src)
	}
	return nil
}

// A copy gets fresh document-scoped URLs, but shares immutable payloads.
// Preserve bytea-only rows until the explicit migration has processed them.
func (c *request) cloneAttachments(source *file, target, content string) string {
	rewrites := map[string]string{}
	for _, re := range []*regexp.Regexp{attachmentHrefRE, imageHrefRE} {
		image := re == imageHrefRE
		for _, m := range re.FindAllStringSubmatch(content, -1) {
			if m[1] != source.id || rewrites[m[0]] != "" {
				continue
			}
			if !image {
				allow(source.perm(source.Download))
			}
			att := id()
			n := c.exec(`INSERT INTO document_attachments(id,doc_id,name,size,content_type,data,object_id,thumbnail_id,is_image,created_at,creator_id)
    SELECT $1,$2,name,size,content_type,data,object_id,thumbnail_id,is_image,$3,nullif($4,'') FROM document_attachments
    WHERE id=$5 AND doc_id=$6 AND is_image=$7`, att, target, now(), c.uid, m[2], source.id, image)
			if n == 1 {
				href := attachmentHref(target, att)
				if image {
					href = imageHref(target, att)
				}
				rewrites[m[0]] = href
			}
		}
	}
	if len(rewrites) == 0 {
		return content
	}
	pairs := make([]string, 0, len(rewrites)*2)
	for from, to := range rewrites {
		pairs = append(pairs, from, to)
	}
	return strings.NewReplacer(pairs...).Replace(content)
}
