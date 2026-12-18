import React, { useEffect, useId, useRef, useState } from 'react';
import * as Pop from '@radix-ui/react-popover';
import {
  FileText, FilePenLine, Table2, Presentation, FileType2, ListChecks,
  ClipboardList, ChartColumn, NotebookPen, Files, FileCode2, Folder,
  CircleCheck, OctagonX, TriangleAlert, Info, Check, ChevronDown,
  Image as ImageIcon, FileArchive, FileAudio, FileVideo, FileSpreadsheet, Paperclip,
} from 'lucide-react';
import { EXTRA_GLYPH_COLORS, FILE_KINDS } from './utils';
import './dropdown.css';

const glyphs = {
  rich: FilePenLine, md: FileCode2, docx: FileText, xlsx: Table2,
  pptx: Presentation, pdf: FileType2, folder: Folder,
  meeting: NotebookPen, brief: ClipboardList, tasks: ListChecks, budget: ChartColumn,
  image: ImageIcon, archive: FileArchive, audio: FileAudio, video: FileVideo,
  csv: FileSpreadsheet, code: FileCode2, text: FileText, attachment: Paperclip,
};

export function Glyph({ kind, small = false }) {
  const Icon = glyphs[kind] || Files;
  const tone = FILE_KINDS[kind]?.color || EXTRA_GLYPH_COLORS[kind] || '#576b95';
  return (
    <span className={'glyph ' + (small ? 'sm' : '')} style={{ '--tone': tone }}>
      <Icon size={small ? 14 : 18} strokeWidth={1.9} />
    </span>
  );
}

export const PRODUCT_NAME = '即应文档';

export function Brand() {
  return (
    <span className="brand">
      <img src="/studio/jiying-logo.webp" width="28" height="28" alt="" />
      {PRODUCT_NAME}
    </span>
  );
}

export function Popup({
  trigger, children, side = 'bottom', align = 'start', className = '',
  open, onOpenChange, anchorRef, onOpenAutoFocus, onEscapeKeyDown,
  onCloseAutoFocus, onKeyDown, sideOffset = 8,
}) {
  return (
    <Pop.Root open={open} onOpenChange={onOpenChange}>
      {anchorRef && <Pop.Anchor virtualRef={anchorRef} />}
      <Pop.Trigger asChild>{trigger}</Pop.Trigger>
      <Pop.Portal>
        <Pop.Content
          onKeyDown={onKeyDown}
          onEscapeKeyDown={onEscapeKeyDown}
          onOpenAutoFocus={onOpenAutoFocus}
          className={'popover ' + className}
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={10}
          onCloseAutoFocus={onCloseAutoFocus ?? (e => e.preventDefault())}
        >
          {children}
        </Pop.Content>
      </Pop.Portal>
    </Pop.Root>
  );
}

export function Action({ children, onClick, disabled, selected, danger = false }) {
  return (
    <Pop.Close asChild>
      <button
        className={'action' + (danger ? ' action-destructive' : '')}
        data-selected={selected}
        data-variant={danger ? 'destructive' : undefined}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </Pop.Close>
  );
}

export function MenuSeparator() {
  return <hr className="menu-separator" />;
}

const toastIcons = { success: CircleCheck, error: OctagonX, warning: TriangleAlert, info: Info };

export function inferToastTone(message) {
  if (typeof message !== 'string') return 'success';
  if (/无法|失败|错误|无效|不支持|超过|找不到|不存在|已有同名|不能|冲突/.test(message)) return 'error';
  if (/请输入|未找到|仍有未保存|请复制/.test(message)) return 'warning';
  if (/已添加|已取消|已复制|已恢复|已移入|已重命名|已删除|已更新|已创建/.test(message)) return 'success';
  return 'info';
}

export function Toast({ message, tone }) {
  const resolved = tone || inferToastTone(message);
  const Icon = toastIcons[resolved] || Info;
  return (
    <div className="toast" data-tone={resolved} role={resolved === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function Dropdown({
  label, options, value, onChange, disabled = false, id, name,
  container, menuClassName = '', icon: Icon, align = 'start',
}) {
  const listId = useId();
  const list = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.findIndex(([key]) => key === value);
  const expanded = open && !disabled;

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (expanded) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [expanded, active]);

  function toggle(next) {
    if (next) setActive(Math.max(0, selected));
    setOpen(next);
  }

  function choose(index) {
    const option = options[index];
    setOpen(false);
    if (option && option[0] !== value) onChange(option[0]);
  }

  function keyDown(e) {
    const key = e.key;
    if (key === 'Tab') { setOpen(false); return; }
    if (expanded && (key === 'Enter' || key === ' ')) { e.preventDefault(); choose(active); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    e.preventDefault();
    setActive(
      key === 'Home' ? 0
        : key === 'End' ? options.length - 1
          : !expanded ? Math.max(0, selected)
            : Math.max(0, Math.min(options.length - 1, active + (key === 'ArrowDown' ? 1 : -1)))
    );
    setOpen(true);
  }

  return (
    <Pop.Root open={expanded} onOpenChange={toggle}>
      <Pop.Trigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-label={label}
          title={Icon ? label : undefined}
          aria-haspopup="listbox"
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={expanded && options[active] ? listId + '-' + active : undefined}
          className={'dropdown-trigger' + (Icon ? ' dropdown-icon' : '')}
          data-filtered={Icon ? selected > 0 : undefined}
          disabled={disabled}
          onKeyDown={keyDown}
        >
          {Icon ? <Icon size={16} aria-hidden="true" /> : <><span>{options[selected]?.[1]}</span><ChevronDown size={14} aria-hidden="true" /></>}
        </button>
      </Pop.Trigger>
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <Pop.Portal container={container?.current}>
        <Pop.Content
          asChild
          align={align}
          sideOffset={5}
          collisionPadding={10}
          onOpenAutoFocus={e => e.preventDefault()}
          onCloseAutoFocus={e => e.preventDefault()}
        >
          <div ref={list} id={listId} role="listbox" aria-label={label} className={'popover dropdown-list ' + menuClassName}>
            {options.map(([key, text], index) => (
              <div
                key={key}
                id={listId + '-' + index}
                role="option"
                aria-selected={index === selected}
                data-active={index === active}
                className="dropdown-option"
                onMouseMove={() => setActive(index)}
                onMouseDown={e => e.preventDefault()}
                onClick={() => choose(index)}
              >
                <span>{text}</span>
                {index === selected && <Check size={14} aria-hidden="true" />}
              </div>
            ))}
          </div>
        </Pop.Content>
      </Pop.Portal>
    </Pop.Root>
  );
}

export function Tool({ icon: Icon, label, onClick, active, disabled, children, ...props }) {
  return (
    <button
      type="button"
      className={'tool ' + (active ? 'active' : '')}
      title={label}
      aria-label={label}
      disabled={disabled}
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
      {...props}
    >
      {Icon && <Icon size={16} strokeWidth={1.65} />}
      {children}
    </button>
  );
}
