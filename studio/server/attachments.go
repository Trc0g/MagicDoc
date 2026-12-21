package main

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const maxAttachmentBytes = 32 << 20

var (
	attachmentExtRE  = regexp.MustCompile(`^[a-z0-9]{1,16}$`)
	attachmentHrefRE = regexp.MustCompile(`/studio/api/documents/([a-f0-9]{32})/attachments/([a-f0-9]{32})`)
)

func parseAttachmentPath(path string) (doc, att string, ok bool) {
	rest, yes := strings.CutPrefix(path, "/rich/")
	if !yes {
		return "", "", false
	}
	doc, tail, yes := strings.Cut(rest, "/")
	if !yes {
		return "", "", false
	}
	if tail == "attachments" {
		return doc, "", true
	}
	if att, yes = strings.CutPrefix(tail, "attachments/"); yes && att != "" && !strings.Contains(att, "/") {
		return doc, att, true
	}
	return "", "", false
}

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

func (c *request) uploadAttachment(f *file) M {
	allow(f.editable())
	mediaType, _, e := mime.ParseMediaType(c.r.Header.Get("Content-Type"))
	valid(e == nil && mediaType == "multipart/form-data")

	c.r.Body = http.MaxBytesReader(c.w, c.r.Body, maxAttachmentBytes+(2<<20))
	mr, e := c.r.MultipartReader()
	valid(e == nil)

	var (
		gotFile bool
		name    string
		data    []byte
	)
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			fail(413, "单个附件不能超过 32 MB")
		}
		valid(err == nil)
		if part.FormName() != "file" {
			part.Close()
			continue
		}
		rawName := strings.TrimSpace(filepath.Base(strings.ReplaceAll(part.FileName(), "\\", "/")))
		valid(rawName != "" && rawName != "." && rawName != "..")
		name = title(rawName, 255)
		data, err = io.ReadAll(io.LimitReader(part, maxAttachmentBytes+1))
		part.Close()
		if errors.As(err, &maxErr) || len(data) > maxAttachmentBytes {
			fail(413, "单个附件不能超过 32 MB")
		}
		valid(err == nil)
		gotFile = true
		break
	}
	valid(gotFile)

	att := id()
	c.exec(
		"INSERT INTO document_attachments(id,doc_id,name,size,content_type,data,created_at,creator_id) VALUES($1,$2,$3,$4,$5,$6,$7,nullif($8,''))",
		att, f.id, name, len(data), "application/octet-stream", data, now(), c.uid,
	)
	c.status = 201
	return M{
		"id":   att,
		"name": name,
		"size": len(data),
		"ext":  attachmentExt(name),
		"href": attachmentHref(f.id, att),
	}
}

func (c *request) downloadAttachment(f *file, att string) any {
	valid(docID.MatchString(att))
	allow(f.role != "" && f.perm(f.Download))
	var (
		name string
		data []byte
	)
	found(exists(c.row("SELECT name,data FROM document_attachments WHERE id=$1 AND doc_id=$2", att, f.id).Scan(&name, &data)))
	c.after = func() {
		disp := mime.FormatMediaType("attachment", map[string]string{"filename": name})
		if disp == "" {
			disp = "attachment"
		}
		c.w.Header().Set("Content-Disposition", disp)
		c.w.Header().Set("Content-Type", "application/octet-stream")
		c.w.Header().Set("X-Content-Type-Options", "nosniff")
		c.w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		c.w.WriteHeader(200)
		c.w.Write(data)
	}
	return nil
}

func hasSourceAttachments(sourceDocID, contentJSON string) bool {
	for _, m := range attachmentHrefRE.FindAllStringSubmatch(contentJSON, -1) {
		if m[1] == sourceDocID {
			return true
		}
	}
	return false
}

func (c *request) cloneAttachments(sourceDocID, targetDocID, contentJSON string) string {
	matches := attachmentHrefRE.FindAllStringSubmatch(contentJSON, -1)
	if len(matches) == 0 {
		return contentJSON
	}
	rewrites := map[string]string{}
	ts := now()
	for _, m := range matches {
		if m[1] != sourceDocID {
			continue
		}
		oldHref := m[0]
		if _, done := rewrites[oldHref]; done {
			continue
		}
		newAtt := id()
		n := c.exec(
			`INSERT INTO document_attachments(id,doc_id,name,size,content_type,data,created_at,creator_id)
			 SELECT $1,$2,name,size,content_type,data,$3,nullif($4,'')
			 FROM document_attachments WHERE id=$5 AND doc_id=$6`,
			newAtt, targetDocID, ts, c.uid, m[2], sourceDocID,
		)
		if n == 1 {
			rewrites[oldHref] = attachmentHref(targetDocID, newAtt)
		}
	}
	if len(rewrites) == 0 {
		return contentJSON
	}
	pairs := make([]string, 0, len(rewrites)*2)
	for oldHref, newHref := range rewrites {
		pairs = append(pairs, oldHref, newHref)
	}
	return strings.NewReplacer(pairs...).Replace(contentJSON)
}
