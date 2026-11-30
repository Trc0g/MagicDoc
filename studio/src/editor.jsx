import React,{useEffect,useRef,useState} from 'react';
import {Plus,Star,Share,MoreVertical,Link as LinkIcon,Info,ExternalLink,Home,Folder} from 'lucide-react';
import {Action,Popup,Tool,PRODUCT_NAME} from './ui';
import {nativeURL,meta,update} from './files';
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
    <div className="doc-identity">
      <div className="doc-name"><h1 title={name}>{name.replace(/\.[^.]+$/,'')}</h1><Tool label="星标" icon={Star} active={star} aria-pressed={star} onClick={()=>{update(name,{star:!star});setStar(!star)}}/></div>
    </div>
    <div className="doc-actions">
    {sync&&<span className="doc-sync" data-state={sync} role="status">{sync==='ready'?'已启用自动保存':sync==='editing'?'正在同步更改':'连接已断开'}</span>}
    <Popup align="end" trigger={<button className="doc-share"><Share size={14}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup>
    <Popup align="end" trigger={<button className="tool" aria-label="文档操作"><MoreVertical size={16}/></button>}>
    <Action onClick={()=>location.assign('/studio/')}><Home/>返回工作台</Action>
    <Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>打开云盘</Action>
   <Action onClick={()=>window.open(nativeURL(name),'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>
   <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></Popup>
    <a className="tool doc-create" aria-label="新建文件" title="新建文件" href="/studio/?new=1"><Plus size={17}/></a></div>
  </header>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={nativeURL(name)}/></div>
 </main>
}
