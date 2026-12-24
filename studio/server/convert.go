package main

import (
	"context"
	"encoding/json"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

var formatsBySource = map[string]string{
	"rich": "html txt md docx pdf", "md": "html txt docx pdf", "xlsx": "ods csv pdf json", "pptx": "odp pdf png", "docx": "html txt pdf", "pdf": "png",
}
var converterSlots = make(chan struct{}, 2)

func convertOffice(ctx context.Context, data []byte, src, target string) []byte {
	select {
	case converterSlots <- struct{}{}:
		defer func() { <-converterSlots }()
	default:
		fail(503, "converter_busy")
	}
	dir, e := os.MkdirTemp("", "magicdoc-convert-")
	check(e)
	defer os.RemoveAll(dir)
	input, output := filepath.Join(dir, "input."+src), filepath.Join(dir, "result."+target)
	check(os.WriteFile(input, data, 0600))
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	bin := env("STUDIO_X2T", "/var/www/euro-office/documentserver/server/FileConverter/bin/x2t")
	cmd := exec.CommandContext(ctx, bin, input, output)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + dir, "TMPDIR=" + dir, "LANG=C.UTF-8"}
	cmd.Dir = filepath.Dir(bin)
	if cmd.Run() != nil {
		fail(422, "conversion_failed")
	}
	info, e := os.Stat(output)
	if e != nil || info.Size() == 0 {
		fail(422, "conversion_failed")
	}
	if info.Size() > 128<<20 {
		fail(413, "payload_too_large")
	}
	b, e := os.ReadFile(output)
	check(e)
	return b
}
func renderDoc(v M, format string, depth int) string {
	valid(depth < 100)
	typ := str(v["type"])
	isHTML, md := format == "html", format == "md"
	var buf strings.Builder
	children, _ := v["content"].([]any)
	for _, n := range children {
		buf.WriteString(renderDoc(obj(n), format, depth+1))
	}
	s := buf.String()
	attrs, _ := v["attrs"].(M)
	wrap := func(tag, marker string) string {
		if isHTML {
			return "<" + tag + ">" + s + "</" + tag + ">"
		}
		if md {
			return marker + s + marker
		}
		return s
	}
	switch typ {
	case "text":
		s = str(v["text"])
		if isHTML {
			s = html.EscapeString(s)
		}
		marks, _ := v["marks"].([]any)
		for _, m := range marks {
			switch str(obj(m)["type"]) {
			case "bold":
				s = wrap("strong", "**")
			case "strike", "underline", "sup", "sub", "highlight":
				if isHTML {
					s = wrap(map[string]string{"strike": "del", "underline": "u", "sup": "sup", "sub": "sub", "highlight": "mark"}[str(obj(m)["type"])], "")
				}
			case "italic":
				s = wrap("em", "*")
			case "code":
				s = wrap("code", "`")
			case "link":
				a, _ := obj(m)["attrs"].(M)
				u := str(a["href"])
				if safeLink(u) {
					if md {
						s = "[" + s + "](" + u + ")"
					}
					if isHTML {
						s = "<a href=\"" + html.EscapeString(u) + "\">" + s + "</a>"
					}
				}
			}
		}
	case "heading":
		n, _ := attrs["level"].(float64)
		l := max(1, min(6, int(n)))
		if isHTML {
			return wrap("h"+strconv.Itoa(l), "")
		}
		if md {
			s = strings.Repeat("#", l) + " " + s
		}
		s += "\n\n"
	case "paragraph":
		if isHTML {
			return wrap("p", "")
		}
		s += "\n\n"
	case "hardBreak":
		if isHTML {
			return "<br>"
		}
		return "\n"
	case "codeBlock":
		if isHTML {
			return "<pre>" + s + "</pre>"
		}
		if md {
			return "```\n" + s + "\n```\n"
		}
		return s + "\n"
	case "image":
		src := str(attrs["src"])
		if embeddedImage(src) {
			if isHTML {
				return "<img src=\"" + html.EscapeString(src) + "\">"
			}
			if md {
				return "![](" + src + ")"
			}
		}
	case "imageBlock":
		src := str(attrs["src"])
		alt := str(attrs["alt"])
		caption := strings.TrimSpace(str(attrs["caption"]))
		if isHTML {
			if !embeddedImage(src) {
				if caption != "" {
					return "<p>" + html.EscapeString(caption) + "</p>"
				}
				return ""
			}
			align := str(attrs["align"])
			if align != "left" && align != "right" {
				align = "center"
			}
			imgStyle := "max-width:100%;height:auto;"
			if w, ok := attrs["width"].(float64); ok && w >= 80 && w <= 2400 {
				imgStyle += "width:" + strconv.Itoa(int(w)) + "px;"
			}
			var out strings.Builder
			out.WriteString("<figure style=\"text-align:" + align + ";margin:12px 0\">")
			out.WriteString("<img src=\"" + html.EscapeString(src) + "\" alt=\"" + html.EscapeString(alt) + "\" style=\"" + imgStyle + "\">")
			if caption != "" {
				out.WriteString("<figcaption>" + html.EscapeString(caption) + "</figcaption>")
			}
			out.WriteString("</figure>")
			return out.String()
		}
		if md && embeddedImage(src) {
			return "![" + alt + "](" + src + ")\n\n"
		}
		if caption != "" {
			return caption + "\n\n"
		}
		return ""
	case "toggle":
		if isHTML {
			if attrs["open"] == false {
				return "<details>" + s + "</details>"
			}
			return "<details open>" + s + "</details>"
		}
		return s
	case "toggleSummary":
		if isHTML {
			return "<summary>" + s + "</summary>"
		}
		return s + "\n"
	case "toggleBody":
		if isHTML {
			return "<div>" + s + "</div>"
		}
		return s
	case "layoutColumns":
		if isHTML {
			widths, _ := attrs["widths"].([]any)
			var cols strings.Builder
			cols.WriteString("<table style=\"width:100%;border-collapse:collapse;table-layout:fixed\"><tr>")
			for i, col := range children {
				style := "vertical-align:top;padding:4px 8px"
				if len(widths) == len(children) {
					if pct, ok := widths[i].(float64); ok && pct >= 10 && pct <= 90 {
						style += ";width:" + strconv.FormatFloat(pct, 'f', 1, 64) + "%"
					}
				}
				cols.WriteString("<td style=\"" + style + "\">" + renderDoc(obj(col), "html", depth+1) + "</td>")
			}
			cols.WriteString("</tr></table>")
			return cols.String()
		}
		return s
	case "layoutColumn":
		return s
	case "formula":
		s = str(attrs["latex"])
		if isHTML {
			return "<code>" + html.EscapeString(s) + "</code>"
		}
		return s
	case "mention":
		label := str(attrs["label"])
		if label == "" {
			return ""
		}
		s = "@" + label
		if isHTML {
			return "<span class=\"mention\">" + html.EscapeString(s) + "</span>"
		}
		return s
	case "horizontalRule", "pageDivider":
		if isHTML {
			return "<hr>"
		}
		return "\n"
	case "taskItem":
		prefix := "☐ "
		if attrs["checked"] == true {
			prefix = "☑ "
		}
		if isHTML {
			return "<li>" + prefix + s + "</li>"
		}
		return prefix + s
	case "listItem":
		if !isHTML {
			return "- " + strings.TrimSpace(s) + "\n"
		}
		return wrap("li", "")
	default:
		if tag := map[string]string{"taskList": "ul", "callout": "blockquote", "bulletList": "ul", "orderedList": "ol", "blockquote": "blockquote", "table": "table", "tableHeader": "th", "tableRow": "tr", "tableCell": "td"}[typ]; tag != "" {
			return wrap(tag, "")
		}
	}
	return s
}
func safeLink(s string) bool {
	return strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "http://") || strings.HasPrefix(s, "mailto:") ||
		strings.HasPrefix(s, "/studio/api/documents/") && attachmentHrefRE.FindString(s) == s
}
func embeddedImage(s string) bool {
	return strings.HasPrefix(s, "data:image/png;base64,") || strings.HasPrefix(s, "data:image/jpeg;base64,") ||
		strings.HasPrefix(s, "data:image/gif;base64,") || strings.HasPrefix(s, "data:image/bmp;base64,") ||
		strings.HasPrefix(s, "data:image/webp;base64,") || strings.HasPrefix(s, "data:image/avif;base64,")
}
func (c *request) converted(f *file, target string) *exportData {
	src := f.kind
	name := f.name
	if src != "rich" {
		ext := filepath.Ext(name)
		name = strings.TrimSuffix(name, ext)
		src = strings.ToLower(strings.TrimPrefix(ext, "."))
	}
	valid(target != "" && !strings.ContainsAny(target, " \t\r\n") && strings.Contains(" "+formatsBySource[src]+" ", " "+target+" "))
	e := &exportData{name: name + "." + target}
	if f.kind == "office" {
		path, cleanup := c.materializeOffice(f)
		defer cleanup()
		if target == "json" {
			e.data = workbookJSON(path)
			return e
		}
		info, err := os.Stat(path)
		check(err)
		if info.Size() > 100<<20 {
			fail(413, "payload_too_large")
		}
		e.data, err = os.ReadFile(path)
		check(err)
	} else {
		var root M
		if f.kind == "md" {
			root = richMarkdown(c.content(f))
			check(json.Unmarshal([]byte(encode(root)), &root))
		} else {
			check(json.Unmarshal([]byte(c.content(f)), &root))
		}
		if target != "txt" {
			c.embedForExport(f.id, root)
			if target == "docx" || target == "pdf" {
				officeCompatibleImages(c.r.Context(), root)
			}
		}
		if target == "md" {
			e.data = []byte(markdownDoc(root))
			return e
		}
		if target == "txt" {
			e.data = []byte(renderDoc(root, target, 0))
			return e
		}
		e.data = []byte("<html><head><meta charset=\"UTF-8\"></head><body>" + renderDoc(root, "html", 0) + "</body></html>")
		if target == "html" {
			return e
		}
		src = "html"
	}
	e.data = convertOffice(c.r.Context(), e.data, src, target)
	return e
}
