package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestEventRetry(t *testing.T) {
	db := testDatabase(t)
	secret := token()
	var event int64
	check(db.QueryRow("INSERT INTO activity(event_type,resource,next_try) VALUES('document.created',$1,now()) RETURNING event_id", id()).Scan(&event))
	var attempts atomic.Int32
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, e := io.ReadAll(r.Body)
		check(e)
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(r.Header.Get("X-MagicDoc-Timestamp") + "."))
		mac.Write(data)
		if r.Header.Get("X-MagicDoc-Signature") != "sha256="+hex.EncodeToString(mac.Sum(nil)) || !json.Valid(data) {
			t.Error("invalid event")
		}
		if attempts.Add(1) == 1 {
			w.WriteHeader(503)
		}
	}))
	defer srv.Close()
	h := webhook{srv.URL, secret, *srv.Client()}
	for i := 0; i < 2; i++ {
		ok, e := h.deliver(context.Background(), db)
		check(e)
		if !ok {
			t.Fatal("missing delivery")
		}
		_, e = db.Exec("UPDATE activity SET next_try=now() WHERE event_id=$1 AND delivered_at IS NULL", event)
		check(e)
	}
	var done bool
	check(db.QueryRow("SELECT delivered_at IS NOT NULL AND attempts=2 AND next_try IS NULL FROM activity WHERE event_id=$1", event).Scan(&done))
	if !done {
		t.Fatal("undelivered")
	}
}
