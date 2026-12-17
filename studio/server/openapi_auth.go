package main

import (
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type signingKeys struct {
	sync.Mutex
	keys      []any
	refreshed time.Time
}

// Refresh a rotated key on demand, limiting discovery traffic for unknown kids.
func (p *provider) apiKey(t *jwt.Token) (any, error) {
	kid := str(t.Header["kid"])
	valid(t.Header["typ"] == "at+jwt" && kid != "" && t.Header["crit"] == nil)
	k := &p.apiKeys
	k.Lock()
	defer k.Unlock()
	known := false
	for _, item := range k.keys {
		if obj(item)["kid"] == kid {
			known = true
			break
		}
	}
	age := time.Since(k.refreshed)
	if age >= time.Minute || !known && age >= time.Second {
		k.refreshed = time.Now()
		k.keys = nil
		k.keys = arr(p.call("/oidc/jwks", "", nil)["keys"])
	}
	return signingKey(t, k.keys), nil
}

var subjectID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var sessionID = regexp.MustCompile("^[a-f0-9]{64}$")

type delegated struct {
	jwt.RegisteredClaims
	AdminGroup string `json:"admin_group_id"`
	Client     string `json:"client_id"`
	SID        string `json:"sid"`
	Scope      string `json:"scope"`
}

func (c *request) delegatedToken() *delegated {
	defer func() {
		if v := recover(); v != nil {
			if f, ok := v.(failure); ok && f.status == 400 {
				fail(401, "invalid_token")
			}
			panic(v)
		}
	}()
	p := c.auth
	h := strings.Fields(c.r.Header.Get("Authorization"))
	valid(len(c.r.Header.Values("Authorization")) == 1 && len(h) == 2 && strings.EqualFold(h[0], "Bearer") && len(h[1]) <= 8192)
	d := new(delegated)
	t, err := jwt.ParseWithClaims(h[1], d, p.apiKey, jwt.WithValidMethods([]string{"RS256"}), jwt.WithIssuer(p.issuer), jwt.WithAudience("magicdoc-api"), jwt.WithExpirationRequired(), jwt.WithIssuedAt())
	valid(err == nil && t.Valid && len(d.Audience) == 1 && d.Client == "magicchat" && d.ID != "" && d.IssuedAt != nil && subjectID.MatchString(d.Subject) && sessionID.MatchString(d.SID))
	ttl := d.ExpiresAt.Sub(d.IssuedAt.Time)
	valid(ttl > 0 && ttl <= 5*time.Minute && d.Scope != "")
	c.identity = checkKey{Subject: d.Subject, SID: d.SID}
	return d
}

func (d *delegated) need(scope string) {
	for _, s := range strings.Split(d.Scope, " ") {
		if s == "magicdoc."+scope {
			return
		}
	}
	fail(403, "magicdoc."+scope)
}

func (c *request) apiError(f failure) {
	code := map[int]string{400: "invalid_argument", 401: "invalid_token", 403: "permission_denied", 404: "not_found", 405: "method_not_allowed", 409: "conflict", 413: "payload_too_large", 503: "dependency_unavailable"}[f.status]
	if code == "" {
		code = "internal_error"
	}
	m := M{"code": code, "request_id": c.w.Header().Get("X-Request-Id")}
	if f.status == 401 {
		c.w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
	}
	if f.status == 403 && strings.HasPrefix(f.message, "magicdoc.") {
		m["code"] = "insufficient_scope"
		m["required_scope"] = f.message
	}
	if f.message == "office_copy_required" || f.message == "conversion_failed" || f.message == "version_conflict" || f.message == "idempotency_conflict" {
		m["code"] = f.message
	}
	respond(c.w, f.status, m)
}
