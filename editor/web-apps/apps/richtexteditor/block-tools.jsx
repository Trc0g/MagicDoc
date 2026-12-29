import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Code2,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Link2,
  List,
  ListOrdered,
  MessageSquareText,
  Plus,
  Quote,
  Repeat2,
  SquareCheck,
  SquareChevronRight,
  Trash2,
  Type,
} from 'lucide-react';
import {
  LIST_ITEM_TYPES,
  LIST_TYPES,
  blockTypeKey,
  canDropBlock,
  canMoveBlockByStep,
  canTurnBlockInto,
  deleteBlock,
  dropBlock,
  duplicateBlock,
  generateBlockId,
  insertBlockBelow,
  moveBlockByStep,
  resolveBlock,
  turnBlockInto,
} from './block-ops';
import {setBlockVisualState} from './blocks';
import {keyLabels} from './shortcuts';

const TURN_INTO_OPTIONS = [
  {key: 'paragraph', type: 'paragraph', label: '正文', icon: Type},
  {key: 'heading:1', type: 'heading', attrs: {level: 1}, label: '标题 1', icon: Heading1},
  {key: 'heading:2', type: 'heading', attrs: {level: 2}, label: '标题 2', icon: Heading2},
  {key: 'heading:3', type: 'heading', attrs: {level: 3}, label: '标题 3', icon: Heading3},
  {key: 'bulletList', type: 'bulletList', label: '项目符号列表', icon: List},
  {key: 'orderedList', type: 'orderedList', label: '编号列表', icon: ListOrdered},
  {key: 'taskList', type: 'taskList', label: '待办事项', icon: SquareCheck},
  {key: 'blockquote', type: 'blockquote', label: '引用', icon: Quote},
  {key: 'callout', type: 'callout', label: '高亮块', icon: MessageSquareText},
  {key: 'toggle', type: 'toggle', label: '折叠块', icon: SquareChevronRight},
  {key: 'codeBlock', type: 'codeBlock', label: '代码块', icon: Code2},
];

const HANDLE_WIDTH = 44;
const HANDLE_HEIGHT = 24;
const DRAG_THRESHOLD = 5;

function blockDomElement(editor, pos, node) {
  if (!editor || editor.isDestroyed) return null;
  let dom = editor.view.nodeDOM(pos);
  if (!dom || dom.nodeType !== 1) return null;
  if (node?.type.name === 'table') {
    dom = dom.querySelector('table') || dom;
  }
  return dom;
}

function computeHandleOffset(node, dom) {
  const name = node?.type.name;
  if (!dom) return 2;
  if (name === 'horizontalRule' || name === 'pageDivider') {
    return Math.round((dom.getBoundingClientRect().height - HANDLE_HEIGHT) / 2);
  }
  if (['imageBlock', 'codeBlock', 'fileCard', 'table', 'contents', 'layoutColumns'].includes(name)) {
    return 0;
  }
  let lineEl = dom;
  if (name === 'toggle') {
    lineEl = dom.querySelector('.rich-toggle-summary') || dom;
  } else if (name === 'blockquote' || name === 'callout' || LIST_ITEM_TYPES.has(name)) {
    lineEl = dom.querySelector('p, h1, h2, h3, h4, h5, h6') || dom;
  }
  const cs = getComputedStyle(lineEl);
  const lineHeight = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 15) * 1.5;
  const domRect = dom.getBoundingClientRect();
  const lineRect = lineEl.getBoundingClientRect();
  const relTop = Math.max(0, lineRect.top - domRect.top);
  return Math.round(relTop + Math.max(-4, (lineHeight - HANDLE_HEIGHT) / 2));
}

// Collect all handleable blocks in the document (used for precise drag hit-testing and gutter fallback).
function collectHandleableBlocks(editor, skipRange = null) {
  const out = [];
  const doc = editor.state.doc;

  function visitContainer(container, startPos, depth) {
    let offset = startPos;
    for (let i = 0; i < container.childCount; i++) {
      const child = container.child(i);
      const pos = offset;
      const end = pos + child.nodeSize;
      offset = end;

      if (skipRange && pos >= skipRange.from && pos < skipRange.to) continue;

      const name = child.type.name;
      if (LIST_TYPES.has(name)) {
        visitList(child, pos + 1, depth + 1);
      } else if (name === 'layoutColumns') {
        let colOffset = pos + 1;
        for (let c = 0; c < child.childCount; c++) {
          const col = child.child(c);
          visitContainer(col, colOffset + 1, depth + 2);
          colOffset += col.nodeSize;
        }
      } else if (name === 'toggle') {
        const dom = blockDomElement(editor, pos, child);
        if (dom) out.push({pos, end, node: child, depth, dom, isToggle: true});
        if (child.attrs.open !== false && child.lastChild) {
          const bodyStart = pos + 1 + child.firstChild.nodeSize + 1;
          visitContainer(child.lastChild, bodyStart, depth + 2);
        }
      } else {
        const dom = blockDomElement(editor, pos, child);
        if (dom) out.push({pos, end, node: child, depth, dom});
      }
    }
  }

  function visitList(listNode, startPos, depth) {
    let offset = startPos;
    for (let i = 0; i < listNode.childCount; i++) {
      const item = listNode.child(i);
      const pos = offset;
      const end = pos + item.nodeSize;
      offset = end;

      if (skipRange && pos >= skipRange.from && pos < skipRange.to) continue;

      const dom = blockDomElement(editor, pos, item);
      if (dom) out.push({pos, end, node: item, depth, dom, listPos: startPos - 1});

      // Handle nested sub-lists inside list items.
      let childOffset = pos + 1;
      for (let j = 0; j < item.childCount; j++) {
        const sub = item.child(j);
        if (LIST_TYPES.has(sub.type.name)) {
          visitList(sub, childOffset + 1, depth + 2);
        }
        childOffset += sub.nodeSize;
      }
    }
  }

  visitContainer(doc, 0, 1);
  return out;
}

function findBlockAtPoint(editor, clientX, clientY, bodyRect) {
  if (!editor || editor.isDestroyed) return null;
  const tiptap = editor.view.dom;
  const inLeftGutter = clientX < bodyRect.left + 6 && clientX >= bodyRect.left - 84;
  const probeX = inLeftGutter
    ? bodyRect.left + 20
    : Math.max(bodyRect.left + 4, Math.min(clientX, bodyRect.right - 4));

  const el = document.elementFromPoint(probeX, clientY);
  if (el && tiptap.contains(el)) {
    const special = el.closest(
      '.tableWrapper, figure.rich-image-block, .rich-file-card, .rich-code-block, .rich-contents, .rich-page-break, .rich-callout, blockquote, hr',
    );
    if (special && tiptap.contains(special)) {
      try {
        const raw = editor.view.posAtDOM(special, 0);
        const resolved = resolveBlock(editor.state.doc, raw);
        if (resolved) return resolved;
      } catch {}
    }

    const toggleEl = el.closest('.rich-toggle');
    if (toggleEl && tiptap.contains(toggleEl)) {
      const inBody = el.closest('.rich-toggle-body');
      if (!inBody) {
        try {
          const raw = editor.view.posAtDOM(toggleEl, 0);
          const resolved = resolveBlock(editor.state.doc, raw);
          if (resolved) return resolved;
        } catch {}
      }
    }

    const liEl = el.closest('li');
    if (liEl && tiptap.contains(liEl) && !el.closest('table')) {
      try {
        const raw = editor.view.posAtDOM(liEl, 0);
        const resolved = resolveBlock(editor.state.doc, raw);
        if (resolved) return resolved;
      } catch {}
    }

    const hit = editor.view.posAtCoords({left: probeX, top: clientY});
    if (hit) {
      const resolved = resolveBlock(editor.state.doc, hit.pos);
      if (resolved) return resolved;
    }
  }

  // Fallback for margins/gaps/gutter: pick candidate matching vertical band and horizontal column.
  const candidates = collectHandleableBlocks(editor);
  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    const r = c.dom.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) continue;
    if (clientY < r.top - 10 || clientY > r.bottom + 10) continue;
    // If hovering a toggle summary vs inner body, prefer inner child when inside its rect.
    const horizDist = probeX < r.left ? r.left - probeX : probeX > r.right ? probeX - r.right : 0;
    const vertDist = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    const score = horizDist * 2 + vertDist - c.depth * 0.5;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best ? resolveBlock(editor.state.doc, best.pos) : null;
}

function measureCandidates(editor, candidates, bodyEl) {
  const bodyRect = bodyEl.getBoundingClientRect();
  const listBoxCache = new Map();
  const measured = [];
  for (const c of candidates) {
    const r = c.dom.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) continue;
    const box = {
      left: r.left - bodyRect.left,
      top: r.top - bodyRect.top,
      right: r.right - bodyRect.left,
      bottom: r.bottom - bodyRect.top,
      width: r.width,
      height: r.height,
    };
    let listBox = null;
    if (c.listPos != null) {
      if (listBoxCache.has(c.listPos)) {
        listBox = listBoxCache.get(c.listPos);
      } else {
        const listDom = editor.view.nodeDOM(c.listPos);
        if (listDom?.nodeType === 1) {
          const lr = listDom.getBoundingClientRect();
          if (lr.height > 0 && lr.width > 0) {
            listBox = {
              left: lr.left - bodyRect.left,
              top: lr.top - bodyRect.top,
              right: lr.right - bodyRect.left,
              bottom: lr.bottom - bodyRect.top,
              width: lr.width,
              height: lr.height,
            };
          }
        }
        listBoxCache.set(c.listPos, listBox);
      }
    }
    measured.push({...c, box, listBox});
  }
  return measured;
}

function findDropTarget(editor, measured, sourcePos, clientX, clientY, bodyEl) {
  if (!measured?.length || !bodyEl) return null;
  const doc = editor.state.doc;
  const bodyRect = bodyEl.getBoundingClientRect();
  const px = clientX - bodyRect.left;
  const py = clientY - bodyRect.top;

  // Narrow candidates to those near the current viewport (in .rich-body coordinates).
  const viewTop = -bodyRect.top - 160;
  const viewBottom = window.innerHeight - bodyRect.top + 160;
  const inView = measured.filter(c => c.box.bottom >= viewTop && c.box.top <= viewBottom);
  const visible = inView.length ? inView : measured;

  // Prefer blocks whose vertical span contains py; fall back to closest vertically.
  let pool = visible.filter(c => py >= c.box.top - 6 && py <= c.box.bottom + 6);
  if (pool.length) {
    // Among overlapping containers (e.g., toggle and its inner child), prefer the deepest block containing the pointer.
    const containing = pool.filter(
      c => px >= c.box.left - 32 && px <= c.box.right + 32 && py >= c.box.top && py <= c.box.bottom,
    );
    if (containing.length) {
      const maxDepth = Math.max(...containing.map(c => c.depth));
      pool = containing.filter(c => c.depth === maxDepth);
    }
  } else {
    pool = visible;
  }

  let best = null;
  let bestScore = Infinity;
  for (const c of pool) {
    const r = c.box;
    const dx = px < r.left ? r.left - px : px > r.right ? px - r.right : 0;
    const dy = py < r.top ? r.top - py : py > r.bottom ? py - r.bottom : 0;
    const score = dy * 3 + dx;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best) return null;

  const r = best.box;
  const edge = Math.min(48, Math.max(24, r.width * 0.16));
  let placement = py < r.top + r.height / 2 ? 'before' : 'after';

  if (px >= r.left - 24 && px <= r.left + edge && canDropBlock(doc, sourcePos, best.pos, 'left')) {
    placement = 'left';
  } else if (px <= r.right + 24 && px >= r.right - edge && canDropBlock(doc, sourcePos, best.pos, 'right')) {
    placement = 'right';
  }

  if (!canDropBlock(doc, sourcePos, best.pos, placement)) {
    const alt = placement === 'before' ? 'after' : placement === 'after' ? 'before' : null;
    if (alt && canDropBlock(doc, sourcePos, best.pos, alt)) {
      placement = alt;
    } else {
      return null;
    }
  }

  const indicatorBox = (placement === 'left' || placement === 'right') && best.listBox ? best.listBox : r;

  return {
    pos: best.pos,
    placement,
    box: indicatorBox,
    isColumnDrop: placement === 'left' || placement === 'right',
  };
}

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return Promise.resolve(ok);
}

export function BlockTools({editor, paper, canvas, notify, blockURL}) {
  const [hoverPos, setHoverPos] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const [turnOpen, setTurnOpen] = useState(false);
  const [typingHidden, setTypingHidden] = useState(false);
  const [handleBox, setHandleBox] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [dragState, setDragState] = useState(null);

  const handleRef = useRef(null);
  const menuRef = useRef(null);
  const turnTimerRef = useRef(0);
  const hoverPosRef = useRef(null);
  hoverPosRef.current = hoverPos;
  const menuPosRef = useRef(null);
  menuPosRef.current = menuPos;
  const typingHiddenRef = useRef(false);
  typingHiddenRef.current = typingHidden;
  const dragRef = useRef(null);
  const activeDragCleanupRef = useRef(null);

  const activePos = dragState ? dragState.sourcePos : (menuPos ?? hoverPos);
  const activeBlock = activePos != null && editor && !editor.isDestroyed ? resolveBlock(editor.state.doc, activePos) : null;

  const closeMenu = useCallback((refocus = false) => {
    setMenuPos(null);
    setTurnOpen(false);
    setBlockVisualState(editor, {selectedPos: null});
    if (refocus && editor && !editor.isDestroyed) editor.view.focus();
  }, [editor]);

  // Hide handle while typing; reappear on pointer movement.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const onTx = ({transaction}) => {
      if (transaction.docChanged && !transaction.getMeta('remoteSync') && !dragRef.current && menuPosRef.current == null) {
        setTypingHidden(true);
      }
      if (transaction.docChanged && menuPosRef.current != null) {
        const res = transaction.mapping.mapResult(menuPosRef.current, 1);
        if (res.deleted) {
          setMenuPos(null);
          setTurnOpen(false);
          setBlockVisualState(editor, {selectedPos: null});
        } else if (res.pos !== menuPosRef.current) {
          setMenuPos(res.pos);
        }
      }
      if (transaction.docChanged && hoverPosRef.current != null) {
        const res = transaction.mapping.mapResult(hoverPosRef.current, 1);
        const mapped = res.deleted ? null : res.pos;
        hoverPosRef.current = mapped;
        setHoverPos(mapped);
      }
    };
    editor.on('transaction', onTx);
    return () => { editor.off('transaction', onTx); };
  }, [editor]);

  // Track hover across the entire .rich-paper (including left margin gutter).
  useEffect(() => {
    const paperEl = paper?.current;
    const bodyEl = canvas?.current?.parentElement;
    if (!paperEl || !bodyEl || !editor || editor.isDestroyed) return;

    function onMove(e) {
      if (dragRef.current || !editor.isEditable || e.buttons !== 0) return;
      if (typingHiddenRef.current) {
        typingHiddenRef.current = false;
        setTypingHidden(false);
      }
      if (menuPosRef.current != null) return;
      if (e.target.closest?.('.rich-block-handle, .rich-block-menu, .rich-column-divider, .rich-image-resize, .rich-image-corner, .rich-image-toolbar')) return;

      const bodyRect = bodyEl.getBoundingClientRect();
      if (e.clientY < bodyRect.top - 16 || e.clientY > bodyRect.bottom + 24) {
        setHoverPos(null);
        return;
      }

      // If pointer is on TableTools chrome, snap handle to that table cleanly.
      const tableToolsEl = e.target.closest?.('.rich-table-tools');
      if (tableToolsEl) {
        const tableRect = tableToolsEl.getBoundingClientRect();
        const block = findBlockAtPoint(editor, tableRect.left + 12, tableRect.top + 12, bodyRect);
        setHoverPos(block ? block.pos : null);
        return;
      }

      const block = findBlockAtPoint(editor, e.clientX, e.clientY, bodyRect);
      setHoverPos(block ? block.pos : null);
    }

    function onLeave() {
      if (dragRef.current || menuPosRef.current != null) return;
      setHoverPos(null);
    }

    paperEl.addEventListener('pointermove', onMove);
    paperEl.addEventListener('pointerleave', onLeave);
    return () => {
      paperEl.removeEventListener('pointermove', onMove);
      paperEl.removeEventListener('pointerleave', onLeave);
    };
  }, [editor, paper, canvas]);

  // Measure handle position relative to .rich-body.
  useLayoutEffect(() => {
    const bodyEl = canvas?.current?.parentElement;
    if (!activeBlock || !bodyEl || !editor || editor.isDestroyed || typingHidden) {
      setHandleBox(null);
      return;
    }

    function measure() {
      if (editor.isDestroyed) return;
      const fresh = resolveBlock(editor.state.doc, activeBlock.pos);
      if (!fresh) { setHandleBox(null); return; }
      const dom = blockDomElement(editor, fresh.pos, fresh.node);
      if (!dom) { setHandleBox(null); return; }
      const rect = dom.getBoundingClientRect();
      const bodyRect = bodyEl.getBoundingClientRect();
      const paperRect = paper?.current?.getBoundingClientRect() || bodyRect;
      if (!rect.height && !rect.width) { setHandleBox(null); return; }

      let anchorLeft = rect.left;
      if (fresh.inColumn) {
        const colDom = editor.view.nodeDOM(fresh.inColumn.colPos);
        if (colDom?.nodeType === 1) {
          anchorLeft = Math.min(anchorLeft, colDom.getBoundingClientRect().left);
        }
      } else if (fresh.inList && fresh.inList.listNode.type.name !== 'taskList') {
        // Clear ::marker (bullet / number) rendered to the left of <li>.
        anchorLeft -= 20;
      }

      const isTable = fresh.node.type.name === 'table';
      const gap = isTable ? 22 : (fresh.inColumn && fresh.inColumn.colIndex > 0 ? 4 : 6);
      let left = anchorLeft - bodyRect.left - HANDLE_WIDTH - gap;
      // Keep handle inside the visible paper surface even in narrow-margin mode.
      const minLeft = paperRect.left - bodyRect.left + 4;
      if (!fresh.inColumn || fresh.inColumn.colIndex === 0) {
        left = Math.max(minLeft, left);
      }
      const top = rect.top - bodyRect.top + computeHandleOffset(fresh.node, dom);
      setHandleBox({
        left: Math.round(left),
        top: Math.round(top),
        inInnerColumn: !!(fresh.inColumn && fresh.inColumn.colIndex > 0),
      });
    }

    measure();
    const scroller = bodyEl.closest('.rich-scroll');
    window.addEventListener('resize', measure);
    scroller?.addEventListener('scroll', measure, {passive: true});
    return () => {
      window.removeEventListener('resize', measure);
      scroller?.removeEventListener('scroll', measure);
    };
  }, [activeBlock?.pos, editor, editor?.state.doc, canvas, paper, typingHidden]);

  // Position Block Action Menu near the grip button.
  useLayoutEffect(() => {
    if (menuPos == null || !handleRef.current) {
      setMenuAnchor(null);
      return;
    }
    const updateMenuPos = () => {
      if (!handleRef.current) return;
      const r = handleRef.current.getBoundingClientRect();
      const menuW = 212;
      const menuH = 296;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - menuW - 8));
      const spaceBelow = window.innerHeight - r.bottom - 10;
      const flipUp = spaceBelow < menuH && r.top > spaceBelow;
      setMenuAnchor(
        flipUp
          ? {left, bottom: Math.max(8, window.innerHeight - r.top + 10)}
          : {left, top: r.bottom + 6},
      );
    };
    updateMenuPos();
    const scroller = canvas?.current?.closest('.rich-scroll');
    window.addEventListener('resize', updateMenuPos);
    scroller?.addEventListener('scroll', updateMenuPos, {passive: true});
    return () => {
      window.removeEventListener('resize', updateMenuPos);
      scroller?.removeEventListener('scroll', updateMenuPos);
    };
  }, [menuPos, handleBox, canvas]);

  // Dismiss block menu on outside pointerdown or Escape.
  useEffect(() => {
    if (menuPos == null) return;
    const onDown = e => {
      if (menuRef.current?.contains(e.target) || handleRef.current?.contains(e.target)) return;
      closeMenu(false);
    };
    const onKey = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menuPos, closeMenu]);

  useEffect(() => () => {
    clearTimeout(turnTimerRef.current);
    activeDragCleanupRef.current?.();
    setBlockVisualState(editor, {selectedPos: null, draggingPos: null});
  }, [editor]);

  if (!editor || editor.isDestroyed || !editor.isEditable) return null;

  function onPlusClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const pos = menuPosRef.current ?? hoverPosRef.current;
    if (pos == null) return;
    closeMenu(false);
    const result = insertBlockBelow(editor.state, pos);
    if (!result) return;
    editor.view.dispatch(result.tr);
    editor.view.focus();
  }

  function onGripPointerDown(e) {
    if (e.button !== 0 || !activeBlock) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let liveSourcePos = activeBlock.pos;
    let sourceBlock = activeBlock;
    const bodyEl = canvas?.current?.parentElement;
    const scroller = canvas?.current?.closest('.rich-scroll');
    let dragging = false;
    let measured = null;
    let latestTarget = null;
    let scrollRaf = 0;
    let moveRaf = 0;
    let lastClientX = startX;
    let lastClientY = startY;

    function rebuildLayoutCache() {
      if (!bodyEl || !sourceBlock || editor.isDestroyed) return;
      const candidates = collectHandleableBlocks(editor, {from: sourceBlock.pos, to: sourceBlock.end});
      measured = measureCandidates(editor, candidates, bodyEl);
    }

    function updateDropTarget() {
      moveRaf = 0;
      if (!dragging || !bodyEl || editor.isDestroyed) return;
      latestTarget = findDropTarget(editor, measured, liveSourcePos, lastClientX, lastClientY, bodyEl);
      const nextDrag = {
        sourcePos: liveSourcePos,
        target: latestTarget,
      };
      dragRef.current = nextDrag;
      setDragState(nextDrag);
    }

    function scheduleDropUpdate() {
      if (!moveRaf) moveRaf = requestAnimationFrame(updateDropTarget);
    }

    function autoScrollLoop() {
      if (!dragging || !scroller) return;
      const sr = scroller.getBoundingClientRect();
      const zone = 56;
      let delta = 0;
      if (lastClientY < sr.top + zone) {
        delta = -Math.ceil(((sr.top + zone - lastClientY) / zone) * 14);
      } else if (lastClientY > sr.bottom - zone) {
        delta = Math.ceil(((lastClientY - (sr.bottom - zone)) / zone) * 14);
      }
      if (delta !== 0) {
        scroller.scrollTop += delta;
        scheduleDropUpdate();
      }
      scrollRaf = requestAnimationFrame(autoScrollLoop);
    }

    function onDragResize() {
      if (!dragging) return;
      rebuildLayoutCache();
      scheduleDropUpdate();
    }

    function onDragTx({transaction}) {
      if (!transaction.docChanged) return;
      const mapped = transaction.mapping.mapResult(liveSourcePos, 1);
      if (mapped.deleted) {
        cleanup();
        return;
      }
      liveSourcePos = mapped.pos;
      const fresh = resolveBlock(editor.state.doc, liveSourcePos);
      if (!fresh) {
        cleanup();
        return;
      }
      sourceBlock = fresh;
      liveSourcePos = fresh.pos;
      if (dragging) {
        rebuildLayoutCache();
        updateDropTarget();
      }
    }

    function onMove(ev) {
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
        const fresh = resolveBlock(editor.state.doc, liveSourcePos);
        if (!fresh || !bodyEl) { cleanup(); return; }
        sourceBlock = fresh;
        liveSourcePos = fresh.pos;
        dragging = true;
        closeMenu(false);
        rebuildLayoutCache();
        setBlockVisualState(editor, {draggingPos: liveSourcePos, selectedPos: null});
        document.body.classList.add('rich-block-is-dragging');
        scrollRaf = requestAnimationFrame(autoScrollLoop);
        updateDropTarget();
        return;
      }

      scheduleDropUpdate();
    }

    function cleanup() {
      if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
      cancelAnimationFrame(scrollRaf);
      cancelAnimationFrame(moveRaf);
      moveRaf = 0;
      document.body.classList.remove('rich-block-is-dragging');
      editor.off('transaction', onDragTx);
      window.removeEventListener('resize', onDragResize);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('keydown', onEsc, true);
      dragRef.current = null;
      setDragState(null);
      setBlockVisualState(editor, {draggingPos: null});
    }

    function onUp() {
      const wasDragging = dragging;
      if (wasDragging && moveRaf) {
        cancelAnimationFrame(moveRaf);
        moveRaf = 0;
        if (bodyEl && !editor.isDestroyed) {
          latestTarget = findDropTarget(editor, measured, liveSourcePos, lastClientX, lastClientY, bodyEl);
        }
      }
      const drop = latestTarget;
      const finalSourcePos = liveSourcePos;
      cleanup();
      if (wasDragging) {
        if (drop && !editor.isDestroyed && editor.isEditable) {
          const tr = dropBlock(editor.state, finalSourcePos, drop.pos, drop.placement);
          if (tr) {
            editor.view.dispatch(tr);
            editor.view.focus();
          }
        }
        return;
      }

      // It was a click -> toggle block action menu.
      if (menuPosRef.current === finalSourcePos) {
        closeMenu(false);
      } else {
        setMenuPos(finalSourcePos);
        setTurnOpen(false);
        setBlockVisualState(editor, {selectedPos: finalSourcePos});
      }
    }

    function onCancel() {
      cleanup();
    }

    function onEsc(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
      }
    }

    activeDragCleanupRef.current = cleanup;
    editor.on('transaction', onDragTx);
    window.addEventListener('resize', onDragResize);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onEsc, true);
  }

  function runAction(fn) {
    if (menuPos == null) return;
    const pos = menuPos;
    closeMenu(false);
    const tr = fn(pos);
    if (tr) {
      editor.view.dispatch(tr);
      editor.view.focus();
    }
  }

  async function copyBlockLink() {
    if (menuPos == null) return;
    const block = resolveBlock(editor.state.doc, menuPos);
    closeMenu(false);
    if (!block || !editor.isEditable) return;
    let url = blockURL(block.node.attrs?.blockId);
    if (!url) {
      if (!('blockId' in (block.node.attrs || {}))) {
        notify?.('当前内容块不支持块链接');
        return;
      }
      const blockId = generateBlockId();
      url = blockURL(blockId);
      if (!url) {
        notify?.('复制块链接失败', 'warning');
        return;
      }
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(block.pos, undefined, {...block.node.attrs, blockId}).setMeta('blockLink', true),
      );
    }
    const ok = await copyText(url);
    notify?.(ok ? '已复制块链接' : '复制块链接失败', ok ? 'success' : 'warning');
  }

  const menuBlock = menuPos != null ? resolveBlock(editor.state.doc, menuPos) : null;
  const convertible = canTurnBlockInto(menuBlock);
  const currentTypeKey = blockTypeKey(menuBlock);
  const canUp = menuBlock ? canMoveBlockByStep(editor.state.doc, menuBlock.pos, -1) : false;
  const canDown = menuBlock ? canMoveBlockByStep(editor.state.doc, menuBlock.pos, 1) : false;
  const upHint = keyLabels('上移块')[0] || '';
  const downHint = keyLabels('下移块')[0] || '';
  const dupHint = keyLabels('复制当前块')[0] || '';

  let dropIndicatorStyle = null;
  if (dragState?.target?.box) {
    const {box, placement} = dragState.target;
    if (placement === 'before' || placement === 'after') {
      dropIndicatorStyle = {
        left: Math.round(box.left),
        top: Math.round(placement === 'before' ? box.top - 2 : box.bottom + 1),
        width: Math.max(40, Math.round(box.width)),
      };
    } else {
      dropIndicatorStyle = {
        left: Math.round(placement === 'left' ? box.left - 3 : box.right + 1),
        top: Math.round(box.top),
        height: Math.max(24, Math.round(box.height)),
      };
    }
  }

  return (
    <>
      {handleBox && activeBlock && !dragState && (
        <div
          ref={handleRef}
          className="rich-block-handle"
          data-open={menuPos != null || undefined}
          data-inner-col={handleBox.inInnerColumn || undefined}
          style={{left: handleBox.left + 'px', top: handleBox.top + 'px'}}
          onMouseDown={e => e.preventDefault()}
        >
          <button
            type="button"
            className="rich-block-btn"
            aria-label="在下方插入块"
            title="点击在下方插入内容"
            onClick={onPlusClick}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="rich-block-btn rich-block-grip"
            aria-label="拖动移动块或点击打开块菜单"
            title="拖动排序或分栏，点击打开操作菜单"
            aria-expanded={menuPos != null}
            onPointerDown={onGripPointerDown}
          >
            <GripVertical size={14} />
          </button>
        </div>
      )}

      {dropIndicatorStyle && dragState?.target && (
        <div
          className={
            'rich-drop-indicator ' +
            (dragState.target.isColumnDrop ? 'rich-drop-vertical' : 'rich-drop-horizontal')
          }
          style={dropIndicatorStyle}
          aria-hidden="true"
        />
      )}

      {menuBlock &&
        menuAnchor &&
        createPortal(
          <div
            ref={menuRef}
            className="popover document-command-menu rich-block-menu"
            data-state="open"
            role="menu"
            aria-label="块操作"
            style={{
              position: 'fixed',
              left: menuAnchor.left + 'px',
              ...(menuAnchor.top != null ? {top: menuAnchor.top + 'px'} : {bottom: menuAnchor.bottom + 'px'}),
            }}
            onMouseDown={e => e.preventDefault()}
          >
            {convertible && (
              <div
                className="rich-block-subhost"
                data-open={turnOpen || undefined}
                data-side={menuAnchor.left + 414 > window.innerWidth ? 'left' : 'right'}
                onPointerEnter={() => {
                  clearTimeout(turnTimerRef.current);
                  setTurnOpen(true);
                }}
                onPointerLeave={() => {
                  clearTimeout(turnTimerRef.current);
                  turnTimerRef.current = setTimeout(() => setTurnOpen(false), 160);
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={turnOpen}
                  className="document-menu-row rich-block-row"
                  data-state={turnOpen ? 'open' : undefined}
                  onClick={() => setTurnOpen(v => !v)}
                >
                  <span className="rich-block-row-main">
                    <Repeat2 size={14} />
                    转换为
                  </span>
                  <ChevronRight size={13} />
                </button>
                {turnOpen && (
                  <div
                    className="document-command-menu rich-block-submenu"
                    data-side={menuAnchor.left + 414 > window.innerWidth ? 'left' : 'right'}
                    data-valign={menuAnchor.bottom != null ? 'bottom' : 'top'}
                    role="menu"
                    aria-label="转换块类型"
                    onPointerEnter={() => clearTimeout(turnTimerRef.current)}
                    onPointerLeave={() => {
                      clearTimeout(turnTimerRef.current);
                      turnTimerRef.current = setTimeout(() => setTurnOpen(false), 160);
                    }}
                  >
                    {TURN_INTO_OPTIONS.map(opt => {
                      const active = currentTypeKey === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          className="document-menu-row rich-block-row"
                          onClick={() => runAction(pos => turnBlockInto(editor.state, pos, opt.type, opt.attrs))}
                        >
                          <span className="rich-block-row-main">
                            <opt.icon size={14} />
                            {opt.label}
                          </span>
                          {active && <Check size={14} className="command-check" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {convertible && <div role="separator" />}

            <button
              type="button"
              role="menuitem"
              className="document-menu-row rich-block-row"
              onClick={() => {
                const pos = menuBlock.pos;
                closeMenu(false);
                const result = insertBlockBelow(editor.state, pos);
                if (result) {
                  editor.view.dispatch(result.tr);
                  editor.view.focus();
                }
              }}
            >
              <span className="rich-block-row-main">
                <Plus size={14} />
                在下方插入
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="document-menu-row rich-block-row"
              onClick={() => runAction(pos => duplicateBlock(editor.state, pos))}
            >
              <span className="rich-block-row-main">
                <Copy size={14} />
                创建副本
              </span>
              {dupHint && <span className="rich-block-kbd">{dupHint}</span>}
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!canUp}
              data-disabled={!canUp || undefined}
              className="document-menu-row rich-block-row"
              onClick={() => runAction(pos => moveBlockByStep(editor.state, pos, -1))}
            >
              <span className="rich-block-row-main">
                <ArrowUp size={14} />
                上移
              </span>
              {upHint && <span className="rich-block-kbd">{upHint}</span>}
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!canDown}
              data-disabled={!canDown || undefined}
              className="document-menu-row rich-block-row"
              onClick={() => runAction(pos => moveBlockByStep(editor.state, pos, 1))}
            >
              <span className="rich-block-row-main">
                <ArrowDown size={14} />
                下移
              </span>
              {downHint && <span className="rich-block-kbd">{downHint}</span>}
            </button>

            <button
              type="button"
              role="menuitem"
              className="document-menu-row rich-block-row"
              onClick={copyBlockLink}
            >
              <span className="rich-block-row-main">
                <Link2 size={14} />
                复制块链接
              </span>
            </button>

            <div role="separator" />

            <button
              type="button"
              role="menuitem"
              className="document-menu-row rich-block-row is-danger"
              onClick={() => runAction(pos => deleteBlock(editor.state, pos))}
            >
              <span className="rich-block-row-main">
                <Trash2 size={14} />
                删除
              </span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
