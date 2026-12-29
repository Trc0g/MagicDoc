import { documentId, loginDestination, restoredDocumentURL } from './document-links.js';

// All workspace requests belong to the identity that opened this tab.
export let account = null, guest = false;
const linkDoc = documentId(location.pathname);
const linkKey = 'md-login-link:' + linkDoc;
const returning = new URLSearchParams(location.search);
export let linkToken = linkDoc && new URLSearchParams(location.hash.slice(1)).get('share');
if (linkDoc && !linkToken && returning.has('resumeShare')) {
  try { linkToken = sessionStorage.getItem(linkKey); } catch { /* Storage may be disabled inside an iframe. */ }
}
let locked = false, pending, channel, notify, resume;
let hasDraft = () => false;

export function trackDraft(check) {
  hasDraft = check;
  return () => { if (hasDraft === check) hasDraft = () => false; };
}

export function loginURL(next = location.pathname + location.search) {
  // Never put the fragment's share credential in a login request.
  const resumeShare = linkToken && next.split('?')[0] === location.pathname;
  if (resumeShare) {
    try { sessionStorage.setItem(linkKey, linkToken); } catch { /* Fall back to normal document access. */ }
  }
  const target = loginDestination(new URL(location.href), next, resumeShare);
  return '/studio/auth/login?next=' + encodeURIComponent(target);
}

export function restoreDocumentHash(token = '') {
  if (!linkDoc) return;
  if (returning.has('resumeShare')) {
    try { sessionStorage.removeItem(linkKey); } catch { /* Storage may be disabled. */ }
  }
  linkToken = token;
  const target = restoredDocumentURL(location.href, token);
  if (target.href !== location.href) history.replaceState(history.state, '', target);
}

async function readSession() {
  const response = await fetch('/studio/auth/session', {cache:'no-store', signal:AbortSignal.timeout(10000)});
  if (response.status === 401) return {enabled:true, user:null};
  if (!response.ok) throw Error('暂时无法验证即应登录');
  return response.json();
}

let nextActivity = 0, activityDelay = 60000;
export function reportActivity() {
  if (!account || locked || document.hidden || Date.now() < nextActivity) return;
  nextActivity = Date.now() + activityDelay;
  workspaceFetch('/studio/auth/activity', {method:'POST', signal:AbortSignal.timeout(10000)})
    .catch(() => { nextActivity = Date.now() + 5000; });
}

const framed = window.self !== window.top;

async function authorize(url) {
  // Only the backend sees tokens. Keep the current editor and its queue mounted.
  await new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.referrerPolicy = 'no-referrer';
    const done = () => { clearTimeout(timer); frame.remove(); resolve(); };
    const timer = setTimeout(done, 20000);
    frame.onload = done;
    frame.src = url;
    document.body.append(frame);
  });
}

// Local session loss needs a fresh OIDC login, separate from grant rotation.
// A frame load is never proof of authentication, including on blocked cookies.
async function silentLogin() {
  const response = await fetch('/studio/auth/silent', {
    method:'POST', cache:'no-store', signal:AbortSignal.timeout(10000),
    headers:account ? {'X-MagicDoc-Account':account.id} : {}
  });
  if (!response.ok) throw Error('无法连接即应');
  const {url} = await response.json();
  if (url) await authorize(url);
  return readSession();
}

let renewing = false, nextAttempt = 0;
function recoverGrant(session) {
  if (!session.renewGrant) {
    nextAttempt = 0;
    return;
  }
  if (renewing || document.hidden || !navigator.onLine) return;
  if (Date.now() < nextAttempt) return;
  renewing = true;
  nextAttempt = Date.now() + 300000;
  workspaceFetch('/studio/auth/renew', {method:'POST', signal:AbortSignal.timeout(10000)})
    .then(async response => {
      if (!response.ok) throw Error();
      const {url} = await response.json();
      if (!url || locked) return;
      await authorize(url);
    }).catch(() => { nextAttempt = Date.now() + 30000; })
    .finally(() => { renewing = false; check(); });
}

let lockVersion = 0;
function expire(allowLogin = true) {
  if (locked) return;
  locked = true;
  const version = ++lockVersion;
  const draft = hasDraft();
  const restoring = framed && allowLogin;
  notify(restoring ? {draft, restoring} : {draft});
  channel?.postMessage('check');
  if (restoring) {
    silentLogin().catch(() => null).then(session => {
      if (!locked || version !== lockVersion) return;
      if (session?.enabled && session.user?.id === account.id) unlock();
      else notify({draft});
    });
  }
}

function unlock() {
  locked = false;
  notify(null);
  resume?.();
  resume = null;
}

// Resume only after verifying the original user. A message is just a hint.
function check() {
  const version = lockVersion;
  if (pending) return pending;
  const wasLocked = locked;
  pending = readSession().then(session => {
    if (version !== lockVersion || (wasLocked && !locked)) return;
    if (!session.enabled || session.user?.id !== account.id) {
      expire(session.enabled && !session.user);
    } else {
      if (wasLocked && locked) unlock();
      if (!locked) recoverGrant(session);
    }
  }).catch(() => {
    // Offline and temporary provider errors are not evidence of logout.
  }).finally(() => { pending = null; });
  return pending;
}

export async function startSession(onChange, initial) {
  let session = initial ?? await readSession();
  if (!linkToken && (returning.has('resumeBlock') || returning.has('resumeShare')) && location.hash !== '#login-unavailable') {
    restoreDocumentHash();
  }
  if (!session.enabled) return true;
  if (!session.user) {
    const retry = location.hash === '#login-unavailable';
    if (session.loginOnly || retry || (!framed && !linkToken)) {
      onChange({signIn: true, retry});
      return false;
    }
    if(linkToken){guest=true;return true}
    onChange({restoring:true});
    session = await silentLogin().catch(() => null);
    if (!session?.enabled || !session.user) {
      onChange({draft:false});
      return false;
    }
  }
  account = session.user;
  notify = onChange;
  activityDelay = (session.activitySeconds || 60) * 1000;
  for (const event of ['pointerdown','keydown','wheel','input']) {
    window.addEventListener(event, e => { if (e.isTrusted) reportActivity(); }, {capture:true, passive:true});
  }
  recoverGrant(session);
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('magicdoc-session');
    channel.onmessage = event => {
      if (event.data === 'logout') expire(false);
      else check();
    };
    channel.postMessage('check');
  }
  for (const event of ['focus','online']) window.addEventListener(event, check);
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 5000);
  return true;
}

// A paused editor keeps its original in-memory collaboration queue. Only its
// regular sync loop may resume. Never replay unrelated user actions on login.
let paused;
export async function waitForSession() {
  if (!locked) return;
  if (!resume) paused = new Promise(resolve => { resume = resolve; });
  await paused;
}

function workspaceHeaders(initial) {
  if (account && locked) throw Error('登录已失效');
  const headers = new Headers(initial);
  if (account) headers.set('X-MagicDoc-Account', account.id);
  return headers;
}

export async function workspaceFetch(url, options = {}) {
  if (!account) return fetch(url, options);
  const headers = workspaceHeaders(options.headers);
  const response = await fetch(url, {...options, headers});
  if (response.status === 401) expire();
  return response;
}

// XHR reports actual upload progress. Reuse session handling and
// never replay a file upload automatically after an account change.
export function workspaceUpload(url, body, {signal, onProgress, checksum}) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    if (checksum) {
      // The signed PUT has its own credentials. Never forward Studio headers.
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('x-amz-checksum-sha256', checksum);
    } else {
      xhr.open('POST', url);
      workspaceHeaders().forEach((value, name) => xhr.setRequestHeader(name, value));
      xhr.responseType = 'json';
    }
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total) onProgress(Math.floor(event.loaded * 100 / event.total));
    };
    xhr.upload.onload = () => onProgress(100);
    xhr.onload = () => {
      if (!checksum && account && xhr.status === 401) expire();
      resolve({status: xhr.status, result: xhr.response || {}});
    };
    xhr.onerror = () => reject(Error('网络异常，上传失败'));
    xhr.onabort = () => reject(signal.reason);
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort, {once:true});
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    xhr.send(body);
  });
}

export async function logout() {
  const response = await fetch('/studio/auth/logout', {method:'POST'});
  if (!response.ok) throw Error('退出失败');
  channel?.postMessage('logout');
  location.replace('/studio/auth/signed-out');
}
