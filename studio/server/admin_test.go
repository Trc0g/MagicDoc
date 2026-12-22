package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAdminIsolation(t *testing.T) {
	a := &app{auth: &provider{}}
	for _, s := range []string{"", "bad", "0.0.0.0/0", "::/0", "127.0.0.1,", "10.2.3.4/8"} {
		if _, err := a.adminHandler(s); err == nil {
			t.Fatal(s)
		}
	}
	h, err := a.adminHandler("10.0.0.0/24, ::1")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		handler          http.Handler
		ip, path, origin string
		want             int
	}{
		{a, "10.0.0.1:123", "/admin/v1/folders", "", 404},
		{h, "10.0.1.1:123", "/admin/v1/folders", "", 403},
		{h, "invalid", "/admin/v1/folders", "", 403},
		{h, "10.0.0.2:123", "/admin/v1/folders", "https://external.invalid", 403},
		{h, "[::1]:123", "/openapi/v1/documents", "", 404},
		{h, "[::ffff:10.0.0.2]:123", "/admin/v1/folders", "", 405},
	} {
		r := httptest.NewRequest("GET", tc.path, nil)
		r.RemoteAddr = tc.ip
		r.Header.Set("X-Forwarded-For", "10.0.0.1")
		r.Header.Set("X-Real-IP", "10.0.0.1")
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		tc.handler.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Fatalf("%s got %d want %d", tc.ip, w.Code, tc.want)
		}
	}
}

func TestAdminCreate(t *testing.T) {
	db := testDatabase(t)
	a := &app{db: db, auth: &provider{issuer: "https://issuer.invalid", origin: "https://docs.invalid"}}
	h, err := a.adminHandler("127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	owner := "10000000-0000-4000-8000-000000000001"
	call := func(route, key string, b M, want int) string {
		t.Helper()
		r, _ := http.NewRequest("POST", srv.URL+"/admin/v1/"+route, strings.NewReader(encode(b)))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Idempotency-Key", key)
		resp, err := srv.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var m M
		if err = json.NewDecoder(resp.Body).Decode(&m); err != nil || resp.StatusCode != want {
			t.Fatalf("%s %d %v %v", route, resp.StatusCode, m, err)
		}
		if want < 300 && (!docID.MatchString(str(m["id"])) || m["owner_sub"] != owner) {
			t.Fatal(m)
		}
		return str(m["id"])
	}
	folder := M{"title": "测试目录", "owner_sub": owner}
	key := id()
	root := call("folders", key, folder, 201)
	if call("folders", key, folder, 200) != root {
		t.Fatal("replay")
	}
	folder["folder_id"] = root
	call("folders", key, folder, 409)
	sub := call("folders", "", folder, 201)
	call("folders", "", M{"title": "无归属"}, 400)
	for _, route := range []string{"documents", "markdown"} {
		b := M{"owner_sub": owner, "title": "示例", "folder_id": sub, "markdown": "# 测试标题"}
		k := call(route, key, b, 201)
		if call(route, key, b, 200) != k {
			t.Fatal("duplicate")
		}
		if route == "markdown" {
			other := call(route, id(), b, 201)
			var count int
			check(db.QueryRow("SELECT count(*) FROM files WHERE id IN ($1,$2) AND name='示例.md'", k, other).Scan(&count))
			if count != 2 {
				t.Fatal("same title must allow distinct documents")
			}
		}
		var kind, content string
		check(db.QueryRow("SELECT kind,content FROM files f JOIN oidc_users u ON f.owner_id=u.user_id WHERE f.id=$1 AND f.node=$2 AND u.subject=$3", k, sub, owner).Scan(&kind, &content))
		if route == "markdown" && (kind != "md" || content != "# 测试标题") || route == "documents" && (kind != "rich" || !strings.Contains(content, "heading") || !strings.Contains(content, "测试标题")) {
			t.Fatal(kind, content)
		}
	}
}

func TestAdminResources(t *testing.T) {
	db := testDatabase(t)
	a := &app{db: db, auth: &provider{issuer: "https://admin.invalid", origin: "https://docs.invalid"}}
	h, err := a.adminHandler("127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	call := func(method, path string, b M, want int) M {
		t.Helper()
		req, e := http.NewRequest(method, srv.URL+"/admin/v1/"+path, strings.NewReader(encode(b)))
		check(e)
		req.Header.Set("Content-Type", "application/json")
		res, e := srv.Client().Do(req)
		check(e)
		defer res.Body.Close()
		var m M
		if e = json.NewDecoder(res.Body).Decode(&m); e != nil || res.StatusCode != want {
			t.Fatalf("%s %s %d %v %v", method, path, res.StatusCode, m, e)
		}
		return m
	}
	owner := "10000000-0000-4000-8000-000000000001"
	other := "10000000-0000-4000-8000-000000000002"
	group := "10000000-0000-4000-8000-000000000003"
	folder := func() string {
		return str(call("POST", "folders", M{"owner_sub": owner, "title": "项目"}, 201)["id"])
	}
	kb := call("POST", "folders", M{"owner_sub": owner, "title": "研发", "type": "knowledge_base"}, 201)
	if kb["parent_id"] != nil || kb["type"] != "knowledge_base" {
		t.Fatal(kb)
	}
	root, sub := folder(), folder()
	call("PATCH", "folders/"+root, M{"type": "knowledge_base"}, 200)
	path := "folders/" + root
	call("PATCH", "folders/"+sub, M{"parent_id": root, "name": "子目录"}, 200)
	call("PATCH", path, M{"parent_id": sub, "name": "不应生效"}, 400)
	if m := call("GET", "folders/"+sub, nil, 200); m["name"] != "子目录" || m["parent_id"] != root {
		t.Fatal(m)
	}
	call("GET", "folders/default/children", nil, 400)
	call("GET", "folders/default/children?owner_sub="+owner, nil, 200)
	adminGrant := M{"principal_type": "user", "principal_id": other, "role": "admin"}
	call("PUT", path+"/permissions", M{"grants": []M{adminGrant}}, 200)
	call("PUT", "folders/"+sub+"/permissions", M{"grants": []M{adminGrant}}, 400)
	call("PUT", path+"/permissions", M{"grants": []M{{"principal_type": "group", "principal_id": group, "role": "admin"}}}, 400)
	grants := []M{{"principal_type": "group", "principal_id": group, "role": "editor"}, {"principal_type": "user", "principal_id": other, "role": "viewer"}}
	call("PUT", path+"/permissions", M{"grants": grants}, 200)
	call("PUT", path+"/permissions", M{}, 400)
	for _, kind := range []string{"documents", "markdown"} {
		doc := str(call("POST", kind, M{"owner_sub": other, "title": "初始", "folder_id": sub}, 201)["id"])
		route := "documents/" + doc
		content := route + "/content"
		v := call("GET", content, nil, 200)["version"]
		body := M{"version": v, "content": M{"format": "markdown", "value": "# 修改成功"}}
		call("PUT", content, body, 200)
		call("PUT", content, body, 409)
		if m := call("GET", content+"?format=markdown", nil, 200); !strings.Contains(str(m["value"]), "修改成功") {
			t.Fatal(m)
		}
		inherits := func(want bool) {
			t.Helper()
			var actual bool
			check(db.QueryRow("SELECT EXISTS(SELECT FROM effective_grants JOIN files USING(file_key) WHERE id=$1 AND principal=$2)", doc, "group:"+a.auth.issuer+"|"+group).Scan(&actual))
			if want != actual {
				t.Fatal("inherit", actual)
			}
		}
		inherits(true)
		call("PUT", route+"/permissions", M{"permission_mode": "restricted", "grants": []M{}}, 200)
		inherits(false)
		call("PUT", route+"/permissions", M{"permission_mode": "inherit", "grants": []M{}}, 200)
		inherits(true)
		call("POST", route+"/transfer", M{"owner_sub": owner}, 409)
		call("GET", content, nil, 200)
	}
	list := "folders/" + sub + "/children?limit=1"
	m := call("GET", list, nil, 200)
	n := call("GET", list+"&cursor="+str(m["next_cursor"]), nil, 200)
	if m["has_more"] != true || n["has_more"] != false || len(arr(n["items"])) != 1 || obj(arr(n["items"])[0])["owner_sub"] != owner || obj(arr(n["items"])[0])["creator_sub"] != other {
		t.Fatal(m, n)
	}
	call("POST", "folders/"+sub+"/transfer", M{"owner_sub": other}, 409)
	call("POST", path+"/transfer", M{"owner_sub": other}, 200)
	if call("GET", path, nil, 200)["owner_sub"] != other || call("GET", "folders/"+sub, nil, 200)["owner_sub"] != other {
		t.Fatal("owner")
	}
}
