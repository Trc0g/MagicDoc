import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Replace, Search, X } from 'lucide-react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { composing, toolTitle } from '../../../editor/web-apps/apps/richtexteditor/shortcuts';

const findKey = new PluginKey('richFindHighlight');
export const findHighlight = new Plugin({
  key: findKey,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, previous) => tr.getMeta(findKey) ?? previous.map(tr.mapping, tr.doc),
  },
  props: { decorations: state => findKey.getState(state) },
});

// Inline formatting splits text nodes. Join adjacent runs only, never match
// through an image, a hard break, or a block boundary.
function matches(doc, query) {
  const hits = [];
  if (!query) return hits;
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu');
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return;
    let text = '', start;
    function scan() {
      for (const match of text.matchAll(pattern)) {
        const from = start + match.index;
        hits.push({ from, to: from + match[0].length });
      }
      text = '';
    }
    block.forEach((node, offset) => {
      if (!node.isText) return scan();
      if (!text) start = pos + 1 + offset;
      text += node.text;
    });
    scan();
    return false;
  });
  return hits;
}

function decorate(editor, set) {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(findKey, set).setMeta('addToHistory', false));
}

export function FindBar({ editor, request, readOnly, onClose }) {
  const input = useRef(null);
  const [query, setQuery] = useState(request.text);
  const [replacement, setReplacement] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(0);
  const doc = editor.state.doc;
  const hits = useMemo(() => matches(doc, query), [doc, query]);
  const active = index < hits.length ? index : 0;
  const reveal = useRef(true);

  useEffect(() => {
    setExpanded(request.replace && !readOnly);
    if (request.text) setQuery(request.text);
    setIndex(0);
    reveal.current = true;
    input.current.focus();
    input.current.select();
  }, [request, readOnly]);

  useEffect(() => () => decorate(editor, DecorationSet.empty), [editor]);
  useEffect(() => {
    if (editor.isDestroyed || editor.state.doc !== doc) return;
    const marks = hits.map(({ from, to }, i) => Decoration.inline(from, to, {
      class: i === active ? 'rich-find-match rich-find-current' : 'rich-find-match',
    }));
    decorate(editor, DecorationSet.create(doc, marks));
    if (reveal.current && hits.length) {
      editor.view.dom.querySelector('.rich-find-current')?.scrollIntoView({ block: 'center' });
      reveal.current = false;
    }
  }, [editor, hits, doc, active, request]);

  function move(step) {
    if (!hits.length || editor.isDestroyed || editor.state.doc !== doc) return;
    const next = (active + step + hits.length) % hits.length;
    setIndex(next);
    editor.chain().setTextSelection(hits[next]).scrollIntoView().run();
  }

  function replace(all) {
    if (editor.isDestroyed || !editor.isEditable || readOnly || !hits.length || editor.state.doc !== doc) return;
    // Work backwards so all ranges refer to the same snapshot. Keep the
    // normal ProseMirror steps for rebasing and a single undo history event.
    const tr = closeHistory(editor.state.tr);
    const targets = all ? hits : [hits[active]];
    for (let i = targets.length - 1; i >= 0; i--) {
      const { from, to } = targets[i];
      tr.insertText(replacement, from, to);
    }
    const after = hits[active].from + replacement.length;
    const next = all ? 0 : matches(tr.doc, query).findIndex(hit => hit.from >= after);
    setIndex(Math.max(0, next));
    reveal.current = true;
    editor.view.dispatch(tr);
    editor.view.dispatch(closeHistory(editor.state.tr));
  }

  return (
    <div className="rich-find" role="search" aria-label="查找正文" onKeyDown={e => {
      if (composing(e.nativeEvent)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        if (e.target === input.current) move(e.shiftKey ? -1 : 1);
        else replace(false);
      }
    }}>
      <div className="rich-find-row">
        <Search size={14} className="rich-find-icon" aria-hidden="true" />
        <input ref={input} aria-label="查找正文" placeholder="查找正文…" value={query}
          onChange={e => { reveal.current = true; setQuery(e.target.value); setIndex(0); }} />
        {query && <span className="rich-find-count" aria-live="polite">{hits.length ? active + 1 : 0}/{hits.length}</span>}
        <button className="rich-find-btn" aria-label="上一个" title="上一个 (Shift+Enter)" disabled={!hits.length} onClick={() => move(-1)}>
          <ChevronUp size={15} />
        </button>
        <button className="rich-find-btn" aria-label="下一个" title="下一个 (Enter)" disabled={!hits.length} onClick={() => move(1)}>
          <ChevronDown size={15} />
        </button>
        {!readOnly && <button className="rich-find-btn" aria-label="查找替换" title={toolTitle('查找替换')}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Replace size={15} /></button>}
        <button className="rich-find-btn" aria-label="关闭查找" title="关闭 (Esc)" onClick={onClose}><X size={14} /></button>
      </div>
      {expanded && !readOnly && <div className="rich-find-row">
        <Replace size={14} className="rich-find-icon" aria-hidden="true" />
        <input aria-label="替换为" placeholder="替换为…" value={replacement} onChange={e => setReplacement(e.target.value)} />
        <button className="rich-find-btn" disabled={!hits.length} onClick={() => replace(false)}>替换</button>
        <button className="rich-find-btn" disabled={!hits.length} onClick={() => replace(true)}>全部替换</button>
      </div>}
    </div>
  );
}
