package main

import (
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"time"
)

// Only a dedicated listener can dispatch to admin routes. Never trust proxy headers.
func (a *app) runAdmin() {
	addr := os.Getenv("MAGICDOC_ADMIN_LISTEN")
	if ap, err := netip.ParseAddrPort(addr); err != nil || ap.Port() == 0 {
		log.Fatal("invalid MAGICDOC_ADMIN_LISTEN")
	}
	handler, err := a.adminHandler(os.Getenv("MAGICDOC_ADMIN_ALLOWLIST"))
	if err != nil {
		log.Fatal(err)
	}
	srv := http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}
	cert, key := os.Getenv("MAGICDOC_ADMIN_CERT"), os.Getenv("MAGICDOC_ADMIN_KEY")
	if cert != "" || key != "" {
		log.Fatal(srv.ListenAndServeTLS(cert, key))
	}
	log.Fatal(srv.ListenAndServe())
}

func (a *app) adminHandler(list string) (http.Handler, error) {
	if a.auth == nil {
		return nil, fmt.Errorf("admin API requires configured OIDC user mapping")
	}
	var networks []netip.Prefix
	for _, raw := range strings.Split(list, ",") {
		raw = strings.TrimSpace(raw)
		if ip, err := netip.ParseAddr(raw); err == nil && ip.Zone() == "" {
			ip = ip.Unmap()
			networks = append(networks, netip.PrefixFrom(ip, ip.BitLen()))
			continue
		}
		p, err := netip.ParsePrefix(raw)
		if err != nil || p.Bits() == 0 || p.Addr().Is4In6() || p != p.Masked() {
			return nil, fmt.Errorf("invalid MAGICDOC_ADMIN_ALLOWLIST entry %q", raw)
		}
		networks = append(networks, p)
	}
	// No delegated identity or group membership lookup on this listener.
	local := &app{db: a.db, storage: a.storage, auth: &provider{issuer: a.auth.issuer, origin: a.auth.origin}}
	mux := http.NewServeMux()
	register := func(pattern string, route func(*request)) {
		upload := strings.HasSuffix(pattern, "/upload") || strings.HasSuffix(pattern, "/images") || strings.HasSuffix(pattern, "/attachments")
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if r.Method == "HEAD" {
				w.Header().Set("Allow", "GET")
				respond(w, 405, M{"error": "method_not_allowed"})
				return
			}
			if upload {
				_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Minute))
			}
			if upload || strings.HasSuffix(pattern, "/import") || strings.HasSuffix(pattern, "/download") {
				_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(12 * time.Minute))
			}
			local.serve(w, r, route)
		})
	}
	for _, kind := range []string{"folders", "documents", "markdown"} {
		register("POST /admin/v1/"+kind, (*request).adminCreate)
	}
	origins := os.Getenv("MAGICDOC_ADMIN_IMPORT_ORIGINS")
	imports := trustedHTTPSClient(origins, 5*time.Minute)
	register("POST /admin/v1/documents/upload", (*request).adminUpload)
	register("POST /admin/v1/documents/import", func(c *request) { c.adminImport(origins, imports) })
	register("GET /admin/v1/documents/{id}", (*request).adminResource)
	register("GET /admin/v1/documents/{id}/download", (*request).adminResource)
	register("POST /admin/v1/documents/{id}/images", (*request).adminMedia)
	register("POST /admin/v1/documents/{id}/attachments", (*request).adminMedia)
	register("GET /admin/v1/folders/{id}", (*request).adminResource)
	register("GET /admin/v1/folders/{id}/children", (*request).adminResource)
	register("PATCH /admin/v1/folders/{id}", (*request).adminResource)
	register("PUT /admin/v1/folders/{id}/permissions", (*request).adminResource)
	register("PUT /admin/v1/documents/{id}/permissions", (*request).adminResource)
	register("GET /admin/v1/documents/{id}/content", (*request).adminResource)
	register("PUT /admin/v1/documents/{id}/content", (*request).adminResource)
	register("POST /admin/v1/folders/{id}/transfer", (*request).adminResource)
	register("POST /admin/v1/documents/{id}/transfer", (*request).adminResource)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peer, err := netip.ParseAddrPort(r.RemoteAddr)
		ok := false
		for _, p := range networks {
			if err == nil && p.Contains(peer.Addr().Unmap()) {
				ok = true
				break
			}
		}
		if !ok || r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") != "" {
			respond(w, 403, M{"error": "forbidden"})
			return
		}
		r.Header.Del("Cookie")
		mux.ServeHTTP(w, r)
	}), nil
}

type adminInput struct {
	Type     string  `json:"type,omitempty"`
	Owner    string  `json:"owner_sub"`
	Title    string  `json:"title"`
	Folder   string  `json:"folder_id,omitempty"`
	Markdown *string `json:"markdown,omitempty"`
}

func (c *request) adminDestination(owner, folder string) string {
	c.sourceClient = "admin"
	c.begin()
	c.uid = c.apiUser(owner)
	c.actor()
	parent := folder
	if parent == "" {
		parent = "default"
	}
	if parent != "default" {
		c.adminOwner(parent, true)
	}
	return parent
}

func (c *request) adminCreate() {
	var b adminInput
	c.decodeAPI(&b)
	folder := c.r.URL.Path == "/admin/v1/folders"
	valid(subjectID.MatchString(b.Owner) && (!folder || b.Markdown == nil))
	valid(b.Type == "" || folder && (b.Type == "folder" || b.Type == "knowledge_base" && b.Folder == ""))
	parent := c.adminDestination(b.Owner, b.Folder)
	k := ""
	idem := c.r.Header.Get("Idempotency-Key") != ""
	if idem {
		k = c.replay(b)
	}
	if k == "" {
		if folder {
			k = id()
			var target any = parent
			if b.Type == "knowledge_base" {
				target = nil
			}
			c.exec("INSERT INTO knowledge_nodes(id,name,parent) VALUES($1,$2,$3)", k, title(b.Title, 100), target)
			c.exec("INSERT INTO folder_owners(node,owner_id,creator_id) VALUES($1,$2,$2)", k, c.uid)
		} else {
			doc := apiDocument{Type: "rich", Title: b.Title, Folder: b.Folder}
			if c.r.URL.Path == "/admin/v1/markdown" {
				doc.Type = "markdown"
			}
			if b.Markdown != nil {
				doc.Content = &apiContent{Format: "markdown", Value: *b.Markdown}
			}
			k = c.newDocumentAt(doc, parent)
		}
		if idem {
			c.recordCreation(b, k)
		}
		c.status = 201
	}
	c.adminCreated(k, b.Owner, folder, false)
}
func (c *request) adminCreated(k, owner string, folder, details bool) {
	var result M
	sub := c.adminOwner(k, folder)
	creator := c.adminCreator(k, folder)
	allow(creator == owner)
	c.uid = c.apiUser(sub)
	if folder {
		result = c.folderInfo(k)
	} else {
		f := c.apiFile(k)
		allow(f.role == "owner")
		result = c.documentInfo(f)
		if details {
			c.adminFileDetails(f, result)
		}
	}
	result["owner_sub"] = sub
	result["creator_sub"] = creator
	c.adminFinish(k, result)
}
func (c *request) adminFinish(k string, result M) {
	check(c.tx.Commit())
	c.tx = nil
	log.Printf("admin request=%s peer=%s endpoint=%s resource=%s status=%d", c.w.Header().Get("X-Request-Id"), c.r.RemoteAddr, c.r.URL.Path, k, c.status)
	if c.after != nil {
		c.after()
		return
	}
	respond(c.w, c.status, result)
}
