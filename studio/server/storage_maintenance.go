package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io"
	"log"
	"net/http"
	"regexp"
	"time"
)

var resourceURL = regexp.MustCompile(`/studio/api/documents/([a-f0-9]{32})/(?:attachments|images)/([a-f0-9]{32})`)

// Track removals in the same transaction as the authoritative snapshot.
// Unfinished uploads start unlinked. Undo or restoring a reference cancels GC.
func (c *request) syncMedia(doc, content string) {
	refs := []string{}
	for _, m := range resourceURL.FindAllStringSubmatch(content, -1) {
		if m[1] == doc {
			refs = append(refs, m[2])
		}
	}
	c.exec(`UPDATE document_attachments SET unlinked_at=CASE WHEN id=ANY($2) THEN NULL ELSE now() END
  WHERE doc_id=$1 AND (unlinked_at IS NULL)<>(id=ANY($2))`, doc, refs)
}

// Migration is explicit and resumable. Verify the stored bytes before swapping
// references. Failures roll back the current row, including the legacy payload.
func (s *storage) relocate(ctx context.Context, legacy []byte, old storedObject) storedObject {
	var source io.Reader = bytes.NewReader(legacy)
	if old.id != "" {
		if old.backend == s.active {
			return old
		}
		r := s.open(ctx, old)
		defer r.Close()
		source = r
	}
	o := s.save(ctx, source, old.size, old.hash)
	if o.size != old.size {
		panic("storage migration: size mismatch")
	}
	s.verify(ctx, o)
	return o
}
func (s *storage) verify(ctx context.Context, o storedObject) {
	r := s.open(ctx, o)
	defer r.Close()
	h := sha256.New()
	n, err := io.Copy(h, r)
	check(err)
	if n != o.size || hex.EncodeToString(h.Sum(nil)) != o.hash {
		panic("stored object failed verification")
	}
}
func (c *request) migrateMedia(after string) string {
	var att string
	var legacy []byte
	var src, thumb storedObject
	if !exists(c.row(`SELECT a.id,a.data,coalesce(o.id,''),coalesce(o.backend,''),coalesce(o.sha256,''),a.size,
 coalesce(t.id,''),coalesce(t.backend,''),coalesce(t.sha256,''),coalesce(t.size,0)
 FROM document_attachments a LEFT JOIN storage_objects o ON a.object_id=o.id
 LEFT JOIN storage_objects t ON a.thumbnail_id=t.id
 WHERE a.id>$2 AND (a.data IS NOT NULL OR o.backend<>$1 OR t.backend<>$1)
 ORDER BY a.id LIMIT 1 FOR UPDATE OF a`, c.storage.active, after).Scan(&att, &legacy, &src.id, &src.backend, &src.hash, &src.size, &thumb.id, &thumb.backend, &thumb.hash, &thumb.size)) {
		return ""
	}
	ctx := c.r.Context()
	dst := c.storage.relocate(ctx, legacy, src)
	if thumb.id != "" {
		thumb = c.storage.relocate(ctx, nil, thumb)
	}
	c.exec("UPDATE document_attachments SET object_id=$1,thumbnail_id=nullif($2,''),data=NULL WHERE id=$3", dst.id, thumb.id, att)
	return att
}

func (c *request) migrateImages(after string) string {
	var key, content string
	if !exists(c.row(`SELECT id,content FROM files WHERE kind='rich' AND id>$1 AND strpos(content,'data:image/')>0 ORDER BY id LIMIT 1 FOR UPDATE`, after).Scan(&key, &content)) {
		return ""
	}
	doc := readRich(content)
	if c.externalize(key, doc, true) {
		updated := snapshot(doc)
		// As with API replacements, a version gap forces stale editors to reload.
		c.exec("UPDATE files SET content=$1,version=version+1 WHERE id=$2", updated, key)
		c.syncMedia(key, updated)
	}
	return key
}

func (a *app) storageTx(ctx context.Context, fn func(*request)) {
	c := &request{app: a, r: (&http.Request{}).WithContext(ctx)}
	var err error
	c.tx, err = a.db.BeginTx(ctx, nil)
	check(err)
	defer c.tx.Rollback()
	fn(c)
	check(c.tx.Commit())
}
func (a *app) maintainStorage(command string) {
	ctx := context.Background()
	if command == "storage-gc" {
		a.collectStorage(ctx)
		return
	}
	var cursor string
	office, moved := 0, 0
	for {
		a.storageTx(ctx, func(c *request) { cursor = c.migrateOffice(cursor) })
		if cursor == "" {
			break
		}
		office++
	}
	for {
		a.storageTx(ctx, func(c *request) { cursor = c.relocateOffice(cursor) })
		if cursor == "" {
			break
		}
		moved++
	}
	log.Printf("Office storage: imported %d documents, relocated %d objects", office, moved)
	count := 0
	for {
		a.storageTx(ctx, func(c *request) { cursor = c.migrateMedia(cursor) })
		if cursor == "" {
			break
		}
		count++
	}
	documents := 0
	for {
		a.storageTx(ctx, func(c *request) { cursor = c.migrateImages(cursor) })
		if cursor == "" {
			break
		}
		documents++
	}
	log.Printf("Storage migration completed, moved %d references, checked %d documents with inline data", count, documents)
}

// Recheck the actual snapshot under the same row lock used by document
// writers. A trashed file may be restored and retains all its references.
func (a *app) collectStorage(ctx context.Context) {
	a.collectDirect(ctx)
	a.storageTx(ctx, func(c *request) {
		c.exec(`WITH candidates AS (
   SELECT f.id,a.id AS att FROM document_attachments a JOIN files f ON f.id=a.doc_id
   WHERE f.deleted_at IS NULL AND a.unlinked_at<now()-interval '7 days'
    AND strpos(f.content,a.id)=0 AND a.object_id IS NOT NULL
   LIMIT 500 FOR UPDATE OF f,a SKIP LOCKED)
   DELETE FROM document_attachments a USING candidates WHERE a.id=candidates.att`)
	})
	for name, backend := range a.storage.backends {
		var pending []storedObject
		a.storageTx(ctx, func(c *request) {
			// A writer refreshes touched_at before linking. Lock reservations first
			// and recheck all object references in a fresh READ COMMITTED snapshot.
			var ids []string
			c.each(`SELECT id FROM storage_objects o WHERE backend=$1 AND
   (deleting OR (touched_at<now()-interval '1 day' AND
    NOT EXISTS (SELECT FROM storage_references WHERE object_id=o.id)))
    ORDER BY touched_at LIMIT 500 FOR UPDATE SKIP LOCKED`, func(r *sql.Rows) { var k string; check(r.Scan(&k)); ids = append(ids, k) }, name)
			c.each(`UPDATE storage_objects o SET deleting=true,touched_at=now() WHERE id=ANY($1)
    AND NOT EXISTS(SELECT FROM storage_references WHERE object_id=o.id)
    RETURNING id`, func(r *sql.Rows) { var o storedObject; check(r.Scan(&o.id)); pending = append(pending, o) }, ids)
		})
		for _, o := range pending {
			if err := backend.remove(ctx, o.key()); err != nil {
				log.Printf("Storage cleanup will retry %s (%T)", o.id, err)
				continue
			}
			_, err := a.db.ExecContext(ctx, "DELETE FROM storage_objects WHERE id=$1 AND deleting", o.id)
			check(err)
		}
	}
}
func (a *app) storageLoop() {
	for range time.Tick(time.Hour) {
		func() {
			defer func() {
				if err := recover(); err != nil {
					log.Printf("Storage cleanup failed: %T", err)
				}
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			defer cancel()
			a.collectStorage(ctx)
		}()
	}
}
