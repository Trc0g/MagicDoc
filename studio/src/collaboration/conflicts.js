import {closeHistory} from '@tiptap/pm/history';
import {ChangeSet} from '@codemirror/state';
import {Slice} from '@tiptap/pm/model';
import {ReplaceStep} from '@tiptap/pm/transform';
import {TextSelection} from '@tiptap/pm/state';

// CodeMirror splits a deletion around concurrent inserts. Use the same
// ordering for inline ProseMirror replacements, retaining the original
// slices (including marks). The placeholder characters only encode lengths.
function positions(step, length) {
  return ChangeSet.of({from:step.from, to:step.to, insert:' '.repeat(step.slice.size)}, length);
}

function inline(step, doc) {
  return step instanceof ReplaceStep && !step.structure && !step.slice.openStart && !step.slice.openEnd &&
    doc.resolve(step.from).parent.inlineContent && doc.resolve(step.from).sameParent(doc.resolve(step.to)) &&
    step.slice.content.content.every(node => node.isInline);
}

export function mergeInline(state, plugin, local, remote, native) {
  if (!local.some(s => s.from < s.to) && !remote.some(s => s.from < s.to)) return null;
  // receiveTransaction rolls back pending steps, applies remote steps, then
  // replays mapped edits. Only intervene for plain in-paragraph edits.
  const n = local.length, end = n + remote.length;
  if (!local.every((step,i) => inline(step,native.docs[n-i])) ||
      !remote.every((step,i) => inline(step,native.docs[n+i]))) return null;

  let over = ChangeSet.empty(native.docs[n].content.size);
  for (const step of remote) over = over.compose(positions(step, over.newLength));
  const mapped = [];
  for (const step of local) {
    const change = positions(step,over.length);
    change.map(over).iterChanges((from,to,start,_,text) => {
      mapped.push(new ReplaceStep(start, start+to-from, text.length ? step.slice : Slice.empty));
    });
    over = over.map(change,true);
  }
  const confirmed = native.docs[end] ?? native.doc;
  let doc = confirmed;
  for (const step of mapped) {
    const result = step.apply(doc);
    if (result.failed) return null;
    doc = result.doc;
  }
  if (doc.eq(native.doc)) return null;

  // Discard only the old pending queue. Remap history and decorations through
  // the rollback and remote steps, then record the transformed local changes
  // as ordinary undoable edits. Wire versions are maintained by rich-sync.
  const without = state.reconfigure({plugins:state.plugins.filter(p => p !== plugin)});
  const reset = without.tr.setMeta('addToHistory',false).setMeta('rebased',n);
  for (const step of native.steps.slice(0,end)) reset.step(step);
  const base = without.apply(reset).reconfigure({plugins:state.plugins});
  const replay = closeHistory(base.tr);
  for (const step of mapped) replay.step(step);
  const {anchor,head} = state.selection;
  replay.setSelection(TextSelection.between(replay.doc.resolve(over.mapPos(anchor)),replay.doc.resolve(over.mapPos(head))));
  return {base,replay};
}
