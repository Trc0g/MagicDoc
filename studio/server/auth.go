package main

import (
	"bytes"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"github.com/golang-jwt/jwt/v5"
	"io"
	"log"
	"math/big"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

//go:embed signed_out.html
var signedOutPage string

type provider struct {
	policyConfig                           sessionPolicy
	sender                                 *senderService
	replay                                 replayGuard
	gate                                   admissionGate
	apiKeys                                signingKeys
	issuer, client, origin, secret, cookie string
	loginOnly                              bool
	http                                   *http.Client
	mu                                     sync.Mutex
	sessions, memberships                  checkQueue
	apiSessions, apiMemberships            checkQueue
	directory                              bool
	cards                                  bool
	nextDirectoryGC                        int64
	groupCache                             map[string]*directorySession
}

func (p *provider) validateOrigins() {
	for _, origin := range []string{p.issuer, p.origin} {
		u, e := url.Parse(origin)
		if e != nil || u.Hostname() == "" || origin != u.Scheme+"://"+u.Host || u.User != nil {
			log.Fatal("Invalid OIDC origin")
		}
		if u.Scheme != "https" {
			ip, _ := netip.ParseAddr(u.Hostname())
			if origin == p.issuer || u.Scheme != "http" || origin != os.Getenv("MAGICDOC_OIDC_LAN_HTTP_ORIGIN") || !ip.Is4() || !ip.IsPrivate() || u.Port() == "" {
				log.Fatal("HTTPS required")
			}
			p.cookie = "magicdoc-lan-" + digest(origin)[:12]
		}
	}
}

func configure() *provider {
	p := &provider{issuer: strings.TrimRight(os.Getenv("MAGICDOC_OIDC_ISSUER"), "/"), client: os.Getenv("MAGICDOC_OIDC_CLIENT_ID"), secret: os.Getenv("MAGICDOC_OIDC_CLIENT_SECRET"), origin: strings.TrimRight(os.Getenv("MAGICDOC_OIDC_ORIGIN"), "/"), cookie: "__Host-magicdoc", directory: os.Getenv("MAGICDOC_OIDC_DIRECTORY") == "1", cards: os.Getenv("MAGICDOC_OIDC_CARDS") == "1", groupCache: map[string]*directorySession{}}
	if path := os.Getenv("MAGICDOC_OIDC_CLIENT_SECRET_FILE"); path != "" {
		b, e := os.ReadFile(path)
		check(e)
		p.secret = strings.TrimRight(string(b), "\r\n")
	}
	if p.client+p.issuer+p.origin+p.secret == "" && os.Getenv("MAGICDOC_OIDC_CLIENT_SECRET_FILE") == "" {
		return nil
	}
	if p.client == "" {
		log.Fatal("Missing OIDC client ID")
	}
	p.loginOnly = strings.TrimSpace(p.secret) == ""
	policy, err := sessionConfig()
	if err != nil {
		log.Fatal(err)
	}
	p.policyConfig = policy
	p.validateOrigins()
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConnsPerHost = 80
	if path := os.Getenv("MAGICDOC_OIDC_CA_FILE"); path != "" {
		pem, e := os.ReadFile(path)
		check(e)
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(pem) {
			log.Fatal("invalid OIDC CA")
		}
		t.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	}
	p.http = &http.Client{Transport: t, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return p
}
func (p *provider) call(path, bearer string, data any) M {
	method := "GET"
	var body io.Reader
	form, ok := data.(url.Values)
	if data != nil {
		method = "POST"
		if ok {
			body = strings.NewReader(form.Encode())
		} else {
			body = bytes.NewBufferString(encode(data))
		}
	}
	r, e := http.NewRequest(method, p.issuer+path, body)
	check(e)
	if ok {
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.SetBasicAuth(url.QueryEscape(p.client), url.QueryEscape(p.secret))
	} else if data != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		r.Header.Set("Authorization", "Bearer "+bearer)
	}
	client := p.http
	if strings.HasSuffix(path, "/check") || form.Get("grant_type") == "client_credentials" {
		// Keep the check within the early renewal window. Do not shorten the shared
		// OAuth client timeout for user login or refresh-token rotation.
		bounded := *client
		if bounded.Timeout == 0 || bounded.Timeout > time.Second {
			bounded.Timeout = time.Second
		}
		client = &bounded
	}
	res, e := client.Do(r)
	if e != nil {
		fail(503, "即应暂时不可用")
	}
	defer res.Body.Close()
	if res.StatusCode == 401 {
		switch path {
		case "/integrations/v1/sessions/check":
			p.sessions.token.reject(bearer)
			p.apiSessions.token.reject(bearer)
			fail(503, "service_unauthorized")
		case "/integrations/v1/memberships/check":
			p.memberships.token.reject(bearer)
			p.apiMemberships.token.reject(bearer)
			fail(503, "service_unauthorized")
		}
	}
	if res.StatusCode != 200 {
		if path == "/integrations/v1/notifications" {
			return M{"notificationHTTP": res.StatusCode}
		}
		fail(503, "即应请求失败")
	}
	var v M
	check(json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&v))
	return v
}
func (p *provider) exchange(v url.Values) M { return p.call("/oidc/token", "", v) }
func decode(s string) []byte {
	v, e := base64.RawURLEncoding.DecodeString(s)
	valid(e == nil)
	return v
}
func signingKey(t *jwt.Token, keys []any) *rsa.PublicKey {
	kid := str(t.Header["kid"])
	valid(kid != "" && t.Header["crit"] == nil)
	var public *rsa.PublicKey
	for _, item := range keys {
		k := obj(item)
		if k["kid"] != kid || k["kty"] != "RSA" || k["alg"] != nil && k["alg"] != "RS256" || k["use"] != nil && k["use"] != "sig" {
			continue
		}
		n := new(big.Int).SetBytes(decode(str(k["n"])))
		exp := new(big.Int).SetBytes(decode(str(k["e"])))
		valid(public == nil && n.BitLen() >= 2048 && exp.BitLen() <= 31 && exp.Int64() >= 3)
		public = &rsa.PublicKey{N: n, E: int(exp.Int64())}
	}
	valid(public != nil)
	return public
}

func (p *provider) verify(s string) M {
	t, e := jwt.Parse(s, func(t *jwt.Token) (any, error) {
		valid(!strings.EqualFold(str(t.Header["typ"]), "at+jwt"))
		return signingKey(t, arr(p.call("/oidc/jwks", "", nil)["keys"])), nil
	}, jwt.WithValidMethods([]string{"RS256"}), jwt.WithIssuer(p.issuer), jwt.WithAudience(p.client), jwt.WithExpirationRequired(), jwt.WithIssuedAt(), jwt.WithLeeway(30*time.Second))
	valid(e == nil && t.Valid)
	m := M(t.Claims.(jwt.MapClaims))
	aud, _ := t.Claims.GetAudience()
	valid(len(aud) == 1 && aud[0] == p.client)
	exp, iat := number(m["exp"]), number(m["iat"])
	valid(exp > time.Now().Unix() && exp > iat && exp-iat <= 330 && str(m["sub"]) != "" && str(m["sid"]) != "" && (m["azp"] == nil || m["azp"] == p.client))
	return m
}
func (c *request) loadSession() {
	p := c.auth
	s := c.cookie(p.cookie)
	if s == "" {
		return
	}
	c.session = digest(p.origin + "|" + s)
	if !exists(c.db.QueryRowContext(c.r.Context(), `SELECT s.user_id,u.display_name,s.avatar,s.subject,s.sid,
 floor(least(s.expires,s.issued_at+$4))::bigint,
 s.authorized_at<=extract(epoch from now())-82800,
 CASE WHEN $5 THEN NOT EXISTS(SELECT 1 FROM oauth_tokens WHERE digest=$1 AND expires_at>$6) ELSE false END
 FROM oidc_sessions s JOIN workspace_users u ON u.id=s.user_id WHERE digest=$1 AND issuer=$2 AND client=$3 AND expires>extract(epoch from now()) AND issued_at+$4>extract(epoch from now())`, c.session, p.issuer, p.client, p.policy().maximum, c.r.URL.Path == "/auth/session" || strings.HasPrefix(c.r.URL.Path, bootstrapPath), now()).Scan(&c.uid, &c.name, &c.avatar, &c.identity.Subject, &c.identity.SID, &c.deadline, &c.grantDue, &c.grantExpired)) {
		return
	}
	if p.lease(c.r.Context(), c.identity) == 0 {
		c.logout()
		c.uid = ""
	}
}
func (p *provider) invalidate(k checkKey) {
	p.sessions.mu.Lock()
	delete(p.sessions.entries, k)
	p.sessions.mu.Unlock()
	p.memberships.invalidate(k.Subject, k.SID)
	p.apiSessions.invalidate(k.Subject, k.SID)
	p.apiMemberships.invalidate(k.Subject, k.SID)
}
func (c *request) logout() {
	_, e := c.db.Exec("DELETE FROM oidc_sessions WHERE digest=$1", c.session)
	check(e)
	c.auth.forget(c.session)
	c.auth.invalidate(c.identity)
}

var nextPath = regexp.MustCompile(`^/studio/(docs/[a-f0-9]{32})?(\?[^#\s\\]*)?$`)
var opaque = regexp.MustCompile("^[a-zA-Z0-9_-]{43}$")

func (c *request) redirect(to string) { c.w.Header().Set("Location", to); c.w.WriteHeader(303) }
func (c *request) login(callback bool) {
	p := c.auth
	q := c.r.URL.Query()
	redirect := p.origin + "/studio/auth/callback"
	u, _ := url.Parse(p.origin)
	if u.Scheme == "http" {
		allow(c.r.Host == u.Host)
	}
	key := func(state, binding string) string {
		return digest(encode([]string{p.issuer, p.client, redirect, state, binding}))
	}
	if !callback {
		state, nonce, v, binding := token(), token(), token(), token()
		target := q.Get("next")
		if !nextPath.MatchString(target) {
			target = "/studio/"
		}
		_, e := c.db.Exec("DELETE FROM oidc_login WHERE expires<=extract(epoch from now())")
		check(e)
		renew, silentCookie, expected := c.session, "", ""
		if c.r.URL.Path == "/auth/silent" {
			// Bind the login attempt to the cookie present at initiation, even if expired.
			renew = ""
			silentCookie = digest(p.origin + "|" + c.cookie(p.cookie))
			expected = c.r.Header.Get("X-MagicDoc-Account")
			valid(expected == "" || docID.MatchString(expected))
		}
		_, e = c.db.Exec(`INSERT INTO oidc_login
   (digest,verifier,nonce,destination,expires,renew_session,silent_cookie,expected_user)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, key(state, binding), v, nonce, target, time.Now().Unix()+600, renew, silentCookie, expected)
		check(e)
		scope := "openid profile"
		if p.directory {
			scope += " directory.users.read directory.groups.read"
			if p.cards {
				scope += " messages.documents.send"
			}
		}
		params := url.Values{"response_type": {"code"}, "client_id": {p.client}, "redirect_uri": {redirect}, "state": {state}, "nonce": {nonce}, "scope": {scope}, "code_challenge": {digest(v)}, "code_challenge_method": {"S256"}}
		c.setCookie(p.cookie+"-"+state, binding, 600)
		if renew != "" || silentCookie != "" {
			params.Set("prompt", "none")
			respond(c.w, 200, M{"url": p.issuer + "/oidc/authorize?" + params.Encode()})
			return
		}
		c.redirect(p.issuer + "/oidc/authorize?" + params.Encode())
		return
	}
	state := q.Get("state")
	valid(len(q["state"]) == 1 && opaque.MatchString(state) && (!q.Has("iss") || len(q["iss"]) == 1 && q.Get("iss") == p.issuer))
	name := p.cookie + "-" + state
	var verifier, nonce, dest, renew, silentCookie, expected string
	valid(exists(c.db.QueryRow("DELETE FROM oidc_login WHERE digest=$1 AND expires>extract(epoch from now()) RETURNING verifier,nonce,destination,renew_session,silent_cookie,expected_user", key(state, c.cookie(name))).Scan(&verifier, &nonce, &dest, &renew, &silentCookie, &expected)))
	c.setCookie(name, "", -1)
	// Consume the browser-bound state, but never exchange a code without
	// client credentials. Keep codes and provider errors out of the return URL.
	if p.loginOnly || (q.Has("error") && renew == "" && silentCookie == "") {
		c.redirect(dest + "#login-unavailable")
		return
	}
	if renew != "" {
		valid(c.cookie(p.cookie) != "" && digest(p.origin+"|"+c.cookie(p.cookie)) == renew)
	}
	if silentCookie != "" {
		valid(digest(p.origin+"|"+c.cookie(p.cookie)) == silentCookie)
		if q.Has("error") {
			c.silentComplete()
			return
		}
	}
	valid(!q.Has("error") && len(q["code"]) == 1)
	var t M
	exchange := func() {
		t = p.exchange(url.Values{"grant_type": {"authorization_code"}, "code": {q.Get("code")}, "redirect_uri": {redirect}, "code_verifier": {verifier}})
	}
	if silentCookie != "" || renew != "" {
		exchange()
	} else if !optional(exchange) {
		c.redirect(dest + "#login-unavailable")
		return
	}
	claims := p.verify(stringOf(t["id_token"]))
	access := stringOf(t["access_token"])
	valid(claims["nonce"] == nonce && claims["events"] == nil && access != "")
	if hash, ok := claims["at_hash"]; ok {
		h := sha256.Sum256([]byte(access))
		valid(hash == raw(h[:16]))
	}
	user := p.call("/oidc/userinfo", access, nil)
	sub, sid := str(claims["sub"]), str(claims["sid"])
	valid(user["sub"] == sub)
	lease := p.lease(c.r.Context(), checkKey{Subject: sub, SID: sid})
	valid(lease > 0)
	c.begin()
	if renew != "" {
		// A silent grant is bound to the original browser and parent login.
		// A concurrent logout must win, and neither local deadline may move.
		valid(c.exec(`UPDATE oidc_sessions SET authorized_at=extract(epoch FROM now()),retry_after=0
 WHERE digest=$1 AND issuer=$2 AND client=$3 AND subject=$4 AND sid=$5
 AND least(expires,issued_at+$6)>extract(epoch FROM now())`, renew, p.issuer, p.client, sub, sid, p.policy().maximum) == 1)
		c.exec("DELETE FROM oauth_tokens WHERE digest=$1", renew)
		p.remember(c.tx, renew, t)
		check(c.tx.Commit())
		c.tx = nil
		p.forget(renew)
		c.silentComplete()
		return
	}
	uid, avatar := c.ensureUser(sub, user)
	valid(expected == "" || expected == uid)
	c.exec("DELETE FROM oidc_sessions WHERE expires<=extract(epoch from now()) OR digest=$1", digest(p.origin+"|"+c.cookie(p.cookie)))
	s := token()
	sk := digest(p.origin + "|" + s)
	c.exec("INSERT INTO oidc_sessions VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", sk, p.issuer, p.client, sub, sid, uid, avatar, time.Now().Unix()+p.policy().ttl, float64(lease)/1000)
	p.remember(c.tx, sk, t)
	check(c.tx.Commit())
	c.tx = nil
	c.setCookie(p.cookie, s, int(p.policy().ttl))
	if silentCookie != "" {
		c.silentComplete()
		return
	}
	c.redirect(dest)
}

// Never navigate a hidden frame to the workspace. The parent checks /auth/session.
func (c *request) silentComplete() {
	c.w.Header().Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(c.w, "<!doctype html><title>即应文档</title>")
}
func (c *request) ensureUser(sub string, m M) (string, string) {
	p := c.auth
	name := strings.TrimSpace(str(m["name"]))
	if name == "" {
		name = sub
	}
	if size(name) > 160 {
		name = string([]rune(name)[:160])
	}
	avatar := str(m["picture"])
	if avatar == "" {
		avatar = str(m["avatar"])
	}
	if !strings.HasPrefix(avatar, "https://") {
		avatar = ""
	}
	c.exec("SELECT pg_advisory_xact_lock(hashtext($1))", p.issuer+sub)
	var uid string
	if !exists(c.row("SELECT user_id FROM oidc_users WHERE issuer=$1 AND subject=$2", p.issuer, sub).Scan(&uid)) {
		uid = id()
		c.exec("INSERT INTO workspace_users VALUES($1,$2)", uid, name)
		c.exec("INSERT INTO oidc_users VALUES($1,$2,$3)", p.issuer, sub, uid)
	} else {
		c.exec("UPDATE workspace_users SET display_name=$1 WHERE id=$2", name, uid)
	}
	c.exec("INSERT INTO profile_photos VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET avatar=excluded.avatar", uid, avatar)
	return uid, avatar
}
func (c *request) backchannel() {
	r := c.r
	r.Body = http.MaxBytesReader(c.w, r.Body, 32768)
	valid(r.ParseForm() == nil && len(r.PostForm["logout_token"]) == 1)
	m := c.auth.verify(r.PostForm.Get("logout_token"))
	_, nonce := m["nonce"]
	valid(!nonce && str(m["jti"]) != "" && len(obj(obj(m["events"])["http://schemas.openid.net/event/backchannel-logout"])) == 0)
	c.begin()
	c.exec("DELETE FROM oidc_logout WHERE expires<=extract(epoch from now())")
	if c.exec("INSERT INTO oidc_logout VALUES($1,$2) ON CONFLICT DO NOTHING", m["jti"], number(m["exp"])) > 0 {
		c.each("DELETE FROM oidc_sessions WHERE issuer=$1 AND client=$2 AND subject=$3 AND sid=$4 RETURNING digest", func(r *sql.Rows) { var key string; check(r.Scan(&key)); c.auth.forget(key) }, c.auth.issuer, c.auth.client, m["sub"], m["sid"])
	}
	check(c.tx.Commit())
	c.tx = nil
	c.auth.invalidate(checkKey{Subject: str(m["sub"]), SID: str(m["sid"])})
	respond(c.w, 200, M{})
}
func (c *request) sessionInfo() M {
	if c.auth == nil {
		return M{"enabled": false}
	}
	info := M{"enabled": true, "user": nil}
	if c.auth.loginOnly {
		info["loginOnly"] = true
		return info
	}
	if c.uid != "" {
		info["user"] = M{"id": c.uid, "name": c.name, "avatar": c.avatar, "authenticated": true}
		info["renewGrant"] = c.grantDue || c.grantExpired
		info["grantExpired"] = c.grantExpired
		info["activitySeconds"] = max(int64(1), min(int64(60), c.auth.policy().before/2))
	}
	return info
}

func (c *request) authenticate(path string) bool {
	if path == "/auth/check" {
		c.w.Header().Set("X-Office-Bucket", c.r.Header.Get("X-MagicDoc-Office-Client"))
	}
	p := c.auth
	if p == nil {
		if path == "/auth/session" {
			respond(c.w, 200, c.sessionInfo())
			return true
		}
		if path == "/auth/check" {
			u, err := url.ParseRequestURI(c.r.Header.Get("X-MagicDoc-Original"))
			allow(err == nil)
			for _, name := range u.Query()["fileName"] {
				c.legacyOnly(name)
			}
			respond(c.w, 200, M{})
			return true
		}
		found(!strings.HasPrefix(path, "/auth/") && !strings.HasPrefix(path, "/links/") && !strings.HasPrefix(path, "/personal/"))
		return false
	}
	if !c.post && (path == "/auth/login" || path == "/auth/callback") {
		c.login(path == "/auth/callback")
		return true
	}
	if c.post && path == "/auth/backchannel" {
		c.backchannel()
		return true
	}
	if c.post {
		allow(c.r.Header.Get("Origin") == p.origin)
	}
	if path == "/auth/signed-out" {
		c.w.Header().Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(c.w, signedOutPage)
		return true
	}
	c.loadSession()
	if c.post && path == "/auth/silent" {
		if c.uid != "" {
			respond(c.w, 200, M{})
		} else {
			c.login(false)
		}
		return true
	}
	if path == "/auth/session" {
		respond(c.w, 200, c.sessionInfo())
		return true
	}
	if c.post && path == "/auth/logout" {
		c.logout()
		c.setCookie(p.cookie, "", -1)
		c.redirect("/studio/auth/signed-out")
		return true
	}
	if account := c.r.Header.Get("X-MagicDoc-Account"); account != "" && account != c.uid {
		fail(401, "账号已变更")
	}
	if c.post && (path == "/auth/activity" || path == "/auth/renew") {
		if c.uid == "" || c.r.Header.Get("X-MagicDoc-Account") != c.uid {
			fail(401, "请重新登录")
		}
		if path == "/auth/activity" {
			c.activity()
		} else {
			c.renewGrant()
		}
		return true
	}
	if c.uid == "" {
		if strings.HasPrefix(path, "/links/") {
			return false
		}
		// Anonymous readers can only access a single file with an exchanged public link.
		if key, ok := strings.CutPrefix(path, bootstrapPath); ok {
			// A previous visit's cookie alone must not turn a direct login into a guest session.
			// file() checks the ticket's actor, revision, scope and expiry in the transaction.
			if c.r.Header.Get("X-MagicDoc-Share") != "1" || !docID.MatchString(key) || c.cookie("mdlink-"+key) == "" {
				fail(401, "请先登录即应")
			}
			return false
		}
		if !strings.HasPrefix(path, "/resolve-document/") && !strings.HasPrefix(path, "/rich/") && !strings.HasPrefix(path, "/office/") && path != "/native" && path != "/auth/check" && !docID.MatchString(strings.TrimPrefix(path, "/")) || path == "/rich/" || path == "/office/" {
			fail(401, "请先登录即应")
		}
	}
	return false
}
