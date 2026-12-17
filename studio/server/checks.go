package main

import (
	"context"
	"math/rand/v2"
	"net/url"
	"sync"
	"time"
)

// A provider belongs to exactly one issuer/client. Never key leases by subject alone.
type checkKey struct {
	Subject string `json:"subject"`
	SID     string `json:"sid"`
	Group   string `json:"group_id,omitempty"`
}

type serviceToken struct {
	mu           sync.Mutex
	value        string
	until, retry int64
}

func (s *serviceToken) get(p *provider, scope string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.until <= now() {
		if s.retry > now() {
			fail(503, "即应授权暂不可用")
		}
		s.retry = now() + 1300
		v := p.exchange(url.Values{"grant_type": {"client_credentials"}, "scope": {scope}, "audience": {"magicchat-integrations"}})
		s.value = stringOf(v["access_token"])
		valid(s.value != "")
		ttl := number(v["expires_in"]) * 1000
		valid(ttl > 0)
		s.until = now() + ttl - min(ttl/2, 15000)
		s.retry = 0
	}
	return s.value
}
func (s *serviceToken) reject(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.value == token {
		s.until = 0
	}
}

type leaseResult struct {
	allowed bool
	until   int64
}
type leaseEntry struct {
	key checkKey
	leaseResult
	ready                 chan struct{}
	renew, touched, retry int64
}
type checkQueue struct {
	token    serviceToken
	mu       sync.Mutex
	entries  map[checkKey]*leaseEntry
	pending  []*leaseEntry
	timer    *time.Timer
	running  int
	sweeping bool
}

const batchSize = 100
const maxEntries = 100000

func (q *checkQueue) enqueue(p *provider, e *leaseEntry) {
	e.ready = make(chan struct{})
	q.pending = append(q.pending, e)
	if len(q.pending) >= batchSize {
		q.dispatch(p, true)
	} else if q.timer == nil {
		q.timer = time.AfterFunc(3*time.Millisecond, func() {
			q.mu.Lock()
			defer q.mu.Unlock()
			q.timer = nil
			q.dispatch(p, false)
		})
	}
}

// Called under q.mu. A slow upstream cannot create unbounded workers.
func (q *checkQueue) dispatch(p *provider, fullOnly bool) {
	for q.running < 32 && len(q.pending) > 0 && (!fullOnly || len(q.pending) >= batchSize) {
		n := min(batchSize, len(q.pending))
		batch := q.pending[:n:n]
		q.pending = q.pending[n:]
		if len(q.pending) == 0 {
			q.pending = nil
		}
		q.running++
		go q.send(p, batch)
	}
}

// Only renew recently used leases. Stop the timer when the cache drains.
func (q *checkQueue) sweep(p *provider) {
	q.mu.Lock()
	defer q.mu.Unlock()
	t := now()
	for k, e := range q.entries {
		if e.ready != nil {
			continue
		}
		if t >= max(e.until, e.retry) {
			delete(q.entries, k)
			continue
		}
		if e.allowed && t >= e.renew && t >= e.retry && t-e.touched < 3000 {
			q.enqueue(p, e)
		}
	}
	q.sweeping = len(q.entries) > 0
	if q.sweeping {
		time.AfterFunc(200*time.Millisecond, func() { q.sweep(p) })
	}
}

// Enqueue the complete set before waiting. Concurrent callers share each flight.
// Canceling one waiter must not cancel other requests in the same batch.
func (q *checkQueue) lookup(ctx context.Context, p *provider, keys []checkKey) map[checkKey]leaseResult {
	if len(keys) == 0 {
		return nil
	}
	entries := make([]*leaseEntry, 0, len(keys))
	waits := make([]chan struct{}, 0, len(keys))
	q.mu.Lock()
	if q.entries == nil {
		q.entries = make(map[checkKey]*leaseEntry)
	}
	t := now()
	for _, k := range keys {
		if k.Subject == "" || k.SID == "" {
			continue
		}
		e := q.entries[k]
		if e == nil {
			if len(q.entries) >= maxEntries {
				continue
			}
			e = &leaseEntry{key: k}
			q.entries[k] = e
		}
		e.touched = t
		entries = append(entries, e)
		if e.until <= t {
			if e.ready == nil && e.retry <= t {
				q.enqueue(p, e)
			}
			if e.ready != nil {
				waits = append(waits, e.ready)
			}
		}
	}
	if !q.sweeping && len(q.entries) > 0 {
		q.sweeping = true
		time.AfterFunc(200*time.Millisecond, func() { q.sweep(p) })
	}
	q.mu.Unlock()
	if len(waits) > 0 {
		// Bound queueing as well as the upstream call. A timed-out waiter does
		// not tear down a shared request that still serves other sessions.
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
	}
	for _, done := range waits {
		select {
		case <-done:
		case <-ctx.Done():
			return nil
		}
	}
	result := make(map[checkKey]leaseResult, len(entries))
	q.mu.Lock()
	defer q.mu.Unlock()
	t = now()
	for _, e := range entries {
		if q.entries[e.key] == e && e.until > t {
			result[e.key] = e.leaseResult
		}
	}
	return result
}

func (q *checkQueue) invalidate(sub, sid string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for k := range q.entries {
		if k.Subject == sub && k.SID == sid {
			delete(q.entries, k)
		}
	}
}

func (q *checkQueue) send(p *provider, batch []*leaseEntry) {
	var results map[checkKey]leaseResult
	optional(func() { results = q.fetch(p, batch) })
	q.mu.Lock()
	defer q.mu.Unlock()
	t := now()
	for _, e := range batch {
		if r, ok := results[e.key]; ok && r.until > t {
			e.leaseResult = r
			e.renew = r.until - min((r.until-t)/2, 800+rand.Int64N(401))
			e.retry = 0
		} else {
			// A transient failure cannot extend the previous deadline.
			e.retry = t + 300
		}
		close(e.ready)
		e.ready = nil
	}
	q.running--
	q.dispatch(p, q.timer != nil)
}

func (q *checkQueue) fetch(p *provider, batch []*leaseEntry) map[checkKey]leaseResult {
	groups := q == &p.memberships
	scope, path, input, output := "identity.sessions.check", "/integrations/v1/sessions/check", "sessions", "sessions"
	if groups {
		scope, path, input, output = "directory.memberships.check", "/integrations/v1/memberships/check", "checks", "items"
	}
	keys := make([]checkKey, len(batch))
	for i, e := range batch {
		keys[i] = e.key
	}
	bearer := q.token.get(p, scope)
	start := now()
	reply := p.call(path, bearer, M{input: keys})
	deadline := start + 5000
	if v, ok := reply["valid_until"]; ok || !groups {
		deadline = min(deadline, parseDeadline(v))
	}
	results := make(map[checkKey]leaseResult, len(keys))
	seen := make(map[checkKey]bool, len(keys))
	for _, raw := range arr(reply[output]) {
		m, ok := raw.(M)
		if !ok {
			continue
		}
		k := checkKey{str(m["subject"]), str(m["sid"]), str(m["group_id"])}
		if seen[k] {
			delete(results, k)
			continue
		}
		seen[k] = true
		if groups {
			member, ok := m["member"].(bool)
			if !ok || k.Group == "" {
				continue
			}
			results[k] = leaseResult{member, min(deadline, parseDeadline(m["valid_until"]))}
			continue
		}
		active, a := m["active"].(bool)
		account, b := m["account_active"].(bool)
		parent, c := m["parent_active"].(bool)
		approved, d := m["client_approved"].(bool)
		if !a || !b || !c || !d {
			continue
		}
		// An explicit denial may carry an already expired parent deadline.
		if !(active && account && parent && approved) {
			results[k] = leaseResult{false, now() + 1000}
			continue
		}
		until := min(deadline, parseDeadline(m["valid_until"]))
		until = min(until, parseDeadline(m["parent_valid_until"]))
		results[k] = leaseResult{true, until}
	}
	return results
}
func parseDeadline(v any) int64 {
	t, err := time.Parse(time.RFC3339, str(v))
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

func (p *provider) lease(ctx context.Context, k checkKey) int64 {
	r, ok := p.sessions.lookup(ctx, p, []checkKey{k})[k]
	if !ok {
		fail(503, "登录验证暂不可用")
	}
	if !r.allowed {
		return 0
	}
	return r.until
}
