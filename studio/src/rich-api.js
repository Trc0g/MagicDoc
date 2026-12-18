import {workspaceFetch} from './session';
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

export const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;

export async function uploadAttachment(docId, file) {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('单个附件不能超过 32 MB');
  }
  const data = new FormData();
  data.append('file', file, file.name);
  const response = await workspaceFetch(
    '/studio/api/documents/' + encodeURIComponent(docId) + '/attachments',
    { method: 'POST', body: data },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(result.error || '附件上传失败'), { status: response.status });
  }
  return result;
}

export async function downloadAttachment(url, filename) {
  const response = await workspaceFetch(url, { cache: 'no-store' });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw Object.assign(new Error(result.error || '无法下载附件'), { status: response.status });
  }
  const blobUrl = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename || '附件';
  a.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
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
