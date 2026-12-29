import {Node} from '@tiptap/core';
import {NodeSelection, Plugin, TextSelection} from '@tiptap/pm/state';
import {storedImage} from './media';
import {deleteBlockNode} from './block-ops';

const editableSyncMap = new WeakMap();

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

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        view() {
          let lastEditable = editor.isEditable;
          return {
            update() {
              const nextEditable = editor.isEditable;
              if (nextEditable === lastEditable) return;
              lastEditable = nextEditable;
              const listeners = editableSyncMap.get(editor);
              if (listeners) {
                for (const fn of listeners) fn();
              }
            },
          };
        },
      }),
    ];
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
        if (editingCaption) commitCaption(false);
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
      captionBtn.title = '图片描述';
      captionBtn.setAttribute('aria-label', '图片描述');
      captionBtn.append(svgIcon(ICONS.caption));
      captionBtn.addEventListener('pointerdown', e => {
        e.preventDefault();
        e.stopPropagation();
      });
      captionBtn.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
      });
      captionBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (!editingCaption) startEditCaption();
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

      const CAPTION_MAX = 240;
      let captionDirty = false;
      let captionEditLimit = CAPTION_MAX;
      let pendingBackspaceClose = false;

      const captionWrap = document.createElement('figcaption');
      captionWrap.className = 'rich-image-caption';
      captionWrap.dataset.replicatedValue = '';

      const captionInput = document.createElement('textarea');
      captionInput.className = 'rich-image-caption-input';
      captionInput.rows = 1;
      captionInput.maxLength = CAPTION_MAX;
      captionInput.placeholder = '输入图片描述';
      captionInput.setAttribute('aria-label', '图片描述');
      captionInput.spellcheck = false;

      captionWrap.append(captionInput);

      function captionMaxLength() {
        return editingCaption
          ? captionEditLimit
          : Math.max(CAPTION_MAX, (currentNode.attrs.caption || '').length);
      }

      function beginCaptionEdit(baseText) {
        editingCaption = true;
        captionDirty = false;
        pendingBackspaceClose = false;
        captionEditLimit = Math.max(CAPTION_MAX, (baseText || '').length);
      }

      function syncCaptionMirror(value) {
        captionWrap.dataset.replicatedValue = value || '';
      }

      function writeCaptionText(text) {
        const value = text || '';
        if (captionInput.value !== value) {
          captionInput.value = value;
        }
        syncCaptionMirror(value);
      }

      function focusCaptionInput(atEnd = true) {
        captionInput.focus({preventScroll: true});
        if (atEnd) {
          const end = captionInput.value.length;
          captionInput.setSelectionRange(end, end);
        }
      }

      function focusSafeAfterImage() {
        if (editor.isDestroyed) return;
        if (typeof getPos === 'function') {
          const pos = getPos();
          if (typeof pos === 'number') {
            const {state} = editor;
            const afterPos = Math.min(pos + currentNode.nodeSize, state.doc.content.size);
            const $after = state.doc.resolve(afterPos);
            const nextText = TextSelection.findFrom($after, 1, true);
            if (nextText) {
              editor.view.dispatch(state.tr.setSelection(nextText).scrollIntoView());
              editor.view.focus();
              return;
            }
            const paragraph = state.schema.nodes.paragraph;
            if (paragraph) {
              const tr = state.tr.insert(afterPos, paragraph.create());
              tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
              editor.view.dispatch(tr.scrollIntoView());
              editor.view.focus();
              return;
            }
            const prevText = TextSelection.findFrom($after, -1, true);
            if (prevText) {
              editor.view.dispatch(state.tr.setSelection(prevText).scrollIntoView());
              editor.view.focus();
              return;
            }
          }
        }
        editor.view.focus();
      }

      function syncCaptionState() {
        const editable = editor.isEditable;
        const caption = currentNode.attrs.caption || '';
        const isEditing = editable && editingCaption;
        captionInput.readOnly = !editable;
        captionInput.tabIndex = editable ? 0 : -1;
        captionInput.maxLength = captionMaxLength();
        dom.dataset.captionEditing = isEditing ? 'true' : 'false';
        captionWrap.dataset.editing = isEditing ? 'true' : 'false';
        captionWrap.hidden = !isEditing && !caption;
        captionBtn.setAttribute('aria-pressed', String(isEditing || Boolean(caption)));
        captionBtn.title = caption ? '编辑图片描述' : '添加图片描述';
        captionBtn.setAttribute('aria-label', captionBtn.title);
      }

      function startEditCaption() {
        if (!editor.isEditable) return;
        const initial = currentNode.attrs.caption || '';
        beginCaptionEdit(initial);
        writeCaptionText(initial);
        syncCaptionState();
        focusCaptionInput(true);
        captionWrap.scrollIntoView({block: 'nearest'});
        requestAnimationFrame(() => {
          if (editingCaption && document.activeElement !== captionInput) {
            focusCaptionInput(true);
          }
        });
      }

      function commitCaption(refocusEditor = false) {
        if (!editingCaption) return;
        const wasDirty = captionDirty;
        const limit = captionEditLimit;
        editingCaption = false;
        captionDirty = false;
        pendingBackspaceClose = false;
        captionEditLimit = CAPTION_MAX;
        const saved = currentNode.attrs.caption || '';
        if (wasDirty && editor.isEditable) {
          const next = captionInput.value.replace(/\r?\n+/g, ' ').trim().slice(0, limit);
          writeCaptionText(next);
          if (next !== saved) {
            updateAttrs({caption: next});
          }
        } else {
          writeCaptionText(saved);
        }
        syncCaptionState();
        if (refocusEditor && !editor.isDestroyed) editor.view.focus();
      }

      function cancelCaption() {
        editingCaption = false;
        captionDirty = false;
        pendingBackspaceClose = false;
        captionEditLimit = CAPTION_MAX;
        writeCaptionText(currentNode.attrs.caption || '');
        syncCaptionState();
        captionInput.blur();
        if (!editor.isDestroyed) editor.view.focus();
      }

      captionWrap.addEventListener('pointerdown', e => {
        if (!editor.isEditable) return;
        e.stopPropagation();
      });
      captionWrap.addEventListener('mousedown', e => {
        if (!editor.isEditable) return;
        e.stopPropagation();
      });
      captionWrap.addEventListener('click', e => {
        if (!editor.isEditable) return;
        e.stopPropagation();
        if (e.target === captionWrap && document.activeElement !== captionInput) {
          focusCaptionInput(true);
        } else if (!editingCaption) {
          beginCaptionEdit(captionInput.value || currentNode.attrs.caption || '');
          syncCaptionState();
        }
      });
      captionInput.addEventListener('input', e => {
        if (!editor.isEditable) {
          writeCaptionText(currentNode.attrs.caption || '');
          return;
        }
        if (!editingCaption) {
          beginCaptionEdit(currentNode.attrs.caption || '');
          syncCaptionState();
        }
        captionDirty = true;
        if (captionInput.value !== '') pendingBackspaceClose = false;
        if (!e.isComposing && /[\r\n]/.test(captionInput.value)) {
          const pos = captionInput.selectionStart ?? captionInput.value.length;
          const cleaned = captionInput.value.replace(/\r?\n+/g, ' ').slice(0, captionMaxLength());
          const nextPos = Math.min(pos, cleaned.length);
          captionInput.value = cleaned;
          captionInput.setSelectionRange(nextPos, nextPos);
        }
        syncCaptionMirror(captionInput.value);
      });
      captionInput.addEventListener('compositionend', () => {
        if (!editor.isEditable) return;
        captionDirty = true;
        if (captionInput.value !== '') pendingBackspaceClose = false;
        if (/[\r\n]/.test(captionInput.value)) {
          captionInput.value = captionInput.value.replace(/\r?\n+/g, ' ').slice(0, captionMaxLength());
        }
        syncCaptionMirror(captionInput.value);
      });
      captionInput.addEventListener('focus', () => {
        if (!editor.isEditable) return;
        if (!editingCaption) {
          beginCaptionEdit(captionInput.value || currentNode.attrs.caption || '');
          syncCaptionState();
        }
      });
      captionInput.addEventListener('blur', () => commitCaption(false));
      captionInput.addEventListener('keydown', e => {
        if (!editor.isEditable) return;
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          commitCaption(false);
          focusSafeAfterImage();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelCaption();
        } else if (e.key === 'Backspace' && !e.isComposing && captionInput.value === '') {
          e.preventDefault();
          e.stopPropagation();
          pendingBackspaceClose = true;
        }
      });
      captionInput.addEventListener('keyup', e => {
        if (!editor.isEditable) return;
        if (e.key === 'Backspace' && pendingBackspaceClose) {
          e.preventDefault();
          e.stopPropagation();
          pendingBackspaceClose = false;
          if (editingCaption && captionInput.value === '') {
            commitCaption(false);
            focusSafeAfterImage();
          }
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

        if (!editable && resizing) {
          activeResizeCleanup?.();
        }

        if (!editable) {
          editingCaption = false;
          captionDirty = false;
          pendingBackspaceClose = false;
          captionEditLimit = CAPTION_MAX;
          writeCaptionText(caption);
          if (document.activeElement === captionInput) {
            captionInput.blur();
          }
        } else if (!editingCaption) {
          writeCaptionText(caption);
        } else if (!captionDirty && captionInput.value !== caption) {
          const sel = captionInput.selectionStart ?? caption.length;
          captionEditLimit = Math.max(CAPTION_MAX, caption.length);
          writeCaptionText(caption);
          if (document.activeElement === captionInput) {
            const clamped = Math.min(sel, caption.length);
            captionInput.setSelectionRange(clamped, clamped);
          }
        }
        syncCaptionState();
      }

      let editableListeners = editableSyncMap.get(editor);
      if (!editableListeners) {
        editableListeners = new Set();
        editableSyncMap.set(editor, editableListeners);
      }
      const onEditableChange = () => sync(currentNode);
      editableListeners.add(onEditableChange);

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
          editableSyncMap.get(editor)?.delete(onEditableChange);
          activeResizeCleanup?.();
          frameResizeObserver?.disconnect();
        },
      };
    };
  },
});
