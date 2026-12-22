package main

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	s3credentials "github.com/minio/minio-go/v7/pkg/credentials"
)

// Sign for the browser-facing host, without changing the internal endpoint
// used to identify existing storage_objects.
type directMedia struct {
	*s3Backend
	public                 *minio.Client
	upload, download       bool
	uploadTTL, downloadTTL time.Duration
}

func directSettings(b *s3Backend, access, secret string, lookup minio.BucketLookupType) *directMedia {
	flag := func(k string) bool { v, err := strconv.ParseBool(env(k, "false")); check(err); return v }
	ttl := func(k, def string) time.Duration {
		n, err := strconv.Atoi(env(k, def))
		if err != nil || n < 1 || n > 3600 {
			panic("invalid " + k)
		}
		return time.Duration(n) * time.Second
	}
	upload, download := flag("MAGICDOC_S3_DIRECT_UPLOAD"), flag("MAGICDOC_S3_DIRECT_DOWNLOAD")
	if !upload && !download {
		return nil
	}
	u, err := url.Parse(strings.TrimRight(os.Getenv("MAGICDOC_S3_PUBLIC_ENDPOINT"), "/"))
	if err != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" ||
		(u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost" || u.Hostname() == "::1"))) {
		panic("MAGICDOC_S3_PUBLIC_ENDPOINT must be an HTTPS origin")
	}
	public, err := minio.New(u.Host, &minio.Options{Creds: s3credentials.NewStaticV4(access, secret, ""), Secure: u.Scheme == "https", Region: env("MAGICDOC_S3_REGION", "us-east-1"), BucketLookup: lookup})
	check(err)
	return &directMedia{s3Backend: b, public: public, upload: upload, download: download,
		uploadTTL: ttl("MAGICDOC_S3_UPLOAD_URL_TTL", "900"), downloadTTL: ttl("MAGICDOC_S3_DOWNLOAD_URL_TTL", "300")}
}

func stagingKey(ticket string) string { return "uploads/" + ticket }

func (c *request) initDirect(f *file, image bool) M {
	allow(f.editable())
	d := c.storage.direct
	n := number(c.body["size"])
	limit := c.storage.attachmentLimit
	if image {
		limit = c.storage.imageLimit
	}
	if n > limit {
		fail(413, "文件超过上传限制")
	}
	name := title(stringOf(c.body["name"]), 255)
	checksum := stringOf(c.body["checksum"])
	sum, err := base64.StdEncoding.DecodeString(checksum)
	valid(err == nil && len(sum) == 32 && base64.StdEncoding.EncodeToString(sum) == checksum)
	ticket := id()
	headers := http.Header{}
	headers.Set("Content-Type", "application/octet-stream")
	headers.Set("Content-Length", strconv.FormatInt(n, 10))
	headers.Set("X-Amz-Checksum-Sha256", checksum)
	signed, err := d.public.PresignHeader(c.r.Context(), http.MethodPut, d.bucket, d.prefix+stagingKey(ticket), d.uploadTTL, nil, headers)
	check(err)
	c.exec(`INSERT INTO media_uploads(id,doc_id,actor,backend,name,is_image,size,checksum,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, ticket, f.id, c.uid, c.storage.active, name, image, n, checksum, time.Now().Add(d.uploadTTL))
	return M{"ticket": ticket, "url": signed.String()}
}

// A ticket authorizes writes only to a random staging key. Never publish that
// key, even after a successful PUT. Only trust the checksum verified by S3.
func (c *request) finishDirect(doc string, image bool) *mediaUpload {
	ctx := c.r.Context()
	d := c.storage.direct
	u := &mediaUpload{ticket: stringOf(c.body["ticket"]), image: image, typ: "application/octet-stream"}
	valid(docID.MatchString(u.ticket))
	var n int64
	var checksum string
	err := c.db.QueryRowContext(ctx, `SELECT name,size,checksum FROM media_uploads
 WHERE id=$1 AND doc_id=$2 AND actor=$3 AND backend=$4 AND is_image=$5 AND NOT consumed AND expires_at>now()`,
		u.ticket, doc, c.uid, c.storage.active, image).Scan(&u.name, &n, &checksum)
	if errors.Is(err, sql.ErrNoRows) {
		fail(409, "上传凭证已失效，请重新上传")
	}
	check(err)
	key := d.prefix + stagingKey(u.ticket)
	stat, err := d.client.StatObject(ctx, d.bucket, key, minio.StatObjectOptions{Checksum: true})
	if err != nil && minio.ToErrorResponse(err).StatusCode == 404 {
		fail(409, "文件尚未上传完成")
	}
	check(err)
	if stat.Size != n || stat.ChecksumSHA256 != checksum || stat.ETag == "" {
		fail(409, "文件校验失败，请重新上传")
	}
	sum, err := base64.StdEncoding.DecodeString(checksum)
	check(err)
	obj := storedObject{backend: c.storage.active, size: n, hash: hex.EncodeToString(sum)}
	if image {
		// Only images need a read-back for decoding, pixel limits and thumbnails.
		src, err := d.open(ctx, stagingKey(u.ticket))
		check(err)
		defer src.Close()
		tmp, actual := c.storage.stage(ctx, src, c.storage.imageLimit)
		defer tmp.Close()
		if actual.hash != obj.hash || actual.size != obj.size {
			fail(409, "图片校验失败，请重新上传")
		}
		c.storage.validateImage(ctx, u, tmp, actual)
	} else if n > c.storage.attachmentLimit {
		fail(413, "文件超过上传限制")
	}
	// The original stays in S3. A concurrent write must not change the source.
	u.object = c.storage.persistWith(ctx, obj, func(dest storedObject) error {
		_, e := d.client.CopyObject(ctx, minio.CopyDestOptions{Bucket: d.bucket, Object: d.prefix + dest.key(), ReplaceMetadata: true, ContentType: "application/octet-stream"},
			minio.CopySrcOptions{Bucket: d.bucket, Object: key, MatchETag: stat.ETag})
		return e
	})
	return u
}

func (c *request) consumeDirect(doc string, u *mediaUpload) {
	if c.exec(`UPDATE media_uploads SET consumed=true WHERE id=$1 AND doc_id=$2 AND actor=$3 AND backend=$4 AND is_image=$5 AND NOT consumed AND expires_at>now()`,
		u.ticket, doc, c.uid, c.storage.active, u.image) != 1 {
		fail(409, "上传凭证已失效，请重新上传")
	}
	c.after = func() {
		ctx, cancel := context.WithTimeout(c.r.Context(), 3*time.Second)
		defer cancel()
		// The periodic sweep also retries failed deletes and removes replayed PUTs.
		_ = c.storage.direct.remove(ctx, stagingKey(u.ticket))
	}
}

func (d *directMedia) redirect(c *request, o storedObject) {
	h := c.w.Header()
	if c.r.Method == http.MethodHead {
		h.Set("Content-Length", strconv.FormatInt(o.size, 10))
		c.w.WriteHeader(http.StatusOK)
		return
	}
	q := url.Values{}
	q.Set("response-content-type", h.Get("Content-Type"))
	q.Set("response-cache-control", "private, no-store")
	if disposition := h.Get("Content-Disposition"); disposition != "" {
		q.Set("response-content-disposition", disposition)
	}
	signed, err := d.public.PresignedGetObject(c.r.Context(), d.bucket, d.prefix+o.key(), d.downloadTTL, q)
	check(err)
	h.Del("Content-Disposition")
	h.Del("Content-Type")
	h.Del("ETag")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Location", signed.String())
	c.w.WriteHeader(http.StatusFound)
}

func (a *app) collectDirect(ctx context.Context) {
	// Keep a grace period for PUTs which began just before signature expiry.
	for name, b := range a.storage.backends {
		if _, ok := b.(*s3Backend); !ok {
			continue
		}
		var ids []string
		a.storageTx(ctx, func(c *request) {
			c.each(`SELECT id FROM media_uploads WHERE backend=$1 AND expires_at<now()-interval '1 hour' ORDER BY expires_at LIMIT 1000`,
				func(r *sql.Rows) { var k string; check(r.Scan(&k)); ids = append(ids, k) }, name)
		})
		for _, k := range ids {
			if err := b.remove(ctx, stagingKey(k)); err != nil {
				log.Printf("Staging cleanup will retry (%T)", err)
				continue
			}
			_, err := a.db.ExecContext(ctx, "DELETE FROM media_uploads WHERE id=$1", k)
			check(err)
		}
	}
}
