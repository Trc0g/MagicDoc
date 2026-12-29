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

func TestRichShortcutsBrowser(t *testing.T) {
	if os.Getenv("STUDIO_BROWSER_TEST") != "1" {
		t.Skip("set STUDIO_BROWSER_TEST=1 for Chrome integration tests")
	}
	a, member := collaborationFixture(t)
	left, _ := member("作者")
	right, uid := member("编辑")
	viewer, vid := member("读者")
	para := func(text string) M { return block("paragraph", txt(text, nil)) }
	doc := str(left.api("/rich/", M{"name": "快捷键", "content": block("doc",
		para("Alpha"), para("Beta Alpha"), block("codeBlock", txt("code", nil)),
		block("bulletList", block("listItem", para("one")), block("listItem", para("two"))),
		block("table", block("tableRow", block("tableCell", para("A")), block("tableCell", para("B")))),
	)}, 201)["id"])
	for id, role := range map[string]string{uid: "editor", vid: "viewer"} {
		left.api("/personal/share/rich:"+doc, M{"action": "grant", "ids": []string{id}, "role": role}, 200)
	}
	share := "/personal/share/rich:" + doc
	policy := obj(left.api(share, nil, 200)["policy"])
	policy["copy"], policy["download"], policy["print"] = "owner", "owner", "owner"
	left.api(share, M{"action": "settings", "policy": policy}, 200)
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/check-rich-shortcuts.cjs")
	cmd.Env = append(os.Environ(), "DOC_URL="+workspaceTestServer(t, a)+"/studio/docs/"+doc,
		"LEFT="+left.cookies["test"].Value, "RIGHT="+right.cookies["test"].Value, "VIEWER="+viewer.cookies["test"].Value)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
}

// Real Studio, separate browser contexts and test issuer sessions. No chat cards are sent.
func TestDocumentAddressBrowser(t *testing.T) {
	if os.Getenv("STUDIO_BROWSER_TEST") != "1" {
		t.Skip("set STUDIO_BROWSER_TEST=1 for Chrome integration tests")
	}
	a, member := collaborationFixture(t)
	owner, _ := member("协作甲")
	reader, _ := member("协作乙")
	creator, cid := member("创建人丙")
	create := func(author browser, name, node string) string {
		target := block("paragraph", txt("目标段落", nil))
		target["attrs"] = M{"blockId": "target123"}
		return str(author.api("/rich/", M{"name": name, "node": node, "content": block("doc", block("paragraph", txt("开始", nil)), target)}, 201)["id"])
	}
	private, protected := create(owner, "访问申请测试", "default"), create(owner, "组织地址测试", "default")
	share := "/personal/share/rich:" + protected
	policy := obj(owner.api(share, nil, 200)["policy"])
	policy["scope"], policy["protected"], policy["requests"] = "orgEdit", true, false
	owner.api(share, M{"action": "settings", "policy": policy, "password": "test-password"}, 200)

	library := str(owner.api("/knowledge/", M{"action": "create", "name": "审批测试库"}, 201)["id"])
	owner.api("/knowledge/", M{"action": "grant", "node": library, "principal": cid, "role": "editor"}, 200)
	created := create(creator, "创建人审批测试", library)
	share = "/personal/share/rich:" + created
	policy = obj(owner.api(share, nil, 200)["policy"])
	policy["reshare"], policy["requests"] = true, true
	owner.api(share, M{"action": "settings", "policy": policy}, 200)
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/check-document-address.cjs")
	cmd.Env = append(os.Environ(), "ROOT="+workspaceTestServer(t, a), "PRIVATE_DOC="+private, "PROTECTED_DOC="+protected,
		"CREATED_DOC="+created, "CREATOR="+creator.cookies["test"].Value,
		"LEFT="+owner.cookies["test"].Value, "RIGHT="+reader.cookies["test"].Value)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	if reader.api("/rich/"+created, nil, 200)["role"] != "editor" || creator.api("/rich/"+created, nil, 200)["role"] != "editor" {
		t.Fatal("expected creator and approved applicant to be editors")
	}
}
