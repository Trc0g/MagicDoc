package main

import (
	"database/sql"
	"os"
	"strings"
)

func (c *request) catalogNodes() []M {
	nodes := []M{}
	c.each(`SELECT n.id,n.name,n.parent,o.library_id IS NOT NULL,coalesce(author.display_name,''),
 CASE WHEN n.id='default' THEN 'owner' WHEN o.owner_id IS NULL THEN 'legacy' WHEN o.owner_id=$2 THEN 'owner'
 ELSE (SELECT min(role) FROM folder_access WHERE node=n.id AND principal=ANY($1)) END,
 EXISTS(SELECT FROM restricted_nodes WHERE node=n.id),EXISTS(SELECT FROM space_nodes WHERE node=n.id)
 FROM knowledge_nodes n LEFT JOIN folder_scope o ON o.node=n.id LEFT JOIN workspace_users author ON author.id=o.creator_id WHERE o.owner_id IS NULL OR (`+visibleFolder+`) ORDER BY name,id`, func(r *sql.Rows) {
		var k, name, role string
		var parent *string
		var restricted, space, library bool
		var creator string
		check(r.Scan(&k, &name, &parent, &library, &creator, &role, &restricted, &space))
		nodes = append(nodes, M{"id": k, "name": name, "parent": parent, "role": role, "library": library, "creator": creator, "restricted": restricted, "space": space})
	}, c.principals(), c.uid)
	return nodes
}

func (c *request) manageNode(k, action string) M {
	allow(c.auth != nil && c.uid != "" && k != "default")
	c.folderAdmin(k)
	role := c.folderRole(k, false)
	allow((role == "owner" || role == "admin") && c.spaceRoot(k) == "")
	if action == "delete" || action == "transfer" || action == "relocate" {
		c.protectRoot(k)
	}
	if action == "transfer" {
		c.requireTransferable(k, true)
	}
	switch action {
	case "rename":
		c.exec("UPDATE knowledge_nodes SET name=$1 WHERE id=$2", title(str(c.body["name"]), 100), k)
		return c.folderInfo(k)
	case "delete":
		if c.exec("DELETE FROM knowledge_nodes WHERE id=$1 AND NOT EXISTS(SELECT FROM files WHERE node=$1) AND NOT EXISTS(SELECT FROM knowledge_nodes WHERE parent=$1)", k) == 0 {
			fail(409, "只能删除空目录，请先移出文件和子目录")
		}
	case "relocate":

		var parent any
		if c.body["parent"] != nil {
			target := stringOf(c.body["parent"])
			valid(target != "")
			c.apiFolder(target)
			c.compatibleMove(k, target)
			var cycle bool
			check(c.row("SELECT EXISTS(SELECT FROM folder_tree WHERE node=$1 AND ancestor=$2)", target, k).Scan(&cycle))
			valid(!cycle)
			parent = target
		} else {
			valid(c.body["promote"] == true)
		}
		c.detachLibraryTree(k, parent)
		c.exec("UPDATE knowledge_nodes SET parent=$1 WHERE id=$2", parent, k)
	case "permissions", "grant", "transfer", "inherit":
		return c.folderMembers(k, action)
	default:
		valid(false)
	}
	return M{"ok": true}
}

func (c *request) checkFolderGrant(k, uid, role string) {
	var owner string
	var admin bool
	check(c.row("SELECT owner_id,EXISTS(SELECT FROM folder_grants WHERE node=$1 AND principal=$2 AND role='admin') FROM folder_scope WHERE node=$1", k, uid).Scan(&owner, &admin))
	allow(uid != owner)
	if role == "admin" || admin {
		allow(!strings.HasPrefix(uid, "group:") && c.libraryOwner(k))
	}
}

func (c *request) folderMembers(k, action string) M {
	contacts := map[string]M{}
	if c.auth.directory {
		contacts = c.contacts()
		c.loadGroups()
	} else {
		c.each("SELECT user_id,display_name FROM oidc_users JOIN workspace_users ON user_id=id WHERE issuer=$1", func(r *sql.Rows) { var uid, name string; check(r.Scan(&uid, &name)); contacts[uid] = M{"name": name} }, c.auth.issuer)
	}
	people := map[string]M{}
	for uid, v := range contacts {
		if uid != c.uid {
			people[uid] = M{"name": v["name"], "type": "user"}
		}
	}
	for uid, v := range c.groups {
		if v["can_share"] == true {
			people[uid] = M{"name": v["name"], "type": "group"}
		}
	}
	if action == "inherit" {
		mode := str(c.body["mode"])
		valid(mode == "inherit" || mode == "restricted")
		if mode == "restricted" {
			c.exec("INSERT INTO restricted_nodes VALUES($1) ON CONFLICT DO NOTHING", k)
		} else {
			c.exec("DELETE FROM restricted_nodes WHERE node=$1", k)
		}
	}
	if action == "grant" || action == "transfer" {
		uid := str(c.body["principal"])
		role := str(c.body["role"])
		valid(uid != "" && uid != c.uid)
		if action == "grant" && role == "none" {
			c.checkFolderGrant(k, uid, role)
			c.exec("DELETE FROM folder_grants WHERE node=$1 AND principal=$2", k, uid)
		} else {
			allow(people[uid] != nil)
			if strings.HasPrefix(uid, "contact:") {
				m := contacts[uid]
				uid, _ = c.ensureUser(str(m["sub"]), m)
			}
			allow(uid != c.uid)
			if action == "transfer" {
				allow(!strings.HasPrefix(uid, "group:"))
				c.exec("UPDATE folder_owners SET owner_id=$1 WHERE node=$2", uid, k)
				c.exec("DELETE FROM folder_grants WHERE node=$1 AND principal=$2", k, uid)
				return M{"ok": true}
			}
			valid(role == "editor" || role == "viewer" || role == "admin")
			c.checkFolderGrant(k, uid, role)
			c.exec("INSERT INTO folder_grants VALUES($1,$2,$3) ON CONFLICT(node,principal) DO UPDATE SET role=excluded.role", k, uid, role)
		}
	}
	if action != "permissions" {
		return M{"ok": true}
	}
	grants := []M{}
	c.each(`SELECT principal,role,coalesce(display_name,'') FROM folder_grants LEFT JOIN workspace_users ON principal=id WHERE node=$1 ORDER BY role,display_name,principal`, func(r *sql.Rows) {
		var uid, role, name string
		check(r.Scan(&uid, &role, &name))
		if people[uid] != nil {
			name = str(people[uid]["name"])
		}
		if name == "" {
			name = c.groupLabel(uid)
		}
		grants = append(grants, M{"available": people[uid] != nil, "id": uid, "name": name, "role": role})
	}, k)
	var restricted bool
	check(c.row("SELECT EXISTS(SELECT FROM restricted_nodes WHERE node=$1)", k).Scan(&restricted))
	var ownerID, ownerName string
	check(c.row("SELECT owner_id,display_name FROM folder_scope JOIN workspace_users ON owner_id=id WHERE node=$1", k).Scan(&ownerID, &ownerName))
	delete(people, ownerID)
	var library bool
	check(c.row("SELECT EXISTS(SELECT FROM folder_tree t JOIN knowledge_roots r ON r.node=t.ancestor WHERE t.node=$1)", k).Scan(&library))
	return M{"library": library, "owner": M{"id": ownerID, "name": ownerName}, "canAppoint": c.libraryOwner(k), "inherited": c.inheritedMembers(k, false), "people": people, "grants": grants, "restricted": restricted, "unavailable": contacts == nil || c.auth.directory && c.groups == nil}
}

// Show only sources the caller manages. Do not expose collaborators of hidden parents.
func (c *request) inheritedMembers(node string, includeNode bool) []M {
	out := []M{}
	c.each(`SELECT n.name,g.principal,g.role,coalesce(u.display_name,'')
 FROM folder_tree t JOIN knowledge_nodes n ON n.id=t.ancestor
 JOIN folder_scope o ON o.node=n.id JOIN folder_grants g ON g.node=n.id
 LEFT JOIN workspace_users u ON u.id=g.principal
 WHERE t.node=$1 AND t.inherit AND ($2 OR t.node<>t.ancestor) AND g.role<>'admin' AND (o.owner_id=$3 OR EXISTS(SELECT FROM folder_access a WHERE a.node=n.id AND a.principal=$3 AND a.role='admin'))
 ORDER BY n.name,g.principal`, func(r *sql.Rows) {
		var source, uid, role, name string
		check(r.Scan(&source, &uid, &role, &name))
		if name == "" {
			name = c.groupLabel(uid)
		}
		out = append(out, M{"id": uid, "source": source, "name": name, "role": role})
	}, node, includeNode, c.uid)
	return out
}

func (c *request) groupLabel(uid string) string {
	if name := str(c.groups[uid]["name"]); name != "" {
		return name
	}
	_, key, _ := strings.Cut(uid, "|")
	if key != "" {
		for _, entry := range strings.Split(os.Getenv("MAGICDOC_GROUP_LABELS"), ",") {
			if k, v, ok := strings.Cut(entry, "="); ok && k == key {
				return v
			}
		}
		return "群聊 · " + key[:min(len(key), 8)]
	}
	return "已授权成员"
}
