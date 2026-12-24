package main

import (
	"database/sql"
	"regexp"
	"sort"
	"strings"
)

var mentionPathRE = regexp.MustCompile(`^/rich/([a-f0-9]{32})/mentions$`)

func parseMentionPath(path string) (string, bool) {
	m := mentionPathRE.FindStringSubmatch(path)
	if m == nil {
		return "", false
	}
	return m[1], true
}

func (c *request) mentions(doc string) M {
	allow(c.auth != nil && c.uid != "")
	f := c.file(doc, false)
	found(f.kind == "rich")
	allow(f.editable())

	result := M{"directory": c.auth.directory, "cards": false, "reauthorize": false}
	var visible map[string]M
	if c.auth.directory {
		visible = c.contacts()
		result["usersAvailable"] = visible != nil
		if c.auth.cards {
			ready := false
			optional(func() { ready = c.delegation().Cards })
			result["cards"] = ready
			result["reauthorize"] = !ready
		}
	}

	if c.post {
		allow(c.auth.directory && c.auth.cards)
		rawIDs := arr(c.body["ids"])
		valid(len(rawIDs) > 0 && len(rawIDs) <= 20)
		ids := make([]any, 0, len(rawIDs))
		for _, v := range rawIDs {
			uid := stringOf(v)
			valid(uid != "")
			if uid == c.uid {
				continue
			}
			if visible != nil && visible[uid] == nil && strings.HasPrefix(uid, "contact:") {
				for k, u := range visible {
					if "contact:"+digest(str(u["sub"])) == uid {
						uid = k
						break
					}
				}
			}
			ids = append(ids, uid)
		}
		if len(ids) == 0 {
			result["sent"] = 0
			return result
		}
		c.notify(f, ids, visible, result)
		return result
	}

	users := []M{}
	seen := map[string]bool{}
	cardsReady := result["cards"] == true
	if c.auth.directory && visible != nil {
		for uid, m := range visible {
			seen[uid] = true
			self := uid == c.uid
			entry := M{
				"id":        uid,
				"name":      m["name"],
				"avatar":    m["avatar"],
				"self":      self,
				"canNotify": !self && cardsReady && m["can_notify"] != false,
			}
			if sub := str(m["sub"]); sub != "" {
				cid := "contact:" + digest(sub)
				if cid != uid {
					entry["contactId"] = cid
				}
			}
			users = append(users, entry)
		}
	} else {
		c.each(`SELECT u.id,u.display_name,coalesce(p.avatar,'') FROM workspace_users u JOIN oidc_users o ON u.id=o.user_id LEFT JOIN profile_photos p ON u.id=p.user_id WHERE o.issuer=$1 ORDER BY u.display_name,u.id`, func(r *sql.Rows) {
			var uid, name, avatar string
			check(r.Scan(&uid, &name, &avatar))
			if seen[uid] {
				return
			}
			seen[uid] = true
			users = append(users, M{
				"id":        uid,
				"name":      name,
				"avatar":    avatar,
				"self":      uid == c.uid,
				"canNotify": false,
			})
		}, c.auth.issuer)
	}
	sort.Slice(users, func(i, j int) bool {
		si, sj := users[i]["self"] == true, users[j]["self"] == true
		if si != sj {
			return !si
		}
		ni, nj := strings.ToLower(str(users[i]["name"])), strings.ToLower(str(users[j]["name"]))
		if ni != nj {
			return ni < nj
		}
		return str(users[i]["id"]) < str(users[j]["id"])
	})
	result["users"] = users
	return result
}
