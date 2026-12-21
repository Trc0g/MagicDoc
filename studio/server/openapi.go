package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type apiGrant struct {
	Action string `json:"action,omitempty"`
	Type   string `json:"principal_type"`
	ID     string `json:"principal_id"`
	Role   string `json:"role,omitempty"`
}
type apiDocument struct {
	Mode    string      `json:"permission_mode,omitempty"`
	Type    string      `json:"type"`
	Title   string      `json:"title"`
	Folder  string      `json:"folder_id"`
	Content *apiContent `json:"content,omitempty"`
	Grants  []apiGrant  `json:"grants"`
}

func (c *request) decodeAPI(dst any) {
	valid(strings.Split(c.r.Header.Get("Content-Type"), ";")[0] == "application/json")
	dec := json.NewDecoder(http.MaxBytesReader(c.w, c.r.Body, 1<<20))
	dec.DisallowUnknownFields()
	valid(dec.Decode(dst) == nil && dec.Decode(new(any)) == io.EOF)
}

func (c *request) openAPI() {
	c.w.Header().Set("X-Request-Id", id())
	found(c.auth != nil && os.Getenv("MAGICDOC_OPENAPI") == "1")
	leave := c.auth.gate.enter()
	defer leave()
	d := c.delegatedToken()
	ctx, cancel := context.WithDeadline(c.r.Context(), time.UnixMilli(min(time.Now().Add(time.Minute).UnixMilli(), d.ExpiresAt.UnixMilli())))
	defer cancel()
	if limit, ok := ctx.Deadline(); ok {
		controller := http.NewResponseController(c.w)
		_ = controller.SetReadDeadline(limit)
		_ = controller.SetWriteDeadline(limit)
	}
	c.r = c.r.WithContext(ctx)
	r := c.r
	r.Header.Del("Authorization")
	r.Header.Del("DPoP")
	r.Header.Del("Cookie")
	r.Header.Del("X-MagicDoc-Office-Client")
	c.post = r.Method != "GET" && r.URL.Path != "/openapi/v1/permissions/check"
	c.authorizeDelegation()
	// First API use may precede browser login. Never overwrite an existing profile.
	c.begin()
	if !c.liveSession() {
		c.authorizeDelegation()
	}
	c.uid = c.apiUser(d.Subject)
	if c.post {
		c.actor()
	}
	var result M
	var staged []string
	var download *exportData
	defer func() {
		if download != nil && download.reader != nil {
			download.reader.Close()
		}
		if c.tx != nil {
			for _, path := range staged {
				os.Remove(path)
			}
		}
	}()
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/openapi/v1/"), "/")
	found(strings.HasPrefix(r.URL.Path, "/openapi/v1/"))
	switch {
	case r.Method == "POST" && len(parts) == 1 && parts[0] == "folders":
		d.need("folders.create")
		var b struct {
			Name   string `json:"name"`
			Parent string `json:"parent_id"`
		}
		c.decodeAPI(&b)
		k := c.replay(b)
		if k == "" {
			parent := c.apiFolder(b.Parent)
			k = id()
			c.exec("INSERT INTO knowledge_nodes(id,name,parent) VALUES($1,$2,$3)", k, title(b.Name, 100), parent)
			c.exec("INSERT INTO folder_owners(node,owner_id,creator_id) VALUES($1,$2,$2)", k, c.uid)
			c.recordCreation(b, k)
		}
		result = c.folderInfo(k)
	case r.Method == "GET" && parts[0] == "folders" && (len(parts) == 2 || len(parts) == 3 && parts[2] == "children"):
		d.need("folders.read")
		result = c.folderInfo(parts[1])
		if len(parts) == 3 {
			d.need("documents.read")
			c.documentPage(parts[1], result)
		}
	case r.Method == "POST" && len(parts) == 1 && parts[0] == "documents":
		d.need("documents.create")
		var b apiDocument
		c.decodeAPI(&b)
		if b.Content != nil {
			d.need("content.write")
		}
		valid(b.Mode == "" || b.Mode == "inherit" || b.Mode == "restricted")
		if b.Grants != nil || b.Mode == "restricted" {
			d.need("permissions.write")
		}
		k := c.replay(b)
		if k == "" {
			k = c.newDocument(b, &staged)
			c.recordCreation(b, k)
		}
		f := c.apiFile(k)
		allow(f.editable())
		result = c.documentInfo(f)
	case r.Method == "GET" && len(parts) == 2 && parts[0] == "documents":
		d.need("documents.read")
		result = c.documentInfo(c.apiFile(parts[1]))
	case r.Method == "POST" && r.URL.Path == "/openapi/v1/permissions/check":
		d.need("permissions.check")
		result = c.apiChecks()
	default:
		result = c.moreAPI(d, parts, &staged, &download)
	}
	if !c.post || download != nil {
		// Successful reads are audited without creating a webhook.
		c.exec("INSERT INTO activity(request_id,actor,event_type,resource) VALUES($1,$2,$3,$4)", c.w.Header().Get("X-Request-Id"), c.uid, "api."+r.Method, r.URL.Path)
	}
	c.refreshAPI()
	if !time.Now().Before(d.ExpiresAt.Time) {
		fail(401, "invalid_token")
	}
	// A commit error can mean the acknowledgement was lost. Never remove
	// a file that may already be referenced by a committed row.
	staged = nil
	check(c.tx.Commit())
	c.tx = nil
	if c.after != nil {
		c.after()
	}
	if download != nil {
		download.send(c.w)
		return
	}
	respond(c.w, c.status, result)
}

func (c *request) apiUser(sub string) string {
	var uid string
	if exists(c.row("SELECT user_id FROM oidc_users WHERE issuer=$1 AND subject=$2", c.auth.issuer, sub).Scan(&uid)) {
		return uid
	}
	// A read-only lookup for a first-time user has no owned resources.
	if !c.post {
		return "unregistered:" + sub
	}
	c.exec("SELECT pg_advisory_xact_lock(hashtext($1))", c.auth.issuer+sub)
	if !exists(c.row("SELECT user_id FROM oidc_users WHERE issuer=$1 AND subject=$2", c.auth.issuer, sub).Scan(&uid)) {
		uid, _ = c.ensureUser(sub, nil)
	}
	return uid
}

func (c *request) replay(b any) string {
	key := c.r.Header.Get("Idempotency-Key")
	valid(len(key) > 0 && len(key) <= 128 && strings.TrimSpace(key) == key)
	c.exec("SELECT pg_advisory_xact_lock(hashtext($1))", c.uid+c.sourceClient+c.r.URL.Path+key)
	var fingerprint, k string
	if exists(c.row("SELECT fingerprint,resource FROM api_creations WHERE actor=$1 AND endpoint=$2 AND operation=$3", c.uid, c.sourceClient+"|"+c.r.URL.Path, key).Scan(&fingerprint, &k)) && fingerprint != digest(encode(b)) {
		fail(409, "idempotency_conflict")
	}
	return k
}
func (c *request) recordCreation(b any, k string) {
	c.exec("INSERT INTO api_creations VALUES($1,$2,$3,$4,$5)", c.uid, c.sourceClient+"|"+c.r.URL.Path, c.r.Header.Get("Idempotency-Key"), digest(encode(b)), k)
	c.status = 201
}
func (c *request) apiFolder(k string) string {
	if k == "" || k == "default" {
		return "default"
	}
	c.folderRole(k, true)
	return k
}
func (c *request) folderInfo(k string) M {
	valid(k != "")
	c.folderRole(k, false)
	var n string
	var parent *string
	found(exists(c.row("SELECT name,parent FROM knowledge_nodes WHERE id=$1", k).Scan(&n, &parent)))
	kind := "folder"
	if k != "default" && parent == nil && c.spaceRoot(k) == "" {
		kind = "knowledge_base"
	}
	return M{"id": k, "name": n, "parent_id": parent, "type": kind}
}
func (c *request) apiFile(k string) *file {
	f := c.file(k, false)
	found(f.role != "" && f.issuer == c.auth.issuer)
	return f
}
func (c *request) documentInfo(f *file) M {
	typ, name := f.kind, f.name
	switch f.kind {
	case "md":
		typ = "markdown"
		name = strings.TrimSuffix(name, filepath.Ext(name))
	case "office":
		typ = map[string]string{".xlsx": "sheet", ".pptx": "slide", ".docx": "word", ".pdf": "pdf", ".vsdx": "diagram"}[filepath.Ext(f.storage)]
		if typ == "sheet" || typ == "slide" {
			name = strings.TrimSuffix(name, filepath.Ext(name))
		}
	}
	m := M{"id": f.id, "title": name, "type": typ, "web_url": c.auth.origin + "/studio/docs/" + f.id}
	if f.administer() {
		m["folder_id"] = f.node
	}
	return m
}

func (c *request) newDocument(b apiDocument, staged *[]string) string {
	b.Folder = c.apiFolder(b.Folder)
	if (len(b.Grants) > 0 || b.Mode == "restricted") && c.inLibrary(b.Folder) {
		c.folderAdmin(b.Folder)
	}
	return c.newDocumentAt(b, staged, "")
}
func (c *request) newDocumentAt(b apiDocument, staged *[]string, node string) string {
	name := title(b.Title, 160)
	c.body = M{"name": name, "node": b.Folder}
	kind := b.Type
	switch kind {
	case "rich":
		c.body["content"] = M{"type": "doc", "content": []any{M{"type": "paragraph"}}}
	case "markdown":
		kind = "md"
		c.body["name"] = withExtension(name, ".md")
		c.body["text"] = ""
	case "sheet", "slide", "word":
		kind = "office"
		template := "grid.xlsx"
		if b.Type == "word" {
			template = "blank.docx"
		}
		if b.Type == "slide" {
			template = "presentation.pptx"
		}
		ext := filepath.Ext(template)
		storage := id() + ext
		const bucket = "127.0.0.1"
		c.r.Header.Set("X-MagicDoc-Office-Client", bucket)
		c.body["name"] = withExtension(name, ext)
		c.body["storageName"] = storage
		data, e := os.ReadFile(filepath.Join(env("STUDIO_TEMPLATE_ROOT", "/srv/studio/templates"), template))
		check(e)
		stageOffice(storage, bytes.NewReader(data), staged)
	default:
		valid(false)
	}
	if b.Content != nil {
		c.initialContent(kind, *b.Content)
	}
	k := str(c.createAt(kind, node)["id"])
	if b.Mode == "restricted" {
		c.exec("INSERT INTO restricted_files SELECT file_key FROM files WHERE id=$1", k)
	}
	if len(b.Grants) > 0 {
		c.modifyGrants(c.file(k, false), b.Grants, true)
	}
	return k
}
func withExtension(name, ext string) string {
	if strings.HasSuffix(strings.ToLower(name), ext) {
		return name
	}
	return name + ext
}

func (c *request) modifyGrants(f *file, ops []apiGrant, initial bool) {
	valid(len(ops) <= 100)
	// Preserve the original creation payload for the idempotency fingerprint.
	ops = append([]apiGrant(nil), ops...)
	prefix := "group:" + c.auth.issuer + "|"
	groups := []string{}
	seen := map[string]bool{}
	for i, g := range ops {
		if initial {
			valid(g.Action == "" || g.Action == "grant")
			ops[i].Action = "grant"
		}
		valid(subjectID.MatchString(g.ID) && (g.Type == "group" || g.Type == "user") && !seen[g.Type+g.ID])
		seen[g.Type+g.ID] = true
		valid(ops[i].Action == "grant" && (g.Role == "viewer" || g.Role == "editor" || g.Role == "admin" && (f.kind != "folder" || g.Type == "user" && c.libraryOwner(f.key))) || ops[i].Action == "revoke" && g.Role == "")
		if g.Type == "group" && ops[i].Action == "grant" {
			allow(c.auth.directory)
			groups = append(groups, g.ID)
		}
	}
	c.verifyGroups(groups)
	for _, g := range groups {
		_, ok := c.verified[prefix+g]
		allow(ok)
	}
	c.applyGrants(f, ops)
}
func (c *request) applyGrants(f *file, ops []apiGrant) {
	prefix := "group:" + c.auth.issuer + "|"
	for _, g := range ops {
		principal := prefix + g.ID
		if g.Type == "user" {
			allow(g.ID != c.identity.Subject)
			if g.Action == "revoke" {
				if !exists(c.row("SELECT user_id FROM oidc_users WHERE issuer=$1 AND subject=$2", c.auth.issuer, g.ID).Scan(&principal)) {
					continue
				}
			} else {
				principal = c.apiUser(g.ID)
			}
		}
		if f.kind == "folder" {
			c.checkFolderGrant(f.key, principal, g.Role)
			if g.Action == "revoke" {
				c.exec("DELETE FROM folder_grants WHERE node=$1 AND principal=$2", f.key, principal)
			} else {
				c.exec("INSERT INTO folder_grants VALUES($1,$2,$3) ON CONFLICT(node,principal) DO UPDATE SET role=excluded.role", f.key, principal, g.Role)
			}
			continue
		}
		allow(principal != f.owner)
		if g.Action == "revoke" {
			c.exec("DELETE FROM file_grants WHERE file_key=$1 AND principal=$2", f.key, principal)
			continue
		}
		c.exec("INSERT INTO file_grants VALUES($1,$2,$3) ON CONFLICT(file_key,principal) DO UPDATE SET role=excluded.role", f.key, principal, g.Role)
		c.exec("DELETE FROM access_requests WHERE file_key=$1 AND user_id=$2", f.key, principal)
	}
}
func (c *request) readGrants(f *file) []apiGrant {
	out := []apiGrant{}
	table := "file_grants"
	col := "file_key"
	if f.kind == "folder" {
		table = "folder_grants"
		col = "node"
	}
	c.each("SELECT g.principal,coalesce(u.subject,''),g.role FROM "+table+" g LEFT JOIN oidc_users u ON u.user_id=g.principal AND u.issuer=$2 WHERE g."+col+"=$1 ORDER BY g.principal", func(r *sql.Rows) {
		var principal string
		g := apiGrant{Type: "user"}
		check(r.Scan(&principal, &g.ID, &g.Role))
		if g.ID == "" {
			var ok bool
			g.Type = "group"
			g.ID, ok = strings.CutPrefix(principal, "group:"+c.auth.issuer+"|")
			if !ok {
				return
			}
		}
		out = append(out, g)
	}, f.key, c.auth.issuer)
	return out
}

func (c *request) apiChecks() M {
	var b struct {
		Checks []struct {
			Type, ID string
			Actions  []string
		}
	}
	c.decodeAPI(&b)
	valid(len(b.Checks) > 0 && len(b.Checks) <= 100)
	var ids, groups []string
	for _, v := range b.Checks {
		valid(v.Type == "document" && docID.MatchString(v.ID) && len(v.Actions) > 0 && len(v.Actions) <= 5)
		ids = append(ids, v.ID)
	}
	if c.auth.directory {
		c.each("SELECT DISTINCT principal FROM effective_grants JOIN file_scope USING(file_key) WHERE id=ANY($1) AND deleted_at IS NULL AND owner_id<>$2 AND principal LIKE 'group:%' UNION SELECT principal FROM space_nodes JOIN files USING(node) WHERE id=ANY($1)", func(r *sql.Rows) {
			var s string
			check(r.Scan(&s))
			if g, ok := strings.CutPrefix(s, "group:"+c.auth.issuer+"|"); ok {
				groups = append(groups, g)
			}
		}, ids, c.uid)
		c.verifyGroups(groups)
	}
	roles := map[string]*file{}
	c.each(`SELECT f.id,coalesce(p.reshare,false),CASE WHEN f.owner_id=$2 THEN 'owner' ELSE coalesce((SELECT min(role) FROM effective_grants g WHERE g.file_key=f.file_key AND principal=ANY($3)),'') END
 FROM file_scope f LEFT JOIN policies p ON p.file_key=f.file_key JOIN oidc_users u ON f.owner_id=u.user_id WHERE f.id=ANY($1) AND f.deleted_at IS NULL AND u.issuer=$4 AND f.node NOT IN (SELECT node FROM hidden_nodes) AND NOT EXISTS(SELECT FROM space_nodes WHERE node=f.node AND NOT(principal=ANY($3)))`, func(r *sql.Rows) {
		f := new(file)
		check(r.Scan(&f.id, &f.Reshare, &f.role))
		roles[f.id] = f
	}, ids, c.uid, c.principals(), c.auth.issuer)
	results := []M{}
	for _, v := range b.Checks {
		f := roles[v.ID]
		if f == nil {
			f = new(file)
		}
		actions := M{}
		for _, a := range v.Actions {
			switch a {
			case "view":
				actions[a] = f.role != ""
			case "edit":
				actions[a] = f.editable()
			case "delete":
				actions[a] = f.canTrash()
			case "manage":
				actions[a] = f.manage()
			case "share":
				actions[a] = f.rights()["share"]
			default:
				valid(false)
			}
		}
		results = append(results, M{"id": v.ID, "allowed": actions})
	}
	return M{"results": results}
}
