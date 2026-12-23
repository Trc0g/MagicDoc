package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Only hints go to other sockets. Each client pulls with its own version,
// identity and current permissions. Reconnects and HTTP polling use the same
// change log, so notifications can be coalesced or lost without losing edits.
type collaborationSocket struct {
	conn *websocket.Conn
	doc  string
	participant
	guest   bool
	pending chan string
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
	roomFor(doc).sockets[s] = true
	live.Unlock()
	defer s.leave()
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go s.hints(ctx)
	// Requests are serialized per tab; no unbounded queue of incoming bodies.
	// Limit an individual connection to 50 exchanges per second.
	var next time.Time
	for {
		if delay := time.Until(next); delay > 0 {
			time.Sleep(delay)
		}
		readCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
		typ, data, err := conn.Read(readCtx)
		cancel()
		if err != nil || typ != websocket.MessageText {
			return
		}
		next = time.Now().Add(20 * time.Millisecond)
		reply := s.exchange(ctx, c.app, r, kind, data)
		if !s.write(ctx, reply.Bytes()) || reply.status == 401 || reply.status == 403 || reply.status == 404 {
			return
		}
	}
}

// Each reply wraps the same JSON payload and status returned by HTTP.
type collaborationReply struct {
	bytes.Buffer
	header http.Header
	status int
}

func (w *collaborationReply) Header() http.Header { return w.header }
func (w *collaborationReply) WriteHeader(status int) {
	w.status = status
	fmt.Fprintf(&w.Buffer, `{"status":%d,"body":`, status)
}

func (s *collaborationSocket) exchange(ctx context.Context, a *app, r *http.Request, kind string, data []byte) *collaborationReply {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	frame := r.Clone(ctx)
	frame.Method = http.MethodPost
	reply := &collaborationReply{header: make(http.Header)}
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
		} else {
			valid(c.body["rename"] == nil)
			client = str(obj(c.body["cursor"])["clientID"])
			updates := arr(c.body["updates"])
			valid(len(updates) <= 100)
			for _, item := range updates {
				valid(str(obj(item)["clientID"]) == client)
			}
		}
		valid(clientID.MatchString(client) && (s.client == "" || s.client == client))
		s.client = client
		c.socket = s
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

// The websocket library serializes concurrent writes. Cap fan-out so a burst
// from many collaborators needs at most one catch-up per 75ms per reader.
func (s *collaborationSocket) hints(ctx context.Context) {
	for {
		select {
		case event := <-s.pending:
			if !s.write(ctx, []byte(encode(M{"type": event}))) {
				return
			}
			time.Sleep(75 * time.Millisecond)
		case <-ctx.Done():
			return
		}
	}
}
