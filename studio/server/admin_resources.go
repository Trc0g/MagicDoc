package main

import (
	"database/sql"
	"strings"
)

// Resolve the current owner from the resource, never from a caller-supplied identity.
// Only live, managed resources belonging to this issuer are in scope.
func (c *request) adminOwner(k string, folder bool) string {
	valid(docID.MatchString(k))
	table, col, scope := "files", "id", "file_scope"
	if folder {
		table, col, scope = "folder_owners", "node", "folder_scope"
	}
	if c.post {
		c.exec("SELECT "+col+" FROM "+table+" WHERE "+col+"=$1 FOR UPDATE", k)
	}
	query := "SELECT u.subject FROM " + scope + " f JOIN oidc_users u ON u.user_id=f.owner_id WHERE f." + col + "=$1 AND u.issuer=$2 AND f.node NOT IN (SELECT node FROM hidden_nodes UNION SELECT node FROM space_nodes)"
	if !folder {
		query += " AND f.deleted_at IS NULL"
	}
	var sub string
	found(exists(c.row(query, k, c.auth.issuer).Scan(&sub)))
	return sub
}

func (c *request) adminCreator(k string, folder bool) string {
	table, col := "files", "id"
	if folder {
		table, col = "folder_owners", "node"
	}
	var sub string
	exists(c.row("SELECT u.subject FROM "+table+" f JOIN oidc_users u ON u.user_id=f.creator_id WHERE f."+col+"=$1 AND u.issuer=$2", k, c.auth.issuer).Scan(&sub))
	return sub
}

func (c *request) adminResource() {
	k := c.r.PathValue("id")
	folder := strings.HasPrefix(c.r.URL.Path, "/admin/v1/folders/")
	op := c.r.URL.Path[strings.LastIndexByte(c.r.URL.Path, '/')+1:]
	c.post = c.r.Method != "GET"
	c.begin()

	var sub string
	if folder && k == "default" {
		allow(!c.post)
		sub = c.r.URL.Query().Get("owner_sub")
		valid(subjectID.MatchString(sub))
	} else {
		sub = c.adminOwner(k, folder)
	}
	c.identity.Subject = sub
	c.uid = c.apiUser(sub)
	if c.post {
		c.actor()
	} else {
		c.w.Header().Set("X-Request-Id", id())
	}
	var f *file
	if folder {
		f = &file{key: k, kind: "folder"}
	} else {
		f = c.apiFile(k)
		allow(f.role == "owner")
	}
	var m M
	switch op {
	case "permissions":
		m = c.adminPermissions(f)
	case "transfer":
		c.requireTransferable(k, folder)
		m = c.adminTransfer(f, k)
	case "content":
		m = c.apiContent(f, "")
	case "download":
		allow(f.perm(f.Download))
		data := c.originalExport(f)
		if data.reader != nil {
			defer data.reader.Close()
		}
		c.after = func() { data.send(c.w) }
	case "children":
		m = c.adminChildren(k)
	default:
		if !folder {
			m = c.documentInfo(f)
			c.adminFileDetails(f, m)
			m["owner_sub"] = sub
			m["creator_sub"] = c.adminCreator(k, false)
			break
		}
		if c.post {
			c.adminPatchFolder(k)
			sub = c.adminOwner(k, true)
			c.uid = c.apiUser(sub)
		}
		m = c.folderInfo(k)
		m["owner_sub"] = sub
		m["creator_sub"] = c.adminCreator(k, true)
	}
	c.adminFinish(k, m)
}

func (c *request) adminPatchFolder(k string) {
	var b struct {
		Type   string  `json:"type"`
		Name   *string `json:"name"`
		Parent *string `json:"parent_id"`
	}
	c.decodeAPI(&b)
	valid(b.Type == "" || b.Type == "knowledge_base" && b.Parent == nil)
	if b.Type == "knowledge_base" {
		c.detachLibraryTree(k, nil)
		c.exec("UPDATE knowledge_nodes SET parent=NULL WHERE id=$1", k)
	}
	valid(b.Name != nil || b.Parent != nil || b.Type != "")
	if b.Parent != nil {
		if *b.Parent != "default" {
			c.adminOwner(*b.Parent, true)
		}
		var cycle bool
		check(c.row("SELECT EXISTS(SELECT FROM folder_tree WHERE node=$1 AND ancestor=$2)", *b.Parent, k).Scan(&cycle))
		valid(!cycle)
		c.detachLibraryTree(k, *b.Parent)
	}
	if b.Name != nil {
		*b.Name = title(*b.Name, 100)
	}
	c.exec("UPDATE knowledge_nodes SET name=coalesce($1,name),parent=coalesce($2,parent) WHERE id=$3", b.Name, b.Parent, k)
}

// Admin listings include restricted children and children with other owners.
// The shared virtual root must always be scoped to one user.
func (c *request) adminChildren(k string) M {
	p := c.page()
	items := []M{}
	c.each(`SELECT x.id,x.name,x.kind,x.storage,u.subject,coalesce(a.subject,'') FROM (
 SELECT n.id,n.name,'folder' AS kind,'' AS storage,o.owner_id,o.creator_id FROM knowledge_nodes n JOIN folder_scope o ON o.node=n.id
 WHERE n.parent=$1 AND n.id>$2 AND n.id NOT IN (SELECT node FROM hidden_nodes UNION SELECT node FROM space_nodes)
 UNION ALL
 SELECT id,name,kind,coalesce(storage_name,''),owner_id,creator_id FROM file_scope WHERE node=$1 AND id>$2 AND deleted_at IS NULL
 ) x LEFT JOIN oidc_users a ON a.user_id=x.creator_id AND a.issuer=$3 JOIN oidc_users u ON u.user_id=x.owner_id WHERE u.issuer=$3 AND ($1<>'default' OR x.owner_id=$4)
 ORDER BY x.id LIMIT $5`, func(rows *sql.Rows) {
		f := &file{node: k, role: "owner"}
		var sub, creator string
		check(rows.Scan(&f.id, &f.name, &f.kind, &f.storage, &sub, &creator))
		item := M{"id": f.id, "type": "folder", "title": f.name, "parent_id": k}
		if f.kind != "folder" {
			item = c.documentInfo(f)
		}
		item["owner_sub"] = sub
		item["creator_sub"] = creator
		items = append(items, item)
	}, k, p.after, c.auth.issuer, c.uid, p.limit+1)
	m := M{"id": k}
	p.finish(m, items)
	return m
}

func (c *request) adminPermissions(f *file) M {
	var b struct {
		Grants []apiGrant `json:"grants"`
		Mode   string     `json:"permission_mode"`
	}
	c.decodeAPI(&b)
	valid(b.Grants != nil && len(b.Grants) <= 100)
	valid(b.Mode == "" || b.Mode == "inherit" || b.Mode == "restricted")
	seen := map[string]bool{}
	for i, g := range b.Grants {
		valid(g.Action == "" && subjectID.MatchString(g.ID) && (g.Type == "user" || g.Type == "group") && (g.Role == "viewer" || g.Role == "editor" || g.Role == "admin" && (f.kind != "folder" || g.Type == "user" && c.libraryOwner(f.key))) && !seen[g.Type+g.ID])
		seen[g.Type+g.ID] = true
		b.Grants[i].Action = "grant"
	}
	table, col, restriction := "file_grants", "file_key", "restricted_files"
	if f.kind == "folder" {
		table, col, restriction = "folder_grants", "node", "restricted_nodes"
	}
	if b.Mode == "restricted" {
		c.exec("INSERT INTO "+restriction+" VALUES($1) ON CONFLICT DO NOTHING", f.key)
	}
	if b.Mode == "inherit" {
		c.exec("DELETE FROM "+restriction+" WHERE "+col+"=$1", f.key)
	}
	c.exec("DELETE FROM "+table+" WHERE "+col+"=$1", f.key)
	c.applyGrants(f, b.Grants)
	var restricted bool
	check(c.row("SELECT EXISTS(SELECT FROM "+restriction+" WHERE "+col+"=$1)", f.key).Scan(&restricted))
	mode := "inherit"
	if restricted {
		mode = "restricted"
	}
	return M{"permission_mode": mode, "grants": c.readGrants(f)}
}

func (c *request) adminTransfer(f *file, k string) M {
	var b struct {
		Owner string `json:"owner_sub"`
	}
	c.decodeAPI(&b)
	valid(subjectID.MatchString(b.Owner))
	uid := c.apiUser(b.Owner)
	if uid != c.uid {
		if f.kind == "folder" {
			c.exec("UPDATE folder_owners SET owner_id=$1 WHERE node=$2", uid, k)
			c.exec("DELETE FROM folder_grants WHERE node=$1 AND principal=$2", k, uid)
		} else {
			c.exec("UPDATE files SET owner_id=$1 WHERE id=$2", uid, k)
			c.exec("DELETE FROM file_grants WHERE file_key=$1 AND principal=$2", f.key, uid)
			c.exec("DELETE FROM access_requests WHERE file_key=$1 AND user_id=$2", f.key, uid)
		}
		c.exec("INSERT INTO activity(request_id,actor,event_type,resource) VALUES($1,$2,$3,$4)", c.w.Header().Get("X-Request-Id"), c.uid, f.kind+".transferred", k)
	}
	return M{"id": k, "owner_sub": b.Owner}
}
