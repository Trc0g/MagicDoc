import {useRights} from './link-access';
import {guest,trackDraft} from './session';
import {DocumentOpening} from './document-opening';
import React,{useEffect,useRef,useState} from 'react';
import {Printer,Pencil,Eye,ChevronDown,MonitorPlay,PanelsTopLeft,FileText,Copy} from 'lucide-react';
import {Action,Popup,PRODUCT_NAME} from './ui';
import {copyOfficeFile,extOf,fileNode,fileURL,getOfficeFile,nativeURL,officeBlob,renameFile,showTemplates,update} from './files';
import {DocumentHeader} from './document-header';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({id,notify}){
 const [file,setFile]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;getOfficeFile(id).then(f=>{if(active)setFile(f)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[id]);
 if(error)return <DocumentOpening error={error}/>;
 return file?<OfficeEditor file={file} setFile={setFile} notify={notify}/>:<DocumentOpening/>;
}
function OfficeEditor({file:{id,name,storageName,updatedAt,role,rights},setFile,notify}){
 const allowed=useRights(rights);
 const fileKey='office:'+id;
 const word=['docx','doc','docm','dotx','dotm','odt','ott','rtf','txt'].includes(extOf(name));
 const sheet=['xlsx','xls','xlsm','xlsb','xltx','xltm','ods','ots','csv'].includes(extOf(name));
 const slides=['pptx','ppt','pptm','pps','ppsx','odp'].includes(extOf(name));
 const queryMode=new URLSearchParams(location.search).get('mode');
 const mode=role==='viewer'?'view':queryMode==='edit'?'edit':word&&queryMode==='review'?'review':'view';
 const editorURL=nativeURL(storageName,mode);
 const [hosted,setHosted]=useState(null);
 const hostedEditor=useRef(null), originalDownload=useRef(null);
 const [details,setDetails]=useState(null);
 const [pendingMode,setPendingMode]=useState(null);
 const [copying,setCopying]=useState(false),[pendingCopy,setPendingCopy]=useState(false);
 const canCopy=!guest&&allowed.copy&&allowed.download&&['docx','xlsx','pptx','pdf'].includes(extOf(name));
 function navigateMode(next){
    const url=new URL(location.href);
    if(next==='view')url.searchParams.delete('mode');else url.searchParams.set('mode',next);
    location.assign(url);
 }
 const [slideFrame,setSlideFrame]=useState(null);
 const [presence,setPresence]=useState({count:0,users:[]});
 const host=useRef(null),editor=useRef(null),[sync,setSync]=useState(''),[entries,setEntries]=useState([]),[menuOpen,setMenuOpen]=useState(false);
 useEffect(()=>{const read=e=>{
    if(e.origin!==location.origin||e.source?.parent!==host.current?.contentWindow)return;
    if(e.data?.type==='magicdoc:hosted-file'){
       hostedEditor.current=e.source;
       setHosted(e.data);
       return;
    }
    if(e.data?.type==='magicdoc:download-original'&&e.source===hostedEditor.current){
       originalDownload.current?.();
       return;
    }
    if(sheet&&e.data?.type==='magicdoc:sheet-status'&&['ready','editing','offline'].includes(e.data.state)){setSync(e.data.state);return;}
    if(e.data?.type==='magicdoc:document-details'){
       setDetails(e.data);
       if(e.data.canRename && sessionStorage.getItem('magicdoc.new-title')===fileKey){
          sessionStorage.removeItem('magicdoc.new-title');
          e.source.postMessage({type:'magicdoc:focus-title'},location.origin);
       }
       return;
    }
    if(e.data?.type==='magicdoc:title-feedback'){notify(e.data.message);return;}
    if(e.data?.type==='magicdoc:office-presence'){
       setPresence({count:Number(e.data.count)||0,users:Array.isArray(e.data.users)?e.data.users:[]});
       return;
    }
    if(e.data?.type==='magicdoc:slides-ready'){setSlideFrame(e.source);return;}
    if(e.data?.type==='magicdoc:title-items'&&e.source===editor.current){setEntries(e.data.entries);return;}
    if(e.data?.type!=='magicdoc:writing-state')return;
    editor.current=e.source;
    if(['ready','editing','offline'].includes(e.data.state))setSync(e.data.state);
 };window.addEventListener('message',read);return ()=>window.removeEventListener('message',read)},[]);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME},[name]);
 useEffect(()=>{update(fileKey,{opened:Date.now()})},[fileKey]);
 useEffect(()=>{
    const controller=new AbortController();
    async function refresh(){
       try{
          const file=await getOfficeFile(id,{signal:controller.signal,checkStorage:false});
          if(!controller.signal.aborted)setFile(current=>current.id===id&&
             (file.updatedAt??0)>=(current.updatedAt??0)&&
             (file.name!==current.name||file.updatedAt!==current.updatedAt||file.role!==current.role||JSON.stringify(file.rights)!==JSON.stringify(current.rights))?file:current);
       }catch(e){if(!controller.signal.aborted&&[403,404].includes(e.status))location.reload()}
    }
    const timer=setInterval(refresh,2500);
    return()=>{controller.abort();clearInterval(timer)};
 },[id,setFile]);
 const isPreview=hosted?.inPlaceMode?hosted.state==='readonly':mode==='view';
 const request=(request,id)=>editor.current?.postMessage({type:'magicdoc:title-menu',request,id},location.origin);
 useEffect(()=>{if(sync)request('list')},[menuOpen,sync]);
 const state=mode==='view'?'readonly':hosted?.state??sync;
 function hostedCommand(command,format,nextMode){
    hostedEditor.current?.postMessage({type:'magicdoc:hosted-file-command',command,format,mode:nextMode},location.origin);
 }
 function changeMode(next){
    if((next==='view')===isPreview||pendingMode||['offline','unsaved'].includes(state))return;
    if(hosted?.inPlaceMode){hostedCommand('mode',undefined,next);return;}
    if(state!=='editing'){navigateMode(next);return;}
    setPendingMode(next);
    hostedCommand('save');
 }
 useEffect(()=>{
    if(!pendingMode)return;
    if(state==='ready'){navigateMode(pendingMode);return;}
    if(['offline','unsaved'].includes(state)){setPendingMode(null);return;}
    const timer=setTimeout(()=>{setPendingMode(null);notify('文档仍有未保存的修改，已保留当前编辑页面')},25000);
    return ()=>clearTimeout(timer);
 },[pendingMode,state]);
 async function performCopy(){
    setCopying(true);
    try{
       const key=await copyOfficeFile({name,storageName},await fileNode(fileKey));
       const target=new URL(fileURL(key),location.href);
       if(extOf(name)!=='pdf')target.searchParams.set('mode','edit');
       location.assign(target);
    }catch(e){notify(e.message);setCopying(false)}
 }
 function copyFile(){
    if(copying||pendingCopy||!canCopy)return;
    setMenuOpen(false);
    if(['offline','unsaved'].includes(state)){notify('文档当前有未同步修改，请稍后再试');return;}
    if(state==='editing'&&hosted?.canSwitchMode){
       setPendingCopy(true);
       hostedCommand('save');
       return;
    }
    performCopy();
 }
 useEffect(()=>{
    if(!pendingCopy)return;
    if(state==='ready'){setPendingCopy(false);performCopy();return;}
    if(['offline','unsaved'].includes(state)){setPendingCopy(false);notify('文档仍有未保存的修改，暂无法创建副本');return;}
    const timer=setTimeout(()=>{setPendingCopy(false);notify('文档仍在保存中，请稍后重试')},15000);
    return ()=>clearTimeout(timer);
 },[pendingCopy,state]);
 const icons={'打印':Printer};
 const widths=['实际大小','适合宽度','适合整页'];
 const downloads=entries.filter(e=>e.ext);
 const toolbarHidden=entries.some(e=>e.layout==='hidden'&&e.checked);
 async function rename(value){
    const title=value.trim();
    if(!title){notify('请输入文档名称');return false;}
    try{setFile(await renameFile(fileKey,title));return true;}
    catch(e){notify(e.message);return false;}
 }
 const run=id=>{setMenuOpen(false);request('run',id)};
 async function downloadOriginal(){
    try{
       const url=URL.createObjectURL(await officeBlob(storageName));
       const link=document.createElement('a');link.href=url;link.download=name;link.click();
       setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){notify(e.message)}
 }
 useEffect(()=>{
    if(!slides||!slideFrame)return;
    const onKey=e=>{if(e.key==='Escape'&&!menuOpen&&!document.querySelector('[role=dialog],[role=menu]'))slideFrame.postMessage({type:'magicdoc:end-slides'},location.origin)};
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
 },[slides,slideFrame,menuOpen]);
 useEffect(()=>{
    originalDownload.current=downloadOriginal;
    return()=>{originalDownload.current=null};
 },[name,storageName,notify]);
 const renderAction=(e,label)=>{if(!e)return null;const Icon=icons[e.id];return <Action key={e.id} disabled={e.disabled} onClick={()=>run(e.id)}>{Icon&&<Icon/>}{label||e.label}{e.ext&&<small>{e.ext}</small>}</Action>};
 const action=(id,label)=>renderAction(entries.find(e=>e.id===id),label);
 useEffect(()=>trackDraft(()=>['editing','unsaved','offline'].includes(state)),[state]);
 const status={ready:'已保存',editing:'正在保存',unsaved:'未保存',offline:'正在重连',readonly:hosted?(hosted.canSwitchMode?'预览':'只读'):''}[state];
 const wordExportExts=new Set(['DOCX','PDF','MD','HTML','JPG','PNG','DOCM']);
 const exportLabels={DOCX:'Word 文档 (.docx)',MD:'Markdown (.md)',HTML:'HTML 网页 (.html)',XLSX:'Excel 表格 (.xlsx)',PDF:'PDF 文档 (.pdf)',CSV:'CSV 数据 (.csv)',PPTX:'PowerPoint (.pptx)',PNG:'PNG 图片 (.png)',JPG:'JPEG 图片 (.jpg)'};
 const ribbonDownloads=word&&!isPreview?downloads.filter(item=>!item.disabled&&wordExportExts.has(item.ext)).map(item=>({id:item.id,label:item.label,run:()=>run(item.id)})):[];
 const hostedExports=ribbonDownloads.length?[]:(hosted?.exports??[]);
 const showOriginal=!word&&hosted?.canDownloadOriginal&&!hostedExports.includes(extOf(name).toUpperCase());
 const singlePdf=!word&&!showOriginal&&hostedExports.length===1&&hostedExports[0]==='PDF';
 const downloadItems=[
   ...(showOriginal?[{label:'下载原文件',run:()=>hostedCommand('original')}]:[]),
   ...ribbonDownloads,
   ...hostedExports.map(format=>({label:singlePdf?'下载 PDF':(exportLabels[format]||('下载 '+format)),run:()=>hostedCommand('export',format)})),
 ];
 return <main className="edit-page">
  <DocumentHeader fileKey={fileKey} sheet={sheet} name={name} displayName={name.replace(/\.[^.]+$/,'')} details={details} onRename={mode==='edit'&&hosted?.canRename&&(!word||details?.canRename)?rename:undefined} renameLimit={255} word={word} onFind={word&&!isPreview&&sync?()=>request('run','查找'):undefined} leftTitle state={state==='unsaved'?'offline':state} notify={notify}
    updatedAt={word?undefined:updatedAt} status={status} downloads={allowed.download?downloadItems:[]}
    presence={presence.count>1&&<span className="doc-presence" title={presence.users.map(u=>u.name).filter(Boolean).join('、')||undefined}>{presence.count} 人在线</span>}
    onPrint={allowed.print&&hosted?.canPrint?()=>{setMenuOpen(false);hostedCommand('print')}:undefined}
    menuOpen={menuOpen} onMenuChange={setMenuOpen}
    extra={<>{role!=='viewer'&&hosted?.canSwitchMode&&(isPreview
      ?<button type="button" className="doc-edit-btn" disabled={!!pendingMode} onClick={()=>changeMode('edit')}><Pencil size={14}/><span>编辑</span></button>
      :<button type="button" className="doc-share" disabled={!!pendingMode} onClick={()=>changeMode('view')}><Eye size={14}/><span>{pendingMode==='view'?'正在保存…':'退出编辑'}</span></button>
    )}{slides&&slideFrame&&<div className="slide-play-controls">
      <button type="button" className="doc-slideshow" onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}><MonitorPlay size={14}/>开始演示</button>
      <Popup align="end" sideOffset={6} className="slide-play-menu" trigger={<button type="button" className="doc-slideshow slide-play-options" aria-label="演示选项"><ChevronDown size={13}/></button>}>
        <Action onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides'},location.origin)}>从头开始</Action>
        <Action onClick={()=>slideFrame.postMessage({type:'magicdoc:start-slides',fromCurrent:true},location.origin)}>从当前页开始</Action>
      </Popup>
    </div>}</>}>
    {word&&!isPreview?<div className="word-more-menu">
      {entries.some(e=>widths.includes(e.id))&&<section className="width-choices"><span>页面显示</span><div>{widths.map(id=>action(id))}</div></section>}
      <section>{showTemplates&&entries.some(e=>e.id==='download:DOTX')&&<Action onClick={()=>run('download:DOTX')}><FileText/>保存为模板</Action>}
        {canCopy&&<Action disabled={copying||pendingCopy} onClick={copyFile}><Copy/>{copying||pendingCopy?'正在创建副本…':'创建副本'}</Action>}</section>
      <section>{toolbarHidden&&<Action onClick={()=>run('layout:compact')}><PanelsTopLeft/>显示工具栏</Action>}</section>
    </div>:canCopy&&<Action disabled={copying||pendingCopy} onClick={copyFile}><Copy/>{copying||pendingCopy?'正在创建副本…':'创建副本'}</Action>}
  </DocumentHeader>
  <div className="editor-host"><iframe key={JSON.stringify([role,rights])} ref={host} title="Office 编辑器" src={editorURL}/></div>
 </main>
}
