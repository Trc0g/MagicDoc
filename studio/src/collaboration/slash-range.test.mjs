import assert from 'node:assert/strict';
import test from 'node:test';
import {Schema} from '@tiptap/pm/model';
import {EditorState, TextSelection} from '@tiptap/pm/state';
import {findSlashTrigger, mapSlashRange, validateSlashRange} from '../../../editor/web-apps/apps/richtexteditor/slash-range.js';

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
