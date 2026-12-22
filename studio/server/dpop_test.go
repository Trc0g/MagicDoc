package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"github.com/golang-jwt/jwt/v5"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type testSource struct {
	key   *ecdsa.PrivateKey
	jwk   M
	thumb string
}

func newSource() testSource {
	k, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	check(e)
	jwk := M{"kty": "EC", "crv": "P-256", "x": raw(k.X.FillBytes(make([]byte, 32))), "y": raw(k.Y.FillBytes(make([]byte, 32)))}
	return testSource{k, jwk, digest(encode(jwk))}
}
func (s testSource) proof(method, target, access string, extra M) string {
	m := jwt.MapClaims{"jti": id(), "iat": time.Now().Unix(), "htm": method, "htu": target, "ath": digest(access)}
	for k, v := range extra {
		m[k] = v
	}
	t := jwt.NewWithClaims(jwt.SigningMethodES256, m)
	t.Header["typ"] = "dpop+jwt"
	t.Header["jwk"] = s.jwk
	value, e := t.SignedString(s.key)
	check(e)
	return value
}
func mockDiscovery(issuer string) M {
	return M{"issuer": issuer, "grant_types_supported": []string{exchangeGrant}, "access_token_signing_alg_values_supported": []string{"RS256"}, "dpop_signing_alg_values_supported": []string{"ES256"}, "magicchat_delegation": M{
		"approval_mode": "registered_clients", "dpop_key_registration_required": false,
		"dpop_key_source": "callback_origin_jwks", "sender_jwks_path": senderJWKSPath, "target_audience_suffix": "-api",
		"token_endpoint_nonce_required": true, "revocation_endpoint_nonce_required": true, "target_revocation_parameter": "delegation_audience", "target_revocation_response_field": "revocation_scope", "long_lived_connections_supported": false, "version": 1, "jwks_uri": issuer + delegationKeys, "sessions_check_token_id_supported": true, "memberships_check_token_id_supported": true, "max_check_batch_size": 100, "max_lease_seconds": 5, "resource_request_profile": "bounded_http", "revocation_guarantee": "new_operation_admission"}}
}
func TestProofBinding(t *testing.T) {
	s := newSource()
	const origin = "https://doc.invalid"
	const target = origin + "/openapi/v1/documents"
	r := httptest.NewRequest(http.MethodGet, target+"?q=hello", nil)
	r.Host = "bogus.invalid"
	verify := func() bool { return optional(func() { verifyResourceProof(r, origin, "access", s.thumb) }) }
	r.Header.Set("DPoP", s.proof("GET", target, "access", nil))
	if !verify() {
		t.Fatal("expected valid proof")
	}
	r.Header.Add("DPoP", r.Header.Get("DPoP"))
	if verify() {
		t.Fatal("duplicate header")
	}
	for _, extra := range []M{{"iat": time.Now().Unix() - 61}, {"iat": time.Now().Unix() + 10}, {"htu": target + "?q=hello"}, {"htm": "POST"}, {"jti": "short"}, {"ath": digest("other")}} {
		r.Header.Set("DPoP", s.proof("GET", target, "access", extra))
		if verify() {
			t.Fatal(extra)
		}
	}
	r.Header.Set("DPoP", newSource().proof("GET", target, "access", nil))
	if verify() {
		t.Fatal("wrong key")
	}
	s.jwk["d"] = "private"
	r.Header.Set("DPoP", s.proof("GET", target, "access", nil))
	if verify() {
		t.Fatal("private key")
	}
	for _, s := range []string{`{"iat":1,"iat":2}`, `{"jwk":{"x":1,"X":2}}`, `{"cnf":{"jkt":"a","jkt":"b"}}`} {
		if optional(func() { strictSegment(raw([]byte(s))) }) {
			t.Fatal("duplicate claim", s)
		}
	}
}
func TestSharedProofConsumption(t *testing.T) {
	db := testDatabase(t)
	req := httptest.NewRequest("GET", "https://doc.invalid/openapi/v1/documents", nil)
	jkt, jti := digest(id()), id()
	p := &provider{}
	p.replay.init(db, t.TempDir())
	results := make(chan bool, 12)
	for i := 0; i < cap(results); i++ {
		go func() {
			c := request{app: &app{db: db, auth: p}, r: req}
			results <- optional(func() { c.consumeProof(jkt, jti) })
		}()
	}
	allowed := 0
	for i := 0; i < cap(results); i++ {
		if <-results {
			allowed++
		}
	}
	if allowed != 1 {
		t.Fatalf("%d proof registrations", allowed)
	}
}
func TestNoBearer(t *testing.T) {
	a := app{auth: &provider{}}
	t.Setenv("MAGICDOC_OPENAPI", "1")
	for _, scheme := range []string{"Bearer", "DPoP"} {
		r := httptest.NewRequest("GET", "https://doc.invalid/openapi/v1/documents", nil)
		r.Header.Set("Authorization", scheme+" invalid")
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != 401 || !strings.HasPrefix(w.Header().Get("WWW-Authenticate"), "DPoP ") {
			t.Fatal(w.Code)
		}
	}
}

func TestReplayFaultSurvivesRestart(t *testing.T) {
	db := testDatabase(t)
	dir := t.TempDir()
	p := new(provider)
	p.replay.init(db, dir)
	if !p.replay.ready() {
		t.Fatal("missing replay initialization")
	}
	if e := os.WriteFile(filepath.Join(dir, "primary"), []byte("different-writer"), 0600); e != nil {
		t.Fatal(e)
	}
	if p.replay.ready() {
		t.Fatal("changed database accepted")
	}
	if e := os.WriteFile(filepath.Join(dir, "primary"), []byte(p.replay.primary), 0600); e != nil {
		t.Fatal(e)
	}
	other := new(provider)
	other.replay.init(db, dir)
	if other.replay.ready() {
		t.Fatal("restart cleared fault")
	}
}

func TestDelegatedChecks(t *testing.T) {
	var calls, exchanges atomic.Int32
	var left atomic.Bool
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oidc/token":
			exchanges.Add(1)
			respond(w, 200, M{"access_token": "renewed", "expires_in": 300})
		case "/integrations/v1/sessions/check":
			calls.Add(1)
			if r.Header.Get("Authorization") != "Bearer renewed" {
				w.WriteHeader(401)
				return
			}
			var req struct{ Sessions []checkKey }
			check(json.NewDecoder(r.Body).Decode(&req))
			items := []M{}
			for _, k := range req.Sessions {
				if k.TokenID == "" {
					t.Error("mixed batch")
				}
				items = append(items, M{"subject": k.Subject, "sid": k.SID, "token_id": k.TokenID, "active": true, "delegation_active": true, "audience": "custom-doc-api", "client_id": "magicchat", "scope": "magicdoc.documents.read", "dpop_jkt": "fingerprint", "token_expires_at": time.Now().Add(time.Minute), "valid_until": time.Now().Add(time.Minute)})
			}
			respond(w, 200, M{"valid_until": time.Now().Add(time.Minute), "sessions": items})
		case "/integrations/v1/memberships/check":
			var req struct{ Checks []checkKey }
			check(json.NewDecoder(r.Body).Decode(&req))
			k := req.Checks[0]
			until := time.Now().Add(4 * time.Second)
			if left.Load() {
				until = time.Now().Add(-time.Second)
			}
			respond(w, 200, M{"items": []M{{"subject": k.Subject, "sid": k.SID, "token_id": k.TokenID, "group_id": k.Group, "member": !left.Load(), "valid_until": until}}})
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	})
	p.client = "custom-doc"
	for _, q := range []*checkQueue{&p.apiSessions, &p.apiMemberships} {
		q.token.value = "old"
		q.token.until = now() + 30000
	}
	keys := []checkKey{{Subject: "u", SID: "s", TokenID: "a"}, {Subject: "u", SID: "s", TokenID: "b"}}
	start := now()
	rs := p.apiSessions.lookup(t.Context(), p, keys)
	if len(rs) != 2 || !rs[keys[0]].allowed || rs[keys[0]].until > start+5010 || exchanges.Load() != 1 || calls.Load() != 2 {
		t.Fatalf("unexpected delegated batch %+v", rs)
	}
	if p.sessions.current(keys[0]) {
		t.Fatal("delegation leaked into browser cache")
	}
	k := keys[0]
	k.Group = "group"
	q := &p.apiMemberships
	if !q.lookup(t.Context(), p, []checkKey{k})[k].allowed {
		t.Fatal("membership")
	}
	left.Store(true)
	q.mu.Lock()
	e := q.entries[k]
	q.enqueue(p, e)
	done := e.ready
	q.mu.Unlock()
	<-done
	if q.current(k) {
		t.Fatal("negative membership did not evict positive lease")
	}
}

func TestDiscoveryFailClosed(t *testing.T) {
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/.well-known/openid-configuration" {
			t.Error("fell back to login keys")
		}
		respond(w, 200, M{"issuer": "http://" + r.Host, "grant_types_supported": []string{"authorization_code"}})
	})
	if optional(p.discoverDelegation) {
		t.Fatal("accepted legacy issuer")
	}
}

func TestOnlineBinding(t *testing.T) {
	db := testDatabase(t)
	p := &provider{}
	p.replay.init(db, t.TempDir())
	t.Setenv("MAGICDOC_DELEGATION_CLIENTS", "magicchat, meeting-backend")
	key := checkKey{Subject: "u", SID: "s", TokenID: "id"}
	exp := time.Now().Unix() + 120
	expected := delegationBinding("meeting-backend", "magicdoc.documents.read", "thumb", exp)
	q := &p.apiSessions
	q.entries = map[checkKey]*leaseEntry{key: {key: key, leaseResult: leaseResult{allowed: true, binding: expected, until: now() + 4000}}}
	c := request{app: &app{db: db, auth: p}, r: httptest.NewRequest("GET", "https://doc.invalid/openapi/v1/documents", nil), identity: key, sourceClient: "meeting-backend", delegationExp: exp, tokenBinding: expected}
	c.authorizeDelegation()
	for _, binding := range []string{
		delegationBinding("magicchat", "magicdoc.documents.read", "thumb", exp),
		delegationBinding("meeting-backend", "magicdoc.documents.write", "thumb", exp),
		delegationBinding("meeting-backend", "magicdoc.documents.read", "wrong", exp),
		delegationBinding("meeting-backend", "magicdoc.documents.read", "thumb", exp+1),
	} {
		c.tokenBinding = binding
		if optional(c.authorizeDelegation) || c.liveSession() {
			t.Fatal("lease accepted mismatched credentials")
		}
	}
	c.tokenBinding = expected
	c.sourceClient = "other"
	if optional(c.authorizeDelegation) {
		t.Fatal("unapproved source")
	}
}
