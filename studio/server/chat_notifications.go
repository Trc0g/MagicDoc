package main

import (
	"regexp"
	"strings"
)

// All enqueue operations use the caller's transaction. The application cannot
// send a request, decision or mention for a write that did not commit.
func (c *request) queueAccessRequest(f *file, role, generation string) {
	if c.chat == nil {
		return
	}
	// Only one candidate. Resolve their current rights (including group
	// membership) in the worker, outside the applicant's document lock.
	if f.creatorID != "" && f.creatorID != c.uid && c.enqueueChat("request", f.key, f.creatorID, generation, role, "") {
		return
	}
	if f.owner != c.uid && f.owner != f.creatorID {
		c.enqueueChat("request", f.key, f.owner, generation, role, "")
	}
}

// Called in the same transaction that retires an undelivered request.
// Re-read ownership: a personal document might have moved into a library.
// A new target always gets a new RPC id, never the creator's message body.
func (c *request) queueOwnerFallback(n chatNotice) {
	c.exec(`INSERT INTO chat_outbox(issuer,app_id,kind,file_key,actor,recipient,subject,occurrence,role)
 SELECT u.issuer,$2,'request',r.file_key,r.user_id,u.user_id,u.subject,r.request_id,r.role
 FROM access_requests r JOIN file_scope f USING(file_key) JOIN oidc_users u ON u.user_id=f.owner_id
 WHERE u.issuer=$1 AND r.file_key=$3 AND r.user_id=$4 AND r.request_id=$5 AND r.role=$6
 AND f.deleted_at IS NULL AND f.owner_id<>r.user_id AND f.owner_id<>$7
 AND NOT EXISTS(SELECT FROM hidden_nodes WHERE node=f.node)
 ON CONFLICT(issuer,app_id,kind,file_key,recipient,occurrence) DO UPDATE
 SET state='pending',ready=now(),last_error=NULL,subject=excluded.subject
 WHERE chat_outbox.state='cancelled' AND chat_outbox.attempts=0 AND chat_outbox.last_error='superseded'`,
		c.auth.issuer, c.chat.id, n.key, n.actor, n.occurrence, n.role, n.recipient)
}

func (c *request) enqueueMention(f *file, recipientID, blockID, occurrence string) bool {
	if c.chat == nil || recipientID == c.uid || occurrence == "" {
		return false
	}
	if !chatBlockID.MatchString(blockID) {
		blockID = ""
	}
	return c.enqueueChat("mention", f.key, recipientID, occurrence, "", blockID)
}

func (c *request) enqueueChat(kind, key, recipient, generation, role, block string) bool {
	if c.chat == nil {
		return false
	}
	return c.exec(`INSERT INTO chat_outbox(issuer,app_id,kind,file_key,actor,recipient,subject,occurrence,role,block_id)
 SELECT issuer,$2,$3,$4,$5,user_id,subject,$7,$8,$9 FROM oidc_users WHERE issuer=$1 AND user_id=$6
 ON CONFLICT DO NOTHING`, c.auth.issuer, c.chat.id, kind, key, c.uid, recipient, generation, role, block) > 0
}

// Resolve the recipient independently of the sender. No browser cookies,
// share credentials or sender group memberships are inherited. In particular,
// a public URL alone must never authorize disclosure of a private title.
func (c *request) chatFile(doc, uid string) *file {
	user := c.chatRecipient(doc, uid)
	if user == nil {
		return nil
	}
	f := user.chatAccess(doc)
	c.groupsUnavailable = c.groupsUnavailable || user.groupsUnavailable
	if f == nil || f.role == "" {
		return nil
	}
	return f
}

// Resolve group membership before taking the document write lock. A caller
// can then read the current ACL without a network request under that lock.
func (c *request) chatRecipient(doc, uid string) *request {
	user := &request{app: c.app, tx: c.tx, r: c.r, uid: uid}
	if !exists(c.row(`SELECT u.subject,coalesce((SELECT s.sid FROM oidc_sessions s
 WHERE s.issuer=u.issuer AND s.subject=u.subject AND s.user_id=u.user_id AND s.client=$3
 AND least(s.expires,s.issued_at+$4)>extract(epoch FROM now()) ORDER BY s.expires DESC LIMIT 1),'')
 FROM oidc_users u WHERE u.issuer=$1 AND u.user_id=$2`, c.auth.issuer, uid, c.auth.client, c.auth.policy().maximum).Scan(&user.identity.Subject, &user.identity.SID)) {
		return nil
	}
	if user.identity.SID != "" {
		user.documentAccess(doc)
	}
	return user
}

// A missing file (including a space membership gate) must never be treated
// as an invitation opportunity. An empty role on an accessible scope can be.
func (user *request) chatAccess(doc string) *file {
	fs := user.files(doc, "")
	if len(fs) != 1 {
		return nil
	}
	f := fs[0]
	if f.deleted != 0 || f.issuer != user.auth.issuer {
		return nil
	}
	f.applyOrganizationRole(user.auth.issuer, false)
	for _, key := range user.verified {
		if !user.groupQueue().current(key) {
			user.groupsUnavailable = true
			return nil
		}
	}
	return f
}

type chatNotice struct {
	id, kind, key, actor, recipient, subject, occurrence, role, block, body string
	attempts                                                                int
}

var chatBlockID = regexp.MustCompile(`^[a-zA-Z0-9_-]{4,64}$`)

// Keep untrusted titles and names in plain text. Only the server constructs
// links, headings and option IDs. Strip line breaks and escape Markdown.
func chatText(text string) string {
	var b strings.Builder
	for _, r := range notificationTitle(text) {
		if strings.ContainsRune("\\`*_{}[]()#+-.!|<>~&", r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}

func (c *request) chatMessage(n chatNotice) M {
	var name string
	if !exists(c.row(`SELECT w.display_name FROM workspace_users w JOIN oidc_users o ON o.user_id=w.id
 WHERE w.id=$1 AND o.issuer=$2 AND EXISTS(SELECT FROM oidc_users WHERE issuer=$2 AND user_id=$3 AND subject=$4)`, n.actor, c.auth.issuer, n.recipient, n.subject).Scan(&name)) {
		return nil
	}
	if n.kind == "stale" {
		return M{"type": "text", "content": "该申请已处理、已变更或你已无审批权限。本次操作未更改文档权限，请在即应文档工作台查看最新申请。"}
	}
	_, doc, ok := strings.Cut(n.key, ":")
	if !ok || !docID.MatchString(doc) {
		return nil
	}
	link := c.auth.origin + "/studio/docs/" + doc
	label := "查看"
	if n.role == "editor" {
		label = "编辑"
	}
	markdown := func(title, detail string) M {
		return M{"type": "markdown", "content": "**" + title + "**\n\n" + detail + "\n\n[打开文档](" + link + ")"}
	}
	if n.kind == "rejected" {
		// A rejected applicant may never have been able to see the title.
		return markdown("访问申请未通过", "你的文档"+label+"申请未获批准。")
	}
	f := c.chatFile(doc, n.recipient)
	if f == nil || f.key != n.key {
		return nil
	}
	title := "《" + chatText(f.name) + "》"
	switch n.kind {
	case "request":
		if n.recipient == n.actor || (n.recipient != f.creatorID && n.recipient != f.owner) ||
			!f.canApprove(n.recipient) || !c.chatRequestCurrent(n) {
			return nil
		}
		return M{"type": "choice", "selection": "single", "content_type": "markdown",
			"content": "**文档访问申请**\n\n" + chatText(name) + " 申请" + label + " [" + title + "](" + link + ")",
			"options": []M{{"id": "approve", "label": "同意" + label}, {"id": "reject", "label": "拒绝"}}}
	case "approved":
		if n.role == "editor" && !f.editable() {
			return nil
		}
		return markdown("访问申请已通过", chatText(name)+" 已同意你"+label+title+"。")
	case "mention":
		if !c.chatMentionExists(doc, n.recipient, n.occurrence) {
			return nil
		}
		if chatBlockID.MatchString(n.block) {
			link += "#block-" + n.block
		}
		return markdown("有人在文档中提到了你", chatText(name)+" 在"+title+"中提到了你。")
	}
	return nil
}

func (c *request) chatRequestCurrent(n chatNotice) bool {
	var ok bool
	check(c.row(`SELECT EXISTS(SELECT FROM access_requests WHERE file_key=$1 AND user_id=$2 AND request_id=$3 AND role=$4)`, n.key, n.actor, n.occurrence, n.role).Scan(&ok))
	return ok
}
