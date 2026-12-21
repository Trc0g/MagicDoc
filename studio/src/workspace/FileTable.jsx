import React from 'react';
import { cancelWarmup, warmOffice } from './office-warmup';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Copy,
  Ellipsis,
  FilePlus2,
  Files,
  Filter,
  Folder,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { Action, Dropdown, Glyph, MenuSeparator, Popup } from '../ui';
import { extOf, formats, officeTiles, onlineTiles, showTemplates, templateTiles } from '../files';
import { formatTimestamp } from '../utils';

const FILE_TYPES = [['全部类型', '全部类型'], ...Object.entries(formats).map(([key, [label]]) => [key, label])];

function fileLabel(name, kind) {
  if (kind === 'rich') return name;
  return name.replace(/\.(xlsx|pptx?|md)$/i, '') || name;
}

export function TrashTable({ trashed, loading, query, busy, onRestore }) {
  return (
    <div className="file-list trash-list">
      <div role="table" aria-label="回收站文件">
        <div className="colhead" role="row">
          <span role="columnheader">名称</span>
          <span className="file-creator" role="columnheader">
            删除人
          </span>
          <span className="file-time" role="columnheader">
            删除时间
          </span>
          <span className="trash-action" role="columnheader">
            操作
          </span>
        </div>
        <div className="rows" role="rowgroup">
          {trashed.map(file => {
            const kind = file.key.startsWith('office:') ? extOf(file.name) : file.key.split(':')[0];
            return (
              <div className="file-row" role="row" key={file.key}>
                <div className="file-id" role="cell">
                  <span aria-hidden="true">
                    <Glyph kind={kind} small />
                  </span>
                  <span className="file-name" title={file.name}>
                    {fileLabel(file.name, kind)}
                  </span>
                </div>
                <span className="file-creator" role="cell" title={file.deletedBy || undefined}>
                  {file.deletedBy || '—'}
                </span>
                <span className="file-time" role="cell">
                  {formatTimestamp(file.deletedAt || null)}
                </span>
                <div className="trash-action" role="cell">
                  <button
                    type="button"
                    aria-label={'恢复 ' + file.name}
                    disabled={busy}
                    onClick={() => onRestore(file.key)}
                  >
                    恢复
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {!trashed.length &&
        (loading ? (
          <div className="empty empty-loading" role="status">
            <Loader2 size={18} className="empty-spin" aria-hidden="true" />
            <span>正在加载文件…</span>
          </div>
        ) : (
          <div className="empty">
            <span className="empty-icon" aria-hidden="true">
              {query ? <Search size={22} /> : <Trash2 size={22} />}
            </span>
            <strong>{query ? '没有匹配的文件' : '回收站为空'}</strong>
            <p>{query ? '尝试更换其他关键词进行搜索' : '删除的文件会保留在这里，随时可以恢复'}</p>
          </div>
        ))}
    </div>
  );
}

export function FileTable({
  account,
  home,
  view,
  onGoView,
  node,
  current,
  catalog,
  roleOf,
  canManage,
  busy,
  loading,
  query,
  filter,
  onFilterChange,
  grid,
  onToggleGrid,
  order,
  onOrderChange,
  templatesOpen,
  onTemplatesOpenChange,
  newOpen,
  onNewOpenChange,
  childFolders,
  folderCount,
  shown,
  fileMeta,
  locations,
  trail,
  libraryOf,
  onCreateTile,
  onOpenCreateFolder,
  onPickUpload,
  onPickWordImport,
  onChooseFolder,
  onOpenFolderMenu,
  onOpenFile,
  onConvertDocx,
  onDuplicateFile,
  onToggleStar,
  onOpenDialog,
  onRequestDeleteFile,
}) {
  const sortHeader = (key, label) => {
    const active = order === key;
    const Icon = active ? (key === 'name' ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <button
        type="button"
        className="list-sort"
        aria-label={'按' + label + '排序'}
        aria-pressed={active}
        onClick={() => onOrderChange(key)}
      >
        {label}
        <Icon size={12} aria-hidden="true" />
      </button>
    );
  };

  const renderCreateAction = tile => (
    <Action key={tile[0]} disabled={busy} onClick={() => onCreateTile(tile)}>
      <Glyph kind={tile[1]} small />
      {tile[0]}
    </Action>
  );

  const newActions = (
    <>
      <div className="new-group" role="group" aria-label="在线文件">
        {onlineTiles.map(renderCreateAction)}
      </div>
      <div className="new-group" role="group" aria-label="Office 文件">
        {officeTiles.map(renderCreateAction)}
      </div>
      {current && (
        <div className="new-group" role="group" aria-label="文件夹">
          <Action onClick={onOpenCreateFolder}>
            <Folder />
            新建文件夹
          </Action>
        </div>
      )}
      <div className="new-group" role="group" aria-label="导入文件">
        <Action onClick={onPickUpload}>
          <Upload />
          上传文件
        </Action>
        <Action onClick={onPickWordImport}>
          <FilePlus2 />
          导入为在线文档
        </Action>
      </div>
    </>
  );

  return (
    <>
      <div className="list-tools">
        {home && (
          <div className="home-tabs" aria-label="首页视图">
            {(account ? ['最近', '收藏', '共享给我', '全部'] : ['最近', '收藏']).map(tab => (
              <button key={tab} aria-pressed={view === tab} onClick={() => onGoView(tab)}>
                {tab}
              </button>
            ))}
          </div>
        )}
        <div className="list-actions">
          {showTemplates && (
            <Popup
              open={templatesOpen}
              onOpenChange={onTemplatesOpenChange}
              align="end"
              className="workspace-menu template-menu"
              trigger={
                <button disabled={busy}>
                  <span>模板</span>
                  <ChevronDown size={14} />
                </button>
              }
            >
              {templateTiles.map(renderCreateAction)}
            </Popup>
          )}
          <Dropdown
            label={
              filter === '全部类型'
                ? '筛选文件类型'
                : '筛选文件类型：' + FILE_TYPES.find(([key]) => key === filter)?.[1]
            }
            value={filter}
            onChange={onFilterChange}
            options={FILE_TYPES}
            icon={Filter}
            align="end"
            menuClassName="workspace-menu"
          />
          <button
            title={grid ? '列表视图' : '网格视图'}
            aria-label={grid ? '列表视图' : '网格视图'}
            onClick={onToggleGrid}
          >
            {grid ? <List size={17} /> : <LayoutGrid size={16} />}
          </button>
          <Popup
            className="new-panel workspace-menu"
            align="end"
            open={newOpen}
            onOpenChange={onNewOpenChange}
            trigger={
              <button className="newbtn" disabled={busy || (!!node && !current) || current?.role === 'viewer'}>
                <Plus size={16} />
                {busy ? '处理中…' : '新建'}
              </button>
            }
          >
            {newActions}
          </Popup>
        </div>
      </div>

      <div className={grid ? undefined : home ? 'file-list file-list-home' : 'file-list'}>
        {!grid && (
          <div className="colhead">
            {sortHeader('name', '名称')}
            {home && <span className="file-kind">所在知识库</span>}
            <span className="file-creator">创建人</span>
            {sortHeader('recent', '最近打开')}
            <span />
          </div>
        )}
        <div className={grid ? 'cards' : 'rows'}>
          {childFolders.map(folder => {
            const count = folderCount(folder.id);
            return (
              <div
                key={'folder:' + folder.id}
                className="file-row"
                onContextMenu={e => onOpenFolderMenu?.(e, folder)}
              >
                <button className="file-id" onClick={() => onChooseFolder(folder.id)}>
                  <Glyph kind="folder" small />
                  <span className="file-name" title={folder.name}>
                    {folder.name}
                  </span>
                </button>
                {grid && <span className="file-kind">{count ? `${count} 项` : '空文件夹'}</span>}
                {!grid && <span className="file-creator">文件夹</span>}
                <span className="file-time">{count ? `${count} 项` : '空'}</span>
                <button
                  type="button"
                  className="tool more"
                  aria-label={'操作 ' + folder.name}
                  disabled={busy}
                  onClick={e => onOpenFolderMenu?.(e, folder)}
                >
                  <Ellipsis size={16} />
                </button>
              </div>
            );
          })}
          {shown.map(({ name, key, kind, creator }) => {
            const m = fileMeta[key] || {};
            const ext = kind || extOf(name);
            const rights = catalog?.rights?.[key];
            const canConvert = rights?.download !== false && rights?.copy !== false && ext === 'docx';
            const canDuplicate =
              (rights?.duplicate ??
                (rights?.copy !== false && (!key.startsWith('office:') || rights?.download !== false))) &&
              (!key.startsWith('office:') || ['docx', 'xlsx', 'pptx', 'pdf'].includes(ext));
            return (
              <div key={key} className="file-row">
                <button
                  className="file-id"
                  onPointerEnter={e => {
                    if (e.pointerType === 'mouse' && key.startsWith('office:')) warmOffice(ext);
                  }}
                  onPointerLeave={cancelWarmup}
                  onClick={() => {
                    cancelWarmup();
                    onOpenFile(key);
                  }}
                >
                  <Glyph kind={ext} small />
                  <span className="file-name" title={name}>
                    {fileLabel(name, ext)}
                  </span>
                  {m.star && <Star size={13} className="file-star" />}
                </button>
                {home && <span className="file-kind">{libraryOf(key, creator)}</span>}
                {!grid && (
                  <span className="file-creator" title={creator || undefined}>
                    {creator || '—'}
                  </span>
                )}
                <span className="file-time">{formatTimestamp(m.opened || null)}</span>
                <Popup
                  align="end"
                  className="workspace-menu"
                  trigger={
                    <button className="tool more" aria-label={'操作 ' + name}>
                      <Ellipsis size={16} />
                    </button>
                  }
                >
                  {canConvert && (
                    <Action disabled={busy} onClick={() => onConvertDocx(key)}>
                      <FilePlus2 />
                      转为在线文档
                    </Action>
                  )}
                  <Action disabled={roleOf(key) === 'viewer'} onClick={() => onOpenDialog({ key, name, rename: true })}>
                    <Pencil aria-hidden="true" />
                    重命名
                  </Action>
                  {canDuplicate && (
                    <Action disabled={busy} onClick={() => onDuplicateFile(key, name)}>
                      <Copy aria-hidden="true" />
                      创建副本
                    </Action>
                  )}
                  {catalog && (rights?.move ?? canManage(key)) && (
                    <Action onClick={() => onOpenDialog({ key, name })}>
                      <Folder />
                      调整知识库归属
                    </Action>
                  )}
                  <Action onClick={() => onToggleStar(key, !m.star)}>
                    <Star />
                    {m.star ? '取消收藏' : '添加收藏'}
                  </Action>
                  <MenuSeparator />
                  <Action
                    danger
                    disabled={busy || !catalog?.rights?.[key]?.delete}
                    onClick={() => onRequestDeleteFile({ key, name })}
                  >
                    <Trash2 />
                    删除
                  </Action>
                </Popup>
              </div>
            );
          })}
        </div>
        {!shown.length &&
          !childFolders.length &&
          (loading ? (
            <div className="empty empty-loading" role="status">
              <Loader2 size={18} className="empty-spin" aria-hidden="true" />
              <span>正在加载文件…</span>
            </div>
          ) : (
            <div className="empty">
              <span className="empty-icon" aria-hidden="true">
                {query || filter !== '全部类型' ? (
                  <Search size={22} />
                ) : home && view === '收藏' ? (
                  <Star size={22} />
                ) : (
                  <Files size={22} />
                )}
              </span>
              <strong>
                {query || filter !== '全部类型'
                  ? '没有匹配的文件'
                  : home && view === '收藏'
                    ? '还没有收藏的文件'
                    : '暂无文件'}
              </strong>
              <p>
                {query || filter !== '全部类型'
                  ? '尝试更换关键词或切换类型筛选'
                  : home && view === '收藏'
                    ? '在文件菜单中点击「添加收藏」即可快速访问'
                    : account && home && view === '最近'
                      ? '打开过的文件会显示在这里，可在「全部」中查找已有文件'
                      : account && home && view === '共享给我'
                        ? '其他人授权给你的文件会显示在这里'
                        : '点击右上角「新建」创建文档或上传文件'}
              </p>
            </div>
          ))}
      </div>
    </>
  );
}
