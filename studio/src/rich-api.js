export async function documentAPI(id = '', body, signal) {
  const options = {cache: 'no-store', signal};
  if (body !== undefined) {
    Object.assign(options, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  }
  const response = await fetch('/studio/api/documents/' + encodeURIComponent(id), options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '文档服务暂不可用'), {status: response.status});
  return result;
}

export async function newDocument(name = '', content = {type: 'doc', content: [{type: 'paragraph'}]}, icon = '') {
  const {id} = await documentAPI('', {name, content, icon});
  return 'rich:' + id;
}

export async function importDocument(file) {
  const {readWord} = await import('../../editor/web-apps/apps/richtexteditor/import-word');
  const content = await readWord(file);
  return newDocument(file.name.replace(/\.docx$/i, '').slice(0, 160), content);
}
