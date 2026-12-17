package main

import (
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type signingKeys struct {
	sync.Mutex
	keys      []any
	refreshed time.Time
	attempted time.Time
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
	if time.Since(k.refreshed) >= time.Minute || !known && time.Since(k.attempted) >= time.Second {
		if time.Since(k.attempted) < time.Second {
			fail(503, "delegation_unavailable")
		}
		k.attempted = time.Now()
		p.discoverDelegation()
		keys, ok := p.call(delegationKeys, "", nil)["keys"].([]any)
		if !ok || len(keys) == 0 || len(keys) > 64 {
			fail(503, "delegation_unavailable")
		}
		for _, item := range keys {
			key, ok := item.(M)
			if !ok || len(str(key["n"])) > 1400 || len(str(key["e"])) > 8 {
				fail(503, "delegation_unavailable")
			}
		}
		k.keys = keys
		k.refreshed = time.Now()
	}
	return signingKey(t, k.keys), nil
}

var subjectID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var sessionID = regexp.MustCompile("^[a-f0-9]{64}$")

type delegated struct {
	jwt.RegisteredClaims
	Confirmation struct {
		JKT string `json:"jkt"`
	} `json:"cnf"`
	AdminGroup string `json:"admin_group_id"`
	Client     string `json:"client_id"`
	SID        string `json:"sid"`
	Scope      string `json:"scope"`
}

func approvedSource(client string) bool {
	return client != "" && slices.Contains(strings.Fields(strings.ReplaceAll(env("MAGICDOC_DELEGATION_CLIENTS", "magicchat"), ",", " ")), client)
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
	valid(len(c.r.Header.Values("Authorization")) == 1 && len(h) == 2 && strings.EqualFold(h[0], "DPoP") && len(h[1]) <= 8192 && len(c.r.Header.Values("DPoP")) == 1)
	header, claims := joseParts(h[1])
	only(header, "typ", "alg", "kid")
	only(claims, "iss", "sub", "aud", "iat", "exp", "nbf", "jti", "client_id", "sid", "scope", "cnf", "admin_group_id")
	only(obj(claims["cnf"]), "jkt")
	d := new(delegated)
	t, err := jwt.ParseWithClaims(h[1], d, p.apiKey, jwt.WithValidMethods([]string{"RS256"}), jwt.WithIssuer(p.issuer), jwt.WithAudience("magicdoc-api"), jwt.WithExpirationRequired(), jwt.WithIssuedAt())
	valid(err == nil && t.Valid && len(d.Audience) == 1 && approvedSource(d.Client) && d.ID != "" && len(d.ID) <= 128 && d.IssuedAt != nil && subjectID.MatchString(d.Subject) && sessionID.MatchString(d.SID))
	ttl := d.ExpiresAt.Sub(d.IssuedAt.Time)
	valid(ttl > 0 && ttl <= 5*time.Minute && d.Scope != "")
	jkt := d.Confirmation.JKT
	valid(jkt != "" && claims["exp"] == float64(d.ExpiresAt.Unix()) && claims["iat"] == float64(d.IssuedAt.Unix()))
	proof := verifyResourceProof(c.r, p.origin, h[1], jkt)
	c.consumeProof(jkt, proof)
	c.identity = checkKey{Subject: d.Subject, SID: d.SID, TokenID: d.ID}
	c.sourceClient = d.Client
	c.delegationExp = d.ExpiresAt.Unix()
	c.tokenBinding = delegationBinding(d.Client, d.Scope, jkt, c.delegationExp)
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
	code := map[int]string{400: "invalid_argument", 401: "invalid_token", 403: "permission_denied", 404: "not_found", 405: "method_not_allowed", 429: "rate_limited", 409: "conflict", 413: "payload_too_large", 503: "dependency_unavailable"}[f.status]
	if code == "" {
		code = "internal_error"
	}
	m := M{"code": code, "request_id": c.w.Header().Get("X-Request-Id")}
	if f.status == 429 || f.status == 503 {
		c.w.Header().Set("Retry-After", "1")
	}
	if f.status == 401 {
		c.w.Header().Set("WWW-Authenticate", `DPoP error="invalid_token"`)
	}
	if f.status == 403 && strings.HasPrefix(f.message, "magicdoc.") {
		m["code"] = "insufficient_scope"
		m["required_scope"] = f.message
	}
	if f.message == "delegation_unavailable" || f.message == "replay_store_unavailable" || f.message == "delegation_expired" || f.message == "office_copy_required" || f.message == "conversion_failed" || f.message == "version_conflict" || f.message == "idempotency_conflict" {
		m["code"] = f.message
	}
	respond(c.w, f.status, m)
}
