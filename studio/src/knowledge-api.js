import {workspaceFetch} from './session';
export async function knowledgeAPI(body) {
  const response = await workspaceFetch('/studio/api/knowledge/', body ? {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  } : {cache: 'no-store'});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || '文档服务暂不可用');
  return data;
}
