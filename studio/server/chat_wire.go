package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const chatFrameLimit = 1 << 20

type chatEvent struct {
	Cursor  int64           `json:"cursor"`
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

type chatEnvelope struct {
	chatEvent
	Version int    `json:"v"`
	Kind    string `json:"kind"`
	ReplyTo string `json:"reply_to"`
	OK      *bool  `json:"ok"`
	Error   *struct {
		Code    string `json:"code"`
		Seconds int    `json:"retry_after_seconds"`
	} `json:"error"`
}

type chatRPCError struct {
	Code       string
	RetryAfter time.Duration
}

func (e *chatRPCError) Error() string { return "MagicChat: " + e.Code }

var errChatClosed = errors.New("MagicChat application connection closed")

// One reader handles both RPC responses and the ordered, replayable event stream.
// Only the business consumer knows when an event is safe to acknowledge.
type chatWire struct {
	conn    *websocket.Conn
	events  chan chatEvent
	cancel  context.CancelFunc
	done    <-chan struct{}
	mu      sync.Mutex
	pending map[string]chan chatEnvelope
}

func dialChat(ctx context.Context, client *http.Client, endpoint, appID, secret string) (*chatWire, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" ||
		(u.Scheme != "wss" && !(u.Scheme == "ws" && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback()))) ||
		appID == "" || secret == "" {
		return nil, errors.New("invalid MagicChat application connection settings")
	}
	// Reuse the issuer's TLS transport, never its cookies or redirect policy.
	httpClient := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if client != nil {
		httpClient.Transport = client.Transport
	}
	header := make(http.Header)
	header.Set("X-MagicChat-App-ID", appID)
	header.Set("Authorization", "Bearer "+secret)
	dial, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	conn, resp, err := websocket.Dial(dial, endpoint, &websocket.DialOptions{HTTPClient: httpClient, HTTPHeader: header})
	if err != nil {
		// Do not return the server body, URL or handshake headers to a logger.
		if resp != nil {
			switch resp.StatusCode {
			case 400:
				return nil, &chatRPCError{Code: "invalid_request"}
			case 401:
				return nil, &chatRPCError{Code: "unauthorized"}
			case 403:
				return nil, &chatRPCError{Code: "forbidden"}
			}
		}
		if dial.Err() != nil {
			return nil, dial.Err()
		}
		return nil, errors.New("MagicChat application handshake failed")
	}

	conn.SetReadLimit(chatFrameLimit)
	life, cancel := context.WithCancel(ctx)
	w := &chatWire{
		conn: conn, cancel: cancel, done: life.Done(),
		events: make(chan chatEvent, 128), pending: make(map[string]chan chatEnvelope),
	}
	go w.read(life)
	go w.heartbeat(life)
	return w, nil
}

func (w *chatWire) close() {
	// Do not race a committed response with a simultaneous disconnect. The
	// reader takes ownership of a reply channel before delivering the answer.
	w.mu.Lock()
	if w.pending == nil {
		w.mu.Unlock()
		return
	}
	for _, reply := range w.pending {
		close(reply)
	}
	w.pending = nil
	w.mu.Unlock()
	w.cancel()
	_ = w.conn.CloseNow()
}

// Read automatically answers server pings. Client pings also detect a silent
// connection while there are no outbox jobs to send.
func (w *chatWire) heartbeat(ctx context.Context) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			ping, cancel := context.WithTimeout(ctx, 10*time.Second)
			err := w.conn.Ping(ping)
			cancel()
			if err != nil {
				w.close()
				return
			}
		}
	}
}

func (w *chatWire) read(ctx context.Context) {
	defer close(w.events)
	defer w.close()
	var cursor int64
	for {
		kind, data, err := w.conn.Read(ctx)
		var frame chatEnvelope
		if err != nil || kind != websocket.MessageText || json.Unmarshal(data, &frame) != nil || frame.Version != 1 {
			return
		}
		switch frame.Kind {
		case "event":
			if frame.Cursor == 0 && frame.Event == "conversation.status" {
				continue
			}
			if frame.Event == "" || frame.Cursor <= cursor {
				return
			}
			cursor = frame.Cursor
			select {
			case w.events <- frame.chatEvent:
			case <-ctx.Done():
				return
			}
		case "response":
			if frame.ReplyTo == "" || frame.OK == nil || *frame.OK != (frame.Error == nil) {
				return
			}
			w.mu.Lock()
			reply := w.pending[frame.ReplyTo]
			delete(w.pending, frame.ReplyTo)
			w.mu.Unlock()
			if reply != nil {
				reply <- frame
			}
		default:
			return
		}
	}
}

func (w *chatWire) call(ctx context.Context, requestID, method string, payload M, out any) error {
	raw, err := json.Marshal(M{"v": 1, "kind": "request", "id": requestID, "method": method, "payload": payload})
	if err != nil || requestID == "" || len(raw) > chatFrameLimit {
		return &chatRPCError{Code: "invalid_request"}
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	reply := make(chan chatEnvelope, 1)
	w.mu.Lock()
	if w.pending == nil {
		w.mu.Unlock()
		return errChatClosed
	}
	if w.pending[requestID] != nil {
		w.mu.Unlock()
		return errors.New("MagicChat request already in flight")
	}
	w.pending[requestID] = reply
	w.mu.Unlock()
	if w.conn.Write(ctx, websocket.MessageText, raw) != nil {
		w.close()
		return errChatClosed
	}

	select {
	case <-ctx.Done():
		// A timed-out operation may have committed. Retry with the same
		// request ID on a fresh socket, never reuse a late response.
		w.close()
		return ctx.Err()
	case frame, ok := <-reply:
		if !ok {
			return errChatClosed
		}
		if failure := frame.Error; failure != nil {
			return &chatRPCError{Code: failure.Code, RetryAfter: time.Duration(max(0, min(failure.Seconds, 86400))) * time.Second}
		}
		if json.Unmarshal(frame.Payload, out) != nil {
			w.close()
			return errChatClosed
		}
		return nil
	}
}

func (w *chatWire) send(ctx context.Context, requestID, subject string, message M) (messageID, conversationID string, err error) {
	payload := M{"target": M{"type": "user", "user_id": subject}, "message": message}
	var out struct {
		Message, Conversation struct{ ID string }
	}
	if err = w.call(ctx, requestID, "message.send", payload, &out); err != nil {
		return "", "", err
	}
	if out.Message.ID == "" || out.Conversation.ID == "" {
		w.close()
		return "", "", errChatClosed
	}
	return out.Message.ID, out.Conversation.ID, nil
}

func (w *chatWire) ack(ctx context.Context, cursor int64) error {
	var out struct{ Cursor int64 }
	if err := w.call(ctx, id(), "events.ack", M{"cursor": cursor}, &out); err != nil {
		return err
	}
	if out.Cursor != cursor {
		w.close()
		return errChatClosed
	}
	return nil
}
