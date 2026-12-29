package main

import (
	"database/sql"
	"encoding/json"
	"regexp"
	"sort"
	"strings"
)

var mentionPathRE = regexp.MustCompile(`^/rich/([a-f0-9]{32})/mentions(/access)?$`)

func parseMentionPath(path string) (string, bool) {
	m := mentionPathRE.FindStringSubmatch(path)
	if m == nil {
		return "", false
	}
	return m[1], true
}

func (c *request) checkMentionDoc(doc string) *file {
	f := c.file(doc, false)
	found(f.kind == "rich")
	allow(f.editable())
	return f
}

func (c *request) handleMentions(path, doc string) M {
	allow(c.auth != nil && c.uid != "")
	// Use a distinct route so a notification request can never be inferred
	// from a permission check, even with mixed frontend and backend versions.
	accessOnly := strings.HasSuffix(path, "/access")
	valid(!accessOnly || c.post)
	var rawIDs []string
	if c.post {
		allow(accessOnly || c.chat != nil || c.auth.directory && c.auth.cards)
		list := arr(c.body["ids"])
		valid(len(list) > 0 && len(list) <= 20)
		valid(!accessOnly || len(list) == 1)
		if v, ok := c.body["grantRole"]; ok {
			valid((accessOnly || c.chat != nil) && len(list) == 1 && (v == "viewer" || v == "editor"))
		}
		rawIDs = make([]string, 0, len(list))
		for _, v := range list {
			uid := stringOf(v)
			valid(uid != "" && len(uid) <= 128)
			rawIDs = append(rawIDs, uid)
		}
	}

	result := M{"directory": c.auth.directory, "cards": false, "reauthorize": false}
	if c.chat != nil {
		result["cards"], result["app"] = true, true
	}
	prevSyncRead := c.syncRead
	var dirItems []M
	var dirOK bool
	if c.auth.directory {
		// Phase 1: verify edit access in a short read-only tx (no FOR UPDATE row lock)
		// before making any external directory HTTP requests.
		c.prepareAccess(path)
		c.syncRead = true
		c.begin()
		c.checkMentionDoc(doc)
		c.checkAccess()
		c.commit()
		c.syncRead = prevSyncRead

		// Phase 2: fetch external directory & delegation status completely outside any
		// DB transaction or row lock so slow upstream responses never block doc saves.
		dirItems, dirOK = c.contactItems()
		result["usersAvailable"] = dirOK
		if !accessOnly && c.chat == nil && c.auth.cards {
			ready := false
			optional(func() { ready = c.delegation().Cards })
			result["cards"] = ready
			result["reauthorize"] = !ready
		}
		c.prepared = ""
		c.verified = nil
	}

	// Phase 3: (re-)verify document edit permission right before sending notifications
	// or returning candidates, then release the tx before calling c.after().
	c.prepareAccess(path)
	appSend := c.chat != nil && c.post && !accessOnly
	c.syncRead = !appSend && c.body["grantRole"] == nil
	c.begin()
	// Do not lock the document while checking the recipient's memberships.
	c.syncRead = true
	f := c.checkMentionDoc(doc)
	var visible map[string]M
	if dirOK {
		visible = c.mapContacts(dirItems)
	}

	if accessOnly || appSend {
		if c.body["grantRole"] != nil {
			c.actor()
		}
		c.processMentions(f, rawIDs, visible, result, appSend)
		c.checkAccess()
		c.commit()
		c.syncRead = prevSyncRead
		return result
	}
	if c.post {
		ids := make([]any, 0, len(rawIDs))
		for _, uid := range rawIDs {
			if uid == c.uid {
				continue
			}
			uid = currentMentionID(uid, visible)
			ids = append(ids, uid)
		}
		if len(ids) == 0 {
			result["sent"] = 0
		} else {
			c.notify(f, ids, visible, result)
		}
		c.checkAccess()
		c.commit()
		c.syncRead = prevSyncRead
		if c.after != nil {
			c.after()
		}
		return result
	}

	result["canGrant"] = f.canShare()
	users := []M{}
	seen := map[string]bool{}
	cardsReady := result["cards"] == true
	if c.auth.directory && visible != nil {
		for uid, m := range visible {
			seen[uid] = true
			self := uid == c.uid
			entry := M{
				"id":        uid,
				"name":      m["name"],
				"avatar":    m["avatar"],
				"self":      self,
				"canNotify": !self && cardsReady && m["can_notify"] != false,
			}
			if sub := str(m["sub"]); sub != "" {
				cid := "contact:" + digest(sub)
				if cid != uid {
					entry["contactId"] = cid
				}
			}
			users = append(users, entry)
		}
	} else {
		c.each(`SELECT u.id,u.display_name,coalesce(p.avatar,'') FROM workspace_users u JOIN oidc_users o ON u.id=o.user_id LEFT JOIN profile_photos p ON u.id=p.user_id WHERE o.issuer=$1 ORDER BY u.display_name,u.id`, func(r *sql.Rows) {
			var uid, name, avatar string
			check(r.Scan(&uid, &name, &avatar))
			if seen[uid] {
				return
			}
			seen[uid] = true
			users = append(users, M{
				"id":        uid,
				"name":      name,
				"avatar":    avatar,
				"self":      uid == c.uid,
				"canNotify": c.chat != nil && !c.auth.directory && uid != c.uid,
			})
		}, c.auth.issuer)
	}
	c.checkAccess()
	c.commit()
	c.syncRead = prevSyncRead
	sort.Slice(users, func(i, j int) bool {
		si, sj := users[i]["self"] == true, users[j]["self"] == true
		if si != sj {
			return !si
		}
		ni, nj := strings.ToLower(str(users[i]["name"])), strings.ToLower(str(users[j]["name"]))
		if ni != nj {
			return ni < nj
		}
		return str(users[i]["id"]) < str(users[j]["id"])
	})
	result["users"] = users
	return result
}

// The editor asks for a notification only after saving its selection. Read
// the actual mention and anchor from the committed document, never a snippet,
// display name or URL supplied by the notification request.
type savedMention struct {
	target, block, occurrence string
}

func (c *request) savedMentions(doc string) []savedMention {
	var content []byte
	if !exists(c.row("SELECT content FROM files WHERE id=$1 AND kind='rich' AND deleted_at IS NULL", doc).Scan(&content)) {
		return nil
	}
	type node struct {
		Type    string
		Attrs   M
		Content []node
	}
	var root node
	if json.Unmarshal(content, &root) != nil || root.Type != "doc" {
		return nil
	}
	var list []savedMention
	var walk func(node, string)
	walk = func(n node, anchor string) {
		if n.Type == "mention" {
			key := str(n.Attrs["mentionKey"])
			if !chatBlockID.MatchString(key) {
				// Mentions created before the app integration have no key.
				key = "legacy:" + anchor
			}
			list = append(list, savedMention{str(n.Attrs["id"]), anchor, key})
			return
		}
		if blockID := str(n.Attrs["blockId"]); chatBlockID.MatchString(blockID) {
			anchor = blockID
		}
		for _, child := range n.Content {
			walk(child, anchor)
		}
	}
	walk(root, "")
	return list
}

func matchMention(list []savedMention, uid, contact, occurrence string) (savedMention, bool) {
	for _, m := range list {
		if m.target != "" && (m.target == uid || m.target == contact) && (occurrence == "" || occurrence == m.occurrence) {
			return m, true
		}
	}
	return savedMention{}, false
}

// A delayed send must not revive a deleted mention. A mention made before
// the recipient first logged in may still contain the directory contact ID.
func (c *request) chatMentionExists(doc, uid, occurrence string) bool {
	var sub string
	if occurrence == "" || !exists(c.row("SELECT subject FROM oidc_users WHERE issuer=$1 AND user_id=$2", c.auth.issuer, uid).Scan(&sub)) {
		return false
	}
	_, ok := matchMention(c.savedMentions(doc), uid, "contact:"+digest(sub), occurrence)
	return ok
}

// Contacts receive local user IDs when granted access or first signing in.
func currentMentionID(uid string, visible map[string]M) string {
	if visible[uid] == nil && strings.HasPrefix(uid, "contact:") {
		for id, user := range visible {
			if "contact:"+digest(str(user["sub"])) == uid {
				return id
			}
		}
	}
	return uid
}

func (c *request) processMentions(f *file, ids []string, visible map[string]M, result M, send bool) {
	key := str(c.body["occurrence"])
	valid(c.body["occurrence"] == nil || len(ids) == 1 && chatBlockID.MatchString(key))
	if !send && !f.canShare() {
		result["notificationError"] = "access_required"
		result["canGrant"] = false
		return
	}
	if c.auth.directory && visible == nil {
		result["notificationError"] = "access_unverified"
		return
	}
	list := c.savedMentions(f.id)
	type target struct {
		mention savedMention
		reader  *request
		contact string
	}
	targets := map[string]target{}
	reason := "target_unavailable"
	for _, uid := range ids {
		var sub string
		if c.auth.directory {
			uid = currentMentionID(uid, visible)
			user := visible[uid]
			if user == nil || send && user["can_notify"] == false {
				continue
			}
			sub = str(user["sub"])
		} else if !exists(c.row("SELECT subject FROM oidc_users WHERE issuer=$1 AND user_id=$2", c.auth.issuer, uid).Scan(&sub)) {
			continue
		}
		if uid == c.uid {
			continue
		}
		contact := "contact:" + digest(sub)
		m, ok := matchMention(list, uid, contact, key)
		if !ok {
			reason = "mention_missing"
			continue
		}
		// Check memberships outside the document lock. A directory-only
		// contact has no local grants. Don't create an account on a prompt.
		var reader *request
		if strings.HasPrefix(uid, "contact:") {
			reader = &request{app: c.app, tx: c.tx, r: c.r, uid: uid}
		} else {
			reader = c.chatRecipient(f.id, uid)
		}
		if reader != nil {
			targets[uid] = target{m, reader, contact}
		}
	}
	if len(targets) == 0 {
		result["notificationError"] = reason
		return
	}

	// A probe is read-only. Confirmations recheck the saved occurrence and
	// permissions under the same lock as document and sharing changes.
	current := f
	if send || c.body["grantRole"] != nil {
		c.exec("SELECT id FROM files WHERE id=$1 FOR UPDATE", f.id)
		current = c.checkMentionDoc(f.id)
	}
	if current.version != f.version {
		list = c.savedMentions(f.id)
	}
	queued, duplicate := 0, 0
	for uid, target := range targets {
		m := target.mention
		if current.version != f.version {
			var ok bool
			if m, ok = matchMention(list, m.target, "", m.occurrence); !ok {
				reason = "mention_missing"
				continue
			}
		}
		reader := target.reader
		access := reader.chatAccess(f.id)
		if access == nil {
			// The recipient may be outside a required space. A file
			// grant alone would never satisfy that gate.
			reason = "access_unverified"
			continue
		}
		role := ""
		if access.role == "" {
			if c.chat != nil && len(ids) == 1 && exists(c.row(`SELECT 1 FROM chat_outbox
 WHERE issuer=$1 AND app_id=$2 AND kind='mention' AND file_key=$3 AND recipient=$4 AND occurrence=$5`,
				c.auth.issuer, c.chat.id, current.key, uid, m.occurrence).Scan(new(int))) {
				reason = "mention_already_sent"
				continue
			}
			if len(ids) == 1 && exists(c.row(`SELECT 1 FROM mention_grants
 WHERE file_key=$1 AND recipient=$2 AND occurrence=$3`, current.key, target.contact, m.occurrence).Scan(new(int))) {
				reason = "mention_grant_revoked"
				continue
			}
			if reader.groupsUnavailable || reader.unverifiedMentionGroups(current.key) {
				reason = "access_unverified"
				continue
			}
			canGrant := current.canShare()
			role = str(c.body["grantRole"])
			if role == "" || !canGrant {
				reason = "access_required"
				if len(ids) == 1 {
					result["canGrant"] = canGrant
				}
				continue
			}
		}
		// Consume a confirmation even if a concurrent grant already gave
		// access. A replay after revocation must never restore permissions.
		// The directory alias remains stable across the first sign-in.
		if c.body["grantRole"] != nil && current.canShare() {
			c.exec("INSERT INTO mention_grants(file_key,recipient,occurrence) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
				current.key, target.contact, m.occurrence)
		}
		if !send && role == "" {
			result["hasAccess"] = true
			return
		}
		if strings.HasPrefix(uid, "contact:") {
			member := visible[uid]
			uid, _ = c.ensureUser(str(member["sub"]), member)
		}
		if uid == c.uid {
			continue
		}
		if send {
			if !c.enqueueMention(current, uid, m.block, m.occurrence) {
				duplicate++
				continue
			}
			queued++
		}
		// A concurrent invitation must never be upgraded or downgraded.
		if role != "" && uid != current.owner && c.exec("INSERT INTO file_grants(file_key,principal,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", current.key, uid, role) == 1 {
			result["granted"] = role
			if current.canApprove(c.uid) {
				if send {
					c.finishGrantedRequest(current.key, uid, role)
				} else {
					c.exec("DELETE FROM access_requests WHERE file_key=$1 AND user_id=$2 AND (role='viewer' OR role=$3)", current.key, uid, role)
				}
			}
		}
		if !send {
			result["hasAccess"] = true
			return
		}
	}
	if queued+duplicate == 0 {
		result["notificationError"] = reason
		return
	}
	result["queued"], result["duplicate"] = queued, duplicate
}

// Never turn uncertain group access into a permanent individual grant.
func (user *request) unverifiedMentionGroups(key string) bool {
	if !user.auth.directory || user.identity.SID != "" {
		return false
	}
	var groups bool
	check(user.row("SELECT EXISTS(SELECT FROM effective_grants WHERE file_key=$1 AND principal LIKE 'group:%')", key).Scan(&groups))
	return groups
}
