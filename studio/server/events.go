package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"time"
)

func (c *request) actor() {
	requestID := c.w.Header().Get("X-Request-Id")
	if requestID == "" {
		requestID = id()
		c.w.Header().Set("X-Request-Id", requestID)
	}
	c.setActor(requestID)
}

func (c *request) setActor(requestID string) {
	notify := "0"
	if os.Getenv("MAGICDOC_WEBHOOK_URL") != "" {
		notify = "1"
	}
	c.exec("SELECT set_config('magicdoc.actor',$1,true),set_config('magicdoc.request',$2,true),set_config('magicdoc.notify',$3,true)", c.uid, requestID, notify)
}

type webhook struct {
	endpoint, secret string
	client           http.Client
}

func configuredHook() *webhook {
	target := os.Getenv("MAGICDOC_WEBHOOK_URL")
	if target == "" {
		return nil
	}
	u, e := url.Parse(target)
	secret := os.Getenv("MAGICDOC_WEBHOOK_SECRET")
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || len(secret) < 32 {
		panic("invalid webhook configuration")
	}
	return &webhook{target, secret, http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (h *webhook) run(db *sql.DB) {
	for {
		ok, e := h.deliver(context.Background(), db)
		if e != nil || !ok {
			time.Sleep(time.Second)
		}
	}
}
func (h *webhook) deliver(ctx context.Context, db *sql.DB) (bool, error) {
	var n int64
	var at time.Time
	var kind, k string
	var attempt int
	e := db.QueryRowContext(ctx, `UPDATE activity SET next_try=now()+interval '30 seconds',attempts=attempts+1 WHERE event_id=(
 SELECT event_id FROM activity WHERE next_try<=now() ORDER BY next_try,event_id LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING event_id,occurred_at,event_type,resource,attempts`).Scan(&n, &at, &kind, &k, &attempt)
	if errors.Is(e, sql.ErrNoRows) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	b := encode(M{"event_id": strconv.FormatInt(n, 10), "occurred_at": at, "event_type": kind, "resource": M{"id": k}})
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(h.secret))
	mac.Write([]byte(timestamp + "." + b))
	r, e := http.NewRequestWithContext(ctx, "POST", h.endpoint, bytes.NewBufferString(b))
	if e != nil {
		return false, e
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-MagicDoc-Timestamp", timestamp)
	r.Header.Set("X-MagicDoc-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	res, e := h.client.Do(r)
	if e == nil {
		res.Body.Close()
		if res.StatusCode >= 200 && res.StatusCode < 300 {
			_, e = db.ExecContext(ctx, "UPDATE activity SET delivered_at=now(),next_try=NULL WHERE event_id=$1", n)
			return true, e
		}
	}
	_, e = db.ExecContext(ctx, "UPDATE activity SET next_try=CASE WHEN attempts<12 THEN now()+make_interval(secs=>$2) END WHERE event_id=$1", n, 1<<min(attempt, 11))
	return true, e
}
