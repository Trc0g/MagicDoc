import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Send} from 'lucide-react';
import {findMentionTrigger} from './mention';
import {advanceTriggerSession} from './slash-range';

const MENU_WIDTH = 240;
const MENU_MAX_HEIGHT = 310;
const CARD_WIDTH = 228;
const CARD_EST_HEIGHT = 104;

export function MentionMenu({editor, enabled, candidates, onSelect, keyHandlerRef}) {
  const {data, loading, error, ensureLoaded, retry} = candidates;
  const [armedFrom, setArmedFrom] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [shouldNotify, setShouldNotify] = useState(false);
  const [position, setPosition] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!enabled || !editor || editor.isDestroyed || !editor.isEditable) {
      setArmedFrom(null);
      return;
    }
    const onTx = ({transaction}) => {
      const next = findMentionTrigger(editor.state);
      setArmedFrom(prev => advanceTriggerSession(prev, transaction, next, 'openMention'));
    };
    editor.on('transaction', onTx);
    return () => {
      editor.off('transaction', onTx);
    };
  }, [enabled, editor, editor?.isEditable]);

  const active = useMemo(() => {
    if (!enabled || !editor || editor.isDestroyed || !editor.isEditable || armedFrom === null) return null;
    const hit = findMentionTrigger(editor.state);
    return hit && hit.from === armedFrom ? hit : null;
  }, [enabled, editor, editor?.state, armedFrom]);

  useEffect(() => {
    if (!active) {
      setShouldNotify(false);
      return;
    }
    ensureLoaded();
  }, [Boolean(active), ensureLoaded]);

  const filtered = useMemo(() => {
    const list = data?.users || [];
    const needle = (active?.query || '').trim().toLowerCase();
    if (!needle) return list;
    return list.filter(u => (u.name || '').toLowerCase().includes(needle));
  }, [data, active?.query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [active?.from, active?.query]);

  useEffect(() => {
    if (selectedIndex >= filtered.length && filtered.length > 0) {
      setSelectedIndex(filtered.length - 1);
    }
  }, [filtered.length, selectedIndex]);

  const pick = useCallback(
    user => {
      if (!active || !user || !editor || editor.isDestroyed || !editor.isEditable) return;
      const doc = editor.state.doc;
      if (
        active.from < 0 ||
        active.to > doc.content.size ||
        active.from >= active.to ||
        doc.textBetween(active.from, active.to, '\uFFFC', '\uFFFC') !== '@' + active.query
      ) {
        return;
      }
      const nextChar = doc.textBetween(
        active.to,
        Math.min(doc.content.size, active.to + 1),
        '',
        '',
      );
      const nodes = [{type: 'mention', attrs: {id: user.id, label: user.name}}];
      if (nextChar !== ' ') nodes.push({type: 'text', text: ' '});
      const notifyTarget = shouldNotify;
      setArmedFrom(null);
      editor.chain().focus().insertContentAt({from: active.from, to: active.to}, nodes).run();
      onSelect?.(user, data, notifyTarget);
    },
    [active, editor, onSelect, data, shouldNotify],
  );

  useEffect(() => {
    if (!keyHandlerRef) return;
    if (!active) {
      keyHandlerRef.current = null;
      return;
    }
    keyHandlerRef.current = e => {
      if (e.isComposing || e.keyCode === 229) return false;
      const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && e.key === 'Escape') {
        e.preventDefault();
        setArmedFrom(null);
        return true;
      }
      if (!plain || !filtered.length) return false;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(i => (i + 1) % filtered.length);
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(i => (i - 1 + filtered.length) % filtered.length);
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(filtered[selectedIndex] || filtered[0]);
        return true;
      }
      return false;
    };
    return () => {
      keyHandlerRef.current = null;
    };
  }, [active, filtered, selectedIndex, pick, keyHandlerRef]);

  useLayoutEffect(() => {
    if (!active || !editor || editor.isDestroyed) {
      setPosition(null);
      return;
    }
    const updatePosition = () => {
      if (editor.isDestroyed) return;
      try {
        const coords = editor.view.coordsAtPos(active.from);
        const left = Math.min(Math.max(8, coords.left), Math.max(8, window.innerWidth - MENU_WIDTH - 8));
        const spaceBelow = window.innerHeight - coords.bottom;
        const flipUp = spaceBelow < MENU_MAX_HEIGHT + 12 && coords.top > spaceBelow;
        if (flipUp) {
          setPosition({left, bottom: Math.max(8, window.innerHeight - coords.top + 6)});
        } else {
          setPosition({left, top: coords.bottom + 6});
        }
      } catch {
        setPosition(null);
      }
    };
    updatePosition();
    const scroller = editor.view.dom.closest('.rich-scroll');
    window.addEventListener('resize', updatePosition);
    scroller?.addEventListener('scroll', updatePosition, {passive: true});
    return () => {
      window.removeEventListener('resize', updatePosition);
      scroller?.removeEventListener('scroll', updatePosition);
    };
  }, [active?.from, active?.to, editor]);

  useEffect(() => {
    if (!active) return;
    const onPointerDown = e => {
      if (menuRef.current?.contains(e.target)) return;
      setArmedFrom(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [active?.from]);

  useEffect(() => {
    if (!active || !menuRef.current) return;
    menuRef.current.querySelector('[data-active="true"]')?.scrollIntoView({block: 'nearest'});
  }, [selectedIndex, active?.from, filtered.length]);

  if (!active || !position) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="popover rich-mention-menu"
      data-state="open"
      role="listbox"
      aria-label="提及成员"
      style={{
        position: 'fixed',
        left: position.left + 'px',
        ...(position.top != null ? {top: position.top + 'px'} : {bottom: position.bottom + 'px'}),
      }}
      onMouseDown={e => e.preventDefault()}
    >
      <div className="rich-mention-header">
        <span>{active.query ? `搜索 “${active.query}”` : '提及成员'}</span>
        {data?.usersAvailable === false && (
          <small>
            通讯录暂不可用
            <button type="button" className="rich-mention-retry" disabled={loading} onClick={() => retry?.()}>
              {loading ? '重试中…' : '重试'}
            </button>
          </small>
        )}
      </div>
      <div className="rich-mention-list">
        {loading && !data ? (
          <div className="rich-mention-empty">正在加载成员…</div>
        ) : error && !data ? (
          <div className="rich-mention-empty">
            <span>{error}</span>
            <button type="button" className="rich-mention-retry" disabled={loading} onClick={() => retry?.()}>
              重试
            </button>
          </div>
        ) : filtered.length ? (
          filtered.map((user, index) => (
            <button
              key={user.id}
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              data-active={index === selectedIndex}
              className="action rich-mention-item"
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => pick(user)}
            >
              <span className="rich-mention-avatar">
                {user.avatar ? (
                  <img src={user.avatar} referrerPolicy="no-referrer" alt="" />
                ) : (
                  Array.from(user.name || '?')[0]
                )}
              </span>
              <span className="rich-mention-name">{user.name}</span>
              {user.self && <span className="rich-mention-tag">我</span>}
            </button>
          ))
        ) : (
          <div className="rich-mention-empty">没有匹配的成员</div>
        )}
      </div>
      {data?.cards && !data?.reauthorize && (
        <div className="rich-mention-footer">
          <label className="rich-mention-notify">
            <input
              type="checkbox"
              checked={shouldNotify}
              onChange={e => setShouldNotify(e.target.checked)}
            />
            <span>发送即应通知</span>
          </label>
        </div>
      )}
    </div>,
    document.body,
  );
}

export function MentionPopover({active, accountId, candidates, onNotify, onClose}) {
  const {data, loading, error, ensureLoaded, retry} = candidates;
  const [sending, setSending] = useState(false);
  const [position, setPosition] = useState(null);
  const cardRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    setSending(false);
    ensureLoaded();
  }, [active, ensureLoaded]);

  useEffect(() => {
    const dom = active?.dom;
    if (!dom) return;
    dom.dataset.active = 'true';
    return () => {
      delete dom.dataset.active;
    };
  }, [active]);

  useLayoutEffect(() => {
    const dom = active?.dom;
    if (!dom || !dom.isConnected) {
      setPosition(null);
      return;
    }
    const updatePosition = () => {
      if (!dom.isConnected) {
        onClose?.();
        return;
      }
      const rect = dom.getBoundingClientRect();
      const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - CARD_WIDTH - 8));
      const spaceBelow = window.innerHeight - rect.bottom;
      const flipUp = spaceBelow < CARD_EST_HEIGHT + 12 && rect.top > spaceBelow;
      if (flipUp) {
        setPosition({left, bottom: Math.max(8, window.innerHeight - rect.top + 6)});
      } else {
        setPosition({left, top: rect.bottom + 6});
      }
    };
    updatePosition();
    const scroller = dom.closest('.rich-scroll');
    window.addEventListener('resize', updatePosition);
    scroller?.addEventListener('scroll', updatePosition, {passive: true});
    return () => {
      window.removeEventListener('resize', updatePosition);
      scroller?.removeEventListener('scroll', updatePosition);
    };
  }, [active, onClose]);

  useEffect(() => {
    if (!active) return;
    const onPointerDown = e => {
      if (cardRef.current?.contains(e.target) || active.dom?.contains(e.target)) return;
      onClose?.();
    };
    const onKeyDown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [active, onClose]);

  if (!active || !position) return null;

  const matched = (data?.users || []).find(
    u => u.id === active.id || (u.contactId && u.contactId === active.id),
  );
  const name = matched?.name || active.label || '用户';
  const avatar = matched?.avatar || '';
  const isSelf = matched ? !!matched.self : !!accountId && active.id === accountId;
  const canSend = !isSelf && !!data?.cards && !data?.reauthorize && (matched ? !!matched.canNotify : false);

  async function handleSend() {
    if (sending || !canSend) return;
    setSending(true);
    try {
      const ok = await onNotify?.(
        {id: matched?.id || active.id, mentionId: active.id, name, self: isSelf, canNotify: true},
        data,
      );
      if (ok !== false) onClose?.();
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <div
      ref={cardRef}
      className="popover rich-mention-card"
      data-state="open"
      role="dialog"
      aria-label={`@${name}`}
      style={{
        position: 'fixed',
        left: position.left + 'px',
        ...(position.top != null ? {top: position.top + 'px'} : {bottom: position.bottom + 'px'}),
      }}
      onMouseDown={e => e.preventDefault()}
    >
      <div className="rich-mention-card-person">
        <span className="rich-mention-avatar">
          {avatar ? <img src={avatar} referrerPolicy="no-referrer" alt="" /> : Array.from(name)[0]}
        </span>
        <span className="rich-mention-name">{name}</span>
        {isSelf && <span className="rich-mention-tag">我</span>}
      </div>
      {!isSelf && (
        <div className="rich-mention-card-actions">
          {loading && !data ? (
            <span className="rich-mention-card-hint">正在检查通知状态…</span>
          ) : canSend ? (
            <button
              type="button"
              className="rich-mention-send"
              disabled={sending}
              onClick={handleSend}
            >
              <Send size={13} aria-hidden="true" />
              <span>{sending ? '发送中…' : '发送即应通知'}</span>
            </button>
          ) : data?.reauthorize ? (
            <span className="rich-mention-card-hint">重新登录即应后可发送通知</span>
          ) : data?.usersAvailable === false ? (
            <span className="rich-mention-card-hint">
              通讯录暂不可用
              <button type="button" className="rich-mention-retry" disabled={loading} onClick={() => retry?.()}>
                {loading ? '重试中…' : '重试'}
              </button>
            </span>
          ) : error && !data ? (
            <span className="rich-mention-card-hint">
              {error}
              <button type="button" className="rich-mention-retry" disabled={loading} onClick={() => retry?.()}>
                重试
              </button>
            </span>
          ) : data?.cards ? (
            <span className="rich-mention-card-hint">对方暂无法接收通知</span>
          ) : null}
        </div>
      )}
    </div>,
    document.body,
  );
}
