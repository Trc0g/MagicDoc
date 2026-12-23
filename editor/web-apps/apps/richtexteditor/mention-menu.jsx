import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {findMentionTrigger} from './mention';

const CACHE_TTL = 30000;
const MENU_WIDTH = 240;
const MENU_MAX_HEIGHT = 272;

export function MentionMenu({editor, enabled, loadUsers, onSelect, keyHandlerRef}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dismissedFrom, setDismissedFrom] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [position, setPosition] = useState(null);
  const menuRef = useRef(null);
  const fetchedAtRef = useRef(0);
  const inflightRef = useRef(null);

  const trigger = useMemo(() => {
    if (!enabled || !editor || editor.isDestroyed || !editor.isEditable) return null;
    return findMentionTrigger(editor.state);
  }, [enabled, editor, editor?.state]);

  const active = trigger && trigger.from !== dismissedFrom ? trigger : null;

  useEffect(() => {
    if (dismissedFrom !== null && (!trigger || trigger.from !== dismissedFrom)) {
      setDismissedFrom(null);
    }
  }, [trigger?.from, dismissedFrom]);

  const fetchCandidates = useCallback(() => {
    if (!loadUsers || inflightRef.current) return;
    setLoading(true);
    setError('');
    const request = Promise.resolve(loadUsers())
      .then(result => {
        setData(result);
        fetchedAtRef.current = Date.now();
      })
      .catch(e => {
        setError(e?.message || '无法加载成员列表');
      })
      .finally(() => {
        inflightRef.current = null;
        setLoading(false);
      });
    inflightRef.current = request;
  }, [loadUsers]);

  useEffect(() => {
    if (!active) return;
    const stale = !data || data.usersAvailable === false || Date.now() - fetchedAtRef.current > CACHE_TTL;
    if (stale) fetchCandidates();
  }, [Boolean(active), data, fetchCandidates]);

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
      const nextChar = editor.state.doc.textBetween(
        active.to,
        Math.min(editor.state.doc.content.size, active.to + 1),
        '',
        '',
      );
      const nodes = [{type: 'mention', attrs: {id: user.id, label: user.name}}];
      if (nextChar !== ' ') nodes.push({type: 'text', text: ' '});
      editor.chain().focus().insertContentAt({from: active.from, to: active.to}, nodes).run();
      onSelect?.(user, data);
    },
    [active, editor, onSelect, data],
  );

  useEffect(() => {
    if (!keyHandlerRef) return;
    if (!active) {
      keyHandlerRef.current = null;
      return;
    }
    keyHandlerRef.current = e => {
      if (e.isComposing || e.keyCode === 229) return false;
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedFrom(active.from);
        return true;
      }
      if (!filtered.length) return false;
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
      setDismissedFrom(active.from);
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
        {data?.usersAvailable === false && <small>通讯录暂不可用</small>}
      </div>
      <div className="rich-mention-list">
        {loading && !data ? (
          <div className="rich-mention-empty">正在加载成员…</div>
        ) : error && !data ? (
          <div className="rich-mention-empty">{error}</div>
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
    </div>,
    document.body,
  );
}
