import {account,guest,workspaceFetch} from './session';
import {markdownAPI} from './markdown-api';
import {documentAPI,importDocument,newDocument,renameDocument} from './rich-api';
import {knowledgeAPI} from './knowledge-api';
import {newClientID} from './client-id';
import {FILE_KINDS} from './utils';
export const formats = Object.fromEntries(
  Object.entries(FILE_KINDS).map(([key, {label, color}]) => [key, [label, color]])
);
// Keep template galleries and insert commands hidden until the template workflow is revisited.
export const showTemplates = false;
export const onlineTiles = [
  ['在线文档','rich','blank','无标题文档'],
  ['Markdown','md','blank','空白 Markdown'],
];
export const officeTiles = [
  ['Office 文档','docx','blank','无标题文档'],
  ['Office 表格','xlsx','blank','无标题表格'],
  ['Office 幻灯片','pptx','blank','空白演示'],
];
export const templateTiles = [
  ['会议纪要','rich','meeting','会议纪要'],['项目简报','rich','brief','项目简报'],['任务清单','xlsx','tasks','任务清单'],['预算表','xlsx','budget','预算表'],
];
const fileMetaKey = () => account ? 'yunpage.files.v1.' + account.id : 'yunpage.files.v1';
const fileMetaChanged = 'magicdoc:file-meta-changed';

function localMeta(){try{return JSON.parse(localStorage.getItem(fileMetaKey()))||{}}catch{return {}}}
let personal={},queue=Promise.resolve();
const changed=()=>window.dispatchEvent(new Event(fileMetaChanged));
export function meta(){
 const all=localMeta();
 if(account){
   for(const item of Object.values(all)){delete item.star;delete item.opened}
   for(const [key,value] of Object.entries(personal))all[key]={...all[key],...value};
 }
 return all;
}

export function syncMeta(body){
 if(!account)return Promise.resolve();
 const job=queue.then(async()=>{
    const response=await workspaceFetch('/studio/api/personal/state',body?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:!body.import
    }:{cache:'no-store'});
    if(!response.ok)throw Error('无法同步个人记录');
    const next=await response.json();
    if(JSON.stringify(next)!==JSON.stringify(personal)){personal=next;changed()}
 });
 queue=job.catch(()=>{});
 return job;
}
export function startMeta({documentId}={}){
 if(!account)return;
 const entries=Object.entries(localMeta()).filter(([,v])=>v?.opened||v?.star).slice(0,5000);
 const refresh=()=>syncMeta().catch(()=>{});
 const first=entries.length?{'import':Object.fromEntries(entries.map(([k,v])=>[k,{star:v.star,opened:v.opened}]))}:undefined;
 // Each editor already writes opened once, which returns the full personal state.
 if(first||!documentId)syncMeta(first).catch(()=>{});
 window.addEventListener('focus',refresh);
 window.addEventListener('storage',e=>{if(e.key===fileMetaKey()+'.refresh')refresh()});
 setInterval(()=>{if(!document.hidden)refresh()},15000);
}
export function update(name,changes){
 if(guest)return Promise.resolve();
 if(account && ('star' in changes || 'opened' in changes)){
   const job=syncMeta({key:name,star:changes.star,opened:!!changes.opened});
   job.then(()=>{try{localStorage.setItem(fileMetaKey()+'.refresh',String(Date.now()))}catch{}},()=>{});
   return job;
 }
 const all=localMeta();
 all[name]={...all[name],...changes};
 localStorage.setItem(fileMetaKey(),JSON.stringify(all));
 changed();
}

export function subscribeFileMeta(listener){
 function onStorage(event){
   if(event.key===fileMetaKey()||event.key===null)listener();
 }
 window.addEventListener('storage',onStorage);
 window.addEventListener(fileMetaChanged,listener);
 return ()=>{
   window.removeEventListener('storage',onStorage);
   window.removeEventListener(fileMetaChanged,listener);
 };
}
export const extOf=f=>f.split('.').pop().toLowerCase();
export const fileURL=key=>'/studio/docs/'+encodeURIComponent(key.slice(key.indexOf(':')+1));
export async function resolveDocument(id,signal){
 const response=await workspaceFetch('/studio/api/resolve-document/'+encodeURIComponent(id),{signal,cache:'no-store',headers:{'X-MagicDoc-Initial':'1'}});
 if(response.status===403)throw Object.assign(Error('你没有访问此文档的权限，请联系所有者申请授权'),{status:403});
 if(response.status===404)throw Error('找不到文档');
 if(!response.ok)throw Error('暂时无法打开文档');
 return response.json();
}
export const nativeURL=(name,mode='edit')=>'/example/editor?'+new URLSearchParams({fileName:name,lang:'zh',...(['view','review'].includes(mode)?{mode}:{})});
async function officeList() {
 const response=await workspaceFetch('/example/',{cache:'no-store',headers:{Accept:'application/vnd.magicdoc.file-list+html'}});
 if(!response.ok)throw Error('文件列表暂时不可用');
 return new DOMParser().parseFromString(await response.text(),'text/html');
}
const officeName=link=>new URL(link.getAttribute('href'),location.origin+'/example/').searchParams.get('fileName');
async function officeAPI(id='',body,signal){
 const r=await workspaceFetch('/studio/api/office/'+id,{signal,cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const data=await r.json();
 if(!r.ok)throw Object.assign(Error(data.error||'文档服务暂不可用'),{status:r.status});
 return data;
}
export async function getOfficeFile(id,{signal,checkStorage=true}={}){
 if(!/^[a-f0-9]{32}$/.test(id))throw Error('找不到 Office 文件');
 const file=await officeAPI(id,undefined,signal);
 if(account||guest||!checkStorage)return file;
 const html=await officeList();
 if(![...html.querySelectorAll('a.stored-edit')].some(a=>officeName(a)===file.storageName))throw Error('找不到 Office 文件');
 return file;
}
export function renameFile(key,name){
 const [kind,id]=key.split(':');
 if(kind==='rich')return renameDocument(id,name,newClientID());
 if(kind==='md')return markdownAPI(id,{rename:name});
 return officeAPI(id,{name});
}
export async function listFiles(){
 const [html,office,docs,rich]=await Promise.all([account?null:officeList(),officeAPI(),markdownAPI(),documentAPI()]);
 const available=new Set(html?[...html.querySelectorAll('a.stored-edit')].map(officeName):office.map(f=>f.storageName));
 return [...rich.map(d=>({name:d.name,key:'rich:'+d.id,kind:'rich',creator:d.creator})),...docs.map(d=>({name:d.name,key:'md:'+d.id,creator:d.creator})),
   ...office.filter(d=>available.has(d.storageName)).map(d=>({name:d.name,key:'office:'+d.id,creator:d.creator}))];
}
export async function officeBlob(storageName) {
 if(account){
  const response=await workspaceFetch('/example/download?'+new URLSearchParams({fileName:storageName}));
  if(!response.ok)throw Error('暂时无法读取 Office 原文件');
  return response.blob();
 }
 const html=await officeList();
 const row=[...html.querySelectorAll('a.stored-edit')].find(a=>officeName(a)===storageName)?.closest('tr');
 const link=row?.querySelector('a[href*="/download?"]');
 if(!link)throw Error('找不到 Office 原文件');
 const query=new URL(link.getAttribute('href'),location.origin).search;
 const response=await workspaceFetch('/example/download'+query);
 if(!response.ok)throw Error('暂时无法读取 Office 原文件');
 return response.blob();
}
export async function fileNode(key) {
 try{return (await knowledgeAPI()).files?.[key]}catch{return undefined}
}
export async function copyOfficeFile({name,storageName},node) {
 const dot=name.lastIndexOf('.');
 const ext=dot>0?name.slice(dot):'';
 const base=dot>0?name.slice(0,dot):name;
 const copyName=base.slice(0,Math.max(1,255-ext.length-3))+' 副本'+ext;
 return upload(await officeBlob(storageName),copyName,node);
}
export async function copyFile(key,name,node) {
 const [kind,id]=key.split(':');
 if(kind==='rich'){
  const doc=await documentAPI(id);
  return newDocument((doc.name||'无标题文档').slice(0,155)+' 副本',doc.content,doc.icon,node,id);
 }
 if(kind==='md'){
  const doc=await markdownAPI(id);
  const copyName=(doc.name||name).replace(/\.md$/i,'').slice(0,174)+' 副本.md';
  return upload(new Blob([doc.text||''],{type:'text/markdown;charset=utf-8'}),copyName,node);
 }
 return copyOfficeFile(await officeAPI(id),node);
}
export async function convertOfficeDocument(key,node) {
 const {name,storageName}=await officeAPI(key.slice(7));
 return importDocument(new File([await officeBlob(storageName)],name),node);
}
export async function upload(blob,name,node){
 const ext=extOf(name);
 if(ext==='md'){if(blob.size>2*1024*1024)throw Error('Markdown 文件超过 2 MiB');return 'md:'+(await markdownAPI('',{name,text:await blob.text(),node})).id;}
 if(!['docx','xlsx','pptx','pdf'].includes(ext))throw Error('不支持此 Office 格式');
 const storageName=newClientID().replaceAll('-','')+'.'+ext;
 const data=new FormData();data.append('uploadedFile',blob,storageName);
 const r=await workspaceFetch('/example/upload',{method:'POST',body:data});
 if(!r.ok)throw Error('上传失败：'+r.status);
 const out=await r.json();
 if(out.error||out.filename!==storageName)throw Error(out.error||'原生服务未返回预期文件名');
 return 'office:'+(await officeAPI('',{storageName,name,node})).id;
}
export async function create([,kind,template,title],node) {
 if(kind==='rich' && template==='blank')return newDocument(undefined,undefined,undefined,node);
 if(kind==='md')return upload(new Blob(),title+'.md',node);
 const extension=kind==='rich'?'docx':kind;
 const source=template==='blank'?({xlsx:'grid',pptx:'presentation'}[kind]||'blank'):template;
 const response=await fetch(`/studio/templates/${source}.${extension}`);
 if(!response.ok)throw Error('无法读取模板');
 const blob=await response.blob();
 const name=title+'.'+extension;
 return kind==='rich'?importDocument(new File([blob],name),node):upload(blob,name,node);
}
