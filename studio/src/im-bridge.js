import {account} from './session';
import {newClientID} from './client-id';

const PREVIEW_TARGETS = [
  {id:'preview-user-1', name:'张明', type:'direct', avatar:'', memberCount:0},
  {id:'preview-user-2', name:'林悦', type:'direct', avatar:'', memberCount:0},
  {id:'preview-user-3', name:'陈浩', type:'direct', avatar:'', memberCount:0},
  {id:'preview-group-1', name:'产品研发群', type:'group', avatar:'', memberCount:12},
  {id:'preview-group-2', name:'设计评审群', type:'group', avatar:'', memberCount:6},
  {id:'preview-group-3', name:'前端协作群', type:'group', avatar:'', memberCount:8},
];

function normalizeTarget(item) {
  if (!item?.id || !item?.name) return null;
  const rawType = String(item.type || '').toLowerCase();
  const type = rawType === 'group' ? 'group' : rawType === 'app' ? 'app' : 'direct';
  return {
    id: String(item.id),
    name: String(item.name),
    type,
    avatar: typeof item.avatar === 'string' ? item.avatar : '',
    memberCount: Number(item.memberCount ?? item.member_count ?? 0) || 0,
  };
}

export async function loadShareTargets(signal) {
  if (typeof window.magicdocIM?.listTargets === 'function') {
    const raw = await window.magicdocIM.listTargets({signal});
    const targets = Array.isArray(raw) ? raw.map(normalizeTarget).filter(Boolean) : [];
    return {mode: 'live', targets};
  }
  try {
    const response = await fetch('/api/client/conversations', {
      credentials: 'include',
      method: 'GET',
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      return {mode: 'unauthenticated', targets: [], message: '请先登录即应账号以加载用户和群聊'};
    }
    if (!response.ok) {
      return {mode: 'preview', targets: PREVIEW_TARGETS};
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {mode: 'preview', targets: PREVIEW_TARGETS};
    }
    const payload = await response.json();
    const list = payload?.data?.conversations;
    if (!Array.isArray(list)) {
      return {mode: 'preview', targets: PREVIEW_TARGETS};
    }
    const targets = list
      .filter(item => item && !item.topic?.archived && item.can_send !== false)
      .map(normalizeTarget)
      .filter(Boolean);
    return {mode: 'live', targets};
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return {mode: 'preview', targets: PREVIEW_TARGETS};
  }
}

export async function sendDocumentCard(targets, doc) {
  if (typeof window.magicdocIM?.sendDocument === 'function') {
    await window.magicdocIM.sendDocument({
      targetIds: targets.map(t => t.id),
      targets,
      document: doc,
    });
    return {sent: targets.length, failed: 0};
  }
  const results = await Promise.allSettled(targets.map(async target => {
    const response = await fetch(`/api/client/conversations/${encodeURIComponent(target.id)}/messages`, {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        client_message_id: newClientID(),
        body: {
          type: 'card',
          title: doc.title,
          description: doc.description || '来自即应文档',
          url: doc.url,
        },
      }),
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    if (!response.ok || payload?.success === false) {
      throw new Error(payload?.error?.message || payload?.message || '发送失败');
    }
  }));
  const sent = results.filter(r => r.status === 'fulfilled').length;
  const failed = results.length - sent;
  if (sent === 0) {
    const firstError = results.find(r => r.status === 'rejected')?.reason;
    throw firstError instanceof Error ? firstError : new Error('发送失败，请稍后重试');
  }
  return {sent, failed};
}

export async function loadCurrentUser(signal) {
  if (account) return account;
  if (typeof window.magicdocIM?.getCurrentUser === 'function') {
    const user = await window.magicdocIM.getCurrentUser({signal});
    const name = String(user?.nickname || user?.name || '').trim();
    if (name) {
      return {
        name,
        avatar: typeof user.avatar === 'string' ? user.avatar : '',
        authenticated: true,
      };
    }
  }
  try {
    const response = await fetch('/api/client/me', {
      credentials: 'include',
      method: 'GET',
      signal,
    });
    if (!response.ok) return {name: '本机用户', avatar: '', authenticated: false};
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return {name: '本机用户', avatar: '', authenticated: false};
    const payload = await response.json();
    const user = payload?.data?.user;
    const name = String(user?.nickname || user?.name || '').trim();
    if (!name) return {name: '本机用户', avatar: '', authenticated: false};
    return {
      name,
      avatar: typeof user.avatar === 'string' ? user.avatar : '',
      authenticated: true,
    };
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return {name: '本机用户', avatar: '', authenticated: false};
  }
}
