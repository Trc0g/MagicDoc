package main

import (
	"database/sql"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type policy struct {
	Scope       string `json:"scope"`
	Expires     int64  `json:"expires"`
	Reshare     bool   `json:"reshare"`
	Requests    bool   `json:"requests"`
	Copy        string `json:"copy"`
	Download    string `json:"download"`
	Print       string `json:"print"`
	Revision    int64  `json:"revision"`
	Protected   bool   `json:"protected"`
	token, hash string
}

type file struct {
	creatorID                                                                                           string
	officeKey                                                                                           string
	id, kind, key, name, icon, storage, owner, ownerName, creator, library, node, role, issuer, created string
	version, updated, deleted                                                                           int64
	deletedBy                                                                                           string
	linkEditor, needsPassword, libraryAdmin, hasAttachments                                             bool
	policy
}

func (f *file) administer() bool { return f.role == "owner" || f.role == "admin" }
func (f *file) manage() bool     { return f.administer() || f.role == "legacy" }
func (f *file) editable() bool   { return f.manage() || f.role == "editor" }

// Only document owners, admins, and legacy unowned files can move files to trash.
func (f *file) canTrash() bool { return f.manage() }
func (f *file) canMove() bool {
	if f.role == "legacy" {
		return true
	}
	if f.library != "" {
		return f.libraryAdmin
	}
	return f.role == "owner"
}
func (f *file) canShare() bool {
	return f.administer() || f.role == "editor" && !f.linkEditor && f.Reshare
}

// Authoring a file confers no management rights. An author can approve
// requests only while they can independently edit and invite collaborators.
func (f *file) canApprove(uid string) bool {
	return f.administer() || (uid != "" && uid == f.creatorID && f.Requests && f.canShare())
}
func (f *file) supportsMedia() bool { return f.kind == "rich" || f.kind == "md" }
func (f *file) canDuplicate() bool {
	if !f.perm(f.Copy) {
		return false
	}
	if f.kind == "office" || f.hasAttachments {
		return f.perm(f.Download)
	}
	return true
}
func (f *file) perm(level string) bool {
	return f.manage() || f.role == "editor" && (level == "editor" || level == "viewer") || f.role == "viewer" && level == "viewer"
}
func (f *file) rights() M {
	return M{"delete": f.canTrash(), "move": f.canMove(), "copy": f.perm(f.Copy), "duplicate": f.canDuplicate(), "print": f.perm(f.Print), "download": f.perm(f.Download), "share": f.canShare()}
}
func (f *file) meta() M {
	m := M{"id": f.id, "name": f.name, "updatedAt": f.updated, "creator": f.creator, "role": f.role, "rights": f.rights(), "version": f.version}
	if t, e := time.Parse(time.RFC3339Nano, f.created); e == nil {
		m["createdAt"] = t.UnixMilli()
	}
	if f.kind == "office" {
		m["storageName"] = f.storage
		m["managedOffice"] = f.officeKey != ""
	}
	if f.kind == "rich" {
		m["icon"] = f.icon
		m["created"] = f.created
	}
	return m
}

var storageRE = regexp.MustCompile(`^[a-f0-9]{32}\.(docx|xlsx|pptx|pdf|vsdx)$`)

func (c *request) available(storage string) bool {
	if !storageRE.MatchString(storage) {
		return false
	}
	bucket := c.r.Header.Get("X-MagicDoc-Office-Client")
	if bucket == "" || strings.ContainsAny(bucket, "/\\") || bucket == ".." {
		return false
	}
	info, e := os.Stat(filepath.Join(env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files"), bucket, storage))
	return e == nil && info.Mode().IsRegular()
}

// Registered Office files keep their original example-service storage bucket,
// even if an authorized collaborator comes from a different device.
func (c *request) officeBucket(name string) string {
	if c.available(name) {
		return c.r.Header.Get("X-MagicDoc-Office-Client")
	}
	if c.auth == nil || !storageRE.MatchString(name) {
		return ""
	}
	paths, _ := filepath.Glob(filepath.Join(env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files"), "*", name))
	if len(paths) != 1 {
		return ""
	}
	ip := filepath.Base(filepath.Dir(paths[0]))
	if net.ParseIP(ip) == nil {
		return ""
	}
	return ip
}
func (c *request) fileBucket(f *file) string {
	if f.officeKey != "" {
		return ""
	}
	return c.officeBucket(f.storage)
}
func (c *request) principals() []string {
	p := []string{c.uid}
	for g := range c.verified {
		p = append(p, g)
	}
	return p
}

// Lists deliberately exclude link-only access so a forwarded link cannot enumerate files.
func (c *request) files(key, kind string) []*file {
	if key == "" {
		c.listAccess()
	}
	q := `SELECT f.id,f.file_key,f.kind,f.name,f.icon,coalesce(f.storage_name,''),f.version,f.created,f.updated_at,f.node,coalesce(f.deleted_at,0),coalesce(f.owner_id,''),coalesce(u.display_name,''),coalesce(f.creator_id,''),coalesce(author.display_name,''),coalesce(f.library_id,''),coalesce(o.issuer,''),
 COALESCE((SELECT min(role) FROM effective_grants WHERE file_key=f.file_key AND principal=ANY($1)),''),EXISTS(SELECT FROM knowledge_managers WHERE node=f.library_id AND principal=$4),
 f.kind IN ('rich','md') AND EXISTS(SELECT 1 FROM document_attachments a JOIN files d ON d.id=a.doc_id WHERE a.doc_id=f.id AND NOT a.is_image AND strpos(d.content,'/studio/api/documents/'||f.id||'/attachments/'||a.id)>0),
 coalesce(p.scope,'private'),coalesce(p.token,''),coalesce(p.password_hash,''),coalesce(p.expires,0),coalesce(p.reshare,false),coalesce(p.requests,true),coalesce(p.copy_level,'viewer'),coalesce(p.download_level,'viewer'),coalesce(p.print_level,'viewer'),coalesce(p.revision,0),
 CASE WHEN f.deleted_at IS NULL THEN '' ELSE coalesce((
   SELECT w.display_name FROM activity a LEFT JOIN workspace_users w ON w.id=a.actor
   WHERE a.resource=f.id AND a.event_type='document.trashed' ORDER BY a.event_id DESC LIMIT 1
 ),'') END, coalesce((SELECT edit_key FROM office_objects WHERE doc=f.id AND slot='current'),'')
 FROM file_scope f LEFT JOIN workspace_users author ON author.id=f.creator_id LEFT JOIN workspace_users u ON u.id=f.owner_id LEFT JOIN oidc_users o ON o.user_id=u.id LEFT JOIN policies p ON p.file_key=f.file_key
 WHERE NOT EXISTS(SELECT FROM hidden_nodes WHERE node=f.node)
 AND NOT EXISTS(SELECT FROM space_nodes WHERE node=f.node AND NOT(principal=ANY($1)))
 AND ($2='' OR f.id=$2) AND ($3='' OR f.kind=$3)
 AND ($2<>'' OR f.owner_id IS NULL OR f.owner_id=$4 OR f.file_key IN
 (SELECT file_key FROM effective_grants WHERE principal=ANY($1)))
 ORDER BY f.updated_at DESC`
	result := []*file{}
	c.each(q, func(r *sql.Rows) {
		f := new(file)
		check(r.Scan(&f.id, &f.key, &f.kind, &f.name, &f.icon, &f.storage, &f.version, &f.created, &f.updated, &f.node, &f.deleted, &f.owner, &f.ownerName, &f.creatorID, &f.creator, &f.library, &f.issuer, &f.role, &f.libraryAdmin, &f.hasAttachments, &f.Scope, &f.token, &f.hash, &f.Expires, &f.Reshare, &f.Requests, &f.Copy, &f.Download, &f.Print, &f.Revision, &f.deletedBy, &f.officeKey))
		f.Protected = f.hash != ""
		switch {
		case c.auth != nil && c.uid == "":
			f.role = ""
			f.libraryAdmin = false
		case f.owner == "":
			f.role = "legacy"
		case f.owner == c.uid:
			f.role = "owner"
		}
		if key != "" || f.role != "" {
			result = append(result, f)
		}
	}, c.principals(), key, kind, c.uid)
	return result
}
func (c *request) file(key string, trash bool) *file {
	valid(docID.MatchString(key))
	c.documentAccess(key)
	if c.post && !c.syncRead {
		// Serialize ACL checks with writes, but allow simultaneous read-only polling.
		mode := "UPDATE"
		meta, _ := c.body["meta"].(M)
		updates, isBatch := c.body["updates"].([]any)
		richPoll := strings.HasPrefix(c.r.URL.Path, "/rich/") && c.body["sync"] == true && c.body["steps"] == nil && len(meta) == 0
		mdPoll := docID.MatchString(strings.TrimPrefix(c.r.URL.Path, "/")) && isBatch && len(updates) == 0 && c.body["rename"] == nil
		if richPoll || mdPoll {
			mode = "SHARE"
		}
		c.exec("SELECT id FROM files WHERE id=$1 FOR "+mode, key)
	}
	fs := c.files(key, "")
	found(len(fs) == 1)
	f := fs[0]
	found(trash || f.deleted == 0)
	// Apply address-based rights only to this individual file, never to a
	// listing. Space membership and independent grants were resolved above.
	if c.auth == nil || f.deleted != 0 || f.owner == "" || f.editable() {
		return f
	}
	if f.Scope == "public" {
		if f.role == "" && f.active() && c.linkTicket(f) {
			f.role = "viewer"
		}
	} else if c.uid != "" {
		f.applyOrganizationRole(c.auth.issuer, f.Protected && c.linkTicket(f))
	}
	return f
}

func (c *request) linkTicket(f *file) bool {
	ticket := c.cookie("mdlink-" + f.id)
	if ticket == "" {
		return false
	}
	var ok bool
	check(c.row("SELECT EXISTS(SELECT 1 FROM link_visits WHERE digest=$1 AND file_key=$2 AND actor=$3 AND revision=$4 AND expires>$5)", digest(ticket), f.key, c.uid, f.Revision, now()).Scan(&ok))
	return ok
}

// Shared by direct document access and the delegated batch permission check.
// Only a browser can present a password ticket. Existing grants take precedence.
func (f *file) applyOrganizationRole(issuer string, unlocked bool) {
	if f.owner == "" || f.issuer != issuer || !f.organization() || !f.active() || f.editable() {
		return
	}
	if f.role == "viewer" && f.Scope == "orgView" {
		return
	}
	if f.Protected && !unlocked {
		f.needsPassword = true
		return
	}
	if f.Scope == "orgEdit" {
		f.role = "editor"
		f.linkEditor = true
	} else {
		f.role = "viewer"
	}
}

func (c *request) byKey(key string, trash bool) *file {
	_, s, ok := strings.Cut(key, ":")
	valid(ok)
	f := c.file(s, trash)
	found(key == f.key)
	return f
}
func (c *request) list(kind string) []M {
	out := []M{}
	for _, f := range c.files("", kind) {
		if f.deleted != 0 || kind == "office" && f.officeKey == "" && c.officeBucket(f.storage) == "" {
			continue
		}
		m := f.meta()
		if f.name == "" {
			m["name"] = "无标题文档"
		}
		out = append(out, m)
	}
	return out
}

var badName = regexp.MustCompile(`[/\\\x00-\x1f\x7f]`)

func title(name string, n int) string {
	name = strings.TrimSpace(name)
	valid(name != "" && size(name) <= n && !badName.MatchString(name))
	return name
}
func (c *request) node(v any) string {
	node := "default"
	if v != nil {
		node = stringOf(v)
	}
	if node != "default" && c.managed(node) {
		c.folderRole(node, true)
		return node
	}
	var ok bool
	check(c.row("SELECT EXISTS(SELECT 1 FROM knowledge_nodes n LEFT JOIN folder_owners o ON o.node=n.id WHERE n.id=$1 AND (o.owner_id IS NULL OR o.owner_id=$2))", node, c.uid).Scan(&ok))
	found(ok)
	return node
}
func (c *request) create(kind string) M {
	return c.createAt(kind, "")
}

// Only the IP-restricted admin listener may supply a prevalidated destination.
func (c *request) createAt(kind, node string) M {
	b := c.body
	k := id()
	name := stringOf(b["name"])
	icon, content := "", ""
	var storage any
	switch kind {
	case "md":
		name = title(name, 180)
		valid(size(name) > 3 && strings.HasSuffix(strings.ToLower(name), ".md"))
		content = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(stringOf(b["text"]))
		valid(len(content) <= 2<<20)
	case "rich":
		icon = str(b["icon"])
		valid(size(icon) <= 16 && size(name) <= 160)
		content = c.richSnapshot(k, b["content"])
	case "office":
		s := stringOf(b["storageName"])
		valid(storageRE.MatchString(s))
		if c.officeSource.id == "" {
			found(c.available(s))
		}
		name = title(name, 255)
		valid(strings.EqualFold(filepath.Ext(name), filepath.Ext(s)) && len(name) > len(filepath.Ext(s)))
		storage = s
		var prior string
		if exists(c.row("SELECT id FROM files WHERE storage_name=$1", s).Scan(&prior)) {
			f := c.file(prior, false)
			allow(f.manage())
			return f.meta()
		}
	}
	if copyFrom := str(b["copyFrom"]); copyFrom != "" && (kind == "md" || kind == "rich") {
		src := c.file(copyFrom, false)
		found(src.kind == kind)
		allow(src.role != "" && src.canDuplicate())
		content = c.cloneAttachments(src, k, content)
	}
	if node == "" {
		node = c.node(b["node"])
	}
	created := time.Now().UTC()
	c.exec("INSERT INTO files(id,kind,name,icon,content,storage_name,created,updated_at,node,owner_id,creator_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,nullif($10,''),nullif($10,''))", k, kind, name, icon, content, storage, created.Format(time.RFC3339Nano), created.UnixMilli(), node, c.uid)
	c.exec("INSERT INTO policies(file_key,reshare,requests,copy_level,download_level,print_level) VALUES($1,true,true,'editor','editor','editor')", kind+":"+k)
	if kind == "rich" || kind == "md" && strings.Contains(content, "/studio/api/documents/") {
		c.syncMedia(k, content)
	}
	if kind == "office" {
		if c.officeSource.id == "" {
			// Older workbench clients registered an Example upload separately.
			c.importOffice(k, stringOf(b["storageName"]))
		} else {
			c.putOffice(k, c.officeSource)
			c.officeSource = storedObject{}
		}
	}
	if kind == "office" && strings.HasPrefix(c.r.URL.Path, "/openapi/") {
		c.exec("INSERT INTO office_drafts VALUES($1)", k)
	}
	c.status = 201
	return c.file(k, false).meta()
}
func (c *request) rename(f *file, name string) {
	allow(f.editable())
	if name == f.name {
		return
	}
	f.name = name
	if f.supportsMedia() {
		c.changedDoc = f.id
	}
	f.updated = max(now(), f.updated+1)
	c.exec("UPDATE files SET name=$1,updated_at=$2 WHERE id=$3", name, f.updated, f.id)
}
func (c *request) office(f *file, bucket string) M {
	if f.officeKey == "" {
		found(bucket != "")
		if stat, e := os.Stat(filepath.Join(env("STUDIO_OFFICE_ROOT", "/var/lib/euro-office/documentserver-example/files"), bucket, f.storage)); e == nil {
			f.updated = max(f.updated, stat.ModTime().UnixMilli())
		}
	}
	if c.post {
		n := title(str(c.body["name"]), 255)
		ext := filepath.Ext(f.storage)
		if !strings.HasSuffix(strings.ToLower(n), ext) {
			n += ext
		}
		valid(size(n) <= 255 && len(n) > len(ext))
		c.rename(f, n)
	}
	return f.meta()
}
func (c *request) knowledge() M {
	if !c.post {
		nodes, trash := []M{}, []M{}
		locations, roles, rights, owners := M{}, M{}, M{}, M{}
		c.listAccess()
		nodes = c.catalogNodes()
		for _, f := range c.files("", "") {
			if f.kind == "office" && f.officeKey == "" && c.officeBucket(f.storage) == "" {
				continue
			}
			if f.deleted > 0 {
				if f.manage() {
					trash = append(trash, M{"key": f.key, "name": f.name, "deletedAt": f.deleted, "deletedBy": f.deletedBy})
				}
				continue
			}
			roles[f.key] = f.role
			rights[f.key] = f.rights()
			locations[f.key] = f.node
			if f.ownerName != "" {
				owners[f.key] = f.ownerName
			}
		}
		return M{"files": locations, "nodes": nodes, "roles": roles, "rights": rights, "owners": owners, "trash": trash}
	}
	b := c.body
	action := str(b["action"])
	n := str(b["node"])
	if action != "move" && action != "trash-file" && action != "restore-file" && action != "create" && c.managed(n) {
		return c.manageNode(n, action)
	}
	switch action {
	case "move", "trash-file", "restore-file":
		f := c.byKey(str(b["key"]), action == "restore-file")
		switch action {
		case "move":
			allow(f.canMove())
			valid(n != "")
			c.compatibleMove(f.node, n)
			c.moveFileTo(f, c.node(n))
		case "trash-file":
			allow(f.canTrash())
			c.exec("UPDATE policies SET token=NULL,scope='private',revision=revision+1 WHERE file_key=$1 AND (scope<>'private' OR token IS NOT NULL)", f.key)
			c.exec("UPDATE files SET deleted_at=$1 WHERE id=$2", now(), f.id)
		default:
			allow(f.manage())
			c.exec("UPDATE files SET deleted_at=NULL WHERE id=$1", f.id)
		}
	case "create":
		k := id()
		name := title(str(b["name"]), 100)
		parent := b["parent"]
		if parent != nil {
			c.node(parent)
		}
		c.exec("INSERT INTO knowledge_nodes VALUES($1,$2,$3)", k, name, parent)
		if c.uid != "" {
			c.exec("INSERT INTO folder_owners(node,owner_id,creator_id) VALUES($1,$2,$2)", k, c.uid)
		}
		c.status = 201
		return M{"id": k, "name": name, "parent": parent}
	case "rename", "delete":
		allow(n != "default")
		allow(!c.managed(n))
		c.node(n)
		var parent sql.NullString
		found(exists(c.row("SELECT parent FROM knowledge_nodes WHERE id=$1", n).Scan(&parent)))
		label := "知识库"
		var parentVal any
		if parent.Valid {
			label = "文件夹"
			parentVal = parent.String
		}
		if action == "rename" {
			name := title(str(b["name"]), 100)
			found(c.exec("UPDATE knowledge_nodes SET name=$1 WHERE id=$2", name, n) > 0)
			return M{"id": n, "name": name, "parent": parentVal}
		}
		if c.exec("DELETE FROM knowledge_nodes WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM files WHERE node=$1) AND NOT EXISTS(SELECT 1 FROM knowledge_nodes WHERE parent=$1)", n) == 0 {
			fail(409, "只能删除空"+label)
		}
	default:
		valid(false)
	}
	return M{"ok": true}
}
func (c *request) state() M {
	if c.post {
		b := c.body
		if raw, ok := b["import"]; ok {
			entries := obj(raw)
			valid(len(entries) <= 5000)
			if c.exec("INSERT INTO state_imports VALUES($1) ON CONFLICT DO NOTHING", c.uid) > 0 {
				for _, f := range c.files("", "") {
					if entry, ok := entries[f.key].(M); ok {
						var t int64
						if x, ok := entry["opened"].(float64); ok && x > 0 && x <= float64(now()) {
							t = int64(x)
						}
						c.exec("INSERT INTO user_file_state VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", c.uid, f.key, entry["star"] == true, t)
					}
				}
			}
		} else {
			f := c.byKey(str(b["key"]), false)
			allow(f.role != "")
			star := b["star"]
			if star != nil {
				_, ok := star.(bool)
				valid(ok)
			}
			var t int64
			if b["opened"] == true {
				t = now()
			}
			c.exec(`INSERT INTO user_file_state VALUES($1,$2,coalesce($3::boolean,false),$4) ON CONFLICT(user_id,file_key) DO UPDATE SET favorite=coalesce($3,user_file_state.favorite),opened=greatest($4,user_file_state.opened)`, c.uid, f.key, star, t)
		}
	}
	out := M{}
	c.each(`SELECT s.file_key,s.favorite,s.opened FROM user_file_state s JOIN file_scope f USING(file_key) WHERE s.user_id=$1 AND deleted_at IS NULL AND (owner_id IS NULL OR owner_id=$1 OR EXISTS(SELECT FROM effective_grants g WHERE g.file_key=s.file_key AND principal=ANY($2)))`, func(r *sql.Rows) {
		var key string
		var star bool
		var t int64
		check(r.Scan(&key, &star, &t))
		out[key] = M{"star": star, "opened": t}
	}, c.uid, c.principals())
	return out
}
