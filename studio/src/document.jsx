import React, { useEffect, useState } from 'react';
import { mountStudio } from './studio-root';
import { AccessRequest, LinkReader } from './link-access';
import { DocumentOpening } from './document-opening';
import { Editor } from './editor';
import { preloadOfficeAPI } from './office-api';
import { resolveDocument } from './files';
import { account, guest, linkToken, workspaceFetch } from './session';

const RichEditor = React.lazy(() => import('./rich-editor'));
const MarkdownEditor = React.lazy(() => import('./markdown-editor'));
const { id, url, headers, response } = window.magicdocBootstrap ?? {};
delete window.magicdocBootstrap;

async function readBootstrap(request) {
  const res = await request;
  if (res?.status === 401) {
    const data = await res.json().catch(() => null);
    return { session: { enabled: true, user: null, loginOnly: data?.session?.loginOnly === true } };
  }
  if (!res?.ok) return null;

  const data = await res.json();
  if (typeof data?.session?.enabled !== 'boolean' || !data.resolved?.kind) return null;
  if (data.session.enabled && !data.session.user && !guest) return null;
  if (account && data.session.user?.id !== account.id) throw Error('登录账号已变更，请刷新后重试');
  if (data.office?.config) preloadOfficeAPI();
  return data;
}

async function loadDocument(signal, fallback) {
  // After a share exchange, silent sign-in or unlock, get a fresh configuration
  // with the current account binding. Never reuse an earlier user's snapshot.
  if (!fallback) {
    const data = await readBootstrap(workspaceFetch(url, {
      cache: 'no-store',
      signal,
      headers: { ...headers, ...(linkToken ? { 'X-MagicDoc-Share': '1' } : {}) },
    }));
    if (data?.resolved) return data;
    if (data?.session) throw Error('登录已失效，请重新登录');
  }
  // Compatibility with servers that only provide the separate endpoints.
  return { resolved: await resolveDocument(id, signal) };
}

function DocumentRoute({ initial, notify }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (data?.resolved) return;
    const controller = new AbortController();
    loadDocument(controller.signal, data?.fallback)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e); });
    return () => controller.abort();
  }, [data]);

  if (error) {
    return error.status === 403 ? (
      <AccessRequest id={id} message={error.message} />
    ) : (
      <DocumentOpening error={error.message} />
    );
  }
  if (data?.resolved?.unlockEdit) return <LinkReader id={id} unlock />;
  const View = { rich: RichEditor, md: MarkdownEditor, office: Editor }[data?.resolved?.kind];
  const loading = <DocumentOpening />;
  return View ? (
    <React.Suspense fallback={loading}>
      <View id={id} notify={notify} snapshot={data.resolved.initial} office={data.office} />
    </React.Suspense>
  ) : loading;
}

function DocumentPage(props) {
  if (!id) return <DocumentOpening error="无效的文档链接" />;
  return <LinkReader id={id}><DocumentRoute {...props} /></LinkReader>;
}

function open() {
  const bootstrap = response && !linkToken
    ? readBootstrap(response).catch(() => null).then(data => data ?? { fallback: true })
    : null;
  mountStudio(DocumentPage, { documentId: id, bootstrap });
}

if (document.prerendering) document.addEventListener('prerenderingchange', open, { once: true });
else open();
