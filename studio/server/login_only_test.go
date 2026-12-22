package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
)

func loginOnlyProvider(t *testing.T) *provider {
	t.Helper()
	t.Setenv("MAGICDOC_OIDC_CLIENT_ID", "magicdoc")
	t.Setenv("MAGICDOC_OIDC_ISSUER", "https://app.invalid")
	t.Setenv("MAGICDOC_OIDC_ORIGIN", "https://docs.invalid")
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET", "must-not-override-mounted-file")
	t.Setenv("MAGICDOC_OIDC_CA_FILE", "")
	path := t.TempDir() + "/client-secret"
	check(os.WriteFile(path, nil, 0600))
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET_FILE", path)
	p := configure()
	if p == nil || !p.loginOnly || p.secret != "" {
		t.Fatal("missing secret must keep authentication enabled")
	}
	return p
}

func TestLoginOnlyAccess(t *testing.T) {
	p := loginOnlyProvider(t)
	// With no database, even attempting to resolve an existing session will fail.
	b := browser{t, &app{db: nil, auth: p}, map[string]*http.Cookie{p.cookie: {Name: p.cookie, Value: token()}}}
	s := b.api("/auth/session", nil, 200)
	if s["enabled"] != true || s["user"] != nil || s["loginOnly"] != true {
		t.Fatal(s)
	}
	for _, path := range []string{"/auth/check", "/rich/", "/office/", "/knowledge/", "/links/" + id(), "/native", "/openapi/v1/documents", "/personal/recent", "/" + id()} {
		b.send(path, nil, 401)
	}
	for _, path := range []string{"/auth/silent", "/auth/renew", "/auth/activity", "/rich/", "/links/" + id()} {
		b.send(path, M{}, 401)
	}
	if obj(b.api("/bootstrap/"+id(), nil, 401)["session"])["loginOnly"] != true {
		t.Fatal("document link missing login state")
	}
}

func TestLoginOnlyCallback(t *testing.T) {
	db := testDatabase(t)
	p := loginOnlyProvider(t)
	var calls atomic.Int32
	issuer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(401)
	}))
	defer issuer.Close()
	p.issuer, p.http = issuer.URL, issuer.Client()
	b := browser{t, &app{db: db, auth: p}, map[string]*http.Cookie{}}
	dest := "/studio/docs/" + id() + "?mode=edit"
	for _, result := range []string{"code=test", "error=access_denied", "code=invalid_client"} {
		if result == "code=invalid_client" {
			p.loginOnly, p.secret = false, "incorrect"
		}
		loc := b.send("/auth/login?next="+url.QueryEscape(dest), nil, 303).Header().Get("Location")
		u, err := url.Parse(loc)
		check(err)
		q := u.Query()
		if !strings.HasPrefix(loc, issuer.URL+"/oidc/authorize?") || q.Get("redirect_uri") != p.origin+"/studio/auth/callback" || q.Get("code_challenge_method") != "S256" || q.Get("state") == "" {
			t.Fatal("invalid authorization redirect")
		}
		callback := "/auth/callback?state=" + q.Get("state") + "&" + result
		other := browser{t, b.a, map[string]*http.Cookie{}}
		other.send(callback, nil, 400)
		if b.send(callback, nil, 303).Header().Get("Location") != dest+"#login-unavailable" || b.cookies[p.cookie] != nil {
			t.Fatal("callback must return to retry without a session")
		}
		b.send(callback, nil, 400)
		if p.loginOnly && calls.Load() != 0 {
			t.Fatal("issuer contacted without client secret")
		}
	}
	if calls.Load() != 1 {
		t.Fatal("expected one exchange with configured credentials")
	}
}
