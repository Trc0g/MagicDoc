package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

// Only the active and staged keys need private material. Once switched,
// the old public key remains published while outstanding grants expire.
type senderRing struct {
	Active, Pending []byte
	Previous        M
	SwitchedAt      int64
}

func generateSenderKey() []byte {
	k, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	check(e)
	der, e := x509.MarshalECPrivateKey(k)
	check(e)
	return der
}
func senderKey(der []byte) (*ecdsa.PrivateKey, M) {
	k, e := x509.ParseECPrivateKey(der)
	check(e)
	valid(k.Curve == elliptic.P256())
	j := M{"kty": "EC", "crv": "P-256", "x": raw(k.X.FillBytes(make([]byte, 32))), "y": raw(k.Y.FillBytes(make([]byte, 32)))}
	_, jkt := proofKey(j)
	j["kid"] = jkt
	return k, j
}

func (p *provider) senderRegistration() string {
	return "sender/v1/" + digest(encode([]string{p.issuer, p.client, p.origin}))
}
func (p *provider) readRing(blob []byte) senderRing {
	b, e := p.vault().Open(nil, nil, blob, []byte(p.senderRegistration()))
	check(e)
	var ring senderRing
	check(json.Unmarshal(b, &ring))
	return ring
}

func (r *senderRing) rotate(action string) {
	switch action {
	case "init":
		if len(r.Active) == 0 {
			r.Active = generateSenderKey()
		}
	case "prepare":
		valid(r.Previous == nil)
		if len(r.Pending) == 0 {
			r.Pending = generateSenderKey()
		}
	case "activate":
		valid(r.Previous == nil && len(r.Pending) > 0)
		_, r.Previous = senderKey(r.Active)
		r.Active, r.Pending, r.SwitchedAt = r.Pending, nil, time.Now().Unix()
	case "retire":
		valid(r.Previous != nil && time.Now().Unix()-r.SwitchedAt >= 310)
		r.Previous = nil
	default:
		fail(400, "invalid_sender_key_action")
	}
}

func (p *provider) manageKeys(db *sql.DB, action string) {
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	_, e = tx.Exec("SELECT pg_advisory_xact_lock(85017326)")
	check(e)
	var blob []byte
	var r senderRing
	reg := p.senderRegistration()
	present := exists(tx.QueryRow("SELECT sealed FROM sender_keys WHERE registration=$1 FOR UPDATE", reg).Scan(&blob))
	if action == "replace-lost" {
		valid(present && !optional(func() { p.readRing(blob) }))
		action = "init"
	} else if present {
		r = p.readRing(blob)
		if action == "init" {
			return
		}
	} else {
		valid(action == "init")
	}
	r.rotate(action)
	_, pub := senderKey(r.Active)
	sealed := p.vault().Seal(nil, nil, []byte(encode(r)), []byte(reg))
	_, e = tx.Exec("INSERT INTO sender_keys VALUES($1,$2) ON CONFLICT(registration) DO UPDATE SET sealed=excluded.sealed", reg, sealed)
	check(e)
	check(tx.Commit())
	fmt.Println("Sender active kid", pub["kid"])
}
func (s *senderService) ring(ctx context.Context) senderRing {
	var b []byte
	check(s.db.QueryRowContext(ctx, "SELECT sealed FROM sender_keys WHERE registration=$1", s.p.senderRegistration()).Scan(&b))
	return s.p.readRing(b)
}
func (s *senderService) publicKeys(ctx context.Context) M {
	r := s.ring(ctx)
	_, j := senderKey(r.Active)
	keys := []M{j}
	if r.Pending != nil {
		_, next := senderKey(r.Pending)
		keys = append(keys, next)
	}
	if r.Previous != nil {
		keys = append(keys, r.Previous)
	}
	return M{"keys": keys}
}
