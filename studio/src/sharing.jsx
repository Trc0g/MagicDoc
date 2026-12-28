import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Globe2,
  Info,
  Link,
  LockKeyhole,
  RefreshCw,
  Search,
  Send,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { Action, Dropdown, Popup } from './ui';
import { account, loginURL, workspaceFetch } from './session';
import { documentFragment, restoredDocumentURL } from './document-links.js';
import { copyText } from './share-dialog';

const roles = { owner: '可管理的用户', editor: '可编辑的用户', viewer: '可查看的用户' };
const labels = { viewer: '可查看', editor: '可编辑', admin: '可管理', none: '移除权限' };
const scopes = {
  private: '仅指定成员可访问',
  orgView: '组织内获得链接的人可查看',
  orgEdit: '组织内获得链接的人可编辑',
  public: '任何获得链接的人可查看',
};

function ChoicePicker({ name, value, choices, change, disabled }) {
  return (
    <Dropdown
      label={name}
      value={value}
      options={Object.entries(choices)}
      onChange={change}
      disabled={disabled}
      align="end"
    />
  );
}

function Avatar({ item }) {
  return (
    <span className="share-avatar">
      {item.avatar ? (
        <img src={item.avatar} referrerPolicy="no-referrer" alt="" />
      ) : item.type === 'group' ? (
        <Users size={15} />
      ) : (
        Array.from(item.name || '?')[0]
      )}
    </span>
  );
}

function localDate(timestamp) {
  const d = new Date(timestamp);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function PolicySettings({ policy, advanced, publicAllowed, save }) {
  const [p, set] = useState(policy);
  const [password, pass] = useState('');
  const [rotate, reset] = useState(false);
  const canRotate = policy.scope === 'public' && p.scope === 'public';
  const patch = changes => set({ ...p, ...changes });
  const choices = { ...scopes };
  if (!publicAllowed) delete choices.public;

  return (
    <form
      className="md-settings"
      onSubmit={e => {
        e.preventDefault();
        save({ action: 'settings', policy: p, password, rotate: canRotate && rotate });
      }}
    >
      {advanced ? (
        <>
          <label>
            谁可以添加协作者
            <ChoicePicker
              name="谁可以添加协作者"
              choices={{ owner: roles.owner, editor: roles.editor }}
              value={p.reshare ? 'editor' : 'owner'}
              change={v => patch({ reshare: v === 'editor' })}
            />
          </label>
          <p className="share-note md-setting-tip">
            <Info size={14} aria-hidden="true" />
            <span>
              可编辑用户只能添加查看或编辑成员，不能给管理权限，也不能修改已有权限。
              {p.reshare && p.requests && '可邀请协作者的文档创建人也能审批访问申请。'}
            </span>
          </p>
          <label>
            谁可以复制内容
            <ChoicePicker name="谁可以复制内容" value={p.copy} choices={roles} change={v => patch({ copy: v })} />
          </label>
          <label>
            谁可以下载、导出和打印
            <ChoicePicker
              name="谁可以下载、导出和打印"
              value={p.download}
              choices={roles}
              change={v => patch({ download: v, print: v })}
            />
          </label>
          <label>
            允许申请访问权限
            <input type="checkbox" role="switch" checked={p.requests} onChange={e => patch({ requests: e.target.checked })} />
          </label>
        </>
      ) : (
        <>
          <div className="md-scopes" role="radiogroup" aria-label="链接访问范围">
            {Object.entries(choices).map(([key, label]) => {
              const Icon = key === 'private' ? LockKeyhole : key === 'public' ? Globe2 : Users;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={p.scope === key}
                  onClick={() => patch({ scope: key })}
                >
                  <Icon />
                  <span>{label}</span>
                  {p.scope === key && <Check />}
                </button>
              );
            })}
          </div>
          {p.scope !== 'private' && (
            <>
              <label>
                访问密码
                <input
                  type="checkbox"
                  role="switch"
                  checked={p.protected}
                  onChange={e => {
                    pass('');
                    patch({ protected: e.target.checked });
                  }}
                />
              </label>
              {p.protected && (
                <input
                  type="password"
                  aria-label="设置访问密码"
                  autoComplete="new-password"
                  value={password}
                  placeholder={policy.protected ? '留空保留原密码' : '请输入至少 6 个字符'}
                  minLength={6}
                  required={!policy.protected}
                  onChange={e => pass(e.target.value)}
                />
              )}
              <label>
                设置有效期
                <input
                  type="checkbox"
                  role="switch"
                  checked={!!p.expires}
                  onChange={e => patch({ expires: e.target.checked ? Date.now() + 7 * 86400000 : 0 })}
                />
              </label>
              {!!p.expires && (
                <input
                  type="datetime-local"
                  aria-label="到期时间"
                  required
                  min={localDate(Date.now())}
                  value={localDate(p.expires)}
                  onChange={e => patch({ expires: Date.parse(e.target.value) || 0 })}
                />
              )}
              {canRotate && (
                <label>
                  <span>
                    <RefreshCw size={14} />
                    重置链接
                  </span>
                  <input type="checkbox" checked={rotate} onChange={e => reset(e.target.checked)} />
                </label>
              )}
              <p className={`share-note md-setting-tip${p.scope === 'public' ? ' is-warn' : ''}`}>
                <Info size={14} aria-hidden="true" />
                <span>
                  {canRotate && rotate
                    ? '保存后旧链接立即失效。'
                    : p.scope === 'public'
                      ? '请使用「复制链接」获取公开链接。持有链接的人无需登录即可查看。'
                      : '同一即应主站的登录用户可直接打开文档地址，已发出的地址也按当前权限生效。'}
                </span>
              </p>
            </>
          )}
        </>
      )}
      <button className="share-send-btn">保存设置</button>
    </form>
  );
}

function Panel({ fileKey, notify, close }) {
  const [data, set] = useState(null);
  const [page, go] = useState('main');
  const [busy, wait] = useState(false);
  const [error, warn] = useState('');
  const [query, search] = useState('');
  const [ids, choose] = useState([]);
  const [role, grant] = useState('viewer');
  const [send, card] = useState(false);
  const [category, filter] = useState('all');
  const [fallback, show] = useState('');

  async function request(body, signal) {
    const res = await workspaceFetch('/studio/api/personal/share/' + fileKey, {
      signal,
      cache: 'no-store',
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || '无法获取分享权限');
    return result;
  }

  useEffect(() => {
    const ctrl = new AbortController();
    request(null, ctrl.signal)
      .then(set)
      .catch(e => {
        if (!ctrl.signal.aborted) warn(e.message);
      });
    return () => ctrl.abort();
  }, [fileKey]);

  function navigate(to) {
    go(to);
    filter('all');
    warn('');
    show('');
    search('');
    choose([]);
    card(to === 'add' && !!data?.cards && !data.reauthorize);
    grant('viewer');
  }

  async function save(body) {
    if (busy) return;
    wait(true);
    warn('');
    try {
      const result = await request(body);
      const reauth = result.reauthorize || result.notificationError === 'reauthorize';
      set({ ...result, reauthorize: reauth, cards: result.cards && !reauth });
      if (page !== 'main') navigate('main');
      const cardOnly = body.action === 'notify';
      if ((body.notify || cardOnly) && result.sent !== body.ids.length) {
        const reasons = {
          reauthorize: '请重新登录即应后发送卡片',
          target_unavailable: '对方暂时无法接收卡片',
          group_muted: '群聊已禁言',
          rate_limited: '发送过于频繁，请稍后再试',
          delivery_rejected: '即应拒绝了本次投递',
        };
        const code = result.notificationError || result.results?.find(item => item.status === 'failed')?.code;
        const summary = Number.isInteger(result.sent)
          ? result.sent === 0
            ? '卡片未发送'
            : `卡片已发送至 ${result.sent}/${body.ids.length} 个目标`
          : '暂时无法确认卡片发送结果';
        const message = result.sent > 0 || !reasons[code] ? summary : reasons[code];
        notify(cardOnly ? message : '已授权，' + message, 'warning');
      } else if (body.action === 'approve' || body.action === 'reject') {
        notify(body.action === 'approve' ? '已同意访问申请' : '已拒绝访问申请', 'success');
      } else {
        notify(
          cardOnly
            ? '卡片已发送'
            : body.notify
              ? '已授权并发送卡片'
              : body.action === 'settings'
                ? '分享设置已更新'
                : '权限已更新',
          'success',
        );
      }
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }

  const isOwner = data?.role === 'owner';
  const owner = ['owner', 'admin'].includes(data?.role);
  const policy = data?.policy;
  const targets = data?.targets || [];
  const members = targets.filter(i => i.role);
  const available = targets.filter(
    i =>
      !i.role &&
      !i.unavailable &&
      (category === 'all' || category === i.type) &&
      i.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const expired = policy?.expires > 0 && policy.expires <= Date.now();
  const publicToken = policy?.scope === 'public' && !expired && data.token;
  const shared = !expired && (policy?.scope === 'orgView' || policy?.scope === 'orgEdit' || !!publicToken);
  const link = location.origin + '/studio/docs/' + fileKey.split(':')[1] + documentFragment('', publicToken);
  const ownerItem = isOwner ? account : { name: data?.owner || '' };
  const ScopeIcon = policy?.scope === 'private' ? LockKeyhole : policy?.scope === 'public' ? Globe2 : Users;
  const scopeText = policy ? (expired ? '链接已过期' : scopes[policy.scope]) + (policy.protected ? ' · 有密码' : '') : '';

  function unlockEdit() {
    const target = restoredDocumentURL(location.href, '');
    target.searchParams.delete('share');
    target.searchParams.set('mode', 'edit');
    history.replaceState(history.state, '', target);
    location.reload();
  }

  const pendingBlock = data?.pending?.length > 0 && (
    <section className="md-pending">
      <b>访问申请 · {data.pending.length}</b>
      {data.pending.map(t => (
        <div key={t.id} className="md-person">
          <Avatar item={t} />
          <span>
            {t.name} · {t.role === 'editor' ? '申请编辑' : '申请查看'}
          </span>
          <button type="button" onClick={() => save({ action: 'reject', id: t.id, role: t.role, requestedAt: t.requestedAt })}>
            拒绝
          </button>
          <button type="button" onClick={() => save({ action: 'approve', id: t.id, role: t.role, requestedAt: t.requestedAt })}>
            同意
          </button>
        </div>
      ))}
    </section>
  );

  return (
    <div className="md-sharing">
      <div className="md-share-body">
        {page !== 'main' && (
          <div className="share-heading">
            <button type="button" aria-label="返回" onClick={() => navigate('main')}>
              <ChevronLeft />
            </button>
            <strong>{{ add: '添加协作者', link: '分享范围', advanced: '高级权限设置' }[page]}</strong>
            <button type="button" aria-label="关闭分享" onClick={close}>
              <X />
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!data && !error && <div className="share-empty">正在读取分享权限…</div>}
        {data && (
          <fieldset disabled={busy}>
            {data.reauthorize && (page === 'add' || (page === 'main' && members.length > 0)) && (
              <div className="share-note">
                发送卡片需要重新授权。
                <a href={loginURL('/studio/')} target="_blank" rel="noopener">
                  重新登录即应
                </a>{' '}
                后重新打开分享面板。
              </div>
            )}
            {page === 'main' ? (
              <>
                {data.manager ? (
                  <div className="md-section">
                    <div className="md-section-head">
                      <span className="md-section-heading">
                        <strong className="md-section-title">协作者</strong>
                        <span className="md-section-count">{members.length + 1}</span>
                      </span>
                      <button type="button" className="md-close-btn" aria-label="关闭分享" onClick={close}>
                        <X size={16} />
                      </button>
                    </div>
                    <button type="button" className="md-invite-trigger" onClick={() => navigate('add')}>
                      <Search size={15} />
                      <span>{data.directory ? '搜索用户、群聊，邀请协作者' : '搜索已登录过文档的用户'}</span>
                    </button>
                    {pendingBlock}
                    <div className="md-members">
                      <div className="md-person">
                        <Avatar item={ownerItem} />
                        <span>
                          {data.owner}
                          {isOwner ? '（我）' : ''}
                        </span>
                        <small>{data.library ? '知识库所有者' : '所有者'}</small>
                      </div>
                      {members.map(t => (
                        <div className="md-person" key={t.id}>
                          <Avatar item={t} />
                          <span>{t.name}</span>
                          {owner ? (
                            <ChoicePicker
                              name={t.name + '的权限'}
                              value={t.role}
                              choices={t.unavailable ? { [t.role]: labels[t.role], none: '移除权限' } : labels}
                              change={nextRole => save({ ids: [t.id], role: nextRole })}
                            />
                          ) : (
                            <small>{labels[t.role]}</small>
                          )}
                          {data.cards && t.canNotify && (
                            <Popup
                              align="end"
                              sideOffset={4}
                              className="md-member-menu"
                              trigger={
                                <button
                                  type="button"
                                  className="md-member-more"
                                  aria-label={'更多操作 ' + t.name}
                                  title="更多操作"
                                >
                                  <Ellipsis size={15} aria-hidden="true" />
                                </button>
                              }
                            >
                              <Action disabled={busy} onClick={() => save({ action: 'notify', ids: [t.id] })}>
                                <Send size={14} aria-hidden="true" />
                                重新发送卡片
                              </Action>
                            </Popup>
                          )}
                        </div>
                      ))}
                    </div>
                    {owner && data.library && data.creator && <div className="share-note">创建人 · {data.creator}</div>}
                    {owner && data.restricted && <div className="share-note">此文档已关闭目录权限继承</div>}
                    {owner &&
                      data.inherited?.map((g, i) => (
                        <div key={i} className="share-note">
                          {g.name} · {labels[g.role]}（来自{g.source}）
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="md-section">
                    <div className="md-section-head">
                      <strong className="md-section-title">分享</strong>
                      <button type="button" className="md-close-btn" aria-label="关闭分享" onClick={close}>
                        <X size={16} />
                      </button>
                    </div>
                    <p className="share-note">
                      {data.role === 'legacy'
                        ? '历史文档沿用工作台共享权限。'
                        : shared
                          ? '当前权限为' + labels[data.role] + '，复制链接将按当前分享范围生效。'
                          : '当前权限为' + labels[data.role] + '，复制地址不会授予他人权限。'}
                    </p>
                  </div>
                )}
                {policy && data.role !== 'legacy' && (
                  <div className="md-section">
                    <strong className="md-section-title">分享范围</strong>
                    {owner ? (
                      <button type="button" className="md-scope-card" onClick={() => navigate('link')}>
                        <ScopeIcon size={15} />
                        <span>{scopeText}</span>
                        <ChevronRight size={15} />
                      </button>
                    ) : (
                      <div className="md-scope-card is-readonly">
                        <ScopeIcon size={15} />
                        <span>{scopeText}</span>
                      </div>
                    )}
                  </div>
                )}
                {fallback && <input aria-label="文档链接" readOnly value={fallback} onFocus={e => e.target.select()} />}
              </>
            ) : page === 'add' ? (
              <>
                <div className="share-search">
                  <Search size={15} />
                  <input
                    autoFocus
                    placeholder={data.directory ? '搜索用户或群聊' : '搜索已登录过文档的用户'}
                    aria-label="搜索用户或群聊"
                    value={query}
                    onChange={e => search(e.target.value)}
                  />
                </div>
                {data.directory && (
                  <>
                    <div className="share-tabs" aria-label="筛选协作者">
                      {[
                        ['all', '全部'],
                        ['direct', '用户'],
                        ['group', '群聊'],
                      ].map(([type, label]) => (
                        <button
                          key={type}
                          type="button"
                          aria-selected={category === type}
                          onClick={() => filter(type)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {(!data.usersAvailable || !data.groupsAvailable) && (
                      <div className="share-note">
                        {!data.usersAvailable && !data.groupsAvailable
                          ? <>通讯录暂不可用，请稍后重试或<a href={loginURL('/studio/')} target="_blank" rel="noopener">重新授权</a>。</>
                          : !data.usersAvailable
                            ? '用户列表暂不可用'
                            : '群聊列表暂不可用'}
                      </div>
                    )}
                  </>
                )}
                <div className="share-list" role="listbox" aria-label="选择协作者" aria-multiselectable="true">
                  {available.map(t => (
                    <button
                      role="option"
                      type="button"
                      className="share-row"
                      key={t.id}
                      aria-selected={ids.includes(t.id)}
                      onClick={() => choose(ids.includes(t.id) ? ids.filter(i => i !== t.id) : [...ids, t.id])}
                    >
                      <Avatar item={t} />
                      <span className="share-row-info">{t.name}</span>
                      {t.type === 'group' && <span className="share-badge">群聊</span>}
                      {ids.includes(t.id) && <Check />}
                    </button>
                  ))}
                  {!available.length && <div className="share-empty">暂无匹配的协作者</div>}
                </div>
                <div className="share-options">
                  {data.cards && !data.reauthorize && (
                    <label>
                      <input type="checkbox" checked={send} onChange={e => card(e.target.checked)} />
                      发送即应卡片
                    </label>
                  )}
                  <ChoicePicker
                    name="设置访问权限"
                    value={role}
                    choices={owner ? { viewer: '可查看', editor: '可编辑', admin: '可管理' } : { viewer: '可查看', editor: '可编辑' }}
                    change={grant}
                  />
                </div>
                {owner && role === 'admin' && (
                  <div className="share-note">可管理成员可以管理协作者、分享范围、高级权限，以及删除文档。</div>
                )}
                <button
                  type="button"
                  className="share-send-btn"
                  disabled={!ids.length}
                  onClick={() => save({ ids, role, notify: send })}
                >
                  {send ? '授权并发送' : '保存权限'}
                  {ids.length > 0 && `（${ids.length}）`}
                </button>
              </>
            ) : (
              <PolicySettings
                policy={policy}
                advanced={page === 'advanced'}
                publicAllowed={data.publicAllowed}
                save={save}
              />
            )}
          </fieldset>
        )}
      </div>
      {data && page === 'main' && (
        <div className="md-share-footer">
          <button
            type="button"
            className="md-footer-action"
            disabled={busy || (owner && policy.scope !== 'private' && !shared)}
            onClick={async () => {
              if (await copyText(link)) {
                notify('已复制链接');
                close();
              } else {
                show(link);
              }
            }}
          >
            <Link size={15} />
            <span>复制链接</span>
          </button>
          {data.unlockEdit && !expired && (
            <button type="button" className="md-footer-action" disabled={busy} onClick={unlockEdit}>
              <LockKeyhole size={15} />
              <span>输入密码编辑</span>
            </button>
          )}
          {owner && (
            <button
              type="button"
              className="md-footer-settings"
              aria-label="高级权限设置"
              title="高级权限设置"
              disabled={busy}
              onClick={() => navigate('advanced')}
            >
              <Settings size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function MemberShare({ trigger, onEscapeKeyDown, ...props }) {
  const [open, toggle] = useState(false);
  return (
    <Popup
      open={open}
      onOpenChange={toggle}
      onEscapeKeyDown={onEscapeKeyDown}
      align="end"
      className="share-popover md-share-pop"
      trigger={trigger}
    >
      <Panel {...props} close={() => toggle(false)} />
    </Popup>
  );
}
