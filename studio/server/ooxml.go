package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"github.com/beevik/etree"
	"io"
	"path"
	"strconv"
	"strings"
)

type packageParts map[string][]byte

func (z packageParts) xml(name string) *etree.Document {
	d := etree.NewDocument()
	valid(len(z[name]) > 0 && d.ReadFromBytes(z[name]) == nil && d.Root() != nil)
	return d
}
func (z packageParts) put(name string, d *etree.Document) {
	b, e := d.WriteToBytes()
	check(e)
	z[name] = b
}
func editPackage(file string, route []string, method string, b officePatch, out M) []byte {
	a, e := zip.OpenReader(file)
	valid(e == nil)
	defer a.Close()
	z := packageParts{}
	remaining := int64(96 << 20)
	for _, part := range a.File {
		valid(part.UncompressedSize64 <= uint64(remaining) && z[part.Name] == nil)
		r, e := part.Open()
		check(e)
		v, e := io.ReadAll(io.LimitReader(r, remaining+1))
		r.Close()
		check(e)
		remaining -= int64(len(v))
		valid(remaining >= 0)
		z[part.Name] = v
	}
	if route[0] == "word" {
		valid(len(route) == 1)
		z.word(method, b, out)
	} else {
		z.slides(route, method, b, out)
	}
	if method == "GET" {
		return nil
	}
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for name, data := range z {
		p, e := w.Create(name)
		check(e)
		_, e = p.Write(data)
		check(e)
	}
	check(w.Close())
	return buf.Bytes()
}
func wordText(n *etree.Element) string {
	var s strings.Builder
	for _, t := range n.FindElements(".//w:t") {
		s.WriteString(t.Text())
	}
	return s.String()
}
func paragraph(n *etree.Element, s string) {
	t := n.CreateElement("w:p").CreateElement("w:r").CreateElement("w:t")
	t.CreateAttr("xml:space", "preserve")
	t.SetText(s)
}
func (z packageParts) word(method string, b officePatch, out M) {
	const name = "word/document.xml"
	doc := z.xml(name)
	body := doc.Root().SelectElement("w:body")
	valid(body != nil)
	if method == "GET" {
		paras := []string{}
		tables := [][][]string{}
		for _, p := range body.SelectElements("w:p") {
			paras = append(paras, wordText(p))
		}
		for _, tbl := range body.SelectElements("w:tbl") {
			var rows [][]string
			for _, tr := range tbl.SelectElements("w:tr") {
				var row []string
				for _, td := range tr.SelectElements("w:tc") {
					row = append(row, wordText(td))
				}
				rows = append(rows, row)
			}
			tables = append(tables, rows)
		}
		out["paragraphs"] = paras
		out["tables"] = tables
		return
	}
	valid(method == "PUT" && (len(b.Paragraphs)+len(b.Tables) > 0))
	section := body.SelectElement("w:sectPr")
	for _, n := range body.ChildElements() {
		body.RemoveChild(n)
	}
	for _, s := range b.Paragraphs {
		paragraph(body, s)
	}
	for _, rows := range b.Tables {
		valid(len(rows) > 0 && len(rows[0]) > 0)
		tbl := body.CreateElement("w:tbl")
		grid := tbl.CreateElement("w:tblGrid")
		for range rows[0] {
			grid.CreateElement("w:gridCol")
		}
		for _, cells := range rows {
			valid(len(cells) == len(rows[0]))
			tr := tbl.CreateElement("w:tr")
			for _, s := range cells {
				paragraph(tr.CreateElement("w:tc"), s)
			}
		}
	}
	if section != nil {
		body.AddChild(section)
	}
	z.put(name, doc)
}
func relationship(d *etree.Document, id string) *etree.Element {
	for _, n := range d.Root().ChildElements() {
		if n.SelectAttrValue("Id", "") == id {
			return n
		}
	}
	fail(422, "missing_relation")
	return nil
}
func (z packageParts) slides(route []string, method string, b officePatch, out M) {
	const pres = "ppt/presentation.xml"
	const rel = "ppt/_rels/presentation.xml.rels"
	const ct = "[Content_Types].xml"
	doc, rels, types := z.xml(pres), z.xml(rel), z.xml(ct)
	list := doc.Root().SelectElement("p:sldIdLst")
	valid(list != nil)
	entries := list.SelectElements("p:sldId")
	slides := []M{}
	maxID := 255
	matched := false
	for _, entry := range entries {
		sid := entry.SelectAttrValue("id", "")
		i, e := strconv.Atoi(sid)
		valid(e == nil)
		maxID = max(i, maxID)
		if len(route) == 2 && route[1] != sid {
			continue
		}
		matched = true
		r := relationship(rels, entry.SelectAttrValue("r:id", ""))
		part := path.Join("ppt", r.SelectAttrValue("Target", ""))
		valid(strings.HasPrefix(part, "ppt/slides/"))
		partRel := "ppt/slides/_rels/" + path.Base(part) + ".rels"
		slide := z.xml(part)
		runs := slide.Root().FindElements(".//a:t")
		pics := slide.Root().FindElements(".//a:blip")
		switch method {
		case "GET":
			texts := []string{}
			for _, n := range runs {
				texts = append(texts, n.Text())
			}
			slides = append(slides, M{"id": sid, "texts": texts, "image_count": len(pics)})
		case "PATCH":
			valid(len(route) == 2 && (b.Texts != nil || b.Image != ""))
			if b.Texts != nil {
				valid(len(b.Texts) == len(runs))
				for i, t := range runs {
					t.SetText(b.Texts[i])
				}
			}
			if b.Image != "" {
				valid(b.ImageIndex >= 0 && b.ImageIndex < len(pics))
				ref := relationship(z.xml(partRel), pics[b.ImageIndex].SelectAttrValue("r:embed", ""))
				target := path.Join("ppt/slides", ref.SelectAttrValue("Target", ""))
				valid(strings.HasPrefix(target, "ppt/media/") && len(z[target]) > 0)
				image, e := base64.StdEncoding.DecodeString(b.Image)
				valid(e == nil && len(image) > 8)
				ext := strings.ToLower(path.Ext(target))
				valid(ext == ".png" && bytes.HasPrefix(image, []byte("\x89PNG\r\n\x1a\n")) || (ext == ".jpg" || ext == ".jpeg") && image[0] == 255 && image[1] == 216)
				unique := "ppt/media/" + id() + ext
				z[unique] = image
				refs := z.xml(partRel)
				relationship(refs, ref.SelectAttrValue("Id", "")).CreateAttr("Target", "../media/"+path.Base(unique))
				z.put(partRel, refs)
			}
			z.put(part, slide)
		case "DELETE":
			valid(len(route) == 2 && len(entries) > 1)
			list.RemoveChild(entry)
			rels.Root().RemoveChild(r)
			delete(z, part)
			delete(z, partRel)
			for _, v := range types.Root().ChildElements() {
				if v.SelectAttrValue("PartName", "") == "/"+part {
					types.Root().RemoveChild(v)
				}
			}
		case "POST":
		default:
			valid(false)
		}
	}
	found(matched)
	if method == "POST" {
		valid(len(route) == 1 && len(b.Texts) > 0 && len(b.Texts) <= 12)
		sid := strconv.Itoa(maxID + 1)
		rid := "r" + id()
		part := "slides/slide" + sid + ".xml"
		valid(z["ppt/"+part] == nil)
		entry := list.CreateElement("p:sldId")
		entry.CreateAttr("id", sid)
		entry.CreateAttr("r:id", rid)
		r := rels.Root().CreateElement("Relationship")
		r.CreateAttr("Id", rid)
		r.CreateAttr("Target", part)
		r.CreateAttr("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide")
		t := types.Root().CreateElement("Override")
		t.CreateAttr("PartName", "/ppt/"+part)
		t.CreateAttr("ContentType", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml")
		// Use an existing slide layout, without duplicating notes or media.
		first := relationship(rels, entries[0].SelectAttrValue("r:id", "")).SelectAttrValue("Target", "")
		refs := z.xml("ppt/slides/_rels/" + path.Base(first) + ".rels")
		for _, v := range refs.Root().ChildElements() {
			if !strings.HasSuffix(v.SelectAttrValue("Type", ""), "/slideLayout") {
				refs.Root().RemoveChild(v)
			}
		}
		z.put("ppt/slides/_rels/"+path.Base(part)+".rels", refs)
		slide := etree.NewDocument()
		check(slide.ReadFromString(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sld>`))
		tree := slide.Root().FindElement("p:cSld/p:spTree")
		for i, s := range b.Texts {
			sp := tree.CreateElement("p:sp")
			nv := sp.CreateElement("p:nvSpPr")
			n := nv.CreateElement("p:cNvPr")
			n.CreateAttr("id", strconv.Itoa(i+2))
			n.CreateAttr("name", "Text "+strconv.Itoa(i+1))
			nv.CreateElement("p:cNvSpPr")
			nv.CreateElement("p:nvPr")
			tr := sp.CreateElement("p:spPr").CreateElement("a:xfrm")
			off := tr.CreateElement("a:off")
			off.CreateAttr("x", "480000")
			off.CreateAttr("y", strconv.Itoa(380000+i*6000000/len(b.Texts)))
			sz := tr.CreateElement("a:ext")
			sz.CreateAttr("cx", "8000000")
			sz.CreateAttr("cy", strconv.Itoa(6000000/len(b.Texts)))
			sp.SelectElement("p:spPr").CreateElement("a:prstGeom").CreateAttr("prst", "rect")
			tx := sp.CreateElement("p:txBody")
			tx.CreateElement("a:bodyPr")
			tx.CreateElement("a:lstStyle")
			tx.CreateElement("a:p").CreateElement("a:r").CreateElement("a:t").SetText(s)
		}
		z.put("ppt/"+part, slide)
		out["slide_id"] = sid
	}
	if method == "GET" {
		out["slides"] = slides
		return
	}
	z.put(pres, doc)
	z.put(rel, rels)
	z.put(ct, types)
}
