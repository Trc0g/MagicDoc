package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestChatMentionGroupAccess(t *testing.T) {
	for _, tc := range []struct {
		name, grantRole, wantError string
	}{
		{"member", "editor", ""},
		{"unavailable", "editor", "access_unverified"},
		{"no-session", "editor", "access_unverified"},
		{"nonmember", "", "access_required"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, owner, _, _, uid := collaborationTestUsers(t)
			a.chat = &chatConfig{id: "app-" + id()}
			p := a.auth
			p.directory = true
			p.memberships.token = serviceToken{value: "unit", until: now() + 60000}
			tx, err := a.db.Begin()
			check(err)
			p.remember(tx, digest(p.origin+"|"+owner.cookies[p.cookie].Value), M{"access_token": "unit", "expires_in": float64(300)})
			check(tx.Commit())
			p.http = &http.Client{Transport: editorTransport(func(r *http.Request) (*http.Response, error) {
				w := httptest.NewRecorder()
				switch r.URL.Path {
				case "/integrations/v1/sessions/check":
					mockSessions(w, r)
				case "/integrations/v1/users":
					respond(w, 200, M{"items": []M{{"sub": uid, "name": "读者", "can_notify": true, "can_share": true}}})
				case "/integrations/v1/memberships/check":
					var body struct{ Checks []checkKey }
					check(json.NewDecoder(r.Body).Decode(&body))
					if len(body.Checks) != 1 || body.Checks[0] != (checkKey{Subject: uid, SID: "test", Group: "readers"}) {
						t.Error("expected a membership check for the recipient")
					}
					if tc.name == "unavailable" {
						w.WriteHeader(http.StatusServiceUnavailable)
						break
					}
					respond(w, 200, M{"items": []M{{"subject": uid, "sid": "test", "group_id": "readers",
						"member": tc.name == "member", "valid_until": time.Now().Add(5 * time.Second)}}})
				default:
					t.Errorf("unexpected request: %s", r.URL.Path)
				}
				return w.Result(), nil
			})}

			mention := M{"type": "mention", "attrs": M{"id": uid, "label": "读者", "mentionKey": "m_group"}}
			doc := str(owner.api("/rich/", M{"name": "群文档", "content": block("doc", block("paragraph", mention))}, 201)["id"])
			key := "rich:" + doc
			_, err = a.db.Exec("INSERT INTO file_grants VALUES($1,$2,'viewer')", key, "group:"+a.auth.issuer+"|readers")
			check(err)
			if tc.name == "no-session" {
				_, err = a.db.Exec("DELETE FROM oidc_sessions WHERE user_id=$1", uid)
				check(err)
			}

			body := M{"ids": []string{uid}, "occurrence": "m_group"}
			if tc.grantRole != "" {
				body["grantRole"] = tc.grantRole
			}
			silent := owner.api("/rich/"+doc+"/mentions/access", body, 200)
			if silent["granted"] != nil || silent["queued"] != nil || str(silent["notificationError"]) != tc.wantError ||
				(silent["hasAccess"] == true) != (tc.name == "member") {
				t.Fatal("silent access check must respect inherited and unverified group permissions", silent)
			}
			result := owner.api("/rich/"+doc+"/mentions", body, 200)
			var granted bool
			var queued int
			check(a.db.QueryRow(`SELECT EXISTS(SELECT FROM file_grants WHERE file_key=$1 AND principal=$2),
 (SELECT count(*) FROM chat_outbox WHERE file_key=$1 AND recipient=$2 AND kind='mention')`, key, uid).Scan(&granted, &queued))
			if granted || result["granted"] != nil || str(result["notificationError"]) != tc.wantError {
				t.Fatal("unexpected individual permission or access result", granted, result)
			}
			if tc.wantError == "" {
				if queued != 1 || result["queued"] != float64(1) {
					t.Fatal("group viewer should receive exactly one reminder", queued, result)
				}
			} else if queued != 0 || (result["canGrant"] == true) != (tc.wantError == "access_required") {
				t.Fatal("only a verified nonmember should get an invitation prompt", queued, result)
			}
		})
	}
}
