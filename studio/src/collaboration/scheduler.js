// All deadlines use the same monotonic clock. A read, cursor update or
// heartbeat must never consume the write deadline, even on a slow connection.
const quiet = 300, maxWait = 1000, cursorInterval = 150;

export function scheduleSync({dirty, request, exchange, receive, pollDelay, wait, status, conflict, disconnected}) {
  let timer, running = false, stopped = false, composing = false;
  let writeAt = Infinity, firstEdit = Infinity, cursorAt = Infinity, lastSent = -Infinity;
  let readAt = 0, retryAt = 0, retry, resumeComposition, flushDone;
  const now = () => performance.now();

  function arm() {
    clearTimeout(timer);
    if (stopped || running || composing) return;
    const next = Math.max(retryAt, Math.min(writeAt, readAt, cursorAt));
    timer = setTimeout(run, Math.max(0, Math.ceil(next - now())));
  }
  function changed(urgent = false) {
    if (stopped) return;
    const t = now();
    firstEdit = Math.min(firstEdit, t);
    if (urgent || flushDone) writeAt = 0;
    else if (writeAt > t) writeAt = Math.min(firstEdit + maxWait, t + quiet);
    status('正在保存');
    arm();
  }
  function cursor() {
    cursorAt = Math.min(cursorAt, lastSent + cursorInterval);
    arm();
  }
  function wake(reason) {
    if (reason === 'presence') return cursor();
    readAt = 0;
    arm();
  }
  function composition(active) {
    composing = active;
    if (!active) {
      resumeComposition?.();
      resumeComposition = null;
    }
    arm();
  }
  function finish(ok) {
    flushDone?.resolve(ok);
    flushDone = null;
  }
  function stop() {
    stopped = true;
    clearTimeout(timer);
    resumeComposition?.();
    finish(false);
  }
  function flush() {
    if (stopped || composing) return Promise.resolve(false);
    retryAt = 0;
    if (!dirty()) {
      wake();
      return Promise.resolve(true);
    }
    if (!flushDone) {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      flushDone = {resolve, promise};
    }
    writeAt = 0;
    // Start before returning to the browser on pagehide/beforeunload.
    if (!running) run();
    return flushDone.promise;
  }
  async function run() {
    if (stopped || running || composing) return;
    running = true;
    try {
      await wait();
      if (stopped || composing) return;
      const t = now();
      const write = retry != null || (dirty() && writeAt <= t);
      if (!retry && (write || !dirty())) writeAt = firstEdit = Infinity;
      readAt = cursorAt = Infinity;
      lastSent = t;
      const body = retry ?? request(write);
      if (write) retry = body;
      const result = await exchange(body);
      // Do not dispatch a remote transaction into the middle of an IME preedit.
      if (composing && !stopped) await new Promise(done => { resumeComposition = done; });
      if (stopped) return;
      retry = null;
      retryAt = 0;
      const {behind, remote} = receive(result, body);
      if (behind) readAt = 0;
      else if (remote) cursor(); // republish the selection at its new version
      if (!dirty()) {
        writeAt = firstEdit = Infinity;
        status('已保存');
        finish(true);
      } else {
        status('正在保存');
        // A stale base or a capped batch leaves previously due edits pending.
        if (writeAt === Infinity || flushDone) writeAt = 0;
      }
      readAt = Math.min(readAt, now() + pollDelay());
    } catch (error) {
      if (stopped) return;
      const code = error.status;
      if (code === 403 || code === 404 || code === 409) {
        stop();
        conflict(code);
        return;
      }
      if (code === 400 || code === 413) retry = null;
      finish(false);
      disconnected();
      status(code === 413 ? '文档过大，未保存' : dirty() ? '未保存' : '正在重连');
      retryAt = now() + 2000;
      readAt = retryAt;
      if (dirty()) writeAt = retryAt;
    } finally {
      running = false;
      arm();
    }
  }
  arm();
  return {changed, cursor, wake, flush, composition, stop};
}
