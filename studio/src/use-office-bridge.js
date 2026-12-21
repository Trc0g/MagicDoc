import { useEffect, useRef, useState } from 'react';
import { copyOfficeFile, extOf, fileNode, fileURL, getOfficeFile, officeBlob } from './files';
import { reportActivity, trackDraft } from './session';

function navigateMode(next) {
  const url = new URL(location.href);
  url.searchParams.set('mode', next);
  location.assign(url);
}

/**
 * Manages the postMessage bridge, metadata polling, and save-barrier
 * state machines between the Studio host shell and the Office iframe.
 */
export function useOfficeBridge({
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
}) {
  const host = useRef(null);
  const editor = useRef(null);
  const hostedEditor = useRef(null);
  const originalDownload = useRef(null);

  const [hosted, setHosted] = useState(null);
  const [details, setDetails] = useState(null);
  const [sync, setSync] = useState('');
  const [entries, setEntries] = useState([]);
  const [slideFrame, setSlideFrame] = useState(null);
  const [presence, setPresence] = useState({ count: 0, users: [] });
  const [pendingMode, setPendingMode] = useState(null);
  const [copying, setCopying] = useState(false);
  const [pendingCopy, setPendingCopy] = useState(false);

  // Inbound postMessage bridge from the Office iframe (strict same-origin & child-frame verification).
  useEffect(() => {
    const read = e => {
      const frame = host.current?.contentWindow;
      if (!frame || !e.source || e.origin !== location.origin) return;
      if (direct ? e.source !== frame : e.source.parent !== frame) return;
      const data = e.data;
      if (data?.type === 'magicdoc:hosted-file') {
        hostedEditor.current = e.source;
        setHosted(data);
        return;
      }
      if (data?.type === 'magicdoc:download-original' && e.source === hostedEditor.current) {
        originalDownload.current?.();
        return;
      }
      if (sheet && data?.type === 'magicdoc:sheet-status' && ['ready', 'editing', 'offline'].includes(data.state)) {
        setSync(data.state);
        return;
      }
      if (data?.type === 'magicdoc:document-details') {
        setDetails(data);
        if (data.canRename && sessionStorage.getItem('magicdoc.new-title') === fileKey) {
          sessionStorage.removeItem('magicdoc.new-title');
          e.source.postMessage({ type: 'magicdoc:focus-title' }, location.origin);
        }
        return;
      }
      if (data?.type === 'magicdoc:title-feedback') {
        notify(data.message);
        return;
      }
      if (data?.type === 'magicdoc:office-presence') {
        setPresence({
          count: Number(data.count) || 0,
          users: Array.isArray(data.users) ? data.users : [],
        });
        return;
      }
      if (data?.type === 'magicdoc:slides-ready') {
        setSlideFrame(e.source);
        return;
      }
      if (data?.type === 'magicdoc:title-items' && e.source === editor.current) {
        setEntries(data.entries);
        return;
      }
      if (data?.type !== 'magicdoc:writing-state') return;
      editor.current = e.source;
      if (['ready', 'editing', 'offline'].includes(data.state)) setSync(data.state);
    };
    window.addEventListener('message', read);
    return () => window.removeEventListener('message', read);
  }, [fileKey, sheet, direct, notify]);

  // Periodically poll server metadata so external renames and updatedAt stay current.
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const latest = await getOfficeFile(id, { signal: controller.signal, checkStorage: false });
        if (!controller.signal.aborted) {
          setFile(current =>
            current.id === id &&
            (latest.updatedAt ?? 0) >= (current.updatedAt ?? 0) &&
            (latest.name !== current.name ||
              latest.updatedAt !== current.updatedAt ||
              latest.role !== current.role ||
              JSON.stringify(latest.rights) !== JSON.stringify(current.rights))
              ? latest
              : current,
          );
        }
      } catch (e) {
        if (!controller.signal.aborted && [403, 404].includes(e.status)) location.reload();
      }
    }
    const timer = setInterval(refresh, 2500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [id, setFile]);

  const isPreview = hosted?.inPlaceMode ? hosted.state === 'readonly' : mode === 'view';
  const state = mode === 'view' ? 'readonly' : hosted?.state ?? sync;

  useEffect(() => {
    if (state === 'editing') reportActivity();
  }, [state]);
  useEffect(() => trackDraft(() => ['editing', 'unsaved', 'offline'].includes(state)), [state]);

  function request(req, cmdId) {
    editor.current?.postMessage({ type: 'magicdoc:title-menu', request: req, id: cmdId }, location.origin);
  }

  function hostedCommand(command, format, nextMode) {
    hostedEditor.current?.postMessage(
      { type: 'magicdoc:hosted-file-command', command, format, mode: nextMode },
      location.origin,
    );
  }

  function startSlides(fromCurrent = false) {
    slideFrame?.postMessage(
      fromCurrent ? { type: 'magicdoc:start-slides', fromCurrent: true } : { type: 'magicdoc:start-slides' },
      location.origin,
    );
  }

  useEffect(() => {
    if (sync) request('list');
  }, [menuOpen, sync]);

  // Mode-switch save barrier: flush unsaved edits before leaving edit mode.
  function changeMode(next) {
    if ((next === 'view') === isPreview || pendingMode || ['offline', 'unsaved'].includes(state)) return;
    if (hosted?.inPlaceMode) {
      hostedCommand('mode', undefined, next);
      return;
    }
    if (state !== 'editing') {
      navigateMode(next);
      return;
    }
    setPendingMode(next);
    hostedCommand('save');
  }

  useEffect(() => {
    if (!pendingMode) return;
    if (state === 'ready') {
      navigateMode(pendingMode);
      return;
    }
    if (['offline', 'unsaved'].includes(state)) {
      setPendingMode(null);
      return;
    }
    const timer = setTimeout(() => {
      setPendingMode(null);
      notify('文档仍有未保存的修改，已保留当前编辑页面');
    }, 25000);
    return () => clearTimeout(timer);
  }, [pendingMode, state, notify]);

  // Duplicate-file save barrier: wait for pending edits to persist before copying.
  async function performCopy() {
    setCopying(true);
    try {
      const key = await copyOfficeFile({ name, storageName }, await fileNode(fileKey));
      const target = new URL(fileURL(key), location.href);
      if (extOf(name) !== 'pdf') target.searchParams.set('mode', 'edit');
      location.assign(target);
    } catch (e) {
      notify(e.message);
      setCopying(false);
    }
  }

  function copyFile() {
    if (copying || pendingCopy || !canCopy) return;
    setMenuOpen(false);
    if (['offline', 'unsaved'].includes(state)) {
      notify('文档当前有未同步修改，请稍后再试');
      return;
    }
    if (state === 'editing' && hosted?.canSwitchMode) {
      setPendingCopy(true);
      hostedCommand('save');
      return;
    }
    performCopy();
  }

  useEffect(() => {
    if (!pendingCopy) return;
    if (state === 'ready') {
      setPendingCopy(false);
      performCopy();
      return;
    }
    if (['offline', 'unsaved'].includes(state)) {
      setPendingCopy(false);
      notify('文档仍有未保存的修改，暂无法创建副本');
      return;
    }
    const timer = setTimeout(() => {
      setPendingCopy(false);
      notify('文档仍在保存中，请稍后重试');
    }, 15000);
    return () => clearTimeout(timer);
  }, [pendingCopy, state]);

  // Keep original-download callback fresh for iframe-initiated downloads.
  useEffect(() => {
    originalDownload.current = async () => {
      try {
        const url = URL.createObjectURL(await officeBlob(storageName));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      } catch (e) {
        notify(e.message);
      }
    };
    return () => {
      originalDownload.current = null;
    };
  }, [name, storageName, notify]);

  // Allow Escape in host window to exit presentation slideshow when no host popup is open.
  useEffect(() => {
    if (!slides || !slideFrame) return;
    const onKey = e => {
      if (e.key === 'Escape' && !menuOpen && !document.querySelector('[role=dialog],[role=menu]')) {
        slideFrame.postMessage({ type: 'magicdoc:end-slides' }, location.origin);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slides, slideFrame, menuOpen]);

  return {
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
  };
}
