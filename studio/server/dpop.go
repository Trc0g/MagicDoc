package main

import (
	"bytes"

	"crypto/ecdsa"
	"crypto/elliptic"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
)

const delegationKeys = "/oidc/jwks?purpose=delegation"
const exchangeGrant = "urn:ietf:params:oauth:grant-type:token-exchange"
const senderJWKSPath = "/.well-known/magicchat-delegation-jwks.json"

func (p *provider) audience() string { return p.client + "-api" }

func supports(v any, want string) bool {
	list, _ := v.([]any)
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

// Never follow a key URL supplied by a token or switch back to login keys.
func (p *provider) discoverDelegation() {
	m := p.call("/.well-known/openid-configuration", "", nil)
	d, _ := m["magicchat_delegation"].(M)
	if m["issuer"] != p.issuer || !supports(m["grant_types_supported"], exchangeGrant) ||
		!supports(m["dpop_signing_alg_values_supported"], "ES256") || !supports(m["access_token_signing_alg_values_supported"], "RS256") ||
		d["approval_mode"] != "registered_clients" || d["dpop_key_registration_required"] != false ||
		d["dpop_key_source"] != "callback_origin_jwks" || d["sender_jwks_path"] != senderJWKSPath ||
		d["target_audience_suffix"] != "-api" || d["token_endpoint_nonce_required"] != true ||
		d["revocation_endpoint_nonce_required"] != true || d["target_revocation_parameter"] != "delegation_audience" ||
		d["target_revocation_response_field"] != "revocation_scope" || d["long_lived_connections_supported"] != false ||
		d["version"] != float64(1) || d["jwks_uri"] != p.issuer+delegationKeys ||
		d["sessions_check_token_id_supported"] != true || d["memberships_check_token_id_supported"] != true ||
		d["max_check_batch_size"] != float64(batchSize) || d["max_lease_seconds"] != float64(5) ||
		d["resource_request_profile"] != "bounded_http" || d["revocation_guarantee"] != "new_operation_admission" {
		fail(503, "delegation_unavailable")
	}
}

// Reject ambiguous JOSE input before the JWT library decodes it into structs.
// JSON member names are case sensitive; Go's struct decoder also accepts aliases.
func strictSegment(s string) M {
	data := decode(s)
	valid(raw(data) == s && utf8.Valid(data) && json.Valid(data))
	d := json.NewDecoder(bytes.NewReader(data))
	var walk func(int)
	walk = func(depth int) {
		valid(depth < 12)
		t, e := d.Token()
		valid(e == nil)
		switch t {
		case json.Delim('{'):
			seen := map[string]bool{}
			for d.More() {
				key, e := d.Token()
				name, ok := key.(string)
				valid(e == nil && ok && !seen[strings.ToLower(name)])
				seen[strings.ToLower(name)] = true
				walk(depth + 1)
			}
			_, e = d.Token()
			valid(e == nil)
		case json.Delim('['):
			for d.More() {
				walk(depth + 1)
			}
			_, e = d.Token()
			valid(e == nil)
		}
	}
	walk(0)
	var m M
	valid(json.Unmarshal(data, &m) == nil && m != nil)
	return m
}
func joseParts(compact string) (M, M) {
	valid(len(compact) <= 8192 && !strings.ContainsAny(compact, " ,\r\n\t"))
	parts := strings.Split(compact, ".")
	valid(len(parts) == 3 && raw(decode(parts[2])) == parts[2])
	return strictSegment(parts[0]), strictSegment(parts[1])
}
func only(m M, fields ...string) {
	for key := range m {
		valid(slices.Contains(fields, key))
	}
}
func proofKey(j M) (*ecdsa.PublicKey, string) {
	only(j, "kty", "crv", "x", "y", "kid", "alg", "use")
	valid(j["kty"] == "EC" && j["crv"] == "P-256" && (j["alg"] == nil || j["alg"] == "ES256") && (j["use"] == nil || j["use"] == "sig"))
	coord := func(k string) *big.Int {
		s := str(j[k])
		b := decode(s)
		valid(len(b) == 32 && raw(b) == s)
		return new(big.Int).SetBytes(b)
	}
	k := &ecdsa.PublicKey{Curve: elliptic.P256(), X: coord("x"), Y: coord("y")}
	valid(k.Curve.IsOnCurve(k.X, k.Y))
	fingerprint := digest(fmt.Sprintf(`{"crv":"P-256","kty":"EC","x":"%s","y":"%s"}`, j["x"], j["y"]))
	return k, fingerprint
}

func verifyResourceProof(r *http.Request, origin, access, thumb string) string {
	values := r.Header.Values("DPoP")
	valid(len(values) == 1)
	compact := values[0]
	header, m := joseParts(compact)
	only(header, "typ", "alg", "jwk")
	valid(header["typ"] == "dpop+jwt" && header["alg"] == "ES256")
	pub, jkt := proofKey(obj(header["jwk"]))
	valid(jkt == thumb)
	t, e := jwt.Parse(compact, func(*jwt.Token) (any, error) { return pub, nil }, jwt.WithValidMethods([]string{"ES256"}), jwt.WithoutClaimsValidation())
	valid(e == nil && t.Valid)
	// The proxy preserves the incoming escaped path. Never derive htu from Host.
	u := r.URL
	valid(path.Clean(u.Path) == u.Path && !strings.ContainsAny(u.Path, "\\\x00") && u.EscapedPath() == (&url.URL{Path: u.Path}).EscapedPath())
	valid(m["htm"] == r.Method && m["htu"] == origin+u.EscapedPath() && m["ath"] == digest(access))
	iat, ok := m["iat"].(float64)
	now := time.Now()
	valid(ok && iat == float64(int64(iat)) && !time.Unix(int64(iat), 0).Before(now.Add(-60*time.Second)) && !time.Unix(int64(iat), 0).After(now.Add(5*time.Second)))
	jti := str(m["jti"])
	valid(len(jti) >= 22 && len(jti) <= 128)
	for _, c := range jti {
		valid(c >= 33 && c <= 126)
	}
	return jti
}

func delegationBinding(client, scope, jkt string, exp int64) string {
	return digest(encode([]any{client, scope, jkt, exp}))
}
