package main

import (
	"database/sql"
	"strings"
)

const visibleFolder = ` n.id IN (SELECT node FROM folder_access WHERE principal=ANY($1))
 AND n.id NOT IN (SELECT node FROM hidden_nodes)
 AND NOT EXISTS(SELECT FROM space_nodes s WHERE s.node=n.id AND NOT(s.principal=ANY($1)))`

func (c *request) managed(k string) bool {
	var ok bool
	check(c.row("SELECT EXISTS(SELECT FROM folder_owners WHERE node=$1)", k).Scan(&ok))
	return ok
}
func (c *request) spaceRoot(k string) string {
	var root string
	exists(c.row("SELECT root FROM space_nodes WHERE node=$1", k).Scan(&root))
	return root
}
func (c *request) compatibleMove(from, to string) { allow(c.spaceRoot(from) == c.spaceRoot(to)) }
func (c *request) folderRole(k string, write bool) string {
	if k == "default" {
		return "owner"
	}
	if c.auth.directory {
		var ids []string
		c.each(`SELECT principal FROM folder_access WHERE node=$1 AND principal LIKE 'group:%' UNION SELECT principal FROM space_nodes WHERE node=$1`, func(r *sql.Rows) {
			var s string
			check(r.Scan(&s))
			if g, ok := strings.CutPrefix(s, "group:"+c.auth.issuer+"|"); ok {
				ids = append(ids, g)
			}
		}, k)
		c.verifyGroups(ids)
	}
	var role string
	found(exists(c.row(`SELECT CASE WHEN o.owner_id=$3 THEN 'owner' ELSE (SELECT min(role) FROM folder_access WHERE node=n.id AND principal=ANY($1)) END FROM knowledge_nodes n JOIN folder_scope o ON n.id=o.node WHERE n.id=$2 AND `+visibleFolder, c.principals(), k, c.uid).Scan(&role)))
	allow(!write || role != "viewer")
	return role
}

func (c *request) spaceAPI(d *delegated, p []string) M {
	method := c.r.Method
	if method == "GET" {
		d.need("spaces.read")
		if len(p) == 2 {
			found(p[1] == "default" || c.spaceRoot(p[1]) == p[1])
			return c.folderInfo(p[1])
		}
		valid(len(p) == 1)
		pge := c.page()
		items := []M{}
		if pge.after == "" {
			items = append(items, c.folderInfo("default"))
		} else if pge.after == "default" {
			pge.after = ""
		}
		var ids []string
		c.each("SELECT group_id FROM doc_spaces WHERE issuer=$1", func(r *sql.Rows) { var s string; check(r.Scan(&s)); ids = append(ids, s) }, c.auth.issuer)
		if c.auth.directory {
			c.verifyGroups(ids)
		}
		c.each("SELECT n.id,n.name,s.group_id FROM knowledge_nodes n JOIN doc_spaces s ON n.id=s.root WHERE n.id>$2 AND "+visibleFolder+" ORDER BY n.id LIMIT $3", func(r *sql.Rows) {
			var k, n, g string
			check(r.Scan(&k, &n, &g))
			items = append(items, M{"id": k, "name": n, "group_id": g})
		}, c.principals(), pge.after, pge.limit+1)
		result := M{}
		pge.finish(result, items)
		return result
	}
	if method == "PUT" && len(p) == 4 && p[1] == "by-external" && p[2] == "group" || method == "POST" && len(p) == 1 {
		d.need("spaces.create")
		d.need("spaces.read")
		var b struct {
			Name  string
			Group string `json:"group_id"`
		}
		c.decodeAPI(&b)
		if method == "PUT" {
			valid(b.Group == "" || b.Group == p[3])
			b.Group = p[3]
		}
		valid(subjectID.MatchString(b.Group))
		allow(c.auth.directory)
		c.verifyGroups([]string{b.Group})
		_, ok := c.verified["group:"+c.auth.issuer+"|"+b.Group]
		allow(ok)
		c.exec("SELECT pg_advisory_xact_lock(hashtext($1))", "space"+c.auth.issuer+b.Group)
		var k string
		if !exists(c.row("SELECT root FROM doc_spaces WHERE issuer=$1 AND group_id=$2", c.auth.issuer, b.Group).Scan(&k)) {
			// Only the issuer can attest that this member may provision the group.
			allow(d.AdminGroup == b.Group)
			k = id()
			c.exec("INSERT INTO knowledge_nodes VALUES($1,$2,NULL)", k, title(b.Name, 100))
			c.exec("INSERT INTO folder_owners(node,owner_id,creator_id) VALUES($1,$2,$2)", k, c.uid)
			c.exec("INSERT INTO doc_spaces VALUES($1,$2,$3)", k, c.auth.issuer, b.Group)
			c.status = 201
		}
		return c.folderInfo(k)
	}
	d.need("spaces.manage")
	valid(len(p) >= 2 && c.spaceRoot(p[1]) == p[1])
	k := p[1]
	if method == "PUT" && len(p) == 3 && p[2] == "manager" {
		var group string
		found(exists(c.row("SELECT group_id FROM doc_spaces WHERE issuer=$1 AND root=$2 FOR UPDATE", c.auth.issuer, k).Scan(&group)))
		allow(c.auth.directory && d.AdminGroup == group)
		c.verifyGroups([]string{group})
		_, member := c.verified["group:"+c.auth.issuer+"|"+group]
		allow(member)
		if c.exec("UPDATE folder_owners SET owner_id=$2 WHERE node=$1 AND owner_id<>$2", k, c.uid) > 0 {
			c.exec(`INSERT INTO activity(request_id,actor,event_type,resource,next_try)
          VALUES(current_setting('magicdoc.request',true),current_setting('magicdoc.actor',true),'space.manager_changed',$1,
          CASE WHEN current_setting('magicdoc.notify',true)='1' THEN now() END)`, k)
		}
		return M{"ok": true}
	}
	c.folderAdmin(k)
	if len(p) == 2 && method == "PATCH" {
		return c.renameFolder(k)
	}
	valid(method == "POST" && len(p) == 3 && (p[2] == "archive" || p[2] == "restore"))
	return c.trashFolder(k, p[2] == "restore")
}
func (c *request) libraryOwner(k string) bool {
	var yes bool
	check(c.row("SELECT EXISTS(SELECT FROM knowledge_roots WHERE node=$1 AND owner_id=$2)", k, c.uid).Scan(&yes))
	return yes
}

// Root lifecycle and administrator appointments are reserved for the actual owner.
func (c *request) protectRoot(k string) {
	var other bool
	check(c.row("SELECT EXISTS(SELECT FROM knowledge_roots WHERE node=$1 AND owner_id<>$2)", k, c.uid).Scan(&other))
	allow(!other)
}
func (c *request) folderAdmin(k string) {
	var owner string
	found(exists(c.row("SELECT s.owner_id FROM folder_owners o JOIN folder_scope s USING(node) WHERE o.node=$1 FOR UPDATE OF o", k).Scan(&owner)))
	if owner != c.uid {
		var admin bool
		check(c.row("SELECT EXISTS(SELECT FROM folder_access WHERE node=$1 AND principal=$2 AND role='admin')", k, c.uid).Scan(&admin))
		allow(admin)
	}
	var g string
	if exists(c.row("SELECT group_id FROM space_nodes JOIN doc_spaces USING(root) WHERE node=$1 AND issuer=$2", k, c.auth.issuer).Scan(&g)) {
		allow(c.auth.directory)
		c.verifyGroups([]string{g})
		_, ok := c.verified["group:"+c.auth.issuer+"|"+g]
		allow(ok)
	}
}
func (c *request) trashFolder(k string, restore bool) M {
	if restore {
		found(c.exec("DELETE FROM folder_trash WHERE node=$1", k) > 0)
		return c.folderInfo(k)
	}
	c.folderRole(k, true)
	c.exec("INSERT INTO folder_trash VALUES($1,$2)", k, now())
	return M{"id": k, "archived": true}
}
func (c *request) renameFolder(k string) M {
	var b struct{ Name string }
	c.decodeAPI(&b)
	c.exec("UPDATE knowledge_nodes SET name=$1 WHERE id=$2", title(b.Name, 100), k)
	return c.folderInfo(k)
}
func (c *request) folderChange(d *delegated, p []string) M {
	valid(len(p) >= 2)
	k := p[1]
	method := c.r.Method
	allow(k != "default" && c.spaceRoot(k) != k)
	if method == "DELETE" && len(p) == 2 || method == "POST" && len(p) == 3 && p[2] == "restore" {
		d.need("folders.delete")
		c.folderAdmin(k)
		c.protectRoot(k)
		return c.trashFolder(k, method == "POST")
	}
	d.need("folders.write")
	c.folderAdmin(k)
	c.folderRole(k, true)
	if method == "PATCH" && len(p) == 2 {
		return c.renameFolder(k)
	}
	valid(method == "POST" && len(p) == 3 && p[2] == "move")
	c.protectRoot(k)
	d.need("permissions.write")
	var b struct {
		Parent string `json:"parent_id"`
	}
	c.decodeAPI(&b)
	valid(b.Parent != "")

	c.apiFolder(b.Parent)
	c.compatibleMove(k, b.Parent)
	var cycle bool
	check(c.row("SELECT EXISTS(SELECT FROM folder_tree WHERE node=$1 AND ancestor=$2)", b.Parent, k).Scan(&cycle))
	valid(!cycle)
	c.detachLibraryTree(k, b.Parent)
	c.exec("UPDATE knowledge_nodes SET parent=$1 WHERE id=$2", b.Parent, k)
	return c.folderInfo(k)
}

func (c *request) listDelegatedGroups() {
	if !c.auth.directory {
		return
	}
	var ids []string
	c.each("SELECT 'group:'||issuer||'|'||group_id FROM doc_spaces UNION SELECT principal FROM folder_grants WHERE principal LIKE 'group:%' UNION SELECT principal FROM file_grants WHERE principal LIKE 'group:%'", func(r *sql.Rows) {
		var s string
		check(r.Scan(&s))
		if g, ok := strings.CutPrefix(s, "group:"+c.auth.issuer+"|"); ok {
			ids = append(ids, g)
		}
	})
	c.verifyGroups(ids)
}

// Snapshot only the visible subtree; copies inherit destination permissions.
func (c *request) copyFolder(d *delegated, k string, staged *[]string) M {
	for _, s := range []string{"folders.read", "folders.create", "documents.read", "documents.create"} {
		d.need(s)
	}
	valid(k != "default")
	c.folderRole(k, false)
	var b struct {
		Name   string
		Parent string `json:"parent_id"`
	}
	c.decodeAPI(&b)
	if existing := c.replay(b); existing != "" {
		return c.folderInfo(existing)
	}
	parent := c.apiFolder(b.Parent)
	if c.job == "" && c.r.URL.Query().Get("async") == "true" {
		return c.enqueue("copy", k, b)
	}
	c.listDelegatedGroups()
	type pair struct{ id, name string }
	children := map[string][]pair{}
	// Stop at inaccessible ancestors. Neither counts nor task progress should
	// reveal hidden documents or folders. Bounded preflight for synchronous calls.
	limit := 101
	if c.job != "" {
		limit = 0
	}
	nodes := []string{k}
	c.each(`WITH RECURSIVE allowed AS MATERIALIZED (SELECT id,name,parent FROM knowledge_nodes n WHERE `+visibleFolder+`),
    subtree AS (SELECT * FROM allowed WHERE parent=$2 UNION ALL SELECT a.* FROM allowed a JOIN subtree s ON a.parent=s.id)
    SELECT * FROM subtree LIMIT nullif($3::int,0)`, func(r *sql.Rows) {
		var i, n, p string
		check(r.Scan(&i, &n, &p))
		children[p] = append(children[p], pair{i, n})
		nodes = append(nodes, i)
	}, c.principals(), k, limit)
	if limit > 0 && len(nodes) > 100 {
		return c.enqueue("copy", k, b)
	}
	docs := map[string][]string{}
	total := len(nodes)
	c.each(`SELECT f.id,f.node FROM file_scope f JOIN oidc_users u ON u.user_id=f.owner_id AND u.issuer=$1
        WHERE f.deleted_at IS NULL AND f.node=ANY($2)
        AND (f.owner_id=$3 OR f.file_key IN (SELECT file_key FROM effective_grants WHERE principal=ANY($4))
          OR f.file_key NOT IN(SELECT file_key FROM restricted_files))
        ORDER BY f.id LIMIT nullif($5::int,0)`, func(r *sql.Rows) {
		var d, n string
		check(r.Scan(&d, &n))
		docs[n] = append(docs[n], d)
		total++
	}, c.auth.issuer, nodes, c.uid, c.principals(), limit)
	if limit > 0 && total > 100 {
		return c.enqueue("copy", k, b)
	}
	count := 0
	step := func() {
		count++
		if c.job != "" && (count == 1 || count%25 == 0) {
			r, e := c.db.ExecContext(c.r.Context(), "UPDATE api_jobs SET total=$1,completed=$2 WHERE id=$3 AND state='running'", total, count-1, c.job)
			check(e)
			n, e := r.RowsAffected()
			check(e)
			found(n == 1)
			c.refreshAPI()
		}
	}
	var clone func(string, string, string) string
	clone = func(src, dest, name string) string {
		step()
		node := id()
		c.exec("INSERT INTO knowledge_nodes VALUES($1,$2,$3)", node, name, dest)
		c.exec("INSERT INTO folder_owners(node,owner_id,creator_id) VALUES($1,$2,$2)", node, c.uid)
		for _, f := range docs[src] {
			step()
			original := c.file(f, false)
			if original.role != "" && original.issuer == c.auth.issuer {
				c.duplicate(original, node, original.name, staged)
			}
		}
		for _, child := range children[src] {
			clone(child.id, node, child.name)
		}
		return node
	}
	root := clone(k, parent, title(b.Name, 100))
	c.recordCreation(b, root)
	return c.folderInfo(root)
}

// A restricted branch still belongs to its knowledge base.
func (c *request) inLibrary(node string) bool {
	var ok bool
	check(c.row("SELECT EXISTS(SELECT FROM library_nodes WHERE node=$1)", node).Scan(&ok))
	return ok
}

func (c *request) requireTransferable(k string, folder bool) {
	q := "SELECT EXISTS(SELECT FROM file_scope WHERE id=$1 AND library_id IS NOT NULL)"
	if folder {
		q = "SELECT EXISTS(SELECT FROM library_nodes WHERE node=$1 AND library_id<>node)"
	}
	var blocked bool
	check(c.row(q, k).Scan(&blocked))
	if blocked {
		fail(409, "知识库内的内容不能单独转移所有权")
	}
}

// Leaving a library must never restore a former creator's private ownership.
// The manager performing the export receives the personal assets, including trash.
func (c *request) detachLibraryTree(node string, parent any) {
	if !c.inLibrary(node) {
		return
	}
	if parent != nil && c.inLibrary(parent.(string)) {
		return
	}
	c.exec("UPDATE folder_owners SET owner_id=$1 WHERE node IN (SELECT node FROM folder_tree WHERE ancestor=$2) AND owner_id IS DISTINCT FROM $1", c.uid, node)
	c.exec("UPDATE files SET owner_id=$1 WHERE node IN (SELECT node FROM folder_tree WHERE ancestor=$2) AND owner_id IS DISTINCT FROM $1", c.uid, node)
}
func (c *request) moveFileTo(f *file, to string) {
	allow(f.canMove())
	if f.library != "" && !c.inLibrary(to) {
		c.exec("UPDATE files SET node=$1,owner_id=$2,updated_at=$3 WHERE id=$4", to, c.uid, now(), f.id)
	} else {
		c.exec("UPDATE files SET node=$1,updated_at=$2 WHERE id=$3", to, now(), f.id)
	}
}
