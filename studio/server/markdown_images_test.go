package main

import (
	"context"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMarkdownImages(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok":
			png.Encode(w, image.NewRGBA(image.Rect(0, 0, 2, 2)))
		case "/redirect":
			http.Redirect(w, r, "/ok", 302)
		default:
			w.Write([]byte("<html>not an image</html>"))
		}
	}))
	defer srv.Close()
	ctx := context.Background()
	// Test TLS fixture has an explicit test-only trusted transport.
	client := srv.Client()
	client.CheckRedirect = markdownImageClient("").CheckRedirect
	data := readMarkdownImage(ctx, client, srv.URL+"/ok")
	if !strings.HasPrefix(data, "data:image/png;base64,") {
		t.Fatal("missing PNG")
	}
	for _, path := range []string{"/redirect", "/invalid"} {
		if readMarkdownImage(ctx, client, srv.URL+path) != "" {
			t.Fatal(path)
		}
	}
	if readMarkdownImage(ctx, markdownImageClient(srv.URL), srv.URL+"/ok") != "" {
		t.Fatal("loopback should never be contacted")
	}
	doc := parseRich("![图](https://img.invalid/test)", func(u string) string { return data })
	if !strings.Contains(markdownDoc(doc), data) {
		t.Fatal("no embedded image")
	}
	if !strings.Contains(markdownDoc(richMarkdown("![图](https://img.invalid/test)")), "https://img.invalid/test") {
		t.Fatal("lost URL")
	}
}
