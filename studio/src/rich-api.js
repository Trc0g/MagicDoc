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

export async function newDocument(name = '', content = {type: 'doc', content: [{type: 'paragraph'}]}, icon = '', node) {
  const {id} = await documentAPI('', {name, content, icon, node});
  return 'rich:' + id;
}

export async function importDocument(file, node) {
  const {readWord} = await import('../../editor/web-apps/apps/richtexteditor/import-word');
  const content = await readWord(file);
  return newDocument(file.name.replace(/\.docx$/i, '').slice(0, 160), content, '', node);
}
