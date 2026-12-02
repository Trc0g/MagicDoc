import React,{useEffect,useRef,useState} from 'react';
import {Search,Save,Printer,Settings2,Pencil,Eye,ChevronDown} from 'lucide-react';
import {Action,Popup,PRODUCT_NAME} from './ui';
import {extOf,nativeURL,update} from './files';
import {DocumentHeader} from './document-header';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({name,notify}){
 const word=['docx','doc','docm','dotx','dotm','odt','ott','rtf','txt'].includes(extOf(name));
 const sheet=['xlsx','xls','xlsm','xlsb','xltx','xltm','ods','ots','csv'].includes(extOf(name));
 const slides=['pptx','ppt','pptm','pps','ppsx','odp'].includes(extOf(name)),leftTitle=word||sheet||slides;
 const readOnly=word&&new URLSearchParams(location.search).get('mode')==='view';
 const editorURL=nativeURL(name,readOnly);
 function changeMode(viewOnly){
    if(viewOnly===readOnly)return;
    const url=new URL(location.href);
    if(viewOnly)url.searchParams.set('mode','view');else url.searchParams.delete('mode');
    location.assign(url);
 }
 const [slideFrame,setSlideFrame]=useState(null);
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
 const request=(request,id)=>editor.current?.postMessage({type:'magicdoc:title-menu',request,id},location.origin);
 useEffect(()=>{if(menuOpen&&sync)request('list')},[menuOpen,sync]);
 const icons={'查找':Search,'保存':Save,'打印':Printer,'页面设置':Settings2},downloads=entries.filter(e=>e.ext),primary=['DOCX','PDF','ODT'];
 const renderAction=e=>{const Icon=icons[e.id];return <Action key={e.id} disabled={e.disabled} onClick={()=>request('run',e.id)}>{Icon&&<Icon/>}{e.label}{e.ext&&<small>{e.ext}</small>}</Action>};
 return <main className="edit-page">
  <DocumentHeader name={name} word={word} onFind={word&&sync?()=>request('run','查找'):undefined} leftTitle={leftTitle} state={sync} notify={notify} standalone={editorURL}
    status={sync&&({ready:'已同步',editing:'正在保存',offline:'连接已断开'}[sync])}
    menuOpen={menuOpen} onMenuChange={setMenuOpen}
    extra={word?<Popup align="end" trigger={<button className="doc-share doc-mode" aria-label="文档模式">{readOnly?<Eye size={14}/>:<Pencil size={14}/>}<span>{readOnly?'阅读':'编辑'}</span><ChevronDown size={12}/></button>}>
      <Action onClick={()=>changeMode(false)}><Pencil/>编辑</Action>
      <Action disabled={sync==='editing'||sync==='offline'} onClick={()=>changeMode(true)}><Eye/>阅读</Action>
    </Popup>:slides&&slideFrame&&<button className="doc-slideshow" onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}>▷ 开始演示</button>}>
    {entries.length>0&&<><section>{entries.filter(e=>icons[e.id]).map(renderAction)}</section>
      {downloads.length>0&&<section><h4>下载为</h4>{downloads.filter(e=>primary.includes(e.ext)).map(renderAction)}
      {downloads.some(e=>!primary.includes(e.ext))&&<details><summary>更多格式</summary>{downloads.filter(e=>!primary.includes(e.ext)).map(renderAction)}</details>}</section>}
      <details><summary>工具栏布局</summary>{entries.filter(e=>e.layout).map(e=><label key={e.id} className="action"><input type="radio" name="word-toolbar-layout" checked={e.checked} onChange={()=>{request('run',e.id);setMenuOpen(false)}}/>{e.label}</label>)}</details>
      <details><summary>专业选项卡</summary>{entries.filter(e=>!e.ext&&!e.layout&&!icons[e.id]).map(renderAction)}</details></>}
  </DocumentHeader>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={editorURL}/></div>
 </main>
}
