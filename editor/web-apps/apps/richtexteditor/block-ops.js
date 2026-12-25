// Pure ProseMirror block resolution and atomic block operations.
// Zero React/Tiptap imports so Node unit tests can import this module directly.

export const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
export const LIST_ITEM_TYPES = new Set(['listItem', 'taskItem']);
export const ATOMIC_CONTAINERS = new Set(['table', 'callout', 'blockquote']);

export const BLOCK_ID_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'listItem',
  'taskItem',
  'blockquote',
  'callout',
  'codeBlock',
  'table',
  'fileCard',
  'imageBlock',
  'toggle',
  'layoutColumns',
  'horizontalRule',
  'pageDivider',
  'contents',
];

export const TURN_INTO_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'taskItem',
  'blockquote',
  'callout',
  'toggle',
  'codeBlock',
]);

export function generateBlockId() {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let out = 'b_';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) {
    const bytes = new Uint8Array(10);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }
  for (let i = 0; i < 10; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

function nearSelection(state, doc, pos, bias = 1) {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  return state.selection.constructor.near(doc.resolve(clamped), bias);
}

function selectAtBlock(state, doc, blockPos, caretOffset = 1) {
  const clamped = Math.max(0, Math.min(blockPos, doc.content.size));
  const node = doc.nodeAt(clamped);
  if (node && node.isAtom) {
    return nearSelection(state, doc, clamped, 1);
  }
  return nearSelection(state, doc, clamped + Math.max(1, caretOffset), 1);
}

export function cloneWithoutBlockIds(node) {
  if (!node) return node;
  const attrs = node.attrs && 'blockId' in node.attrs && node.attrs.blockId != null
    ? {...node.attrs, blockId: null}
    : node.attrs;
  if (!node.content || node.content.size === 0) {
    return attrs === node.attrs ? node : node.type.create(attrs, null, node.marks);
  }
  const children = [];
  let changed = attrs !== node.attrs;
  node.content.forEach(child => {
    const next = cloneWithoutBlockIds(child);
    if (next !== child) changed = true;
    children.push(next);
  });
  return changed ? node.type.create(attrs, children, node.marks) : node;
}

export function findBlockPosById(doc, blockId) {
  if (!doc || !blockId) return null;
  let found = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.attrs?.blockId === blockId) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}

function buildDescriptor(doc, $pos, depth, directNode, directPos) {
  const isDirect = directNode != null;
  const node = isDirect ? directNode : $pos.node(depth);
  const pos = isDirect ? directPos : $pos.before(depth);
  const end = pos + node.nodeSize;
  const parentDepth = isDirect ? $pos.depth : depth - 1;
  const parent = $pos.node(parentDepth);
  const parentStart = parentDepth === 0 ? 0 : $pos.start(parentDepth);
  const parentBefore = parentDepth === 0 ? -1 : $pos.before(parentDepth);
  const index = isDirect ? $pos.index(parentDepth) : $pos.index(depth - 1);

  let inColumn = null;
  for (let d = parentDepth; d >= 1; d--) {
    const ancestor = $pos.node(d);
    if (ancestor.type.name === 'layoutColumn' && d >= 2 && $pos.node(d - 1).type.name === 'layoutColumns') {
      inColumn = {
        colsPos: $pos.before(d - 1),
        colsNode: $pos.node(d - 1),
        colsDepth: d - 1,
        colPos: $pos.before(d),
        colNode: ancestor,
        colDepth: d,
        colIndex: $pos.index(d - 1),
      };
      break;
    }
  }

  let inList = null;
  if (LIST_TYPES.has(parent.type.name)) {
    inList = {
      listPos: parentBefore,
      listNode: parent,
      listDepth: parentDepth,
      listParent: $pos.node(parentDepth - 1),
      listParentStart: parentDepth - 1 === 0 ? 0 : $pos.start(parentDepth - 1),
      listParentBefore: parentDepth - 1 === 0 ? -1 : $pos.before(parentDepth - 1),
      listIndex: $pos.index(parentDepth - 1),
    };
  }

  return {
    pos,
    end,
    node,
    depth: isDirect ? parentDepth + 1 : depth,
    parent,
    parentDepth,
    parentStart,
    parentBefore,
    index,
    inColumn,
    inList,
  };
}

function isBlockContainer(name) {
  return name === 'doc' || name === 'layoutColumn' || name === 'toggleBody' || LIST_TYPES.has(name);
}

// Resolve a document position (interior caret or boundary node position) to
// the owning handleable/draggable block descriptor.
export function resolveBlock(doc, rawPos) {
  if (!doc || rawPos == null) return null;
  const pos = Math.max(0, Math.min(rawPos, doc.content.size));
  const $pos = doc.resolve(pos);

  // Exact node boundary inside a block container (e.g., NodeSelection or DOM start pos).
  const after = $pos.nodeAfter;
  if (after && !after.isText && isBlockContainer($pos.parent.type.name)) {
    if (LIST_TYPES.has(after.type.name) && after.childCount > 0) {
      return resolveBlock(doc, pos + 1);
    }
    return buildDescriptor(doc, $pos, $pos.depth + 1, after, pos);
  }

  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d);
    const name = node.type.name;

    if (ATOMIC_CONTAINERS.has(name)) {
      return buildDescriptor(doc, $pos, d);
    }
    if (name === 'layoutColumns') {
      if ($pos.depth >= d + 2 && $pos.node(d + 1).type.name === 'layoutColumn') continue;
      return buildDescriptor(doc, $pos, d);
    }
    if (name === 'layoutColumn') {
      if ($pos.depth >= d + 1) continue;
      return buildDescriptor(doc, $pos, d - 1);
    }
    if (name === 'toggle') {
      if ($pos.depth >= d + 2 && $pos.node(d + 1).type.name === 'toggleBody') continue;
      return buildDescriptor(doc, $pos, d);
    }
    if (name === 'toggleBody') {
      if ($pos.depth >= d + 1) continue;
      return buildDescriptor(doc, $pos, d - 1);
    }
    if (LIST_TYPES.has(name)) {
      if ($pos.depth >= d + 1 && LIST_ITEM_TYPES.has($pos.node(d + 1).type.name)) continue;
      return buildDescriptor(doc, $pos, d);
    }
    if (LIST_ITEM_TYPES.has(name)) {
      if ($pos.depth >= d + 2 && LIST_TYPES.has($pos.node(d + 1).type.name) && LIST_ITEM_TYPES.has($pos.node(d + 2).type.name)) {
        continue;
      }
      return buildDescriptor(doc, $pos, d);
    }
    return buildDescriptor(doc, $pos, d);
  }

  return null;
}

export function resolveBlockFromSelection(state) {
  if (!state) return null;
  const {selection, doc} = state;
  if (selection.node) {
    return resolveBlock(doc, selection.from);
  }
  return resolveBlock(doc, selection.$from.pos);
}

function normalizeColumnWidths(widths, removedIndex, nextCount) {
  if (!Array.isArray(widths) || widths.length !== nextCount + 1) return null;
  const kept = widths.filter((_, i) => i !== removedIndex);
  const sum = kept.reduce((acc, w) => acc + (Number(w) || 0), 0);
  if (sum <= 0) return null;
  return kept.map(w => Math.round(((Number(w) || 0) / sum) * 1000) / 10);
}

function childOffset(parent, index) {
  let offset = 0;
  for (let i = 0; i < index; i++) offset += parent.child(i).nodeSize;
  return offset;
}

function removeBlockInTr(tr, doc, block) {
  // Single-item list: remove the wrapping list block instead.
  if (block.inList && block.parent.childCount === 1) {
    const listBlock = resolveOuterContainer(doc, block.inList.listPos);
    if (listBlock) return removeBlockInTr(tr, doc, listBlock);
  }

  // Sole block in a layoutColumn: collapse or unwrap layoutColumns.
  if (block.parent.type.name === 'layoutColumn' && block.parent.childCount === 1 && block.inColumn) {
    const {colsPos, colsNode, colPos, colNode, colIndex} = block.inColumn;
    if (colsNode.childCount === 2) {
      const otherIndex = colIndex === 0 ? 1 : 0;
      const otherCol = colsNode.child(otherIndex);
      const otherColPos = colsPos + 1 + childOffset(colsNode, otherIndex);
      const otherColContentStart = otherColPos + 1;
      const otherColEnd = otherColPos + otherCol.nodeSize;
      tr.replaceWith(colsPos, colsPos + colsNode.nodeSize, otherCol.content);
      return {
        unwrapped: {colsPos, otherColPos, otherColContentStart, otherColEnd},
        fallbackPos: colsPos + 1,
      };
    }
    if (colsNode.childCount === 3) {
      const nextWidths = normalizeColumnWidths(colsNode.attrs.widths, colIndex, 2);
      tr.delete(colPos, colPos + colNode.nodeSize);
      tr.setNodeMarkup(colsPos, undefined, {...colsNode.attrs, widths: nextWidths});
      return {fallbackPos: colsPos + 2};
    }
  }

  // Sole block in a block+ container (doc, toggleBody, tableCell, tableHeader,
  // callout, blockquote, etc.): replace with empty paragraph so container stays intact and valid.
  if (block.parent.childCount === 1) {
    const paragraph = doc.type.schema.nodes.paragraph;
    if (paragraph && block.parent.canReplaceWith(0, 1, paragraph)) {
      tr.replaceWith(block.pos, block.end, paragraph.create());
      return {fallbackPos: block.pos + 1, fallbackBias: 1};
    }
  }

  tr.delete(block.pos, block.end);
  return {
    fallbackPos: Math.max(1, block.pos),
    fallbackBias: block.index === 0 ? 1 : -1,
  };
}

// Resolve a specific node start pos (including list wrappers) without descending into list items.
function resolveOuterContainer(doc, nodePos) {
  if (nodePos < 0 || nodePos >= doc.content.size) return null;
  const $pos = doc.resolve(nodePos);
  const node = $pos.nodeAfter;
  if (!node) return null;
  return buildDescriptor(doc, $pos, $pos.depth + 1, node, nodePos);
}

function mapPosAfterRemoval(pos, tr, info) {
  if (info?.unwrapped) {
    const {colsPos, otherColContentStart, otherColEnd} = info.unwrapped;
    if (pos >= otherColContentStart && pos <= otherColEnd - 1) {
      return colsPos + (pos - otherColContentStart);
    }
  }
  return tr.mapping.map(pos, 1);
}

export function deleteBlock(state, blockPos) {
  const block = resolveBlock(state.doc, blockPos);
  if (!block) return null;
  const tr = state.tr;
  const info = removeBlockInTr(tr, state.doc, block);
  if (!tr.docChanged) return null;
  tr.setSelection(nearSelection(state, tr.doc, info.fallbackPos, info.fallbackBias ?? -1));
  return tr.scrollIntoView();
}

// Delete the exact block node at `nodePos` without walking up to an enclosing
// atomic container (table, callout, blockquote, listItem). Keeps parent block+
// containers intact/valid and unwraps empty layoutColumns when sole column block.
export function deleteBlockNode(state, nodePos) {
  const block = resolveOuterContainer(state.doc, nodePos);
  if (!block || !block.node.isBlock) return null;
  const tr = state.tr;
  const info = removeBlockInTr(tr, state.doc, block);
  if (!tr.docChanged) return null;
  tr.setSelection(nearSelection(state, tr.doc, info.fallbackPos, info.fallbackBias ?? -1));
  return tr.scrollIntoView();
}

export function duplicateBlock(state, blockPos) {
  const block = resolveBlock(state.doc, blockPos);
  if (!block) return null;
  const clone = cloneWithoutBlockIds(block.node);
  const insertAt = block.end;
  const tr = state.tr.insert(insertAt, clone);
  tr.setSelection(selectAtBlock(state, tr.doc, insertAt, 1));
  return tr.scrollIntoView();
}

// Wrap a list item into a 1-item list of its parent list type when moving into a non-list container.
function standaloneNodeForBlock(schema, block) {
  if (block.inList) {
    const listType = block.inList.listNode.type;
    const listAttrs = {...block.inList.listNode.attrs};
    if ('blockId' in listAttrs) listAttrs.blockId = null;
    return listType.create(listAttrs, [block.node]);
  }
  return block.node;
}

// Adapt a list item between bullet/ordered listItem and taskList taskItem if needed.
function adaptNodeForList(schema, node, targetListType) {
  const wantTask = targetListType.name === 'taskList';
  if (wantTask && node.type.name === 'taskItem') return node;
  if (!wantTask && node.type.name === 'listItem') return node;
  if (wantTask && node.type.name === 'listItem') {
    const itemType = schema.nodes.taskItem;
    if (!itemType) return null;
    return itemType.create({checked: false, ...(node.attrs?.blockId ? {blockId: node.attrs.blockId} : {})}, node.content);
  }
  if (!wantTask && node.type.name === 'taskItem') {
    const itemType = schema.nodes.listItem;
    if (!itemType) return null;
    return itemType.create(node.attrs?.blockId ? {blockId: node.attrs.blockId} : null, node.content);
  }
  return null;
}

export function canMoveBlockByStep(doc, blockPos, direction) {
  const block = resolveBlock(doc, blockPos);
  if (!block) return false;
  if (direction < 0) {
    if (block.index > 0) return true;
    if (block.inList && !LIST_ITEM_TYPES.has(block.inList.listParent.type.name)) {
      return block.inList.listIndex > 0;
    }
    return false;
  }
  if (direction > 0) {
    if (block.index < block.parent.childCount - 1) return true;
    if (block.inList && !LIST_ITEM_TYPES.has(block.inList.listParent.type.name)) {
      return block.inList.listIndex < block.inList.listParent.childCount - 1;
    }
    return false;
  }
  return false;
}

export function moveBlockByStep(state, blockPos, direction) {
  const block = resolveBlock(state.doc, blockPos);
  if (!block || !canMoveBlockByStep(state.doc, blockPos, direction)) return null;

  const caretOffset = Math.max(0, Math.min(state.selection.from - block.pos, block.node.nodeSize));

  // Moving within the same parent container (swap with prev or next sibling).
  if ((direction < 0 && block.index > 0) || (direction > 0 && block.index < block.parent.childCount - 1)) {
    const targetIndex = block.index + (direction < 0 ? -1 : 1);
    const targetPos = block.parentStart + childOffset(block.parent, targetIndex);
    const targetNode = block.parent.child(targetIndex);
    const tr = state.tr;
    let newBlockPos;
    if (direction < 0) {
      tr.delete(block.pos, block.end);
      tr.insert(targetPos, block.node);
      newBlockPos = targetPos;
    } else {
      const insertAfter = targetPos + targetNode.nodeSize;
      tr.insert(insertAfter, block.node);
      tr.delete(block.pos, block.end);
      newBlockPos = insertAfter - block.node.nodeSize;
    }
    tr.setSelection(selectAtBlock(state, tr.doc, newBlockPos, caretOffset));
    return tr.scrollIntoView();
  }

  // At boundary of a list: move across sibling of the wrapping list (never escape a nested list into its parent listItem).
  if (block.inList) {
    const {listPos, listNode, listParent, listParentStart, listIndex} = block.inList;
    if (LIST_ITEM_TYPES.has(listParent.type.name)) return null;
    const siblingIndex = listIndex + (direction < 0 ? -1 : 1);
    if (siblingIndex < 0 || siblingIndex >= listParent.childCount) return null;
    const siblingPos = listParentStart + childOffset(listParent, siblingIndex);
    const siblingNode = listParent.child(siblingIndex);

    // Solo item in list -> move the entire 1-item list past its sibling (or merge into adjacent same-type list).
    if (listNode.childCount === 1) {
      const tr = state.tr;
      const farIndex = siblingIndex + (direction < 0 ? -1 : 1);
      const farNode = farIndex >= 0 && farIndex < listParent.childCount ? listParent.child(farIndex) : null;
      let newPos;
      if (siblingNode.type === listNode.type) {
        const item = block.node;
        const insertInSibling = direction < 0 ? siblingPos + siblingNode.nodeSize - 1 : siblingPos + 1;
        if (direction < 0) {
          tr.delete(listPos, listPos + listNode.nodeSize);
          tr.insert(insertInSibling, item);
          newPos = insertInSibling;
        } else {
          tr.insert(insertInSibling, item);
          tr.delete(listPos, listPos + listNode.nodeSize);
          newPos = insertInSibling - listNode.nodeSize;
        }
      } else if (farNode && farNode.type === listNode.type) {
        const farPos = listParentStart + childOffset(listParent, farIndex);
        const insertInFar = direction < 0 ? farPos + farNode.nodeSize - 1 : farPos + 1;
        if (direction < 0) {
          tr.delete(listPos, listPos + listNode.nodeSize);
          tr.insert(insertInFar, block.node);
          newPos = insertInFar;
        } else {
          tr.insert(insertInFar, block.node);
          tr.delete(listPos, listPos + listNode.nodeSize);
          newPos = insertInFar - listNode.nodeSize;
        }
      } else if (direction < 0) {
        tr.delete(listPos, listPos + listNode.nodeSize);
        tr.insert(siblingPos, listNode);
        newPos = siblingPos + 1;
      } else {
        const afterSibling = siblingPos + siblingNode.nodeSize;
        tr.insert(afterSibling, listNode);
        tr.delete(listPos, listPos + listNode.nodeSize);
        newPos = afterSibling - listNode.nodeSize + 1;
      }
      tr.setSelection(nearSelection(state, tr.doc, newPos + Math.max(1, caretOffset), 1));
      return tr.scrollIntoView();
    }

    // Multi-item list boundary -> extract this item past the adjacent sibling.
    const wrapped = standaloneNodeForBlock(state.schema, block);
    const tr = state.tr;
    let newPos;
    if (siblingNode.type === listNode.type) {
      const insertInSibling = direction < 0 ? siblingPos + siblingNode.nodeSize - 1 : siblingPos + 1;
      if (direction < 0) {
        tr.delete(block.pos, block.end);
        tr.insert(insertInSibling, block.node);
        newPos = insertInSibling;
      } else {
        tr.insert(insertInSibling, block.node);
        tr.delete(block.pos, block.end);
        newPos = insertInSibling - block.node.nodeSize;
      }
    } else if (direction < 0) {
      tr.delete(block.pos, block.end);
      tr.insert(siblingPos, wrapped);
      newPos = siblingPos + 1;
    } else {
      const afterSibling = siblingPos + siblingNode.nodeSize;
      tr.insert(afterSibling, wrapped);
      tr.delete(block.pos, block.end);
      newPos = afterSibling - block.node.nodeSize + 1;
    }
    tr.setSelection(nearSelection(state, tr.doc, newPos + Math.max(1, caretOffset), 1));
    return tr.scrollIntoView();
  }

  return null;
}

// Split `listNode` into [optional leading list, ...middleNodes, optional trailing list],
// clearing blockId on the new trailing list and preserving orderedList numbering.
function splitListAround(listNode, beforeCount, afterIndex, middleNodes) {
  const beforeItems = [];
  const afterItems = [];
  for (let i = 0; i < listNode.childCount; i++) {
    if (i < beforeCount) beforeItems.push(listNode.child(i));
    else if (i >= afterIndex) afterItems.push(listNode.child(i));
  }
  const pieces = [];
  if (beforeItems.length) {
    pieces.push(listNode.type.create(listNode.attrs, beforeItems));
  }
  pieces.push(...middleNodes);
  if (afterItems.length) {
    const afterAttrs = {...listNode.attrs};
    if ('blockId' in afterAttrs) afterAttrs.blockId = null;
    if (listNode.type.name === 'orderedList') {
      afterAttrs.start = (Number(listNode.attrs.start) || 1) + afterIndex;
    }
    pieces.push(listNode.type.create(afterAttrs, afterItems));
  }
  return {pieces, prefixSize: beforeItems.length ? pieces[0].nodeSize : 0};
}

// Insert an empty paragraph below `blockPos` (or reuse if already an empty paragraph)
// and tag with `openInsertMenu` so the floating insert menu opens cleanly without typing '/'.
export function insertBlockBelow(state, blockPos) {
  const block = resolveBlock(state.doc, blockPos);
  if (!block) return null;
  const schema = state.schema;
  const emptyParagraph = schema.nodes.paragraph.create();
  const tr = state.tr;

  // Empty paragraph -> open insert menu right in place without adding an extra blank line.
  if (block.node.type.name === 'paragraph' && block.node.content.size === 0) {
    const caretPos = block.pos + 1;
    tr.setSelection(nearSelection(state, tr.doc, caretPos, 1));
    tr.setMeta('openInsertMenu', {anchor: caretPos});
    tr.setMeta('addToHistory', false);
    return {tr: tr.scrollIntoView(), caretPos};
  }

  // Inside a list item: insert an empty paragraph right after that item (splitting the list if in the middle).
  if (block.inList) {
    const {listPos, listNode} = block.inList;
    const listEnd = listPos + listNode.nodeSize;
    if (block.index === listNode.childCount - 1) {
      tr.insert(listEnd, emptyParagraph);
      const caretPos = listEnd + 1;
      tr.setSelection(nearSelection(state, tr.doc, caretPos, 1));
      tr.setMeta('openInsertMenu', {anchor: caretPos});
      return {tr: tr.scrollIntoView(), caretPos};
    }
    const {pieces, prefixSize} = splitListAround(listNode, block.index + 1, block.index + 1, [emptyParagraph]);
    tr.replaceWith(listPos, listEnd, pieces);
    const caretPos = listPos + prefixSize + 1;
    tr.setSelection(nearSelection(state, tr.doc, caretPos, 1));
    tr.setMeta('openInsertMenu', {anchor: caretPos});
    return {tr: tr.scrollIntoView(), caretPos};
  }

  // Normal block: insert empty paragraph directly after block.
  tr.insert(block.end, emptyParagraph);
  const caretPos = block.end + 1;
  tr.setSelection(nearSelection(state, tr.doc, caretPos, 1));
  tr.setMeta('openInsertMenu', {anchor: caretPos});
  return {tr: tr.scrollIntoView(), caretPos};
}

export function blockTypeKey(block) {
  if (!block) return '';
  const {node, inList} = block;
  if (node.type.name === 'heading') return 'heading:' + (node.attrs.level || 1);
  if (inList) return inList.listNode.type.name;
  return node.type.name;
}

export function canTurnBlockInto(block) {
  return !!block && TURN_INTO_TYPES.has(block.node.type.name);
}

function hasNonTextInlineAtom(node) {
  let found = false;
  node?.content?.forEach(child => {
    if (!child.isText && child.type.name !== 'hardBreak' && child.type.name !== 'mention') {
      found = true;
    }
  });
  return found;
}

function inlineTextForCode(node) {
  let out = '';
  node?.content?.forEach(child => {
    if (child.isText) out += child.text;
    else if (child.type.name === 'hardBreak') out += '\n';
    else if (child.type.name === 'mention') out += '@' + (child.attrs?.label || '用户');
  });
  return out;
}

function collectCodePartsFromInline(schema, node, codeLines, preservedForCode) {
  if (!node) return;
  const text = inlineTextForCode(node);
  if (text || !hasNonTextInlineAtom(node)) {
    codeLines.push(text);
  }
  if (hasNonTextInlineAtom(node)) {
    const atoms = [];
    node.content.forEach(child => {
      if (!child.isText && child.type.name !== 'hardBreak' && child.type.name !== 'mention') {
        atoms.push(child);
      }
    });
    if (atoms.length) {
      preservedForCode.push(schema.nodes.paragraph.create(null, atoms));
    }
  }
}

function collectCodePartsFromBlock(schema, child, codeLines, preservedForCode) {
  const cname = child.type.name;
  if (cname === 'paragraph' || cname === 'heading') {
    collectCodePartsFromInline(schema, child, codeLines, preservedForCode);
  } else if (cname === 'codeBlock') {
    codeLines.push(child.textContent || '');
  } else {
    preservedForCode.push(child);
  }
}

// Extract the primary inline content, trailing blocks, and lossless codeBlock parts from a convertible block.
function extractBlockParts(schema, block) {
  const {node} = block;
  const name = node.type.name;
  const codeLines = [];
  const preservedForCode = [];

  if (name === 'paragraph' || name === 'heading') {
    collectCodePartsFromInline(schema, node, codeLines, preservedForCode);
    return {inline: node.content, extraBlocks: [], codeLines, preservedForCode};
  }
  if (name === 'codeBlock') {
    const text = node.textContent || '';
    const lines = text.split('\n');
    const inline = lines[0] ? schema.text(lines[0]) : null;
    const extraBlocks = lines.slice(1).map(line => schema.nodes.paragraph.create(null, line ? [schema.text(line)] : []));
    codeLines.push(text);
    return {inline: inline ? [inline] : [], extraBlocks, codeLines, preservedForCode};
  }
  if (name === 'toggle') {
    const summary = node.firstChild;
    const body = node.lastChild;
    const extraBlocks = [];
    if (summary && (summary.content.size > 0 || !body?.childCount)) {
      collectCodePartsFromInline(schema, summary, codeLines, preservedForCode);
    }
    if (body) {
      body.forEach(child => {
        if (body.childCount === 1 && child.type.name === 'paragraph' && child.content.size === 0) return;
        extraBlocks.push(child);
        collectCodePartsFromBlock(schema, child, codeLines, preservedForCode);
      });
    }
    return {inline: summary?.content || [], extraBlocks, codeLines, preservedForCode};
  }
  if (name === 'blockquote' || name === 'callout' || LIST_ITEM_TYPES.has(name)) {
    const first = node.firstChild;
    const extraBlocks = [];
    for (let i = 1; i < node.childCount; i++) extraBlocks.push(node.child(i));
    const inline = first && (first.type.name === 'paragraph' || first.type.name === 'heading') ? first.content : [];
    const leadExtra = first && first.type.name !== 'paragraph' && first.type.name !== 'heading' ? [first, ...extraBlocks] : extraBlocks;
    node.forEach(child => collectCodePartsFromBlock(schema, child, codeLines, preservedForCode));
    return {inline, extraBlocks: leadExtra, codeLines, preservedForCode};
  }
  return null;
}

function buildConvertedNodes(schema, parts, targetType, targetAttrs, preservedBlockId) {
  const withId = attrs => (preservedBlockId ? {...attrs, blockId: preservedBlockId} : attrs);
  const makeParagraph = content => schema.nodes.paragraph.create(null, content || null);

  if (targetType === 'paragraph') {
    const first = schema.nodes.paragraph.create(withId({}), parts.inline);
    return [first, ...parts.extraBlocks];
  }
  if (targetType === 'heading') {
    const level = Math.max(1, Math.min(6, Number(targetAttrs?.level) || 1));
    const first = schema.nodes.heading.create(withId({level}), parts.inline);
    return [first, ...parts.extraBlocks];
  }
  if (targetType === 'codeBlock') {
    const codeText = (parts.codeLines || []).join('\n');
    const content = codeText ? [schema.text(codeText)] : [];
    return [schema.nodes.codeBlock.create(withId({language: null}), content), ...(parts.preservedForCode || [])];
  }
  if (targetType === 'blockquote') {
    const inner = [makeParagraph(parts.inline), ...parts.extraBlocks];
    return [schema.nodes.blockquote.create(withId({}), inner)];
  }
  if (targetType === 'callout') {
    const inner = [makeParagraph(parts.inline), ...parts.extraBlocks];
    return [schema.nodes.callout.create(withId({kind: targetAttrs?.kind || 'NOTE'}), inner)];
  }
  if (targetType === 'toggle' && schema.nodes.toggle && schema.nodes.toggleSummary && schema.nodes.toggleBody) {
    const summary = schema.nodes.toggleSummary.create(null, parts.inline);
    const bodyChildren = parts.extraBlocks.length ? parts.extraBlocks : [makeParagraph()];
    const body = schema.nodes.toggleBody.create(null, bodyChildren);
    return [schema.nodes.toggle.create(withId({open: true}), [summary, body])];
  }
  if (LIST_TYPES.has(targetType)) {
    const listType = schema.nodes[targetType];
    const itemType = targetType === 'taskList' ? schema.nodes.taskItem : schema.nodes.listItem;
    if (!listType || !itemType) return null;
    const itemChildren = [makeParagraph(parts.inline), ...parts.extraBlocks];
    const item = itemType.create(withId(targetType === 'taskList' ? {checked: false} : {}), itemChildren);
    return [listType.create(null, [item])];
  }
  return null;
}

export function turnBlockInto(state, blockPos, targetType, targetAttrs = {}) {
  const block = resolveBlock(state.doc, blockPos);
  if (!block || !canTurnBlockInto(block)) return null;
  const schema = state.schema;
  const currentKey = blockTypeKey(block);
  const nextKey = targetType === 'heading' ? 'heading:' + (targetAttrs.level || 1) : targetType;
  if (currentKey === nextKey) return null;

  const parts = extractBlockParts(schema, block);
  if (!parts) return null;
  const preservedId = block.node.attrs?.blockId || null;
  const replacement = buildConvertedNodes(schema, parts, targetType, targetAttrs, preservedId);
  if (!replacement || !replacement.length) return null;

  const tr = state.tr;
  let focusPos;

  if (block.inList) {
    const {listPos, listNode} = block.inList;
    const {pieces, prefixSize} = splitListAround(listNode, block.index, block.index + 1, replacement);
    tr.replaceWith(listPos, listPos + listNode.nodeSize, pieces);
    focusPos = listPos + prefixSize + 1;
  } else {
    tr.replaceWith(block.pos, block.end, replacement);
    focusPos = block.pos + 1;
  }

  tr.setSelection(nearSelection(state, tr.doc, focusPos, 1));
  return tr.scrollIntoView();
}

// Resolve a drop target for side ('left'/'right') placement:
// if hovering a listItem inside a list, snap side drops to the outer list so
// dragging beside a list puts the whole list in a column rather than splitting it.
function resolveSideTarget(doc, targetPos) {
  const target = resolveBlock(doc, targetPos);
  if (!target) return null;
  if (target.inList) {
    return resolveOuterContainer(doc, target.inList.listPos);
  }
  return target;
}

function isDescendantPos(source, pos) {
  return pos >= source.pos && pos < source.end;
}

function isSoleBlockInColumn(block) {
  if (!block?.inColumn) return false;
  if (block.parent.type.name === 'layoutColumn' && block.parent.childCount === 1) return true;
  if (block.inList && block.parent.childCount === 1 && block.inList.listParent.type.name === 'layoutColumn' && block.inList.listParent.childCount === 1) {
    return true;
  }
  return false;
}

export function canDropBlock(doc, sourcePos, targetPos, placement) {
  if (!['before', 'after', 'left', 'right'].includes(placement)) return false;
  const source = resolveBlock(doc, sourcePos);
  if (!source) return false;

  if (placement === 'left' || placement === 'right') {
    if (source.node.type.name === 'layoutColumns') return false;
    const target = resolveSideTarget(doc, targetPos);
    if (!target) return false;
    if (target.node.type.name === 'layoutColumns') return false;
    if (isDescendantPos(source, target.pos) || isDescendantPos(target, source.pos)) return false;

    // Target is inside an existing layoutColumns: can add a 3rd column, or reorder columns within it.
    if (target.inColumn) {
      const {colsNode, colsPos, colIndex} = target.inColumn;
      const sameCols = source.inColumn && source.inColumn.colsPos === colsPos;
      if (sameCols && isSoleBlockInColumn(source)) {
        const srcColIdx = source.inColumn.colIndex;
        if (srcColIdx === colIndex) return false;
        if (placement === 'left' && srcColIdx === colIndex - 1) return false;
        if (placement === 'right' && srcColIdx === colIndex + 1) return false;
        return true;
      }
      if (colsNode.childCount >= 3) return false;
      return true;
    }

    // Target is a top-level block in doc (or toggleBody): can wrap into 2-column layoutColumns.
    if (target.parent.type.name !== 'doc' && target.parent.type.name !== 'toggleBody') return false;
    return true;
  }

  // Vertical ('before' | 'after') placement.
  const target = resolveBlock(doc, targetPos);
  if (!target) return false;
  if (isDescendantPos(source, target.pos)) return false;

  // Prevent nesting layoutColumns inside layoutColumn.
  if (source.node.type.name === 'layoutColumns' && target.inColumn) return false;

  // Reject no-op adjacent moves in the exact same parent.
  if (source.parentStart === target.parentStart && source.parentDepth === target.parentDepth) {
    if (source.index === target.index) return false;
    if (placement === 'before' && source.index === target.index - 1) return false;
    if (placement === 'after' && source.index === target.index + 1) return false;
  }

  return true;
}

export function dropBlock(state, sourcePos, targetPos, placement) {
  if (!canDropBlock(state.doc, sourcePos, targetPos, placement)) return null;
  const schema = state.schema;
  const source = resolveBlock(state.doc, sourcePos);
  const tr = state.tr;

  // --- Horizontal column creation / extension / reordering ---
  if (placement === 'left' || placement === 'right') {
    const target = resolveSideTarget(state.doc, targetPos);
    const colsType = schema.nodes.layoutColumns;
    const colType = schema.nodes.layoutColumn;
    if (!colsType || !colType) return null;

    // Special case: reordering sole-block columns within the SAME layoutColumns.
    if (target.inColumn && source.inColumn && target.inColumn.colsPos === source.inColumn.colsPos && isSoleBlockInColumn(source)) {
      const {colsPos, colsNode} = target.inColumn;
      const fromIdx = source.inColumn.colIndex;
      const toIdx = target.inColumn.colIndex;
      const cols = [];
      for (let i = 0; i < colsNode.childCount; i++) cols.push(colsNode.child(i));
      const [movedCol] = cols.splice(fromIdx, 1);
      const adjustedTo = fromIdx < toIdx ? toIdx - 1 : toIdx;
      const insertIdx = placement === 'left' ? adjustedTo : adjustedTo + 1;
      cols.splice(insertIdx, 0, movedCol);

      let nextWidths = null;
      if (Array.isArray(colsNode.attrs.widths) && colsNode.attrs.widths.length === colsNode.childCount) {
        nextWidths = [...colsNode.attrs.widths];
        const [movedW] = nextWidths.splice(fromIdx, 1);
        nextWidths.splice(insertIdx, 0, movedW);
      }
      const nextColsNode = colsType.create({...colsNode.attrs, widths: nextWidths}, cols);
      tr.replaceWith(colsPos, colsPos + colsNode.nodeSize, nextColsNode);
      const focusPos = colsPos + 1 + childOffset(nextColsNode, insertIdx) + 2;
      tr.setSelection(nearSelection(state, tr.doc, focusPos, 1));
      return tr.scrollIntoView();
    }

    const movedBlock = standaloneNodeForBlock(schema, source);
    const removalInfo = removeBlockInTr(tr, state.doc, source);

    // Target was in a layoutColumn (that may or may not have unwrapped if source was in the sibling column).
    const mappedTargetPos = mapPosAfterRemoval(target.pos, tr, removalInfo);
    const freshTarget = resolveSideTarget(tr.doc, mappedTargetPos);
    if (!freshTarget) return null;

    if (freshTarget.inColumn && freshTarget.inColumn.colsNode.childCount < 3) {
      // Insert a 3rd layoutColumn before/after the target column.
      const {colsPos, colsNode, colPos, colNode} = freshTarget.inColumn;
      const newCol = colType.create(null, [movedBlock]);
      const insertAt = placement === 'left' ? colPos : colPos + colNode.nodeSize;
      tr.insert(insertAt, newCol);
      tr.setNodeMarkup(colsPos, undefined, {...colsNode.attrs, widths: null});
      tr.setSelection(nearSelection(state, tr.doc, insertAt + 2, 1));
      return tr.scrollIntoView();
    }

    // Wrap target + movedBlock into a brand-new 2-column layoutColumns.
    const movedCol = colType.create(null, [movedBlock]);
    const targetCol = colType.create(null, [freshTarget.node]);
    const pair = placement === 'left' ? [movedCol, targetCol] : [targetCol, movedCol];
    const wrapper = colsType.create({widths: null}, pair);
    tr.replaceWith(freshTarget.pos, freshTarget.end, wrapper);
    const movedOffset = placement === 'left' ? 2 : 1 + targetCol.nodeSize + 1;
    tr.setSelection(nearSelection(state, tr.doc, freshTarget.pos + movedOffset, 1));
    return tr.scrollIntoView();
  }

  // --- Vertical ('before' | 'after') move ---
  const target = resolveBlock(state.doc, targetPos);
  const removalInfo = removeBlockInTr(tr, state.doc, source);
  const mappedTargetPos = mapPosAfterRemoval(target.pos, tr, removalInfo);
  const freshTarget = resolveBlock(tr.doc, mappedTargetPos);
  if (!freshTarget) return null;

  let focusPos;
  if (freshTarget.inList) {
    if (source.inList) {
      // List item dropped onto another list item -> insert adapted item directly inside target list.
      const adapted = adaptNodeForList(schema, source.node, freshTarget.inList.listNode.type);
      if (!adapted) return null;
      const insertAt = placement === 'before' ? freshTarget.pos : freshTarget.end;
      tr.insert(insertAt, adapted);
      focusPos = insertAt + 1;
    } else {
      // Non-list block dropped before/after a list item -> place outside list or split the list.
      const {listPos, listNode} = freshTarget.inList;
      const listEnd = listPos + listNode.nodeSize;
      if (placement === 'before' && freshTarget.index === 0) {
        tr.insert(listPos, source.node);
        focusPos = listPos + 1;
      } else if (placement === 'after' && freshTarget.index === listNode.childCount - 1) {
        tr.insert(listEnd, source.node);
        focusPos = listEnd + 1;
      } else {
        const splitAt = placement === 'before' ? freshTarget.index : freshTarget.index + 1;
        const {pieces, prefixSize} = splitListAround(listNode, splitAt, splitAt, [source.node]);
        tr.replaceWith(listPos, listEnd, pieces);
        focusPos = listPos + prefixSize + 1;
      }
    }
  } else {
    const movedBlock = standaloneNodeForBlock(schema, source);
    const insertAt = placement === 'before' ? freshTarget.pos : freshTarget.end;
    tr.insert(insertAt, movedBlock);
    focusPos = insertAt + 1;
  }

  tr.setSelection(nearSelection(state, tr.doc, focusPos, 1));
  return tr.scrollIntoView();
}
