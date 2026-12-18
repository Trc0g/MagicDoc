import React, { useEffect, useState } from 'react';
import { House, Info, LogOut, Search, Trash2, UserRound, X } from 'lucide-react';
import { AppearancePicker } from '../appearance';
import { FolderTree } from '../folder-tree';
import { loadCurrentUser } from '../im-bridge';
import { Brand } from '../ui';

const SHORTCUT_HINT = /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘F' : 'Ctrl F';

function WorkspaceUser({ account }) {
  const [currentUser, setCurrentUser] = useState(account || { name: '本机用户', avatar: '' });

  useEffect(() => {
    const ctrl = new AbortController();
    loadCurrentUser(ctrl.signal)
      .then(u => {
        if (!ctrl.signal.aborted) setCurrentUser(u);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  return (
    <div className="workspace-user" title={currentUser.name}>
      <span className="workspace-user-avatar" aria-hidden="true">
        {currentUser.avatar ? (
          <img src={currentUser.avatar} alt="" />
        ) : currentUser.name && currentUser.name !== '本机用户' ? (
          Array.from(currentUser.name)[0].toUpperCase()
        ) : (
          <UserRound size={15} />
        )}
      </span>
      <span className="workspace-user-name">{currentUser.name}</span>
    </div>
  );
}

export function WorkspaceSidebar({
  searchInputRef,
  query,
  onQueryChange,
  onSearchSubmit,
  home,
  node,
  catalog,
  nodes,
  trail,
  trashView,
  account,
  embedded,
  busy,
  notify,
  menu,
  setMenu,
  onGoHome,
  onChoose,
  onOpenDialog,
  onCreateDoc,
  onLogout,
}) {
  const trashCount = catalog?.trash?.length || 0;

  return (
    <aside>
      <div className="brandline">
        <Brand />
        <a className="tool workspace-about" href="/studio/about.html" title="关于与源码" aria-label="关于与源码">
          <Info size={15} />
        </a>
      </div>
      <form className="search sidebar-search" role="search" aria-label="文件搜索" onSubmit={onSearchSubmit}>
        <Search size={16} />
        <input
          ref={searchInputRef}
          value={query}
          onChange={e => onQueryChange(e.target.value)}
          placeholder="搜索文件"
          aria-label="搜索文件"
        />
        {query ? (
          <button
            type="button"
            aria-label="清除搜索"
            onClick={() => {
              onQueryChange('');
              searchInputRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        ) : (
          <kbd className="search-kbd">{SHORTCUT_HINT}</kbd>
        )}
      </form>
      <nav aria-label="工作台导航">
        <div className="workspace-nav-items">
          <button aria-current={home ? 'page' : undefined} onClick={onGoHome}>
            <House size={16} />
            首页
          </button>
          <FolderTree
            nodes={nodes}
            node={node}
            choose={onChoose}
            trail={trail}
            busy={busy}
            notify={notify}
            menu={menu}
            setMenu={setMenu}
            dialog={onOpenDialog}
            createDoc={onCreateDoc}
          />
        </div>
      </nav>
      <div className="workspace-sidebar-footer">
        {!embedded && <WorkspaceUser account={account} />}
        <div className="workspace-footer-actions">
          {!embedded && account && (
            <form
              action="/studio/auth/logout"
              method="post"
              onSubmit={e => {
                e.preventDefault();
                onLogout();
              }}
            >
              <button className="workspace-trash-link" aria-label="退出即应文档" title="退出即应文档">
                <LogOut size={16} />
              </button>
            </form>
          )}
          <button
            type="button"
            className="workspace-trash-link"
            aria-label="回收站"
            title={trashCount > 0 ? `回收站（${trashCount}）` : '回收站'}
            aria-current={trashView ? 'page' : undefined}
            onClick={() => onChoose(null, true)}
          >
            <Trash2 size={16} strokeWidth={1.75} />
          </button>
          {!embedded && <AppearancePicker side="top" align="end" menuClassName="workspace-menu" />}
        </div>
      </div>
    </aside>
  );
}
