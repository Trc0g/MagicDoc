package main

import (
	"database/sql"
	"strconv"
	"strings"
)

type page struct {
	limit int
	after string
}

func (c *request) page() page {
	q := c.r.URL.Query()
	p := page{limit: 50}
	if v := q.Get("limit"); v != "" {
		n, e := strconv.Atoi(v)
		valid(e == nil && n > 0 && n <= 200)
		p.limit = n
	}
	if v := q.Get("cursor"); v != "" {
		p.after = string(decode(v))
		valid(len(p.after) <= 80 && !strings.ContainsRune(p.after, 0))
	}
	return p
}
func (p page) finish(result M, items []M) {
	more := len(items) > p.limit
	result["has_more"] = more
	if more {
		items = items[:p.limit]
		result["next_cursor"] = raw([]byte(str(items[p.limit-1]["id"])))
	}
	result["items"] = items
}

// Filter visibility in PostgreSQL before applying the keyset window.
func (c *request) documentPage(node string, result M) M {
	p := c.page()
	var ids []string
	if c.r.URL.Query().Has("ids") {
		valid(node == "")
		ids = strings.Split(c.r.URL.Query().Get("ids"), ",")
		valid(len(ids) <= 100)
		for _, key := range ids {
			valid(docID.MatchString(key))
		}
	}
	c.exec("SET LOCAL plan_cache_mode=force_custom_plan")
	items := []M{}
	c.listDelegatedGroups()
	c.each(`WITH visible AS (
 SELECT f.id,f.name,f.kind,coalesce(f.storage_name,'') storage,f.node,f.owner_id=$1 mine
 FROM files f JOIN oidc_users u ON u.user_id=f.owner_id AND u.issuer=$2
 WHERE f.deleted_at IS NULL AND f.id>$3 AND ($8::text[] IS NULL OR f.id=ANY($8)) AND ($4='' OR f.node=$4)
 AND ($5='' OR strpos(lower(f.name),lower($5))>0)
 AND (f.owner_id=$1 OR ($4<>'default' AND
 (f.file_key IN (SELECT file_key FROM file_grants WHERE principal=ANY($6))
 OR (f.file_key NOT IN(SELECT file_key FROM restricted_files) AND f.node IN(SELECT node FROM folder_access WHERE principal=ANY($6))))))
 AND f.node NOT IN (SELECT node FROM hidden_nodes)
 AND f.node NOT IN (SELECT node FROM space_nodes WHERE NOT(principal=ANY($6)))
 ORDER BY f.id LIMIT $7
 ),sub AS (
 SELECT n.id,n.name,'folder'::text kind,''::text storage,n.parent,false FROM knowledge_nodes n
 WHERE n.parent=$4 AND n.id>$3 AND n.id IN(SELECT node FROM folder_access WHERE principal=ANY($6))
 AND n.id NOT IN(SELECT node FROM hidden_nodes)
 AND n.id NOT IN(SELECT node FROM space_nodes WHERE NOT(principal=ANY($6)))
 ORDER BY n.id LIMIT $7)
 SELECT * FROM visible UNION ALL SELECT * FROM sub ORDER BY id LIMIT $7`, func(r *sql.Rows) {
		f := new(file)
		var mine bool
		check(r.Scan(&f.id, &f.name, &f.kind, &f.storage, &f.node, &mine))
		if mine {
			f.role = "owner"
		}
		if f.kind == "folder" {
			items = append(items, M{"type": "folder", "id": f.id, "title": f.name})
			return
		}
		items = append(items, c.documentInfo(f))
	}, c.uid, c.auth.issuer, p.after, node, c.r.URL.Query().Get("q"), c.principals(), p.limit+1, ids)
	p.finish(result, items)
	return result
}

// Stop at the first inaccessible parent instead of exposing its name or ID.
func (c *request) folderPath(k string) M {
	c.folderRole(k, false)
	c.listDelegatedGroups()
	items := []M{}
	c.each(`WITH RECURSIVE allowed AS MATERIALIZED (
 SELECT id,name,parent FROM knowledge_nodes n WHERE n.id='default' OR (`+visibleFolder+`)
 ), chain AS (SELECT *,0 AS depth FROM allowed WHERE id=$2
 UNION ALL SELECT a.*,b.depth+1 FROM chain b JOIN allowed a ON a.id=b.parent)
 SELECT id,name FROM chain ORDER BY depth DESC`, func(r *sql.Rows) {
		var key, name string
		check(r.Scan(&key, &name))
		items = append(items, M{"id": key, "name": name})
	}, c.principals(), k)
	return M{"items": items}
}
