package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	s3credentials "github.com/minio/minio-go/v7/pkg/credentials"
)

// The database owns references. Backend keys are private, immutable and never
// derived from user-supplied paths. Keep the previous backend readable during moves.
type objectBackend interface {
	put(context.Context, string, *os.File, int64) error
	open(context.Context, string) (io.ReadSeekCloser, error)
	remove(context.Context, string) error
}

type diskBackend string

func (d diskBackend) put(ctx context.Context, key string, src *os.File, n int64) error {
	path := filepath.Join(string(d), key)
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".upload-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	if _, err = io.CopyN(tmp, src, n); err != nil {
		return err
	}
	if err = tmp.Sync(); err != nil {
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
func (d diskBackend) open(_ context.Context, key string) (io.ReadSeekCloser, error) {
	return os.Open(filepath.Join(string(d), key))
}
func (d diskBackend) remove(_ context.Context, key string) error {
	err := os.Remove(filepath.Join(string(d), key))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

type s3Backend struct {
	client         *minio.Client
	bucket, prefix string
}

func (s *s3Backend) put(ctx context.Context, key string, src *os.File, n int64) error {
	_, err := s.client.PutObject(ctx, s.bucket, s.prefix+key, src, n, minio.PutObjectOptions{ContentType: "application/octet-stream", DisableMultipart: true})
	return err
}
func (s *s3Backend) open(ctx context.Context, key string) (io.ReadSeekCloser, error) {
	o, err := s.client.GetObject(ctx, s.bucket, s.prefix+key, minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	if _, err = o.Stat(); err != nil {
		o.Close()
		return nil, err
	}
	return o, nil
}
func (s *s3Backend) remove(ctx context.Context, key string) error {
	return s.client.RemoveObject(ctx, s.bucket, s.prefix+key, minio.RemoveObjectOptions{})
}

type storage struct {
	pool                        *sql.DB
	active                      string
	direct                      *directMedia
	backends                    map[string]objectBackend
	attachmentLimit, imageLimit int64
}

var sizeSetting = regexp.MustCompile(`^([1-9][0-9]{0,11})(B|KIB|KB|MIB|MB|GIB|GB)?$`)

func byteLimit(name, def string, maxBytes int64) int64 {
	m := sizeSetting.FindStringSubmatch(strings.ToUpper(strings.TrimSpace(env(name, def))))
	if m == nil {
		panic("invalid " + name)
	}
	n, _ := strconv.ParseInt(m[1], 10, 64)
	multiplier := map[string]int64{"": 1, "B": 1, "KB": 1024, "KIB": 1024, "MB": 1 << 20, "MIB": 1 << 20, "GB": 1 << 30, "GIB": 1 << 30}[m[2]]
	if n > maxBytes/multiplier {
		panic("out of range " + name)
	}
	return n * multiplier
}
func newStorage(pool *sql.DB) *storage {
	root := env("MAGICDOC_STORAGE_PATH", "/var/lib/magicdoc/storage")
	if !filepath.IsAbs(root) {
		panic("MAGICDOC_STORAGE_PATH must be absolute")
	}
	s := &storage{pool: pool, active: env("MAGICDOC_STORAGE_DRIVER", "local"), backends: map[string]objectBackend{"local": diskBackend(root)},
		attachmentLimit: byteLimit("MAGICDOC_ATTACHMENT_MAX_SIZE", "100MB", 1<<30), imageLimit: byteLimit("MAGICDOC_IMAGE_MAX_SIZE", "20MB", 64<<20)}
	if s.active != "local" && s.active != "s3" {
		panic("invalid MAGICDOC_STORAGE_DRIVER")
	}
	if s.active == "local" {
		check(os.MkdirAll(root, 0700))
	}
	if s.active == "s3" || os.Getenv("MAGICDOC_S3_ENDPOINT") != "" {
		u, err := url.Parse(strings.TrimRight(os.Getenv("MAGICDOC_S3_ENDPOINT"), "/"))
		bucket := os.Getenv("MAGICDOC_S3_BUCKET")
		access, secret := os.Getenv("MAGICDOC_S3_ACCESS_KEY"), os.Getenv("MAGICDOC_S3_SECRET_KEY")
		if err != nil || u.Host == "" || u.Path != "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") || bucket == "" || access == "" || secret == "" {
			panic("invalid or missing MAGICDOC_S3 settings")
		}
		pathStyle, err := strconv.ParseBool(env("MAGICDOC_S3_PATH_STYLE", "true"))
		check(err)
		lookup := minio.BucketLookupDNS
		if pathStyle {
			lookup = minio.BucketLookupPath
		}
		client, err := minio.New(u.Host, &minio.Options{Creds: s3credentials.NewStaticV4(access, secret, ""), Secure: u.Scheme == "https", Region: env("MAGICDOC_S3_REGION", "us-east-1"), BucketLookup: lookup})
		check(err)
		prefix := strings.Trim(env("MAGICDOC_S3_PREFIX", "magicdoc"), "/") + "/"
		if prefix == "/" || strings.Contains(prefix, "..") {
			panic("invalid MAGICDOC_S3_PREFIX")
		}
		name := "s3:" + digest(u.String()+"/"+bucket+"/"+prefix)
		backend := &s3Backend{client, bucket, prefix}
		s.backends[name] = backend
		if s.active == "s3" {
			s.active = name
			s.direct = directSettings(backend, access, secret, lookup)
		}
	}
	return s
}

type storedObject struct {
	id, backend, hash string
	size              int64
}

func (o storedObject) key() string {
	if !docID.MatchString(o.id) {
		panic("invalid object id")
	}
	return "objects/" + o.id[:2] + "/" + o.id
}
func (s *storage) backend(name string) objectBackend {
	b, ok := s.backends[name]
	if !ok {
		fail(503, "文件存储未配置，请检查原存储位置")
	}
	return b
}
func (s *storage) open(ctx context.Context, o storedObject) io.ReadSeekCloser {
	r, err := s.backend(o.backend).open(ctx, o.key())
	check(err)
	return r
}

// Spool once to bound memory, validate the size and calculate a digest before
// the first PUT. A failed document transaction leaves only a GC-able reservation.
func (s *storage) stage(ctx context.Context, r io.Reader, limit int64) (*os.File, storedObject) {
	tmp, err := os.CreateTemp("", "magicdoc-upload-")
	check(err)
	keep := false
	defer func() {
		if !keep {
			tmp.Close()
		}
	}()
	// Unix unlinks the staging file even if the worker is killed.
	check(os.Remove(tmp.Name()))
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, limit+1))
	if n > limit {
		fail(413, fmt.Sprintf("文件超过限制（%d 字节）", limit))
	}
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		fail(413, "上传内容超过大小限制")
	}
	var corrupt base64.CorruptInputError
	if errors.As(err, &corrupt) || errors.Is(err, io.ErrUnexpectedEOF) {
		fail(400, "文件内容不完整或编码无效")
	}
	check(err)
	check(ctx.Err())
	_, err = tmp.Seek(0, io.SeekStart)
	check(err)
	keep = true
	return tmp, storedObject{backend: s.active, hash: hex.EncodeToString(h.Sum(nil)), size: n}
}
func (s *storage) persist(ctx context.Context, tmp *os.File, o storedObject) storedObject {
	return s.persistWith(ctx, o, func(dest storedObject) error {
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			return err
		}
		return s.backend(dest.backend).put(ctx, dest.key(), tmp, dest.size)
	})
}
func (s *storage) persistWith(ctx context.Context, o storedObject, put func(storedObject) error) storedObject {
	// Never wait indefinitely on a secondary connection during import.
	reserve, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var ready bool
	check(s.pool.QueryRowContext(reserve, `INSERT INTO storage_objects(id,backend,sha256,size) VALUES($1,$2,$3,$4)
 ON CONFLICT(backend,sha256) WHERE NOT deleting DO UPDATE SET touched_at=now()
 RETURNING id,ready`, id(), o.backend, o.hash, o.size).Scan(&o.id, &ready))
	if ready {
		return o
	}
	check(put(o))
	result, err := s.pool.ExecContext(ctx, "UPDATE storage_objects SET ready=true,touched_at=now() WHERE id=$1 AND NOT deleting", o.id)
	check(err)
	n, err := result.RowsAffected()
	check(err)
	if n != 1 {
		panic("lost upload reservation")
	}
	return o
}
func (s *storage) save(ctx context.Context, r io.Reader, limit int64, expectedHash string) storedObject {
	tmp, o := s.stage(ctx, r, limit)
	defer tmp.Close()
	if expectedHash != "" && o.hash != expectedHash {
		panic("storage checksum mismatch")
	}
	return s.persist(ctx, tmp, o)
}
