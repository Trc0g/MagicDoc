import {sendableSteps, receiveTransaction} from 'prosemirror-collab';
import {Step} from '@tiptap/pm/transform';
import {hasUploads} from '../../editor/web-apps/apps/richtexteditor/upload-placeholder';
import {paintCursors} from '../../editor/web-apps/apps/richtexteditor/peer-cursors';
import {documentAPI} from './rich-api';
import {mergeInline} from './collaboration/conflicts';
import {connectCollaboration} from './collaboration/client';

export function connectDocument({editor, queue, root, id, client, version, onMeta, onStatus, onOnline, onRole, onConflict, leaving}) {
  const pendingMeta = {};
  const adapter = {
    dirty:() => !!sendableSteps(editor.state) || Object.keys(pendingMeta).length > 0,
    paint:peers => paintCursors(editor, peers),
    request(write, name) {
      const steps = sendableSteps(editor.state)?.steps;
      let head = editor.state.selection.head;
      // A presence-only request refers to the last acknowledged document.
      if (!write && steps) {
        for (let i = steps.length - 1; i >= 0; i--) head = steps[i].getMap().invert().map(head);
      }
      return {sync:true, client, version, meta:write ? {...pendingMeta} : {},
        caret:editor.isEditable && editor.isFocused ? {head, name} : null,
        ...(write && steps ? {steps:steps.map(step => step.toJSON()), content:editor.getJSON()} : {})};
    },
    receive(result, body) {
      let remote = false;
      for (const batch of result.changes) {
        const steps = batch.steps.map(step => Step.fromJSON(editor.schema, step));
        if (steps.length) {
          const tr = receiveTransaction(editor.state, steps, steps.map(() => batch.client));
          const local = batch.client !== client && sendableSteps(editor.state);
          const merged = local && mergeInline(editor.state, queue, local.steps, steps, tr);
          if (merged) editor.view.updateState(merged.base);
          editor.view.dispatch((merged ? merged.replay : tr).setMeta('remoteSync', true));
        }
        if (batch.client === client) {
          for (const [key, value] of Object.entries(body.meta)) {
            if (pendingMeta[key] === value) delete pendingMeta[key];
          }
        } else remote = true;
        version++;
      }
      onMeta({rights:result.rights, name:result.name, icon:result.icon, updatedAt:result.updatedAt, ...pendingMeta});
      onRole(result.role);
      return {behind:version < result.version, remote};
    },
  };
  const connection = connectCollaboration({kind:'rich', id, root, http:documentAPI,
    adapter, hasUploads:() => hasUploads(editor.state), onStatus, onOnline, leaving,
    onConflict(message) { onRole('viewer'); onConflict(message); },
  });
  return {
    ...connection,
    changed(meta, urgent) {
      Object.assign(pendingMeta, meta);
      connection.changed(urgent);
    },
  };
}
