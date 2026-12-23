package main

import "testing"

func TestPresenceHidesOtherClientsOfSignedInUser(t *testing.T) {
	for _, kind := range []string{"rich", "md"} {
		t.Run(kind, func(t *testing.T) {
			f := &file{id: id(), kind: kind}
			poll := func(uid, client string, visible bool) M {
				t.Helper()
				c := &request{app: &app{auth: &provider{}}, uid: uid, name: "同名用户"}
				out := M{}
				c.presence(f, out, client, M{"head": float64(1), "anchor": float64(1), "visible": visible}, true, 100)
				return out
			}
			first, second, third := id()+"0000", id()+"0000", id()+"0000"
			poll("alice", first, true)
			same := poll("alice", second, true)
			if len(same["peers"].([]M)) != 0 || same["online"] != 1 {
				t.Fatal("same account shown as a collaborator")
			}
			poll("bob", third, true)
			mixed := poll("alice", first, true)
			cursors := mixed["peers"].([]M)
			if len(cursors) != 1 || cursors[0]["id"] != "bob" || mixed["online"] != 2 {
				t.Fatal("must keep other users, including users with identical names")
			}
			poll("bob", third, false)
			preview := poll("alice", first, true)
			if len(preview["peers"].([]M)) != 0 || preview["online"] != 2 {
				t.Fatal("preview should stay online without a cursor")
			}
		})
	}
}

func TestPresenceKeepsAnonymousClients(t *testing.T) {
	f := &file{id: id(), kind: "rich"}
	c := &request{app: &app{}}
	first, second := id()+"0000", id()+"0000"
	out := M{}
	for _, client := range []string{first, second} {
		c.presence(f, out, client, M{"head": float64(1)}, true, 100)
	}
	if peers := out["peers"].([]M); len(peers) != 1 || peers[0]["client"] != first {
		t.Fatal("standalone clients treated as one account")
	}
	for _, client := range []string{first, second} {
		c.presence(f, out, client, M{"head": float64(1), "visible": false}, true, 100)
	}
}
