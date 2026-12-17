import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import './document-info.css';

export function documentStats(text) {
  const chars = Array.from(text.replace(/\s/gu, '')).length;
  let words = 0;
  if (Intl.Segmenter) {
    const segments = new Intl.Segmenter('zh', { granularity: 'word' }).segment(text);
    for (const segment of segments) if (segment.isWordLike) words++;
  } else {
    words = text.match(/\p{Script=Han}|[\p{L}\p{N}]+/gu)?.length ?? 0;
  }
  return { chars, words };
}

export function DocumentInfoDialog({
  open,
  onClose,
  title,
  author,
  createdAt,
  updatedAt,
  edited,
  stats,
  count,
  countLabel,
  formatDate,
}) {
  const dialogRef = useRef(null);

  useEffect(() => {
    if (open) dialogRef.current?.showModal();
    else if (dialogRef.current?.open) dialogRef.current.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="rich-info-dialog"
      aria-labelledby="rich-info-title"
      onCancel={e => {
        e.preventDefault();
        onClose();
      }}
      onClick={e => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="rich-info-head">
        <h2 id="rich-info-title">文档信息</h2>
        <button type="button" className="rich-info-close" aria-label="关闭" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <dl className="rich-info-list">
        <div>
          <dt>文档名称</dt>
          <dd title={title}>{title}</dd>
        </div>
        {author && (
          <div>
            <dt>创建人</dt>
            <dd>{author}</dd>
          </div>
        )}
        <div>
          <dt>创建时间</dt>
          <dd>{createdAt == null ? '未知' : formatDate(createdAt)}</dd>
        </div>
        {edited && (
          <div>
            <dt>最近更新</dt>
            <dd>{formatDate(updatedAt)}</dd>
          </div>
        )}
        {Number.isInteger(count) && count >= 0 && (
          <div>
            <dt>{countLabel}</dt>
            <dd>{count.toLocaleString('zh-CN')}</dd>
          </div>
        )}
      </dl>
      {stats && <div className="rich-info-stats">
        <div>
          <strong>{stats.chars.toLocaleString('zh-CN')}</strong>
          <span>字数</span>
        </div>
        <div>
          <strong>{stats.words.toLocaleString('zh-CN')}</strong>
          <span>词数</span>
        </div>
        <div>
          <strong>{stats.chars > 0 ? Math.max(1, Math.ceil(stats.chars / 350)) + ' 分钟' : '< 1 分钟'}</strong>
          <span>预计阅读</span>
        </div>
      </div>}
    </dialog>
  );
}
