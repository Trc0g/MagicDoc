package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"strings"
	"testing"
)

const sampleMD = `---
title: 示例
---

[TOC]

# 验证

- [x] 验证
  - [ ] 嵌套

> [!TIP]
> 请 **检查** ~~删除~~ ==高亮== <u>下划线</u> H~2~O x^2^ $x^2$

| 甲 | 乙 |
| :--- | ---: |
| A | 42 |

$$
x^2 + y^2
$$

https://example.com :smile: [^note]

术语
: 解释

[^note]: 备注
` + "\n\n```mermaid\nflowchart LR\n A-->B\n```\n"

func TestMarkdownRoundTrip(t *testing.T) {
	doc := richMarkdown(sampleMD)
	for i := 0; i < 2; i++ {
		got := encode(doc)
		for _, k := range []string{"contents", "taskList", "taskItem", "callout", "highlight", "underline", "strike", "sup", "sub", "formula", "tableHeader", "right", "mermaid", "markdown-raw", "definition", "link", "备注", "😄"} {
			if !strings.Contains(got, k) {
				t.Errorf("missing %s in cycle %d", k, i)
			}
		}
		s := markdownDoc(doc)
		t.Log(s)
		doc = richMarkdown(s)
	}
}

// Run against Goldmark's bundled CommonMark examples, without vendoring the corpus.
func TestMarkdownCorpus(t *testing.T) {
	path := os.Getenv("STUDIO_COMMONMARK_SPEC")
	if path == "" {
		t.Skip("set STUDIO_COMMONMARK_SPEC to goldmark/_test/spec.json")
	}
	data, err := os.ReadFile(path)
	check(err)
	var cases []struct {
		Markdown string
		Example  int
	}
	check(json.Unmarshal(data, &cases))
	var docs []M
	for _, item := range cases {
		doc := richMarkdown(item.Markdown)
		docs = append(docs, doc, richMarkdown(markdownDoc(doc)))
	}
	cmd := exec.Command("node", "../../scripts/check-markdown-schema.cjs")
	cmd.Stdin = strings.NewReader(encode(docs))
	if out, e := cmd.CombinedOutput(); e != nil {
		t.Fatalf("%v %s", e, out)
	}
	t.Logf("%d CommonMark cases passed schema checks before and after export", len(cases))
}

func TestSourceSectionOffsets(t *testing.T) {
	s := "---\ntitle: metadata\n# Not a section\n---\n\n# 同名\n\n```md\n# 示例\n```\n\n# 同名"
	sections := sourceSections(s)
	if len(sections) != 2 || sections[0]["id"] != "5" || sections[1]["id"] != "11" {
		t.Fatalf("incorrect boundaries: %+v", sections)
	}
}
