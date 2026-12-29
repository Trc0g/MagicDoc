package main

import (
	"encoding/json"
	"path/filepath"
)

func (c *request) moreAPI(d *delegated, p []string, out **exportData) M {
	method := c.r.Method
	switch p[0] {
	case "tasks":
		return c.taskAPI(d, p, out)
	case "spaces":
		return c.spaceAPI(d, p)
	case "folders":
		if len(p) == 3 && p[2] == "path" && method == "GET" {
			d.need("folders.read")
			return c.folderPath(p[1])
		}
		if len(p) == 3 && p[2] == "copy" && method == "POST" {
			return c.copyFolder(d, p[1])
		}
		return c.folderChange(d, p)
	case "resources":
		found(len(p) == 4)
		switch p[3] {
		case "permissions":
			return c.permissionsAPI(d, p[1], p[2])
		case "policy":
			found(p[1] == "document")
			return c.policyAPI(d, p[2], false)
		}
	case "documents":
		if len(p) == 1 && method == "GET" {
			d.need("documents.read")
			return c.documentPage("", M{})
		}
		if len(p) >= 3 && (p[2] == "word" || p[2] == "slides" || p[2] == "sheets") {
			return c.officeAPI(d, p)
		}
		if len(p) >= 4 && p[2] == "content" {
			d.need("content.write")
			if len(p) == 4 && method == "POST" && (p[3] == "append" || p[3] == "insert") {
				return c.apiContent(c.apiFile(p[1]), p[3])
			}
			if len(p) == 5 && method == "PATCH" && p[3] == "sections" {
				return c.apiContent(c.apiFile(p[1]), "sections/"+p[4])
			}
			fail(404, "not_found")
		}
		found(len(p) == 2 || len(p) == 3)
		k := p[1]
		op := method
		if len(p) == 3 {
			op += " " + p[2]
		}
		switch op {
		case "GET link", "PUT link", "DELETE link":
			return c.policyAPI(d, k, true)
		case "GET content", "PUT content":
			if c.post {
				d.need("content.write")
			} else {
				d.need("content.read")
			}
			return c.apiContent(c.apiFile(k), "")
		case "POST export":
			d.need("documents.export")
			f := c.apiFile(k)
			allow(f.perm(f.Download))
			if target := c.r.URL.Query().Get("format"); target != "" {
				if c.r.URL.Query().Get("async") == "true" {
					return c.enqueue("export", k, target)
				}
				*out = c.converted(f, target)
				return nil
			}
			*out = c.originalExport(f)
			return nil
		case "POST copy":
			d.need("documents.create")
			d.need("documents.read")
			return c.copyDocument(c.apiFile(k))
		case "DELETE", "POST restore":
			d.need("documents.delete")
			restore := op == "POST restore"
			f := c.file(k, restore)
			allow(f.issuer == c.auth.issuer && (f.administer() || !restore && f.canTrash()))
			valid(restore == (f.deleted > 0))
			action := "trash-file"
			if restore {
				action = "restore-file"
			}
			c.body = M{"action": action, "key": f.key}
			return c.knowledge()
		case "PATCH", "POST move":
			d.need("documents.write")
			f := c.apiFile(k)
			allow(f.administer())
			if op == "PATCH" {
				var b struct{ Title string }
				c.decodeAPI(&b)
				n := title(b.Title, 160)
				if f.kind != "rich" {
					n = withExtension(n, filepath.Ext(f.name))
				}
				c.rename(f, n)
			} else {
				d.need("permissions.write")
				allow(f.canMove())
				var b struct {
					Folder string `json:"folder_id"`
				}
				c.decodeAPI(&b)
				valid(b.Folder != "")
				to := c.apiFolder(b.Folder)
				c.compatibleMove(f.node, to)
				c.moveFileTo(f, to)
				f.node = to
			}
			return c.documentInfo(f)
		}
	}
	fail(404, "not_found")
	return nil
}

func (c *request) permissionsAPI(d *delegated, kind, k string) M {
	found(c.r.Method == "GET" || c.r.Method == "PATCH")
	if c.post {
		d.need("permissions.write")
	} else {
		d.need("permissions.read")
	}
	var f *file
	restriction := "restricted_files"
	col := "file_key"
	switch kind {
	case "document":
		f = c.apiFile(k)
		allow(f.administer())
	case "folder", "space":
		valid(k != "default" && (kind == "space") == (c.spaceRoot(k) == k))
		role := c.folderRole(k, false)
		allow(role == "owner" || role == "admin")
		if c.post {
			c.folderAdmin(k)
		}
		restriction = "restricted_nodes"
		col = "node"
		f = &file{kind: "folder", key: k}
	default:
		valid(false)
	}
	var restricted bool
	check(c.row("SELECT EXISTS(SELECT FROM "+restriction+" WHERE "+col+"=$1)", f.key).Scan(&restricted))
	if !c.post {
		mode := "inherit"
		if restricted {
			mode = "restricted"
		}
		return M{"grants": c.readGrants(f), "permission_mode": mode}
	}
	var b struct {
		Operations []apiGrant
		Mode       string `json:"permission_mode"`
	}
	c.decodeAPI(&b)
	valid(len(b.Operations) > 0 || b.Mode != "")
	if b.Mode != "" {
		valid(kind != "space" && (b.Mode == "restricted" || b.Mode == "inherit"))
		if b.Mode == "restricted" {
			c.exec("INSERT INTO "+restriction+" VALUES($1) ON CONFLICT DO NOTHING", f.key)
		} else {
			c.exec("DELETE FROM "+restriction+" WHERE "+col+"=$1", f.key)
		}
	}
	c.modifyGrants(f, b.Operations, false)
	return M{"updated": len(b.Operations)}
}
func (c *request) policyAPI(d *delegated, k string, link bool) M {
	scope := "permissions"
	if link {
		scope = "links"
	}
	if c.post {
		d.need(scope + ".write")
	} else {
		d.need(scope + ".read")
	}
	f := c.apiFile(k)
	allow(f.administer())
	if c.post {
		p := f.policy
		var b struct {
			Revision              *int64
			Scope                 *string
			Expires               *int64
			Password              *string
			Rotate                bool
			Copy, Download, Print *string
			Reshare, Requests     *bool
		}
		if c.r.Method == "DELETE" && link {
			p.Scope = "private"
		} else {
			valid(link && c.r.Method == "PUT" || !link && c.r.Method == "PATCH")
			c.decodeAPI(&b)
			valid(b.Revision != nil)
			p.Revision = *b.Revision
			if link {
				valid(b.Scope != nil && b.Copy == nil && b.Print == nil && b.Download == nil && b.Reshare == nil && b.Requests == nil)
				p.Scope = *b.Scope
				if b.Expires != nil {
					p.Expires = *b.Expires
				}
				if b.Password != nil {
					p.Protected = *b.Password != ""
				}
			} else {
				valid(b.Scope == nil && b.Expires == nil && b.Password == nil && !b.Rotate)
				if b.Copy != nil {
					p.Copy = *b.Copy
				}
				if b.Download != nil {
					p.Download = *b.Download
				}
				if b.Print != nil {
					p.Print = *b.Print
				}
				if b.Reshare != nil {
					p.Reshare = *b.Reshare
				}
				if b.Requests != nil {
					p.Requests = *b.Requests
				}
			}
		}
		var data M
		check(json.Unmarshal([]byte(encode(p)), &data))
		// Older clients send rotate for every scope. Only public URLs have a secret.
		c.body = M{"policy": data, "rotate": p.Scope == "public" && b.Rotate}
		if b.Password != nil {
			c.body["password"] = *b.Password
		}
		c.setPolicy(f)
	}
	if link {
		m := M{"revision": f.Revision, "scope": f.Scope, "protected": f.Protected, "expires": f.Expires}
		if f.active() {
			url := c.auth.origin + "/studio/docs/" + f.id
			if f.Scope == "public" {
				url += "#share=" + f.token
			}
			m["url"] = url
		}
		return m
	}
	return M{"revision": f.Revision, "copy": f.Copy, "print": f.Print, "download": f.Download, "reshare": f.Reshare, "requests": f.Requests}
}

func (c *request) originalExport(f *file) *exportData {
	e := &exportData{name: f.name}
	if f.kind == "office" {
		e.reader = c.officeReader(f)
	} else {
		e.data = []byte(c.content(f))
		if f.kind == "rich" {
			e.name += ".json"
		}
	}
	return e
}
