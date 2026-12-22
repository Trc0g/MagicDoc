package main

import (
	"crypto/rand"
	"crypto/rsa"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestRegisteredClientsDiscovery(t *testing.T) {
	for key, bad := range (M{"approval_mode": "admin_policy", "dpop_key_registration_required": true, "dpop_key_source": "manual", "sender_jwks_path": "https://other.invalid/", "target_audience_suffix": "-service", "token_endpoint_nonce_required": false, "revocation_endpoint_nonce_required": false, "revocation_guarantee": "none"}) {
		t.Run(key, func(t *testing.T) {
			p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
				m := mockDiscovery("http://" + r.Host)
				obj(m["magicchat_delegation"])[key] = bad
				respond(w, 200, m)
			})
			if optional(p.discoverDelegation) {
				t.Fatal("accepted incompatible discovery")
			}
		})
	}
}

func TestSenderRotation(t *testing.T) {
	r := senderRing{}
	r.rotate("init")
	_, a := senderKey(r.Active)
	r.rotate("prepare")
	_, b := senderKey(r.Pending)
	r.rotate("activate")
	_, active := senderKey(r.Active)
	if active["kid"] != b["kid"] || r.Previous["kid"] != a["kid"] || r.Pending != nil || optional(func() { r.rotate("retire") }) {
		t.Fatal("invalid rollover")
	}
	r.SwitchedAt -= 311
	r.rotate("retire")
	if r.Previous != nil {
		t.Fatal("old key retained")
	}
}

func TestSender(t *testing.T) {
	db := testDatabase(t)
	signing, err := rsa.GenerateKey(rand.Reader, 2048)
	check(err)
	var seen, issued sync.Map
	var exchanges, revokes, calls atomic.Int32
	var wrong, redirect atomic.Bool
	var target string
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := "https://" + r.Host
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			respond(w, 200, mockDiscovery(origin))
			return
		case "/oidc/jwks":
			if r.URL.RequestURI() != delegationKeys {
				t.Error("wrong JWKS")
			}
			respond(w, 200, M{"keys": []M{{"kid": "issuer", "kty": "RSA", "n": raw(signing.N.Bytes()), "e": "AQAB"}}})
			return
		case "/integrations/v1/sessions/check":
			mockSessions(w, r)
			return
		}
		h, m := joseParts(r.Header.Get("DPoP"))
		pub, thumb := proofKey(obj(h["jwk"]))
		sig, e := jwt.Parse(r.Header.Get("DPoP"), func(*jwt.Token) (any, error) { return pub, nil }, jwt.WithValidMethods([]string{"ES256"}))
		_, repeat := seen.LoadOrStore(m["jti"], true)
		if e != nil || !sig.Valid || repeat || h["typ"] != "dpop+jwt" || m["htu"] != origin+r.URL.Path || m["htm"] != r.Method || r.Header.Get("Cookie") != "" {
			t.Error("bad proof")
		}
		u, pw, ok := r.BasicAuth()
		if !ok || u != "magicdoc" || pw != "secret" || m["ath"] != nil {
			t.Error("bad client authentication")
		}
		if m["nonce"] == nil {
			w.Header().Set("DPoP-Nonce", digest(r.URL.Path))
			respond(w, 400, M{"error": "use_dpop_nonce"})
			return
		}
		if m["nonce"] != digest(r.URL.Path) {
			t.Error("nonce scope")
		}
		switch r.URL.Path {
		case "/oidc/token":
			exchanges.Add(1)
			sub := strings.TrimPrefix(r.FormValue("subject_token"), "access-")
			if r.FormValue("scope") != meetingsRead || r.FormValue("audience") != "conference-api" || r.FormValue("grant_type") != exchangeGrant || r.FormValue("subject_token_type") != accessTokenType {
				t.Error("exchange form")
			}
			if wrong.Load() {
				sub = "other"
			}
			now := time.Now().Unix()
			tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"iss": origin, "aud": "conference-api", "iat": now, "exp": now + 240, "sub": sub, "sid": id() + id(), "client_id": "magicdoc", "jti": id(), "scope": meetingsRead, "cnf": M{"jkt": thumb}})
			tok.Header["kid"] = "issuer"
			tok.Header["typ"] = "at+jwt"
			signed, e := tok.SignedString(signing)
			check(e)
			issued.Store(signed, thumb)
			respond(w, 200, M{"access_token": signed, "expires_in": 239, "scope": meetingsRead, "token_type": "DPoP", "issued_token_type": accessTokenType})
		case "/oidc/revoke":
			revokes.Add(1)
			if _, ok := issued.Load(r.FormValue("token")); !ok || r.FormValue("delegation_audience") != "conference-api" {
				t.Error("revocation")
			}
			respond(w, 200, M{"revocation_scope": "delegation_target"})
		default:
			t.Error("unknown route")
		}
	}))
	defer mock.Close()
	resource := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		access := strings.TrimPrefix(r.Header.Get("Authorization"), "DPoP ")
		thumb, ok := issued.Load(access)
		if !ok || r.URL.Path != "/api/v1/meetings" || r.Method != "GET" || r.Header.Get("Cookie") != "" {
			t.Error("unexpected request")
			return
		}
		jti := verifyResourceProof(r, target, access, thumb.(string))
		if _, repeat := seen.LoadOrStore(jti, true); repeat {
			t.Error("proof replayed")
		}
		if redirect.Load() {
			http.Redirect(w, r, mock.URL+"/steal", 302)
			return
		}
		respond(w, 200, M{"items": []M{{"id": "meeting", "title": "demo", "token": "private"}}})
	}))
	defer resource.Close()
	target = resource.URL
	t.Setenv("MAGICDOC_MEETING_ORIGIN", target)
	t.Setenv("MAGICDOC_MEETING_CLIENT_ID", "conference")
	p := &provider{client: "magicdoc", secret: "secret", issuer: mock.URL, http: mock.Client(), origin: "https://docs.invalid", cookie: "test"}
	p.sessions.token = serviceToken{value: "machine", until: now() + 60000}
	a := &app{db: db, auth: p}
	anon := browser{t, a, map[string]*http.Cookie{}}
	anon.send(senderJWKSPath, nil, 404)
	p.manageKeys(db, "init")
	p.sender = newSender(p, db)
	keys := func() []any { return arr(anon.api(senderJWKSPath, nil, 200)["keys"]) }
	old := obj(keys()[0])
	only(old, "kty", "crv", "x", "y", "kid")
	p.manageKeys(db, "init")
	if obj(keys()[0])["kid"] != old["kid"] {
		t.Fatal("key not persistent")
	}
	login := func() browser {
		code, sub := token(), id()
		sk := digest(p.origin + "|" + code)
		tx, e := db.Begin()
		check(e)
		defer tx.Rollback()
		_, e = tx.Exec("INSERT INTO workspace_users VALUES($1,$1)", sub)
		check(e)
		_, e = tx.Exec("INSERT INTO oidc_sessions VALUES($1,$2,'magicdoc',$3,'sid',$3,'',$4,$4)", sk, p.issuer, sub, time.Now().Unix()+120)
		check(e)
		p.remember(tx, sk, M{"access_token": "access-" + sub, "expires_in": float64(300)})
		check(tx.Commit())
		return browser{t, a, map[string]*http.Cookie{"test": {Name: "test", Value: code}}}
	}
	b := login()
	const path = "/sender/meetings"
	anon.send(path, M{}, 401)
	b.send(path, M{"url": "https://other.invalid"}, 400)
	b.send(path, nil, 405)
	for range 2 {
		result := b.send(path, M{}, 200)
		if strings.Contains(result.Body.String(), "private") || !strings.Contains(result.Body.String(), "demo") {
			t.Fatal("unexpected meeting fields")
		}
	}
	login().send(path, M{}, 200)
	if calls.Load() != 3 || exchanges.Load() != 2 {
		t.Fatal("session cache isolation")
	}
	b.send(path+"/revoke", M{}, 200)
	if revokes.Load() != 1 {
		t.Fatal("not revoked")
	}
	wrong.Store(true)
	b.send(path, M{}, 502)
	if calls.Load() != 3 {
		t.Fatal("sent token for other user")
	}
	wrong.Store(false)
	b.send(path, M{}, 200)
	p.manageKeys(db, "prepare")
	if len(keys()) != 2 || obj(keys()[0])["kid"] != old["kid"] {
		t.Fatal("staging")
	}
	p.manageKeys(db, "activate")
	if len(keys()) != 2 || obj(keys()[1])["kid"] != old["kid"] {
		t.Fatal("activation")
	}
	before := exchanges.Load()
	redirect.Store(true)
	b.send(path, M{}, 502)
	if exchanges.Load() != before+1 {
		t.Fatal("token reused with new key")
	}
}

func TestSenderChallengeBound(t *testing.T) {
	for _, multi := range []bool{false, true} {
		var count atomic.Int32
		p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
			count.Add(1)
			w.Header().Add("DPoP-Nonce", "challenge")
			if multi {
				w.Header().Add("DPoP-Nonce", "another")
			}
			respond(w, 400, M{"error": "use_dpop_nonce"})
		})
		k, j := senderKey(generateSenderKey())
		s := &senderService{p: p}
		if optional(func() { s.form(t.Context(), senderSigner{k, j}, "/oidc/token", nil) }) {
			t.Fatal("accepted bad nonce")
		}
		if (multi && count.Load() != 1) || (!multi && count.Load() != 2) {
			t.Fatal("nonce retries")
		}
	}
}
func TestSenderTargetConfig(t *testing.T) {
	for _, value := range []string{"http://example.com", "https://example.com/path", "https://u@example.com", "https://example.com?target=x", "https://example.com#token"} {
		t.Setenv("MAGICDOC_MEETING_ORIGIN", value)
		if optional(func() { newSender(&provider{}, nil) }) {
			t.Error("accepted invalid origin")
		}
	}
}
