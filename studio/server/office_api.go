package main

import (
	"bytes"
	"github.com/xuri/excelize/v2"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

func openBook(path string) *excelize.File {
	book, e := excelize.OpenFile(path, excelize.Options{UnzipSizeLimit: 128 << 20, UnzipXMLSizeLimit: 8 << 20})
	valid(e == nil)
	return book
}
func workbookJSON(path string) []byte {
	book := openBook(path)
	defer book.Close()
	sheets := map[string][][]string{}
	for _, name := range book.GetSheetList() {
		rows, e := book.GetRows(name)
		check(e)
		sheets[name] = rows
	}
	return []byte(encode(sheets))
}

// Allow same-sheet calculations only. Do not pass network functions, DDE,
// external references or arbitrary names to downstream spreadsheet engines.
var calculation = regexp.MustCompile(`(?i)^(?:[0-9.+*/^(),% <>=:-]|\$?[a-z]{1,3}\$?[0-9]+|(?:SUM|COUNT|COUNTA|AVERAGE|MIN|MAX|IF|ROUND|ABS|AND|OR|NOT)\()+$`)

func bounds(v string) (int, int, int, int) {
	a, b, ok := strings.Cut(v, ":")
	if !ok {
		b = a
	}
	x, y, e := excelize.CellNameToCoordinates(a)
	valid(e == nil)
	u, w, e := excelize.CellNameToCoordinates(b)
	valid(e == nil && u >= x && w >= y && (u-x+1)*(w-y+1) <= 10000)
	return x, y, u, w
}

type officePatch struct {
	Version    *int64       `json:"version"`
	Range      string       `json:"range"`
	Values     [][]any      `json:"values"`
	Texts      []string     `json:"texts"`
	Paragraphs []string     `json:"paragraphs"`
	Tables     [][][]string `json:"tables"`
	Image      string       `json:"image"`
	ImageIndex int          `json:"image_index"`
}

func (c *request) officeAPI(d *delegated, p []string, staged *[]string) M {
	if c.post {
		d.need("content.write")
	} else {
		d.need("content.read")
	}
	f := c.apiFile(p[1])
	valid(f.kind == "office")
	var edit officePatch
	if c.post {
		allow(f.editable())
		c.decodeAPI(&edit)
		valid(edit.Version != nil)
		if *edit.Version != f.version {
			fail(409, "version_conflict")
		}
		var k string
		if !exists(c.row("UPDATE office_drafts SET doc=doc WHERE doc=$1 RETURNING doc", f.id).Scan(&k)) {
			fail(409, "office_copy_required")
		}
	} else {
		allow(f.perm(f.Copy))
	}
	res := M{"version": f.version}
	path := c.officePath(f)
	ext := filepath.Ext(f.storage)
	var data []byte
	if ext == ".xlsx" && p[2] == "sheets" {
		book := openBook(path)
		defer book.Close()
		if len(p) == 3 && !c.post {
			res["sheets"] = book.GetSheetList()
			return res
		}
		valid(len(p) == 5 && p[4] == "values" && (!c.post || c.r.Method == "PUT"))
		name := p[3]
		index, e := book.GetSheetIndex(name)
		found(e == nil && index >= 0)
		area := c.r.URL.Query().Get("range")
		if c.post {
			area = edit.Range
		}
		x, y, u, w := bounds(area)
		var rows [][]string
		if c.post {
			valid(len(edit.Values) == w-y+1)
		}
		for i := y; i <= w; i++ {
			row := []string{}
			if c.post {
				valid(len(edit.Values[i-y]) == u-x+1)
			}
			for j := x; j <= u; j++ {
				cell, e := excelize.CoordinatesToCellName(j, i)
				check(e)
				if !c.post {
					value, e := book.GetCellValue(name, cell)
					check(e)
					if formula, e := book.GetCellFormula(name, cell); e == nil && formula != "" {
						value = "=" + formula
					}
					row = append(row, value)
					continue
				}
				v := edit.Values[i-y][j-x]
				switch value := v.(type) {
				case map[string]any:
					formula := str(value["formula"])
					valid(len(value) == 1 && len(formula) <= 8192 && calculation.MatchString(strings.TrimPrefix(formula, "=")))
					valid(book.SetCellFormula(name, cell, strings.TrimPrefix(formula, "=")) == nil)
				case nil, string, bool, float64:
					valid(book.SetCellValue(name, cell, value) == nil)
				default:
					valid(false)
				}
			}
			if !c.post {
				rows = append(rows, row)
			}
		}
		if !c.post {
			res["values"] = rows
			return res
		}
		buf, e := book.WriteToBuffer()
		check(e)
		data = buf.Bytes()
	} else {
		valid((ext == ".pptx" && p[2] == "slides") || (ext == ".docx" && p[2] == "word"))
		info, e := os.Stat(path)
		check(e)
		valid(info.Size() <= 64<<20)
		data = editPackage(path, p[2:], c.r.Method, edit, res)
		if !c.post {
			return res
		}
	}
	valid(len(data) > 0)
	storage := id() + ext
	stageOffice(storage, bytes.NewReader(data), staged)
	c.exec("UPDATE files SET storage_name=$1,version=version+1,updated_at=$2 WHERE id=$3", storage, now(), f.id)
	c.after = func() { os.Remove(path) }
	res["id"] = f.id
	res["version"] = f.version + 1
	return res
}
