package main

import "testing"

func TestMentionAccessWithoutNotification(t *testing.T) {
	a, member := collaborationFixture(t)
	a.chat = &chatConfig{id: "app-" + id()}
	owner, _ := member("owner")
	reader, uid := member("reader")
	mention := M{"type": "mention", "attrs": M{"id": uid, "mentionKey": "silent1"}}
	doc := str(owner.api("/rich/", M{"name": "仅授权", "content": block("doc", block("paragraph", mention))}, 201)["id"])
	key, path := "rich:"+doc, "/rich/"+doc+"/mentions"
	reader.api("/links/"+doc, M{"action": "request", "role": "viewer"}, 200)
	probe := M{"ids": []string{uid}, "occurrence": "silent1"}
	if r := owner.api(path+"/access", probe, 200); r["notificationError"] != "access_required" || r["canGrant"] != true {
		t.Fatal("expected a grant prompt without sending", r)
	}
	reader.bootstrap(doc, 403, nil)
	grant := M{"ids": []string{uid}, "occurrence": "silent1", "grantRole": "viewer"}
	if r := owner.api(path+"/access", grant, 200); r["granted"] != "viewer" {
		t.Fatal("expected a silent viewer grant", r)
	}
	grant["grantRole"] = "editor"
	if r := owner.api(path+"/access", grant, 200); r["hasAccess"] != true || r["granted"] != nil {
		t.Fatal("existing access must not be upgraded", r)
	}
	if reader.api("/rich/"+doc, nil, 200)["role"] != "viewer" {
		t.Fatal("unexpected permission after duplicate confirmation")
	}
	var pending, notices int
	check(a.db.QueryRow(`SELECT
 (SELECT count(*) FROM access_requests WHERE file_key=$1 AND user_id=$2),
 (SELECT count(*) FROM chat_outbox WHERE file_key=$1 AND kind<>'request')`, key, uid).Scan(&pending, &notices))
	if pending != 0 || notices != 0 {
		t.Fatal("silent grant should resolve the request without sending an approval or reminder", pending, notices)
	}
	if r := owner.api(path, probe, 200); r["queued"] != float64(1) {
		t.Fatal("silent grant must not consume the manual reminder", r)
	}
}

func TestMentionAccessWithoutChat(t *testing.T) {
	_, member := collaborationFixture(t)
	owner, _ := member("owner")
	editor, eid := member("editor")
	reader, uid := member("reader")
	_, other := member("other")
	mention := M{"type": "mention", "attrs": M{"id": uid, "mentionKey": "silent2"}}
	doc := str(owner.api("/rich/", M{"name": "独立授权", "content": block("doc", block("paragraph", mention))}, 201)["id"])
	share, path := "/personal/share/rich:"+doc, "/rich/"+doc+"/mentions/access"
	owner.send(path, M{"ids": []string{uid}, "occurrence": "silent2", "grantRole": "admin"}, 400)
	owner.send(path, M{"ids": []string{uid, other}, "grantRole": "viewer"}, 400)
	if r := owner.api(path, M{"ids": []string{other}, "occurrence": "silent2", "grantRole": "viewer"}, 200); r["notificationError"] != "mention_missing" {
		t.Fatal("granted access to an unmentioned user", r)
	}
	grant := M{"ids": []string{uid}, "occurrence": "silent2", "grantRole": "editor"}
	reader.send(path, grant, 403)
	owner.api(share, M{"ids": []string{eid}, "role": "editor"}, 200)
	policy := obj(owner.api(share, nil, 200)["policy"])
	policy["reshare"] = false
	owner.api(share, M{"action": "settings", "policy": policy}, 200)
	if r := editor.api(path, grant, 200); r["canGrant"] != false || r["granted"] != nil {
		t.Fatal("editor bypassed the sharing policy", r)
	}
	reader.bootstrap(doc, 403, nil)
	if r := owner.api(path, grant, 200); r["granted"] != "editor" {
		t.Fatal("silent grants should work without a chat application", r)
	}
	owner.api(share, M{"ids": []string{uid}, "role": "none"}, 200)
	owner.api(path, grant, 200)
	reader.bootstrap(doc, 403, nil)
}

func TestMentionGrantAfterConcurrentShare(t *testing.T) {
	a, member := collaborationFixture(t)
	owner, _ := member("owner")
	reader, uid := member("reader")
	for _, send := range []bool{false, true} {
		a.chat = &chatConfig{id: "app-" + id()}
		mention := M{"type": "mention", "attrs": M{"id": uid, "mentionKey": "concurrent"}}
		doc := str(owner.api("/rich/", M{"name": "并发授权", "content": block("doc", block("paragraph", mention))}, 201)["id"])
		share, path := "/personal/share/rich:"+doc, "/rich/"+doc+"/mentions"
		body := M{"ids": []string{uid}, "occurrence": "concurrent"}
		if r := owner.api(path+"/access", body, 200); r["canGrant"] != true {
			t.Fatal(r)
		}
		owner.api(share, M{"ids": []string{uid}, "role": "viewer"}, 200)
		body["grantRole"] = "editor"
		confirm := path + "/access"
		if send {
			confirm = path
		}
		owner.api(confirm, body, 200)
		if reader.api("/rich/"+doc, nil, 200)["role"] != "viewer" {
			t.Fatal("confirmation overwrote a concurrent share")
		}
		owner.api(share, M{"ids": []string{uid}, "role": "none"}, 200)
		a.chat = nil
		if r := owner.api(path+"/access", body, 200); r["notificationError"] != "mention_grant_revoked" {
			t.Fatal("replayed a stale grant after disabling chat", r)
		}
		reader.bootstrap(doc, 403, nil)
	}
}
