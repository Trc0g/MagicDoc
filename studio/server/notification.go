package main

import (
	"log"
	"path/filepath"
	"strings"
	"unicode"
)

// Build metadata from the locked file and targets from the same directory
// snapshot used to authorize the grant. Only send once the ACL commits.
func (c *request) notify(f *file, ids []any, visible map[string]M, out M) {
	if out["cards"] != true {
		out["notificationError"] = "reauthorize"
		return
	}
	targets := make([]M, 0, len(ids))
	seen := map[string]bool{}
	for _, raw := range ids {
		key := str(raw)
		if seen[key] {
			continue
		}
		seen[key] = true
		if g, ok := c.groups[key]; ok {
			if g["can_share"] == true && g["can_notify"] == true {
				targets = append(targets, M{"type": "group", "id": g["id"]})
			}
		} else if u := visible[key]; u != nil && u["can_notify"] != false {
			targets = append(targets, M{"type": "user", "id": u["sub"]})
		}
	}
	if len(targets) == 0 {
		out["sent"] = 0
		out["notificationError"] = "target_unavailable"
		return
	}
	payload := M{"integration_id": c.auth.client, "message_type": "document", "resource_id": f.id,
		"title": notificationTitle(f.name), "format": notificationFormat(f), "targets": targets, "operation_key": id()}
	c.after = func() {
		if !optional(func() {
			grant := c.delegation()
			if !grant.Cards {
				out["notificationError"] = "reauthorize"
				return
			}
			reply := c.auth.call("/integrations/v1/notifications", grant.Access, payload)
			if status, ok := reply["notificationHTTP"].(int); ok {
				log.Printf("document notification operation=%s status=%d", payload["operation_key"], status)
				switch status {
				case 401, 403:
					out["notificationError"] = "reauthorize"
				case 429:
					out["notificationError"] = "rate_limited"
				default:
					out["notificationError"] = "unconfirmed"
				}
				return
			}
			sent := number(reply["sent"])
			valid(sent <= int64(len(targets)))
			out["results"] = reply["results"]
			out["sent"] = sent
			log.Printf("document notification operation=%s targets=%d sent=%d", payload["operation_key"], len(targets), sent)
		}) {
			log.Printf("document notification operation=%s unconfirmed", payload["operation_key"])
			out["notificationError"] = "unconfirmed"
		}
	}
}

func notificationTitle(name string) string {
	title := strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, name))
	if title == "" {
		return "无标题文档"
	}
	if size(title) > 500 {
		return strings.TrimSpace(string([]rune(title)[:500]))
	}
	return title
}

func notificationFormat(f *file) string {
	if f.kind == "md" {
		return "markdown"
	}
	switch strings.ToLower(filepath.Ext(f.storage)) {
	case ".xls", ".xlsx", ".xlsm", ".xlsb", ".ods", ".csv", ".xltx", ".xltm", ".ots":
		return "spreadsheet"
	case ".ppt", ".pptx", ".pptm", ".odp", ".pps", ".ppsx", ".ppsm", ".potx", ".potm", ".otp":
		return "presentation"
	case ".pdf":
		return "pdf"
	case ".vsd", ".vsdx", ".vsdm", ".vssx", ".vstx":
		return "diagram"
	}
	return "document"
}
