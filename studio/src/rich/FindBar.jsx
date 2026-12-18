import React from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';

export function FindBar({ query, onQueryChange, hitCount, activeHit, onFind, onClose }) {
  return (
    <form
      className="rich-find"
      role="search"
      aria-label="查找正文"
      onSubmit={e => {
        e.preventDefault();
        onFind(1);
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <Search size={14} className="rich-find-icon" aria-hidden="true" />
      <input
        autoFocus
        aria-label="查找正文"
        placeholder="查找正文…"
        value={query}
        onChange={e => onQueryChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            onFind(-1);
          }
        }}
      />
      {query && (
        <span className="rich-find-count" aria-live="polite">
          {hitCount ? `${activeHit >= 0 ? activeHit + 1 : 0}/${hitCount}` : '0/0'}
        </span>
      )}
      <button
        type="button"
        className="rich-find-btn"
        aria-label="上一个"
        title="上一个 (Shift+Enter)"
        disabled={!hitCount}
        onClick={() => onFind(-1)}
      >
        <ChevronUp size={15} />
      </button>
      <button
        type="submit"
        className="rich-find-btn"
        aria-label="下一个"
        title="下一个 (Enter)"
        disabled={!hitCount}
      >
        <ChevronDown size={15} />
      </button>
      <button
        type="button"
        className="rich-find-btn"
        aria-label="关闭查找"
        title="关闭 (Esc)"
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </form>
  );
}
