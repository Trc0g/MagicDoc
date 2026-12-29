package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5/pgconn"
	_ "github.com/jackc/pgx/v5/stdlib"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed schema.sql
var schema string

type M = map[string]any
type app struct {
	db      *sql.DB
	storage *storage
	auth    *provider
	chat    *chatConfig
}
type request struct {
	deadline               int64
	grantDue, grantExpired bool
	job                    string
	*app
	w                          http.ResponseWriter
	r                          *http.Request
	tx                         *sql.Tx
	uid, name, avatar, session string
	groups                     map[string]M
	identity                   checkKey
	sourceClient, tokenBinding string
	delegationExp              int64
	verified                   map[string]checkKey
	groupsUnavailable          bool
	prepared                   string
	body                       M
	post                       bool
	status                     int
	after                      func()
	socket                     *collaborationSocket
	syncRead                   bool // validated WebSocket poll, including cursor and delta pushes
	publishPresence            func()
	changedDoc                 string
	written                    []revision
	upload                     *mediaUpload
	officeSource               storedObject
	closeOffice                io.Closer
}
type failure struct {
	status  int
	message string
}

func fail(code int, msg string) { panic(failure{code, msg}) }
func valid(ok bool) {
	if !ok {
		fail(400, "无效的请求内容")
	}
}
func allow(ok bool) {
	if !ok {
		fail(403, "没有此文档的访问或操作权限")
	}
}
func found(ok bool) {
	if !ok {
		fail(404, "找不到文档")
	}
}
func check(e error) {
	if e != nil {
		panic(e)
	}
}
func str(v any) string      { s, _ := v.(string); return s }
func stringOf(v any) string { s, ok := v.(string); valid(ok); return s }
func obj(v any) M           { m, ok := v.(M); valid(ok); return m }
func arr(v any) []any       { a, ok := v.([]any); valid(ok); return a }
func number(v any) int64 {
	n, ok := v.(float64)
	valid(ok && n >= 0 && n <= 9007199254740991 && n == float64(int64(n)))
	return int64(n)
}
func size(s string) int      { return utf8.RuneCountInString(s) }
func encode(v any) string    { b, e := json.Marshal(v); check(e); return string(b) }
func raw(v []byte) string    { return base64.RawURLEncoding.EncodeToString(v) }
func digest(s string) string { v := sha256.Sum256([]byte(s)); return raw(v[:]) }
func token() string          { v := make([]byte, 32); _, e := rand.Read(v); check(e); return raw(v) }
func id() string             { v := make([]byte, 16); _, e := rand.Read(v); check(e); return hex.EncodeToString(v) }
func now() int64             { return time.Now().UnixMilli() }
func env(k, def string) string {
	if s := os.Getenv(k); s != "" {
		return s
	}
	return def
}
func (c *request) cookie(name string) string {
	v, e := c.r.Cookie(name)
	if e != nil {
		return ""
	}
	return v.Value
}
func (c *request) setCookie(name, value string, age int) {
	http.SetCookie(c.w, &http.Cookie{Name: name, Value: value, MaxAge: age, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: strings.HasPrefix(c.auth.origin, "https://")})
}
func (c *request) begin() {
	var e error
	var opts *sql.TxOptions
	if c.syncRead || !c.post && !strings.HasPrefix(c.r.URL.Path, "/personal/share/") && c.r.URL.Path != "/auth/callback" {
		path := c.r.URL.Path
		// Opening Office for editing closes its draft to further API writes.
		opts = &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: path != "/native" && !strings.HasPrefix(path, bootstrapPath) && !strings.HasPrefix(path, "/openapi/")}
	}
	c.tx, e = c.db.BeginTx(c.r.Context(), opts)
	check(e)
	// Lock the tree before taking row locks. A subtree cannot change libraries
	// between a write's permission check and its commit, or miss a concurrent insert.
	if c.post && !c.syncRead {
		path := c.r.URL.Path
		move := path == "/knowledge/" && (c.body["action"] == "relocate" || c.body["action"] == "transfer") ||
			strings.HasPrefix(path, "/admin/v1/folders/") && (c.r.Method == "PATCH" || strings.HasSuffix(path, "/transfer")) ||
			strings.HasPrefix(path, "/openapi/v1/folders/") && strings.HasSuffix(path, "/move")
		if move {
			c.exec("SELECT pg_advisory_xact_lock(78120532)")
		} else {
			c.exec("SELECT pg_advisory_xact_lock_shared(78120532)")
		}
	}
}
func (c *request) exec(q string, args ...any) int64 {
	res, e := c.tx.ExecContext(c.r.Context(), q, args...)
	check(e)
	n, e := res.RowsAffected()
	check(e)
	return n
}
func (c *request) row(q string, args ...any) *sql.Row {
	return c.tx.QueryRowContext(c.r.Context(), q, args...)
}
func (c *request) each(q string, fn func(*sql.Rows), args ...any) {
	rows, e := c.tx.QueryContext(c.r.Context(), q, args...)
	check(e)
	defer rows.Close()
	for rows.Next() {
		fn(rows)
	}
	check(rows.Err())
}
func exists(e error) bool {
	if errors.Is(e, sql.ErrNoRows) {
		return false
	}
	check(e)
	return true
}
func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

var docID = regexp.MustCompile("^[a-f0-9]{32}$")

const bootstrapPath = "/bootstrap/"

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.serve(w, r, (*request).publicRoute)
}

func (a *app) serve(w http.ResponseWriter, r *http.Request, route func(*request)) {
	c := &request{app: a, r: r, w: w, status: 200, post: r.Method == "POST"}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	defer func() {
		if c.closeOffice != nil {
			c.closeOffice.Close()
		}
		if c.tx != nil {
			c.tx.Rollback()
		}
		if v := recover(); v != nil {
			f, ok := v.(failure)
			if !ok {
				f = failure{503, "文档服务暂不可用"}
				if pe, yes := v.(*pgconn.PgError); yes {
					log.Print("database error ", pe.Code, " ", pe.ConstraintName)
					if pe.Code == "23505" || pe.Code == "40001" || pe.Code == "40P01" {
						f = failure{409, "记录已存在或发生并发修改，请刷新后重试"}
					}
				} else {
					log.Printf("request error %T", v)
				}
			}
			if strings.HasPrefix(r.URL.Path, "/openapi/") {
				c.apiError(f)
				return
			}
			respond(w, f.status, M{"error": f.message})
		}
	}()
	route(c)
}
func (c *request) publicRoute() {
	r, w := c.r, c.w
	// A registered origin and client ID suffice for the authorization redirect.
	// Until the secret arrives, never load old sessions or accept share tickets.
	if c.auth != nil && c.auth.loginOnly {
		if r.Method == http.MethodGet {
			switch r.URL.Path {
			case "/auth/session":
				respond(w, 200, c.sessionInfo())
				return
			case "/auth/login", "/auth/callback":
				c.login(r.URL.Path == "/auth/callback")
				return
			}
			if strings.HasPrefix(r.URL.Path, bootstrapPath) {
				respond(w, 401, M{"error": "请先登录即应", "session": c.sessionInfo()})
				return
			}
		}
		fail(401, "请先登录即应")
	}
	if strings.HasPrefix(r.URL.Path, "/collaboration/") {
		c.collaborate()
		return
	}
	if strings.HasPrefix(r.URL.Path, "/office-internal/") {
		c.officeInternal()
		return
	}
	if r.URL.Path == senderJWKSPath {
		found(c.auth != nil && c.auth.sender != nil)
		if r.Method != "GET" && r.Method != "HEAD" {
			fail(405, "method_not_allowed")
		}
		respond(w, 200, c.auth.sender.publicKeys(r.Context()))
		return
	}
	if strings.HasPrefix(r.URL.Path, "/admin/") {
		fail(404, "not_found")
	}
	if strings.HasPrefix(r.URL.Path, "/openapi/") {
		c.openAPI()
		return
	}
	_, mediaID, media := parseAttachmentPath(r.URL.Path)
	if !c.post && r.Method != "GET" && !(r.Method == "HEAD" && (media && mediaID != "" || strings.HasPrefix(r.URL.Path, "/office/download/"))) {
		fail(405, "请求方式不支持")
	}
	path := r.URL.Path
	if strings.HasPrefix(path, bootstrapPath) {
		if c.post {
			fail(405, "请求方式不支持")
		}
		// Ordinary navigations and link prefetches must never consume an Office draft.
		valid(r.Header.Get("X-MagicDoc-Initial") == "1")
	}
	if c.authenticate(path) {
		return
	}
	if strings.HasPrefix(path, "/slide-media/") {
		c.media()
		return
	}
	if c.post && path == "/office/upload" {
		c.prepareOfficeUpload()
	} else if c.post && isAttachmentUpload(path) {
		if strings.Split(r.Header.Get("Content-Type"), ";")[0] == "application/json" {
			b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
			valid(e == nil && json.Unmarshal(b, &c.body) == nil && c.body != nil)
			found(c.storage.direct != nil && c.storage.direct.upload)
			valid(c.body["action"] == "init" || c.body["action"] == "complete")
			if c.body["action"] == "complete" {
				c.prepareUpload(path)
			}
		} else {
			c.prepareUpload(path)
		}
	} else if c.post {
		valid(strings.Split(r.Header.Get("Content-Type"), ";")[0] == "application/json")
		b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 48<<20))
		valid(e == nil && json.Unmarshal(b, &c.body) == nil && c.body != nil)
	}
	if strings.HasPrefix(path, "/sender/") {
		respond(w, 200, c.senderRoute(path))
		return
	}
	if doc, ok := parseMentionPath(path); ok {
		respond(w, 200, c.handleMentions(path, doc))
		return
	}
	c.execute(path)
}

// HTTP requests and authenticated WebSocket frames share the same transaction,
// row locks, permission checks, version conflict handling and audit hooks.
func (c *request) execute(path string) {
	c.prepareAccess(path)
	c.begin()
	if c.post && !c.syncRead && c.uid != "" {
		c.actor()
	}
	result := c.route(path)
	c.checkAccess()
	c.commit()
	if c.after != nil {
		c.after()
	}
	if result != nil {
		respond(c.w, c.status, result)
	}
}
func (c *request) route(path string) any {
	switch {
	case path == "/office/upload" && c.post:
		return c.create("office")
	case strings.HasPrefix(path, "/office/download/") && !c.post:
		return c.officeDownload(strings.TrimPrefix(path, "/office/download/"))
	case strings.HasPrefix(path, "/office/copy/") && c.post:
		return c.copyOffice(strings.TrimPrefix(path, "/office/copy/"))
	case path == "/auth/check":
		return c.native()
	case path == "/native":
		return c.editor()
	case path == "/knowledge/":
		return c.knowledge()
	case path == "/personal/access-requests":
		return c.accessRequests()
	case path == "/personal/state":
		return c.state()
	case strings.HasPrefix(path, "/personal/share/"):
		return c.share(strings.TrimPrefix(path, "/personal/share/"))
	case strings.HasPrefix(path, "/links/"):
		return c.visit(strings.TrimPrefix(path, "/links/"))
	case strings.HasPrefix(path, bootstrapPath):
		return c.resolveDocument(strings.TrimPrefix(path, bootstrapPath), true)
	case strings.HasPrefix(path, "/resolve-document/"):
		return c.resolveDocument(strings.TrimPrefix(path, "/resolve-document/"), false)
	}
	if doc, att, ok := parseAttachmentPath(path); ok {
		if c.post {
			found(att == "")
			f := c.file(doc, false)
			found(f.supportsMedia())
			if c.upload == nil {
				return c.initDirect(f, isImagePath(path))
			}
			return c.attachUpload(f)
		}
		found(att != "")
		f := c.file(doc, false)
		found(f.supportsMedia())
		return c.downloadAttachment(f, att, isImagePath(path))
	}
	kind, key := "md", strings.TrimPrefix(path, "/")
	if strings.HasPrefix(path, "/rich/") {
		kind = "rich"
		key = path[6:]
	} else if strings.HasPrefix(path, "/office/") {
		kind = "office"
		key = path[8:]
	}
	if key == "" {
		if c.post {
			return c.create(kind)
		}
		return c.list(kind)
	}
	f := c.file(key, false)
	found(f.kind == kind)
	allow(f.role != "")
	switch kind {
	case "office":
		return c.office(f, c.fileBucket(f))
	case "md":
		return c.markdown(f)
	default:
		return c.rich(f)
	}
}

func (c *request) resolveDocument(key string, bootstrap bool) M {
	var mode string
	if bootstrap {
		q, err := url.ParseQuery(c.r.URL.RawQuery)
		mode = q.Get("mode")
		valid(err == nil && (len(q) == 0 || len(q) == 1 && len(q["mode"]) == 1 && (mode == "view" || mode == "edit" || mode == "review")))
	}
	f := c.file(key, false)
	if f.role == "" {
		fail(403, "你没有访问此文档的权限")
	}
	result := M{"kind": f.kind, "rights": f.rights()}
	if f.needsPassword && mode == "edit" {
		result["unlockEdit"] = true
	}
	if c.post || c.r.Header.Get("X-MagicDoc-Initial") != "1" {
		return result
	}
	// Keep routing, the snapshot and the optional signed configuration under one ACL.
	var bucket string
	switch f.kind {
	case "office":
		bucket = c.fileBucket(f)
		result["initial"] = c.office(f, bucket)
	case "rich":
		result["initial"] = c.rich(f)
	case "md":
		if bootstrap || c.r.URL.RawQuery == "" {
			result["initial"] = c.markdownInitial(f)
		}
	}
	if !bootstrap {
		return result
	}
	reply := M{"session": c.sessionInfo(), "resolved": result}
	if f.kind == "office" {
		if office := c.bootstrapOffice(f, bucket, mode); office != nil {
			reply["office"] = office
		}
	}
	return reply
}

func openDB() *sql.DB {
	address := url.URL{Scheme: "postgres", Host: env("DB_HOST", "postgres") + ":" + env("DB_PORT", "5432"), Path: "/" + env("DB_NAME", "magicdoc"), User: url.UserPassword(env("DB_USER", "magicdoc"), os.Getenv("DB_PWD"))}
	q := address.Query()
	q.Set("search_path", "studio")
	// Short ACL queries over recursive folder views should not trigger LLVM compilation.
	q.Set("jit", "off")
	q.Set("sslmode", env("STUDIO_PG_SSLMODE", "disable"))
	address.RawQuery = q.Encode()
	db, e := sql.Open("pgx", address.String())
	check(e)
	db.SetMaxOpenConns(24)
	db.SetMaxIdleConns(8)
	return db
}
func connect() *sql.DB {
	db := openDB()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	tx, e := db.BeginTx(ctx, nil)
	check(e)
	defer tx.Rollback()
	_, e = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(85017325); CREATE SCHEMA IF NOT EXISTS studio;"+schema)
	check(e)
	check(tx.Commit())
	return db
}
func main() {
	if len(os.Args) == 2 && os.Args[1] == "delegation-check" {
		p := configure()
		if p == nil || !optional(p.discoverDelegation) {
			log.Fatal("Delegation discovery unavailable or incompatible")
		}
		fmt.Println("Discovery OK: registered_clients, callback_origin_jwks, audience", p.audience())
		keys := arr(p.call(delegationKeys, "", nil)["keys"])
		if len(keys) == 0 {
			log.Fatal("No delegation signing keys published by issuer")
		}
		fmt.Println("Issuer delegation JWKS entries:", len(keys))
		return
	}
	db := connect()
	defer db.Close()
	if len(os.Args) > 1 && os.Args[1] == "import" {
		importData(db, os.Stdin)
		return
	}
	// Object reservations commit separately from document transactions so GC
	// can reclaim failed writes without waiting for a document lock.
	pool := openDB()
	defer pool.Close()
	pool.SetMaxOpenConns(4)
	store := newStorage(pool)
	if len(os.Args) > 1 && (os.Args[1] == "storage-migrate" || os.Args[1] == "storage-gc") {
		(&app{db: db, storage: store}).maintainStorage(os.Args[1])
		return
	}
	var legacy, loaded bool
	check(db.QueryRow("SELECT EXISTS(SELECT 1 FROM migrations WHERE name='workspace-v1'), EXISTS(SELECT 1 FROM oidc_users)").Scan(&legacy, &loaded))
	if info, e := os.Stat("/var/lib/euro-office/documentserver/markdown/workspace.sqlite3"); e != nil && !os.IsNotExist(e) {
		log.Fatal("Cannot inspect the legacy workspace")
	} else if e == nil && info.Size() > 0 && !legacy {
		log.Fatal("Run the workspace migration before starting Studio")
	}
	if len(os.Args) > 1 && os.Args[1] == "admin" {
		p := &provider{issuer: strings.TrimRight(os.Getenv("MAGICDOC_OIDC_ISSUER"), "/"), origin: strings.TrimRight(os.Getenv("MAGICDOC_OIDC_ORIGIN"), "/")}
		p.validateOrigins()
		(&app{db: db, auth: p, storage: store}).runAdmin()
		return
	}
	auth := configure()
	if auth == nil && loaded {
		log.Fatal("OIDC must be configured for this workspace")
	}
	loginOnly := auth != nil && auth.loginOnly
	if len(os.Args) > 1 && os.Args[1] == "sender-keys" {
		if len(os.Args) != 3 || auth == nil || loginOnly {
			log.Fatal("sender-keys requires OIDC and init|prepare|activate|retire|replace-lost")
		}
		auth.manageKeys(db, os.Args[2])
		return
	}
	if !loginOnly && os.Getenv("MAGICDOC_SENDER") == "1" {
		if auth == nil {
			log.Fatal("Sender requires OIDC")
		}
		if !strings.HasPrefix(auth.origin, "https://") || !strings.HasPrefix(auth.issuer, "https://") {
			log.Fatal("Sender requires HTTPS")
		}
		auth.manageKeys(db, "init")
		auth.sender = newSender(auth, db)
	}
	chat, err := configureChat(auth)
	if err != nil {
		log.Fatal(err)
	}
	a := &app{db: db, auth: auth, storage: store, chat: chat}
	if chat != nil {
		go a.chatLoop(context.Background())
	}
	if !loginOnly {
		go a.storageLoop()
	}
	if auth != nil && !loginOnly {
		go a.refreshLoop()
		if os.Getenv("MAGICDOC_OPENAPI") == "1" {
			auth.replay.init(db, env("MAGICDOC_DPOP_STATE_DIR", "/var/lib/euro-office/documentserver/markdown/dpop"))
			if auth.replay.ready() {
				go a.jobLoop()
			}
		}
		if h := configuredHook(); h != nil {
			go h.run(db)
		}
	}
	if !loginOnly && os.Getenv("MAGICDOC_ADMIN_LISTEN") != "" {
		go a.runAdmin()
	}
	srv := http.Server{Addr: "127.0.0.1:3017", Handler: a, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second}
	fmt.Println("Studio listening on", srv.Addr)
	log.Fatal(srv.ListenAndServe())
}
