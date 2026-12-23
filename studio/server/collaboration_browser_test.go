package main

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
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

// Opt-in. Each writer uses a separate Chrome context, OIDC session and line.
func TestCollaborationLoad(t *testing.T) {
	raw := os.Getenv("STUDIO_LOAD_USERS")
	if raw == "" {
		t.Skip("set STUDIO_LOAD_USERS for the Chrome load test")
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 2 || n > 20 {
		t.Fatal("STUDIO_LOAD_USERS must be 2..20")
	}
	a, member := collaborationFixture(t)
	root := workspaceTestServer(t, a)
	owner, _ := member("owner")
	cookies := []string{owner.cookies["test"].Value}
	var ids, lines []string
	var paragraphs []any
	for i := 0; i < n; i++ {
		text := strconv.Itoa(i) + ".."
		paragraphs = append(paragraphs, block("paragraph", M{"type": "text", "text": text}))
		lines = append(lines, text)
		if i > 0 {
			editor, uid := member("editor" + strconv.Itoa(i))
			ids = append(ids, uid)
			cookies = append(cookies, editor.cookies["test"].Value)
		}
	}
	for _, kind := range []string{"rich", "md"} {
		t.Run(kind, func(t *testing.T) {
			path, body := "/", M{"name": "load.md", "text": strings.Join(lines, "\n")}
			if kind == "rich" {
				path, body = "/rich/", M{"name": "load", "content": block("doc", paragraphs...)}
			}
			doc := str(owner.api(path, body, 201)["id"])
			owner.api("/personal/share/"+kind+":"+doc, M{"action": "grant", "ids": ids, "role": "editor"}, 200)
			cmd := exec.CommandContext(t.Context(), "node", "../../scripts/check-collaboration-load.cjs")
			cmd.Env = append(os.Environ(), "DOC_URL="+root+"/studio/docs/"+doc, "KIND="+kind, "TEST_COOKIES="+encode(cookies))
			out, err := cmd.CombinedOutput()
			t.Log(string(out))
			if err != nil {
				t.Fatal(err)
			}
		})
	}
}
