// All workspace requests belong to the identity that opened this tab.
export let account = null, guest = false;
const linkDoc=location.pathname.match(/^\/studio\/docs\/([a-f0-9]{32})$/)?.[1];
export const linkToken=linkDoc&&(new URLSearchParams(location.hash.slice(1)).get('share')||(new URLSearchParams(location.search).has('resumeShare')&&sessionStorage.getItem('md-login-link:'+linkDoc)));
let locked = false, pending, channel, notify, resume;
let hasDraft = () => false;

export function trackDraft(check) {
  hasDraft = check;
  return () => { if (hasDraft === check) hasDraft = () => false; };
}

export function loginURL(next = location.pathname + location.search) {
  return '/studio/auth/login?next=' + encodeURIComponent(next);
}

async function readSession() {
  const response = await fetch('/studio/auth/session', {cache:'no-store', signal:AbortSignal.timeout(10000)});
  if (response.status === 401) return {enabled:true, user:null};
  if (!response.ok) throw Error('暂时无法验证即应登录');
  return response.json();
}

function expire() {
  if (locked) return;
  locked = true;
  const draft = hasDraft();
  notify({draft});
  channel?.postMessage('check');
}

// Resume only after verifying the original user. A message is just a hint.
function check() {
  if (pending) return pending;
  const wasLocked = locked;
  pending = readSession().then(session => {
    if (!session.enabled || session.user?.id !== account.id) {
      expire();
    } else if (wasLocked && locked) {
      locked = false;
      notify(null);
      resume?.();
      resume = null;
    }
  }).catch(() => {
    // Offline and temporary provider errors are not evidence of logout.
  }).finally(() => { pending = null; });
  return pending;
}

export async function startSession(onChange) {
  const session = await readSession();
  if (!session.enabled) return true;
  if (!session.user) {
    if(linkToken){guest=true;return true}
    location.replace(loginURL());
    return false;
  }
  account = session.user;
  notify = onChange;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('magicdoc-session');
    channel.onmessage = check;
    channel.postMessage('check');
  }
  for (const event of ['focus','online','pageshow']) window.addEventListener(event, check);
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

export async function workspaceFetch(url, options = {}) {
  if (!account) return fetch(url, options);
  if (locked) throw Error('登录已失效');
  const headers = new Headers(options.headers);
  headers.set('X-MagicDoc-Account', account.id);
  const response = await fetch(url, {...options, headers});
  if (response.status === 401) expire();
  return response;
}

export async function logout() {
  const response = await fetch('/studio/auth/logout', {method:'POST'});
  if (!response.ok) throw Error('退出失败');
  channel?.postMessage('check');
  location.replace('/studio/auth/signed-out');
}
