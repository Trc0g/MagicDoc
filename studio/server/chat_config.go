package main

import (
	"errors"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
)

type chatConfig struct {
	id, endpoint, secret string
	client               *http.Client
}

func configureChat(p *provider) (*chatConfig, error) {
	enabled, err := strconv.ParseBool(env("MAGICCHAT_APP_ENABLED", "0"))
	if err != nil {
		return nil, errors.New("invalid MAGICCHAT_APP_ENABLED")
	}
	if !enabled {
		return nil, nil
	}
	if p == nil || p.loginOnly || p.http == nil {
		return nil, errors.New("MagicChat app requires a configured OIDC client with a secret")
	}
	id := strings.ToLower(strings.TrimSpace(os.Getenv("MAGICCHAT_APP_ID")))
	if !subjectID.MatchString(id) || id == "00000000-0000-0000-0000-000000000000" {
		return nil, errors.New("MAGICCHAT_APP_ID must be the registered application UUID")
	}
	// A choice response is authoritative only for users of this issuer.
	// Preserve the same authority and TLS trust settings as the login client.
	issuer, err := url.Parse(p.issuer)
	if err != nil || issuer.Scheme != "https" || issuer.Hostname() == "" {
		return nil, errors.New("MagicChat app requires an HTTPS issuer")
	}
	endpoint := env("MAGICCHAT_APP_WS_URL", "wss://"+issuer.Host+"/api/app/ws")
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "wss" || !strings.EqualFold(u.Host, issuer.Host) ||
		u.User != nil || u.Path == "/" || path.Clean(u.Path) != u.Path ||
		strings.ContainsAny(endpoint, "?#\\") || u.EscapedPath() != u.Path {
		return nil, errors.New("MAGICCHAT_APP_WS_URL must be a WSS path on the OIDC issuer host and port")
	}
	secret := os.Getenv("MAGICCHAT_APP_SECRET")
	if file := os.Getenv("MAGICCHAT_APP_SECRET_FILE"); file != "" {
		data, err := os.ReadFile(file)
		if err != nil {
			return nil, errors.New("could not read MAGICCHAT_APP_SECRET_FILE")
		}
		secret = strings.TrimRight(string(data), "\r\n")
	}
	if secret == "" || strings.IndexFunc(secret, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return nil, errors.New("missing or invalid MAGICCHAT_APP_SECRET")
	}
	return &chatConfig{id: id, endpoint: endpoint, secret: secret, client: p.http}, nil
}
