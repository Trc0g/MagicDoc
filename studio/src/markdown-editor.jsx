import React,{useEffect,useRef,useState} from 'react';
import {Download,Link as LinkIcon,Undo2,Redo2,Bold,Italic,Strikethrough,List,ListOrdered,ListChecks,IndentIncrease,IndentDecrease,Quote,CodeXml,Minus,Table2,Image as ImageIcon,Pencil,Columns2,Eye,SlidersHorizontal,ChevronDown} from 'lucide-react';
import {Popup,Action,PRODUCT_NAME} from './ui';
import {update} from './files';
import {DocumentHeader} from './document-header';
import {markdownAPI} from './markdown-api';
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
function initialNickname(){
 try{const saved=localStorage.getItem('magicdoc.collab.nickname');if(saved)return saved;}catch{}
 return '访客·'+newClientID().slice(0,4);
}
export default function MarkdownEditor({id,notify}){
 const key='md:'+id,source=useRef(null),preview=useRef(null),canvas=useRef(null);
 const [name,setName]=useState('Markdown'),[status,setStatus]=useState('正在打开…'),[error,setError]=useState('');
 const [mode,setMode]=useState(()=>innerWidth>=740?'split':'source');
 const [tools,setTools]=useState({level:0,undo:false,redo:false}),[numbers,setNumbers]=useState(true);
 const [nickname,setNickname]=useState(initialNickname),[draft,setDraft]=useState(nickname);
 const identity=useRef(nickname),currentMode=useRef(mode);
 useEffect(()=>{currentMode.current=mode;canvas.current?.cursorVisible(mode!=='preview');},[mode]);
 function saveNickname(e){
    e.preventDefault();
    const value=draft.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,24);
    if(!value)return;
    identity.current=value;setNickname(value);setDraft(value);
    try{localStorage.setItem('magicdoc.collab.nickname',value);}catch{}
    canvas.current?.cursorVisible(currentMode.current!=='preview');notify('协作昵称已更新');
 }
 const editable=!!canvas.current&&mode!=='preview';
 function onToolbar(next){setTools(old=>old.level===next.level&&old.undo===next.undo&&old.redo===next.redo?old:next);}
 useEffect(()=>{
    const c=new AbortController();let handle;
    (async()=>{
        if(!/^[a-f0-9]{32}$/.test(id))throw Error('无效的文档链接');
        const initial=await markdownAPI(id,undefined,c.signal);if(c.signal.aborted)return;
        setName(initial.name);document.title=initial.name+' · '+PRODUCT_NAME;update(key,{opened:Date.now()});
        handle=mountCanvas(source.current,preview.current,initial,(version,updates,s,cursor)=>markdownAPI(id,{version,updates,cursor},s),setStatus,onToolbar,()=>identity.current);canvas.current=handle;
        handle.cursorVisible(currentMode.current!=='preview');
    })().catch(e=>{if(!c.signal.aborted){setError(e.message);setStatus('打开失败');}});
    return ()=>{c.abort();handle?.destroy();canvas.current=null;};
 },[id,key]);
 function download(){if(!canvas.current)return;const url=URL.createObjectURL(new Blob([canvas.current.text()],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 function commandGroup(group){return <div className="mdx-group" key={group[0][0]}>{group.map(([id,label,Icon])=><button key={id} type="button" aria-label={label} title={label} disabled={!editable||(['undo','redo'].includes(id)&&!tools[id])} onMouseDown={e=>e.preventDefault()} onClick={()=>canvas.current?.command(id)}><Icon/></button>)}</div>;}
 return <main className="edit-page markdown-page" data-line-numbers={numbers}>
   <DocumentHeader name={name} fileKey={key} notify={notify} status={status} state={/^(未保存|连接中断|打开失败)/.test(status)?'offline':status==='已同步'?'ready':'editing'}>
      <Action disabled={!canvas.current} onClick={download}><Download/>下载 Markdown</Action>
   </DocumentHeader>
   <nav className="mdx-bar" aria-label="Markdown 工具栏"><div className="mdx-edit-tools">
     {commandGroup(groups[0])}
     <label className="mdx-heading"><select aria-label="段落级别" disabled={!editable} value={tools.level} onChange={e=>canvas.current?.command('heading',Number(e.target.value))}>
       <option value={0}>正文</option>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>标题 {n}</option>)}
     </select><ChevronDown size={12}/></label>
     {groups.slice(1).map(commandGroup)}
   </div><div className="mdx-view-tools"><div className="mdx-group">{modes.map(([id,label,Icon])=><button key={id} title={label} aria-label={label} aria-pressed={mode===id} onClick={()=>setMode(id)}><Icon/></button>)}</div>
     <Popup align="end" className="mdx-settings" trigger={<button title="文档与显示设置" aria-label="文档与显示设置"><SlidersHorizontal/></button>}>
       <form className="mdx-identity" onSubmit={saveNickname}>
          <label htmlFor="mdx-nickname">协作昵称</label>
          <div><input id="mdx-nickname" value={draft} maxLength={24} onChange={e=>setDraft(e.target.value)}/><button disabled={!draft.trim()||draft.trim()===nickname}>保存</button></div>
       </form>
       <Action onClick={()=>setNumbers(v=>!v)}><ListOrdered/>{numbers?'隐藏行号':'显示行号'}</Action>
     </Popup></div></nav>
   {error&&<p role="alert">{error} · <a href="/studio/">返回工作台</a></p>}
   <div className="markdown-panes" data-mode={mode}><section ref={source} className="markdown-source" aria-label="编辑区"/><article ref={preview} className="markdown-preview" aria-label="Markdown 预览"/></div>
 </main>;
}
