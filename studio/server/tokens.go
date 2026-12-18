package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"log"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

// Separate the encryption key from the OAuth credential and bind each row
// to the deployment and the browser session. No plaintext tokens in SQL.
func (p *provider) vault() cipher.AEAD {
	key, err := hkdf.Key(sha256.New, []byte(p.secret), nil, "magicdoc/oidc/v1/"+p.issuer+"|"+p.client+"|"+p.origin, 32)
	check(err)
	block, err := aes.NewCipher(key)
	check(err)
	aead, err := cipher.NewGCMWithRandomNonce(block)
	check(err)
	return aead
}

type credentials struct {
	Access, Refresh string
	Cards           bool
}

func (p *provider) seal(sk string, response M, requested bool) ([]byte, int64, any) {
	// The issuer may omit scope when the requested grant is unchanged.
	if scope, ok := response["scope"]; ok {
		requested = requested && slices.Contains(strings.Fields(str(scope)), "messages.documents.send")
	}
	pair := credentials{stringOf(response["access_token"]), str(response["refresh_token"]), requested}
	seconds := number(response["expires_in"])
	valid(pair.Access != "" && seconds > 0 && seconds <= 31536000)
	expires := now() + seconds*1000
	var due any
	if pair.Refresh != "" {
		due = expires - min(int64(60000), seconds*500)
	}
	return p.vault().Seal(nil, nil, []byte(encode(pair)), []byte(sk)), expires, due
}
func (p *provider) open(sk string, blob []byte) credentials {
	plaintext, err := p.vault().Open(nil, nil, blob, []byte(sk))
	check(err)
	var pair credentials
	check(json.Unmarshal(plaintext, &pair))
	return pair
}
func (p *provider) remember(tx *sql.Tx, sk string, t M) {
	blob, expires, due := p.seal(sk, t, p.directory && p.cards)
	_, err := tx.Exec("INSERT INTO oauth_tokens(digest,sealed,expires_at,refresh_at,directory) VALUES($1,$2,$3,$4,$5)", sk, blob, expires, due, p.directory)
	check(err)
}

// Commit a single-use claim BEFORE sending a refresh token. If the provider
// rotated it but its reply was lost, even a restarted worker must not replay it.
func (a *app) rotate(sk string) {
	p := a.auth
	claim := id()
	var blob []byte
	err := a.db.QueryRow(`UPDATE oauth_tokens t SET claim=$1,refresh_at=NULL
 FROM oidc_sessions s WHERE t.digest=s.digest AND t.digest=$2 AND t.refresh_at<=$3
 AND s.issuer=$4 AND s.client=$5 AND s.expires>extract(epoch FROM now())
 RETURNING t.sealed`, claim, sk, now(), p.issuer, p.client).Scan(&blob)
	if !exists(err) {
		return
	}
	pair := p.open(sk, blob)
	valid(pair.Refresh != "")
	response := p.exchange(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {pair.Refresh}})
	// MagicChat rotates on every refresh. Never fall back to the spent credential.
	sealed, expires, due := p.seal(sk, response, pair.Cards)
	_, err = a.db.Exec(`UPDATE oauth_tokens SET sealed=$1,expires_at=$2,refresh_at=$3,claim=NULL
 WHERE digest=$4 AND claim=$5`, sealed, expires, due, sk, claim)
	check(err)
}
func (a *app) refreshDue() {
	p := a.auth
	if p.sender != nil {
		p.sender.purge("")
	}
	_, err := a.db.Exec("DELETE FROM oidc_sessions WHERE expires<=extract(epoch FROM now()) OR (issuer=$1 AND client=$2 AND issued_at+$3<=extract(epoch FROM now()))", p.issuer, p.client, p.policy().maximum)
	check(err)
	_, err = a.db.Exec("DELETE FROM oauth_tokens WHERE expires_at<$1 AND refresh_at IS NULL", now()-30000)
	check(err)
	// Drain more than one page when many users signed in together. Keep
	// exchanges bounded and stop if the provider is unavailable.
	for range 20 {
		if !a.refreshPage(p) {
			return
		}
	}
}
func (a *app) refreshPage(p *provider) bool {
	rows, err := a.db.Query(`SELECT digest,subject,sid FROM oauth_tokens JOIN oidc_sessions USING(digest)
 WHERE issuer=$1 AND client=$2 AND refresh_at<=$3 ORDER BY refresh_at LIMIT 100`, p.issuer, p.client, now())
	check(err)
	defer rows.Close()
	type grant struct{ k, sub, sid string }
	var grants []grant
	for rows.Next() {
		var g grant
		check(rows.Scan(&g.k, &g.sub, &g.sid))
		grants = append(grants, g)
	}
	check(rows.Err())
	rows.Close()
	keys := make([]checkKey, len(grants))
	for i, g := range grants {
		keys[i] = checkKey{Subject: g.sub, SID: g.sid}
	}
	leases := p.sessions.lookup(context.Background(), p, keys)
	var wg sync.WaitGroup
	slots := make(chan struct{}, 16)
	for i, g := range grants {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			if !optional(func() {
				// A temporary lease check outage is safe to retry. An inactive parent
				// session must not retain a background delegation.
				r, ok := leases[keys[i]]
				if !ok || r.until <= now() {
					return
				}
				if !r.allowed {
					_, err := a.db.Exec("DELETE FROM oidc_sessions WHERE digest=$1", g.k)
					check(err)
					p.forget(g.k)
					return
				}
				if p.sessions.current(keys[i]) {
					a.rotate(g.k)
				}
			}) {
				log.Print("OAuth session check or renewal failed")
			}
		})
	}
	wg.Wait()
	return len(grants) == batchSize && len(leases) > 0
}
func (a *app) refreshLoop() {
	timer := time.NewTicker(15 * time.Second)
	defer timer.Stop()
	for {
		if !optional(a.refreshDue) {
			log.Print("OAuth refresh scan failed")
		}
		<-timer.C
	}
}
func (c *request) bearer() string { return c.delegation().Access }
func (c *request) delegation() credentials {
	var blob []byte
	var expires int64
	query := c.db.QueryRowContext
	if c.tx != nil {
		query = c.tx.QueryRowContext
	}
	check(query(c.r.Context(), `SELECT t.sealed,t.expires_at FROM oauth_tokens t JOIN oidc_sessions s USING(digest)
 WHERE digest=$1 AND directory AND issuer=$2 AND client=$3 AND expires>extract(epoch FROM now())`, c.session, c.auth.issuer, c.auth.client).Scan(&blob, &expires))
	valid(expires > now())
	return c.auth.open(c.session, blob)
}
