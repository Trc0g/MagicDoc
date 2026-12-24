package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func checkProvider(t *testing.T, handler http.HandlerFunc) *provider {
	t.Helper()
	s := httptest.NewServer(handler)
	t.Cleanup(s.Close)
	p := &provider{issuer: s.URL, http: s.Client()}
	for _, q := range []*checkQueue{&p.sessions, &p.memberships} {
		q.token.value = "machine"
		q.token.until = now() + 60000
	}
	return p
}

func readChecks(r *http.Request) []checkKey {
	var body struct{ Sessions, Checks []checkKey }
	check(json.NewDecoder(r.Body).Decode(&body))
	return append(body.Sessions, body.Checks...)
}
func answers(keys []checkKey) M {
	end := time.Now().UTC().Add(5 * time.Second)
	items := make([]M, len(keys))
	field := "sessions"
	for i, k := range keys {
		m := M{"subject": k.Subject, "sid": k.SID, "valid_until": end}
		if k.Group != "" {
			field = "items"
			m["group_id"], m["member"] = k.Group, true
		} else {
			m["active"], m["account_active"], m["parent_active"], m["client_approved"], m["parent_valid_until"] = true, true, true, true, end
		}
		items[len(keys)-1-i] = m
	}
	return M{field: items, "valid_until": end}
}

func TestCheckBatches(t *testing.T) {
	var calls [2]atomic.Int64
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		keys := readChecks(r)
		if len(keys) < 1 || len(keys) > 100 {
			t.Error("invalid batch size", len(keys))
			return
		}
		i := 0
		if keys[0].Group != "" {
			i = 1
		}
		calls[i].Add(1)
		respond(w, 200, answers(keys))
	})
	n := 251
	if os.Getenv("STUDIO_CHECK_BURST") == "1" {
		n = 10000
	}
	var sessions, groups []checkKey
	for i := 0; i < n; i++ {
		k := checkKey{Subject: fmt.Sprint(i / 2), SID: fmt.Sprint(i)}
		sessions = append(sessions, k)
		for _, g := range []string{"a", "b", "c"} {
			k.Group = g
			groups = append(groups, k)
		}
	}
	for i, keys := range [][]checkKey{sessions, groups} {
		q := []*checkQueue{&p.sessions, &p.memberships}[i]
		start := time.Now()
		for range 2 {
			result := q.lookup(t.Context(), p, append(keys, keys[0]))
			if len(result) != len(keys) {
				t.Fatal("missing results", len(result), len(keys))
			}
			for _, k := range keys {
				if !result[k].allowed {
					t.Fatal("lost key", k)
				}
			}
		}
		if calls[i].Load() != int64((len(keys)+99)/100) {
			t.Fatal("unexpected requests", calls[i].Load())
		}
		t.Logf("%d unique keys, %d upstream requests including cached repeat, %v", len(keys), calls[i].Load(), time.Since(start))
	}
}

func TestConcurrentCheckWaiters(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		respond(w, 200, answers(readChecks(r)))
	})
	keys := []checkKey{{Subject: "user", SID: "sid"}}
	var wg sync.WaitGroup
	for range 100 {
		wg.Go(func() {
			if !p.sessions.lookup(t.Context(), p, keys)[keys[0]].allowed {
				t.Error("lost shared result")
			}
		})
	}
	<-started
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	got := p.sessions.lookup(ctx, p, keys)
	close(release)
	wg.Wait()
	if got != nil || calls.Load() != 1 {
		t.Fatal("canceled waiter disrupted shared batch")
	}
}

func TestLogoutDuringChecks(t *testing.T) {
	started, release := make(chan bool, 2), make(chan struct{})
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		started <- true
		<-release
		respond(w, 200, answers(readChecks(r)))
	})
	var wg sync.WaitGroup
	session := checkKey{Subject: "user", SID: "sid"}
	for _, q := range []*checkQueue{&p.sessions, &p.memberships} {
		wg.Go(func() {
			k := session
			if q == &p.memberships {
				k.Group = "group"
			}
			if len(q.lookup(t.Context(), p, []checkKey{k})) != 0 {
				t.Error("late reply accepted after logout")
			}
		})
	}
	<-started
	<-started
	p.invalidate(session)
	close(release)
	wg.Wait()
}

func TestLeaseIsolation(t *testing.T) {
	end := time.Now().Add(2 * time.Second).UTC()
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		reply := answers(readChecks(r))
		list := reply["sessions"].([]M)
		list[0]["active"] = false
		list[1]["parent_valid_until"] = end
		list[2]["valid_until"] = end.Add(-time.Minute)
		list[3]["account_active"] = nil
		reply["sessions"] = append(list[:5], list[4])
		reply["valid_until"] = end.Add(time.Second)
		respond(w, 200, reply)
	})
	var ks []checkKey
	for i := range 6 {
		ks = append(ks, checkKey{Subject: "u", SID: fmt.Sprint(i)})
	}
	got := p.sessions.lookup(t.Context(), p, ks)
	if len(got) != 2 || got[ks[5]].allowed || !got[ks[4]].allowed || got[ks[4]].until != end.UnixMilli() {
		t.Fatal("malformed, missing, duplicate or expired lease accepted", got)
	}
}

func TestMembershipOutage(t *testing.T) {
	var calls atomic.Int32
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			reply := answers(readChecks(r))
			list := reply["items"].([]M)
			list[0]["member"] = false
			reply["items"] = append(list, list[1])
			respond(w, 200, reply)
		default:
			w.WriteHeader(503)
		}
	})
	ks := []checkKey{{"u", "s", "a", ""}, {"u", "s", "b", ""}, {"u", "s", "c", ""}}
	q := &p.memberships
	m := q.lookup(t.Context(), p, ks)
	if len(m) != 2 || m[ks[2]].allowed || !m[ks[0]].allowed {
		t.Fatal("bad membership mapping", m)
	}
	q.mu.Lock()
	q.entries[ks[0]].until = 0
	q.mu.Unlock()
	for range 2 {
		if q.lookup(t.Context(), p, ks)[ks[0]].allowed {
			t.Fatal("reused expired grant")
		}
	}
	if calls.Load() != 2 {
		t.Fatal("retry storm")
	}
}

func TestActiveRenewal(t *testing.T) {
	var calls atomic.Int32
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		reply := answers(readChecks(r))
		if calls.Add(1) == 2 {
			items := reply["items"].([]M)
			if len(items) != 1 || items[0]["group_id"] != "hot" {
				t.Error("renewed idle key")
			}
			items[0]["member"] = false
		}
		respond(w, 200, reply)
	})
	q := &p.memberships
	keys := []checkKey{{"u", "sid", "hot", ""}, {"u", "sid", "idle", ""}}
	q.lookup(t.Context(), p, keys)
	q.mu.Lock()
	for _, k := range keys {
		q.entries[k].renew = now()
	}
	q.entries[keys[1]].touched = now() - 4000
	q.mu.Unlock()
	deadline := time.Now().Add(2 * time.Second)
	for q.current(keys[0]) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if calls.Load() != 2 || q.current(keys[0]) || !q.current(keys[1]) {
		t.Fatal("active renewal did not revoke just the removed group")
	}
}

func TestNearExpiryRenewal(t *testing.T) {
	var calls atomic.Int32
	p := checkProvider(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		respond(w, 200, answers(readChecks(r)))
	})
	q := &p.memberships
	k := checkKey{Subject: "u", SID: "sid", Group: "g-design"}
	if !q.lookup(t.Context(), p, []checkKey{k})[k].allowed {
		t.Fatal("initial lookup failed")
	}
	// Simulate an idle user returning with only 50ms left on the cached lease.
	q.mu.Lock()
	e := q.entries[k]
	e.until = now() + 50
	e.deadline = time.Now().Add(50 * time.Millisecond)
	e.renew = now() - 10
	e.touched = now() - 4000
	q.mu.Unlock()
	if !q.lookup(t.Context(), p, []checkKey{k})[k].allowed {
		t.Fatal("near-expiry lookup failed")
	}
	// Wait past the old 50ms deadline; checkAccess must still see a fresh renewed lease.
	time.Sleep(80 * time.Millisecond)
	if calls.Load() != 2 || !q.current(k) {
		t.Fatalf("expected synchronous renewal (calls=%d, current=%v)", calls.Load(), q.current(k))
	}
}
