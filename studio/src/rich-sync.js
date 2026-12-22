import {trackDraft,waitForSession} from './session';
import {sendableSteps, receiveTransaction} from 'prosemirror-collab';
import {Step} from '@tiptap/pm/transform';
import {hasUploads} from '../../editor/web-apps/apps/richtexteditor/upload-placeholder';
import {paintCursors} from '../../editor/web-apps/apps/richtexteditor/peer-cursors';
import {documentAPI} from './rich-api';
import {loadCurrentUser} from './im-bridge';

// The server orders batches. ProseMirror maps unsent local steps and the selection
// over each remote batch, including changes that arrive while a request is in flight.
export function connectDocument({editor, id, client, version, onMeta, onStatus, onOnline, onRole, onConflict}) {
  const pendingMeta = {};
  const controller = new AbortController();
  // Collaborators are always signed-in Jiying users; cursors show their account name.
  let nickname = '', lastPeers = '', lastPeople = '';
  loadCurrentUser(controller.signal).then(user => {
    if (controller.signal.aborted) return;
    const value = String(user?.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
    if (value) nickname = value;
  }).catch(() => {});
  let timer, running, retry, halted = false;
  function dirty() {
    return !!sendableSteps(editor.state) || Object.keys(pendingMeta).length > 0;
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (!halted && !controller.signal.aborted) timer = setTimeout(flush, delay);
  }
  async function exchange() {
    let delay = 800;
    try {
      do {
        await waitForSession();
        if (controller.signal.aborted) return false;
        const pending = sendableSteps(editor.state);
        // Retain the original request on transport failure. If it was already
        // committed, the server returns our batch at the original version.
        const body = retry ?? {sync:true, client, version, meta:{...pendingMeta},
          caret:editor.isEditable && editor.isFocused ? {head:editor.state.selection.head,name:nickname} : null,
          ...(pending ? {steps:pending.steps.map(step=>step.toJSON()), content:editor.getJSON()} : {})};
        retry = body;
        const result = await documentAPI(id, body, controller.signal);
        if (controller.signal.aborted) return false;
        for (const batch of result.changes) {
          const steps = batch.steps.map(step=>Step.fromJSON(editor.schema, step));
          if (steps.length) {
            const transaction = receiveTransaction(editor.state, steps, steps.map(()=>batch.client));
            editor.view.dispatch(transaction.setMeta('remoteSync', true));
          }
          if (batch.client === client) {
            for (const [key,value] of Object.entries(body.meta)) {
              if (pendingMeta[key] === value) delete pendingMeta[key];
            }
          }
          version++;
        }
        retry = null;
        onMeta({rights:result.rights,name:result.name, icon:result.icon, updatedAt:result.updatedAt, ...pendingMeta});
        const people=JSON.stringify(result.people||[]);
        if(people!==lastPeople){lastPeople=people;onOnline(result.people||[])}
        onRole(result.role);
        if (version === result.version) {
          const signature = JSON.stringify([version,result.peers]);
          if (signature !== lastPeers) {paintCursors(editor,result.peers);lastPeers=signature;}
          if (!dirty()) break;
        }
      } while (!controller.signal.aborted);
      onStatus('已保存');
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      delay = 2000;
      if (error.status === 403 || error.status === 404) {
        halted = true;
        if(!dirty())location.reload();
        else {onRole('viewer');onConflict('文档已删除或权限已变更，当前修改尚未保存。')}
      } else if (error.status === 409) {
        halted = true;
        if (dirty()) onConflict();
        else location.reload();
      } else {
        if (error.status === 413 || error.status === 400) retry = null;
        onStatus(error.status === 413 ? '文档过大，未保存' : dirty() ? '未保存' : '正在重连');
      }
      return false;
    } finally {
      schedule(delay);
    }
  }
  function flush() {
    if (halted || controller.signal.aborted) return Promise.resolve(false);
    clearTimeout(timer);
    if (!running) running = exchange().finally(()=>{running=null});
    return running;
  }
  const untrack = trackDraft(() => dirty() || hasUploads(editor.state));
  schedule(0);
  return {
    flush, dirty,
    changed(meta) {
      Object.assign(pendingMeta, meta);
      onStatus('正在保存');
      schedule(120);
    },
    destroy() {untrack();clearTimeout(timer);controller.abort()},
  };
}
