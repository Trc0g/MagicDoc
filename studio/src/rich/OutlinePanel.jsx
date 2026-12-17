import React from 'react';
import { X } from 'lucide-react';

export function OutlinePanel({ headings, onSelect, onClose }) {
  return (
    <section className="rich-outline" aria-label="文档大纲">
      <header>
        大纲
        <button aria-label="关闭大纲" onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      {headings.length ? (
        headings.map(h => (
          <button
            key={h.pos}
            style={{ paddingInlineStart: 8 + (h.level - 1) * 10 }}
            onClick={() => onSelect(h.pos)}
          >
            {h.text}
          </button>
        ))
      ) : (
        <small>输入的标题将展示在此</small>
      )}
    </section>
  );
}
