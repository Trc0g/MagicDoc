package main

import (
	"strings"
	"testing"
)

func TestRichBlocksWalkImagesAndExport(t *testing.T) {
	tinyPNG := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
	doc := M{
		"type": "doc",
		"content": []any{
			M{
				"type": "imageBlock",
				"attrs": M{
					"src":     tinyPNG,
					"alt":     "架构图",
					"width":   float64(420),
					"align":   "center",
					"caption": "系统总览",
				},
			},
			M{
				"type":  "toggle",
				"attrs": M{"open": true},
				"content": []any{
					M{"type": "toggleSummary", "content": []any{M{"type": "text", "text": "展开详情"}}},
					M{"type": "toggleBody", "content": []any{
						M{"type": "paragraph", "content": []any{M{"type": "text", "text": "折叠正文内容"}}},
					}},
				},
			},
			M{
				"type":  "layoutColumns",
				"attrs": M{"widths": []any{float64(40), float64(60)}},
				"content": []any{
					M{"type": "layoutColumn", "content": []any{M{"type": "paragraph", "content": []any{M{"type": "text", "text": "左栏"}}}}},
					M{"type": "layoutColumn", "content": []any{M{"type": "paragraph", "content": []any{M{"type": "text", "text": "右栏"}}}}},
				},
			},
		},
	}

	var seenImages []string
	walkImages(doc, func(a M) {
		seenImages = append(seenImages, str(a["src"]))
	})
	if len(seenImages) != 1 || seenImages[0] != tinyPNG {
		t.Fatalf("expected walkImages to visit imageBlock once, got %v", seenImages)
	}

	md := markdownDoc(doc)
	for _, want := range []string{"![架构图](", "*系统总览*", "<details>", "<summary>展开详情</summary>", "折叠正文内容", "</details>", "左栏", "右栏"} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown export missing %q in:\n%s", want, md)
		}
	}

	htmlOut := renderDoc(doc, "html", 0)
	for _, want := range []string{
		"<figure",
		"width:420px;",
		"<figcaption>系统总览</figcaption>",
		"<details open><summary>展开详情</summary><div><p>折叠正文内容</p></div></details>",
		"<td style=\"vertical-align:top;padding:4px 8px;width:40.0%\"><p>左栏</p></td>",
		"<td style=\"vertical-align:top;padding:4px 8px;width:60.0%\"><p>右栏</p></td>",
	} {
		if !strings.Contains(htmlOut, want) {
			t.Fatalf("html export missing %q in:\n%s", want, htmlOut)
		}
	}

	txtOut := renderDoc(doc, "txt", 0)
	for _, want := range []string{"系统总览", "展开详情", "折叠正文内容", "左栏", "右栏"} {
		if !strings.Contains(txtOut, want) {
			t.Fatalf("txt export missing %q in:\n%s", want, txtOut)
		}
	}
}
