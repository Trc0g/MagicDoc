import {markdownAPI} from './markdown-api';
import {documentAPI,importDocument,newDocument} from './rich-api';
export const formats = {
  rich: ['在线文档','#508cff'], docx: ['Word 文档','#3287ff'], xlsx:['表格','#06b77d'], pptx:['幻灯片','#ff7841'], pdf:['PDF','#fa5662'], md:['Markdown','#32756b'],
};
export const tiles = [
  ['文档','rich','blank','无标题文档'],['表格','xlsx','blank','无标题表格'],['幻灯片','pptx','blank','空白演示'],
  ['Markdown','md','blank','空白 Markdown'],['会议纪要','rich','meeting','会议纪要'],['项目简报','rich','brief','项目简报'],['任务清单','xlsx','tasks','任务清单'],['预算表','xlsx','budget','预算表'],
];
export function meta() {try{return JSON.parse(localStorage.getItem('yunpage.files.v1'))||{}}catch{return {}}}
export function update(name,changes){let all=meta();all[name]={...all[name],...changes};localStorage.setItem('yunpage.files.v1',JSON.stringify(all))}
export const extOf=f=>f.split('.').pop().toLowerCase();
export const fileURL=key=>key.startsWith('rich:')?'/studio/?doc='+encodeURIComponent(key.slice(5)):key.startsWith('md:')?'/studio/?md='+encodeURIComponent(key.slice(3)):'/studio/?file='+encodeURIComponent(key);
export const nativeURL=(name,mode='edit')=>'/example/editor?'+new URLSearchParams({fileName:name,lang:'zh',...(['view','review'].includes(mode)?{mode}:{})});
async function officeList() {
 const response=await fetch('/example/',{cache:'no-store',headers:{Accept:'application/vnd.magicdoc.file-list+html'}});
 if(!response.ok)throw Error('文件列表暂时不可用');
 return new DOMParser().parseFromString(await response.text(),'text/html');
}
const officeName=link=>new URL(link.getAttribute('href'),location.origin+'/example/').searchParams.get('fileName');
export async function listFiles(){
 const [html,docs,rich]=await Promise.all([officeList(),markdownAPI(),documentAPI()]);
 return [...rich.map(d=>({name:d.name,key:'rich:'+d.id,kind:'rich'})),...docs.map(d=>({name:d.name,key:'md:'+d.id})),
   ...[...html.querySelectorAll('a.stored-edit')].map(officeName).filter(Boolean).map(name=>({name,key:name}))];
}
export async function convertOfficeDocument(name) {
 const html=await officeList();
 const row=[...html.querySelectorAll('a.stored-edit')].find(a=>officeName(a)===name)?.closest('tr');
 const link=row?.querySelector('a[href*="/download?"]');
 if(!link)throw Error('找不到 Word 原文件');
 const query=new URL(link.getAttribute('href'),location.origin).search;
 const response=await fetch('/example/download'+query);
 if(!response.ok)throw Error('暂时无法读取 Word 原文件');
 return importDocument(new File([await response.blob()],name));
}
export async function upload(blob,name){if(extOf(name)==='md'){if(blob.size>2*1024*1024)throw Error('Markdown 文件超过 2 MiB');return 'md:'+(await markdownAPI('',{name,text:await blob.text()})).id;}const data=new FormData();data.append('uploadedFile',blob,name);const r=await fetch('/example/upload',{method:'POST',body:data});if(!r.ok)throw Error('上传失败：'+r.status);const out=await r.json();if(out.error||!out.filename)throw Error(out.error||'未返回文件名');return out.filename}
export async function create([,kind,template,title]) {
 if(kind==='rich' && template==='blank')return newDocument();
 if(kind==='md')return upload(new Blob(),title+'.md');
 const extension=kind==='rich'?'docx':kind;
 const source=template==='blank'?({xlsx:'grid',pptx:'presentation'}[kind]||'blank'):template;
 const response=await fetch(`/studio/templates/${source}.${extension}`);
 if(!response.ok)throw Error('无法读取模板');
 const blob=await response.blob();
 const name=title+'.'+extension;
 return kind==='rich'?importDocument(new File([blob],name)):upload(blob,name);
}
