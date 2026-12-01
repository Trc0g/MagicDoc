import React,{useEffect,useRef,useState} from 'react';
import {Home,Star,Download,Share,Link as LinkIcon} from 'lucide-react';
import {Popup,Tool,Action,PRODUCT_NAME} from './ui';
import {meta,update} from './files';
import {markdownAPI} from './markdown-api';
import {mountCanvas} from '../../editor/web-apps/apps/markdowneditor/canvas';
import './markdown.css';

export default function MarkdownEditor({id,notify}){
 const key='md:'+id,source=useRef(null),preview=useRef(null),canvas=useRef(null);
 const [name,setName]=useState('Markdown'),[status,setStatus]=useState('正在打开…'),[error,setError]=useState('');
 const [star,setStar]=useState(()=>!!meta()[key]?.star),[mode,setMode]=useState(()=>innerWidth>=740?'split':'source');
 useEffect(()=>{
    const c=new AbortController();let handle;
    (async()=>{
        if(!/^[a-f0-9]{32}$/.test(id))throw Error('无效的文档链接');
        const initial=await markdownAPI(id,undefined,c.signal);if(c.signal.aborted)return;
        setName(initial.name);document.title=initial.name+' · '+PRODUCT_NAME;update(key,{opened:Date.now()});
        handle=mountCanvas(source.current,preview.current,initial,(v,u,s)=>u.length?markdownAPI(id,{version:v,updates:u},s):markdownAPI(id+'?since='+v,undefined,s),setStatus);canvas.current=handle;
    })().catch(e=>{if(!c.signal.aborted){setError(e.message);setStatus('打开失败');}});
    return ()=>{c.abort();handle?.destroy();canvas.current=null;};
 },[id,key]);
 function download(){if(!canvas.current)return;const url=URL.createObjectURL(new Blob([canvas.current.text()],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <main className="edit-page markdown-page">
   <header className="doc-mast center-title-row"><div className="doc-name title-start"><a className="tool" aria-label="返回工作台" href="/studio/"><Home size={16}/></a><Tool label="星标" icon={Star} active={star} aria-pressed={star} onClick={()=>{update(key,{star:!star});setStar(!star)}}/></div><h1 title={name}>{name.replace(/\.md$/i,'')}</h1><div className="doc-actions title-end"><Popup align="end" trigger={<button className="doc-share"><Share size={14}/>分享</button>}><h4>分享 Markdown</h4><Action onClick={async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机协作链接')}catch{notify('请复制地址栏中的链接')}}}><LinkIcon/>复制本机协作链接</Action></Popup><Tool label="下载 Markdown" disabled={!canvas.current} icon={Download} onClick={download}/></div></header>
   <nav className="markdown-bar" aria-label="Markdown 视图"><strong>Markdown</strong><div>{[['source','源码'],['split','分栏'],['preview','预览']].map(([id,label])=><button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div><small role="status">{status}</small></nav>
   {error&&<p role="alert">{error} · <a href="/studio/">返回工作台</a></p>}
   <div className="markdown-panes" data-mode={mode}><section ref={source} className="markdown-source" aria-label="编辑区"/><article ref={preview} className="markdown-preview" aria-label="Markdown 预览"/></div>
 </main>;
}
