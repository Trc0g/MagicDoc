package main

import (
	"database/sql"
	"encoding/json"
	"maps"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode/utf16"
)

var clientID = regexp.MustCompile("^[a-f0-9-]{36}$")

func snapshot(v any) string {
	m := obj(v)
	valid(m["type"] == "doc")
	arr(m["content"])
	data := encode(m)
	if len(data) > 16<<20 {
		fail(413, "文档超过 16 MiB")
	}
	return data
}
func (c *request) content(f *file) string {
	var s string
	check(c.row("SELECT content FROM files WHERE id=$1 AND version=$2", f.id, f.version).Scan(&s))
	return s
}
func (c *request) save(f *file, client, data, content string) {
	c.saveSnapshot(f, content, 1)
	if client != "" {
		c.exec("INSERT INTO changes VALUES($1,$2,$3,$4)", f.id, f.version, client, data)
		c.written = []revision{{f.version, client, data}}
	}
	c.syncMedia(f.id, content)
}

func (c *request) saveSnapshot(f *file, content string, revisions int64) {
	allow(f.editable())
	f.version += revisions
	f.updated = max(now(), f.updated+1)
	c.exec("UPDATE files SET content=$1,name=$2,icon=$3,version=$4,updated_at=$5 WHERE id=$6", content, f.name, f.icon, f.version, f.updated, f.id)
	c.changedDoc = f.id
}

func (c *request) rich(f *file) M {
	if !c.post {
		m := c.mediaMeta(f)
		m["content"] = json.RawMessage(c.content(f))
		return m
	}
	b := c.body
	base := number(b["version"])
	if b["sync"] != true {
		allow(f.editable())
		s := c.richSnapshot(f.id, b["content"])
		n, i := stringOf(b["name"]), str(b["icon"])
		valid(size(n) <= 160 && size(i) <= 16)
		if base == f.version {
			f.name = n
			f.icon = i
			c.save(f, "", "", s)
		} else if base+1 != f.version || n != f.name || i != f.icon || c.content(f) != s {
			fail(409, "文档已更新，请保存为副本")
		}
		return f.meta()
	}
	client := str(b["client"])
	valid(clientID.MatchString(client))
	steps := []any{}
	if v, ok := b["steps"]; ok {
		steps = arr(v)
	}
	meta := M{}
	if v, ok := b["meta"]; ok {
		meta = obj(v)
	}
	accepted := base == f.version
	if len(steps)+len(meta) > 0 {
		allow(f.editable())
		if accepted {
			for k, v := range meta {
				switch k {
				case "name":
					f.name = stringOf(v)
					valid(size(f.name) <= 160)
				case "icon":
					f.icon = stringOf(v)
					valid(size(f.icon) <= 16)
				default:
					valid(false)
				}
			}
			var data string
			if len(steps) > 0 {
				for _, step := range steps {
					valid(str(obj(step)["stepType"]) != "")
				}
				data = snapshot(b["content"])
			} else {
				data = c.content(f)
			}
			c.save(f, client, encode(steps), data)
		}
	}
	out := f.meta()
	changes := []M{}
	for _, change := range c.history(f, base, 16) {
		changes = append(changes, M{"client": change.client, "steps": json.RawMessage(change.data)})
	}
	out["changes"] = changes
	c.presence(f, out, client, b["caret"], accepted, 16<<20)
	return out
}

// CodeMirror counts UTF-16 code units, including two for supplementary characters.
func apply(text string, sections []any) string {
	src := utf16.Encode([]rune(text))
	dst := []uint16{}
	for _, section := range sections {
		parts, replace := section.([]any)
		var n int64
		if replace {
			valid(len(parts) > 0)
			n = number(parts[0])
		} else {
			n = number(section)
		}
		valid(n <= int64(len(src)))
		if replace {
			for i, line := range parts[1:] {
				if i > 0 {
					dst = append(dst, 10)
				}
				dst = append(dst, utf16.Encode([]rune(stringOf(line)))...)
			}
		} else {
			dst = append(dst, src[:n]...)
		}
		src = src[n:]
		valid(len(dst) <= 2<<20)
	}
	valid(len(src) == 0)
	for i := 0; i < len(dst); i++ {
		if utf16.IsSurrogate(rune(dst[i])) {
			valid(i+1 < len(dst) && utf16.DecodeRune(rune(dst[i]), rune(dst[i+1])) != '�')
			i++
		}
	}
	result := string(utf16.Decode(dst))
	valid(len(result) <= 2<<20)
	return result
}
func (c *request) mediaMeta(f *file) M {
	m := f.meta()
	if c.storage != nil {
		m["uploadLimits"] = M{"images": c.storage.imageLimit, "attachments": c.storage.attachmentLimit, "direct": c.storage.direct != nil && c.storage.direct.upload}
	}
	return m
}
func (c *request) markdownInitial(f *file) M {
	m := c.mediaMeta(f)
	m["text"] = c.content(f)
	return m
}
func (c *request) markdown(f *file) M {
	b := c.body
	if c.post && b["rename"] != nil {
		name := title(str(b["rename"]), 180)
		if strings.HasSuffix(strings.ToLower(name), ".md") {
			name = name[:len(name)-3]
		}
		c.rename(f, title(name, 177)+".md")
		return f.meta()
	}
	var base int64
	var updates []any
	if c.post {
		base = number(b["version"])
		updates = arr(b["updates"])
		valid(len(updates) <= 100)
		allow(len(updates) == 0 || f.editable())
	} else {
		if c.r.URL.RawQuery == "" {
			return c.markdownInitial(f)
		}
		n, e := strconv.ParseInt(c.r.URL.Query().Get("since"), 10, 64)
		valid(e == nil && n >= 0)
		base = n
	}
	if base > f.version {
		fail(409, "文档已更新")
	}
	accepted := base == f.version
	if accepted && len(updates) > 0 {
		old := c.content(f)
		text := old
		// Preserve one version per CodeMirror operation, but write the final
		// snapshot only once. No partial batch can become visible on failure.
		clients, data := make([]string, len(updates)), make([]string, len(updates))
		for i, v := range updates {
			m := obj(v)
			clients[i] = str(m["clientID"])
			valid(clientID.MatchString(clients[i]))
			text = apply(text, arr(m["changes"]))
			data[i] = encode(m)
			c.written = append(c.written, revision{base + 1 + int64(i), clients[i], data[i]})
		}
		c.saveSnapshot(f, text, int64(len(updates)))
		c.exec(`INSERT INTO changes(doc,version,client,data)
 SELECT $1,$2::bigint+i,client,data FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS u(client,data,i)`,
			f.id, base, clients, data)
		if strings.Contains(old, "/studio/api/documents/") || strings.Contains(text, "/studio/api/documents/") {
			c.syncMedia(f.id, text)
		}
	}
	m := f.meta()
	list := []json.RawMessage{}
	for _, change := range c.history(f, base, 100) {
		list = append(list, json.RawMessage(change.data))
	}
	m["updates"] = list
	m["peers"] = []M{}
	if v := b["cursor"]; v != nil {
		c.presence(f, m, str(obj(v)["clientID"]), v, accepted, 2<<20)
	}
	return m
}

type participant struct {
	uid, client string
}

type peer struct {
	version, expires int64
	cursor, user     M
	socket           *collaborationSocket
}

type room struct {
	recent  map[int64]revision
	turns   chan struct{}
	peers   map[participant]peer
	sockets map[*collaborationSocket]bool
}

// Group HTTP and WebSocket participants by document. Expiry is a fallback
// for clients without a socket or whose disconnect was never observed.
var live = struct {
	sync.Mutex
	rooms  map[string]*room
	nextGC int64
}{rooms: map[string]*room{}}

// Caller holds live.Mutex.
func roomFor(doc string) *room {
	t := now()
	if t >= live.nextGC {
		live.nextGC = t + 15000
		for k, r := range live.rooms {
			for client, p := range r.peers {
				if p.expires <= t {
					delete(r.peers, client)
				}
			}
			if len(r.peers)+len(r.sockets) == 0 {
				delete(live.rooms, k)
			}
		}
	}
	r := live.rooms[doc]
	if r == nil {
		r = &room{turns: make(chan struct{}, 1), peers: make(map[participant]peer), sockets: make(map[*collaborationSocket]bool)}
		live.rooms[doc] = r
	}
	return r
}

type revision struct {
	version      int64
	client, data string
}

// Keep at most 64 small immutable operations per active room (256 KiB of
// payload). Gaps, evictions, other processes and large pastes fall back to
// PostgreSQL. Call only under live.Mutex, after commit.
func (r *room) remember(batch []revision) {
	if len(r.sockets) == 0 || len(batch) == 0 {
		return
	}
	if r.recent == nil {
		r.recent = make(map[int64]revision)
	}
	for _, rev := range batch {
		slot := rev.version % 64
		if len(rev.data) <= 4096 {
			r.recent[slot] = rev
		} else {
			delete(r.recent, slot)
		}
	}
}

// The file version and permissions have already been read inside the SQL
// transaction. Never serve a partial or non-contiguous range as complete.
func (c *request) history(f *file, base, limit int64) []revision {
	if base > f.version {
		fail(409, "文档已更新")
	}
	rows := c.written
	if len(rows) == 0 && base < f.version && c.socket != nil {
		live.Lock()
		recent := live.rooms[f.id].recent
		for i := base + 1; i <= min(base+64, f.version); i++ {
			rev, ok := recent[i%64]
			if !ok || rev.version != i {
				break
			}
			rows = append(rows, rev)
		}
		live.Unlock()
		if int64(len(rows)) < min(f.version-base, limit) {
			rows = nil
		}
	}
	if len(rows) == 0 && base < f.version {
		c.each("SELECT version,client,data FROM changes WHERE doc=$1 AND version>$2 ORDER BY version LIMIT $3", func(r *sql.Rows) {
			var rev revision
			check(r.Scan(&rev.version, &rev.client, &rev.data))
			if rev.version != base+1+int64(len(rows)) {
				fail(409, "文档已更新")
			}
			rows = append(rows, rev)
		}, f.id, base, limit)
		if int64(len(rows)) != min(limit, f.version-base) {
			fail(409, "文档已更新")
		}
	}
	if reply, ok := c.w.(*collaborationReply); ok {
		reply.next = base + int64(len(rows))
		reply.behind = reply.next < f.version
	}
	return rows
}

func (c *request) presence(f *file, out M, client string, caret any, accepted bool, limit int64) {
	valid(clientID.MatchString(client))
	if reply, ok := c.w.(*collaborationReply); ok && reply.push {
		accepted = false
	}
	var user, cursor M
	if c.uid != "" {
		user = M{"id": c.uid, "name": c.name, "avatar": c.avatar}
	}
	if accepted && caret != nil {
		v := obj(caret)
		head := number(v["head"])
		valid(head <= limit)
		name := c.name
		if name == "" && c.auth == nil {
			name = str(v["name"])
			valid(size(name) <= 24)
		}
		cursor = M{"head": head, "name": name, "client": client}
		if f.kind == "md" {
			a := number(v["anchor"])
			valid(a <= limit)
			cursor["clientID"] = client
			cursor["anchor"] = a
		}
		for k, val := range user {
			cursor[k] = val
		}
		// Preview hides a selection without making the reader leave the room.
		if v["visible"] == false {
			cursor = nil
		}
	}
	if c.auth != nil && c.uid == "" {
		out["peers"] = []M{}
		out["people"] = []M{}
		return
	}
	// Until the transaction commits, neither a failed edit nor a revoked
	// session may publish presence. Fill the response after updating our slot.
	publish := func() {
		self := participant{c.uid, client}
		peers, people := []M{}, []M{}
		seen := map[string]bool{}
		live.Lock()
		room := roomFor(f.id)
		if c.socket != nil && len(room.sockets) > 1 {
			out["shared"] = true
		}
		t := now()
		// Stale retries carry positions from an older document. Never overwrite
		// a newer cursor or emit a spurious leave/join while catching up.
		if accepted {
			prev, online := room.peers[self]
			room.peers[self] = peer{f.version, t + 15000, cursor, user, c.socket}
			moved := prev.version != f.version || !maps.Equal(prev.cursor, cursor) || !maps.Equal(prev.user, user)
			if c.changedDoc == "" && (!online || moved) {
				room.notify(c.socket, "presence")
			}
		}
		for key, p := range room.peers {
			if p.expires <= t {
				delete(room.peers, key)
				continue
			}
			if key.uid != "" && !seen[key.uid] {
				people = append(people, p.user)
				seen[key.uid] = true
			}
			// Tabs need distinct collaboration clients, but share a signed-in identity.
			// Anonymous standalone editors have no account ID to compare.
			if key != self && (key.uid == "" || key.uid != c.uid) && p.version == f.version && p.cursor != nil {
				peers = append(peers, p.cursor)
			}
		}
		live.Unlock()
		sort.Slice(people, func(i, j int) bool { return str(people[i]["id"]) < str(people[j]["id"]) })
		sort.Slice(peers, func(i, j int) bool { return str(peers[i]["client"]) < str(peers[j]["client"]) })
		out["people"] = people
		out["peers"] = peers
		out["online"] = len(people)
	}
	if c.tx != nil {
		c.publishPresence = publish
	} else {
		publish()
	}
}
