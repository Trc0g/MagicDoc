import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Globe2,
  Link,
  LockKeyhole,
  RefreshCw,
  Search,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Dropdown, Popup } from './ui';
import { account, loginURL, workspaceFetch } from './session';
import { copyText } from './share-dialog';

const roles = { owner: '仅所有者', editor: '可编辑成员及所有者', viewer: '所有可访问的人' };
const labels = { viewer: '可查看', editor: '可编辑', none: '移除权限' };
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
  const patch = changes => set({ ...p, ...changes });
  const choices = { ...scopes };
  if (!publicAllowed) delete choices.public;

  return (
    <form
      className="md-settings"
      onSubmit={e => {
        e.preventDefault();
        save({ action: 'settings', policy: p, password, rotate });
      }}
    >
      {advanced ? (
        <>
          <label>
            谁可以继续分享
            <ChoicePicker
              name="谁可以继续分享"
              choices={{ owner: '仅所有者', editor: '所有者和可编辑成员' }}
              value={p.reshare ? 'editor' : 'owner'}
              change={v => patch({ reshare: v === 'editor' })}
            />
          </label>
          <p className="share-note">允许继续分享时，编辑成员可以邀请他人查看，不能修改已有成员的权限。</p>
          {[
            ['copy', '谁可以复制内容'],
            ['download', '谁可以下载和导出'],
            ['print', '谁可以打印'],
          ].map(([key, name]) => (
            <label key={key}>
              {name}
              <ChoicePicker name={name} value={p[key]} choices={roles} change={v => patch({ [key]: v })} />
            </label>
          ))}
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
              {policy.scope !== 'private' && (
                <label>
                  <span>
                    <RefreshCw size={14} />
                    重置链接
                  </span>
                  <input type="checkbox" checked={rotate} onChange={e => reset(e.target.checked)} />
                </label>
              )}
              <p className="share-note">
                {rotate
                  ? '保存后旧链接立即失效。'
                  : p.scope === 'public'
                    ? '无需登录即可通过链接查看，请谨慎分享。'
                    : '仅限在同一即应主站登录的用户。'}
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
      if (page !== 'members') navigate('main');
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

  const link = location.origin + '/studio/docs/' + fileKey.split(':')[1] + (data?.token ? '#share=' + data.token : '');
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
  const ownerItem = isOwner ? account : { name: data?.owner || '' };
  const previewAvatars = [ownerItem, ...members].slice(0, 3);
  const extraCount = Math.max(0, members.length + 1 - previewAvatars.length);
  const ScopeIcon = policy?.scope === 'private' ? LockKeyhole : policy?.scope === 'public' ? Globe2 : Users;

  const pendingBlock = data?.pending?.length > 0 && (
    <section className="md-pending">
      <b>访问申请 · {data.pending.length}</b>
      {data.pending.map(t => (
        <div key={t.id} className="md-person">
          <Avatar item={t} />
          <span>
            {t.name} · {labels[t.role]}
          </span>
          <button type="button" onClick={() => save({ action: 'reject', id: t.id })}>
            拒绝
          </button>
          <button type="button" onClick={() => save({ ids: [t.id], role: t.role })}>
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
            <strong>{{ members: '权限管理', add: '添加协作者', link: '分享范围', advanced: '高级权限设置' }[page]}</strong>
            <button type="button" aria-label="关闭分享" onClick={close}>
              <X />
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!data && !error && <div className="share-empty">正在读取分享权限…</div>}
        {data && (
          <fieldset disabled={busy}>
            {data.reauthorize && ['main', 'members', 'add'].includes(page) && (
              <div className="share-note">
                发送卡片需要重新授权。
                <a href={loginURL()} target="_blank" rel="noopener">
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
                      <strong className="md-section-title">邀请协作者</strong>
                      <button
                        type="button"
                        className="md-manage-trigger"
                        onClick={() => navigate('members')}
                        title={'查看和管理协作者（共 ' + (members.length + 1) + ' 人）'}
                      >
                        <span className="md-avatar-stack" aria-hidden="true">
                          {previewAvatars.map((item, idx) => (
                            <Avatar key={item.id || 'owner-' + idx} item={item} />
                          ))}
                          {extraCount > 0 && <span className="share-avatar md-avatar-more">+{extraCount}</span>}
                        </span>
                        <span className="md-head-sep" aria-hidden="true" />
                        <span className="md-manage-label">
                          权限管理
                          {data.pending?.length > 0 && (
                            <em className="md-pending-badge" aria-label={data.pending.length + ' 条访问申请'}>
                              {data.pending.length}
                            </em>
                          )}
                        </span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                    <div className="md-invite-bar">
                      <button type="button" className="md-invite-placeholder" onClick={() => navigate('add')}>
                        {data.directory ? '搜索用户、群聊，邀请协作者' : '搜索已登录过文档的用户'}
                      </button>
                      <button
                        type="button"
                        className="md-invite-icon-btn"
                        aria-label="添加协作者"
                        title="添加协作者"
                        onClick={() => navigate('add')}
                      >
                        <UserPlus size={16} />
                      </button>
                    </div>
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
                        : '当前权限为' + labels[data.role] + '，复制地址不会授予他人权限。'}
                    </p>
                  </div>
                )}
                {pendingBlock}
                {owner && (
                  <div className="md-section">
                    <strong className="md-section-title">分享范围</strong>
                    <button type="button" className="md-scope-card" onClick={() => navigate('link')}>
                      <ScopeIcon size={15} />
                      <span>
                        {expired ? '链接已过期' : scopes[policy.scope]}
                        {policy.protected ? ' · 有密码' : ''}
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  </div>
                )}
                {fallback && <input aria-label="文档链接" readOnly value={fallback} onFocus={e => e.target.select()} />}
              </>
            ) : page === 'members' ? (
              <>
                {pendingBlock}
                <div className="md-members-head">
                  <span className="share-note">协作者 · {members.length + 1}</span>
                  <button type="button" className="md-inline-add" onClick={() => navigate('add')}>
                    <UserPlus size={14} />
                    添加协作者
                  </button>
                </div>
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
                      {data.cards && t.canNotify && (
                        <button
                          type="button"
                          className="md-send-card"
                          aria-label={'向' + t.name + '发送卡片'}
                          onClick={() => save({ action: 'notify', ids: [t.id] })}
                        >
                          发送卡片
                        </button>
                      )}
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
                          ? '通讯录暂不可用，请检查主站连接或重新登录。'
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
                  {owner ? (
                    <ChoicePicker
                      name="设置访问权限"
                      value={role}
                      choices={{ viewer: '可查看', editor: '可编辑' }}
                      change={grant}
                    />
                  ) : (
                    <span>可查看</span>
                  )}
                </div>
                {owner && role === 'editor' && <div className="share-note">可编辑成员也可以将此文档移入回收站。</div>}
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
            disabled={busy || (owner && policy.scope !== 'private' && (!data.token || expired))}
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

export function MemberShare({ trigger, ...props }) {
  const [open, toggle] = useState(false);
  return (
    <Popup
      open={open}
      onOpenChange={toggle}
      align="end"
      className="share-popover md-share-pop"
      trigger={trigger}
    >
      <Panel {...props} close={() => toggle(false)} />
    </Popup>
  );
}
