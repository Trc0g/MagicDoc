package main

import (
	"bytes"
	"fmt"
	"github.com/yuin/goldmark"
	emoji "github.com/yuin/goldmark-emoji"
	ea "github.com/yuin/goldmark-emoji/ast"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	ext "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	"html"
	"regexp"
	"strings"
)

// Inline extensions run inside Goldmark, so fenced code and backslash escapes
// are not rewritten by a global preprocessing pass.
type extraInline struct{}

func (extraInline) Trigger() []byte { return []byte("$~^=<") }
func (extraInline) Parse(_ ast.Node, r text.Reader, _ parser.Context) ast.Node {
	line, _ := r.PeekLine()
	for _, pair := range [][3]string{{"$$", "$$", "display"}, {"$", "$", "formula"}, {"==", "==", "highlight"}, {"~", "~", "sub"}, {"^", "^", "sup"}, {"<u>", "</u>", "underline"}, {"<mark>", "</mark>", "highlight"}, {"<sup>", "</sup>", "sup"}, {"<sub>", "</sub>", "sub"}, {"<kbd>", "</kbd>", "code"}, {"<strong>", "</strong>", "bold"}, {"<em>", "</em>", "italic"}, {"<del>", "</del>", "strike"}} {
		a, b, kind := pair[0], pair[1], pair[2]
		if !bytes.HasPrefix(line, []byte(a)) {
			continue
		}
		tail := line[len(a):]
		j := bytes.Index(tail, []byte(b))
		if j <= 0 || tail[j-1] == '\\' {
			continue
		}
		v := string(tail[:j])
		if len(a) == 1 && (strings.TrimSpace(v) != v || (kind != "formula" && strings.ContainsAny(v, " \t"))) {
			continue
		}
		n := ast.NewString([]byte(v))
		n.SetAttributeString("extra", kind)
		r.Advance(len(a) + j + len(b))
		return n
	}
	return nil
}

var markdownParser = goldmark.New(goldmark.WithExtensions(extension.GFM, extension.Footnote, extension.DefinitionList, emoji.Emoji), goldmark.WithParserOptions(parser.WithInlineParsers(util.Prioritized(extraInline{}, 50))))
var notice = regexp.MustCompile(`^\[!(NOTE|TIP|IMPORTANT|CAUTION|WARNING)\](?:[ \t]*\n|$)`)

func kids(m M) []any { v, _ := m["content"].([]any); return v }
func attrs(m M) M    { v, _ := m["attrs"].(M); return v }
func txt(s string, marks []M) M {
	m := M{"type": "text", "text": s}
	if len(marks) > 0 {
		unique := make([]M, 0, len(marks))
		seen := map[string]bool{}
		for _, mark := range marks {
			k := str(mark["type"])
			if !seen[k] {
				unique = append(unique, mark)
				seen[k] = true
			}
		}
		m["marks"] = unique
	}
	return m
}
func block(t string, ch ...any) M {
	m := M{"type": t}
	if len(ch) > 0 {
		m["content"] = ch
	}
	return m
}
func literal(s string) M {
	return M{"type": "codeBlock", "attrs": M{"language": "markdown-raw"}, "content": []any{txt(s, nil)}}
}
func richMarkdown(input string) M { return parseRich(input, nil) }
func parseRich(input string, fetch func(string) string) M {
	input = strings.ReplaceAll(input, "\r\n", "\n")
	var blocks []any
	if end := frontMatterEnd(input); end > 0 {
		blocks = append(blocks, literal(input[:end]))
		input = input[end:]
	}
	src := []byte(input)
	tree := markdownParser.Parser().Parse(text.NewReader(src))
	refs := map[int]string{}
	ast.Walk(tree, func(n ast.Node, enter bool) (ast.WalkStatus, error) {
		if f, ok := n.(*ext.Footnote); ok && enter {
			refs[f.Index] = string(f.Ref)
		}
		return ast.WalkContinue, nil
	})
	var convert func(ast.Node, int, []M) []any
	convert = func(n ast.Node, depth int, marks []M) []any {
		valid(depth < 80)
		var nodes []any
		add := func(s string, ms []M) {
			if s != "" {
				nodes = append(nodes, txt(s, ms))
			}
		}
		for v := n.FirstChild(); v != nil; v = v.NextSibling() {
			typ := "paragraph"
			var a M
			descend := func(ms []M) []any { return convert(v, depth+1, ms) }
			switch x := v.(type) {
			case *ast.String:
				if t, ok := x.AttributeString("extra"); ok {
					k := t.(string)
					if k == "formula" || k == "display" {
						nodes = append(nodes, M{"type": "formula", "attrs": M{"latex": string(x.Value), "display": k == "display"}})
					} else {
						add(html.UnescapeString(string(x.Value)), append(marks, M{"type": k}))
					}
				} else {
					add(string(x.Value), marks)
				}
				continue
			case *ast.Text:
				s := string(util.ResolveEntityNames(util.ResolveNumericReferences(util.UnescapePunctuations(x.Segment.Value(src)))))
				if x.SoftLineBreak() {
					s += "\n"
				}
				add(s, marks)
				if x.HardLineBreak() {
					nodes = append(nodes, block("hardBreak"))
				}
				continue
			case *ea.Emoji:
				if x.Value.IsUnicode() {
					add(string(x.Value.Unicode), marks)
				} else {
					add(":"+string(x.ShortName)+":", marks)
				}
				continue
			case *ast.RawHTML:
				s := string(x.Text(src))
				switch strings.ToLower(s) {
				case "<br>", "<br/>", "<br />":
					nodes = append(nodes, block("hardBreak"))
				case "<!-- pagebreak -->", "<!-- pagebreak-->":
					add("[PAGEBREAK]", marks)
				default:
					add(s, marks)
				}
				continue
			case *ast.HTMLBlock:
				s := strings.TrimSpace(string(x.Text(src)))
				if s == "<!-- pagebreak -->" {
					nodes = append(nodes, block("pageDivider"))
				} else if s != "" {
					nodes = append(nodes, literal(s))
				}
				continue
			case *ast.AutoLink:
				u := string(x.URL(src))
				if x.AutoLinkType == ast.AutoLinkEmail && !strings.HasPrefix(u, "mailto:") {
					u = "mailto:" + u
				}
				ms := marks
				if safeLink(u) {
					ms = append(ms, M{"type": "link", "attrs": M{"href": u}})
				}
				add(string(x.Label(src)), ms)
				continue
			case *ast.Link:
				ms := marks
				u := string(x.Destination)
				if safeLink(u) || strings.HasPrefix(u, "#") {
					ms = append(ms, M{"type": "link", "attrs": M{"href": u, "title": string(x.Title)}})
				}
				nodes = append(nodes, descend(ms)...)
				continue
			case *ast.Image:
				u, alt := string(x.Destination), string(x.Text(src))
				if fetch != nil && strings.HasPrefix(u, "https://") {
					if src := fetch(u); src != "" {
						u = src
					}
				}
				if embeddedImage(u) || storedImageURL(u) {
					nodes = append(nodes, M{"type": "image", "attrs": M{"src": u, "alt": alt, "title": string(x.Title)}})
				} else {
					add("!["+alt+"]("+u+")", marks)
				}
				continue
			case *ast.CodeSpan:
				var s strings.Builder
				for c := v.FirstChild(); c != nil; c = c.NextSibling() {
					s.WriteString(strings.ReplaceAll(string(c.Text(src)), "\n", " "))
				}
				add(s.String(), []M{{"type": "code"}})
				continue
			case *ast.Emphasis, *ext.Strikethrough:
				k := "strike"
				if e, ok := v.(*ast.Emphasis); ok {
					k = "italic"
					if e.Level == 2 {
						k = "bold"
					}
				}
				nodes = append(nodes, descend(append(marks, M{"type": k}))...)
				continue
			case *ast.Heading:
				typ = "heading"
				a = M{"level": x.Level}
			case *ast.List:
				typ = "bulletList"
				if x.IsOrdered() {
					typ = "orderedList"
					a = M{"start": x.Start}
				}
			case *ast.ListItem:
				typ = "listItem"
			case *ext.TaskCheckBox:
				continue
			case *ast.Blockquote:
				typ = "blockquote"
			case *ast.FencedCodeBlock, *ast.CodeBlock:
				m := block("codeBlock")
				if f, ok := v.(*ast.FencedCodeBlock); ok {
					m["attrs"] = M{"language": string(f.Language(src))}
				}
				if s := strings.TrimSuffix(string(v.Lines().Value(src)), "\n"); s != "" {
					m["content"] = []any{txt(s, nil)}
				}
				nodes = append(nodes, m)
				continue
			case *ast.ThematicBreak:
				nodes = append(nodes, block("horizontalRule"))
				continue
			case *ext.Table:
				typ = "table"
			case *ext.TableRow, *ext.TableHeader:
				typ = "tableRow"
			case *ext.TableCell:
				typ = "tableCell"
				if _, ok := v.Parent().(*ext.TableHeader); ok {
					typ = "tableHeader"
				}
			case *ext.FootnoteLink:
				add("[^"+refs[x.Index]+"]", marks)
				continue
			case *ext.FootnoteBacklink:
				continue
			case *ext.Footnote:
				ch := descend(nil)
				if len(ch) > 0 && obj(ch[0])["type"] == "paragraph" {
					p := obj(ch[0])
					p["content"] = append([]any{txt(fmt.Sprintf("[^%s]: ", x.Ref), nil)}, kids(p)...)
				}
				nodes = append(nodes, ch...)
				continue
			case *ext.DefinitionTerm:
				a = M{"mdKind": "term"}
			case *ext.DefinitionDescription:
				ch := descend(nil)
				if len(ch) > 0 {
					obj(ch[0])["attrs"] = M{"mdKind": "definition"}
				}
				nodes = append(nodes, ch...)
				continue
			case *ast.Paragraph, *ast.TextBlock:
				if v.Lines().Len() > 0 {
					raw := strings.TrimSpace(string(v.Lines().Value(src)))
					if raw == "[TOC]" || raw == "[PAGEBREAK]" {
						t := "contents"
						if raw != "[TOC]" {
							t = "pageDivider"
						}
						nodes = append(nodes, block(t))
						continue
					}
					if strings.HasPrefix(raw, "$$") && strings.HasSuffix(raw, "$$") && len(raw) > 4 && strings.Count(raw, "$$") == 2 {
						nodes = append(nodes, block("paragraph", M{"type": "formula", "attrs": M{"latex": strings.TrimSpace(raw[2 : len(raw)-2]), "display": true}}))
						continue
					}
				}
			default:
				nodes = append(nodes, descend(marks)...)
				continue
			}
			ch := descend(marks)
			if cell, ok := v.(*ext.TableCell); ok {
				p := block("paragraph", ch...)
				if cell.Alignment != ext.AlignNone {
					p["attrs"] = M{"textAlign": cell.Alignment.String()}
				}
				ch = []any{p}
			}
			if typ == "listItem" {
				if len(ch) == 0 || obj(ch[0])["type"] != "paragraph" {
					ch = append([]any{block("paragraph")}, ch...)
				}
				if first := v.FirstChild(); first != nil {
					if task, ok := first.FirstChild().(*ext.TaskCheckBox); ok {
						typ = "taskItem"
						a = M{"checked": task.IsChecked}
					}
				}
			}
			if typ == "bulletList" || typ == "orderedList" {
				var group M
				for _, item := range ch {
					kind := typ
					if obj(item)["type"] == "taskItem" {
						kind = "taskList"
					}
					if group == nil || group["type"] != kind {
						group = block(kind)
						if kind == "orderedList" {
							group["attrs"] = a
						}
						nodes = append(nodes, group)
					}
					group["content"] = append(kids(group), item)
				}
				continue
			}
			if typ == "blockquote" && len(ch) > 0 && obj(ch[0])["type"] == "paragraph" {
				p := obj(ch[0])
				var s strings.Builder
				for _, c := range kids(p) {
					if obj(c)["type"] != "text" {
						break
					}
					s.WriteString(str(obj(c)["text"]))
				}
				if match := notice.FindStringSubmatch(s.String()); match != nil {
					typ = "callout"
					a = M{"kind": match[1]}
					rest := kids(p)
					for left := len(match[0]); left > 0 && len(rest) > 0; {
						t := str(obj(rest[0])["text"])
						if len(t) > left {
							obj(rest[0])["text"] = t[left:]
							break
						}
						left -= len(t)
						rest = rest[1:]
					}
					p["content"] = rest
					if len(rest) == 0 && len(ch) > 1 {
						ch = ch[1:]
					}
				}
			}
			if typ == "blockquote" && len(ch) == 0 {
				ch = []any{block("paragraph")}
			}
			m := block(typ, ch...)
			if a != nil {
				m["attrs"] = a
			}
			nodes = append(nodes, m)
		}
		return nodes
	}
	blocks = append(blocks, convert(tree, 0, nil)...)
	if len(blocks) == 0 {
		blocks = append(blocks, block("paragraph"))
	}
	return block("doc", blocks...)
}

func frontMatterEnd(s string) int {
	if !strings.HasPrefix(s, "---\n") {
		return 0
	}
	if i := strings.Index(s[4:]+"\n", "\n---\n"); i >= 0 {
		return i + 8
	}
	return 0
}

// Keep Markdown source intact outside the edited range, including fenced code.
func sourceSections(s string) []M {
	src := []byte(s)
	// Mask metadata without shifting line numbers or byte offsets.
	frontEnd := frontMatterEnd(s)
	for i := 0; i < frontEnd; i++ {
		if src[i] != '\n' {
			src[i] = ' '
		}
	}
	tree := markdownParser.Parser().Parse(text.NewReader(src))
	out := []M{}
	prev, line := 0, 0
	for n := tree.FirstChild(); n != nil; n = n.NextSibling() {
		h, ok := n.(*ast.Heading)
		if !ok || h.Lines().Len() == 0 {
			continue
		}
		offset := h.Lines().At(0).Start
		line += bytes.Count(src[prev:offset], []byte("\n"))
		prev = offset
		i := line
		out = append(out, M{"id": fmt.Sprint(i), "level": h.Level, "title": string(h.Text(src))})
	}
	return out
}
