package main

import "strings"

// Resolve group candidates before taking a document write lock. The actual ACL
// is always read again inside the file transaction with the verified principals.
func (c *request) prepareAccess(path string) {
	if c.auth == nil || c.uid == "" || !c.auth.directory {
		return
	}
	var key string
	switch path {
	case "/personal/access-requests":
		if c.post {
			_, key, _ = strings.Cut(str(c.body["key"]), ":")
			break
		}
		c.inboxAccess()
		return
	case "/personal/state":
		c.listAccess()
		return
	case "/", "/rich/", "/office/", "/knowledge/":
		if !c.post {
			c.listAccess()
		} else if (path == "/rich/" || path == "/") && docID.MatchString(str(c.body["copyFrom"])) {
			c.documentAccess(str(c.body["copyFrom"]))
		}
		return
	default:
		if doc, _, ok := parseAttachmentPath(path); ok {
			key = doc
		} else if doc, ok := parseMentionPath(path); ok {
			key = doc
		} else {
			_, key, _ = strings.Cut(path, "/")
			if strings.HasPrefix(key, "personal/share/") {
				_, key, _ = strings.Cut(key, ":")
			} else if strings.Contains(key, "/") {
				_, key, _ = strings.Cut(key, "/")
			}
		}
	}
	if docID.MatchString(key) {
		c.documentAccess(key)
	}
}

func (c *request) documentAccess(key string) {
	if c.auth == nil || c.uid == "" || !c.auth.directory || c.prepared == key {
		return
	}
	c.prepared = key
	query := c.db.QueryContext
	if c.tx != nil {
		query = c.tx.QueryContext
	}
	rows, err := query(c.r.Context(), `SELECT g.principal FROM file_scope f
 JOIN effective_grants g USING(file_key)
 LEFT JOIN file_grants u ON u.file_key=f.file_key AND u.principal=$2
 WHERE f.id=$1 AND f.owner_id<>$2 AND g.principal LIKE 'group:%'
 AND (u.role IS NULL OR g.role < u.role) UNION SELECT s.principal FROM file_scope f JOIN space_nodes s ON f.node=s.node WHERE f.id=$1`, key, c.uid)
	check(err)
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var principal string
		check(rows.Scan(&principal))
		if id, ok := strings.CutPrefix(principal, "group:"+c.auth.issuer+"|"); ok && id != "" {
			ids = append(ids, id)
		}
	}
	check(rows.Err())
	rows.Close()
	c.verifyGroups(ids)
}

func (c *request) listAccess() {
	if c.auth == nil || c.uid == "" || !c.auth.directory || c.prepared == "*" {
		return
	}
	c.prepared = "*"
	// A directory snapshot can narrow the search but cannot confer access.
	if strings.HasPrefix(c.r.URL.Path, "/openapi/") {
		return
	}
	ids := c.groupIDs()
	if len(ids) == 0 {
		return
	}
	prefix := "group:" + c.auth.issuer + "|"
	candidates := make([]string, 0, len(ids))
	for _, id := range ids {
		candidates = append(candidates, prefix+id)
	}
	query := c.db.QueryContext
	if c.tx != nil {
		query = c.tx.QueryContext
	}
	rows, err := query(c.r.Context(), `SELECT principal FROM effective_grants WHERE principal=ANY($1) UNION SELECT principal FROM folder_access WHERE principal=ANY($1) UNION SELECT principal FROM space_nodes WHERE principal=ANY($1)`, candidates)
	check(err)
	defer rows.Close()
	var granted []string
	for rows.Next() {
		var k string
		check(rows.Scan(&k))
		granted = append(granted, strings.TrimPrefix(k, prefix))
	}
	check(rows.Err())
	rows.Close()
	c.verifyGroups(granted)
}

func (c *request) verifyGroups(ids []string) {
	if len(ids) == 0 {
		return
	}
	keys := make([]checkKey, 0, len(ids))
	for _, id := range ids {
		k := c.identity
		k.Group = id
		keys = append(keys, k)
	}
	if c.verified == nil {
		c.verified = map[string]checkKey{}
	}
	matches := c.groupQueue().lookup(c.r.Context(), c.auth, keys)
	for _, k := range keys {
		if _, ok := matches[k]; !ok {
			if c.identity.TokenID != "" {
				fail(503, "delegation_unavailable")
			}
			// Background messages must distinguish a transient lookup
			// failure from an authoritative "not a member" response.
			c.groupsUnavailable = true
		}
	}
	for k, r := range matches {
		if r.allowed {
			c.verified["group:"+c.auth.issuer+"|"+k.Group] = k
		}
	}
}

// A response or write may have waited on a lock or a remote API. Never commit
// on the strength of an expired lease or one invalidated during the request.
func (c *request) checkAccess() {
	if c.uid == "" || c.auth == nil {
		return
	}
	if !c.liveSession() {
		fail(503, "登录状态已变化，请重试")
	}
	for _, k := range c.verified {
		if !c.groupQueue().current(k) {
			fail(503, "群权限已变化，请重试")
		}
	}
}
func (q *checkQueue) current(k checkKey) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	e := q.entries[k]
	return e != nil && e.allowed && e.fresh(now())
}
