package main

import (
	"net/http"
	"strings"
	"testing"
)

func TestOrganizationAddress(t *testing.T) {
	a, member := collaborationFixture(t)
	owner, _ := member("owner")
	reader, uid := member("reader")
	other, _ := member("other")
	guest := browser{t, a, map[string]*http.Cookie{}}
	doc := str(owner.api("/", M{"name": "地址.md", "text": "内容"}, 201)["id"])
	share, link := "/personal/share/md:"+doc, "/links/"+doc
	policy := obj(owner.api(share, nil, 200)["policy"])
	update := func(scope, password string) {
		t.Helper()
		policy["scope"], policy["protected"], policy["requests"] = scope, password != "", false
		m := owner.api(share, M{"action": "settings", "policy": policy, "password": password}, 200)
		if m["token"] != nil {
			t.Fatal("unexpected organization secret")
		}
		policy = obj(m["policy"])
	}
	role := func(b browser, want string) {
		t.Helper()
		initial := obj(obj(b.bootstrap(doc, 200, nil)["resolved"])["initial"])
		if initial["role"] != want {
			t.Fatalf("expected %s, got %v", want, initial["role"])
		}
	}
	update("orgView", "")
	guest.bootstrap(doc, 401, nil)
	role(reader, "viewer")
	if strings.Contains(reader.send("/", nil, 200).Body.String(), doc) {
		t.Fatal("orgView listed the file without an independent grant")
	}
	if m := reader.api(link, M{"token": "old-organization-link"}, 200); m["ok"] != true || m["public"] == true {
		t.Fatal(m)
	}
	update("orgEdit", "secret123")
	reader.bootstrap(doc, 403, nil)
	if reader.api(link, M{"action": "check"}, 200)["password"] != true {
		t.Fatal("password challenge missing with requests disabled")
	}
	reader.api(link, M{"password": "wrong"}, 403)
	reader.api(link, M{"password": "secret123"}, 200)
	role(reader, "editor")
	other.cookies["mdlink-"+doc] = reader.cookies["mdlink-"+doc]
	other.bootstrap(doc, 403, nil)
	update("orgEdit", "new-password")
	reader.bootstrap(doc, 403, nil)
	owner.api(share, M{"ids": []string{uid}, "role": "viewer"}, 200)
	role(reader, "viewer")
	if reader.api(share, nil, 200)["unlockEdit"] != true || obj(reader.bootstrap(doc+"?mode=edit", 200, nil)["resolved"])["unlockEdit"] != true {
		t.Fatal("explicit viewer unable to unlock edit rights")
	}
	reader.api(link, M{"password": "new-password"}, 200)
	role(reader, "editor")
	if _, err := a.db.Exec("UPDATE policies SET expires=$1 WHERE file_key=$2", now()-1, "md:"+doc); err != nil {
		t.Fatal(err)
	}
	role(reader, "viewer")
	other.bootstrap(doc, 403, nil)
	other.api(link, M{"password": "new-password"}, 410)
	update("private", "")
	role(reader, "viewer")
	other.bootstrap(doc, 403, nil)
}

func TestAccessInbox(t *testing.T) {
	_, member := collaborationFixture(t)
	owner, _ := member("owner")
	admin, aid := member("admin")
	creator, cid := member("creator")
	requester, uid := member("requester")
	const inbox = "/personal/access-requests"
	const dir = "/knowledge/"
	root := str(owner.api(dir, M{"action": "create", "name": "知识库"}, 201)["id"])
	grant := func(id, role string) {
		owner.api(dir, M{"action": "grant", "node": root, "principal": id, "role": role}, 200)
	}
	grant(aid, "admin")
	grant(cid, "editor")
	doc := str(creator.api("/rich/", M{"name": "审批测试", "node": root, "content": block("doc", block("paragraph"))}, 201)["id"])
	key, link := "rich:"+doc, "/links/"+doc
	share := "/personal/share/" + key
	pending := func(b browser, count int) M {
		t.Helper()
		m := b.api(inbox, nil, 200)
		if number(m["total"]) != int64(count) || len(arr(m["items"])) != count {
			t.Fatalf("expected %d requests, got %v", count, m)
		}
		if count == 0 {
			return nil
		}
		item := obj(arr(m["items"])[0])
		if item["key"] != key || item["id"] != uid || item["user"] != "requester" || number(item["requestedAt"]) == 0 {
			t.Fatal(item)
		}
		return item
	}
	request := func(role string) { requester.api(link, M{"action": "request", "role": role}, 200) }
	request("viewer")
	first := pending(owner, 1)
	request("viewer")
	if pending(admin, 1)["requestedAt"] != first["requestedAt"] {
		t.Fatal("duplicate request bumped timestamp")
	}
	pending(creator, 1)
	pending(requester, 0)
	first["action"] = "approve"
	grant(cid, "viewer")
	pending(creator, 0)
	creator.api(inbox, first, 403)
	requester.api(inbox, first, 403)
	request("editor")
	owner.api(inbox, first, 409)
	next := pending(admin, 1)
	next["action"] = "reject"
	grant(aid, "none")
	pending(admin, 0)
	admin.api(inbox, next, 403)
	owner.api(share, next, 200)
	pending(owner, 0)
	requester.bootstrap(doc, 403, nil)
	request("editor")
	owner.api(share, M{"ids": []string{aid}, "role": "admin"}, 200)
	item := pending(admin, 1)
	item["action"] = "approve"
	admin.api(inbox, item, 200)
	owner.api(inbox, item, 409)
	pending(owner, 0)
	if requester.api("/rich/"+doc, nil, 200)["role"] != "editor" {
		t.Fatal("approval did not grant requested rights")
	}
	requester.api(link, M{"action": "request", "role": "viewer"}, 403)
}

func TestCreatorApproval(t *testing.T) {
	_, member := collaborationFixture(t)
	owner, _ := member("owner")
	creator, cid := member("alex")
	editor, eid := member("alex") // Matching display names do not confer creator rights.
	requester, uid := member("requester")
	const inbox, dir = "/personal/access-requests", "/knowledge/"
	root := str(owner.api(dir, M{"action": "create", "name": "项目库"}, 201)["id"])
	grant := func(id, role string) {
		owner.api(dir, M{"action": "grant", "node": root, "principal": id, "role": role}, 200)
	}
	grant(cid, "editor")
	grant(eid, "editor")
	doc := str(creator.api("/", M{"node": root, "name": "设计.md", "text": ""}, 201)["id"])
	key, link := "md:"+doc, "/links/"+doc
	share := "/personal/share/" + key
	requester.api(link, M{"action": "request", "role": "editor"}, 200)
	panel := creator.api(share, nil, 200)
	if panel["role"] != "editor" || obj(panel["rights"])["delete"] != false || obj(panel["policy"])["revision"] != nil || len(arr(panel["pending"])) != 1 {
		t.Fatal("creator approval should not grant management", panel)
	}
	item := obj(arr(panel["pending"])[0])
	item["action"], item["key"] = "approve", key
	if item["id"] != uid || number(creator.api(inbox, nil, 200)["total"]) != 1 {
		t.Fatal("creator inbox and sharing panel disagree")
	}
	if editor.api(share, nil, 200)["pending"] != nil || number(editor.api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("ordinary editor saw pending applications")
	}
	editor.api(share, item, 403)
	editor.api(inbox, item, 403)
	creator.api(share, M{"action": "settings", "policy": owner.api(share, nil, 200)["policy"]}, 403)
	creator.api(share, M{"role": "admin", "ids": []string{uid}}, 403)
	creator.api(dir, M{"action": "trash-file", "key": key}, 403)
	creator.api(share, M{"action": "reject", "id": uid}, 400)
	item["role"] = "admin"
	creator.api(inbox, item, 409)
	item["role"] = "editor"

	policy := obj(owner.api(share, nil, 200)["policy"])
	update := func(scope string, requests, reshare bool) {
		policy["scope"], policy["requests"], policy["reshare"] = scope, requests, reshare
		policy = obj(owner.api(share, M{"action": "settings", "policy": policy}, 200)["policy"])
	}
	denied := func() {
		t.Helper()
		if creator.api(share, nil, 200)["pending"] != nil || number(creator.api(inbox, nil, 200)["total"]) != 0 {
			t.Fatal("ineligible creator still sees pending applications")
		}
		creator.api(inbox, item, 403)
		creator.api(share, item, 403)
	}
	update("private", true, false)
	denied()
	update("private", false, true)
	denied()
	update("orgEdit", true, true)
	grant(cid, "viewer")
	denied() // A link-only editor cannot approve.
	update("private", true, true)
	grant(cid, "editor")
	item["action"] = "reject"
	creator.api(share, item, 200)
	requester.bootstrap(doc, 403, nil)
	requester.api(link, M{"action": "request", "role": "editor"}, 200)
	item = obj(arr(creator.api(inbox, nil, 200)["items"])[0])
	item["action"] = "approve"
	creator.api(inbox, item, 200)
	owner.api(share, item, 409)
	if requester.api("/"+doc, nil, 200)["role"] != "editor" || number(owner.api(inbox, nil, 200)["total"]) != 0 {
		t.Fatal("approved role or inbox state is incorrect")
	}
}
