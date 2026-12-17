import {workspaceFetch} from './session';
export async function markdownAPI(path='',body,signal){
 const res=await workspaceFetch('/studio/api/markdown/'+path,{signal,cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 if(!res.ok)throw Object.assign(Error((await res.json().catch(()=>({}))).error||'文档服务暂不可用'),{status:res.status});
 return res.json();
}
