import { linkToken, workspaceFetch } from './session';

const frameId = 'magicdoc-office';
let loading;

// The unversioned entry selects the running DocumentServer's versioned assets.
// Keep its script element in the page. DocsAPI uses its src to locate the apps.
export function preloadOfficeAPI() {
  if (window.DocsAPI?.DocEditor) return Promise.resolve(window.DocsAPI);
  if (!loading) {
    loading = new Promise(resolve => {
      const script = document.createElement('script');
      script.src = '/web-apps/apps/api/documents/api.js';
      script.async = true;
      script.onload = () => resolve(window.DocsAPI?.DocEditor ? window.DocsAPI : null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return loading;
}

export async function refreshOffice(id, mode, signal) {
  const response = await workspaceFetch('/studio/api/bootstrap/' + encodeURIComponent(id) + '?mode=' + mode, {
    signal,
    cache: 'no-store',
    headers: { 'X-MagicDoc-Initial': '1', ...(linkToken && { 'X-MagicDoc-Share': '1' }) },
  });
  if (!response.ok) throw Error('无法刷新文档');
  const { office } = await response.json();
  if (!office?.config?.document || office.mode !== mode) throw Error('文档权限已变化，请重新打开');
  return office.config;
}

// DocsAPI replaces the placeholder with its own iframe. React owns the enclosing
// div only. Never reach into the editor document or persist signed configuration.
export function mountOffice(container, host, { office, id, mode, canEdit, notify, fallback }) {
  const controller = new AbortController();
  const { signal } = controller;
  let instance, frame, refreshing = false;

  // The bundled DocsAPI dispatcher checks origin and frameEditorId, but not the
  // sending window. Exclude messages from siblings before its listener sees them.
  function guard(event) {
    if (frame && event.origin === location.origin && event.source === frame.contentWindow) return;
    let data = event.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (data?.frameEditorId === frameId || data?.event === 'onSaveDocument' ||
        data?.type === 'onExternalPluginMessage' || data?.type === 'onExternalPluginMessageCallback') {
      event.stopImmediatePropagation();
    }
  }

  function dispose() {
    clearTimeout(timer);
    controller.abort();
    window.removeEventListener('message', guard, true);
    if (host.current === frame) host.current = null;
    instance?.destroyEditor();
    instance = null;
    container.replaceChildren();
  }

  function useLegacy() {
    if (signal.aborted) return;
    dispose();
    fallback();
  }

  // Fall back only before the app handshake. A slow conversion or a password
  // prompt must never cause a second editor to replace a live document.
  const timer = setTimeout(useLegacy, 15000);
  preloadOfficeAPI().then(api => {
    if (signal.aborted) return;
    if (!api) return useLegacy();
    const placeholder = document.createElement('div');
    placeholder.id = frameId;
    container.appendChild(placeholder);
    window.addEventListener('message', guard, true);
    const config = structuredClone(office.config);
    config.title = 'Office 编辑器';
    config.events = {
      onAppReady: () => clearTimeout(timer),
      onError: () => notify('编辑器遇到错误，请查看文档中的提示', 'error'),
      onRequestClose: () => location.assign('/studio/'),
      ...(canEdit && mode === 'view' && {
        onRequestEditRights() {
          const url = new URL(location.href);
          url.searchParams.set('mode', 'edit');
          location.assign(url);
        },
      }),
      async onRequestRefreshFile() {
        if (refreshing || signal.aborted) return;
        refreshing = true;
        try {
          const fresh = await refreshOffice(id, mode, signal);
          if (!signal.aborted) instance.refreshFile(fresh);
        } catch (error) {
          if (!signal.aborted) notify(error.message || '无法刷新文档，请重新打开', 'error');
        } finally {
          refreshing = false;
        }
      },
    };
    instance = new api.DocEditor(frameId, config);
    frame = container.firstElementChild;
    if (!(frame instanceof HTMLIFrameElement) || new URL(frame.src).origin !== location.origin) return useLegacy();
    host.current = frame;
  }).catch(useLegacy);
  return dispose;
}
