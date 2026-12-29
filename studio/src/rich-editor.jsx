import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describeAttachment } from './utils';
import { Editor, Extension } from '@tiptap/core';
import { collab } from 'prosemirror-collab';
import { Clock3, Copy, FileText, Info, Keyboard, Search, UserRound, X } from 'lucide-react';
import { peerCursors } from '../../editor/web-apps/apps/richtexteditor/peer-cursors';
import { extensions } from '../../editor/web-apps/apps/richtexteditor/schema';
import { marginMm } from '../../editor/web-apps/apps/richtexteditor/document-menu';
import { TableTools } from '../../editor/web-apps/apps/richtexteditor/table-tools';
import { BlockTools } from '../../editor/web-apps/apps/richtexteditor/block-tools';
import { findBlockPosById } from '../../editor/web-apps/apps/richtexteditor/block-ops';
import { setBlockVisualState } from '../../editor/web-apps/apps/richtexteditor/blocks';
import { RichToolbar } from '../../editor/web-apps/apps/richtexteditor/toolbar';
import { hasMentionOf, selfMentionHighlight } from '../../editor/web-apps/apps/richtexteditor/mention';
import { MentionMenu, MentionPopover } from '../../editor/web-apps/apps/richtexteditor/mention-menu';
import { useRights } from './link-access';
import { account, guest } from './session';
import { blockURL, hashBlock } from './document-links';
import { DocumentOpening } from './document-opening';
import { DocumentHeader, OnlinePeople } from './document-header';
import { Action, Glyph, Popup, PRODUCT_NAME, Tool } from './ui';
import { newClientID } from './client-id';
import { connectDocument } from './rich-sync';
import { documentAPI, downloadAttachment, mentionCandidates, newDocument, updateMention, uploadMedia } from './rich-api';
import { hasUploads, uploadPlaceholders } from '../../editor/web-apps/apps/richtexteditor/upload-placeholder';
import { mediaInput, uploadEmbeddedImages } from '../../editor/web-apps/apps/richtexteditor/media';
import { extOf, fileNode, fileURL, listFiles, meta, showTemplates, update, upload } from './files';
import { composing, editShortcut, panelShortcut, toolTitle } from '../../editor/web-apps/apps/richtexteditor/shortcuts';
import { ShortcutDialog } from './rich/ShortcutDialog';
import { FindBar, findHighlight } from './rich/FindBar';
import { OutlinePanel } from './rich/OutlinePanel';
import { DocumentInfoDialog, documentStats } from './DocumentInfoDialog';
import './rich-editor.css';

function RichTool(props) {
  return <Tool title={toolTitle(props.label)} {...props} />;
}
const TOOLBAR_UI = { Popup, Action, Tool: RichTool, Glyph };
const TOOLBAR_WORKSPACE = { extOf, fileURL, listFiles, meta, showTemplates, upload };
const TEMPLATES = [
  ['meeting', '会议纪要'],
  ['brief', '项目简报'],
];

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
  const [editor, setEditor] = useState(null);
  // A restricted browser action stays cancelled. Formatting and syncing
  // inside an editable document still work without copy/download permission.
  const restrictedKey = React.useCallback(e => {
    if (editor && !editor.isDestroyed && e.target === editor.view.dom) {
      editor.view.props.handleKeyDown(editor.view, e);
    }
  }, [editor]);
  const allowed = useRights(rights, restrictedKey);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const [readOnly, setReadOnly] = useState(initial.role === 'viewer');
  const mentionsEnabled = !readOnly && !guest && !!account;
  const toolbarWorkspace = useMemo(
    () => {
      const uploadImage = (file, progress) => uploadMedia(id, file, 'images', initial.uploadLimits, progress);
      return {
        ...TOOLBAR_WORKSPACE,
        mentionsEnabled,
        uploadAttachment: (file, progress) => uploadMedia(id, file, 'attachments', initial.uploadLimits, progress),
        uploadImage,
        prepareImages: doc => uploadEmbeddedImages(doc, uploadImage),
      };
    },
    [id, initial.uploadLimits, mentionsEnabled],
  );
  const paper = useRef(null);
  const canvas = useRef(null);
  const titleInput = useRef(null);
  const mentionKeyRef = useRef(null);
  const slashKeyRef = useRef(null);
  const mentionClickRef = useRef(null);
  const mentionCardsBlockedRef = useRef(false);
  const mentionNextFetchAtRef = useRef(0);
  const mentionInflightRef = useRef(null);
  const mentionDocRef = useRef(id);
  mentionDocRef.current = id;
  const [, render] = useState(0);
  const [activeMention, setActiveMention] = useState(null);
  const [mentionData, setMentionData] = useState(null);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState('');
  const [name, setName] = useState(initial.name);
  const [icon, setIcon] = useState(initial.icon);
  const [infoOpen, setInfoOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [status, setStatus] = useState('已保存');
  const [conflict, setConflict] = useState(false);
  const [titleFocus, setTitleFocus] = useState(false);
  const [templatesClosed, setTemplatesClosed] = useState(false);
  const [templateQuery, setTemplateQuery] = useState('');
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [finding, setFinding] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const linkRef = useRef(null);
  const [online, setOnline] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(initial.updatedAt);
  const [stats, setStats] = useState({ chars: 0, words: 0 });

  const draft = useRef({ name: initial.name, icon: initial.icon });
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
    mentionCardsBlockedRef.current = false;
    mentionNextFetchAtRef.current = 0;
    mentionInflightRef.current = null;
    setActiveMention(null);
    setMentionData(null);
    setMentionError('');
    const client = newClientID();
    const queue = collab({ clientID: client });
    const collaboration = Extension.create({
      name: 'documentCollaboration',
      addProseMirrorPlugins: () => [queue, peerCursors, findHighlight, uploadPlaceholders, selfMentionHighlight(account?.id)],
    });
    const shortcuts = {
      save: flush,
      link: () => linkRef.current?.(),
    };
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
        handleClickOn(_view, _pos, node, nodePos, event) {
          if (node.type.name !== 'mention') return false;
          const dom = event.target?.closest?.('.rich-mention');
          if (!dom) return false;
          return mentionClickRef.current?.({
            id: node.attrs.id || '',
            mentionKey: node.attrs.mentionKey,
            label: node.attrs.label || '用户',
            pos: nodePos,
            dom,
          }) ?? false;
        },
        // Bypass all keymaps while composing, including those from StarterKit.
        handleDOMEvents: { keydown: (view, e) => composing(e) || view.composing },
        handleKeyDown(view, e) {
          if (mentionKeyRef.current?.(e)) return true;
          if (slashKeyRef.current?.(e)) return true;
          return view.dom === e.target && editShortcut(instance, e, shortcuts);
        },
      },
      onTransaction: () => render(n => n + 1),
      onSelectionUpdate: ({ transaction }) => {
        if (!transaction.docChanged) sync.current?.cursor();
      },
      onUpdate: ({ transaction }) => {
        if (transaction.docChanged) {
          // Keep a pending invitation attached while the author continues typing.
          setActiveMention(item => item?.dom?.isConnected && (item.pending || item.grant) ? item : null);
        }
        if (!transaction.getMeta('remoteSync')) {
          const urgent = transaction.getMeta('uploadComplete') || transaction.getMeta('blockLink') ||
            ['paste', 'drop'].includes(transaction.getMeta('uiEvent'));
          sync.current?.changed(undefined, urgent);
        }
      },
    });
    sync.current = connectDocument({
      editor: instance,
      queue,
      root: paper.current,
      id,
      client,
      version: initial.version,
      leaving: () => leaving.current,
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
    return () => {
      sync.current?.destroy();
      sync.current = null;
      instance.destroy();
    };
  }, [id]);

  const ensureMentionUsers = useCallback(
    (force = false) => {
      if (!mentionsEnabled || mentionInflightRef.current) return;
      if (!force && Date.now() < mentionNextFetchAtRef.current) return;
      const targetDoc = id;
      setMentionLoading(true);
      setMentionError('');
      const req = mentionCandidates(targetDoc)
        .then(result => {
          if (mentionDocRef.current !== targetDoc) return;
          setMentionData(result);
          mentionNextFetchAtRef.current = Date.now() + (result.usersAvailable === false ? 10000 : 30000);
        })
        .catch(e => {
          if (mentionDocRef.current !== targetDoc) return;
          setMentionError(e?.message || '无法加载成员列表');
          mentionNextFetchAtRef.current = Date.now() + 10000;
        })
        .finally(() => {
          if (mentionInflightRef.current === req) {
            mentionInflightRef.current = null;
          }
          if (mentionDocRef.current === targetDoc) {
            setMentionLoading(false);
          }
        });
      mentionInflightRef.current = req;
    },
    [id, mentionsEnabled],
  );

  const retryMentionUsers = useCallback(() => ensureMentionUsers(true), [ensureMentionUsers]);

  const mentionCandidatesState = useMemo(
    () => ({
      data: mentionData,
      loading: mentionLoading,
      error: mentionError,
      ensureLoaded: ensureMentionUsers,
      retry: retryMentionUsers,
    }),
    [mentionData, mentionLoading, mentionError, ensureMentionUsers, retryMentionUsers],
  );

  useEffect(() => {
    if (!mentionsEnabled) {
      mentionClickRef.current = null;
      setActiveMention(null);
      return;
    }
    mentionClickRef.current = item => {
      const inspect = rights?.share && item.id !== account.id;
      setActiveMention(prev => (prev?.pos === item.pos && prev?.id === item.id ? null : { ...item, inspect }));
      return true;
    };
    return () => {
      mentionClickRef.current = null;
    };
  }, [mentionsEnabled, rights?.share]);

  const performMention = useCallback(
    async (item, meta, { notify = false, grantRole }) => {
      const probe = !notify && !grantRole;
      try {
        const saved = await flush();
        if (!editor?.isEditable || editor.isDestroyed || mentionDocRef.current !== id) return false;
        if (!saved) {
          if (!probe) notifyRef.current('文档尚未保存，请保存后重试', 'warning');
          return false;
        }
        if (!hasMentionOf(editor.state.doc, item.id, item.mentionKey)) return false;
        const occurrence = item.mentionKey || undefined;
        // App notifications support an atomic grant and reminder. Legacy
        // document cards can only be sent after access has been confirmed.
        let result;
        if (!notify || (!meta.app && (meta.canGrant || grantRole))) {
          result = await updateMention(id, item.id, occurrence, { grantRole });
          if (editor.isDestroyed || mentionDocRef.current !== id) return false;
          if (result.hasAccess && !notify) return true;
        }
        if (notify && (!result || result.hasAccess)) {
          result = await updateMention(id, item.id, occurrence, { notify, grantRole: meta.app ? grantRole : undefined });
          if (editor.isDestroyed || mentionDocRef.current !== id) return false;
        }
        if (result.notificationError === 'access_required' && result.canGrant === true) return 'grant';
        if (probe) return false;
        if (result.reauthorize || result.notificationError === 'reauthorize') {
          mentionCardsBlockedRef.current = true;
          setMentionData(prev => (prev ? { ...prev, reauthorize: true, cards: false } : prev));
        }
        if (result.queued || result.duplicate || result.sent >= 1) return true;
        const reasons = {
          access_required: '对方暂无访问权限，你无法为其授权',
          access_unverified: '暂时无法确认对方的访问权限，请稍后重试',
          mention_missing: '这处提及已移除，请重新提及',
          mention_grant_revoked: '之前的授权已撤销，请重新提及或通过分享面板授权',
          mention_already_sent: '此处的提醒已提交，对方当前无权查看，请通过分享面板授权',
          reauthorize: '请重新登录即应后发送通知',
          target_unavailable: '对方暂时无法接收通知',
          rate_limited: '通知发送过于频繁，请稍后再试',
          delivery_rejected: '即应拒绝了本次通知',
        };
        const code = result.notificationError || result.results?.find(item => item.status === 'failed')?.code;
        notifyRef.current(reasons[code] || (notify ? '暂时无法确认通知发送结果' : '无法确认授权结果，请在分享面板查看'), 'warning');
        return false;
      } catch (e) {
        if (!probe && !editor?.isDestroyed && mentionDocRef.current === id) {
          notifyRef.current(e.status === 403 ? '你已无权执行此操作' : '无法确认操作结果，请稍后重试', 'warning');
        }
        return false;
      }
    },
    [editor, id],
  );

  const handleMentionAction = useCallback(
    async (item, meta, options) => {
      const result = await performMention(item, meta, options);
      // A delayed response must never reopen a dismissed card or replace a newer one.
      setActiveMention(current => {
        if (current !== item) return current;
        if (result === 'grant') return { ...item, pending: false, inspect: false, grant: true, notify: options.notify };
        if (item.inspect) return { ...item, inspect: false };
        return result || item.pending || item.grant ? null : current;
      });
    },
    [performMention],
  );

  useEffect(() => {
    if (activeMention?.inspect) void handleMentionAction(activeMention, null, { notify: false });
  }, [activeMention, handleMentionAction]);

  const handleMentionSelect = useCallback(
    (user, meta, shouldNotify, pos) => {
      if (user.self) return;
      const notify = shouldNotify && user.canNotify && meta.cards && !mentionCardsBlockedRef.current;
      if (shouldNotify && !notify) notifyRef.current('对方暂时无法接收通知', 'warning');
      if (!notify && !meta.canGrant) return;
      const item = { id: user.id, label: user.name, mentionKey: user.mentionKey, pos, dom: editor.view.nodeDOM(pos), pending: true };
      setActiveMention(item);
      void handleMentionAction(item, meta, { notify });
    },
    [editor, handleMentionAction],
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let flashTimer = 0;
    const focusHashBlock = () => {
      if (editor.isDestroyed) return;
      const blockId = hashBlock(location.hash);
      if (!blockId) return;
      const pos = findBlockPosById(editor.state.doc, blockId);
      if (pos == null) return;
      // Expand any collapsed ancestor toggle so the target block is visible (works in read-only mode too).
      const $pos = editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size));
      for (let d = 1; d <= $pos.depth; d++) {
        if ($pos.node(d).type.name === 'toggle') {
          const toggleDom = editor.view.nodeDOM($pos.before(d));
          toggleDom?.dispatchEvent(new CustomEvent('magicdoc:expand-toggle'));
        }
      }
      requestAnimationFrame(() => {
        if (editor.isDestroyed || hashBlock(location.hash) !== blockId) return;
        const freshPos = findBlockPosById(editor.state.doc, blockId);
        if (freshPos == null) return;
        const dom = editor.view.nodeDOM(freshPos);
        if (dom?.nodeType === 1) {
          dom.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setBlockVisualState(editor, { flashPos: freshPos });
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          setBlockVisualState(editor, { flashPos: null });
        }, 2200);
      });
    };
    const initialRaf = requestAnimationFrame(focusHashBlock);
    window.addEventListener('hashchange', focusHashBlock);
    return () => {
      cancelAnimationFrame(initialRaf);
      clearTimeout(flashTimer);
      window.removeEventListener('hashchange', focusHashBlock);
    };
  }, [editor]);

  useEffect(() => {
    document.title = (name || '无标题文档') + ' · ' + PRODUCT_NAME;
  }, [name]);

  async function exportWord() {
    try {
      const { wordBlob } = await import('../../editor/web-apps/apps/richtexteditor/export-word');
      const url = URL.createObjectURL(await wordBlob(name || '无标题文档', editor.getJSON()));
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
        editor.getJSON(),
        d.icon,
        await fileNode(fileKey),
        id,
      );
      // While the copy was being created the original may have changed again.
      // A read-only conflict copy already contains the entire frozen draft.
      if (!conflict && !await flush()) {
        notify('副本已创建，原文档仍有未保存的修改');
        return;
      }
      leaving.current = !!conflict;
      location.assign(fileURL(key));
    } catch (e) {
      notify(e.message);
    }
  }

  function openFind(replace = false, keepQuery = false) {
    if (!editor || editor.isDestroyed) return;
    const { selection, doc } = editor.state;
    const text = !keepQuery && selection.$from.sameParent(selection.$to) && selection.to - selection.from <= 256
      ? doc.textBetween(selection.from, selection.to) : '';
    setFinding({ replace: replace && editor.isEditable, text });
  }

  function closeFind() {
    setFinding(null);
    editor?.commands.focus();
  }

  // Read-only views don't receive ProseMirror key events. Only document-level
  // panels may open outside the editor, never from another dialog or field.
  useEffect(() => {
    if (!editor || helpOpen || infoOpen || insertOpen) return;
    function panels(e) {
      if (e.defaultPrevented || (!e.metaKey && !e.ctrlKey && e.key !== 'Escape')) return;
      if (composing(e) || editor.isDestroyed || editor.view.composing) return;
      const action = panelShortcut(e);
      if (!action && !(e.key === 'Escape' && finding)) return;
      const inFind = e.target.closest?.('.rich-find');
      if (!inFind && e.target !== document.body && e.target !== editor.view.dom) return;
      if (document.querySelector('.popover[data-state=open], [role=dialog][data-state=open], dialog[open], .document-command-menu')) return;
      if (e.key === 'Escape' && finding) {
        e.preventDefault();
        closeFind();
        return;
      }
      if (action === 'replace' && !editor.isEditable) return;
      e.preventDefault();
      if (action === 'help') setHelpOpen(true);
      else openFind(action === 'replace', !!inFind);
    }
    document.addEventListener('keydown', panels);
    return () => document.removeEventListener('keydown', panels);
  }, [editor, finding, helpOpen, infoOpen, insertOpen]);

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
  const hasAttachments = hasDocAttachment(editor?.state.doc ?? initial.content, id);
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
        status={conflict ? '未保存' : readOnly ? '只读' : pendingMedia ? '有文件待插入' : status}
        state={conflict ? 'offline' : syncState}
        downloads={allowed.download ? [{ label: '导出 Word (.docx)', run: exportWord }] : []}
        onPrint={allowed.print ? () => window.print() : undefined}
        presence={<OnlinePeople people={online} />}
        beforeHome={editor && !conflict ? flush : undefined}
        notify={notify}
        findActive={!!finding}
        findTitle={toolTitle('查找')}
        onMenuEscape={() => editor?.commands.focus()}
        onFind={finding ? closeFind : () => openFind()}
      >
        {!guest && canDuplicate && (
          <Action onClick={copy}>
            <Copy />
            创建副本
          </Action>
        )}
        <Action onClick={() => setHelpOpen(true)}>
          <Keyboard />
          快捷键
        </Action>
        <Action onClick={() => setInfoOpen(true)}>
          <Info />
          文档信息
        </Action>
      </DocumentHeader>
      {helpOpen && <ShortcutDialog readOnly={readOnly} onClose={() => {
        setHelpOpen(false);
        editor?.commands.focus();
      }} />}
      {editor && !readOnly && (
        <RichToolbar
          linkRef={linkRef}
          actions={{ view, changeView }}
          notify={notify}
          editor={editor}
          enabled={!readOnly && !titleFocus}
          insertOpen={insertOpen}
          setInsertOpen={setInsertOpen}
          slashKeyRef={slashKeyRef}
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
        {finding && editor && (
          <FindBar editor={editor} request={finding} readOnly={readOnly} onClose={closeFind} />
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
          <article ref={paper} className="rich-paper">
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
              <div className="rich-canvas" ref={canvas} data-empty={editor?.isEmpty && !uploading} data-readonly={readOnly} data-mentions={mentionsEnabled} />
              {editor && !readOnly && <BlockTools editor={editor} paper={paper} canvas={canvas} notify={notify} blockURL={blockURL} />}
              {editor && !readOnly && <TableTools editor={editor} canvas={canvas} />}
              {editor && mentionsEnabled && (
                <>
                  <MentionMenu
                    editor={editor}
                    enabled={mentionsEnabled}
                    candidates={mentionCandidatesState}
                    onSelect={handleMentionSelect}
                    keyHandlerRef={mentionKeyRef}
                  />
                  <MentionPopover
                    key={activeMention?.mentionKey || activeMention?.pos}
                    active={activeMention}
                    accountId={account?.id}
                    candidates={mentionCandidatesState}
                    onAction={handleMentionAction}
                    onClose={() => setActiveMention(null)}
                  />
                </>
              )}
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
        onClose={() => { setInfoOpen(false); editor?.commands.focus(); }}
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
