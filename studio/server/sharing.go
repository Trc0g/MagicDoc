package main

import (
	"database/sql"
	"encoding/json"
	"golang.org/x/crypto/bcrypt"
	"os"
	"sort"
	"strings"
	"sync"
)

func (f *file) organization() bool { return f.Scope == "orgView" || f.Scope == "orgEdit" }

func (f *file) active() bool {
	return (f.Expires == 0 || f.Expires > now()) &&
		(f.organization() || f.Scope == "public" && f.token != "" && os.Getenv("STUDIO_PUBLIC_LINKS") != "0")
}
func (c *request) setPolicy(f *file) {
	allow(f.administer())
	var p policy
	valid(json.Unmarshal([]byte(encode(c.body["policy"])), &p) == nil)
	if p.Revision != f.Revision {
		fail(409, "权限已更新，请重新打开分享设置")
	}
	valid(p.Scope == "private" || p.Scope == "orgView" || p.Scope == "orgEdit" || p.Scope == "public" && os.Getenv("STUDIO_PUBLIC_LINKS") != "0")
	for _, level := range []string{p.Copy, p.Download, p.Print} {
		valid(level == "owner" || level == "editor" || level == "viewer")
	}
	p.hash = f.hash
	p.token = f.token
	if p.Scope == "private" {
		p.token = ""
		p.hash = ""
		p.Expires = 0
	} else {
		if p.Expires != 0 && p.Expires <= now() && p.Expires != f.Expires {
			fail(400, "请选择未来的到期时间")
		}
		if p.Scope != "public" {
			p.token = ""
		} else if f.Scope != "public" || p.token == "" || c.body["rotate"] == true {
			p.token = token()
		}
		if !p.Protected {
			p.hash = ""
		} else if pass := str(c.body["password"]); pass != "" {
			if size(pass) < 6 || len(pass) > 72 {
				fail(400, "密码至少 6 个字符，最多 72 字节")
			}
			h, e := bcrypt.GenerateFromPassword([]byte(pass), bcrypt.DefaultCost)
			check(e)
			p.hash = string(h)
		} else if p.hash == "" {
			fail(400, "请设置访问密码")
		}
	}
	// Keep active tickets across unrelated changes such as print restrictions.
	if p.token != f.token || p.Scope != f.Scope || p.hash != f.hash || p.Expires != f.Expires {
		c.exec("DELETE FROM link_visits WHERE file_key=$1", f.key)
	} else {
		c.exec("UPDATE link_visits SET revision=revision+1 WHERE file_key=$1 AND revision=$2", f.key, f.Revision)
	}
	p.Revision++
	c.exec(`INSERT INTO policies(file_key,scope,token,password_hash,expires,reshare,requests,copy_level,download_level,print_level,revision)
 VALUES($1,$2,nullif($3,''),$4,$5,$6,$7,$8,$9,$10,$11)
 ON CONFLICT(file_key) DO UPDATE SET scope=excluded.scope,token=excluded.token,password_hash=excluded.password_hash,expires=excluded.expires,reshare=excluded.reshare,requests=excluded.requests,copy_level=excluded.copy_level,download_level=excluded.download_level,print_level=excluded.print_level,revision=excluded.revision`, f.key, p.Scope, p.token, p.hash, p.Expires, p.Reshare, p.Requests, p.Copy, p.Download, p.Print, p.Revision)
	p.Protected = p.hash != ""
	f.policy = p
}
func (c *request) share(key string) M {
	allow(c.uid != "")
	f := c.byKey(key, false)
	allow(f.role != "")
	b := c.body
	owner := f.administer()
	manager := f.canShare()
	result := M{
		"role": f.role, "targets": []M{}, "manager": manager, "owner": f.ownerName,
		"creator": f.creator, "library": f.library != "", "rights": f.rights(),
		"publicAllowed": os.Getenv("STUDIO_PUBLIC_LINKS") != "0",
		"policy":        M{"scope": f.Scope, "protected": f.Protected, "expires": f.Expires},
	}
	if !manager {
		allow(!c.post)
		if f.Scope == "public" && f.active() {
			result["token"] = f.token
		}
		if f.needsPassword && f.Scope == "orgEdit" {
			result["unlockEdit"] = true
		}
		return result
	}
	var visible map[string]M
	if c.auth.directory {
		c.loadGroups()
		visible = c.contacts()
		result["directory"] = true
		result["usersAvailable"] = visible != nil
		result["groupsAvailable"] = c.groups != nil
		if c.auth.cards {
			ready := false
			optional(func() { ready = c.delegation().Cards })
			result["cards"] = ready
			result["reauthorize"] = !ready
		}
	}
	if c.post {
		switch b["action"] {
		case "notify":
			allow(c.auth.directory && c.auth.cards)
			ids := arr(b["ids"])
			valid(len(ids) == 1)
			uid := stringOf(ids[0])
			var granted bool
			check(c.row("SELECT EXISTS(SELECT 1 FROM file_grants WHERE file_key=$1 AND principal=$2)", key, uid).Scan(&granted))
			allow(granted && uid != c.uid && uid != f.owner)
			c.notify(f, ids, visible, result)
		case "settings":
			c.setPolicy(f)
		case "approve", "reject":
			c.decideAccess(f)
		case "grant", nil:
			ids, role := arr(b["ids"]), str(b["role"])
			valid(len(ids) > 0 && len(ids) <= 100 && (role == "admin" || role == "editor" || role == "viewer" || role == "none"))
			allow(owner || role == "viewer" || role == "editor")
			for i, v := range ids {
				uid := stringOf(v)
				allow(uid != f.owner && uid != c.uid)
				if role == "none" {
					c.exec("DELETE FROM file_grants WHERE file_key=$1 AND principal=$2", key, uid)
					continue
				}
				if strings.HasPrefix(uid, "contact:") {
					m := visible[uid]
					allow(m != nil)
					uid, _ = c.ensureUser(str(m["sub"]), m)
					ids[i] = uid
					allow(uid != f.owner && uid != c.uid)
					visible[uid] = m
					delete(visible, str(v))
				}
				if group, ok := c.groups[uid]; ok {
					allow(group["can_share"] == true)
				} else {
					var ok bool
					check(c.row("SELECT EXISTS(SELECT 1 FROM oidc_users WHERE user_id=$1 AND issuer=$2)", uid, c.auth.issuer).Scan(&ok))
					allow(ok)
					if c.auth.directory && visible[uid] == nil {
						var known bool
						check(c.row("SELECT EXISTS(SELECT FROM file_grants WHERE file_key=$1 AND principal=$2 UNION ALL SELECT FROM access_requests WHERE file_key=$1 AND user_id=$2)", key, uid).Scan(&known))
						allow(owner && known)
					}
				}
				if !owner {
					var existing bool
					check(c.row("SELECT EXISTS(SELECT 1 FROM file_grants WHERE file_key=$1 AND principal=$2)", key, uid).Scan(&existing))
					allow(!existing)
				}
				c.exec("INSERT INTO file_grants VALUES($1,$2,$3) ON CONFLICT(file_key,principal) DO UPDATE SET role=excluded.role WHERE $4", key, uid, role, owner)
				if f.canApprove(c.uid) {
					c.finishGrantedRequest(key, uid, role)
				}
			}
			if b["notify"] == true && role != "none" && c.auth.directory && c.auth.cards {
				c.notify(f, ids, visible, result)
			}
		default:
			valid(false)
		}
	}
	if f.Scope == "public" && f.active() {
		result["token"] = f.token
	}
	if owner {
		if f.node != "default" {
			var restricted bool
			check(c.row("SELECT EXISTS(SELECT FROM restricted_files WHERE file_key=$1)", f.key).Scan(&restricted))
			result["restricted"] = restricted
			if !restricted {
				result["inherited"] = c.inheritedMembers(f.node, true)
			}
		}
		result["policy"] = f.policy
	}
	if f.canApprove(c.uid) && f.issuer == c.auth.issuer {
		pending := []M{}
		c.each(`SELECT r.user_id,u.display_name,r.role,r.requested_at
 FROM access_requests r JOIN workspace_users u ON u.id=r.user_id
 JOIN oidc_users o ON o.user_id=r.user_id AND o.issuer=$2
 WHERE r.file_key=$1 AND r.user_id<>$3 AND r.user_id<>$4 ORDER BY r.requested_at DESC,r.user_id`, func(r *sql.Rows) {
			var uid, n, role string
			var requestedAt int64
			check(r.Scan(&uid, &n, &role, &requestedAt))
			pending = append(pending, M{"id": uid, "name": n, "role": role, "requestedAt": requestedAt})
		}, key, c.auth.issuer, c.uid, f.owner)
		result["pending"] = pending
	}

	targets := []M{}
	c.each(`SELECT u.id,u.display_name,coalesce(p.avatar,''),coalesce(g.role,'') FROM workspace_users u JOIN oidc_users o ON u.id=o.user_id LEFT JOIN profile_photos p ON u.id=p.user_id LEFT JOIN file_grants g ON g.file_key=$1 AND g.principal=u.id WHERE issuer=$2 AND u.id<>$3 AND u.id<>$4 ORDER BY u.display_name,u.id`, func(r *sql.Rows) {
		var uid, n, avatar, role string
		check(r.Scan(&uid, &n, &avatar, &role))
		if c.auth.directory && role == "" {
			return
		}
		canNotify := visible[uid] != nil && visible[uid]["can_notify"] != false
		delete(visible, uid)
		targets = append(targets, M{"canNotify": canNotify, "id": uid, "name": n, "avatar": avatar, "role": role, "type": "direct"})
	}, key, c.auth.issuer, c.uid, f.owner)
	for uid, m := range visible {
		if uid != f.owner && uid != c.uid {
			targets = append(targets, M{"id": uid, "name": m["name"], "avatar": m["avatar"], "type": "direct"})
		}
	}
	groups := map[string]M{}
	for k, v := range c.groups {
		if v["can_share"] == true {
			groups[k] = M{"id": k, "type": "group", "name": v["name"], "canNotify": v["can_notify"] == true}
		}
	}
	c.each("SELECT principal,role FROM file_grants WHERE file_key=$1 AND principal LIKE 'group:%'", func(r *sql.Rows) {
		var uid, role string
		check(r.Scan(&uid, &role))
		if groups[uid] == nil {
			groups[uid] = M{"id": uid, "type": "group", "name": c.groupLabel(uid), "unavailable": true}
		}
		groups[uid]["role"] = role
	}, key)
	for _, g := range groups {
		targets = append(targets, g)
	}
	sort.SliceStable(targets, func(i, j int) bool { return str(targets[i]["name"]) < str(targets[j]["name"]) })
	result["targets"] = targets
	return result
}

var attempts = struct {
	sync.Mutex
	buckets map[string]int
	until   int64
}{buckets: map[string]int{}}

func (c *request) verifyPassword(f *file) {
	attempts.Lock()
	if now() >= attempts.until {
		attempts.until = now() + 60000
		attempts.buckets = map[string]int{}
	}
	key := c.r.Header.Get("X-MagicDoc-Client") + "|" + f.id
	attempts.buckets[key]++
	count := attempts.buckets[key]
	attempts.Unlock()
	if count > 8 {
		fail(429, "尝试次数过多，请一分钟后重试")
	}
	if len(str(c.body["password"])) > 72 || bcrypt.CompareHashAndPassword([]byte(f.hash), []byte(str(c.body["password"]))) != nil {
		fail(403, "访问密码不正确")
	}
}

// Only a public link carries a secret. Organization URLs authorize by
// identity, with a revocable per-document ticket if a password is required.
func (c *request) visit(k string) M {
	valid(c.post && docID.MatchString(k))
	f := c.file(k, false)
	b := c.body
	if b["action"] == "request" || b["action"] == "check" {
		if b["action"] == "check" && f.needsPassword {
			return M{"password": true}
		}
		allow(c.uid != "" && c.auth.issuer == f.issuer && f.Requests && f.owner != "" && f.owner != c.uid)
		var role string
		exists(c.row("SELECT role FROM access_requests WHERE file_key=$1 AND user_id=$2", f.key, c.uid).Scan(&role))
		if b["action"] == "request" {
			role = str(b["role"])
			valid(role == "viewer" || role == "editor")
			allow(!f.editable() && (f.role == "" || role == "editor"))
			var generation string
			if exists(c.row(`INSERT INTO access_requests(file_key,user_id,role,requested_at) VALUES($1,$2,$3,$4)
 ON CONFLICT(file_key,user_id) DO UPDATE SET role=excluded.role,requested_at=GREATEST(excluded.requested_at,access_requests.requested_at+1),request_id=excluded.request_id
 WHERE access_requests.role<>excluded.role RETURNING request_id`, f.key, c.uid, role, now()).Scan(&generation)) {
				c.queueAccessRequest(f, role, generation)
			}
		}
		return M{"requested": role}
	}
	// Old organization URLs may still have a fragment. Treat them like the
	// stable address; an old token never authenticates a user or unlocks it.
	if !f.active() || f.Scope == "public" && f.token != str(b["token"]) {
		fail(410, "分享链接已过期或已关闭")
	}
	if f.organization() {
		if c.uid == "" {
			return M{"login": true}
		}
		allow(c.auth.issuer == f.issuer)
		if !f.needsPassword {
			return M{"ok": true}
		}
	}
	if f.Protected {
		if b["password"] == nil {
			return M{"password": true}
		}
		c.verifyPassword(f)
	}
	ticket := token()
	c.exec("DELETE FROM link_visits WHERE expires<=$1", now())
	c.exec("INSERT INTO link_visits VALUES($1,$2,$3,$4,$5)", digest(ticket), f.key, f.Revision, c.uid, now()+86400000)
	c.setCookie("mdlink-"+k, ticket, 86400)
	return M{"ok": true, "public": f.Scope == "public"}
}
