package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// Use the real TLS handshake and WebSocket reader. The peer has no access to
// the configured issuer and all events, sessions and credentials are synthetic.
func chatWirePeer(t *testing.T, ctx context.Context) (*chatWire, *websocket.Conn) {
	t.Helper()
	opened := make(chan *websocket.Conn, 1)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/app/ws" || r.Header.Get("X-MagicChat-App-ID") != "test-app" || r.Header.Get("Authorization") != "Bearer test-secret" {
			http.Error(w, "wrong handshake", http.StatusUnauthorized)
			return
		}
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		opened <- conn
	}))
	t.Cleanup(srv.Close)
	wire, err := dialChat(ctx, srv.Client(), "wss"+strings.TrimPrefix(srv.URL, "https")+"/api/app/ws", "test-app", "test-secret")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(wire.close)
	peer := <-opened
	t.Cleanup(func() { _ = peer.CloseNow() })
	return wire, peer
}

func TestChatWireRPC(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	wire, peer := chatWirePeer(t, ctx)
	sent := make(chan error, 1)
	go func() {
		// The peer reader below consumes the matching pong.
		if err := peer.Ping(ctx); err != nil {
			sent <- err
			return
		}
		message, chat, err := wire.send(ctx, "send-1", "user-1", M{"type": "choice"})
		if err == nil && (message != "msg-1" || chat != "chat-1") {
			err = errors.New("missing message or conversation ID")
		}
		sent <- err
	}()
	var frame M
	if err := wsjson.Read(ctx, peer, &frame); err != nil {
		t.Fatal(err)
	}
	payload := obj(frame["payload"])
	target := obj(payload["target"])
	if number(frame["v"]) != 1 || frame["kind"] != "request" || frame["id"] != "send-1" || frame["method"] != "message.send" ||
		target["type"] != "user" || target["user_id"] != "user-1" || obj(payload["message"])["type"] != "choice" {
		t.Fatal(frame)
	}
	send := func(data M) {
		t.Helper()
		if err := wsjson.Write(ctx, peer, data); err != nil {
			t.Fatal(err)
		}
	}
	send(M{"v": 1, "kind": "event", "event": "conversation.status"})
	const cursor = 9007199254740993 // Cursor is an int64, not a floating-point JSON number.
	send(M{"v": 1, "kind": "event", "cursor": cursor, "event": "choice.response_created", "payload": M{"test": true}})
	select {
	case ev := <-wire.events:
		if ev.Cursor != cursor || ev.Event != "choice.response_created" || string(ev.Payload) != `{"test":true}` {
			t.Fatal(ev)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	acked := make(chan error, 1)
	go func() { acked <- wire.ack(ctx, cursor) }()
	var ack struct {
		ID, Method string
		Payload    struct{ Cursor int64 }
	}
	if err := wsjson.Read(ctx, peer, &ack); err != nil || ack.Method != "events.ack" || ack.ID == "" || ack.Payload.Cursor != cursor {
		t.Fatal(ack, err)
	}
	// The peer is allowed to return a later request's response first.
	send(M{"v": 1, "kind": "response", "reply_to": ack.ID, "ok": true, "payload": M{"cursor": cursor}})
	send(M{"v": 1, "kind": "response", "reply_to": "send-1", "ok": true, "payload": M{
		"message": M{"id": "msg-1"}, "conversation": M{"id": "chat-1"}, "created": false,
	}})
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	if err := <-acked; err != nil {
		t.Fatal(err)
	}

	go func() {
		_, _, err := wire.send(ctx, "send-2", "user-1", M{"type": "text"})
		sent <- err
	}()
	if err := wsjson.Read(ctx, peer, &frame); err != nil {
		t.Fatal(err)
	}
	send(M{"v": 1, "kind": "response", "reply_to": "send-2", "ok": false, "error": M{
		"code": "rate_limited", "message": "private", "retry_after_seconds": 17,
	}})
	var rpc *chatRPCError
	if err := <-sent; !errors.As(err, &rpc) || rpc.Code != "rate_limited" || rpc.RetryAfter != 17*time.Second || strings.Contains(err.Error(), "private") {
		t.Fatal(err)
	}
}

func TestChatWireShutdown(t *testing.T) {
	for _, mode := range []string{"cancel", "timeout", "malformed", "oversize", "disconnect"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			life, stop := context.WithCancel(ctx)
			defer stop()
			wire, peer := chatWirePeer(t, life)
			request, end := context.WithCancel(ctx)
			defer end()
			result := make(chan error, 1)
			go func() { result <- wire.ack(request, 19) }()
			var frame M
			if err := wsjson.Read(ctx, peer, &frame); err != nil {
				t.Fatal(err)
			}
			switch mode {
			case "cancel":
				stop()
			case "timeout":
				end()
			case "malformed":
				if err := wsjson.Write(ctx, peer, M{"v": 1, "kind": "response", "ok": true, "reply_to": frame["id"], "payload": M{"cursor": 20}}); err != nil {
					t.Fatal(err)
				}
			case "oversize":
				_ = wsjson.Write(ctx, peer, M{"v": 1, "kind": "event", "event": "message.created", "cursor": 21,
					"payload": strings.Repeat("x", chatFrameLimit)})
			case "disconnect":
				_ = peer.CloseNow()
			}
			if err := <-result; err == nil {
				t.Fatal("accepted unconfirmed ACK")
			}
			select {
			case _, ok := <-wire.events:
				if ok {
					t.Fatal("unexpected event")
				}
			case <-ctx.Done():
				t.Fatal("connection did not stop")
			}
		})
	}
}

func TestChatWireNoRedirect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/app" {
			t.Error("application credentials followed redirect")
		}
		http.Redirect(w, r, "/secret", http.StatusTemporaryRedirect)
	}))
	defer srv.Close()
	_, err := dialChat(t.Context(), srv.Client(), "ws"+strings.TrimPrefix(srv.URL, "http")+"/app", "id", "secret")
	if err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatal(err)
	}
}
