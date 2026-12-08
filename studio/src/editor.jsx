import {DocumentOpening} from './document-opening';
import React,{useEffect,useRef,useState} from 'react';
import {Search,Save,Printer,Settings2,Pencil,Eye,ChevronDown,FilePenLine,Check,Info,History,MonitorPlay,Download,ChevronRight,SlidersHorizontal,PanelsTopLeft,FolderPlus,FileText,ExternalLink,Link as LinkIcon} from 'lucide-react';
import {Action,Popup,PRODUCT_NAME} from './ui';
import {extOf,getOfficeFile,nativeURL,officeBlob,update} from './files';
import {DocumentHeader} from './document-header';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
function Submenu({label,icon:Icon,children}){
 return <Popup side="left" className="word-popover word-more-menu word-submenu" trigger={<button className="action"><Icon/>{label}<ChevronRight/></button>}>{children}</Popup>;
}
export function Editor({id,notify}){
 const [file,setFile]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;getOfficeFile(id).then(f=>{if(active)setFile(f)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[id]);
 if(error)return <DocumentOpening error={error}/>;
 return file?<OfficeEditor file={file} notify={notify}/>:<DocumentOpening/>;
}
function OfficeEditor({file:{id,name,storageName},notify}){
 const fileKey='office:'+id;
 const word=['docx','doc','docm','dotx','dotm','odt','ott','rtf','txt'].includes(extOf(name));
 const sheet=['xlsx','xls','xlsm','xlsb','xltx','xltm','ods','ots','csv'].includes(extOf(name));
 const slides=['pptx','ppt','pptm','pps','ppsx','odp'].includes(extOf(name)),leftTitle=word||sheet||slides;
 const queryMode=new URLSearchParams(location.search).get('mode');
 const mode=word&&['view','review'].includes(queryMode)?queryMode:'edit';
 const editorURL=nativeURL(storageName,mode);
 const [details,setDetails]=useState(null),[iconOpen,setIconOpen]=useState(false);
 const [presenting,setPresenting]=useState(false);
 useEffect(()=>{const sync=()=>setPresenting(!!document.fullscreenElement);document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync)},[]);
 const [pendingMode,setPendingMode]=useState(null);
 function navigateMode(next){
    const url=new URL(location.href);
    if(next==='edit')url.searchParams.delete('mode');else url.searchParams.set('mode',next);
    location.assign(url);
 }
 const [slideFrame,setSlideFrame]=useState(null);
 const host=useRef(null),editor=useRef(null),[sync,setSync]=useState(''),[entries,setEntries]=useState([]),[menuOpen,setMenuOpen]=useState(false);
 useEffect(()=>{const read=e=>{
    if(e.origin!==location.origin||e.source?.parent!==host.current?.contentWindow)return;
    if(sheet&&e.data?.type==='magicdoc:sheet-status'&&['ready','editing','offline'].includes(e.data.state)){setSync(e.data.state);return;}
    if(e.data?.type==='magicdoc:document-details'){
       setDetails(e.data);
       if(e.data.canRename && sessionStorage.getItem('magicdoc.new-title')===fileKey){
          sessionStorage.removeItem('magicdoc.new-title');
          e.source.postMessage({type:'magicdoc:focus-title'},location.origin);
       }
       return;
    }
    if(e.data?.type==='magicdoc:open-title-icon'&&e.source===editor.current){setIconOpen(true);return;}
    if(e.data?.type==='magicdoc:title-feedback'){notify(e.data.message);return;}
    if(e.data?.type==='magicdoc:slides-ready'){setSlideFrame(e.source);return;}
    if(e.data?.type==='magicdoc:title-items'&&e.source===editor.current){setEntries(e.data.entries);return;}
    if(e.data?.type!=='magicdoc:writing-state')return;
    editor.current=e.source;
    if(['ready','editing','offline'].includes(e.data.state))setSync(e.data.state);
 };window.addEventListener('message',read);return ()=>window.removeEventListener('message',read)},[]);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME;update(fileKey,{opened:Date.now()})},[name,fileKey]);
 const modes=[['edit','编辑','可编辑文档',Pencil],['view','阅读','仅查看文档',Eye],['review','修订','提出修改建议',FilePenLine]];
 const activeMode=modes.find(row=>row[0]===mode);
 const ModeIcon=activeMode[3];
 const request=(request,id)=>editor.current?.postMessage({type:'magicdoc:title-menu',request,id},location.origin);
 useEffect(()=>{if(sync)request('list')},[menuOpen,sync]);
 function changeMode(next){
    if(next===mode || pendingMode || sync==='offline')return;
    if(sync!=='editing'){navigateMode(next);return;}
    setPendingMode(next);
    editor.current?.postMessage({type:'magicdoc:save-before-mode'},location.origin);
 }
 useEffect(()=>{
    if(!pendingMode)return;
    if(sync==='ready'){navigateMode(pendingMode);return;}
    if(sync==='offline'){setPendingMode(null);return;}
    const timer=setTimeout(()=>{setPendingMode(null);notify('文档仍有未保存的修改，已保留当前编辑页面')},25000);
    return ()=>clearTimeout(timer);
 },[pendingMode,sync]);
 const icons={'查找':Search,'保存':Save,'打印':Printer,'页面设置':Settings2,'文档信息':Info,'历史记录':History,'添加副本':FolderPlus,'偏好设置':SlidersHorizontal};
 const widths=['实际大小','适合宽度','适合整页'];
 const downloads=entries.filter(e=>e.ext),tabs=entries.filter(e=>!e.ext&&!e.layout&&!icons[e.id]&&!widths.includes(e.id));
 const rename=(value,expected)=>editor.current?.postMessage({type:'magicdoc:rename-title',value,expected},location.origin);
 const chooseIcon=value=>editor.current?.postMessage({type:'magicdoc:set-title-icon',value},location.origin);
 const run=id=>{setMenuOpen(false);request('run',id)};
 async function downloadOriginal(){
    try{
       const url=URL.createObjectURL(await officeBlob(storageName));
       const link=document.createElement('a');link.href=url;link.download=name;link.click();
       setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){notify(e.message)}
 }
 const renderAction=(e,label)=>{if(!e)return null;const Icon=icons[e.id];return <Action key={e.id} disabled={e.disabled} onClick={()=>run(e.id)}>{Icon&&<Icon/>}{label||e.label}{e.ext&&<small>{e.ext}</small>}</Action>};
 const action=(id,label)=>renderAction(entries.find(e=>e.id===id),label);
 return <main className="edit-page">
  <DocumentHeader sheet={sheet} name={name} fileKey={fileKey} details={details} iconOpen={iconOpen} setIconOpen={setIconOpen} onIcon={chooseIcon} onRename={mode==='edit'&&details?.canRename?rename:undefined} word={word} onFind={word&&sync?()=>request('run','查找'):undefined} leftTitle={leftTitle} state={sync} notify={notify} standalone={editorURL}
    status={sync&&({ready:'已保存',editing:pendingMode?'正在保存':'有未保存修改',offline:'连接已断开'}[sync])}
    menuOpen={menuOpen} onMenuChange={setMenuOpen}
    extra={word?<><Popup align="end" className="word-popover word-mode-list" trigger={<button className="doc-share doc-mode" aria-label="文档模式"><ModeIcon size={14}/><span>{activeMode[1]}</span><ChevronDown size={12}/></button>}>
      {modes.map(([key,label,description,Icon])=><Action key={key} disabled={mode!==key&&(!!pendingMode||sync==='offline')} onClick={()=>changeMode(key)}><Icon/><span>{label}<small>{description}</small></span>{mode===key&&<Check className="mode-check"/>}</Action>)}
    </Popup>{document.fullscreenEnabled&&<button className="tool" title="全屏展示" aria-label="全屏展示" aria-pressed={presenting} onClick={()=>{const op=presenting?document.exitFullscreen():document.documentElement.requestFullscreen();op.catch(()=>notify('当前窗口无法进入全屏'))}}><MonitorPlay size={16}/></button>}</>:slides&&slideFrame&&<div className="slide-play-controls">
      <button className="doc-slideshow" onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}><MonitorPlay size={15}/>开始演示</button>
      <Popup align="end" trigger={<button className="doc-slideshow slide-play-options" aria-label="演示选项"><ChevronDown size={13}/></button>}>
        <Action onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}>从头开始</Action>
        <Action onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides',fromCurrent:true},location.origin)}>从当前页开始</Action>
      </Popup>
    </div>}>
    {word&&<div className="word-more-menu">
      {entries.some(e=>widths.includes(e.id))&&<section className="width-choices"><span>页面显示</span><div>{widths.map(id=>action(id))}</div></section>}
      <section>{action('查找','查找替换')}
        <Action onClick={async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制文档链接')}catch{notify('请复制地址栏中的文档链接')}}}><LinkIcon/>复制链接</Action>
        {entries.some(e=>e.id==='download:DOTX')&&<Action onClick={()=>run('download:DOTX')}><FileText/>保存为模板</Action>}{action('添加副本')}</section>
      <section><Submenu label="下载到本地" icon={Download}><Action onClick={downloadOriginal}>下载原文件</Action>{downloads.map(e=>renderAction(e))}</Submenu>
        {action('打印')}</section>
      <section>{action('文档信息')}{action('历史记录')}{action('偏好设置')}</section>
      <section><Submenu label="更多操作" icon={Settings2}>
        {action('保存')}{action('页面设置')}
        {entries.some(e=>e.layout)&&<Submenu label="工具栏布局" icon={PanelsTopLeft}>{entries.filter(e=>e.layout).map(e=><Action key={e.id} onClick={()=>run(e.id)}>{e.label}{e.checked&&<Check/>}</Action>)}</Submenu>}
        {tabs.length>0&&<Submenu label="专业选项卡" icon={PanelsTopLeft}>{tabs.map(e=>renderAction(e))}</Submenu>}
        <Action onClick={()=>{setMenuOpen(false);window.open(editorURL,'_blank','noopener')}}><ExternalLink/>单独打开编辑器</Action>
        <Action onClick={()=>{setMenuOpen(false);window.open('/studio/about.html','_blank','noopener')}}><Info/>关于与源码</Action>
      </Submenu></section>
    </div>}
  </DocumentHeader>
  <div className="editor-host"><iframe ref={host} title="Office 编辑器" src={editorURL}/></div>
 </main>
}
