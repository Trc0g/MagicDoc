package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Each tab has one ordered response stream. An opted-in recipient can receive
// a committed delta directly, after the same authentication and ACL check as
// a poll. Legacy sockets still get hints only.
type collaborationSocket struct {
	conn *websocket.Conn
	doc  string
	participant
	guest   bool
	pending chan string
	// Shared by this room only. No transaction is kept open while a tab
	// rebases its unconfirmed steps.
	turns    chan struct{}
	mu       sync.Mutex // serializes the reader and the push worker
	version  int64
	stream   bool
	lease    *time.Timer
	lastRead time.Time
}

func (c *request) commit() {
	check(c.tx.Commit())
	c.tx = nil
	if c.publishPresence != nil {
		c.publishPresence()
	}
	if c.changedDoc != "" {
		live.Lock()
		if room := live.rooms[c.changedDoc]; room != nil {
			room.remember(c.written)
			room.notify(c.socket, "changed")
		}
		live.Unlock()
	}
}

// Called under live.Mutex. Never wait on a slow reader. A change supersedes a
// pending cursor hint; both result in a versioned exchange by the recipient.
func (r *room) notify(sender *collaborationSocket, event string) {
	for s := range r.sockets {
		if s == sender || (s.guest && event == "presence") {
			continue
		}
		if event == "changed" {
			select {
			case <-s.pending:
			default:
			}
		}
		select {
		case s.pending <- event:
		default:
		}
	}
}

func (s *collaborationSocket) leave() {
	live.Lock()
	defer live.Unlock()
	r := live.rooms[s.doc]
	delete(r.sockets, s)
	if len(r.sockets) == 0 {
		r.recent = nil
	}
	// A reconnect or HTTP fallback may already own this tab's cursor.
	if r.peers[s.participant].socket == s {
		delete(r.peers, s.participant)
		r.notify(s, "presence")
	}
	if len(r.peers)+len(r.sockets) == 0 {
		delete(live.rooms, s.doc)
	}
}

func (c *request) collaborate() {
	r := c.r
	if r.Method != "GET" {
		fail(405, "请求方式不支持")
	}
	kind, doc, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, "/collaboration/"), "/")
	found(ok && (kind == "rich" || kind == "md") && docID.MatchString(doc))
	origin := "http://" + r.Host
	if c.auth != nil {
		origin = c.auth.origin
	} else if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		origin = "https://" + r.Host
	}
	allow(len(r.Header.Values("Origin")) == 1 && r.Header.Get("Origin") == origin)
	query, err := url.ParseQuery(r.URL.RawQuery)
	account := query.Get("account")
	valid(err == nil && (len(query) == 0 || len(query) == 1 && len(query["account"]) == 1))
	// Browsers cannot set X-MagicDoc-Account on a WebSocket. The non-secret
	// account ID prevents an old tab writing under a newly signed-in user.
	r.Header.Set("X-MagicDoc-Account", account)
	path := "/" + doc
	if kind == "rich" {
		path = "/rich/" + doc
	}
	r.URL.Path = path
	r.URL.RawQuery = ""
	if c.authenticate(path) {
		return
	}
	if account != c.uid {
		fail(401, "账号已变更")
	}
	c.prepareAccess(path)
	c.begin()
	f := c.file(doc, false)
	found(f.kind == kind)
	allow(f.role != "")
	c.checkAccess()
	c.commit()

	conn, err := websocket.Accept(c.w, r, &websocket.AcceptOptions{OriginPatterns: []string{origin}})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	if kind == "md" {
		conn.SetReadLimit(6 << 20)
	} else {
		conn.SetReadLimit(48 << 20)
	}
	s := &collaborationSocket{conn: conn, doc: doc, pending: make(chan string, 1),
		participant: participant{uid: c.uid}, guest: c.auth != nil && c.uid == ""}
	live.Lock()
	room := roomFor(doc)
	room.sockets[s] = true
	s.turns = room.turns
	live.Unlock()
	defer s.leave()
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.hints(ctx, c.app, r, kind)
	}()
	defer func() {
		stop()
		<-done
		if s.lease != nil && s.lease.Stop() {
			<-s.turns
		}
	}()
	// Requests are serialized per tab; no unbounded queue of incoming bodies.
	// Limit an individual connection to 50 exchanges per second.
	next := time.Now()
	for {
		// Allow a two-frame burst for a preflight and its write.
		if delay := time.Until(next) - 20*time.Millisecond; delay > 0 {
			time.Sleep(delay)
		}
		readCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
		typ, data, err := conn.Read(readCtx)
		cancel()
		if err != nil || typ != websocket.MessageText {
			return
		}
		if next.Before(time.Now()) {
			next = time.Now()
		}
		next = next.Add(20 * time.Millisecond)
		if !s.handle(ctx, c.app, r, kind, data) {
			return
		}
	}
}

// A preflight is a small authenticated poll, queued before building a large
// snapshot. The next frame normally arrives immediately. Expiry, another
// process or an HTTP writer may still race it, so the SQL version check
// remains authoritative.
func (s *collaborationSocket) handle(ctx context.Context, a *app, r *http.Request, kind string, data []byte) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	held := s.lease != nil && s.lease.Stop()
	s.lease = nil
	reply := s.exchange(ctx, a, r, kind, data, false, held)
	if held {
		<-s.turns
	}
	if reply.reserved {
		if reply.status == 200 && !reply.behind {
			s.lease = time.AfterFunc(120*time.Millisecond, func() { <-s.turns })
		} else {
			<-s.turns
		}
	}
	if reply.status == 200 {
		s.stream = reply.stream
		s.version = reply.next
	}
	return s.write(ctx, reply.Bytes()) && reply.status != 401 && reply.status != 403 && reply.status != 404
}

// Each reply wraps the same JSON payload and status returned by HTTP.
type collaborationReply struct {
	bytes.Buffer
	header                         http.Header
	status                         int
	reserved, stream, push, behind bool
	from, next                     int64
}

func (w *collaborationReply) Header() http.Header { return w.header }
func (w *collaborationReply) WriteHeader(status int) {
	w.status = status
	w.WriteByte('{')
	if w.push {
		fmt.Fprintf(&w.Buffer, `"type":"changed","from":%d,`, w.from)
	}
	fmt.Fprintf(&w.Buffer, `"status":%d,"body":`, status)
}

func (s *collaborationSocket) exchange(ctx context.Context, a *app, r *http.Request, kind string, data []byte, push, held bool) *collaborationReply {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	frame := r.Clone(ctx)
	frame.Method = http.MethodPost
	reply := &collaborationReply{header: make(http.Header), push: push, from: s.version}
	a.serve(reply, frame, func(c *request) {
		if c.authenticate(frame.URL.Path) {
			return
		}
		if frame.Header.Get("X-MagicDoc-Account") != c.uid {
			fail(401, "账号已变更")
		}
		valid(json.Unmarshal(data, &c.body) == nil && c.body != nil)
		client := str(c.body["client"])
		if kind == "rich" {
			valid(c.body["sync"] == true)
			c.syncRead = c.body["steps"] == nil && (c.body["meta"] == nil || len(obj(c.body["meta"])) == 0)
		} else {
			valid(c.body["rename"] == nil)
			client = str(obj(c.body["cursor"])["clientID"])
			updates := arr(c.body["updates"])
			valid(len(updates) <= 100)
			c.syncRead = len(updates) == 0
			for _, item := range updates {
				valid(str(obj(item)["clientID"]) == client)
			}
		}
		valid(clientID.MatchString(client) && (s.client == "" || s.client == client))
		s.client = client
		c.socket = s
		reply.stream = c.body["stream"] == true
		if c.body["turn"] == true && !held {
			valid(c.syncRead)
			select {
			case s.turns <- struct{}{}:
				reply.reserved = true
			case <-ctx.Done():
				fail(503, "协同请求超时")
			}
		}
		// This authenticated exchange will include all earlier notifications.
		if !push {
			s.lastRead = time.Now()
			select {
			case <-s.pending:
			default:
			}
		}
		c.execute(frame.URL.Path)
	})
	reply.WriteByte('}')
	return reply
}

func (s *collaborationSocket) write(ctx context.Context, data []byte) bool {
	sendCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return s.conn.Write(sendCtx, websocket.MessageText, data) == nil
}

// Coalesce bursts. Generate a read with no user-supplied cursor or edits.
// If authorization or the delta lookup fails, send only a hint and let the
// regular request path handle expiry, retries and draft recovery.
func (s *collaborationSocket) hints(ctx context.Context, a *app, r *http.Request, kind string) {
	for {
		select {
		case event := <-s.pending:
			since := time.Now()
			s.mu.Lock()
			if s.lastRead.After(since) {
				s.mu.Unlock()
				continue
			}
			data := []byte(encode(M{"type": event}))
			if event == "changed" && s.stream && ctx.Err() == nil {
				poll := M{"version": s.version, "sync": true, "client": s.client}
				if kind == "md" {
					poll = M{"version": s.version, "updates": []M{}, "cursor": M{"clientID": s.client}}
				}
				reply := s.exchange(ctx, a, r, kind, []byte(encode(poll)), true, false)
				if reply.status == 200 {
					data = reply.Bytes()
					s.version = reply.next
				}
			}
			ok := s.write(ctx, data)
			s.mu.Unlock()
			if !ok {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(60 * time.Millisecond):
			}
		case <-ctx.Done():
			return
		}
	}
}
