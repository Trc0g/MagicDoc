import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronRight, LockKeyhole, PanelLeftOpen } from 'lucide-react';
import './appearance.css';
import './primitives.css';
import './studio.css';
import './workspace.css';
import { AccessRequest, LinkReader } from './link-access';
import { DocumentOpening } from './document-opening';
import { Editor } from './editor';
import { FolderSettings } from './folder-tree';
import { Toast } from './ui';
import {
  convertOfficeDocument,
  copyFile,
  create,
  extOf,
  fileURL,
  listFiles,
  meta,
  renameFile,
  resolveDocument,
  startMeta,
  subscribeFileMeta,
  onlineTiles,
  update,
  upload,
} from './files';
import { account, loginURL, logout, startSession } from './session';
import { importDocument } from './rich-api';
import { knowledgeAPI } from './knowledge-api';
import { WorkspaceSidebar } from './workspace/WorkspaceSidebar';
import { FileTable, TrashTable } from './workspace/FileTable';
import { DeleteFileDialog, KnowledgeDialog } from './workspace/KnowledgeDialog';

const RichEditor = React.lazy(() => import('./rich-editor'));
const MarkdownEditor = React.lazy(() => import('./markdown-editor'));
const qs = new URLSearchParams(location.search);
// 即应桌面端也可能使用顶层 WebContentsView。
const embedded = window.self !== window.top
  || typeof window.documentHost?.setDirty === 'function'
  || (/\bElectron\//i.test(navigator.userAgent) && (
    /\b(?:jiying-desktop-next|jiying|magicchat)\//i.test(navigator.userAgent)
    || (typeof window.desktop?.openHomepage === 'function' && typeof window.desktop?.openWebLink === 'function')
  ));
const documentId = location.pathname.match(/^\/studio\/docs\/([a-f0-9]{32})$/)?.[1];

function Workspace({ notify }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(['收藏', '星标'].includes(qs.get('view')) ? '收藏' : '最近');
  const [query, setQuery] = useState('');
  const [grid, setGrid] = useState(false);
  const [filter, setFilter] = useState('全部类型');
  const [order, setOrder] = useState('recent');
  const [, setMetaRevision] = useState(0);
  const [mobile, setMobile] = useState(false);
  const [newOpen, setNewOpen] = useState(qs.has('new'));
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [node, setNode] = useState(qs.get('knowledge'));
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(null);
  const [trashView, setTrashView] = useState(qs.get('view') === 'trash' && !qs.get('knowledge'));
  const [pendingDelete, setPendingDelete] = useState(null);

  const wordImportRef = useRef(null);
  const uploadInputRef = useRef(null);
  const searchInputRef = useRef(null);
  const navToggleRef = useRef(null);
  const focusSearchRef = useRef(false);

  const nodes = catalog?.nodes || [];
  const locations = catalog?.files || {};
  const current = nodes.find(n => n.id === node);

  const trail = id => {
    const path = [];
    for (let n = nodes.find(item => item.id === id); n; n = nodes.find(p => p.id === n.parent)) {
      path.unshift(n);
    }
    return path;
  };
  const currentTrail = node ? trail(node) : [];

  const choose = (id, trash = false) => {
    setNode(id);
    setTrashView(trash);
    setMobile(false);
    setQuery('');
    setNewOpen(false);
    const url = new URL(location.href);
    url.searchParams.delete('new');
    if (trash) url.searchParams.set('view', 'trash');
    else if (url.searchParams.get('view') === 'trash') url.searchParams.delete('view');
    if (id) url.searchParams.set('knowledge', id);
    else url.searchParams.delete('knowledge');
    history.replaceState(null, '', url);
  };

  const refresh = () => {
    setLoading(true);
    knowledgeAPI().then(setCatalog).catch(e => notify(e.message));
    listFiles()
      .then(setRows)
      .catch(e => notify(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => subscribeFileMeta(() => setMetaRevision(value => value + 1)), []);

  useEffect(() => {
    refresh();
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    const onKeyDown = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (getComputedStyle(searchInputRef.current).visibility === 'hidden') {
          focusSearchRef.current = true;
          setMobile(true);
        } else {
          searchInputRef.current.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (mobile && focusSearchRef.current) {
      focusSearchRef.current = false;
      searchInputRef.current?.focus();
    }
  }, [mobile]);

  const recordOpen = key => update(key, { opened: Date.now() });

  const openFile = key => {
    recordOpen(key);
    window.open(fileURL(key), '_blank', 'noopener');
  };

  const placeFile = (key, target) => knowledgeAPI({ action: 'move', key, node: target });

  const changeTrash = async (key, restore = false) => {
    if (busy) return;
    setBusy(true);
    try {
      await knowledgeAPI({ action: restore ? 'restore-file' : 'trash-file', key });
      if (!restore) setRows(old => old.filter(file => file.key !== key));
      setPendingDelete(null);
      refresh();
      notify(restore ? '文件已恢复' : '文件已移入回收站');
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  const duplicateFile = async (key, name) => {
    if (busy) return;
    setBusy(true);
    try {
      await copyFile(key, name, locations[key]);
      refresh();
      notify('已创建副本');
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  const act = async (runner, focusTitle = false, openEdit = false) => {
    if (busy || (node && !current)) return;
    // Reserve the tab during the click, before the server returns the file ID.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setBusy(true);
    setNewOpen(false);
    try {
      const key = await runner(current?.id);
      const target = new URL(fileURL(key), location.href);
      if (openEdit && key.startsWith('office:')) target.searchParams.set('mode', 'edit');
      if (tab && !tab.closed) {
        if (focusTitle) tab.sessionStorage.setItem('magicdoc.new-title', key);
        recordOpen(key);
        tab.location.replace(target.href);
      } else {
        notify(
          <>
            文件已创建。
            <a href={target.href} target="_blank" rel="noopener" onClick={() => recordOpen(key)}>
              在新标签页打开
            </a>
          </>,
        );
      }
      refresh();
    } catch (e) {
      tab?.close();
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  const goHomeView = nextView => {
    setView(nextView);
    choose(null);
  };

  const openFolderMenu = (e, item) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ item, x: e.clientX || rect.right, y: e.clientY || rect.bottom });
  };

  const renameExtension =
    dialog?.rename && !dialog.key.startsWith('rich:') ? dialog.name.match(/\.[^.]+$/)?.[0] || '' : '';

  const saveKnowledge = async e => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      if (dialog.manage) {
        const { id, parent } = dialog.knowledge;
        const label = parent ? '目录' : '知识库';
        if (dialog.manage === 'rename') {
          await knowledgeAPI({ action: 'rename', node: id, name: form.get('name') });
          refresh();
          notify(label + '已重命名');
        } else {
          await knowledgeAPI({ action: 'delete', node: id });
          setCatalog(old => ({ ...old, nodes: old.nodes.filter(item => item.id !== id) }));
          if (node === id) choose(parent || null);
          notify(label + '已删除');
        }
      } else if (dialog.rename) {
        const file = await renameFile(dialog.key, form.get('name').trim() + renameExtension);
        setRows(old => old.map(row => (row.key === dialog.key ? { ...row, name: file.name } : row)));
        notify('文件已重命名');
      } else if (dialog.key) {
        const target = form.get('target');
        await placeFile(dialog.key, target);
        setCatalog(old => ({ ...old, files: { ...old.files, [dialog.key]: target } }));
        notify('文件归属已更新');
      } else {
        const created = await knowledgeAPI({ action: 'create', name: form.get('name'), parent: dialog.parent });
        setCatalog(old => ({ files: {}, ...old, nodes: [...(old?.nodes || []), created] }));
        choose(created.id);
        refresh();
      }
      setDialog(null);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleStar = async (key, star) => {
    try {
      await update(key, { star });
    } catch {
      notify('收藏同步失败');
    }
  };

  const home = !node && !trashView;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesQuery = fields => {
    if (!terms.length) return true;
    const text = fields.filter(Boolean).join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  };

  const trashed = (catalog?.trash || [])
    .filter(file => matchesQuery([file.name, file.deletedBy]))
    .sort((a, b) => b.deletedAt - a.deletedAt);

  const roleOf = key => catalog?.roles?.[key] || 'legacy';
  const canManage = key => ['owner', 'admin', 'legacy'].includes(roleOf(key));
  const visibleHere = (key, m) => {
    if (!account) return node ? locations[key] === node : view !== '收藏' || m.star;
    if (node === 'default') return roleOf(key) === 'owner' && locations[key] === 'default';
    if (node) return locations[key] === node;
    if (view === '共享给我') return ['viewer', 'editor', 'admin'].includes(roleOf(key));
    return view === '全部' || (view === '收藏' ? m.star : m.opened);
  };

  const fileMeta = meta();
  const shown = rows
    .filter(({ name, key, kind, creator }) => {
      const m = fileMeta[key] || {};
      return (
        visibleHere(key, m) &&
        matchesQuery([name, creator, trail(locations[key])[0]?.name]) &&
        (filter === '全部类型' || (kind || extOf(name)) === filter)
      );
    })
    .sort((a, b) =>
      order === 'name'
        ? a.name.localeCompare(b.name, 'zh')
        : (fileMeta[b.key]?.opened || 0) - (fileMeta[a.key]?.opened || 0),
    );

  const childFolders = current
    ? nodes
        .filter(n => n.parent === current.id && matchesQuery([n.name]))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    : [];

  const folderCount = id =>
    nodes.filter(n => n.parent === id).length + rows.filter(r => locations[r.key] === id).length;

  return (
    <div className={'workspace ' + (mobile ? 'nav-open' : '')}>
      {mobile && <button className="scrim" aria-label="收起导航" onClick={() => setMobile(false)} />}
      <WorkspaceSidebar
        searchInputRef={searchInputRef}
        query={query}
        onQueryChange={setQuery}
        onSearchSubmit={e => {
          e.preventDefault();
          if (mobile) {
            setMobile(false);
            navToggleRef.current?.focus();
          }
        }}
        home={home}
        node={node}
        catalog={catalog}
        nodes={nodes}
        trail={trail}
        trashView={trashView}
        account={account}
        embedded={embedded}
        busy={busy}
        notify={notify}
        menu={menu}
        setMenu={setMenu}
        onGoHome={() => goHomeView('最近')}
        onChoose={choose}
        onOpenDialog={next => {
          setMobile(false);
          setDialog(next);
        }}
        onCreateDoc={id => act(() => create(onlineTiles.find(t => t[1] === 'rich' && t[2] === 'blank'), id), true)}
        onLogout={() => logout().catch(() => notify('退出失败，请重试'))}
      />
      <section className="maincol">
        <header className="workhead">
          <button
            ref={navToggleRef}
            className="mobmenu tool"
            aria-label="展开导航"
            aria-expanded={mobile}
            onClick={() => setMobile(true)}
          >
            <PanelLeftOpen size={20} />
          </button>
          {!trashView && currentTrail.length > 1 ? (
            <nav className="workhead-breadcrumb" aria-label="目录路径">
              {currentTrail.map((item, i) =>
                i < currentTrail.length - 1 ? (
                  <React.Fragment key={item.id}>
                    <button
                      type="button"
                      className="breadcrumb-item"
                      title={item.name}
                      onClick={() => choose(item.id)}
                    >
                      {item.name}
                    </button>
                    <ChevronRight size={14} className="breadcrumb-sep" aria-hidden="true" />
                  </React.Fragment>
                ) : (
                  <h1 key={item.id} className="workhead-title" title={item.name}>
                    {item.name}
                  </h1>
                ),
              )}
            </nav>
          ) : (
            <h1 className="workhead-title" title={current?.name}>
              {trashView ? '回收站' : node ? current?.name || (catalog ? '目录不存在' : '正在加载知识库…') : '首页'}
            </h1>
          )}
        </header>
        <main className="workbody">
          {trashView ? (
            <TrashTable
              trashed={trashed}
              loading={loading}
              query={query}
              busy={busy}
              onRestore={key => changeTrash(key, true)}
            />
          ) : (
            <FileTable
              account={account}
              home={home}
              view={view}
              onGoView={goHomeView}
              node={node}
              current={current}
              catalog={catalog}
              roleOf={roleOf}
              canManage={canManage}
              busy={busy}
              loading={loading}
              query={query}
              filter={filter}
              onFilterChange={setFilter}
              grid={grid}
              onToggleGrid={() => setGrid(value => !value)}
              order={order}
              onOrderChange={setOrder}
              templatesOpen={templatesOpen}
              onTemplatesOpenChange={setTemplatesOpen}
              newOpen={newOpen}
              onNewOpenChange={setNewOpen}
              childFolders={childFolders}
              folderCount={folderCount}
              shown={shown}
              fileMeta={fileMeta}
              locations={locations}
              trail={trail}
              onCreateTile={tile =>
                act(
                  targetNode => create(tile, targetNode),
                  tile[1] === 'rich' && tile[2] === 'blank',
                  tile[1] !== 'rich' && tile[1] !== 'md',
                )
              }
              onOpenCreateFolder={() => setDialog({ parent: current.id })}
              onPickUpload={() => uploadInputRef.current.click()}
              onPickWordImport={() => wordImportRef.current.click()}
              onChooseFolder={id => choose(id)}
              onOpenFolderMenu={openFolderMenu}
              onOpenFile={openFile}
              onConvertDocx={key => act(targetNode => convertOfficeDocument(key, targetNode))}
              onDuplicateFile={duplicateFile}
              onToggleStar={toggleStar}
              onOpenDialog={setDialog}
              onRequestDeleteFile={setPendingDelete}
            />
          )}
        </main>
      </section>
      {pendingDelete && (
        <DeleteFileDialog
          file={pendingDelete}
          canRestore={canManage(pendingDelete.key)}
          busy={busy}
          onClose={() => setPendingDelete(null)}
          onConfirm={key => changeTrash(key, false)}
        />
      )}
      {dialog &&
        (['permissions', 'transfer', 'relocate'].includes(dialog.manage) ? (
          <FolderSettings
            dialog={dialog}
            nodes={nodes}
            trail={trail}
            onClose={() => setDialog(null)}
            onChange={() => {
              if (dialog.manage === 'transfer') choose(null);
              refresh();
            }}
          />
        ) : (
          <KnowledgeDialog
            dialog={dialog}
            nodes={nodes}
            locations={locations}
            trail={trail}
            busy={busy}
            onClose={() => setDialog(null)}
            onSubmit={saveKnowledge}
            extension={renameExtension}
          />
        ))}
      <input
        type="file"
        hidden
        ref={wordImportRef}
        aria-label="导入 Word 为在线文档"
        accept=".docx"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) act(targetNode => importDocument(file, targetNode));
        }}
      />
      <input
        type="file"
        hidden
        ref={uploadInputRef}
        accept=".docx,.xlsx,.pptx,.pdf,.md"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) act(targetNode => upload(file, file.name, targetNode));
        }}
      />
    </div>
  );
}

function DocumentRoute({ id, notify }) {
  const [resolved, setResolved] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    resolveDocument(id, controller.signal)
      .then(setResolved)
      .catch(e => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [id]);

  if (error) {
    return error.status === 403 ? (
      <AccessRequest id={id} message={error.message} />
    ) : (
      <DocumentOpening error={error.message} />
    );
  }
  const View = { rich: RichEditor, md: MarkdownEditor, office: Editor }[resolved?.kind];
  const loading = <DocumentOpening />;
  return View ? (
    <React.Suspense fallback={loading}>
      <View id={id} notify={notify} snapshot={resolved.initial} />
    </React.Suspense>
  ) : (
    loading
  );
}

function App() {
  const [toast, setToast] = useState(null);
  const timerRef = useRef(null);

  const notify = useCallback((message, tone) => {
    setToast({ message, tone });
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  return (
    <>
      {documentId ? (
        <LinkReader id={documentId}>
          <DocumentRoute id={documentId} notify={notify} />
        </LinkReader>
      ) : qs.has('doc') || qs.has('md') || qs.has('file') ? (
        <p role="alert">
          此链接已停用，请从 <a href="/studio/">工作台</a> 重新打开文档。
        </p>
      ) : (
        <Workspace notify={notify} />
      )}
      {toast && <Toast message={toast.message} tone={toast.tone} />}
    </>
  );
}

function SessionExpired({ draft, restoring }) {
  const framed = window.self !== window.top;
  const heading = restoring ? '正在连接即应' : framed ? '请在即应中登录' : '登录已失效';
  const dialog = useRef(null);
  React.useLayoutEffect(() => {
    const el = dialog.current;
    const title = document.title;
    document.title = heading + ' · 即应文档';
    el.showModal();
    return () => {
      el.close();
      document.title = title;
    };
  }, [heading]);
  return (
    <dialog className="session-expired" ref={dialog} aria-label={heading} onCancel={e => e.preventDefault()}>
      {restoring ? <DocumentOpening message="正在连接即应…" /> : (
        <div className="document-opening">
          <div className="document-opening-content">
            <span className="document-opening-icon">
              <LockKeyhole size={26} aria-hidden="true" />
            </span>
            <h1>{heading}</h1>
            <p>
              {draft
                ? '有未保存的修改，请保留此标签页。在新标签页登录原账号后，返回这里继续编辑。'
                : framed ? '登录后可返回这里继续访问。' : '请重新登录即应，继续访问' + (documentId ? '这份文档。' : '工作台。')}
            </p>
            <a href={draft ? loginURL('/studio/') : loginURL()} target={draft ? '_blank' : '_self'} rel="noopener">
              {framed ? '登录即应' : '重新登录'}
            </a>
          </div>
        </div>
      )}
    </dialog>
  );
}

const root = createRoot(document.getElementById('root'));

function renderSession(lock) {
  root.render(
    <>
      {(!lock || lock.draft) && <App />}
      {lock && <SessionExpired {...lock} />}
    </>,
  );
}

if (documentId) root.render(<DocumentOpening />);
startSession(renderSession)
  .then(ready => {
    if (ready) {
      startMeta();
      renderSession(null);
    }
  })
  .catch(() => root.render(<DocumentOpening error="暂时无法验证即应登录，请稍后重试" />));
