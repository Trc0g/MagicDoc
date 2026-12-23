import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Schema} from '@tiptap/pm/model';
import {EditorState} from '@tiptap/pm/state';
import {history, undo} from '@tiptap/pm/history';
import {collab, receiveTransaction, sendableSteps} from 'prosemirror-collab';
import {mergeInline} from './conflicts.js';

const schema = new Schema({
  nodes:{doc:{content:'paragraph+'},paragraph:{content:'text*'},text:{}},
  marks:{strong:{}},
});

function concurrent(local, remote) {
  const plugin = collab({clientID:'left'});
  const doc = schema.node('doc',null,[schema.node('paragraph',null,[schema.text('0123456789')])]);
  const base = EditorState.create({doc,plugins:[plugin,history()]});
  const left = base.apply(local(base.tr));
  const other = remote(base.tr);
  const incoming = receiveTransaction(left,other.steps,other.steps.map(()=>'right'));
  const merged = mergeInline(left,plugin,sendableSteps(left).steps,other.steps,incoming);
  const state = merged ? merged.base.apply(merged.replay) : left.apply(incoming);
  // Apply the outgoing steps independently to the authoritative document.
  const pending = sendableSteps(state)?.steps || [];
  const replayed = pending.reduce((doc,step)=>step.apply(doc).doc,other.doc);
  assert(state.doc.eq(replayed));
  const ack = state.apply(receiveTransaction(state,pending,pending.map(()=>'left')));
  assert.equal(sendableSteps(ack),null);
  return ack;
}

test('deleting through a peer insertion keeps it, including after undo',()=>{
  const state = concurrent(tr=>tr.delete(3,9),tr=>tr.insertText('乙',6));
  assert.equal(state.doc.textContent,'01乙89');
  let result;
  assert(undo(state,tr=>{result=tr.doc.textContent;}));
  assert.equal(result,'01234乙56789');
});

test('replacement keeps peer text and local marks, undo removes only local text',()=>{
  const state = concurrent(tr=>tr.replaceWith(4,7,schema.text('乙',[schema.mark('strong')])),
    tr=>tr.insertText('甲',4,7));
  assert.equal(state.doc.textContent,'012甲乙6789');
  assert.equal(state.doc.nodeAt(5).marks[0].type.name,'strong');
  let result;
  assert(undo(state,tr=>{result=tr.doc.textContent;}));
  assert.equal(result,'012甲6789');
});

test('multi-step UTF-16 insert and a disjoint edit survive a covering deletion',()=>{
  const state = concurrent(tr=>tr.insertText('🙂',6).insertText('文',8).insertText('末',14),tr=>tr.delete(3,9));
  assert.equal(state.doc.textContent,'01🙂文89末');
});
