import React,{useEffect,useRef,useState} from 'react';
import {Plus,Star,Share,MoreVertical,Link as LinkIcon,Info,ExternalLink,Home,Folder,Search,Save,Printer,Settings2} from 'lucide-react';
import {Action,Popup,Tool,PRODUCT_NAME} from './ui';
import {extOf,nativeURL,meta,update} from './files';
import './editor-header.css';
import './title-layout.css';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({name,notify}){
 const sheet=['xlsx','xls','xlsm','xlsb','xltx','xltm','ods','ots','csv'].includes(extOf(name));
 const slides=['pptx','ppt','pptm','pps','ppsx','odp'].includes(extOf(name)),leftTitle=sheet||slides;
 const [slideFrame,setSlideFrame]=useState(null);
 const [star,setStar]=useState(!!meta()[name]?.star);
 const host=useRef(null),editor=useRef(null),[sync,setSync]=useState(''),[entries,setEntries]=useState([]),[menuOpen,setMenuOpen]=useState(false);
 useEffect(()=>{const read=e=>{
    if(e.origin!==location.origin||e.source?.parent!==host.current?.contentWindow)return;
    if(e.data?.type==='magicdoc:slides-ready'){setSlideFrame(e.source);return;}
    if(e.data?.type==='magicdoc:title-items'&&e.source===editor.current){setEntries(e.data.entries);return;}
    if(e.data?.type!=='magicdoc:writing-state')return;
    editor.current=e.source;
    if(['ready','editing','offline'].includes(e.data.state))setSync(e.data.state);
 };window.addEventListener('message',read);return ()=>window.removeEventListener('message',read)},[]);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME;update(name,{opened:Date.now()})},[name]);
 const share=async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机文档链接')}catch{notify('请复制地址栏中的文档链接')}};
 const request=(request,id)=>editor.current?.postMessage({type:'magicdoc:title-menu',request,id},location.origin);
 useEffect(()=>{if(menuOpen&&sync)request('list')},[menuOpen,sync]);
 const icons={'查找':Search,'保存':Save,'打印':Printer,'页面设置':Settings2},downloads=entries.filter(e=>e.ext),primary=['DOCX','PDF','ODT'];
 const renderAction=e=>{const Icon=icons[e.id];return <Action key={e.id} disabled={e.disabled} onClick={()=>request('run',e.id)}>{Icon&&<Icon/>}{e.label}{e.ext&&<small>{e.ext}</small>}</Action>};
 return <main className="edit-page">
  <header className={'doc-mast '+(leftTitle?'sheet-title-row':'center-title-row')}>
    <div className="doc-name title-start">
    <a className="tool" aria-label="返回工作台" title="返回工作台" href="/studio/"><Home size={16}/></a>
    {leftTitle&&<h1 title={name}>{name.replace(/\.[^.]+$/,'')}</h1>}
    <Tool label="星标" icon={Star} active={star} aria-pressed={star} onClick={()=>{update(name,{star:!star});setStar(!star)}}/>
    {sync&&<span className="doc-sync" data-state={sync} role="status">{sync==='ready'?'已启用自动保存':sync==='editing'?'正在同步更改':'连接已断开'}</span>}
    </div>
    {!leftTitle&&<h1 title={name}>{name.replace(/\.[^.]+$/,'')}</h1>}
    <div className="doc-actions title-end">
    <Popup align="end" trigger={<button className="doc-share"><Share size={14}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup>
    {slides&&slideFrame&&<button className="doc-slideshow" onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}>▷ 开始演示</button>}
    <Popup align="end" open={menuOpen} onOpenChange={setMenuOpen} className="doc-title-menu" trigger={<button className="tool" aria-label="文档操作" title="文档操作"><MoreVertical size={16}/></button>}>
    {entries.length>0&&<><section>{entries.filter(e=>icons[e.id]).map(renderAction)}</section>
      {downloads.length>0&&<section><h4>下载为</h4>{downloads.filter(e=>primary.includes(e.ext)).map(renderAction)}
      {downloads.some(e=>!primary.includes(e.ext))&&<details><summary>更多格式</summary>{downloads.filter(e=>!primary.includes(e.ext)).map(renderAction)}</details>}</section>}
      <details><summary>工具栏布局</summary>{entries.filter(e=>e.layout).map(e=><label key={e.id} className="action"><input type="radio" name="word-toolbar-layout" checked={e.checked} onChange={()=>{request('run',e.id);setMenuOpen(false)}}/>{e.label}</label>)}</details>
      <details><summary>专业选项卡</summary>{entries.filter(e=>!e.ext&&!e.layout&&!icons[e.id]).map(renderAction)}</details></>}
    <Action onClick={()=>location.assign('/studio/')}><Home/>返回工作台</Action>
    <Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>打开云盘</Action>
   <Action onClick={()=>window.open(nativeURL(name),'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>
   <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></Popup>
    <a className="tool doc-create" aria-label="新建文件" title="新建文件" href="/studio/?new=1"><Plus size={17}/></a></div>
  </header>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={nativeURL(name)}/></div>
 </main>
}
