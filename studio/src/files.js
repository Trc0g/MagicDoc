import {markdownAPI} from './markdown-api';
export const formats = {
  docx: ['文档','#3287ff'], xlsx:['表格','#06b77d'], pptx:['幻灯片','#ff7841'], pdf:['PDF','#fa5662'], md:['Markdown','#32756b'],
};
export const tiles = [
  ['文档','docx','blank','无标题文档'],['表格','xlsx','blank','空白表格'],['幻灯片','pptx','blank','空白演示'],
  ['Markdown','md','blank','空白 Markdown'],['会议纪要','docx','meeting','会议纪要'],['项目简报','docx','brief','项目简报'],['任务清单','xlsx','tasks','任务清单'],['预算表','xlsx','budget','预算表'],
];
export function meta() {try{return JSON.parse(localStorage.getItem('yunpage.files.v1'))||{}}catch{return {}}}
export function update(name,changes){let all=meta();all[name]={...all[name],...changes};localStorage.setItem('yunpage.files.v1',JSON.stringify(all))}
export const extOf=f=>f.split('.').pop().toLowerCase();
export const fileURL=key=>key.startsWith('md:')?'/studio/?md='+encodeURIComponent(key.slice(3)):'/studio/?file='+encodeURIComponent(key);
export const nativeURL=(name,mode='edit')=>'/example/editor?'+new URLSearchParams({fileName:name,lang:'zh',...(['view','review'].includes(mode)?{mode}:{})});
export async function listFiles(){
 const [r,docs]=await Promise.all([fetch('/example/',{cache:'no-store',headers:{Accept:'application/vnd.magicdoc.file-list+html'}}),markdownAPI()]);if(!r.ok)throw Error('文件列表暂时不可用');
 const html=new DOMParser().parseFromString(await r.text(),'text/html');
 return [...docs.map(d=>({name:d.name,key:'md:'+d.id})),...[...html.querySelectorAll('a.stored-edit')].map(a=>({name:new URL(a.getAttribute('href'),location.origin+'/example/').searchParams.get('fileName')})).filter(x=>x.name).map(d=>({...d,key:d.name}))];
}
export async function upload(blob,name){if(extOf(name)==='md'){if(blob.size>2*1024*1024)throw Error('Markdown 文件超过 2 MiB');return 'md:'+(await markdownAPI('',{name,text:await blob.text()})).id;}const data=new FormData();data.append('uploadedFile',blob,name);const r=await fetch('/example/upload',{method:'POST',body:data});if(!r.ok)throw Error('上传失败：'+r.status);const out=await r.json();if(out.error||!out.filename)throw Error(out.error||'未返回文件名');return out.filename}
async function stampWritingTemplate(blob) {
 const {unzipSync,zipSync,strFromU8,strToU8}=await import('fflate');
 const files=unzipSync(new Uint8Array(await blob.arrayBuffer()));
 const path='docProps/core.xml',xml=new DOMParser().parseFromString(strFromU8(files[path]),'application/xml');
 const created=xml.createElementNS('http://purl.org/dc/terms/','dcterms:created');
 created.setAttributeNS('http://www.w3.org/2001/XMLSchema-instance','xsi:type','dcterms:W3CDTF');
 created.textContent=new Date().toISOString();
 xml.documentElement.appendChild(created);files[path]=strToU8(new XMLSerializer().serializeToString(xml));
 return new Blob([zipSync(files)],{type:blob.type});
}
export async function create(tile){const [,ext,template,title]=tile;if(ext==='md')return upload(new Blob(),title+'.md');const source=template==='blank'?({docx:'writing',xlsx:'grid',pptx:'presentation'}[ext]||'blank'):template;const r=await fetch(`/studio/templates/${source}.${ext}`);if(!r.ok)throw Error('无法读取模板');const blob=await r.blob();return upload(source==='writing'?await stampWritingTemplate(blob):blob,`${title}.${ext}`)}
