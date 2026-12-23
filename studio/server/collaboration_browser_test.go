package main

import (
	"os"
	"os/exec"
	"testing"
)

// Use two independent authenticated users, the real server and a fresh build
// (cd studio && npm run build) with STUDIO_BROWSER_TEST=1 on an isolated DB.
func TestCollaborationBrowser(t *testing.T) {
	if os.Getenv("STUDIO_BROWSER_TEST") != "1" {
		t.Skip("set STUDIO_BROWSER_TEST=1 for Chrome integration tests")
	}
	a, left, _, right, uid := collaborationTestUsers(t)
	root := workspaceTestServer(t, a)
	for _, kind := range []string{"rich", "md"} {
		t.Run(kind, func(t *testing.T) {
			path, body := "/", M{"name": "协同.md", "text": ""}
			if kind == "rich" {
				path, body = "/rich/", M{"name": "协同", "content": block("doc", block("paragraph"))}
			}
			doc := str(left.api(path, body, 201)["id"])
			left.api("/personal/share/"+kind+":"+doc, M{"action": "grant", "ids": []string{uid}, "role": "editor"}, 200)
			cmd := exec.Command("node", "../../scripts/check-collaboration.cjs")
			cmd.Env = append(os.Environ(), "DOC_URL="+root+"/studio/docs/"+doc, "KIND="+kind, "WRITER_ID="+uid,
				"LEFT="+left.cookies["test"].Value, "RIGHT="+right.cookies["test"].Value)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("%v %s", err, out)
			}
		})
	}
}
