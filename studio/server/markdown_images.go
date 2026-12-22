package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"
)

// Only fetch images on explicit rich-document writes. Reads, previews and
// conversions must never cause network requests. Pin the checked destination
// address for each connection and leave TLS hostname verification enabled.
func markdownImageClient(origins string) *http.Client {
	return trustedHTTPSClient(origins, 2500*time.Millisecond)
}
func trustedHTTPSClient(origins string, timeout time.Duration) *http.Client {
	allowed := map[string]bool{}
	for _, s := range strings.Split(origins, ",") {
		allowed[strings.TrimRight(strings.TrimSpace(s), "/")] = true
	}
	tr := &http.Transport{DisableKeepAlives: true, MaxResponseHeaderBytes: 32 << 10}
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, e := net.SplitHostPort(addr)
		if e != nil || !allowed["https://"+addr] && !(port == "443" && allowed["https://"+host]) {
			return nil, fmt.Errorf("unapproved origin")
		}
		ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if e != nil {
			return nil, e
		}
		for _, ip := range ips {
			ip = ip.Unmap()
			// An internal service requires an explicitly listed private IP literal.
			if !ip.IsGlobalUnicast() || ip.IsPrivate() && host != ip.String() || sharedAddresses.Contains(ip) {
				continue
			}
			return (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		}
		return nil, fmt.Errorf("unapproved address")
	}
	return &http.Client{Timeout: timeout, Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

var sharedAddresses = netip.MustParsePrefix("100.64.0.0/10")

func readMarkdownImage(ctx context.Context, client *http.Client, s string) string {
	u, e := url.Parse(s)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Host == "" || u.Fragment != "" {
		return ""
	}
	r, e := http.NewRequestWithContext(ctx, "GET", s, nil)
	if e != nil {
		return ""
	}
	res, e := client.Do(r)
	if e != nil {
		return ""
	}
	defer res.Body.Close()
	const limit = 2 << 20
	if res.StatusCode != 200 || res.ContentLength > limit {
		return ""
	}
	b, e := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if e != nil || len(b) > limit {
		return ""
	}
	info, kind, e := image.DecodeConfig(bytes.NewReader(b))
	if e != nil || (kind != "jpeg" && kind != "png") || info.Width < 1 || info.Height < 1 || info.Width > 12000 || info.Height > 12000 || info.Width*info.Height > 12000000 {
		return ""
	}
	if _, _, e = image.Decode(bytes.NewReader(b)); e != nil {
		return ""
	}
	return "data:image/" + kind + ";base64," + base64.StdEncoding.EncodeToString(b)
}
func importRich(ctx context.Context, input string) M {
	origins := os.Getenv("MAGICDOC_MARKDOWN_IMAGE_ORIGINS")
	if strings.TrimSpace(origins) == "" {
		return richMarkdown(input)
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	client := markdownImageClient(origins)
	cache := map[string]string{}
	remaining := 10 << 20
	return parseRich(input, func(s string) string {
		if ctx.Err() != nil || remaining <= 0 {
			return ""
		}
		if _, ok := cache[s]; !ok {
			if len(cache) >= 12 {
				return ""
			}
			cache[s] = readMarkdownImage(ctx, client, s)
		}
		result := cache[s]
		if len(result) > remaining {
			return ""
		}
		remaining -= len(result)
		return result
	})
}
