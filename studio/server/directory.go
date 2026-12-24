package main

import (
	"database/sql"
	"net/url"
	"strings"
	"sync"
)

// Cache only a short-lived group snapshot. Credentials always come from PostgreSQL.
type directorySession struct {
	sync.Mutex
	lastUse  int64 // protected by provider.mu
	checked  int64
	idsUntil int64
	ids      []string
	groups   map[string]M
}

func (p *provider) forget(k string) {
	if p.sender != nil {
		p.sender.purge(k)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	delete(p.groupCache, k)
}
func (c *request) directoryEntry() *directorySession {
	p := c.auth
	p.mu.Lock()
	defer p.mu.Unlock()
	t := now()
	if t >= p.nextDirectoryGC {
		for k, v := range p.groupCache {
			if t-v.lastUse >= 5000 {
				delete(p.groupCache, k)
			}
		}
		p.nextDirectoryGC = t + 5000
	}
	if p.groupCache == nil {
		p.groupCache = map[string]*directorySession{}
	}
	if p.groupCache[c.session] == nil {
		p.groupCache[c.session] = new(directorySession)
	}
	p.groupCache[c.session].lastUse = t
	return p.groupCache[c.session]
}
func (c *request) pages(kind string) []M {
	bearer := c.bearer()
	items := []M{}
	cursor := ""
	for i := 0; i < 50; i++ {
		path := "/integrations/v1/" + kind + "?cursor=" + url.QueryEscape(cursor)
		if kind == "groupIDs" {
			path = "/integrations/v1/groups?fields=id,member&cursor=" + url.QueryEscape(cursor)
		}
		v := c.auth.call(path, bearer, nil)
		list := v["items"]
		if list == nil {
			list = v[kind]
		}
		for _, a := range arr(list) {
			m := obj(a)
			if m["active"] != false && (kind == "groupIDs" || str(m["name"]) != "") {
				items = append(items, m)
			}
		}
		cursor = str(v["next_cursor"])
		if cursor == "" {
			return items
		}
	}
	fail(503, "通讯录分页异常")
	return nil
}

// Directory failure must never reuse stale memberships or prevent direct grants.
func optional(fn func()) (ok bool) {
	defer func() {
		if recover() != nil {
			ok = false
		}
	}()
	fn()
	return true
}
func (c *request) loadGroups() {
	optional(func() {
		s := c.directoryEntry()
		s.Lock()
		defer s.Unlock()
		if s.checked <= now() {
			end := now() + 5000
			s.groups = nil
			s.checked = end
			groups := map[string]M{}
			for _, m := range c.pages("groups") {
				if k := str(m["id"]); k != "" && m["member"] == true {
					groups["group:"+c.auth.issuer+"|"+k] = m
				}
			}
			s.groups = groups
			s.checked = end
		}
		if s.checked > now() {
			c.groups = s.groups
		}
	})
}

// Keep directory results scoped to the current caller. Create a local identity
// only when the owner actually grants access to a new contact.
func (c *request) contactItems() ([]M, bool) {
	var items []M
	if !optional(func() { items = c.pages("users") }) {
		return nil, false
	}
	return items, true
}

func (c *request) mapContacts(items []M) map[string]M {
	existing := map[string]string{}
	c.each("SELECT subject,user_id FROM oidc_users WHERE issuer=$1", func(r *sql.Rows) {
		var sub, uid string
		check(r.Scan(&sub, &uid))
		existing[sub] = uid
	}, c.auth.issuer)
	visible := map[string]M{}
	for _, m := range items {
		sub := str(m["sub"])
		if sub == "" {
			sub = str(m["id"])
		}
		if sub == "" || m["can_share"] == false {
			continue
		}
		uid := existing[sub]
		if uid == "" {
			uid = "contact:" + digest(sub)
		}
		avatar := str(m["avatar"])
		if avatar == "" {
			avatar = str(m["picture"])
		}
		if !strings.HasPrefix(avatar, "https://") {
			avatar = ""
		}
		visible[uid] = M{"sub": sub, "name": m["name"], "avatar": avatar, "can_notify": m["can_notify"]}
	}
	return visible
}

func (c *request) contacts() map[string]M {
	items, ok := c.contactItems()
	if !ok {
		return nil
	}
	return c.mapContacts(items)
}
func (c *request) groupIDs() (ids []string) {
	optional(func() {
		s := c.directoryEntry()
		s.Lock()
		defer s.Unlock()
		if s.idsUntil <= now() {
			s.ids = nil
			s.idsUntil = now() + 5000
			items := c.pages("groupIDs")
			for _, m := range items {
				if id := str(m["id"]); id != "" && m["member"] == true {
					s.ids = append(s.ids, id)
				}
			}
		}
		ids = s.ids
	})
	return
}
