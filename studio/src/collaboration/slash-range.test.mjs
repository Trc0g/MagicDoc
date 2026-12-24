import assert from 'node:assert/strict';
import test from 'node:test';
import {Schema} from '@tiptap/pm/model';
import {EditorState, TextSelection} from '@tiptap/pm/state';
import {
  advanceTriggerSession,
  findMentionTrigger,
  findSlashTrigger,
  mapInsertAnchor,
  mapSlashRange,
  validateSlashRange,
} from '../../../editor/web-apps/apps/richtexteditor/slash-range.js';

const schema = new Schema({
  nodes: {
    doc: {content: 'block+'},
    paragraph: {content: 'inline*', group: 'block'},
    code_block: {content: 'text*', group: 'block', code: true},
    text: {group: 'inline'},
  },
});

function stateWith(text, pos = text.length + 1) {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, text ? [schema.text(text)] : []),
  ]);
  return EditorState.create({doc, selection: TextSelection.create(doc, pos)});
}

test('findSlashTrigger matches standalone or whitespace-prefixed commands and ignores URLs', () => {
  const hit = findSlashTrigger(stateWith('请插入 /gs'));
  assert.deepEqual(hit, {from: 5, to: 8, query: 'gs', text: '/gs'});
  assert.equal(findSlashTrigger(stateWith('https://example.com/gs')), null);
  assert.equal(findSlashTrigger(stateWith('foo/bar')), null);
});

test('mapSlashRange tracks concurrent peer edits around the command without deleting peer text', () => {
  let state = stateWith('abc /gs end', 8);
  let range = findSlashTrigger(state);
  assert.deepEqual(range, {from: 5, to: 8, query: 'gs', text: '/gs'});

  // Peer inserts text before the command.
  let tr = state.tr.insertText('PREFIX ', 1);
  range = mapSlashRange(range, tr);
  state = state.apply(tr);
  assert.deepEqual(range, {from: 12, to: 15, text: '/gs'});
  assert.equal(state.doc.textBetween(range.from, range.to), '/gs');

  // Peer inserts right at the start boundary (before '/').
  tr = state.tr.insertText('BEFORE', range.from);
  range = mapSlashRange(range, tr);
  state = state.apply(tr);
  assert.deepEqual(range, {from: 18, to: 21, text: '/gs'});
  assert.equal(state.doc.textBetween(range.from, range.to), '/gs');

  // Peer inserts right at the end boundary (after 's').
  tr = state.tr.insertText('AFTER', range.to);
  range = mapSlashRange(range, tr);
  state = state.apply(tr);
  assert.deepEqual(range, {from: 18, to: 21, text: '/gs'});
  assert.equal(state.doc.textBetween(range.from, range.to), '/gs');

  // Peer deletes text strictly before the command.
  tr = state.tr.delete(1, 8);
  range = mapSlashRange(range, tr);
  state = state.apply(tr);
  assert.deepEqual(range, {from: 11, to: 14, text: '/gs'});
  assert.equal(state.doc.textBetween(range.from, range.to), '/gs');
});

test('mapSlashRange and validateSlashRange refuse to delete modified or removed command text', () => {
  const base = stateWith('hello /gs');
  const original = findSlashTrigger(base);
  assert.deepEqual(original, {from: 7, to: 10, query: 'gs', text: '/gs'});

  // Stale unmapped range after peer prepends text is rejected by validateSlashRange.
  const shiftedDoc = base.apply(base.tr.insertText('peer ', 1)).doc;
  assert.equal(validateSlashRange(shiftedDoc, original), null);

  // Peer inserts text inside the command span.
  const insideTr = base.tr.insertText('X', 8);
  assert.equal(mapSlashRange(original, insideTr), null);

  // Peer deletes part of the command span.
  const partialDelTr = base.tr.delete(7, 8);
  assert.equal(mapSlashRange(original, partialDelTr), null);

  // Peer deletes the entire command span.
  const fullDelTr = base.tr.delete(7, 10);
  assert.equal(mapSlashRange(original, fullDelTr), null);
});

test('advanceTriggerSession ignores cursor moves, edits on existing text, paste, undo, and remote sync', () => {
  // Existing document containing "已存正文 /h1"
  let state = stateWith('已存正文 /h1', 1);
  let armed = null;

  // Clicking to the end of existing "/h1" must NOT activate the slash menu.
  let tr = state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 1));
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, null);

  // Backspacing or appending to pre-existing "/h1" must NOT activate it either.
  tr = state.tr.insertText('2', state.selection.from);
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, null);

  tr = state.tr.delete(state.selection.from - 1, state.selection.from);
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, null);

  // Pasting "/h1" must NOT activate.
  let fresh = stateWith('正文 ');
  tr = fresh.tr.insertText('/h1', fresh.selection.from).setMeta('paste', true);
  fresh = fresh.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findSlashTrigger(fresh)), null);

  // Remote sync inserting "/h1" must NOT activate.
  fresh = stateWith('正文 ');
  tr = fresh.tr.insertText('/h1', fresh.selection.from).setMeta('remoteSync', true);
  fresh = fresh.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findSlashTrigger(fresh)), null);

  // History undo restoring "/h1" must NOT activate.
  fresh = stateWith('正文 ');
  tr = fresh.tr.insertText('/h1', fresh.selection.from).setMeta('history$', {});
  fresh = fresh.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findSlashTrigger(fresh)), null);
});

test('advanceTriggerSession activates on local typing or explicit command and tracks edits smoothly', () => {
  // Typing "/" locally activates and stays armed while filtering, backspacing, and receiving remote edits.
  let state = stateWith('正文 ');
  let armed = null;

  let tr = state.tr.insertText('/', state.selection.from);
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, 4);

  tr = state.tr.insertText('h1', state.selection.from);
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, 4);

  // Remote collaborator prepends text before "/h1" -> anchor shifts from 4 to 9 cleanly.
  tr = state.tr.insertText('PEER ', 1).setMeta('remoteSync', true);
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, 9);

  // Moving caret outside "/h1" disarms; moving back does NOT re-arm.
  tr = state.tr.setSelection(TextSelection.create(state.doc, 1));
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, null);

  tr = state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 1));
  state = state.apply(tr);
  armed = advanceTriggerSession(armed, tr, findSlashTrigger(state));
  assert.equal(armed, null);

  // Replacing selected text with "/" activates.
  let selState = stateWith('abc def', 5);
  selState = selState.apply(selState.tr.setSelection(TextSelection.create(selState.doc, 5, 8)));
  tr = selState.tr.insertText('/');
  selState = selState.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findSlashTrigger(selState)), 5);

  // Existing "@张明" cursor click does NOT activate mention menu, while typing "@" or explicit meta DOES.
  let mentionState = stateWith('请联系 @张明', 1);
  tr = mentionState.tr.setSelection(TextSelection.create(mentionState.doc, mentionState.doc.content.size - 1));
  mentionState = mentionState.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findMentionTrigger(mentionState), 'openMention'), null);

  let freshMention = stateWith('请联系 ');
  tr = freshMention.tr.insertText('@张', freshMention.selection.from);
  freshMention = freshMention.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findMentionTrigger(freshMention), 'openMention'), 5);

  let cmdMention = stateWith('请联系 ');
  tr = cmdMention.tr.insertText('@', cmdMention.selection.from).setMeta('openMention', true);
  cmdMention = cmdMention.apply(tr);
  assert.equal(advanceTriggerSession(null, tr, findMentionTrigger(cmdMention), 'openMention'), 5);
});

test('mapInsertAnchor tracks concurrent edits before the plus-menu anchor and cancels if deleted', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('前文')]),
    schema.node('paragraph', null, []),
    schema.node('paragraph', null, [schema.text('后文')]),
  ]);
  let state = EditorState.create({doc, selection: TextSelection.create(doc, 5)});
  let anchor = 5; // inside the middle empty paragraph (pos 4..6)

  // User moves selection elsewhere (selecting '后文'): anchor stays unchanged
  const selTr = state.tr.setSelection(TextSelection.create(state.doc, 7, 9));
  state = state.apply(selTr);
  anchor = mapInsertAnchor(anchor, selTr);
  assert.equal(anchor, 5);

  // Remote peer inserts text before the anchor: anchor shifts right cleanly
  const peerTr = state.tr.insertText('新增', 1).setMeta('remoteSync', true);
  state = state.apply(peerTr);
  anchor = mapInsertAnchor(anchor, peerTr);
  assert.equal(anchor, 7);

  // Deleting the middle paragraph invalidates the anchor so async insertion cancels
  const delTr = state.tr.delete(6, 8);
  state = state.apply(delTr);
  anchor = mapInsertAnchor(anchor, delTr);
  assert.equal(anchor, null);
});
