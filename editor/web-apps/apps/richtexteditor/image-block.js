import {Node} from '@tiptap/core';
import {NodeSelection} from '@tiptap/pm/state';
import {storedImage} from './media';
import {deleteBlockNode} from './block-ops';

const VALID_ALIGNS = new Set(['left', 'center', 'right']);
const MIN_IMAGE_WIDTH = 80;
const MAX_IMAGE_WIDTH = 2400;

function sanitizeAlign(value) {
  return VALID_ALIGNS.has(value) ? value : 'center';
}

function sanitizeWidth(value) {
  if (value == null || value === '') return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < MIN_IMAGE_WIDTH) return null;
  return Math.min(MAX_IMAGE_WIDTH, n);
}

function svgIcon(paths, size = 14) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of paths) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

const ICONS = {
  left: [['line', {x1: '3', y1: '6', x2: '21', y2: '6'}], ['line', {x1: '3', y1: '12', x2: '15', y2: '12'}], ['line', {x1: '3', y1: '18', x2: '18', y2: '18'}]],
  center: [['line', {x1: '3', y1: '6', x2: '21', y2: '6'}], ['line', {x1: '6', y1: '12', x2: '18', y2: '12'}], ['line', {x1: '4', y1: '18', x2: '20', y2: '18'}]],
  right: [['line', {x1: '3', y1: '6', x2: '21', y2: '6'}], ['line', {x1: '9', y1: '12', x2: '21', y2: '12'}], ['line', {x1: '6', y1: '18', x2: '21', y2: '18'}]],
  caption: [['rect', {x: '3', y: '5', width: '18', height: '14', rx: '2'}], ['line', {x1: '7', y1: '15', x2: '17', y2: '15'}]],
  zoom: [['circle', {cx: '11', cy: '11', r: '7'}], ['line', {x1: '21', y1: '21', x2: '16.65', y2: '16.65'}], ['line', {x1: '11', y1: '8', x2: '11', y2: '14'}], ['line', {x1: '8', y1: '11', x2: '14', y2: '11'}]],
  trash: [['polyline', {points: '3 6 5 6 21 6'}], ['path', {d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6'}], ['path', {d: 'M10 11v6'}], ['path', {d: 'M14 11v6'}], ['path', {d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'}]],
  check: [['polyline', {points: '20 6 9 17 4 12'}]],
  close: [['line', {x1: '18', y1: '6', x2: '6', y2: '18'}], ['line', {x1: '6', y1: '6', x2: '18', y2: '18'}]],
};

function openLightbox(src, alt, caption) {
  if (!src) return;
  const overlay = document.createElement('div');
  overlay.className = 'rich-image-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', caption || alt || '图片预览');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'rich-image-lightbox-close';
  closeBtn.setAttribute('aria-label', '关闭预览');
  closeBtn.textContent = '×';

  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '';

  const inner = document.createElement('div');
  inner.className = 'rich-image-lightbox-inner';
  inner.append(img);
  if (caption) {
    const cap = document.createElement('p');
    cap.className = 'rich-image-lightbox-caption';
    cap.textContent = caption;
    inner.append(cap);
  }
  overlay.append(closeBtn, inner);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', e => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  closeBtn.focus();
}

export const ImageBlock = Node.create({
  name: 'imageBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: el => el.dataset.src || el.querySelector('img')?.getAttribute('src') || '',
      },
      alt: {
        default: '',
        parseHTML: el => el.dataset.alt || el.querySelector('img')?.getAttribute('alt') || '',
      },
      width: {
        default: null,
        parseHTML: el => sanitizeWidth(el.dataset.width || el.querySelector('img')?.getAttribute('width')),
      },
      align: {
        default: 'center',
        parseHTML: el => sanitizeAlign(el.dataset.align),
      },
      caption: {
        default: '',
        parseHTML: el => el.dataset.caption || el.querySelector('figcaption')?.textContent?.trim() || '',
      },
    };
  },

  parseHTML() {
    return [{tag: 'figure[data-image-block]'}];
  },

  renderHTML({node}) {
    const {src, alt, width, align, caption, blockId} = node.attrs;
    const figureAttrs = {
      'data-image-block': '',
      'data-src': src || '',
      'data-align': sanitizeAlign(align),
      class: 'rich-image-block',
      ...(alt ? {'data-alt': alt} : {}),
      ...(width ? {'data-width': String(width)} : {}),
      ...(caption ? {'data-caption': caption} : {}),
      ...(blockId ? {'data-block-id': blockId} : {}),
    };
    const imgAttrs = {
      src: src || '',
      alt: alt || '',
      ...(width ? {width: String(width)} : {}),
      ...(storedImage.test(src || '') ? {loading: 'lazy', decoding: 'async', srcset: src + '?thumbnail=1'} : {}),
    };
    const children = [['img', imgAttrs]];
    if (caption) children.push(['figcaption', {}, caption]);
    return ['figure', figureAttrs, ...children];
  },

  addNodeView() {
    return ({node, editor, getPos}) => {
      let currentNode = node;
      let resizing = false;
      let editingCaption = false;
      let activeResizeCleanup = null;

      const dom = document.createElement('figure');
      dom.className = 'rich-image-block';
      dom.dataset.imageBlock = '';
      dom.contentEditable = 'false';

      const frame = document.createElement('div');
      frame.className = 'rich-image-frame';

      const img = document.createElement('img');
      img.draggable = false;
      img.addEventListener('dblclick', e => {
        e.stopPropagation();
        openLightbox(currentNode.attrs.src, currentNode.attrs.alt, currentNode.attrs.caption);
      });
      img.addEventListener('click', e => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        e.stopPropagation();
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
        editor.view.focus();
      });

      const sizeBadge = document.createElement('span');
      sizeBadge.className = 'rich-image-size-badge';
      sizeBadge.hidden = true;

      const leftHandle = document.createElement('div');
      leftHandle.className = 'rich-image-resize rich-image-resize-left';
      leftHandle.setAttribute('role', 'separator');
      leftHandle.setAttribute('aria-label', '拖动左侧调整图片宽度');
      leftHandle.setAttribute('aria-orientation', 'vertical');

      const rightHandle = document.createElement('div');
      rightHandle.className = 'rich-image-resize rich-image-resize-right';
      rightHandle.setAttribute('role', 'separator');
      rightHandle.setAttribute('aria-label', '拖动右侧调整图片宽度');
      rightHandle.setAttribute('aria-orientation', 'vertical');

      const cornerSpecs = [
        ['nw', -1, -1, '拖动左上角等比缩放图片'],
        ['ne', 1, -1, '拖动右上角等比缩放图片'],
        ['sw', -1, 1, '拖动左下角等比缩放图片'],
        ['se', 1, 1, '拖动右下角等比缩放图片'],
      ];
      const cornerHandles = cornerSpecs.map(([pos, dxDir, dyDir, label]) => {
        const el = document.createElement('div');
        el.className = `rich-image-corner rich-image-corner-${pos}`;
        el.setAttribute('role', 'separator');
        el.setAttribute('aria-label', label);
        return {el, dxDir, dyDir};
      });
      const allHandles = [leftHandle, rightHandle, ...cornerHandles.map(c => c.el)];

      const toolbar = document.createElement('div');
      toolbar.className = 'rich-image-toolbar';
      toolbar.setAttribute('role', 'toolbar');
      toolbar.setAttribute('aria-label', '图片操作');

      function updateAttrs(patch) {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {...currentNode.attrs, ...patch}));
      }

      const alignButtons = {};
      for (const [key, label] of [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rich-image-tool';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.append(svgIcon(ICONS[key]));
        btn.addEventListener('click', e => {
          e.stopPropagation();
          updateAttrs({align: key});
        });
        alignButtons[key] = btn;
        toolbar.append(btn);
      }

      const sep1 = document.createElement('span');
      sep1.className = 'rich-image-tool-sep';
      toolbar.append(sep1);

      const presetButtons = [];
      for (const pct of [50, 75, 100]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rich-image-tool rich-image-tool-text';
        btn.textContent = pct + '%';
        btn.title = pct === 100 ? '铺满内容宽度' : `设为 ${pct}% 宽度`;
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const maxW = Math.max(MIN_IMAGE_WIDTH, Math.round(dom.getBoundingClientRect().width));
          updateAttrs({width: pct === 100 ? null : Math.max(MIN_IMAGE_WIDTH, Math.round(maxW * (pct / 100)))});
        });
        presetButtons.push([pct, btn]);
        toolbar.append(btn);
      }

      const sep2 = document.createElement('span');
      sep2.className = 'rich-image-tool-sep';
      toolbar.append(sep2);

      const captionBtn = document.createElement('button');
      captionBtn.type = 'button';
      captionBtn.className = 'rich-image-tool';
      captionBtn.title = '添加图注';
      captionBtn.setAttribute('aria-label', '添加图注');
      captionBtn.append(svgIcon(ICONS.caption));
      captionBtn.addEventListener('pointerdown', e => {
        if (editingCaption) e.preventDefault();
      });
      captionBtn.addEventListener('mousedown', e => {
        if (editingCaption) e.preventDefault();
      });
      captionBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (editingCaption) {
          commitCaption(true);
        } else {
          startEditCaption(true);
        }
      });
      toolbar.append(captionBtn);

      const zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'rich-image-tool';
      zoomBtn.title = '查看大图';
      zoomBtn.setAttribute('aria-label', '查看大图');
      zoomBtn.append(svgIcon(ICONS.zoom));
      zoomBtn.addEventListener('click', e => {
        e.stopPropagation();
        openLightbox(currentNode.attrs.src, currentNode.attrs.alt, currentNode.attrs.caption);
      });
      toolbar.append(zoomBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'rich-image-tool rich-image-tool-danger';
      delBtn.title = '删除图片';
      delBtn.setAttribute('aria-label', '删除图片');
      delBtn.append(svgIcon(ICONS.trash));
      delBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos === 'number') {
          const tr = deleteBlockNode(editor.state, pos);
          if (tr) {
            editor.view.dispatch(tr);
            editor.view.focus();
          }
        }
      });
      toolbar.append(delBtn);

      const captionWrap = document.createElement('figcaption');
      captionWrap.className = 'rich-image-caption';

      const captionEditor = document.createElement('div');
      captionEditor.className = 'rich-image-caption-editor';

      const captionInput = document.createElement('textarea');
      captionInput.rows = 1;
      captionInput.className = 'rich-image-caption-input';
      captionInput.placeholder = '添加图片说明…';
      captionInput.maxLength = 240;
      captionInput.setAttribute('aria-label', '图片说明');

      const captionActions = document.createElement('div');
      captionActions.className = 'rich-image-caption-actions';

      const captionCount = document.createElement('span');
      captionCount.className = 'rich-image-caption-count';
      captionCount.hidden = true;

      const captionClearBtn = document.createElement('button');
      captionClearBtn.type = 'button';
      captionClearBtn.className = 'rich-image-caption-act';
      captionClearBtn.title = '清空内容';
      captionClearBtn.setAttribute('aria-label', '清空内容');
      captionClearBtn.append(svgIcon(ICONS.close, 12));

      const captionDoneBtn = document.createElement('button');
      captionDoneBtn.type = 'button';
      captionDoneBtn.className = 'rich-image-caption-act is-confirm';
      captionDoneBtn.title = '完成 (Enter)';
      captionDoneBtn.setAttribute('aria-label', '完成图注');
      captionDoneBtn.append(svgIcon(ICONS.check, 12));

      captionActions.append(captionCount, captionClearBtn, captionDoneBtn);
      captionEditor.append(captionInput, captionActions);

      const captionView = document.createElement('div');
      captionView.className = 'rich-image-caption-view';

      const captionText = document.createElement('span');
      captionText.className = 'rich-image-caption-text';

      const captionRemoveBtn = document.createElement('button');
      captionRemoveBtn.type = 'button';
      captionRemoveBtn.className = 'rich-image-caption-remove';
      captionRemoveBtn.title = '移除图注';
      captionRemoveBtn.setAttribute('aria-label', '移除图注');
      captionRemoveBtn.append(svgIcon(ICONS.close, 12));

      captionView.append(captionText, captionRemoveBtn);
      captionWrap.append(captionEditor, captionView);

      function autoSizeCaption() {
        captionInput.style.height = 'auto';
        captionInput.style.height = Math.min(120, Math.max(28, captionInput.scrollHeight)) + 'px';
        const len = captionInput.value.length;
        const showCount = len >= 180;
        captionCount.hidden = !showCount;
        captionEditor.dataset.count = showCount ? 'true' : 'false';
        if (showCount) captionCount.textContent = `${len}/240`;
        const hasVal = len > 0;
        captionClearBtn.title = hasVal ? '清空内容' : '关闭图注';
        captionClearBtn.setAttribute('aria-label', captionClearBtn.title);
      }

      function syncCaptionState() {
        const editable = editor.isEditable;
        const caption = currentNode.attrs.caption || '';
        const isEditing = editable && editingCaption;
        captionWrap.dataset.editing = isEditing ? 'true' : 'false';
        captionEditor.hidden = !isEditing;
        captionView.hidden = isEditing || !caption;
        captionRemoveBtn.hidden = !editable || !caption;
        captionView.title = editable ? '点击编辑图注' : '';
        captionWrap.hidden = !isEditing && !caption;
        captionBtn.setAttribute('aria-pressed', String(isEditing || Boolean(caption)));
        captionBtn.title = caption ? '编辑图注' : '添加图注';
        captionBtn.setAttribute('aria-label', captionBtn.title);
      }

      function startEditCaption(selectAll = false) {
        if (!editor.isEditable) return;
        editingCaption = true;
        captionInput.value = currentNode.attrs.caption || '';
        syncCaptionState();
        autoSizeCaption();
        captionInput.focus();
        if (selectAll) {
          captionInput.select();
        } else {
          const end = captionInput.value.length;
          captionInput.setSelectionRange(end, end);
        }
      }

      function commitCaption(refocusEditor = false) {
        if (!editingCaption) return;
        editingCaption = false;
        const next = captionInput.value.replace(/\r?\n+/g, ' ').trim();
        if (next !== (currentNode.attrs.caption || '')) {
          updateAttrs({caption: next});
        }
        syncCaptionState();
        if (refocusEditor && !editor.isDestroyed) editor.view.focus();
      }

      function cancelCaption() {
        editingCaption = false;
        captionInput.value = currentNode.attrs.caption || '';
        syncCaptionState();
        captionInput.blur();
        if (!editor.isDestroyed) editor.view.focus();
      }

      for (const btn of [captionClearBtn, captionDoneBtn]) {
        btn.addEventListener('pointerdown', e => {
          e.preventDefault();
          e.stopPropagation();
        });
        btn.addEventListener('mousedown', e => {
          e.preventDefault();
          e.stopPropagation();
        });
      }

      captionClearBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (captionInput.value.length > 0) {
          captionInput.value = '';
          autoSizeCaption();
          captionInput.focus();
        } else {
          cancelCaption();
        }
      });

      captionDoneBtn.addEventListener('click', e => {
        e.stopPropagation();
        commitCaption(true);
      });

      captionView.addEventListener('click', e => {
        if (!editor.isEditable || captionRemoveBtn.contains(e.target)) return;
        e.stopPropagation();
        startEditCaption(false);
      });

      captionRemoveBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (!editor.isEditable) return;
        editingCaption = false;
        captionInput.value = '';
        updateAttrs({caption: ''});
        syncCaptionState();
        if (!editor.isDestroyed) editor.view.focus();
      });

      captionInput.addEventListener('input', autoSizeCaption);
      captionInput.addEventListener('focus', () => {
        editingCaption = true;
        autoSizeCaption();
        syncCaptionState();
      });
      captionInput.addEventListener('blur', () => commitCaption(false));
      captionInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          commitCaption(false);
          if (typeof getPos === 'function') {
            const pos = getPos();
            if (typeof pos === 'number') {
              editor.chain().focus().setTextSelection(Math.min(pos + currentNode.nodeSize, editor.state.doc.content.size)).run();
            }
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelCaption();
        } else if (e.key === 'Backspace' && !e.isComposing && captionInput.value === '' && !(currentNode.attrs.caption || '')) {
          e.preventDefault();
          cancelCaption();
        }
      });

      function syncFrameWidth(w) {
        const px = Math.round(w || frame.getBoundingClientRect().width);
        if (px > 0) dom.style.setProperty('--rich-image-w', px + 'px');
      }
      img.addEventListener('load', () => syncFrameWidth());
      const frameResizeObserver = typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(entries => {
            const w = entries[0]?.contentRect?.width;
            if (w) syncFrameWidth(w);
          })
        : null;
      frameResizeObserver?.observe(frame);

      function bindResize(handle, dxDir, dyDir = 0) {
        handle.addEventListener('pointerdown', e => {
          if (!editor.isEditable || e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          try { handle.setPointerCapture(e.pointerId); } catch {}
          resizing = true;
          dom.dataset.resizing = 'true';
          document.body.classList.add('rich-image-is-resizing');

          const startX = e.clientX;
          const startY = e.clientY;
          const frameRect = frame.getBoundingClientRect();
          const startWidth = Math.round(frameRect.width);
          const startHeight = Math.max(1, frameRect.height);
          const aspect = startWidth / startHeight;
          const maxWidth = Math.max(MIN_IMAGE_WIDTH, Math.round(dom.getBoundingClientRect().width));
          const align = sanitizeAlign(currentNode.attrs.align);
          const hFactor = align === 'center' ? 2 : 1;
          let latestWidth = startWidth;

          function showWidth(w) {
            frame.style.width = w + 'px';
            syncFrameWidth(w);
            const pct = Math.min(100, Math.max(1, Math.round((w / maxWidth) * 100)));
            sizeBadge.textContent = `${w} px · ${pct}%`;
            sizeBadge.hidden = false;
          }
          showWidth(startWidth);

          function onMove(ev) {
            const dx = (ev.clientX - startX) * dxDir * hFactor;
            let delta = dx;
            if (dyDir !== 0) {
              const dyAsWidth = (ev.clientY - startY) * dyDir * aspect;
              if (Math.abs(dyAsWidth) > Math.abs(dx)) {
                delta = dyAsWidth;
              }
            }
            latestWidth = Math.round(Math.max(MIN_IMAGE_WIDTH, Math.min(maxWidth, startWidth + delta)));
            showWidth(latestWidth);
          }

          function finish(commit) {
            if (activeResizeCleanup === abortResize) activeResizeCleanup = null;
            resizing = false;
            delete dom.dataset.resizing;
            document.body.classList.remove('rich-image-is-resizing');
            sizeBadge.hidden = true;
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onCancel, true);
            window.removeEventListener('keydown', onEsc, true);
            if (commit && latestWidth !== currentNode.attrs.width) {
              updateAttrs({width: latestWidth >= maxWidth - 2 ? null : latestWidth});
            } else {
              sync(currentNode);
            }
          }

          function abortResize() { finish(false); }
          function onUp() { finish(true); }
          function onCancel() { finish(false); }
          function onEsc(ev) {
            if (ev.key === 'Escape') {
              ev.preventDefault();
              finish(false);
            }
          }

          activeResizeCleanup = abortResize;
          window.addEventListener('pointermove', onMove, true);
          window.addEventListener('pointerup', onUp, true);
          window.addEventListener('pointercancel', onCancel, true);
          window.addEventListener('keydown', onEsc, true);
        });
      }

      bindResize(leftHandle, -1, 0);
      bindResize(rightHandle, 1, 0);
      for (const {el, dxDir, dyDir} of cornerHandles) {
        bindResize(el, dxDir, dyDir);
      }

      frame.append(img, leftHandle, rightHandle, ...cornerHandles.map(c => c.el), sizeBadge, toolbar);
      dom.append(frame, captionWrap);

      function sync(n) {
        const editable = editor.isEditable;
        const align = sanitizeAlign(n.attrs.align);
        const width = sanitizeWidth(n.attrs.width);
        const src = n.attrs.src || '';
        const alt = n.attrs.alt || '';
        const caption = n.attrs.caption || '';

        dom.dataset.align = align;
        if (n.attrs.blockId) dom.dataset.blockId = n.attrs.blockId;
        else delete dom.dataset.blockId;

        if (!resizing) {
          frame.style.width = width ? width + 'px' : '';
          if (width) syncFrameWidth(width);
        }

        if (img.getAttribute('src') !== src) {
          img.src = src;
          if (storedImage.test(src)) {
            img.loading = 'lazy';
            img.decoding = 'async';
            img.srcset = src + '?thumbnail=1';
          } else {
            img.removeAttribute('srcset');
          }
        }
        img.alt = alt;

        for (const h of allHandles) h.hidden = !editable;
        for (const [key, btn] of Object.entries(alignButtons)) {
          btn.hidden = !editable;
          btn.setAttribute('aria-pressed', String(align === key));
        }
        sep1.hidden = !editable;
        for (const [, btn] of presetButtons) btn.hidden = !editable;
        sep2.hidden = !editable;
        captionBtn.hidden = !editable;
        delBtn.hidden = !editable;

        if (!editingCaption && captionInput.value !== caption) {
          captionInput.value = caption;
        }
        captionText.textContent = caption;
        syncCaptionState();
      }

      sync(currentNode);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          currentNode = updatedNode;
          sync(updatedNode);
          return true;
        },
        selectNode() {
          dom.classList.add('ProseMirror-selectednode');
        },
        deselectNode() {
          dom.classList.remove('ProseMirror-selectednode');
        },
        stopEvent(e) {
          return (
            toolbar.contains(e.target) ||
            allHandles.some(h => h.contains(e.target)) ||
            captionWrap.contains(e.target)
          );
        },
        ignoreMutation: () => true,
        destroy() {
          activeResizeCleanup?.();
          frameResizeObserver?.disconnect();
        },
      };
    };
  },
});
