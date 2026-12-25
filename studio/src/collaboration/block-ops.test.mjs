import assert from 'node:assert/strict';
import test from 'node:test';
import {Schema} from '@tiptap/pm/model';
import {EditorState, NodeSelection, TextSelection} from '@tiptap/pm/state';
import {
  canDropBlock,
  canMoveBlockByStep,
  cloneWithoutBlockIds,
  deleteBlock,
  deleteBlockNode,
  dropBlock,
  duplicateBlock,
  findBlockPosById,
  insertBlockBelow,
  moveBlockByStep,
  resolveBlock,
  resolveBlockFromSelection,
  turnBlockInto,
} from '../../../editor/web-apps/apps/richtexteditor/block-ops.js';

const blockIdAttr = {blockId: {default: null}};

const schema = new Schema({
  nodes: {
    doc: {content: 'block+'},
    paragraph: {content: 'inline*', group: 'block', attrs: {...blockIdAttr}},
    heading: {content: 'inline*', group: 'block', attrs: {level: {default: 1}, ...blockIdAttr}},
    codeBlock: {content: 'text*', group: 'block', code: true, attrs: {language: {default: null}, ...blockIdAttr}},
    blockquote: {content: 'block+', group: 'block', attrs: {...blockIdAttr}},
    callout: {content: 'block+', group: 'block', attrs: {kind: {default: 'NOTE'}, ...blockIdAttr}},
    toggle: {content: 'toggleSummary toggleBody', group: 'block', attrs: {open: {default: true}, ...blockIdAttr}},
    toggleSummary: {content: 'inline*'},
    toggleBody: {content: 'block+'},
    bulletList: {content: 'listItem+', group: 'block', attrs: {marker: {default: null}, ...blockIdAttr}},
    orderedList: {content: 'listItem+', group: 'block', attrs: {start: {default: 1}, ...blockIdAttr}},
    listItem: {content: 'paragraph block*', attrs: {...blockIdAttr}},
    taskList: {content: 'taskItem+', group: 'block', attrs: {...blockIdAttr}},
    taskItem: {content: 'paragraph block*', attrs: {checked: {default: false}, ...blockIdAttr}},
    layoutColumns: {content: 'layoutColumn{2,3}', group: 'block', attrs: {widths: {default: null}, ...blockIdAttr}},
    layoutColumn: {content: 'block+'},
    imageBlock: {group: 'block', atom: true, attrs: {src: {default: ''}, alt: {default: ''}, width: {default: null}, align: {default: 'center'}, caption: {default: ''}, ...blockIdAttr}},
    image: {group: 'inline', inline: true, atom: true, attrs: {src: {default: ''}, alt: {default: ''}}},
    table: {content: 'tableRow+', group: 'block', attrs: {...blockIdAttr}},
    tableRow: {content: 'tableCell+'},
    tableCell: {content: 'block+'},
    text: {group: 'inline'},
  },
});

const p = (text = '', attrs = {}) => schema.node('paragraph', attrs, text ? [schema.text(text)] : []);
const h = (level, text, attrs = {}) => schema.node('heading', {level, ...attrs}, text ? [schema.text(text)] : []);
const img = (src, attrs = {}) => schema.node('imageBlock', {src, ...attrs});
const li = (text, attrs = {}) => schema.node('listItem', attrs, [p(text)]);
const ti = (text, checked = false, attrs = {}) => schema.node('taskItem', {checked, ...attrs}, [p(text)]);
const ul = (items, attrs = {}) => schema.node('bulletList', attrs, items);
const ol = (items, attrs = {}) => schema.node('orderedList', attrs, items);
const tl = (items, attrs = {}) => schema.node('taskList', attrs, items);
const col = blocks => schema.node('layoutColumn', null, blocks);
const cols = (columns, attrs = {}) => schema.node('layoutColumns', attrs, columns);
const toggle = (summary, body, attrs = {}) =>
  schema.node('toggle', {open: true, ...attrs}, [
    schema.node('toggleSummary', null, summary ? [schema.text(summary)] : []),
    schema.node('toggleBody', null, body),
  ]);
const tbl = text =>
  schema.node('table', null, [
    schema.node('tableRow', null, [schema.node('tableCell', null, [p(text)])]),
  ]);

function createState(blocks, pos = 1) {
  const doc = schema.node('doc', null, blocks);
  return EditorState.create({doc, selection: TextSelection.near(doc.resolve(pos))});
}

function topTexts(doc) {
  const out = [];
  doc.forEach(node => {
    if (node.type.name === 'layoutColumns') {
      const c = [];
      node.forEach(column => {
        const inner = [];
        column.forEach(b => inner.push(b.type.name + ':' + (b.attrs.src || b.textContent)));
        c.push(inner);
      });
      out.push({cols: c, widths: node.attrs.widths});
    } else if (node.type.name === 'imageBlock') {
      out.push('imageBlock:' + node.attrs.src);
    } else if (node.type.name === 'toggle') {
      const body = [];
      node.lastChild.forEach(b => body.push(b.type.name + ':' + b.textContent));
      out.push({toggle: node.firstChild.textContent, body});
    } else if (['bulletList', 'orderedList', 'taskList'].includes(node.type.name)) {
      const items = [];
      node.forEach(item => items.push(item.textContent));
      out.push({[node.type.name]: items});
    } else {
      out.push(node.type.name + ':' + node.textContent);
    }
  });
  return out;
}

test('resolveBlock resolves per-item for lists, whole block for table/callout, and inner blocks for toggleBody/columns', () => {
  const state = createState([
    ul([li('一'), li('二')]),
    tbl('单元格'),
    toggle('折叠头', [p('折叠正文')]),
    img('/img/1'),
  ]);

  // Inside 2nd list item
  const item2Pos = 1 + state.doc.firstChild.firstChild.nodeSize + 2;
  const bItem = resolveBlock(state.doc, item2Pos);
  assert.equal(bItem.node.type.name, 'listItem');
  assert.equal(bItem.node.textContent, '二');
  assert.equal(bItem.index, 1);

  // Inside table cell -> resolves to whole table
  const tableStart = state.doc.firstChild.nodeSize;
  const bTable = resolveBlock(state.doc, tableStart + 4);
  assert.equal(bTable.node.type.name, 'table');
  assert.equal(bTable.pos, tableStart);

  // Inside toggleSummary -> resolves to toggle; inside toggleBody -> resolves to inner paragraph
  const toggleStart = tableStart + state.doc.child(1).nodeSize;
  const bToggle = resolveBlock(state.doc, toggleStart + 2);
  assert.equal(bToggle.node.type.name, 'toggle');
  const bodyStart = toggleStart + 1 + state.doc.child(2).firstChild.nodeSize + 2;
  const bToggleInner = resolveBlock(state.doc, bodyStart);
  assert.equal(bToggleInner.node.type.name, 'paragraph');
  assert.equal(bToggleInner.node.textContent, '折叠正文');

  // NodeSelection on imageBlock
  const imgPos = toggleStart + state.doc.child(2).nodeSize;
  const imgState = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, imgPos)));
  const bImg = resolveBlockFromSelection(imgState);
  assert.equal(bImg.node.type.name, 'imageBlock');
  assert.equal(bImg.pos, imgPos);
});

test('duplicateBlock strips blockId recursively while move preserves blockId', () => {
  const state = createState([
    toggle('标题', [p('内部', {blockId: 'b_inner123'})], {blockId: 'b_outer123'}),
    p('尾巴', {blockId: 'b_tail456'}),
  ]);
  const trDup = duplicateBlock(state, 0);
  assert.ok(trDup);
  const afterDup = state.apply(trDup);
  assert.equal(afterDup.doc.childCount, 3);
  assert.equal(afterDup.doc.child(0).attrs.blockId, 'b_outer123');
  assert.equal(afterDup.doc.child(1).attrs.blockId, null);
  assert.equal(afterDup.doc.child(1).lastChild.firstChild.attrs.blockId, null);

  // Move preserves blockId
  const trMove = moveBlockByStep(state, 0, 1);
  assert.ok(trMove);
  const afterMove = state.apply(trMove);
  assert.equal(findBlockPosById(afterMove.doc, 'b_outer123'), afterMove.doc.child(0).nodeSize);
  assert.equal(afterMove.doc.child(1).attrs.blockId, 'b_outer123');
});

test('moveBlockByStep reorders blocks and list items across boundaries', () => {
  let state = createState([p('A'), tl([ti('T1'), ti('T2')]), p('B')]);
  const listStart = state.doc.child(0).nodeSize;
  const t2Pos = listStart + 1 + state.doc.child(1).firstChild.nodeSize;

  assert.equal(canMoveBlockByStep(state.doc, 0, -1), false);
  assert.equal(canMoveBlockByStep(state.doc, 0, 1), true);

  // Move T2 up within taskList -> [A, taskList(T2, T1), B]
  state = state.apply(moveBlockByStep(state, t2Pos + 2, -1));
  assert.deepEqual(topTexts(state.doc), ['paragraph:A', {taskList: ['T2', 'T1']}, 'paragraph:B']);

  // Move T2 (now at index 0) up past A -> [taskList(T2), A, taskList(T1), B]
  const t2NewPos = state.doc.child(0).nodeSize + 1;
  state = state.apply(moveBlockByStep(state, t2NewPos + 2, -1));
  assert.deepEqual(topTexts(state.doc), [{taskList: ['T2']}, 'paragraph:A', {taskList: ['T1']}, 'paragraph:B']);

  // Move solo taskList(T2) down past A -> merges into taskList(T1) -> [A, taskList(T2, T1), B]
  state = state.apply(moveBlockByStep(state, 2, 1));
  assert.deepEqual(topTexts(state.doc), ['paragraph:A', {taskList: ['T2', 'T1']}, 'paragraph:B']);
});

test('dropBlock creates 2 columns, extends to 3, rejects 4th, reorders columns, and auto-unwraps on drag-out', () => {
  let state = createState([p('A'), p('B'), p('C'), p('D')]);
  const posB = state.doc.child(0).nodeSize;

  // Drag A to left of B -> [cols([A], [B]), C, D]
  state = state.apply(dropBlock(state, 0, posB, 'left'));
  assert.deepEqual(topTexts(state.doc), [
    {cols: [['paragraph:A'], ['paragraph:B']], widths: null},
    'paragraph:C',
    'paragraph:D',
  ]);

  // Drag C to right of Col 1 (B) -> [cols([A], [B], [C]), D]
  const colsNode = state.doc.child(0);
  const col1BlockPos = 1 + colsNode.child(0).nodeSize + 1;
  const posC = colsNode.nodeSize;
  state = state.apply(dropBlock(state, posC, col1BlockPos, 'right'));
  assert.deepEqual(topTexts(state.doc), [
    {cols: [['paragraph:A'], ['paragraph:B'], ['paragraph:C']], widths: null},
    'paragraph:D',
  ]);

  // Reject 4th column from outside
  const posD = state.doc.child(0).nodeSize;
  const col2BlockPos = 1 + state.doc.child(0).child(0).nodeSize + state.doc.child(0).child(1).nodeSize + 1;
  assert.equal(canDropBlock(state.doc, posD, col2BlockPos, 'right'), false);

  // Reorder column 0 (A) to right of column 2 (C) inside 3-column layout
  state = state.apply(dropBlock(state, 2, col2BlockPos, 'right'));
  assert.deepEqual(topTexts(state.doc), [
    {cols: [['paragraph:B'], ['paragraph:C'], ['paragraph:A']], widths: null},
    'paragraph:D',
  ]);

  // Drag out A from 3-column layout after D -> collapses to 2-column [B, C], D, A
  const col2Pos = 1 + state.doc.child(0).child(0).nodeSize + state.doc.child(0).child(1).nodeSize + 1;
  const dPos = state.doc.child(0).nodeSize;
  state = state.apply(dropBlock(state, col2Pos, dPos, 'after'));
  assert.deepEqual(topTexts(state.doc), [
    {cols: [['paragraph:B'], ['paragraph:C']], widths: null},
    'paragraph:D',
    'paragraph:A',
  ]);

  // Drag B vertically after C (inside sibling column) -> unwraps 2-column cleanly to [C, B, D, A]
  const bPos = 2;
  const cPos = 1 + state.doc.child(0).child(0).nodeSize + 1;
  state = state.apply(dropBlock(state, bPos, cPos, 'after'));
  assert.deepEqual(topTexts(state.doc), ['paragraph:C', 'paragraph:B', 'paragraph:D', 'paragraph:A']);
});

test('dropBlock supports imageBlock into columns and list item splitting/merging', () => {
  let state = createState([img('/img/a'), ul([li('1'), li('2'), li('3')])]);
  const listStart = state.doc.child(0).nodeSize;
  const item2Pos = listStart + 1 + state.doc.child(1).child(0).nodeSize;

  // Drop imageBlock right after list item 1 (splits list cleanly)
  state = state.apply(dropBlock(state, 0, item2Pos, 'before'));
  assert.deepEqual(topTexts(state.doc), [
    {bulletList: ['1']},
    'imageBlock:/img/a',
    {bulletList: ['2', '3']},
  ]);

  // Drag imageBlock to right of second bulletList -> puts whole list + image in 2 columns
  const imgPos = state.doc.child(0).nodeSize;
  const list2ItemPos = imgPos + state.doc.child(1).nodeSize + 1;
  state = state.apply(dropBlock(state, imgPos, list2ItemPos, 'right'));
  assert.deepEqual(topTexts(state.doc), [
    {bulletList: ['1']},
    {cols: [['bulletList:23'], ['imageBlock:/img/a']], widths: null},
  ]);
});

test('deleteBlock auto-unwraps 2-column layout and keeps doc valid when deleting sole block', () => {
  let state = createState([cols([col([p('左')]), col([p('右')])])]);
  state = state.apply(deleteBlock(state, 2));
  assert.deepEqual(topTexts(state.doc), ['paragraph:右']);

  // Deleting sole remaining block replaces with empty paragraph
  state = state.apply(deleteBlock(state, 0));
  assert.deepEqual(topTexts(state.doc), ['paragraph:']);
});

test('insertBlockBelow reuses empty paragraph, inserts below non-empty block, and splits mid-list without typing slash', () => {
  const emptyState = createState([p('')]);
  const rEmpty = insertBlockBelow(emptyState, 0);
  assert.deepEqual(rEmpty.tr.getMeta('openInsertMenu'), {anchor: 1});
  assert.deepEqual(topTexts(emptyState.apply(rEmpty.tr).doc), ['paragraph:']);

  const listState = createState([ol([li('第一'), li('第二')])]);
  const rMid = insertBlockBelow(listState, 2);
  assert.equal(typeof rMid.tr.getMeta('openInsertMenu')?.anchor, 'number');
  const afterMid = listState.apply(rMid.tr);
  assert.deepEqual(topTexts(afterMid.doc), [{orderedList: ['第一']}, 'paragraph:', {orderedList: ['第二']}]);
});

test('turnBlockInto converts across paragraph, heading, toggle, callout, list, and codeBlock preserving blockId', () => {
  let state = createState([p('重点内容', {blockId: 'b_keep1'})]);
  state = state.apply(turnBlockInto(state, 0, 'heading', {level: 2}));
  assert.equal(state.doc.child(0).type.name, 'heading');
  assert.equal(state.doc.child(0).attrs.level, 2);
  assert.equal(state.doc.child(0).attrs.blockId, 'b_keep1');

  state = state.apply(turnBlockInto(state, 0, 'toggle'));
  assert.deepEqual(topTexts(state.doc), [{toggle: '重点内容', body: ['paragraph:']}]);
  assert.equal(state.doc.child(0).attrs.blockId, 'b_keep1');

  state = state.apply(turnBlockInto(state, 0, 'callout'));
  assert.equal(state.doc.child(0).type.name, 'callout');
  assert.equal(state.doc.child(0).textContent, '重点内容');
  assert.equal(state.doc.child(0).attrs.blockId, 'b_keep1');

  state = state.apply(turnBlockInto(state, 0, 'taskList'));
  assert.deepEqual(topTexts(state.doc), [{taskList: ['重点内容']}]);
  assert.equal(state.doc.child(0).firstChild.attrs.blockId, 'b_keep1');

  state = state.apply(turnBlockInto(state, 2, 'codeBlock'));
  assert.equal(state.doc.child(0).type.name, 'codeBlock');
  assert.equal(state.doc.child(0).textContent, '重点内容');
  assert.equal(state.doc.child(0).attrs.blockId, 'b_keep1');

  state = state.apply(turnBlockInto(state, 0, 'paragraph'));
  assert.deepEqual(topTexts(state.doc), ['paragraph:重点内容']);
  assert.equal(state.doc.child(0).attrs.blockId, 'b_keep1');
});

test('cloneWithoutBlockIds shares unmodified subtrees and clears nested IDs', () => {
  const plain = p('hello');
  assert.equal(cloneWithoutBlockIds(plain), plain);
  const withId = toggle('T', [p('B', {blockId: 'b_1'})], {blockId: 'b_0'});
  const cloned = cloneWithoutBlockIds(withId);
  assert.equal(cloned.attrs.blockId, null);
  assert.equal(cloned.lastChild.firstChild.attrs.blockId, null);
});

test('moveBlockByStep and duplicateBlock keep NodeSelection on atom imageBlock for repeated moves', () => {
  let state = createState([img('/img/1'), p('一'), p('二')]);
  state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)));

  // Move down twice in a row using resolveBlockFromSelection each time
  state = state.apply(moveBlockByStep(state, resolveBlockFromSelection(state).pos, 1));
  assert.deepEqual(topTexts(state.doc), ['paragraph:一', 'imageBlock:/img/1', 'paragraph:二']);
  assert.equal(state.selection.node?.type.name, 'imageBlock');

  state = state.apply(moveBlockByStep(state, resolveBlockFromSelection(state).pos, 1));
  assert.deepEqual(topTexts(state.doc), ['paragraph:一', 'paragraph:二', 'imageBlock:/img/1']);
  assert.equal(state.selection.node?.type.name, 'imageBlock');

  // Duplicate imageBlock selects the newly duplicated imageBlock
  state = state.apply(duplicateBlock(state, resolveBlockFromSelection(state).pos));
  assert.deepEqual(topTexts(state.doc), ['paragraph:一', 'paragraph:二', 'imageBlock:/img/1', 'imageBlock:/img/1']);
  assert.equal(state.selection.node?.type.name, 'imageBlock');
  assert.equal(state.selection.from, state.doc.content.size - 1);
});

test('turnBlockInto codeBlock preserves non-text blocks and inline images instead of dropping them', () => {
  const state = createState([
    toggle('折叠标题', [p('折叠正文'), img('/img/pic1'), tbl('表内容')], {blockId: 'b_tog1'}),
  ]);
  const tr = turnBlockInto(state, 0, 'codeBlock');
  assert.ok(tr);
  const next = state.apply(tr);
  assert.equal(next.doc.childCount, 3);
  assert.equal(next.doc.child(0).type.name, 'codeBlock');
  assert.equal(next.doc.child(0).textContent, '折叠标题\n折叠正文');
  assert.equal(next.doc.child(0).attrs.blockId, 'b_tog1');
  assert.equal(next.doc.child(1).type.name, 'imageBlock');
  assert.equal(next.doc.child(1).attrs.src, '/img/pic1');
  assert.equal(next.doc.child(2).type.name, 'table');

  // Paragraph with mixed text + inline image also keeps the inline image below codeBlock
  const inlineImgPara = schema.node('paragraph', null, [
    schema.text('说明文字'),
    schema.node('image', {src: '/img/inline'}),
  ]);
  const pState = createState([inlineImgPara]);
  const pNext = pState.apply(turnBlockInto(pState, 0, 'codeBlock'));
  assert.equal(pNext.doc.childCount, 2);
  assert.equal(pNext.doc.child(0).type.name, 'codeBlock');
  assert.equal(pNext.doc.child(0).textContent, '说明文字');
  assert.equal(pNext.doc.child(1).firstChild.type.name, 'image');
  assert.equal(pNext.doc.child(1).firstChild.attrs.src, '/img/inline');
});

test('nested list boundary items cannot escape past parent listItem first paragraph while siblings still reorder', () => {
  const nested = ul([
    schema.node('listItem', null, [
      p('父项'),
      ul([li('子项1'), li('子项2')]),
    ]),
  ]);
  let state = createState([nested]);
  const parentItem = state.doc.firstChild.firstChild;
  const subListPos = 1 + 1 + parentItem.firstChild.nodeSize;
  const child1Pos = subListPos + 1;
  const child2Pos = child1Pos + parentItem.child(1).firstChild.nodeSize;

  // First nested item cannot move up across parent paragraph; last nested item cannot move down out of sub-list
  assert.equal(canMoveBlockByStep(state.doc, child1Pos + 2, -1), false);
  assert.equal(moveBlockByStep(state, child1Pos + 2, -1), null);
  assert.equal(canMoveBlockByStep(state.doc, child2Pos + 2, 1), false);
  assert.equal(moveBlockByStep(state, child2Pos + 2, 1), null);

  // Parent item remains intact with zero injected empty paragraphs
  assert.equal(state.doc.firstChild.firstChild.firstChild.textContent, '父项');

  // Sibling items inside the nested list still reorder cleanly
  assert.equal(canMoveBlockByStep(state.doc, child2Pos + 2, -1), true);
  state = state.apply(moveBlockByStep(state, child2Pos + 2, -1));
  const subList = state.doc.firstChild.firstChild.child(1);
  assert.equal(state.doc.firstChild.firstChild.firstChild.textContent, '父项');
  assert.equal(subList.child(0).textContent, '子项2');
  assert.equal(subList.child(1).textContent, '子项1');
});

test('deleteBlockNode deletes only imageBlock inside table cells, callouts, and list items without removing enclosing containers', () => {
  // Repro: image in cell 1, text in cell 2 -> deleting image keeps table and cell 2 intact
  const twoCellTable = schema.node('table', null, [
    schema.node('tableRow', null, [
      schema.node('tableCell', null, [img('/img/in-cell')]),
      schema.node('tableCell', null, [p('保留文字')]),
    ]),
  ]);
  let state = createState([twoCellTable]);
  // Positions: table=0, row=1, cell0=2, imageBlock=3
  assert.equal(state.doc.nodeAt(3)?.type.name, 'imageBlock');
  const tr1 = deleteBlockNode(state, 3);
  assert.ok(tr1);
  state = state.apply(tr1);
  assert.equal(state.doc.childCount, 1);
  assert.equal(state.doc.firstChild.type.name, 'table');
  const row = state.doc.firstChild.firstChild;
  assert.equal(row.childCount, 2);
  assert.equal(row.child(0).childCount, 1);
  assert.equal(row.child(0).firstChild.type.name, 'paragraph');
  assert.equal(row.child(0).textContent, '');
  assert.equal(row.child(1).textContent, '保留文字');
  assert.equal(state.selection.$from.node(-1).type.name, 'tableCell');

  // Table cell containing sibling text + imageBlock deletes only the imageBlock
  const mixedCellTable = schema.node('table', null, [
    schema.node('tableRow', null, [
      schema.node('tableCell', null, [img('/img/first'), p('同格后文')]),
      schema.node('tableCell', null, [p('邻格内容')]),
    ]),
  ]);
  let mixedState = createState([mixedCellTable]);
  assert.equal(mixedState.doc.nodeAt(3)?.type.name, 'imageBlock');
  mixedState = mixedState.apply(deleteBlockNode(mixedState, 3));
  const mixedRow = mixedState.doc.firstChild.firstChild;
  assert.equal(mixedRow.child(0).childCount, 1);
  assert.equal(mixedRow.child(0).textContent, '同格后文');
  assert.equal(mixedRow.child(1).textContent, '邻格内容');
  assert.equal(mixedState.selection.$from.parent.textContent, '同格后文');

  // Callout (both mixed and sole-image) and listItem preserve container and sibling text
  const calloutNode = schema.node('callout', {kind: 'NOTE'}, [p('高亮文字'), img('/img/in-callout')]);
  const soleCalloutNode = schema.node('callout', {kind: 'TIP'}, [img('/img/sole-callout')]);
  const listNode = ul([schema.node('listItem', null, [p('列表文字'), img('/img/in-list')])]);
  let containerState = createState([calloutNode, soleCalloutNode, listNode]);
  let calloutImgPos = null;
  containerState.doc.descendants((node, pos) => {
    if (node.type.name === 'imageBlock' && node.attrs.src === '/img/in-callout') calloutImgPos = pos;
  });
  containerState = containerState.apply(deleteBlockNode(containerState, calloutImgPos));
  assert.equal(containerState.doc.child(0).type.name, 'callout');
  assert.equal(containerState.doc.child(0).textContent, '高亮文字');

  let soleCalloutImgPos = null;
  containerState.doc.descendants((node, pos) => {
    if (node.type.name === 'imageBlock' && node.attrs.src === '/img/sole-callout') soleCalloutImgPos = pos;
  });
  containerState = containerState.apply(deleteBlockNode(containerState, soleCalloutImgPos));
  assert.equal(containerState.doc.child(1).type.name, 'callout');
  assert.equal(containerState.doc.child(1).firstChild.type.name, 'paragraph');

  let listImgPos = null;
  containerState.doc.descendants((node, pos) => {
    if (node.type.name === 'imageBlock' && node.attrs.src === '/img/in-list') listImgPos = pos;
  });
  containerState = containerState.apply(deleteBlockNode(containerState, listImgPos));
  assert.equal(containerState.doc.child(2).type.name, 'bulletList');
  assert.equal(containerState.doc.child(2).firstChild.textContent, '列表文字');

  // Sole imageBlock in a 2-column layoutColumn still unwraps cleanly
  let colState = createState([cols([col([img('/img/in-col')]), col([p('右栏保留')])])]);
  let colImgPos = null;
  colState.doc.descendants((node, pos) => {
    if (node.type.name === 'imageBlock') colImgPos = pos;
  });
  colState = colState.apply(deleteBlockNode(colState, colImgPos));
  assert.deepEqual(topTexts(colState.doc), ['paragraph:右栏保留']);
});
