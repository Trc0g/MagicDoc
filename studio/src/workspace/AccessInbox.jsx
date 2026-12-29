import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { workspaceFetch } from '../session';
import { extOf, fileURL } from '../files';
import { Glyph, Popup } from '../ui';
import { formatTimestamp } from '../utils';
import './access-inbox.css';

const endpoint = '/studio/api/personal/access-requests';

export function AccessInbox({ notify }) {
  const [inbox, setInbox] = useState({ total: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(null);

  const refresh = useCallback(async () => {
    if (document.hidden || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await workspaceFetch(endpoint, {
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (controller.signal.aborted) return;
      setInbox(data);
      setFailed(false);
      if (!data.total) setOpen(false);
    } catch {
      // A failed background check should not interrupt work or imply an empty inbox.
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      pending.current?.abort();
    };
  }, [refresh]);

  async function decide({ key, id, role, requestedAt }, action) {
    if (busy) return;
    setBusy(true);
    // Don't let a background read that started before this decision restore the row.
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await workspaceFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, id, role, requestedAt, action }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (response.status === 409) {
        notify('申请已变更或已处理，正在刷新列表', 'warning');
      } else if (!response.ok || !data.ok) {
        notify(data.error || '无法处理申请，请稍后重试', 'error');
      } else {
        setInbox(prev => ({
          total: prev.total - 1,
          items: prev.items.filter(item => item.key !== key || item.id !== id),
        }));
        if (inbox.total === 1) setOpen(false);
        notify(action === 'approve' ? '已同意访问申请' : '已拒绝访问申请');
      }
    } catch {
      if (!controller.signal.aborted) notify('无法确认处理结果，正在刷新列表', 'warning');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
        refresh();
      }
    }
  }

  if (!inbox.total) return null;
  const count = inbox.total + ' 条待处理申请';
  return (
    <Popup
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (next) refresh();
      }}
      align="end"
      className="access-inbox"
      trigger={
        <button type="button" className="access-inbox-trigger" aria-label="访问申请" aria-description={count} title={count}>
          <Bell size={16} />
          访问申请
          <span>{inbox.total > 99 ? '99+' : inbox.total}</span>
        </button>
      }
    >
      <header>
        <strong>访问申请</strong>
        <span>{inbox.total} 条待处理</span>
        <button type="button" className="tool" aria-label="关闭访问申请" onClick={() => setOpen(false)}>
          <X size={16} />
        </button>
      </header>
      {failed && <div role="status">无法更新申请列表<button type="button" onClick={refresh}>重试</button></div>}
      <ul aria-busy={busy}>
        {inbox.items.map(item => {
          const kind = item.key.startsWith('office:') ? extOf(item.name) : item.key.split(':')[0];
          return (
            <li key={item.key + ':' + item.id}>
              <div className="access-inbox-person">
                <b title={item.user}>{item.user}</b>
                <span>{item.role === 'editor' ? '申请编辑' : '申请查看'}</span>
                {!!item.requestedAt && <time>{formatTimestamp(item.requestedAt)}</time>}
              </div>
              <div className="access-inbox-decision">
                <a href={fileURL(item.key)} target="_blank" rel="noopener" title={item.name}>
                  <Glyph kind={kind} small />
                  <span>{item.name || '无标题文档'}</span>
                </a>
                <button type="button" disabled={busy || failed} onClick={() => decide(item, 'reject')}>拒绝</button>
                <button type="button" disabled={busy || failed} onClick={() => decide(item, 'approve')}>同意</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Popup>
  );
}
