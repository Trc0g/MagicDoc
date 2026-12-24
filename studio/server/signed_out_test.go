package main

import (
	"net/http"
	"strings"
	"testing"
)

func TestSignedOutPage(t *testing.T) {
	t.Setenv("MAGICDOC_OIDC_CLIENT_ID", "magicdoc")
	t.Setenv("MAGICDOC_OIDC_ISSUER", "https://app.invalid")
	t.Setenv("MAGICDOC_OIDC_ORIGIN", "https://docs.invalid")
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET", "secret")
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET_FILE", "")
	t.Setenv("MAGICDOC_OIDC_CA_FILE", "")
	p := configure()
	b := browser{t, &app{db: nil, auth: p}, map[string]*http.Cookie{}}
	res := b.send("/auth/signed-out", nil, 200)
	if ct := res.Header().Get("Content-Type"); ct != "text/html; charset=utf-8" {
		t.Fatalf("unexpected content-type: %q", ct)
	}
	body := res.Body.String()
	for _, want := range []string{
		"<title>已退出 · 即应文档</title>",
		"/studio/appearance.js",
		"/studio/jiying-logo.webp",
		"已退出即应文档",
		`href="/studio/auth/login?next=%2Fstudio%2F"`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("signed-out page missing %q", want)
		}
	}
}
