import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Dropdown } from '../ui';

export function DeleteFileDialog({ file, canRestore, busy, onClose, onConfirm }) {
  const ref = useRef(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="knowledge-dialog workspace-menu"
      aria-labelledby="delete-file-title"
      onCancel={e => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={e => {
          e.preventDefault();
          onConfirm(file.key);
        }}
      >
        <h2 id="delete-file-title">删除文件</h2>
        <p>
          将「{file.name}」移入回收站？
          {canRestore ? '之后可以恢复。' : '删除后，只有所有者或知识库管理员可以恢复。'}
        </p>
        <div className="dialog-footer">
          <button type="button" className="dialog-cancel" autoFocus disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="knowledge-delete" disabled={busy}>
            {busy ? '处理中…' : '删除'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function KnowledgeDialog({ dialog, nodes, locations, trail, busy, onClose, onSubmit, extension }) {
  const ref = useRef(null);
  const [target, setTarget] = useState(() =>
    nodes.some(n => n.id === locations[dialog.key]) ? locations[dialog.key] : nodes[0]?.id || '',
  );

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const source = nodes.find(n => n.id === locations[dialog.key]);
  const destination = nodes.find(n => n.id === target);
  const moveNote = destination?.library
    ? '移入后，文档由目标知识库统一管理。'
    : source?.library
      ? '移出知识库后，文档将归你所有。'
      : '';
  const basename = extension ? dialog.name.slice(0, -extension.length) : dialog.name;
  const nameLimit = dialog.key?.startsWith('rich:')
    ? 160
    : dialog.key?.startsWith('md:')
      ? 177
      : 255 - extension.length;
  const manageLabel = dialog.knowledge?.parent ? '目录' : '知识库';

  const title =
    dialog.manage === 'delete'
      ? '删除' + manageLabel
      : dialog.manage === 'rename'
        ? '重命名' + manageLabel
        : dialog.rename
          ? '重命名文件'
          : dialog.key
            ? '调整知识库归属'
            : dialog.parent
              ? '新建子目录'
              : '新建知识库';

  return (
    <dialog
      ref={ref}
      className="knowledge-dialog workspace-menu"
      aria-labelledby="knowledge-dialog-title"
      onCancel={e => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      {dialog.manage !== 'delete' && (
        <button type="button" className="dialog-close" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={16} />
        </button>
      )}
      <form onSubmit={onSubmit}>
        <h2 id="knowledge-dialog-title">{title}</h2>
        {dialog.manage === 'delete' ? (
          <p>确定删除「{dialog.knowledge.name}」？请确保其中没有文件或子目录。</p>
        ) : dialog.manage === 'rename' ? (
          <label>
            名称
            <input name="name" autoFocus required maxLength={100} defaultValue={dialog.knowledge.name} />
          </label>
        ) : dialog.rename ? (
          <label>
            文件名
            <span className="rename-filename">
              <input
                name="name"
                autoFocus
                required
                aria-describedby={extension ? 'rename-file-extension' : undefined}
                maxLength={nameLimit}
                defaultValue={basename}
                onFocus={e => e.target.select()}
              />
              {extension && (
                <span id="rename-file-extension" aria-label={'文件格式 ' + extension}>
                  {extension}
                </span>
              )}
            </span>
          </label>
        ) : dialog.key ? (
          <>
            <p>{dialog.name}</p>
            <section className="knowledge-target">
              <label htmlFor="knowledge-target">目标位置</label>
              <Dropdown
                id="knowledge-target"
                label="目标位置"
                name="target"
                container={ref}
                menuClassName="workspace-menu"
                value={target}
                onChange={setTarget}
                disabled={busy}
                options={nodes.filter(n => n.role !== 'viewer').map(n => [n.id, trail(n.id).map(x => x.name).join(' / ')])}
              />
              {moveNote && target !== source?.id && <p className="access-hint">{moveNote}</p>}
            </section>
          </>
        ) : (
          <label>
            名称
            <input name="name" autoFocus required maxLength={100} />
          </label>
        )}
        <div className="dialog-footer">
          <button
            type="button"
            className="dialog-cancel"
            onClick={onClose}
            autoFocus={dialog.manage === 'delete'}
            disabled={busy}
          >
            取消
          </button>
          <button className={dialog.manage === 'delete' ? 'knowledge-delete' : 'newbtn'} disabled={busy}>
            {busy ? '处理中…' : dialog.manage === 'delete' ? '删除' : '确认'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
