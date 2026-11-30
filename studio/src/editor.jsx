import React,{useEffect,useRef,useState} from 'react';
import {Plus,Star,UserPlus,MoreHorizontal,Link as LinkIcon,Info,ExternalLink,ChevronRight} from 'lucide-react';
import {Action,Brand,Popup,Tool,PRODUCT_NAME} from './ui';
import {extOf,formats,nativeURL,meta,update} from './files';
import './editor-header.css';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({name,notify}){
 const [star,setStar]=useState(!!meta()[name]?.star);
 const host=useRef(null),[sync,setSync]=useState('');
 useEffect(()=>{const read=e=>{
    if(e.origin!==location.origin||e.data?.type!=='magicdoc:writing-state'||e.source?.parent!==host.current?.contentWindow)return;
    if(['ready','editing','offline'].includes(e.data.state))setSync(e.data.state);
 };window.addEventListener('message',read);return ()=>window.removeEventListener('message',read)},[]);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME;update(name,{opened:Date.now()})},[name]);
 const share=async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机文档链接')}catch{notify('请复制地址栏中的文档链接')}};
 return <main className="edit-page">
  <header className="doc-mast">
    <a className="doc-brand" href="/studio/" aria-label="即应文档工作台"><Brand/></a>
    <div className="doc-identity">
      <nav aria-label="文档位置"><a href="/studio/?view=云盘">云盘</a><ChevronRight size={11}/><span>{formats[extOf(name)]?.[0]||'文件'}</span></nav>
      <div className="doc-name"><h1 title={name}>{name.replace(/\.[^.]+$/,'')}</h1><Tool label="星标" icon={Star} active={star} aria-pressed={star} onClick={()=>{update(name,{star:!star});setStar(!star)}}/></div>
    </div>
    <div className="doc-actions">
    {sync&&<span className="doc-sync" data-state={sync} role="status">{sync==='ready'?'已启用自动保存':sync==='editing'?'正在同步更改':'连接已断开'}</span>}
    <Popup align="end" trigger={<button className="tool" aria-label="文档操作"><MoreHorizontal size={18}/></button>}>
    <Action onClick={()=>location.assign('/studio/?new=1')}><Plus/>新建文件</Action>
   <Action onClick={()=>window.open(nativeURL(name),'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>
   <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></Popup>
    <Popup align="end" trigger={<button className="doc-share"><UserPlus size={15}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup></div>
  </header>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={nativeURL(name)}/></div>
 </main>
}
