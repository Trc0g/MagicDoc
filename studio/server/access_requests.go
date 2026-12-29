package main

import (
	"database/sql"
	"strings"
)

// Keep the inbox and its group lookup aligned with file.canApprove. Only
// effective grants count here, never a link-based upgrade to editor.
const pendingAccessSQL = `WITH pending AS (
 SELECT r.file_key,r.user_id,r.role,r.requested_at,f.name,f.node,f.owner_id,
        f.creator_id=$1 AND p.reshare AND p.requests AS creator_approval
 FROM access_requests r JOIN file_scope f USING(file_key)
 JOIN oidc_users applicant ON applicant.user_id=r.user_id AND applicant.issuer=$2
 JOIN oidc_users holder ON holder.user_id=f.owner_id AND holder.issuer=$2
 LEFT JOIN policies p ON p.file_key=f.file_key
 WHERE f.deleted_at IS NULL AND r.user_id<>$1 AND r.user_id<>f.owner_id
 AND NOT EXISTS(SELECT FROM hidden_nodes h WHERE h.node=f.node)
 ) `

const approvalGrantSQL = `(g.role='admin' OR (r.creator_approval AND g.role='editor'))`

// Check only the current user's membership in potential approval groups,
// including inherited editor groups for the creator, and in gated spaces.
func (c *request) inboxAccess() {
	rows, err := c.db.QueryContext(c.r.Context(), pendingAccessSQL+`
 SELECT g.principal FROM pending r JOIN effective_grants g USING(file_key)
 WHERE r.owner_id<>$1 AND g.principal LIKE 'group:%' AND `+approvalGrantSQL+`
 UNION SELECT s.principal FROM pending JOIN space_nodes s USING(node)`, c.uid, c.auth.issuer)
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

// Re-evaluate approval rights on every read and under the document lock
// when processing an item.
func (c *request) accessRequests() M {
	allow(c.auth != nil && c.uid != "")
	if c.post {
		valid(c.body["requestedAt"] != nil)
		f := c.byKey(stringOf(c.body["key"]), false)
		c.decideAccess(f)
		return M{"ok": true}
	}
	items := []M{}
	var total int64
	c.each(pendingAccessSQL+`SELECT r.file_key,r.name,r.user_id,u.display_name,r.role,r.requested_at,count(*) OVER()
 FROM pending r JOIN workspace_users u ON u.id=r.user_id
 WHERE (r.owner_id=$1 OR EXISTS(SELECT FROM effective_grants g WHERE g.file_key=r.file_key AND g.principal=ANY($3) AND `+approvalGrantSQL+`))
 AND NOT EXISTS(SELECT FROM space_nodes s WHERE s.node=r.node AND NOT(s.principal=ANY($3)))
 ORDER BY r.requested_at DESC,r.file_key,r.user_id LIMIT 100`, func(r *sql.Rows) {
		var key, name, uid, user, role string
		var timestamp int64
		check(r.Scan(&key, &name, &uid, &user, &role, &timestamp, &total))
		items = append(items, M{"key": key, "name": name, "id": uid, "user": user, "role": role, "requestedAt": timestamp})
	}, c.uid, c.auth.issuer, c.principals())
	return M{"total": total, "items": items}
}

func (c *request) decideAccess(f *file) {
	allow(f.canApprove(c.uid))
	b := c.body
	action, uid := stringOf(b["action"]), stringOf(b["id"])
	valid(action == "approve" || action == "reject")
	var stamp int64
	role := str(b["role"])
	if action == "approve" || b["requestedAt"] != nil || !f.administer() {
		stamp = number(b["requestedAt"])
	} else {
		// Older workbench clients rejected a request by applicant ID alone.
		stamp = -1
	}
	if !c.resolveAccess(f, uid, action, role, stamp, "") {
		fail(409, "申请已处理或变更，请刷新后重试")
	}
}

// Both approval paths hold the document lock. Browser actions identify the
// displayed revision, chat choices bind the exact database request ID.
func (c *request) resolveAccess(f *file, uid, action, expectedRole string, stamp int64, generation string) bool {
	if !f.canApprove(c.uid) || uid == c.uid || uid == f.owner || c.auth.issuer != f.issuer {
		return false
	}
	var role, requestID string
	var submitted int64
	if !exists(c.row(`SELECT role,requested_at,request_id FROM access_requests r
 WHERE file_key=$1 AND user_id=$2 AND EXISTS(SELECT FROM oidc_users WHERE issuer=$3 AND user_id=r.user_id)
 FOR UPDATE`, f.key, uid, c.auth.issuer).Scan(&role, &submitted, &requestID)) {
		return false
	}
	if generation != "" {
		if generation != requestID || role != expectedRole {
			return false
		}
	} else if stamp >= 0 && (role != expectedRole || submitted != stamp) {
		return false
	}
	switch action {
	case "approve":
		c.exec(`INSERT INTO file_grants(file_key,principal,role) VALUES($1,$2,$3)
 ON CONFLICT(file_key,principal) DO UPDATE SET role=excluded.role
 WHERE file_grants.role='viewer' AND excluded.role='editor'`, f.key, uid, role)
		c.enqueueChat("approved", f.key, uid, requestID, role, "")
	case "reject":
		c.enqueueChat("rejected", f.key, uid, requestID, role, "")
	default:
		return false
	}
	c.exec("DELETE FROM access_requests WHERE file_key=$1 AND user_id=$2", f.key, uid)
	return true
}

// Direct grants from the sharing dialog or delegated API may also fulfil
// an application. Never claim edit was approved for a view-only grant.
func (c *request) finishGrantedRequest(key, uid, role string) {
	var generation, requested string
	if exists(c.row("DELETE FROM access_requests WHERE file_key=$1 AND user_id=$2 RETURNING request_id,role", key, uid).Scan(&generation, &requested)) {
		if role == "viewer" {
			requested = "viewer"
		}
		c.enqueueChat("approved", key, uid, generation, requested, "")
	}
}
