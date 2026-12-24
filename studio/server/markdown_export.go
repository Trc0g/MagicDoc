package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

func markdownDoc(m M) string { return strings.TrimRight(mdNode(m, 0), "\n") + "\n" }
func numeric(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case float64:
		return int(n)
	}
	return 0
}
func mdFence(s string, n int) string {
	run := 0
	for _, r := range s {
		if r == '`' {
			run++
			n = max(n, run+1)
		} else {
			run = 0
		}
	}
	return strings.Repeat("`", n)
}

var escapeMD = strings.NewReplacer("\\", "\\\\", "*", "\\*", "_", "\\_", "`", "\\`", "~", "\\~", "^", "\\^", "$", "\\$", "<", "\\<", "==", "\\==")
var specialStart = regexp.MustCompile(`(?m)^(#{1,6}|[-+>]|[0-9]+\.|---)([ \t]|$)`)

func mdText(v M) string {
	s := str(v["text"])
	var marks []any
	switch x := v["marks"].(type) {
	case []any:
		marks = x
	case []M:
		for _, m := range x {
			marks = append(marks, m)
		}
	}
	for _, x := range marks {
		if obj(x)["type"] == "code" {
			f := mdFence(s, 1)
			if strings.HasPrefix(s, "`") || strings.HasSuffix(s, "`") {
				s = " " + s + " "
			}
			return f + s + f
		}
	}
	s = strings.ReplaceAll(escapeMD.Replace(s), "[\\^", "[^")
	for _, x := range marks {
		m := obj(x)
		k := str(m["type"])
		switch k {
		case "bold":
			s = "**" + s + "**"
		case "italic":
			s = "*" + s + "*"
		case "strike":
			s = "~~" + s + "~~"
		case "highlight":
			s = "==" + s + "=="
		case "sup", "sub", "underline":
			if k == "underline" {
				k = "u"
			}
			s = "<" + k + ">" + s + "</" + k + ">"
		case "link":
			u := str(attrs(m)["href"])
			if safeLink(u) || strings.HasPrefix(u, "#") {
				s = "[" + s + "](" + mdURL(u) + ")"
			}
		}
	}
	return s
}
func mdURL(u string) string {
	return strings.NewReplacer(" ", "%20", "(", "%28", ")", "%29", "\n", "%0A", "\r", "%0D").Replace(u)
}
func mdNode(v M, depth int) string {
	valid(depth < 100)
	t := str(v["type"])
	a := attrs(v)
	ch := kids(v)
	switch t {
	case "text":
		return mdText(v)
	case "hardBreak":
		return "  \n"
	case "horizontalRule":
		return "---\n\n"
	case "pageDivider":
		return "<!-- pagebreak -->\n\n"
	case "contents":
		return "[TOC]\n\n"
	case "image":
		u := str(a["src"])
		if embeddedImage(u) || safeLink(u) || storedImageURL(u) {
			return "![" + strings.ReplaceAll(str(a["alt"]), "]", "\\]") + "](" + mdURL(u) + ")"
		}
		return str(a["alt"])
	case "imageBlock":
		u := str(a["src"])
		alt := str(a["alt"])
		caption := strings.TrimSpace(str(a["caption"]))
		var out string
		if embeddedImage(u) || safeLink(u) || storedImageURL(u) {
			label := alt
			if label == "" {
				label = caption
			}
			out = "![" + strings.ReplaceAll(label, "]", "\\]") + "](" + mdURL(u) + ")\n\n"
		} else if alt != "" {
			out = alt + "\n\n"
		}
		if caption != "" && caption != alt {
			out += "*" + escapeMD.Replace(caption) + "*\n\n"
		}
		return out
	case "toggle":
		var summary, body string
		for _, c := range ch {
			cm := obj(c)
			switch str(cm["type"]) {
			case "toggleSummary":
				summary = strings.TrimSpace(mdNode(cm, depth+1))
			case "toggleBody":
				body = strings.TrimSpace(mdNode(cm, depth+1))
			}
		}
		var b strings.Builder
		b.WriteString("<details>\n<summary>")
		b.WriteString(summary)
		b.WriteString("</summary>\n")
		if body != "" {
			b.WriteString("\n")
			b.WriteString(body)
			b.WriteString("\n")
		}
		b.WriteString("</details>\n\n")
		return b.String()
	case "fileCard":
		label := str(a["name"])
		if label == "" {
			label = "附件文件"
		}
		u := str(a["href"])
		if safeLink(u) || strings.HasPrefix(u, "/") {
			return "[" + strings.ReplaceAll(label, "]", "\\]") + "](" + mdURL(u) + ")\n\n"
		}
		return label + "\n\n"
	case "formula":
		s := str(a["latex"])
		if a["display"] == true {
			return "$$\n" + s + "\n$$"
		}
		return "$" + s + "$"
	case "mention":
		label := str(a["label"])
		if label == "" {
			return ""
		}
		return "@" + escapeMD.Replace(label)
	case "codeBlock":
		var b strings.Builder
		for _, x := range ch {
			b.WriteString(str(obj(x)["text"]))
		}
		s := b.String()
		lang := str(a["language"])
		if lang == "markdown-raw" {
			return s + "\n\n"
		}
		f := mdFence(s, 3)
		return f + lang + "\n" + s + "\n" + f + "\n\n"
	case "table":
		var lines []string
		for i, r := range ch {
			var cells, seps []string
			for _, c := range kids(obj(r)) {
				cell := obj(c)
				value := strings.TrimSpace(mdNode(cell, depth+2))
				cells = append(cells, strings.NewReplacer("|", "\\|", "\n", "<br>").Replace(value))
				sep := "---"
				if ps := kids(cell); len(ps) > 0 {
					switch attrs(obj(ps[0]))["textAlign"] {
					case "left":
						sep = ":---"
					case "right":
						sep = "---:"
					case "center":
						sep = ":---:"
					}
				}
				seps = append(seps, sep)
			}
			lines = append(lines, "| "+strings.Join(cells, " | ")+" |")
			if i == 0 {
				lines = append(lines, "| "+strings.Join(seps, " | ")+" |")
			}
		}
		return strings.Join(lines, "\n") + "\n\n"
	case "bulletList", "orderedList", "taskList":
		var lines []string
		for i, item := range ch {
			prefix := "- "
			if t == "orderedList" {
				prefix = strconv.Itoa(max(1, numeric(a["start"]))+i) + ". "
			}
			pad := strings.Repeat(" ", len(prefix))
			if t == "taskList" {
				if attrs(obj(item))["checked"] == true {
					prefix += "[x] "
				} else {
					prefix += "[ ] "
				}
			}
			body := strings.TrimRight(mdNode(obj(item), depth+1), "\n")
			lines = append(lines, prefix+strings.ReplaceAll(body, "\n", "\n"+pad))
		}
		return strings.Join(lines, "\n") + "\n\n"
	}
	var b strings.Builder
	for _, c := range ch {
		b.WriteString(mdNode(obj(c), depth+1))
	}
	s := b.String()
	switch t {
	case "heading":
		return strings.Repeat("#", max(1, min(6, numeric(a["level"])))) + " " + s + "\n\n"
	case "paragraph":
		if a["mdKind"] == "term" {
			return s + "\n"
		}
		if a["mdKind"] == "definition" {
			return ": " + s + "\n\n"
		}
		return specialStart.ReplaceAllString(s, `\$1$2`) + "\n\n"
	case "blockquote", "callout":
		if t == "callout" {
			kind := str(a["kind"])
			if kind == "" {
				kind = "NOTE"
			}
			s = "[!" + kind + "]\n" + s
		}
		return "> " + strings.ReplaceAll(strings.TrimRight(s, "\n"), "\n", "\n> ") + "\n\n"
	}
	return s
}

// Version-scoped section IDs are zero-based top-level block offsets. The next
// heading of equal or lower level terminates a section.
func headingLevel(v M) int {
	if v["type"] == "heading" {
		return max(1, numeric(attrs(v)["level"]))
	}
	return 0
}
func sectionEnd(ch []any, i int) int {
	valid(i >= 0 && i < len(ch))
	level := headingLevel(obj(ch[i]))
	valid(level > 0)
	for j := i + 1; j < len(ch); j++ {
		if h := headingLevel(obj(ch[j])); h > 0 && h <= level {
			return j
		}
	}
	return len(ch)
}
func readRich(old string) M { var doc M; check(json.Unmarshal([]byte(old), &doc)); return doc }
func sectionIndex(doc M) []M {
	sections := []M{}
	for i, x := range kids(doc) {
		m := obj(x)
		if h := headingLevel(m); h > 0 {
			sections = append(sections, M{"id": fmt.Sprint(i), "level": h, "title": strings.TrimSpace(mdNode(block("paragraph", kids(m)...), 0))})
		}
	}
	return sections
}
