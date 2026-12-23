// One outstanding exchange per editor. Committed deltas and retry data
// come from the same authenticated, versioned exchange as the HTTP fallback.
export function connectTransport({kind, id, account, http, wake, signal}) {
  const url = new URL('/studio/api/collaboration/' + kind + '/' + id, location.origin);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (account) url.searchParams.set('account', account.id);
  let socket, pending, timer, attempts = 0;

  function disconnect() {
    clearTimeout(timer);
    const old = socket;
    socket = null;
    old?.close();
    pending?.reject(Error('协同连接已断开'));
  }

  function reconnect() {
    const wasOpen = connected();
    disconnect();
    if (signal.aborted) return;
    // A proxy without upgrade support must not cause a busy reconnect loop.
    const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5));
    timer = setTimeout(open, delay + Math.random() * delay / 4);
    if (wasOpen || attempts === 1) wake();
  }

  function connected() {
    return socket?.readyState === 1;
  }

  function open() {
    if (signal.aborted || socket || !window.WebSocket) return;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      reconnect();
      return;
    }
    socket = ws;
    timer = setTimeout(reconnect, 5000);
    ws.onopen = () => {
      if (socket !== ws) return;
      clearTimeout(timer);
      wake(); // catch up even when no new push follows a reconnect
    };
    ws.onclose = () => { if (socket === ws) reconnect(); };
    ws.onmessage = ({data}) => {
      if (socket !== ws) return;
      let message;
      try { message = JSON.parse(data); } catch { reconnect(); return; }
      if (message?.type === 'changed' || message?.type === 'presence') {
        wake(message.type === 'changed' && message.status === 200 ? message : message.type);
        return;
      }
      if (!pending || !Number.isInteger(message?.status) || !message.body || message.status === 401) {
        // Recheck the current cookie through workspaceFetch on session loss.
        reconnect();
        return;
      }
      attempts = 0;
      pending.resolve(message);
    };
  }

  async function exchange(body) {
    if (connected()) {
      let response;
      try {
        response = await new Promise((resolve, reject) => {
          pending = {resolve, reject};
          timer = setTimeout(reconnect, 12000);
          socket.send(JSON.stringify({...body, stream:true}));
        });
      } catch {
        // If send itself failed, discard the socket before retrying over HTTP.
        if (socket) reconnect();
      } finally {
        pending = null;
        if (connected()) clearTimeout(timer);
      }
      if (response) {
        if (response.status === 200) return response.body;
        throw Object.assign(Error(response.body.error), {status:response.status});
      }
    }
    signal.throwIfAborted();
    // A lost acknowledgement is safe to retry only with the original version.
    return http(id, body, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
  }

  signal.addEventListener('abort', disconnect, {once:true});
  window.addEventListener('offline', disconnect, {signal});
  window.addEventListener('online', () => { disconnect(); open(); }, {signal});
  open();
  return {exchange, connected, pollDelay:() => connected() ? 6000 : 800};
}
