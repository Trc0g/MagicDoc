package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// Store only user choices. The message body/name, user-supplied text and
// any other app events are never interpreted as commands.
func (a *app) recordChoice(ctx context.Context, event chatEvent) error {
	if event.Event != "choice.response_created" || event.Cursor <= 0 {
		return nil
	}
	var v struct {
		Conversation struct{ ID string }
		Message      struct{ ID string } `json:"choice_message"`
		Sender       struct{ ID, Type string }
		Response     struct {
			Options []string `json:"option_ids"`
		}
	}
	if json.Unmarshal(event.Payload, &v) != nil || v.Sender.Type != "user" || len(v.Response.Options) != 1 {
		return nil
	}
	for _, s := range []string{v.Conversation.ID, v.Message.ID, v.Sender.ID} {
		if len(s) == 0 || len(s) > 128 || strings.ContainsRune(s, 0) {
			return nil
		}
	}
	action := v.Response.Options[0]
	if action != "approve" && action != "reject" {
		return nil
	}
	// The response can arrive before the message.send receipt, including
	// after a disconnect. Persist it before advancing the cumulative ACK.
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	_, err := a.db.ExecContext(ctx, `INSERT INTO chat_replies(issuer,app_id,event_cursor,subject,conversation_id,message_id,action)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, a.auth.issuer, a.chat.id, event.Cursor, v.Sender.ID, v.Conversation.ID, v.Message.ID, action)
	return err
}

// Keep reading while the previous ACK is in flight. A replay can be longer
// than the reader's buffer, with the ACK response queued behind that replay.
func (a *app) readChoices(ctx context.Context, w *chatWire) {
	defer w.close()
	var committed, acking int64
	var response chan error
	for {
		select {
		case <-ctx.Done():
			return
		case e, open := <-w.events:
			if !open {
				return
			}
			if err := a.recordChoice(ctx, e); err != nil {
				logChatError("persist event", err)
				return
			}
			committed = e.Cursor
		case err := <-response:
			if err != nil {
				logChatError("acknowledge event", err)
				return
			}
			if acking == committed {
				response = nil
				continue
			}
			response = nil
		}
		if response == nil {
			acking = committed
			response = make(chan error, 1)
			go func(ch chan<- error, cursor int64) { ch <- w.ack(ctx, cursor) }(response, acking)
		}
	}
}

// Background transactions share Studio's tree locking and audit machinery,
// but have no browser credentials. They are never reachable as HTTP routes.
func (a *app) chatTransaction(ctx context.Context, fn func(*request) bool) (worked bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, "/internal/chat", nil)
	if err != nil {
		return false, err
	}
	c := &request{app: a, r: r, post: true}
	defer func() {
		if c.tx != nil {
			c.tx.Rollback()
		}
		if v := recover(); v != nil {
			worked = false
			err = chatFailure(v)
		}
	}()
	c.begin()
	worked = fn(c)
	c.commit()
	return worked, nil
}

// Only the user to whom this application sent this exact private message
// can answer. Current approval rights are still required, independent of the
// historical message binding. Hold the same document lock as browser decisions.
func (a *app) applyChatReply(ctx context.Context) (bool, error) {
	return a.chatTransaction(ctx, func(c *request) bool {
		var n chatNotice
		var action string
		var cursor int64
		err := c.row(`SELECT r.event_cursor,r.action,o.id,o.file_key,o.actor,o.recipient,o.occurrence,o.role
 FROM chat_replies r JOIN chat_outbox o USING(issuer,app_id,subject,conversation_id,message_id)
 WHERE r.issuer=$1 AND r.app_id=$2 AND r.processed_at IS NULL AND r.ready<=now()
 AND EXISTS(SELECT FROM oidc_users u WHERE u.user_id=o.recipient AND u.issuer=o.issuer AND u.subject=o.subject)
 AND o.kind='request' AND o.state='sent'
 ORDER BY r.event_cursor LIMIT 1 FOR UPDATE OF r SKIP LOCKED`, c.auth.issuer, c.chat.id).Scan(&cursor, &action, &n.id, &n.key, &n.actor, &n.recipient, &n.occurrence, &n.role)
		if err == sql.ErrNoRows {
			return false
		}
		check(err)
		c.uid = n.recipient
		c.setActor(n.id)
		_, doc, _ := strings.Cut(n.key, ":")
		c.exec("SELECT id FROM files WHERE file_key=$1 FOR UPDATE", n.key)
		f := c.chatFile(doc, n.recipient)
		if (f == nil || !f.canApprove(n.recipient)) && c.groupsUnavailable {
			c.exec("UPDATE chat_replies SET ready=now()+interval '10 seconds' WHERE issuer=$1 AND app_id=$2 AND event_cursor=$3", c.auth.issuer, c.chat.id, cursor)
			return true
		}
		if f == nil || f.key != n.key || !c.resolveAccess(f, n.actor, action, n.role, 0, n.occurrence) {
			// The applicant might already have another decision. Give feedback
			// only to the responder and do not reveal current document details.
			c.enqueueChat("stale", n.key, n.recipient, n.occurrence, "", "")
		}
		c.exec("UPDATE chat_replies SET processed_at=now() WHERE issuer=$1 AND app_id=$2 AND event_cursor=$3", c.auth.issuer, c.chat.id, cursor)
		return true
	})
}
