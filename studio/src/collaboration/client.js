import {account, trackDraft, waitForSession} from '../session';
import {loadCurrentUser} from '../im-bridge';
import {connectTransport} from './transport';
import {scheduleSync} from './scheduler';

// The editor owns the unconfirmed operations and their position mapping.
// The shared client owns timing, transport, session recovery and presence.
export function connectCollaboration({kind, id, root, http, adapter, hasUploads,
  onStatus, onOnline, onConflict, leaving}) {
  const controller = new AbortController();
  const {signal} = controller;
  let nickname = '', peopleKey = '', cursorKey = '', scheduler;
  const dirty = () => adapter.dirty() || hasUploads();
  const untrack = trackDraft(dirty);
  const transport = connectTransport({kind, id, account, http, signal,
    wake:reason => scheduler?.wake(reason)});

  function presence(result) {
    const people = result.people || [];
    const peopleJSON = JSON.stringify(people);
    if (peopleKey !== peopleJSON) {
      peopleKey = peopleJSON;
      onOnline(people);
    }
    const key = JSON.stringify([result.version, result.peers]);
    if (cursorKey !== key) {
      cursorKey = key;
      adapter.paint(result.peers || []);
    }
  }

  scheduler = scheduleSync({
    ...transport,
    wait:waitForSession,
    status:onStatus,
    dirty:adapter.dirty,
    request:write => adapter.request(write, nickname),
    receive(result, body) {
      const state = adapter.receive(result, body);
      if (!state.behind) presence(result);
      return state;
    },
    disconnected:() => presence({}),
    conflict(code) {
      controller.abort();
      if (!dirty()) location.reload();
      else onConflict(code === 409 ? '文档版本已变化，当前修改尚未保存。' : '文档已删除或权限已变更，当前修改尚未保存。');
    },
  });
  loadCurrentUser(signal).then(user => {
    if (signal.aborted) return;
    nickname = String(user?.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
    scheduler.cursor();
  }).catch(() => {});

  const {cursor, flush, composition} = scheduler;
  root.addEventListener('compositionstart', () => composition(true), {capture:true, signal});
  root.addEventListener('compositionend', () => composition(false), {capture:true, signal});
  root.addEventListener('focusin', cursor, {signal});
  root.addEventListener('focusout', cursor, {signal});
  window.addEventListener('online', flush, {signal});
  window.addEventListener('pageshow', () => scheduler.wake(), {signal});
  window.addEventListener('blur', () => { if (adapter.dirty()) flush(); }, {signal});
  window.addEventListener('pagehide', () => { if (adapter.dirty()) flush(); }, {signal});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else scheduler.wake();
  }, {signal});
  // Keep the draft warning until unmount even when a conflict closes the socket.
  function beforeUnload(e) {
    if (!leaving?.() && dirty()) {
      e.preventDefault();
      e.returnValue = '';
      flush();
    }
  }
  window.addEventListener('beforeunload', beforeUnload);
  return {
    dirty, flush, cursor, changed:scheduler.changed,
    destroy() {
      scheduler.stop();
      controller.abort();
      window.removeEventListener('beforeunload', beforeUnload);
      untrack();
    },
  };
}
