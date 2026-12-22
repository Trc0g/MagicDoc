import {useRights} from './link-access';
import {guest,trackDraft,waitForSession} from './session';
import React,{useEffect,useRef,useState} from 'react';
import {Link as LinkIcon,Undo2,Redo2,Bold,Italic,Strikethrough,List,ListOrdered,ListChecks,IndentIncrease,IndentDecrease,Quote,CodeXml,Minus,Table2,Image as ImageIcon,ImagePlus,Paperclip,Pencil,Columns2,Eye,Copy,Info} from 'lucide-react';
import {DocumentInfoDialog,documentStats} from './DocumentInfoDialog';
import {formatTimestamp} from './utils';
import {Action,Dropdown,PRODUCT_NAME} from './ui';
import {fileNode,fileURL,update,copyMarkdown} from './files';
import {DocumentHeader} from './document-header';
import {uploadMedia,downloadAttachment} from './rich-api';
import {markdownAPI} from './markdown-api';
import {loadCurrentUser} from './im-bridge';
import {newClientID} from './client-id';
import {mountCanvas} from '../../editor/web-apps/apps/markdowneditor/canvas';
import './markdown.css';

const groups=[
 [['undo','撤销',Undo2],['redo','重做',Redo2]],
 [['bold','粗体',Bold],['italic','斜体',Italic],['strike','删除线',Strikethrough]],
 [['bullet','无序列表',List],['number','有序列表',ListOrdered],['task','任务列表',ListChecks],['indent','增加缩进',IndentIncrease],['outdent','减少缩进',IndentDecrease]],
 [['link','链接',LinkIcon],['quote','引用',Quote],['code','代码块',CodeXml],['rule','分隔线',Minus],['table','表格',Table2],['image','图片',ImageIcon]]
];
const modes=[['source','源码',Pencil],['split','分栏',Columns2],['preview','预览',Eye]];
const levels=[[0,'正文'],...[1,2,3,4,5,6].map(n=>[n,'标题 '+n])];
export default function MarkdownEditor({id,notify,snapshot}){
 const key='md:'+id,source=useRef(null),preview=useRef(null),canvas=useRef(null);
 const images=useRef(null),attachments=useRef(null);
 const [status,setStatus]=useState('正在打开…'),[error,setError]=useState('');
 const [{name,updatedAt,createdAt,creator},setMetadata]=useState({name:'Markdown',updatedAt:null});
 const [rights,setRights]=useState(null),allowed=useRights(rights);
 const [viewer,setViewer]=useState(false);
 const [infoOpen,setInfoOpen]=useState(false);
 const [stats,setStats]=useState({chars:0,words:0});
 useEffect(()=>{
    if(!infoOpen)return;
    const root=preview.current;
    const count=()=>setStats(documentStats(root.textContent));
    count();
    const observer=new MutationObserver(count);
    observer.observe(root,{childList:true});
    return ()=>observer.disconnect();
 },[infoOpen]);
 const [mode,setMode]=useState(()=>innerWidth>=740?'split':'source');
 const [tools,setTools]=useState({level:0,undo:false,redo:false});
 const [copying,setCopying]=useState(false);
 // Collaborators are always signed-in Jiying users; cursors show their account name.
 const identity=useRef(''),currentMode=useRef(mode);
 useEffect(()=>{currentMode.current=mode;canvas.current?.cursorVisible(mode!=='preview');},[mode]);
 useEffect(()=>{
    const ctrl=new AbortController();
    loadCurrentUser(ctrl.signal).then(user=>{
       if(ctrl.signal.aborted)return;
       const value=String(user?.name||'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,24);
       if(!value)return;
       identity.current=value;
       canvas.current?.cursorVisible(currentMode.current!=='preview');
    }).catch(()=>{});
    return ()=>ctrl.abort();
 },[]);
 const editable=!viewer&&!!canvas.current&&mode!=='preview';
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME},[name]);
 function receiveMetadata(result){
    setMetadata(current=>{
       const timestamp=result.updatedAt ?? null;
       if((timestamp ?? 0)<(current.updatedAt ?? 0))return current;
       const name=result.name ?? current.name;
       return name===current.name&&timestamp===current.updatedAt?current:{...current,name,updatedAt:timestamp};
    });
 }
 async function rename(title){
    try{
       receiveMetadata(await markdownAPI(id,{rename:title}));
       return true;
    }catch(e){notify(e.message);return false}
 }
 function onToolbar(next){setTools(old=>old.level===next.level&&old.undo===next.undo&&old.redo===next.redo?old:next);}
 useEffect(()=>{
    const c=new AbortController();let handle,untrack;
    (async()=>{
        if(!/^[a-f0-9]{32}$/.test(id))throw Error('无效的文档链接');
        const initial=snapshot ?? await markdownAPI(id,undefined,c.signal);if(c.signal.aborted)return;
        setRights(initial.rights);setViewer(initial.role==='viewer');
        setMetadata({name:initial.name,updatedAt:initial.updatedAt ?? null,createdAt:initial.createdAt,creator:initial.creator});
        update(key,{opened:Date.now()});
        const exchange=async (version,updates,signal,cursor)=>{
          await waitForSession();
          if(signal.aborted)return;
          const result=await markdownAPI(id,{version,updates,cursor},signal);
          if(!signal.aborted){receiveMetadata(result);setRights(result.rights);setViewer(result.role==='viewer');handle?.setViewer(result.role==='viewer')}
          return result;
        };
        const upload=(file,kind,progress)=>uploadMedia(id,file,kind,initial.uploadLimits,progress);
        handle=mountCanvas(source.current,preview.current,initial,exchange,setStatus,onToolbar,()=>identity.current,newClientID(),upload,notify);canvas.current=handle;untrack=trackDraft(handle.dirty);
        handle.cursorVisible(currentMode.current!=='preview');
    })().catch(e=>{if(!c.signal.aborted){setError(e.message);setStatus('打开失败');}});
    return ()=>{c.abort();untrack?.();handle?.destroy();canvas.current=null;};
 },[id,key,snapshot]);
 function download(){if(!canvas.current)return;const url=URL.createObjectURL(new Blob([canvas.current.text()],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 async function copy(){
    if(!canvas.current||copying)return;
    setCopying(true);
    try{
       const base=name.replace(/\.md$/i,'').slice(0,174)+' 副本.md';
       const newKey=await copyMarkdown(id,canvas.current.text(),base,await fileNode(key));
       location.assign(fileURL(newKey));
    }catch(e){notify(e.message);setCopying(false)}
 }
 function pick(event,kind){
    const files=Array.from(event.target.files);
    event.target.value='';
    if(editable)canvas.current?.insertFiles(files,kind);
 }
 function followAttachment(event){
    const link=event.target.closest('a');
    const path=link?.getAttribute('href');
    if(!path?.startsWith('/studio/api/documents/'+id+'/attachments/'))return;
    event.preventDefault();
    if(!allowed.download)return notify('没有附件下载权限');
    downloadAttachment(path,link.textContent).catch(error=>notify(error.message));
 }
 function commandGroup(group){return <div className="mdx-group" key={group[0][0]}>{group.map(([id,label,Icon])=><button key={id} type="button" aria-label={label} title={label} disabled={!editable||(['undo','redo'].includes(id)&&!tools[id])} onMouseDown={e=>e.preventDefault()} onClick={()=>canvas.current?.command(id)}><Icon/></button>)}</div>;}
 return <main className="edit-page markdown-page">
   <DocumentHeader fileKey={key} name={name} displayName={name.replace(/\.md$/i,'')} notify={notify} leftTitle
      renameLimit={180} onRename={!viewer&&canvas.current?rename:undefined}
      updatedAt={updatedAt} downloads={allowed.download&&canvas.current?[{label:'下载原文件',run:download}]:[]}
      onPrint={allowed.print&&canvas.current?()=>window.print():undefined}
      status={viewer?'只读':status} state={viewer?'readonly':/^(未保存|正在重连|打开失败)/.test(status)?'offline':status==='已保存'?'ready':'editing'}>
      {!guest&&allowed.copy&&rights?.duplicate!==false&&canvas.current&&<Action disabled={copying} onClick={copy}><Copy/>{copying?'正在创建副本…':'创建副本'}</Action>}
      {canvas.current&&<Action onClick={()=>setInfoOpen(true)}><Info/>文档信息</Action>}
   </DocumentHeader>
   <DocumentInfoDialog open={infoOpen} onClose={()=>setInfoOpen(false)} title={name} author={creator}
      createdAt={createdAt} updatedAt={updatedAt} edited={updatedAt!=null && updatedAt!==createdAt}
      stats={stats} formatDate={formatTimestamp}/>
   <nav className="mdx-bar" aria-label="Markdown 工具栏"><div className="mdx-edit-tools">
     {commandGroup(groups[0])}
     <div className="mdx-heading"><Dropdown label="段落级别" disabled={!editable} value={tools.level} options={levels} onChange={level=>canvas.current?.command('heading',level)}/></div>
     {groups.slice(1).map(commandGroup)}
     <div className="mdx-group">
       <button type="button" title="上传图片" aria-label="上传图片" disabled={!editable} onClick={()=>images.current.click()}><ImagePlus/></button>
       <button type="button" title="上传附件" aria-label="上传附件" disabled={!editable} onClick={()=>attachments.current.click()}><Paperclip/></button>
       <input ref={images} type="file" multiple hidden accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,image/avif" onChange={e=>pick(e,'images')}/>
       <input ref={attachments} type="file" multiple hidden onChange={e=>pick(e,'attachments')}/>
     </div>
   </div><div className="mdx-view-tools"><div className="mdx-group">{modes.map(([id,label,Icon])=><button key={id} title={label} aria-label={label} aria-pressed={mode===id} onClick={()=>setMode(id)}><Icon/></button>)}</div></div></nav>
   {error&&<p role="alert">{error} · <a href="/studio/">返回工作台</a></p>}
   <div className="markdown-panes" data-mode={mode}><section ref={source} className="markdown-source" aria-label="编辑区"/><article onClick={followAttachment} ref={preview} className="markdown-preview" aria-label="Markdown 预览"/></div>
 </main>;
}
