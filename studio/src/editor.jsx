import React,{useEffect,useRef,useState} from 'react';
import {Search,Save,Printer,Settings2,Pencil,Eye,ChevronDown,FilePenLine,Check,Info,History,Copy,MonitorPlay,Trash2} from 'lucide-react';
import {Action,Popup,PRODUCT_NAME} from './ui';
import {extOf,nativeURL,update} from './files';
import {DocumentHeader} from './document-header';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({name,notify}){
 const word=['docx','doc','docm','dotx','dotm','odt','ott','rtf','txt'].includes(extOf(name));
 const sheet=['xlsx','xls','xlsm','xlsb','xltx','xltm','ods','ots','csv'].includes(extOf(name));
 const slides=['pptx','ppt','pptm','pps','ppsx','odp'].includes(extOf(name)),leftTitle=word||sheet||slides;
 const queryMode=new URLSearchParams(location.search).get('mode');
 const mode=word&&['view','review'].includes(queryMode)?queryMode:'edit';
 const editorURL=nativeURL(name,mode);
 const [details,setDetails]=useState(null);
 const [presenting,setPresenting]=useState(false);
 useEffect(()=>{const sync=()=>setPresenting(!!document.fullscreenElement);document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync)},[]);
 function changeMode(next){
    if(next===mode)return;
    const url=new URL(location.href);
    if(next==='edit')url.searchParams.delete('mode');else url.searchParams.set('mode',next);
    location.assign(url);
 }
 const [slideFrame,setSlideFrame]=useState(null);
 const host=useRef(null),editor=useRef(null),[sync,setSync]=useState(''),[entries,setEntries]=useState([]),[menuOpen,setMenuOpen]=useState(false);
 useEffect(()=>{const read=e=>{
    if(e.origin!==location.origin||e.source?.parent!==host.current?.contentWindow)return;
    if(e.data?.type==='magicdoc:document-details'){setDetails(e.data);return;}
    if(e.data?.type==='magicdoc:title-feedback'){notify(e.data.message);return;}
    if(e.data?.type==='magicdoc:slides-ready'){setSlideFrame(e.source);return;}
    if(e.data?.type==='magicdoc:title-items'&&e.source===editor.current){setEntries(e.data.entries);return;}
    if(e.data?.type!=='magicdoc:writing-state')return;
    editor.current=e.source;
    if(['ready','editing','offline'].includes(e.data.state))setSync(e.data.state);
 };window.addEventListener('message',read);return ()=>window.removeEventListener('message',read)},[]);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME;update(name,{opened:Date.now()})},[name]);
 const modes=[['edit','编辑','可编辑文档',Pencil],['view','阅读','仅查看文档',Eye],['review','修订','提出修改建议',FilePenLine]];
 const activeMode=modes.find(row=>row[0]===mode);
 const ModeIcon=activeMode[3];
 const request=(request,id)=>editor.current?.postMessage({type:'magicdoc:title-menu',request,id},location.origin);
 useEffect(()=>{if(menuOpen&&sync)request('list')},[menuOpen,sync]);
 const icons={'查找':Search,'保存':Save,'打印':Printer,'页面设置':Settings2},downloads=entries.filter(e=>e.ext),primary=['DOCX','PDF','ODT'];
 const docCommands=['文档信息','历史记录','添加副本','偏好设置'];
 const rename=(value,expected)=>editor.current?.postMessage({type:'magicdoc:rename-title',value,expected},location.origin);
 const renderAction=e=>{const Icon=icons[e.id];return <Action key={e.id} disabled={e.disabled} onClick={()=>request('run',e.id)}>{Icon&&<Icon/>}{e.label}{e.ext&&<small>{e.ext}</small>}</Action>};
 return <main className="edit-page">
  <DocumentHeader name={name} details={details} onRename={mode==='edit'&&details?.canRename?rename:undefined} word={word} onFind={word&&sync?()=>request('run','查找'):undefined} leftTitle={leftTitle} state={sync} notify={notify} standalone={editorURL}
    status={sync&&({ready:'已保存',editing:'正在保存',offline:'连接已断开'}[sync])}
    menuOpen={menuOpen} onMenuChange={setMenuOpen}
    extra={word?<><Popup align="end" className="word-popover word-mode-list" trigger={<button className="doc-share doc-mode" aria-label="文档模式"><ModeIcon size={14}/><span>{activeMode[1]}</span><ChevronDown size={12}/></button>}>
      {modes.map(([key,label,description,Icon])=><Action key={key} disabled={mode!==key&&(sync==='editing'||sync==='offline')} onClick={()=>changeMode(key)}><Icon/><span>{label}<small>{description}</small></span>{mode===key&&<Check className="mode-check"/>}</Action>)}
    </Popup>{document.fullscreenEnabled&&<button className="tool" title="全屏展示" aria-label="全屏展示" aria-pressed={presenting} onClick={()=>{const op=presenting?document.exitFullscreen():document.documentElement.requestFullscreen();op.catch(()=>notify('当前窗口无法进入全屏'))}}><MonitorPlay size={16}/></button>}</>:slides&&slideFrame&&<button className="doc-slideshow" onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}>▷ 开始演示</button>}>
    {word&&<Action onClick={async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制文档链接')}catch{notify('请复制地址栏中的文档链接')}}}><Copy/>复制链接</Action>}
    {entries.length>0&&<><section>{entries.filter(e=>icons[e.id]).map(renderAction)}</section>
      <section>{entries.filter(e=>docCommands.includes(e.id)).map(renderAction)}</section>
      {downloads.length>0&&<section><h4>下载到本地</h4>{downloads.filter(e=>primary.includes(e.ext)).map(renderAction)}
      {downloads.some(e=>!primary.includes(e.ext))&&<details><summary>更多格式</summary>{downloads.filter(e=>!primary.includes(e.ext)).map(renderAction)}</details>}</section>}
      <details><summary>工具栏布局</summary>{entries.filter(e=>e.layout).map(e=><label key={e.id} className="action"><input type="radio" name="word-toolbar-layout" checked={e.checked} onChange={()=>{request('run',e.id);setMenuOpen(false)}}/>{e.label}</label>)}</details>
      <details><summary>专业选项卡</summary>{entries.filter(e=>!e.ext&&!e.layout&&!icons[e.id]&&!docCommands.includes(e.id)).map(renderAction)}</details></>}
    {word&&<Action disabled={sync==='editing'||sync==='offline'} onClick={()=>{update(name,{trashed:true});location.assign('/studio/?view=回收站')}}><Trash2/>移至回收站</Action>}
  </DocumentHeader>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={editorURL}/></div>
 </main>
}
