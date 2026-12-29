package main

import (
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestChatConfig(t *testing.T) {
	t.Setenv("MAGICCHAT_APP_ENABLED", "")
	t.Setenv("MAGICCHAT_APP_SECRET_FILE", "/nonexistent")
	if cfg, err := configureChat(nil); err != nil || cfg != nil {
		t.Fatal("standalone deployment attempted to configure an app")
	}
	t.Setenv("MAGICCHAT_APP_ENABLED", "1")
	t.Setenv("MAGICCHAT_APP_ID", "EDD8051D-4916-45DA-92A4-01A655568C74")
	t.Setenv("MAGICCHAT_APP_SECRET_FILE", "")
	t.Setenv("MAGICCHAT_APP_SECRET", "test-only-secret")
	t.Setenv("MAGICCHAT_APP_WS_URL", "")
	p := &provider{issuer: "https://chat.invalid:8443", http: &http.Client{}}
	for _, invalid := range []*provider{nil, {issuer: p.issuer, http: p.http, loginOnly: true}} {
		if _, err := configureChat(invalid); err == nil {
			t.Fatal("missing OIDC credentials accepted")
		}
	}
	cfg, err := configureChat(p)
	if err != nil || cfg == nil || cfg.id != "edd8051d-4916-45da-92a4-01a655568c74" ||
		cfg.endpoint != "wss://chat.invalid:8443/api/app/ws" || cfg.secret != "test-only-secret" {
		t.Fatal("invalid default configuration", err)
	}
	for _, tc := range []struct{ key, value string }{
		{"ENABLED", "unknown"}, {"ID", "wrong"}, {"ID", "00000000-0000-0000-0000-000000000000"},
		{"SECRET", ""}, {"SECRET", "test-only-secret\nextra"}, {"SECRET_FILE", "/nonexistent"},
		{"WS_URL", "ws://chat.invalid:8443/api/app/ws"},
		{"WS_URL", "wss://chat.invalid/api/app/ws"},
		{"WS_URL", "wss://other.invalid:8443/api/app/ws"},
		{"WS_URL", "wss://x:test-only-secret@chat.invalid:8443/api/app/ws"},
		{"WS_URL", "wss://chat.invalid:8443/api/app/ws?token=test-only-secret"},
		{"WS_URL", "wss://chat.invalid:8443/api/app/ws#test-only-secret"},
		{"WS_URL", "wss://chat.invalid:8443/%2E%2E/api/app/ws"},
		{"WS_URL", "wss://chat.invalid:8443"},
	} {
		t.Run(tc.key, func(t *testing.T) {
			t.Setenv("MAGICCHAT_APP_"+tc.key, tc.value)
			if c, err := configureChat(p); c != nil || err == nil || strings.Contains(err.Error(), "test-only-secret") {
				t.Fatal("invalid configuration accepted or credential logged")
			}
		})
	}
}

func TestChatConfigMountedSecretAndCA(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/other", http.StatusFound)
	}))
	defer server.Close()
	dir := t.TempDir()
	cert := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	check(os.WriteFile(dir+"/ca.pem", cert, 0600))
	check(os.WriteFile(dir+"/secret", []byte("from-mount\r\n"), 0600))
	t.Setenv("MAGICDOC_OIDC_ISSUER", server.URL)
	t.Setenv("MAGICDOC_OIDC_ORIGIN", "https://docs.invalid")
	t.Setenv("MAGICDOC_OIDC_CLIENT_ID", "magicdoc")
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET_FILE", "")
	t.Setenv("MAGICDOC_OIDC_CLIENT_SECRET", "other-secret")
	t.Setenv("MAGICDOC_OIDC_CA_FILE", dir+"/ca.pem")
	t.Setenv("MAGICCHAT_APP_ENABLED", "true")
	t.Setenv("MAGICCHAT_APP_ID", "edd8051d-4916-45da-92a4-01a655568c74")
	t.Setenv("MAGICCHAT_APP_WS_URL", "wss"+strings.TrimPrefix(server.URL, "https")+"/proxy/api/app/ws")
	t.Setenv("MAGICCHAT_APP_SECRET", "must-not-override-file")
	t.Setenv("MAGICCHAT_APP_SECRET_FILE", dir+"/secret")
	cfg, err := configureChat(configure())
	if err != nil || cfg == nil || cfg.secret != "from-mount" || cfg.endpoint != os.Getenv("MAGICCHAT_APP_WS_URL") {
		t.Fatal("invalid mounted credentials", err)
	}
	resp, err := cfg.client.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusFound {
		t.Fatal("client followed a redirect")
	}
}
