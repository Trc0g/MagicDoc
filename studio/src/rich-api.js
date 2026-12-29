import {workspaceFetch,workspaceUpload} from './session';
export async function documentAPI(id = '', body, signal) {
  const options = {cache: 'no-store', signal};
  if (body !== undefined) {
    Object.assign(options, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  }
  const response = await workspaceFetch('/studio/api/documents/' + encodeURIComponent(id), options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '文档服务暂不可用'), {status: response.status});
  return result;
}

export async function renameDocument(id, name, client) {
  if (!name || Array.from(name).length > 160) throw new Error('请输入不超过 160 个字符的文档名称');
  const current = await documentAPI(id);
  if (current.name === name) return {name};
  const result = await documentAPI(id, {sync: true, client, version: current.version, meta: {name}});
  if (result.name !== name) throw new Error('文档刚刚有更新，请重试重命名');
  return {name: result.name};
}

// Hash incrementally so large attachments never need a full ArrayBuffer.
async function directUpload(url, file, {signal = new AbortController().signal, onProgress = () => {}} = {}) {
  const request = async body => {
    const response = await workspaceFetch(url, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || '文件上传失败');
    return result;
  };
  onProgress(null);
  const {sha256} = await import('@noble/hashes/sha256');
  const hash = sha256.create();
  const chunk = 1024 * 1024;
  for (let i = 0; i < file.size; i += chunk) {
    signal.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(i, i + chunk).arrayBuffer()));
  }
  const checksum = btoa(String.fromCharCode(...hash.digest()));
  const init = await request({action:'init', name:file.name, size:file.size, checksum});
  if (!init.ticket || !init.url) throw new Error('无法获取上传地址');
  onProgress(0);
  const {status} = await workspaceUpload(init.url, file, {signal, onProgress, checksum});
  if (status !== 200) throw new Error('文件直传失败，请重试');
  const result = await request({action:'complete', ticket:init.ticket});
  if (!result.href) throw new Error('无法确认上传结果');
  return result;
}

export async function uploadMedia(docId, file, kind, limits, progress) {
  const limit = limits?.[kind];
  if (limit && file.size > limit) {
    throw new Error('单个' + (kind === 'images' ? '图片' : '附件') + '不能超过 ' +
      (limit % 1048576 ? limit + ' 字节' : (limit / 1048576) + ' MiB'));
  }
  const url = '/studio/api/documents/' + encodeURIComponent(docId) + '/' + kind;
  if (limits?.direct) return directUpload(url, file, progress);
  const data = new FormData();
  data.append('file', file, file.name);
  let status, result;
  if (progress) {
    ({status, result} = await workspaceUpload(url, data, progress));
  } else {
    const response = await workspaceFetch(url, {method:'POST', body:data});
    status = response.status;
    result = await response.json().catch(() => ({}));
  }
  if (status !== 201 || !result?.href) {
    throw Object.assign(new Error(result?.error || (status === 413 ? '文件超过上传限制' : '文件上传失败')), {status});
  }
  return result;
}

export async function downloadAttachment(url, filename) {
  const target = new URL(url, location.origin);
  if (target.origin !== location.origin || !/^\/studio\/api\/documents\/[a-f0-9]{32}\/attachments\/[a-f0-9]{32}$/.test(target.pathname)) {
    throw new Error('附件地址无效');
  }
  const response = await workspaceFetch(target.pathname, { method: 'HEAD', cache: 'no-store' });
  if (!response.ok) throw new Error(response.status === 403 ? '没有附件下载权限' : '无法下载附件');
  // Hand the actual transfer to the browser's download manager.
  const a = document.createElement('a');
  a.href = target.pathname;
  a.download = filename || '附件';
  a.click();
}

export async function newDocument(name = '', content = {type: 'doc', content: [{type: 'paragraph'}]}, icon = '', node, copyFrom) {
  const body = {name, content, icon, node};
  if (copyFrom) body.copyFrom = copyFrom;
  const {id} = await documentAPI('', body);
  return 'rich:' + id;
}

export async function importDocument(file, node) {
  const {readWord} = await import('../../editor/web-apps/apps/richtexteditor/import-word');
  const content = await readWord(file);
  return newDocument(file.name.replace(/\.docx$/i, '').slice(0, 160), content, '', node);
}

export async function mentionCandidates(id, signal) {
  const response = await workspaceFetch('/studio/api/documents/' + encodeURIComponent(id) + '/mentions', {
    cache: 'no-store',
    signal,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '无法读取成员列表'), {status: response.status});
  return result;
}

export async function updateMention(id, uid, occurrence, { notify = false, grantRole } = {}) {
  const path = notify ? '/mentions' : '/mentions/access';
  const response = await workspaceFetch('/studio/api/documents/' + encodeURIComponent(id) + path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ids: [uid], occurrence, grantRole}),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '无法处理提及'), {status: response.status});
  return result;
}
