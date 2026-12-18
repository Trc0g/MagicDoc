package main

import (
	"context"
	"crypto/ecdsa"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const accessTokenType = "urn:ietf:params:oauth:token-type:access_token"
const meetingsRead = "magicmeet.meetings.read"

type senderService struct {
	p                              *provider
	db                             *sql.DB
	meetingOrigin, meetingAudience string
	mu                             sync.Mutex
	cache                          map[senderCacheKey]senderToken
	// Serialize exchange/eviction for the same login, without an unbounded lock map.
	slots       [64]sync.Mutex
	discoveryMu sync.Mutex
	discovered  time.Time
}
type senderCacheKey struct {
	session, parentHash, audience, scope, thumb string
}

type senderToken struct {
	value string
	until int64
}

func newSender(p *provider, db *sql.DB) *senderService {
	s := &senderService{p: p, db: db, cache: make(map[senderCacheKey]senderToken)}
	origin := strings.TrimSuffix(os.Getenv("MAGICDOC_MEETING_ORIGIN"), "/")
	if origin != "" {
		u, e := url.Parse(origin)
		client := env("MAGICDOC_MEETING_CLIENT_ID", "magicmeet")
		valid(e == nil && u.Scheme == "https" && u.Hostname() != "" && origin == "https://"+u.Host && u.User == nil && origin != p.origin && client != p.client && regexp.MustCompile("^[a-zA-Z0-9._-]{1,128}$").MatchString(client))
		s.meetingOrigin = origin
		s.meetingAudience = client + "-api"
	}
	return s
}

type senderSigner struct {
	key *ecdsa.PrivateKey
	jwk M
}

func (k senderSigner) sign(r *http.Request, nonce, access string) {
	u := r.URL
	claims := jwt.MapClaims{"jti": token(), "iat": time.Now().Unix(), "htm": r.Method, "htu": u.Scheme + "://" + u.Host + u.EscapedPath()}
	if nonce != "" {
		claims["nonce"] = nonce
	}
	if access != "" {
		claims["ath"] = digest(access)
		r.Header.Set("Authorization", "DPoP "+access)
	}
	t := jwt.NewWithClaims(jwt.SigningMethodES256, claims)
	t.Header["typ"] = "dpop+jwt"
	t.Header["jwk"] = k.jwk
	proof, e := t.SignedString(k.key)
	check(e)
	r.Header.Set("DPoP", proof)
}

func (s *senderService) send(r *http.Request, limit int64) (int, http.Header, []byte) {
	client := *s.p.http
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, e := client.Do(r)
	if e != nil {
		fail(502, "delegation_transport_error")
	}
	defer res.Body.Close()
	data, e := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if e != nil || int64(len(data)) > limit {
		fail(502, "delegation_invalid_response")
	}
	return res.StatusCode, res.Header, data
}

// Each challenge is scoped to this exchange or revocation. Never reuse a
// nonce across endpoints, and never replay an application request.
func (s *senderService) form(ctx context.Context, k senderSigner, path string, form url.Values) M {
	nonce := ""
	for attempt := 0; attempt < 2; attempt++ {
		r, e := http.NewRequestWithContext(ctx, "POST", s.p.issuer+path, strings.NewReader(form.Encode()))
		check(e)
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.SetBasicAuth(url.QueryEscape(s.p.client), url.QueryEscape(s.p.secret))
		k.sign(r, nonce, "")
		status, h, data := s.send(r, 32<<10)
		var m M
		if json.Unmarshal(data, &m) != nil || m == nil {
			fail(502, "delegation_invalid_response")
		}
		if status == 200 {
			return m
		}
		if status == 400 && m["error"] == "use_dpop_nonce" && attempt == 0 {
			values := h.Values("DPoP-Nonce")
			if len(values) == 1 && len(values[0]) > 0 && len(values[0]) <= 2048 && !strings.ContainsAny(values[0], ", \r\n\t") {
				nonce = values[0]
				continue
			}
		}
		switch str(m["error"]) {
		case "invalid_grant":
			fail(403, "delegation_reauthorization_required")
		case "invalid_target", "invalid_scope", "invalid_dpop_proof", "use_dpop_nonce", "unauthorized_client", "invalid_client":
			fail(502, "delegation_"+str(m["error"]))
		}
		fail(502, "delegation_exchange_failed")
	}
	fail(502, "delegation_nonce_failed")
	return nil
}

func (s *senderService) ensureDiscovery() {
	s.discoveryMu.Lock()
	defer s.discoveryMu.Unlock()
	if time.Since(s.discovered) >= time.Minute {
		s.p.discoverDelegation()
		s.discovered = time.Now()
	}
}

func (s *senderService) exchange(ctx context.Context, k senderSigner, parent, sub, aud, scope string) senderToken {
	start := time.Now().Unix()
	s.ensureDiscovery()
	m := s.form(ctx, k, "/oidc/token", url.Values{"grant_type": {exchangeGrant}, "subject_token": {parent}, "subject_token_type": {accessTokenType}, "audience": {aud}, "scope": {scope}})
	access := str(m["access_token"])
	var until int64
	if !optional(func() {
		ttl := number(m["expires_in"])
		valid(m["token_type"] == "DPoP" && m["issued_token_type"] == accessTokenType && m["scope"] == scope && ttl > 0 && ttl <= 300 && m["refresh_token"] == nil && m["id_token"] == nil)
		joseParts(access)
		d := new(delegated)
		t, e := jwt.ParseWithClaims(access, d, s.p.apiKey, jwt.WithValidMethods([]string{"RS256"}), jwt.WithIssuer(s.p.issuer), jwt.WithAudience(aud), jwt.WithExpirationRequired(), jwt.WithIssuedAt())
		valid(e == nil && t.Valid && len(d.Audience) == 1 && d.Subject == sub && d.Client == s.p.client && d.Scope == scope && d.Confirmation.JKT == k.jwk["kid"] && d.ID != "" && d.SID != "" && d.IssuedAt != nil && d.ExpiresAt.After(d.IssuedAt.Time) && d.ExpiresAt.Sub(d.IssuedAt.Time) <= 300*time.Second)
		until = min(start+ttl, d.ExpiresAt.Unix())
		valid(until > time.Now().Unix())
	}) {
		fail(502, "delegation_invalid_token")
	}
	return senderToken{access, until}
}

func (s *senderService) revoke(ctx context.Context, k senderSigner, access, aud string) {
	f := url.Values{"token": {access}, "token_type_hint": {"access_token"}}
	want := "delegation_token"
	if aud != "" {
		f.Set("delegation_audience", aud)
		want = "delegation_target"
	}
	if s.form(ctx, k, "/oidc/revoke", f)["revocation_scope"] != want {
		fail(502, "delegation_revocation_unconfirmed")
	}
}

func (s *senderService) purge(session string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	for key, t := range s.cache {
		if key.session == session || t.until <= now+5 {
			delete(s.cache, key)
		}
	}
}

func (s *senderService) cached(key senderCacheKey) senderToken {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cache[key]
}
func (s *senderService) store(key senderCacheKey, t senderToken) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if t.value == "" {
		delete(s.cache, key)
		return
	}
	if len(s.cache) < 1024 {
		s.cache[key] = t
	}
}

// Endpoints and scopes are selected by Studio, never supplied by a browser.
func (c *request) senderRoute(path string) any {
	found(c.auth != nil && c.auth.sender != nil && c.auth.sender.meetingOrigin != "" && (path == "/sender/meetings" || path == "/sender/meetings/revoke"))
	if !c.post {
		fail(405, "method_not_allowed")
	}
	allow(c.uid != "" && c.session != "" && c.identity.Subject != "")
	valid(len(c.body) == 0 && c.r.URL.RawQuery == "")
	ctx, cancel := context.WithTimeout(c.r.Context(), 12*time.Second)
	defer cancel()
	s := c.auth.sender
	lock := &s.slots[c.session[0]%64]
	lock.Lock()
	defer lock.Unlock()
	var blob []byte
	if !exists(s.db.QueryRowContext(ctx, `SELECT sealed FROM oauth_tokens JOIN oidc_sessions USING(digest)
 WHERE digest=$1 AND issuer=$2 AND client=$3 AND subject=$4 AND sid=$5 AND expires>extract(epoch FROM now()) AND expires_at>$6`,
		c.session, s.p.issuer, s.p.client, c.identity.Subject, c.identity.SID, now()).Scan(&blob)) {
		fail(403, "delegation_reauthorization_required")
	}
	parent := s.p.open(c.session, blob).Access
	priv, j := senderKey(s.ring(ctx).Active)
	k := senderSigner{priv, j}
	aud := s.meetingAudience
	key := senderCacheKey{c.session, digest(parent), aud, meetingsRead, str(j["kid"])}
	t := s.cached(key)
	if t.until <= time.Now().Unix()+5 {
		t = s.exchange(ctx, k, parent, c.identity.Subject, aud, meetingsRead)
		s.store(key, t)
	}
	if path == "/sender/meetings/revoke" {
		s.store(key, senderToken{})
		s.revoke(ctx, k, t.value, aud)
		return M{"revocation_scope": "delegation_target"}
	}
	r, e := http.NewRequestWithContext(ctx, "GET", s.meetingOrigin+"/api/v1/meetings", nil)
	check(e)
	k.sign(r, "", t.value)
	status, _, data := s.send(r, 1<<20)
	if status == 401 || status == 403 {
		s.store(key, senderToken{})
		fail(403, "delegation_target_denied")
	}
	if status != 200 {
		fail(502, "delegation_target_failed")
	}
	return meetingList(data)
}

// Return only meeting metadata, never media credentials, headers or raw errors.
func meetingList(data []byte) M {
	var result any
	if json.Unmarshal(data, &result) != nil {
		fail(502, "invalid_meeting_response")
	}
	if m, ok := result.(M); ok {
		result = m["items"]
	}
	rows, ok := result.([]any)
	if !ok {
		fail(502, "invalid_meeting_response")
	}
	items := make([]M, 0, len(rows))
	for _, v := range rows {
		m, ok := v.(M)
		if !ok || str(m["id"]) == "" {
			fail(502, "invalid_meeting_response")
		}
		items = append(items, M{"id": m["id"], "title": str(m["title"]), "status": str(m["status"])})
	}
	return M{"items": items}
}
