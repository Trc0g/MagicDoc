import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Copy, Eye, FileText, Info, MonitorPlay, PanelsTopLeft, Pencil, Printer } from 'lucide-react';
import { useRights } from './link-access';
import { guest } from './session';
import { DocumentInfoDialog } from './DocumentInfoDialog';
import { formatTimestamp } from './utils';
import { DocumentOpening } from './document-opening';
import { DocumentHeader } from './document-header';
import { Action, Popup, PRODUCT_NAME } from './ui';
import { extOf, getOfficeFile, nativeURL, renameFile, showTemplates, update } from './files';
import { useOfficeBridge } from './use-office-bridge';
import { mountOffice, refreshOffice } from './office-api';

const WORD_EXTS = new Set(['docx', 'doc', 'docm', 'dotx', 'dotm', 'odt', 'ott', 'rtf', 'txt']);
const SHEET_EXTS = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'xltx', 'xltm', 'ods', 'ots', 'csv']);
const SLIDE_EXTS = new Set(['pptx', 'ppt', 'pptm', 'pps', 'ppsx', 'odp']);
const COPYABLE_EXTS = new Set(['docx', 'xlsx', 'pptx', 'pdf']);
const WORD_EXPORT_EXTS = new Set(['DOCX', 'PDF', 'MD', 'HTML', 'JPG', 'PNG', 'DOCM']);
const WIDTH_IDS = ['实际大小', '适合宽度', '适合整页'];
const ACTION_ICONS = { 打印: Printer };
const EXPORT_LABELS = {
  DOCX: 'Word 文档 (.docx)',
  MD: 'Markdown (.md)',
  HTML: 'HTML 网页 (.html)',
  XLSX: 'Excel 表格 (.xlsx)',
  PDF: 'PDF 文档 (.pdf)',
  CSV: 'CSV 数据 (.csv)',
  PPTX: 'PowerPoint (.pptx)',
  PNG: 'PNG 图片 (.png)',
  JPG: 'JPEG 图片 (.jpg)',
};

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({ id, notify, snapshot, office }) {
  const [file, setFile] = useState(snapshot ?? null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (snapshot) return;
    let active = true;
    getOfficeFile(id)
      .then(f => {
        if (active) setFile(f);
      })
      .catch(e => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, snapshot]);

  if (error) return <DocumentOpening error={error} />;
  return file ? <OfficeEditor key={id} file={file} setFile={setFile} notify={notify} office={office} /> : <DocumentOpening />;
}

function OfficeEditor({ file: { id, name, storageName, managedOffice, updatedAt, createdAt, creator, role, rights }, setFile, notify, office }) {
  const allowed = useRights(rights);
  const fileKey = 'office:' + id;
  const ext = extOf(name);
  const word = WORD_EXTS.has(ext);
  const sheet = SHEET_EXTS.has(ext);
  const slides = SLIDE_EXTS.has(ext);
  const canCopy = !guest && allowed.copy && allowed.download && COPYABLE_EXTS.has(ext);
  const queryMode = new URLSearchParams(location.search).get('mode');
  const canEdit = ['owner', 'admin', 'editor', 'legacy'].includes(role);
  const defaultEdit = queryMode === null && (word || sheet || slides);
  let mode = 'view';
  if (canEdit && (defaultEdit || queryMode === 'edit')) mode = 'edit';
  if (canEdit && word && queryMode === 'review') mode = 'review';
  const container = useRef(null);
  const [legacy, setLegacy] = useState(false);
  const [fresh, setFresh] = useState(null);
  const [openError, setOpenError] = useState('');
  const config = fresh ?? office;
  const direct = !legacy && !!config?.config?.document && config.mode === mode;
  useEffect(() => {
    if (!managedOffice || direct || legacy) return;
    const ctrl = new AbortController();
    refreshOffice(id, mode, ctrl.signal)
      .then(config => setFresh({config, mode}))
      .catch(error => { if (!ctrl.signal.aborted) setOpenError(error.message); });
    return () => ctrl.abort();
  }, [id, mode, managedOffice, direct, legacy]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  const {
    host,
    hosted,
    details,
    state,
    sync,
    isPreview,
    entries,
    presence,
    slideFrame,
    pendingMode,
    copying,
    pendingCopy,
    request,
    hostedCommand,
    changeMode,
    copyFile,
    startSlides,
  } = useOfficeBridge({
    id,
    name,
    storageName,
    fileKey,
    sheet,
    slides,
    mode,
    direct,
    canCopy,
    menuOpen,
    setMenuOpen,
    setFile,
    notify,
  });

  useEffect(() => {
    if (!direct) return;
    return mountOffice(container.current, host, {
      office: config, id, mode, canEdit, notify, fallback: () => setLegacy(true),
    });
  }, [direct, host, config, id, mode, canEdit, notify]);

  useEffect(() => {
    document.title = name + ' · ' + PRODUCT_NAME;
  }, [name]);

  useEffect(() => {
    update(fileKey, { opened: Date.now() });
  }, [fileKey]);

  async function rename(value) {
    const title = value.trim();
    if (!title) {
      notify('请输入文档名称');
      return false;
    }
    try {
      setFile(await renameFile(fileKey, title));
      return true;
    } catch (e) {
      notify(e.message);
      return false;
    }
  }

  const run = cmdId => {
    setMenuOpen(false);
    request('run', cmdId);
  };

  const renderAction = (entry, label) => {
    if (!entry) return null;
    const Icon = ACTION_ICONS[entry.id];
    return (
      <Action key={entry.id} disabled={entry.disabled} onClick={() => run(entry.id)}>
        {Icon && <Icon />}
        {label || entry.label}
        {entry.ext && <small>{entry.ext}</small>}
      </Action>
    );
  };

  const action = (cmdId, label) => renderAction(entries.find(e => e.id === cmdId), label);

  const downloads = entries.filter(e => e.ext);
  const toolbarHidden = entries.some(e => e.layout === 'hidden' && e.checked);
  const status = {
    ready: '已保存',
    editing: '正在保存',
    unsaved: '未保存',
    offline: '正在重连',
    readonly: hosted ? (hosted.canSwitchMode ? '预览' : '只读') : '',
  }[state];

  const ribbonDownloads =
    word && !isPreview
      ? downloads
          .filter(item => !item.disabled && WORD_EXPORT_EXTS.has(item.ext))
          .map(item => ({ id: item.id, label: item.label, run: () => run(item.id) }))
      : [];
  const hostedExports = ribbonDownloads.length ? [] : hosted?.exports ?? [];
  const showOriginal = !word && hosted?.canDownloadOriginal && !hostedExports.includes(ext.toUpperCase());
  const singlePdf = !word && !showOriginal && hostedExports.length === 1 && hostedExports[0] === 'PDF';
  const downloadItems = [
    ...(showOriginal ? [{ label: '下载原文件', run: () => hostedCommand('original') }] : []),
    ...ribbonDownloads,
    ...hostedExports.map(format => ({
      label: singlePdf ? '下载 PDF' : EXPORT_LABELS[format] || '下载 ' + format,
      run: () => hostedCommand('export', format),
    })),
  ];

  const canRename = mode === 'edit' && hosted?.canRename && (!word || details?.canRename);

  return (
    <main className="edit-page">
      <DocumentHeader
        fileKey={fileKey}
        sheet={sheet}
        name={name}
        displayName={name.replace(/\.[^.]+$/, '')}
        onRename={canRename ? rename : undefined}
        renameLimit={255}
        word={word}
        onFind={word && !isPreview && sync ? () => request('run', '查找') : undefined}
        leftTitle
        state={state === 'unsaved' ? 'offline' : state}
        notify={notify}
        updatedAt={word ? undefined : updatedAt}
        status={status}
        downloads={allowed.download ? downloadItems : []}
        presence={
          presence.count > 1 && (
            <span
              className="doc-presence"
              title={presence.users.map(u => u.name).filter(Boolean).join('、') || undefined}
            >
              {presence.count} 人在线
            </span>
          )
        }
        onPrint={
          allowed.print && hosted?.canPrint
            ? () => {
                setMenuOpen(false);
                hostedCommand('print');
              }
            : undefined
        }
        menuOpen={menuOpen}
        onMenuChange={setMenuOpen}
        extra={
          <>
            {canEdit &&
              hosted?.canSwitchMode &&
              (isPreview ? (
                <button type="button" className="doc-edit-btn" disabled={!!pendingMode} onClick={() => changeMode('edit')}>
                  <Pencil size={14} />
                  <span>编辑</span>
                </button>
              ) : (
                <button type="button" className="doc-share" disabled={!!pendingMode} onClick={() => changeMode('view')}>
                  <Eye size={14} />
                  <span>{pendingMode === 'view' ? '正在保存…' : '退出编辑'}</span>
                </button>
              ))}
            {slides && slideFrame && (
              <div className="slide-play-controls">
                <button type="button" className="doc-slideshow" onClick={() => startSlides(false)}>
                  <MonitorPlay size={14} />
                  开始演示
                </button>
                <Popup
                  align="end"
                  sideOffset={6}
                  className="slide-play-menu"
                  trigger={
                    <button type="button" className="doc-slideshow slide-play-options" aria-label="演示选项">
                      <ChevronDown size={13} />
                    </button>
                  }
                >
                  <Action onClick={() => startSlides(false)}>从头开始</Action>
                  <Action onClick={() => startSlides(true)}>从当前页开始</Action>
                </Popup>
              </div>
            )}
          </>
        }
      >
        {word && !isPreview ? (
          <div className="word-more-menu">
            {entries.some(e => WIDTH_IDS.includes(e.id)) && (
              <section className="width-choices">
                <span>页面显示</span>
                <div>{WIDTH_IDS.map(cmdId => action(cmdId))}</div>
              </section>
            )}
            <section>
              {showTemplates && entries.some(e => e.id === 'download:DOTX') && (
                <Action onClick={() => run('download:DOTX')}>
                  <FileText />
                  保存为模板
                </Action>
              )}
              {canCopy && (
                <Action disabled={copying || pendingCopy} onClick={copyFile}>
                  <Copy />
                  {copying || pendingCopy ? '正在创建副本…' : '创建副本'}
                </Action>
              )}
            </section>
            <section>
              {toolbarHidden && (
                <Action onClick={() => run('layout:compact')}>
                  <PanelsTopLeft />
                  显示工具栏
                </Action>
              )}
            </section>
          </div>
        ) : (
          canCopy && (
            <Action disabled={copying || pendingCopy} onClick={copyFile}>
              <Copy />
              {copying || pendingCopy ? '正在创建副本…' : '创建副本'}
            </Action>
          )
        )}
        <Action onClick={() => {
          setInfoOpen(true);
          if (word) hostedCommand('document-info');
        }}>
          <Info />
          文档信息
        </Action>
      </DocumentHeader>
      <DocumentInfoDialog
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        title={name}
        author={creator}
        createdAt={createdAt}
        updatedAt={updatedAt}
        edited={updatedAt != null && updatedAt !== createdAt}
        formatDate={formatTimestamp}
        stats={hosted?.wordStats}
        count={word ? hosted?.wordStats?.pages : hosted?.pageCount}
        countLabel={sheet ? '工作表数' : slides ? '幻灯片数' : '页数'}
      />
      {direct ? (
        <div key="direct" className="editor-host" ref={container} />
      ) : managedOffice ? (
        <DocumentOpening error={legacy ? '编辑器加载失败，请刷新重试' : openError} />
      ) : (
        <div key="legacy" className="editor-host">
          <iframe ref={host} title="Office 编辑器" src={nativeURL(storageName, mode)} />
        </div>
      )}
    </main>
  );
}
