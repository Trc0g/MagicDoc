import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describeAttachment } from './utils';
import { Editor, Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { collab } from 'prosemirror-collab';
import { Clock3, Copy, FileText, Info, Search, UserRound, X } from 'lucide-react';
import { peerCursors } from '../../editor/web-apps/apps/richtexteditor/peer-cursors';
import { extensions } from '../../editor/web-apps/apps/richtexteditor/schema';
import { marginMm } from '../../editor/web-apps/apps/richtexteditor/document-menu';
import { TableTools } from '../../editor/web-apps/apps/richtexteditor/table-tools';
import { RichToolbar } from '../../editor/web-apps/apps/richtexteditor/toolbar';
import { useRights } from './link-access';
import { guest } from './session';
import { DocumentOpening } from './document-opening';
import { DocumentHeader } from './document-header';
import { Action, Glyph, Popup, PRODUCT_NAME, Tool } from './ui';
import { newClientID } from './client-id';
import { connectDocument } from './rich-sync';
import { documentAPI, downloadAttachment, newDocument, uploadMedia } from './rich-api';
import { hasUploads, uploadPlaceholders } from '../../editor/web-apps/apps/richtexteditor/upload-placeholder';
import { mediaInput, uploadEmbeddedImages } from '../../editor/web-apps/apps/richtexteditor/media';
import { extOf, fileNode, fileURL, listFiles, meta, showTemplates, update, upload } from './files';
import { FindBar } from './rich/FindBar';
import { OutlinePanel } from './rich/OutlinePanel';
import { DocumentInfoDialog, documentStats } from './DocumentInfoDialog';
import './rich-editor.css';

const TOOLBAR_UI = { Popup, Action, Tool, Glyph };
const TOOLBAR_WORKSPACE = { extOf, fileURL, listFiles, meta, showTemplates, upload };
const TEMPLATES = [
  ['meeting', '会议纪要'],
  ['brief', '项目简报'],
];

const findKey = new PluginKey('richFindHighlight');
const findHighlight = new Plugin({
  key: findKey,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, previous) => tr.getMeta(findKey) ?? previous.map(tr.mapping, tr.doc),
  },
  props: { decorations: state => findKey.getState(state) },
});

const dateStamp = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const formatDate = ms => dateStamp.format(new Date(ms));

function hasDocAttachment(value, docId) {
  const re = new RegExp(`/studio/api/documents/${docId}/attachments/[a-f0-9]{32}(?:$|[^a-f0-9])`);
  let matched = false;
  if (value?.descendants) {
    value.descendants(node => {
      if (matched) return false;
      if (node.type.name === 'fileCard' && typeof node.attrs?.href === 'string' && re.test(node.attrs.href)) {
        matched = true;
        return false;
      }
      if (node.isText && node.marks?.some(mark => typeof mark.attrs?.href === 'string' && re.test(mark.attrs.href))) {
        matched = true;
        return false;
      }
    });
    return matched;
  }
  const walk = node => {
    if (matched || !node || typeof node !== 'object') return;
    if (node.type === 'fileCard' && typeof node.attrs?.href === 'string' && re.test(node.attrs.href)) {
      matched = true;
      return;
    }
    if (Array.isArray(node.marks) && node.marks.some(mark => typeof mark.attrs?.href === 'string' && re.test(mark.attrs.href))) {
      matched = true;
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  walk(value);
  return matched;
}

export default function RichEditor({ id, notify, snapshot }) {
  const [initial, setInitial] = useState(snapshot ?? null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (snapshot) return;
    const ctrl = new AbortController();
    documentAPI(id, undefined, ctrl.signal)
      .then(setInitial)
      .catch(e => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [id, snapshot]);

  if (!initial) return <DocumentOpening error={error} />;
  return <Document id={id} initial={initial} notify={notify} />;
}

function Document({ id, initial, notify }) {
  const [rights, setRights] = useState(initial.rights);
  const allowed = useRights(rights);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const toolbarWorkspace = useMemo(
    () => {
      const uploadImage = (file, progress) => uploadMedia(id, file, 'images', initial.uploadLimits, progress);
      return {
        ...TOOLBAR_WORKSPACE,
        uploadAttachment: (file, progress) => uploadMedia(id, file, 'attachments', initial.uploadLimits, progress),
        uploadImage,
        prepareImages: doc => uploadEmbeddedImages(doc, uploadImage),
      };
    },
    [id, initial.uploadLimits],
  );
  const canvas = useRef(null);
  const titleInput = useRef(null);
  const [editor, setEditor] = useState(null);
  const [, render] = useState(0);
  const [name, setName] = useState(initial.name);
  const [icon, setIcon] = useState(initial.icon);
  const [infoOpen, setInfoOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [readOnly, setReadOnly] = useState(initial.role === 'viewer');
  const [status, setStatus] = useState('已保存');
  const [conflict, setConflict] = useState(false);
  const [titleFocus, setTitleFocus] = useState(false);
  const [templatesClosed, setTemplatesClosed] = useState(false);
  const [templateQuery, setTemplateQuery] = useState('');
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [hitIndex, setHitIndex] = useState(-1);
  const [online, setOnline] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(initial.updatedAt);
  const [stats, setStats] = useState({ chars: 0, words: 0 });

  const draft = useRef({ name: initial.name, icon: initial.icon, content: initial.content });
  const sync = useRef(null);
  const leaving = useRef(false);

  // Show who created the document (recorded server-side), not whoever is viewing it.
  const author = typeof initial.creator === 'string' && initial.creator.trim() ? initial.creator.trim() : '';
  const fileKey = 'rich:' + id;
  const [view, setView] = useState(() => ({
    width: 'standard',
    title: true,
    outline: false,
    ...meta()[fileKey]?.readingView,
  }));

  function changeView(patch) {
    const next = { ...view, ...patch };
    setView(next);
    update(fileKey, { readingView: next });
  }

  async function useTemplate(key, label) {
    if (loadingTemplate || !editor?.isEditable || !editor.isEmpty) return;
    setLoadingTemplate(true);
    try {
      const { readWord } = await import('../../editor/web-apps/apps/richtexteditor/import-word');
      const response = await fetch('/studio/templates/' + key + '.docx');
      if (!response.ok) throw Error('无法读取模板');
      const content = await readWord(new File([await response.blob()], label + '.docx'));
      await toolbarWorkspace.prepareImages(content);
      if (editor.isDestroyed || !editor.isEditable || !editor.isEmpty) return;
      editor.chain().focus().setContent(content).run();
      if (!draft.current.name) rename(label);
    } catch (e) {
      notify(e.message);
    } finally {
      setLoadingTemplate(false);
    }
  }

  // Always-on word count for document info; debounced so large documents stay responsive while typing.
  const doc = editor?.state.doc;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const timer = setTimeout(() => {
      const text = editor.getText({ blockSeparator: '\n' });
      const { chars, words } = documentStats(text);
      setStats(old => (old.chars === chars && old.words === words ? old : { chars, words }));
    }, 300);
    return () => clearTimeout(timer);
  }, [editor, doc]);

  function flush() {
    return sync.current?.flush();
  }

  function edit(changes) {
    Object.assign(draft.current, changes);
    sync.current?.changed(changes);
  }

  function rename(value) {
    setName(value);
    edit({ name: value });
  }

  useEffect(() => {
    const client = newClientID();
    const collaboration = Extension.create({
      name: 'documentCollaboration',
      addProseMirrorPlugins: () => [collab({ clientID: client }), peerCursors, findHighlight, uploadPlaceholders],
    });
    const instance = new Editor({
      editable: !readOnly,
      element: canvas.current,
      mountFileGlyph(container, ext) {
        const { kind, label } = describeAttachment(ext);
        const root = createRoot(container);
        root.render(<Glyph kind={kind} small />);
        return {
          label,
          destroy: () => queueMicrotask(() => root.unmount()),
        };
      },
      downloadAttachment,
      canDownload: () => allowedRef.current.download,
      onFileError: message => notifyRef.current(message),
      extensions: [...extensions, collaboration],
      content: initial.content,
      editorProps: {
        ...mediaInput(() => instance, toolbarWorkspace),
        attributes: { role: 'textbox', 'aria-label': '文档正文', 'aria-multiline': 'true' },
        handleKeyDown(editorView, e) {
          if (
            editorView.editable &&
            e.key === '/' &&
            !e.metaKey &&
            !e.ctrlKey &&
            !editorView.state.selection.$from.parent.type.spec.code &&
            !editorView.state.selection.$from.parent.content.size &&
            !e.isComposing
          ) {
            e.preventDefault();
            setInsertOpen('caret');
            return true;
          }
          return false;
        },
      },
      onTransaction: () => render(n => n + 1),
      onUpdate: ({ editor: ed, transaction }) => {
        draft.current.content = ed.getJSON();
        if (!transaction.getMeta('remoteSync')) sync.current?.changed();
      },
    });
    sync.current = connectDocument({
      editor: instance,
      id,
      client,
      version: initial.version,
      onMeta: ({ name: nextName, icon: nextIcon, updatedAt: nextUpdated, rights: nextRights }) => {
        setRights(nextRights);
        Object.assign(draft.current, { name: nextName, icon: nextIcon });
        setName(nextName);
        setIcon(nextIcon);
        if (nextUpdated) setUpdatedAt(nextUpdated);
      },
      onStatus: setStatus,
      onOnline: setOnline,
      onRole: role => {
        const locked = role === 'viewer';
        if (instance.isEditable === locked) instance.setEditable(!locked, false);
        setReadOnly(locked);
      },
      onConflict: message => {
        setConflict(message || '另一窗口已保存修改。');
        setStatus(message ? '未保存' : '版本冲突');
      },
    });
    setEditor(instance);
    update(fileKey, { opened: Date.now() });
    if (sessionStorage.getItem('magicdoc.new-title') === fileKey) {
      sessionStorage.removeItem('magicdoc.new-title');
      titleInput.current.focus();
    }
    function beforeUnload(e) {
      if (!leaving.current && (sync.current?.dirty() || hasUploads(instance.state))) {
        e.preventDefault();
        e.returnValue = '';
        flush();
      }
    }
    function hidden() {
      if (document.visibilityState === 'hidden') flush();
    }
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      sync.current?.destroy();
      instance.destroy();
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [id]);

  useEffect(() => {
    document.title = (name || '无标题文档') + ' · ' + PRODUCT_NAME;
  }, [name]);

  async function exportWord() {
    try {
      const { wordBlob } = await import('../../editor/web-apps/apps/richtexteditor/export-word');
      const url = URL.createObjectURL(await wordBlob(name || '无标题文档', draft.current.content));
      const a = document.createElement('a');
      a.href = url;
      a.download = (name || '无标题文档') + '.docx';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      notify(e.message);
    }
  }

  async function copy() {
    try {
      const d = draft.current;
      const key = await newDocument(
        (d.name || '无标题文档').slice(0, 155) + ' 副本',
        d.content,
        d.icon,
        await fileNode(fileKey),
        id,
      );
      leaving.current = true;
      location.assign(fileURL(key));
    } catch (e) {
      notify(e.message);
    }
  }

  const findHits = [];
  if (finding && editor && query) {
    const needle = query.toLowerCase();
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      const text = node.text.toLowerCase();
      let at = text.indexOf(needle);
      while (at >= 0) {
        findHits.push(pos + at);
        at = text.indexOf(needle, at + needle.length);
      }
    });
  }
  const activeHit = findHits.length && hitIndex >= 0 && hitIndex < findHits.length ? hitIndex : -1;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const marks =
      finding && query && findHits.length
        ? findHits.map((pos, i) =>
            Decoration.inline(pos, pos + query.length, {
              class: i === activeHit ? 'rich-find-match rich-find-current' : 'rich-find-match',
            }),
          )
        : [];
    editor.view.dispatch(
      editor.state.tr
        .setMeta(findKey, DecorationSet.create(editor.state.doc, marks))
        .setMeta('addToHistory', false),
    );
  }, [editor, finding, query, activeHit, findHits.length]);

  useEffect(() => {
    setHitIndex(finding && query && findHits.length ? 0 : -1);
  }, [finding, query]);

  function closeFind() {
    setFinding(false);
    editor?.commands.focus();
  }

  function findMatch(step = 1) {
    if (!editor || !query) return;
    if (!findHits.length) {
      notify('未找到匹配文字');
      return;
    }
    const idx =
      activeHit < 0 ? (step > 0 ? 0 : findHits.length - 1) : (activeHit + step + findHits.length) % findHits.length;
    setHitIndex(idx);
    const from = findHits[idx];
    editor.chain().setTextSelection({ from, to: from + query.length }).scrollIntoView().run();
  }

  const title = name || '无标题文档';
  const createdAt = new Date(initial.created).getTime();
  const edited = Number.isFinite(updatedAt) && updatedAt - createdAt > 60000;
  const time = edited ? formatDate(updatedAt) + ' 更新' : formatDate(createdAt) + ' 创建';
  const timeTitle = '创建于 ' + formatDate(createdAt) + (edited ? '，最近更新于 ' + formatDate(updatedAt) : '');
  const layout = editor?.state.doc.attrs || {};
  const landscape = layout.orientation === 'landscape';
  const margin = marginMm[layout.paperMargin] || 25.4;
  const width = view.width === 'full' ? '100%' : (view.width === 'wide' ? 1088 : 856) + (landscape ? 232 : 0) + 'px';
  const paperPad = Math.round(margin * 2.5) + 'px';
  const headings = [];
  if (view.outline) {
    editor?.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && node.textContent) {
        headings.push({ pos, level: node.attrs.level, text: node.textContent });
      }
    });
  }
  const textSize = [9, 10, 11, 12, 14, 16, 18].includes(layout.baseFontSize) ? layout.baseFontSize : 11;
  const gap = [0, 4, 6, 12].includes(layout.paragraphGap) ? layout.paragraphGap + 'pt' : '.55em';
  const uploading = hasUploads(editor?.state);
  const pendingMedia = uploading && status === '已保存';
  const syncState = readOnly
    ? 'readonly'
    : !uploading && status === '已保存'
      ? 'ready'
      : status.includes('未保存') || status === '正在重连' || conflict
        ? 'offline'
        : 'editing';
  const filteredTemplates = TEMPLATES.filter(([, label]) => label.includes(templateQuery.trim()));
  const hasAttachments = hasDocAttachment(editor?.state.doc ?? draft.current.content, id);
  const canDuplicate = !uploading && allowed.copy && (!hasAttachments || allowed.download);

  return (
    <main
      className="rich-page"
      style={{
        '--reading-width': width,
        '--paper-pad': paperPad,
        '--base-text': textSize + 'pt',
        '--paragraph-gap': gap,
      }}
    >
      <style media="print">{`@page {size:A4 ${landscape ? 'landscape' : 'portrait'};margin:${margin}mm}`}</style>
      <DocumentHeader
        fileKey={fileKey}
        word
        leftTitle
        name={title}
        onRename={
          readOnly || !editor
            ? undefined
            : async value => {
                const trimmed = value.trim();
                if (!trimmed) {
                  notify('请输入文档名称');
                  return false;
                }
                rename(trimmed);
                return flush();
              }
        }
        status={readOnly ? '只读' : pendingMedia ? '有文件待插入' : status}
        state={syncState}
        downloads={allowed.download ? [{ label: '导出 Word (.docx)', run: exportWord }] : []}
        onPrint={allowed.print ? () => window.print() : undefined}
        presence={
          online.length > 1 && (
            <span className="doc-presence peer-faces" aria-label={online.map(p => p.name).join('、')}>
              {online.slice(0, 4).map(p => (
                <span
                  key={p.id}
                  title={p.name}
                  style={{ '--peer': 'hsl(' + (parseInt(p.id.slice(0, 4), 16) % 360) + ' 54% 42%)' }}
                >
                  {p.avatar ? <img src={p.avatar} alt={p.name} /> : Array.from(p.name)[0]}
                </span>
              ))}
              {online.length} 人在线
            </span>
          )
        }
        notify={notify}
        findActive={finding}
        onFind={() => setFinding(value => !value)}
      >
        {!guest && canDuplicate && (
          <Action onClick={copy}>
            <Copy />
            创建副本
          </Action>
        )}
        <Action onClick={() => setInfoOpen(true)}>
          <Info />
          文档信息
        </Action>
      </DocumentHeader>
      {editor && !readOnly && (
        <RichToolbar
          actions={{ view, changeView }}
          notify={notify}
          editor={editor}
          enabled={!readOnly && !titleFocus}
          insertOpen={insertOpen}
          setInsertOpen={setInsertOpen}
          ui={TOOLBAR_UI}
          workspace={toolbarWorkspace}
        />
      )}
      {conflict && (
        <div className="rich-notice" role="status">
          {conflict}
          {!guest && canDuplicate && <button onClick={copy}>为当前编辑创建副本</button>}
        </div>
      )}
      {!conflict && status.includes('未保存') && (
        <div className="rich-notice" role="status">
          {status}
          <button onClick={flush}>重试保存</button>
          {allowed.download && <button onClick={exportWord}>导出当前内容</button>}
        </div>
      )}
      <div className="rich-stage">
        {finding && (
          <FindBar
            query={query}
            onQueryChange={setQuery}
            hitCount={findHits.length}
            activeHit={activeHit}
            onFind={findMatch}
            onClose={closeFind}
          />
        )}
        {view.outline && (
          <OutlinePanel
            headings={headings}
            onSelect={pos => {
              editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run();
              if (innerWidth < 900) changeView({ outline: false });
            }}
            onClose={() => changeView({ outline: false })}
          />
        )}
        <div className="rich-scroll">
          <article className="rich-paper">
            <input
              hidden={!view.title}
              ref={titleInput}
              className="rich-title"
              aria-label="文档标题"
              placeholder="无标题文档"
              maxLength={160}
              readOnly={readOnly}
              value={name}
              onFocus={() => setTitleFocus(true)}
              onBlur={() => setTitleFocus(false)}
              onChange={e => rename(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (editor) {
                    editor.commands.setTextSelection(1);
                    editor.view.focus();
                  }
                }
              }}
            />
            <div hidden={!view.title} className="rich-meta">
              {author && (
                <>
                  <span>
                    <UserRound size={14} />
                    {author}
                  </span>
                  <i />
                </>
              )}
              <span title={timeTitle}>
                <Clock3 size={14} />
                {time}
              </span>
            </div>
            <div className="rich-body">
              <div className="rich-canvas" ref={canvas} data-empty={editor?.isEmpty && !uploading} data-readonly={readOnly} />
              {editor && !readOnly && <TableTools editor={editor} canvas={canvas} />}
            </div>
          </article>
        </div>
      </div>
      {showTemplates && !uploading && editor?.isEmpty && !readOnly && !templatesClosed && (
        <section className="rich-templates" aria-label="文档模板">
          <div>
            <label>
              <Search size={14} />
              <input
                aria-label="搜索模板"
                placeholder="输入关键词搜索模板"
                value={templateQuery}
                onChange={e => setTemplateQuery(e.target.value)}
              />
            </label>
            <button aria-label="关闭模板" onClick={() => setTemplatesClosed(true)}>
              <X size={15} />
            </button>
          </div>
          <div className="rich-template-cards">
            {filteredTemplates.map(([key, label]) => (
              <button key={key} disabled={loadingTemplate} onClick={() => useTemplate(key, label)}>
                <FileText size={16} />
                {label}
              </button>
            ))}
            {!filteredTemplates.length && <small>没有匹配的模板</small>}
          </div>
        </section>
      )}
      <DocumentInfoDialog
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        title={title}
        author={author}
        createdAt={createdAt}
        updatedAt={updatedAt}
        edited={edited}
        stats={stats}
        formatDate={formatDate}
      />
    </main>
  );
}
