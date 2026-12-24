package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"strings"

	_ "github.com/gen2brain/avif"
	_ "github.com/gen2brain/webp"
	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
)

// Bound decoded pixels and concurrent decodes independently of upload size.
var imageWorkers = make(chan struct{}, 2)

func (s *storage) prepareImage(ctx context.Context, u *mediaUpload, r io.Reader, limit int64) {
	tmp, o := s.stage(ctx, r, limit)
	defer tmp.Close()
	s.validateImage(ctx, u, tmp, o)
	u.object = s.persist(ctx, tmp, o)
}

// Bound both header parsing and full decoding, including remote Markdown images.
func decodeMedia(ctx context.Context, src io.ReadSeeker, side int, pixels int64) (image.Image, string, error) {
	select {
	case imageWorkers <- struct{}{}:
		defer func() { <-imageWorkers }()
	case <-ctx.Done():
		return nil, "", ctx.Err()
	}
	cfg, kind, err := image.DecodeConfig(src)
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > side || cfg.Height > side || int64(cfg.Width)*int64(cfg.Height) > pixels {
		return nil, "", errors.New("invalid image header or dimensions")
	}
	switch kind {
	case "png", "jpeg", "gif", "bmp", "webp", "avif":
	default:
		return nil, "", errors.New("unsupported image")
	}
	if _, err = src.Seek(0, io.SeekStart); err != nil {
		return nil, "", err
	}
	img, decoded, err := image.Decode(src)
	if err != nil || kind != decoded || img.Bounds().Size() != image.Pt(cfg.Width, cfg.Height) {
		return nil, "", errors.New("invalid image payload")
	}
	return img, kind, nil
}

func (s *storage) validateImage(ctx context.Context, u *mediaUpload, tmp *os.File, o storedObject) {
	img, kind, err := decodeMedia(ctx, tmp, 32768, 32_000_000)
	if err != nil {
		fail(415, "请选择有效的 PNG、JPEG、GIF、BMP、WebP 或 AVIF 图片（最多 3200 万像素）")
	}
	width, height := img.Bounds().Dx(), img.Bounds().Dy()
	u.typ = "image/" + kind
	// Preserve animation. For other large images the smaller variant is returned
	// only for preview requests; exports and copies retain the original bytes.
	if kind == "gif" || kind == "bmp" || max(width, height) <= 960 {
		return
	}
	scale := 960.0 / float64(max(width, height))
	out := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(width)*scale)), max(1, int(float64(height)*scale))))
	draw.ApproxBiLinear.Scale(out, out.Bounds(), img, img.Bounds(), draw.Src, nil)
	var b bytes.Buffer
	if kind == "jpeg" {
		check(jpeg.Encode(&b, out, &jpeg.Options{Quality: 82}))
	} else {
		check(png.Encode(&b, out))
	}
	if int64(b.Len()) < o.size {
		u.thumb = s.save(ctx, &b, o.size, "")
	}
}

func walkImages(node M, fn func(M)) {
	if (node["type"] == "image" || node["type"] == "imageBlock") && attrs(node) != nil {
		fn(attrs(node))
	}
	for _, child := range kids(node) {
		if m, ok := child.(M); ok {
			walkImages(m, fn)
		}
	}
}

// New documents (including Word import) and full API replacements are safe
// revision boundaries. Never rewrite a ProseMirror step behind a live client.
func (c *request) externalize(docID string, doc M, verify bool) bool {
	urls := map[string]string{}
	walkImages(doc, func(a M) {
		src := str(a["src"])
		if !strings.HasPrefix(src, "data:image/") {
			return
		}
		header, data, ok := strings.Cut(src, ",")
		if !ok || !strings.HasSuffix(header, ";base64") {
			fail(415, "无效的内嵌图片")
		}
		if urls[src] == "" {
			u := &mediaUpload{image: true}
			c.storage.prepareImage(c.r.Context(), u, base64.NewDecoder(base64.StdEncoding, strings.NewReader(data)), c.storage.imageLimit)
			if verify {
				c.storage.verify(c.r.Context(), u.object)
				if u.thumb.id != "" {
					c.storage.verify(c.r.Context(), u.thumb)
				}
			}
			u.name = "image." + strings.TrimPrefix(u.typ, "image/")
			urls[src] = imageHref(docID, c.linkUpload(docID, u))
		}
		a["src"] = urls[src]
	})
	return len(urls) > 0
}
func (c *request) richSnapshot(docID string, v any) string {
	doc := obj(v)
	c.externalize(docID, doc, false)
	return snapshot(doc)
}

func (c *request) embedForExport(docID string, doc M) {
	budget := int64(64 << 20)
	walkImages(doc, func(a M) {
		src := str(a["src"])
		match := imageHrefRE.FindStringSubmatch(src)
		if match == nil || match[0] != src {
			return
		}
		allow(match[1] == docID)
		var o storedObject
		var typ string
		found(exists(c.row(`SELECT o.id,o.backend,o.size,a.content_type FROM document_attachments a JOIN storage_objects o ON a.object_id=o.id
   WHERE a.doc_id=$1 AND a.id=$2 AND a.is_image`, docID, match[2]).Scan(&o.id, &o.backend, &o.size, &typ)))
		budget -= o.size
		if budget < 0 {
			fail(413, "导出图片总大小超过 64 MiB")
		}
		r := c.storage.open(c.r.Context(), o)
		defer r.Close()
		var out strings.Builder
		out.WriteString("data:" + typ + ";base64,")
		enc := base64.NewEncoder(base64.StdEncoding, &out)
		_, err := io.CopyN(enc, r, o.size)
		check(err)
		check(enc.Close())
		a["src"] = out.String()
	})
}

// Office converters may not understand modern browser formats. Convert only
// the export snapshot, keeping the original file and its transparency intact.
func officeCompatibleImages(ctx context.Context, doc M) {
	remaining := 64 << 20
	walkImages(doc, func(a M) {
		src := str(a["src"])
		if !strings.HasPrefix(src, "data:image/webp;base64,") && !strings.HasPrefix(src, "data:image/avif;base64,") {
			return
		}
		_, data, _ := strings.Cut(src, ",")
		raw, err := base64.StdEncoding.DecodeString(data)
		if err != nil {
			fail(415, "无效的内嵌图片")
		}
		img, _, err := decodeMedia(ctx, bytes.NewReader(raw), 32768, 32_000_000)
		if err != nil {
			fail(415, "图片无法解码")
		}
		var out bytes.Buffer
		check(png.Encode(&out, img))
		remaining -= out.Len()
		if remaining < 0 {
			fail(413, "导出图片总大小超过 64 MiB")
		}
		a["src"] = "data:image/png;base64," + base64.StdEncoding.EncodeToString(out.Bytes())
	})
}
