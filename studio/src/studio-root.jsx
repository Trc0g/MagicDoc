import React, { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import './appearance.css';
import './primitives.css';
import './studio.css';
import { DocumentOpening } from './document-opening';
import { Toast } from './ui';
import { startMeta } from './files';
import { loginURL, startSession } from './session';

function App({ Content, initial }) {
  const [toast, setToast] = useState(null);
  const timerRef = useRef(null);

  const notify = useCallback((message, tone) => {
    setToast({ message, tone });
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  return (
    <>
      <Content notify={notify} initial={initial} />
      {toast && <Toast message={toast.message} tone={toast.tone} />}
    </>
  );
}

function SignIn({ retry, documentId }) {
  React.useEffect(() => {
    document.title = '登录 · 即应文档';
  }, []);
  return (
    <main className="studio-sign-in">
      <div className="studio-sign-in-content">
        <img src="/studio/jiying-logo.webp" width="56" height="56" alt="" />
        <h1>即应文档</h1>
        <p>{retry ? '暂时无法完成登录，请稍后重试。' :
          documentId ? '登录后继续访问这份文档' : '登录后访问你的文档和知识库'}</p>
        <a className="studio-sign-in-action" href={loginURL()}>
          {retry ? '重新登录' : '使用即应账号登录'}
          <ArrowRight size={17} aria-hidden="true" />
        </a>
      </div>
    </main>
  );
}

function SessionExpired({ draft, restoring, documentId }) {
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

export function mountStudio(Content, { documentId, bootstrap } = {}) {
  const root = createRoot(document.getElementById('root'));

  function renderSession(lock, initial) {
    if (lock?.signIn) {
      root.render(<SignIn documentId={documentId} retry={lock.retry} />);
      return;
    }
    root.render(
      <>
        {(!lock || lock.draft) && <App Content={Content} initial={initial} />}
        {lock && <SessionExpired documentId={documentId} {...lock} />}
      </>,
    );
  }

  async function start() {
    if (documentId) root.render(<DocumentOpening />);
    const initial = await bootstrap;
    if (await startSession(renderSession, initial?.session)) {
      startMeta({ documentId });
      // Only the first mount may use this snapshot. Unlocking after a sign-out
      // must check file access again, even if the original user returns.
      renderSession(null, initial);
    }
  }

  start().catch(() => root.render(<DocumentOpening error="暂时无法验证即应登录，请稍后重试" />));
}
