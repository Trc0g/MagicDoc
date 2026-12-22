package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRefreshSurvivesRestart(t *testing.T) {
	db := testDatabase(t)
	var calls atomic.Int32
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/integrations/v1/sessions/check":
			respond(w, 200, M{"valid_until": time.Now().Add(5 * time.Second), "sessions": []M{{"parent_valid_until": time.Now().Add(time.Minute), "subject": "u", "sid": "sid", "active": true, "account_active": true, "parent_active": true, "client_approved": true, "valid_until": time.Now().Add(time.Minute)}}})
		case "/oidc/token":
			if r.FormValue("grant_type") != "refresh_token" {
				t.Error("unexpected grant")
			}
			switch calls.Add(1) {
			case 1:
				if r.FormValue("refresh_token") != "first-refresh" {
					t.Error("missing refresh credential")
				}
				respond(w, 200, M{"access_token": "next-access", "refresh_token": "next-refresh", "expires_in": 300})
			case 2:
				if r.FormValue("refresh_token") != "next-refresh" {
					t.Error("refresh credential not rotated")
				}
				w.WriteHeader(502)
			default:
				t.Error("reused refresh credential")
			}
		default:
			t.Error("unexpected endpoint")
		}
	}))
	defer mock.Close()
	fresh := func() *app {
		return &app{db: db, auth: &provider{issuer: mock.URL, origin: "https://docs.invalid", secret: "unit-secret", client: "client", http: mock.Client(), sessions: checkQueue{token: serviceToken{value: "service", until: now() + 60000}}, directory: true}}
	}
	a := fresh()
	uid, sk := id(), token()
	tx, e := db.Begin()
	check(e)
	_, e = tx.Exec("INSERT INTO workspace_users VALUES($1,'test')", uid)
	check(e)
	_, e = tx.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'client','u','sid',$3,'',$4,0)", sk, mock.URL, uid, time.Now().Unix()+600)
	check(e)
	a.auth.remember(tx, sk, M{"access_token": "first-access", "refresh_token": "first-refresh", "expires_in": float64(300)})
	check(tx.Commit())
	var blob []byte
	var due, expiry int64
	check(db.QueryRow("SELECT sealed,refresh_at,expires_at FROM oauth_tokens WHERE digest=$1", sk).Scan(&blob, &due, &expiry))
	if bytes.Contains(blob, []byte("first-")) || expiry-due != 60000 || optional(func() { a.auth.open("other", blob) }) {
		t.Fatal("invalid sealed credentials or schedule")
	}
	expire := func() { _, e := db.Exec("UPDATE oauth_tokens SET refresh_at=1 WHERE digest=$1", sk); check(e) }
	expire()
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); fresh().refreshDue() }()
	}
	wg.Wait()
	check(db.QueryRow("SELECT sealed FROM oauth_tokens WHERE digest=$1", sk).Scan(&blob))
	if calls.Load() != 1 || fresh().auth.open(sk, blob) != (credentials{"next-access", "next-refresh", false}) {
		t.Fatal("rotation failed")
	}
	expire()
	fresh().refreshDue()
	fresh().refreshDue()
	if calls.Load() != 2 {
		t.Fatal("ambiguous refresh must not be replayed")
	}
	(&request{app: a, session: sk}).logout()
	var left int
	check(db.QueryRow("SELECT count(*) FROM oauth_tokens WHERE digest=$1", sk).Scan(&left))
	if left != 0 {
		t.Fatal("credentials survived logout")
	}
}
