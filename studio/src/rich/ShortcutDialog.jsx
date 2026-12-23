import React, { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { groups, keyLabels } from '../../../editor/web-apps/apps/richtexteditor/shortcuts';

export function ShortcutDialog({ onClose, readOnly }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} className="rich-info-dialog rich-shortcuts" aria-labelledby="shortcut-title"
      onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <div className="rich-info-head">
        <h2 id="shortcut-title"><Keyboard size={19} />快捷键</h2>
        <button className="rich-info-close" aria-label="关闭快捷键" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="rich-key-groups">
        {Object.entries(groups).map(([name, items]) => {
          const labels = Object.keys(items).filter(label => !readOnly || ['查找', '快捷键', '关闭面板', '查找下一项', '查找上一项'].includes(label));
          return labels.length > 0 && <section key={name}>
            <h3>{name}</h3>
            <dl>{labels.map(label => <div key={label}>
              <dt>{label}</dt>
              <dd>{keyLabels(label).map(key => <kbd key={key}>{key}</kbd>)}</dd>
            </div>)}</dl>
          </section>;
        })}
      </div>
    </dialog>
  );
}
