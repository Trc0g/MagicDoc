package main

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"time"
)

func chatFailure(v any) error {
	if e, ok := v.(error); ok {
		return e
	}
	return fmt.Errorf("chat transaction failure %T", v)
}

// Never log handshake headers, people, document contents or RPC payloads.
func logChatError(op string, err error) {
	var rpc *chatRPCError
	if errors.As(err, &rpc) {
		log.Printf("MagicChat application %s: %.48q", op, rpc.Code)
		return
	}
	log.Printf("MagicChat application %s: %T", op, err)
}

// The leader lock lives on a dedicated PostgreSQL session, not in a
// transaction. Losing the session releases the lock even after a crash.
func (a *app) chatLoop(ctx context.Context) {
	delay := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := a.runChat(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			logChatError("connection", err)
		}
		if time.Since(start) > time.Minute || err == nil {
			delay = time.Second
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay + time.Duration(rand.Int64N(int64(delay/4)))):
		}
		delay = min(30*time.Second, delay*2)
	}
}

func (a *app) runChat(ctx context.Context) error {
	acquire, release := context.WithTimeout(ctx, 5*time.Second)
	defer release()
	conn, err := a.db.Conn(acquire)
	if err != nil {
		return err
	}
	defer conn.Close()
	var held bool
	lock := "magicdoc-chat:" + a.auth.issuer + "|" + a.chat.id
	err = conn.QueryRowContext(acquire, `SELECT pg_try_advisory_lock(hashtextextended($1,0))`, lock).Scan(&held)
	release()
	if err == nil && !held {
		return nil
	}
	// Discard this specific session rather than returning a locked connection
	// to the general pool (even if context cancellation interrupted cleanup).
	defer conn.Raw(func(any) error { return driver.ErrBadConn })
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	w, err := dialChat(ctx, a.chat.client, a.chat.endpoint, a.chat.id, a.chat.secret)
	if err != nil {
		return err
	}
	defer w.close()
	go a.readChoices(ctx, w)
	log.Print("MagicChat application connected")
	// Check leadership separately: a delayed HTTP lookup or an in-flight
	// RPC must not prevent fencing after losing the PostgreSQL session.
	go func() {
		health := time.NewTicker(3 * time.Second)
		defer health.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-health.C:
				probe, stop := context.WithTimeout(ctx, 3*time.Second)
				pingErr := conn.PingContext(probe)
				stop()
				if pingErr != nil {
					cancel()
					return
				}
			}
		}
	}()
	next := time.NewTimer(0)
	defer next.Stop()
	sweep := time.NewTimer(0)
	defer sweep.Stop()
	var pause time.Time
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-w.done:
			return errChatClosed
		case <-sweep.C:
			if err := a.cleanChat(ctx); err != nil {
				return err
			}
			sweep.Reset(6 * time.Hour)
		case <-next.C:
			worked, err := a.applyChatReply(ctx)
			if err != nil {
				return err
			}
			if !time.Now().Before(pause) {
				sent, wait, err := a.sendNextChat(ctx, w)
				if err != nil {
					return err
				}
				if wait > 0 {
					pause = time.Now().Add(wait)
				}
				worked = worked || sent
			}
			if worked {
				next.Reset(0)
			} else {
				next.Reset(750 * time.Millisecond)
			}
		}
	}
}

func (a *app) cleanChat(ctx context.Context) error {
	// Preserve unsent jobs, unanswered choices and unprocessed replies.
	// On an interrupted send the message ID may still be unknown locally.
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := a.db.ExecContext(ctx, `DELETE FROM chat_replies r WHERE issuer=$1 AND app_id=$2 AND received_at<now()-interval '30 days'
 AND (processed_at IS NOT NULL OR NOT EXISTS(SELECT FROM chat_outbox o WHERE o.issuer=r.issuer AND o.app_id=r.app_id
 AND o.recipient IN (SELECT user_id FROM oidc_users WHERE issuer=r.issuer AND subject=r.subject) AND o.kind='request'
 AND (o.state='pending' OR (o.message_id=r.message_id AND o.conversation_id=r.conversation_id))))`, a.auth.issuer, a.chat.id); err != nil {
		return err
	}
	_, err := a.db.ExecContext(ctx, `DELETE FROM chat_outbox o WHERE issuer=$1 AND app_id=$2 AND state<>'pending' AND created_at<now()-interval '30 days'
 AND NOT (kind='request' AND state='sent' AND
 (EXISTS(SELECT FROM access_requests r WHERE r.file_key=o.file_key AND r.request_id=o.occurrence)
 OR EXISTS(SELECT FROM chat_replies r WHERE r.issuer=o.issuer AND r.app_id=o.app_id AND r.message_id=o.message_id AND r.processed_at IS NULL)))`, a.auth.issuer, a.chat.id)
	return err
}

// Claim before crossing the network. A lost reply retries with the original
// request ID AND payload. Always recheck eligibility, including on a retry.
func (a *app) nextChat(ctx context.Context) (n chatNotice, message M, worked bool, err error) {
	worked, err = a.chatTransaction(ctx, func(c *request) bool {
		e := c.row(`SELECT id,kind,file_key,actor,recipient,subject,occurrence,role,block_id,attempts,coalesce(body,'')
 FROM chat_outbox WHERE issuer=$1 AND app_id=$2 AND state='pending' AND ready<=now()
 ORDER BY ready,id LIMIT 1 FOR UPDATE SKIP LOCKED`, a.auth.issuer, a.chat.id).Scan(&n.id, &n.kind, &n.key, &n.actor, &n.recipient, &n.subject, &n.occurrence, &n.role, &n.block, &n.attempts, &n.body)
		if e == sql.ErrNoRows {
			return false
		}
		check(e)
		message = c.chatMessage(n)
		if message == nil {
			if c.groupsUnavailable {
				c.exec("UPDATE chat_outbox SET ready=now()+interval '10 seconds',last_error='membership_unavailable' WHERE id=$1", n.id)
				return true
			}
			c.exec("UPDATE chat_outbox SET state='cancelled',body=NULL WHERE id=$1", n.id)
			// Once an RPC has been attempted it may have reached the user even
			// if we lost the receipt. Never send a second choice in that case.
			if n.kind == "request" && n.attempts == 0 {
				c.queueOwnerFallback(n)
			}
			return true
		}
		if n.body != "" {
			message = nil
			check(json.Unmarshal([]byte(n.body), &message))
		} else {
			n.body = encode(message)
		}
		c.exec("UPDATE chat_outbox SET ready=now()+interval '30 seconds',attempts=attempts+1,body=$2 WHERE id=$1", n.id, n.body)
		n.attempts++
		return true
	})
	return
}

func (a *app) sendNextChat(ctx context.Context, w *chatWire) (bool, time.Duration, error) {
	n, msg, worked, err := a.nextChat(ctx)
	if err != nil || msg == nil {
		return worked, 0, err
	}
	message, conversation, sendErr := w.send(ctx, n.id, n.subject, msg)
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if sendErr == nil {
		_, err = a.db.ExecContext(ctx, `UPDATE chat_outbox SET state='sent',body=NULL,message_id=$2,conversation_id=$3,last_error=NULL WHERE id=$1 AND attempts=$4`, n.id, message, conversation, n.attempts)
		return true, 0, err
	}
	code, state := "connection", "pending"
	delay := time.Second << min(n.attempts, 9)
	var pause time.Duration
	var rpc *chatRPCError
	if errors.As(sendErr, &rpc) {
		code = rpc.Code
		switch code {
		case "rate_limited":
			delay = max(time.Second, rpc.RetryAfter)
			pause = delay
		case "invalid_request", "not_found", "forbidden", "request_id_conflict", "unsupported_message_type", "invalid_target":
			state = "failed"
		}
	}
	logChatError("send", sendErr)
	// A definitive rejection of the first target is safe to reroute. A
	// timeout, disconnect or ambiguous retry must retain its original binding.
	if n.kind == "request" && n.attempts == 1 && (code == "invalid_target" || code == "not_found" || code == "forbidden") {
		_, err = a.chatTransaction(ctx, func(c *request) bool {
			if c.exec("UPDATE chat_outbox SET state='failed',body=NULL,last_error=$2 WHERE id=$1 AND attempts=1 AND state='pending'", n.id, code) == 1 {
				c.queueOwnerFallback(n)
			}
			return true
		})
		return true, 0, err
	}
	_, err = a.db.ExecContext(ctx, `UPDATE chat_outbox SET state=$2,ready=now()+make_interval(secs=>$3),last_error=left($4,64),
 body=CASE WHEN $2='failed' THEN NULL ELSE body END WHERE id=$1 AND attempts=$5`, n.id, state, delay.Seconds(), code, n.attempts)
	if err == nil && rpc == nil {
		err = sendErr
	}
	return true, pause, err
}
