package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// Keep the stop flag on the verifier's durable volume, independent of the
// database whose replay history may have been lost. All replicas must share it.
type replayGuard struct {
	dir     string
	primary string
	fault   atomic.Bool
	once    sync.Once
}

const primarySQL = `SELECT system_identifier::text||':'||timeline_id::text||':'||d.oid::text
 FROM pg_control_system(), pg_control_checkpoint(), pg_database d
 WHERE d.datname=current_database() AND NOT pg_is_in_recovery()
 AND current_setting('fsync')='on' AND current_setting('synchronous_commit') IN ('on','remote_apply')`

func (g *replayGuard) trip() {
	g.fault.Store(true)
	g.once.Do(func() {
		log.Print("DPoP replay store locked; check persistence and primary before manual recovery")
		if g.dir == "" {
			return
		}
		if err := writeMarker(g.dir, "fault", "locked\n"); err != nil && !errors.Is(err, os.ErrExist) {
			log.Print("DPoP fault marker unavailable; isolate verifier replicas immediately")
		}
	})
}
func writeMarker(dir, name, value string) error {
	f, e := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	_, e = f.WriteString(value)
	if e == nil {
		e = f.Sync()
	}
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	d, e := os.Open(dir)
	if e != nil {
		return e
	}
	defer d.Close()
	return d.Sync()
}
func (g *replayGuard) ready() bool {
	if g.fault.Load() || g.dir == "" || g.primary == "" {
		return false
	}
	_, e := os.Lstat(filepath.Join(g.dir, "fault"))
	if !os.IsNotExist(e) {
		g.trip()
		return false
	}
	b, e := os.ReadFile(filepath.Join(g.dir, "primary"))
	if e != nil || string(b) != g.primary {
		g.trip()
		return false
	}
	return true
}
func (g *replayGuard) init(db *sql.DB, dir string) {
	g.dir = dir
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if os.MkdirAll(dir, 0700) != nil || db.QueryRowContext(ctx, primarySQL).Scan(&g.primary) != nil {
		g.trip()
		return
	}
	file := filepath.Join(dir, "primary")
	if _, err := os.Stat(file); os.IsNotExist(err) {
		if e := writeMarker(dir, "primary", g.primary); e != nil && !os.IsExist(e) {
			g.trip()
			return
		}
	}
	if !g.ready() {
		g.trip()
	}
}

// One autocommitted statement consumes the proof before the document transaction.
// Verify the writer on the same connection and reject uncertain commit outcomes.
func (c *request) consumeProof(jkt, jti string) {
	g := &c.auth.replay
	if !g.ready() {
		fail(503, "replay_store_unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var matching, inserted bool
	err := c.db.QueryRowContext(ctx, `WITH writer(identity) AS MATERIALIZED (`+primarySQL+`),
 consumed AS (INSERT INTO dpop_replays(verifier,jkt,proof_id)
 SELECT $1,$2,$3 FROM writer WHERE identity=$4
 ON CONFLICT DO NOTHING RETURNING 1)
 SELECT EXISTS(SELECT FROM writer WHERE identity=$4),EXISTS(SELECT FROM consumed)`, c.auth.audience(), jkt, digest(jti), g.primary).Scan(&matching, &inserted)
	if err != nil || !matching {
		g.trip()
		fail(503, "replay_store_unavailable")
	}
	valid(inserted)
}

// Bound unauthenticated signature/replay work separately from login traffic.
type admissionGate struct {
	mu      sync.Mutex
	active  int
	credits float64
	last    time.Time
}

func (g *admissionGate) enter() func() {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	g.credits = min(240, g.credits+now.Sub(g.last).Seconds()*120)
	g.last = now
	if g.credits < 1 || g.active >= 12 {
		fail(429, "rate_limited")
	}
	g.credits--
	g.active++
	return func() { g.mu.Lock(); g.active--; g.mu.Unlock() }
}
