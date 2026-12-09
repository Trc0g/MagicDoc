import React,{useEffect,useRef,useState} from 'react';
import {Link as LinkIcon,Undo2,Redo2,Bold,Italic,Strikethrough,List,ListOrdered,ListChecks,IndentIncrease,IndentDecrease,Quote,CodeXml,Minus,Table2,Image as ImageIcon,Pencil,Columns2,Eye,SlidersHorizontal,Copy} from 'lucide-react';
import {Action,Popup,Dropdown,PRODUCT_NAME} from './ui';
import {fileNode,fileURL,update,upload} from './files';
import {DocumentHeader} from './document-header';
import {markdownAPI} from './markdown-api';
import {newClientID} from './client-id';
import {loadCurrentUser} from './im-bridge';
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
function initialNickname(){
 try{const saved=localStorage.getItem('magicdoc.collab.nickname');if(saved)return saved;}catch{}
 return '访客·'+newClientID().slice(0,4);
}
export default function MarkdownEditor({id,notify}){
 const key='md:'+id,source=useRef(null),preview=useRef(null),canvas=useRef(null);
 const [status,setStatus]=useState('正在打开…'),[error,setError]=useState('');
 const [{name,updatedAt},setMetadata]=useState({name:'Markdown',updatedAt:null});
 const [mode,setMode]=useState(()=>innerWidth>=740?'split':'source');
 const [tools,setTools]=useState({level:0,undo:false,redo:false});
 const [nickname,setNickname]=useState(initialNickname),[draft,setDraft]=useState(nickname);
 const [authenticated,setAuthenticated]=useState(false),[copying,setCopying]=useState(false);
 const identity=useRef(nickname),currentMode=useRef(mode);
 useEffect(()=>{currentMode.current=mode;canvas.current?.cursorVisible(mode!=='preview');},[mode]);
 useEffect(()=>{
    const ctrl=new AbortController();
    loadCurrentUser(ctrl.signal).then(user=>{
       if(ctrl.signal.aborted||!user?.authenticated)return;
       const value=user.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,24);
       if(!value)return;
       setAuthenticated(true);
       identity.current=value;setNickname(value);setDraft(value);
       canvas.current?.cursorVisible(currentMode.current!=='preview');
    }).catch(()=>{});
    return ()=>ctrl.abort();
 },[]);
 function saveNickname(e){
    e.preventDefault();
    const value=draft.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,24);
    if(!value)return;
    identity.current=value;setNickname(value);setDraft(value);
    try{localStorage.setItem('magicdoc.collab.nickname',value);}catch{}
    canvas.current?.cursorVisible(currentMode.current!=='preview');notify('协作昵称已更新');
 }
 const editable=!!canvas.current&&mode!=='preview';
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME},[name]);
 function receiveMetadata(result){
    setMetadata(current=>{
       const timestamp=result.updatedAt ?? null;
       if((timestamp ?? 0)<(current.updatedAt ?? 0))return current;
       const name=result.name ?? current.name;
       return name===current.name&&timestamp===current.updatedAt?current:{name,updatedAt:timestamp};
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
    const c=new AbortController();let handle;
    (async()=>{
        if(!/^[a-f0-9]{32}$/.test(id))throw Error('无效的文档链接');
        const initial=await markdownAPI(id,undefined,c.signal);if(c.signal.aborted)return;
        setMetadata({name:initial.name,updatedAt:initial.updatedAt ?? null});
        update(key,{opened:Date.now()});
        const exchange=async (version,updates,signal,cursor)=>{
          const result=await markdownAPI(id,{version,updates,cursor},signal);
          if(!signal.aborted)receiveMetadata(result);
          return result;
        };
        handle=mountCanvas(source.current,preview.current,initial,exchange,setStatus,onToolbar,()=>identity.current);canvas.current=handle;
        handle.cursorVisible(currentMode.current!=='preview');
    })().catch(e=>{if(!c.signal.aborted){setError(e.message);setStatus('打开失败');}});
    return ()=>{c.abort();handle?.destroy();canvas.current=null;};
 },[id,key]);
 function download(){if(!canvas.current)return;const url=URL.createObjectURL(new Blob([canvas.current.text()],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 async function copy(){
    if(!canvas.current||copying)return;
    setCopying(true);
    try{
       const base=name.replace(/\.md$/i,'').slice(0,174)+' 副本.md';
       const newKey=await upload(new Blob([canvas.current.text()],{type:'text/markdown;charset=utf-8'}),base,await fileNode(key));
       location.assign(fileURL(newKey));
    }catch(e){notify(e.message);setCopying(false)}
 }
 function commandGroup(group){return <div className="mdx-group" key={group[0][0]}>{group.map(([id,label,Icon])=><button key={id} type="button" aria-label={label} title={label} disabled={!editable||(['undo','redo'].includes(id)&&!tools[id])} onMouseDown={e=>e.preventDefault()} onClick={()=>canvas.current?.command(id)}><Icon/></button>)}</div>;}
 return <main className="edit-page markdown-page">
   <DocumentHeader fileKey={key} name={name} displayName={name.replace(/\.md$/i,'')} notify={notify} leftTitle
      renameLimit={180} onRename={canvas.current?rename:undefined}
      updatedAt={updatedAt} downloads={canvas.current?[{label:'下载原文件',run:download}]:[]}
      onPrint={canvas.current?()=>window.print():undefined}
      status={status} state={/^(未保存|正在重连|打开失败)/.test(status)?'offline':status==='已保存'?'ready':'editing'}>
      {canvas.current&&<Action disabled={copying} onClick={copy}><Copy/>{copying?'正在创建副本…':'保存为副本'}</Action>}
   </DocumentHeader>
   <nav className="mdx-bar" aria-label="Markdown 工具栏"><div className="mdx-edit-tools">
     {commandGroup(groups[0])}
     <div className="mdx-heading"><Dropdown label="段落级别" disabled={!editable} value={tools.level} options={levels} onChange={level=>canvas.current?.command('heading',level)}/></div>
     {groups.slice(1).map(commandGroup)}
   </div><div className="mdx-view-tools"><div className="mdx-group">{modes.map(([id,label,Icon])=><button key={id} title={label} aria-label={label} aria-pressed={mode===id} onClick={()=>setMode(id)}><Icon/></button>)}</div>
     {!authenticated&&<Popup align="end" className="mdx-settings" trigger={<button title="文档与显示设置" aria-label="文档与显示设置"><SlidersHorizontal/></button>}>
       <form className="mdx-identity" onSubmit={saveNickname}>
          <label htmlFor="mdx-nickname">协作昵称</label>
          <div><input id="mdx-nickname" value={draft} maxLength={24} onChange={e=>setDraft(e.target.value)}/><button disabled={!draft.trim()||draft.trim()===nickname}>保存</button></div>
       </form>
     </Popup>}</div></nav>
   {error&&<p role="alert">{error} · <a href="/studio/">返回工作台</a></p>}
   <div className="markdown-panes" data-mode={mode}><section ref={source} className="markdown-source" aria-label="编辑区"/><article ref={preview} className="markdown-preview" aria-label="Markdown 预览"/></div>
 </main>;
}
