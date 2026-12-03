import {AppearancePicker} from './appearance';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Search,Clock3,Cloud,Trash2,Star,Upload,FolderOpen,ChevronDown,Ellipsis,Files,PanelLeftClose,PanelLeftOpen,LayoutGrid,List,Check,ArrowUpRight,Plus,HardDrive,Info,RotateCcw,X,Folder,ArrowRight,FilePlus2} from 'lucide-react';
import {Editor} from './editor';
import {Brand,Glyph,Popup,Action,PRODUCT_NAME} from './ui';
import {convertOfficeDocument,create,extOf,fileURL,formats,listFiles,meta,tiles,update,upload} from './files';
import './studio.css';
import './appearance.css';
import {importDocument} from './rich-api';
const RichEditor=React.lazy(()=>import('./rich-editor'));
const MarkdownEditor=React.lazy(()=>import('./markdown-editor'));
const qs=new URLSearchParams(location.search),views=[['最近',Clock3],['云盘',Cloud],['星标',Star],['回收站',Trash2]];
function Workspace({notify}){
 const [rows,R]=useState([]),[loading,L]=useState(true),[busy,B]=useState(false),[view,V]=useState(views.find(x=>x[0]===qs.get('view'))?.[0]||'最近'),[q,Q]=useState(''),[grid,G]=useState(false),[filter,H]=useState('全部类型'),[order,O]=useState(false),[rev,U]=useState(0),[mobile,M]=useState(qs.has('new')&&innerWidth<=640),[newOpen,N]=useState(qs.has('new'));
 const wordImport=useRef(null),pick=useRef(null),input=useRef(null);
 const refresh=()=>{L(true);listFiles().then(R).catch(e=>notify(e.message)).finally(()=>L(false))};
 useEffect(()=>{refresh();window.addEventListener('pageshow',refresh);const key=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();input.current?.focus()}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('pageshow',refresh);window.removeEventListener('keydown',key)}},[]);
 const open=name=>{update(name,{opened:Date.now()});location.assign(fileURL(name))};
 const act=async (f,focusTitle=false)=>{if(busy)return;B(true);N(false);try{const key=await f();if(focusTitle)sessionStorage.setItem('magicdoc.new-title',key);open(key)}catch(e){notify(e.message);B(false)}};
 const go=v=>{V(v);M(false);Q('');N(false)};
 const mark=(n,b)=>{update(n,b);U(rev+1)};
 const md=meta(),shown=rows.filter(({name,key,kind})=>{let m=md[key]||{};return (!!m.trashed===(view==='回收站'))&&(view!=='星标'||m.star)&&name.toLowerCase().includes(q.toLowerCase())&&(filter==='全部类型'||(kind||extOf(name))===filter)}).sort((a,b)=>order?a.name.localeCompare(b.name,'zh'):(md[b.key]?.opened||0)-(md[a.key]?.opened||0));
 const when=t=>!t?'—':new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(t);
 const picker=<><h3>新建</h3>{[['专业文档',tiles.filter(t=>t[2]==='blank')],['快捷模板',tiles.filter(t=>t[2]!=='blank')]].map(([label,group])=><section key={label}><small>{label}</small><div className="tiles" style={{gridTemplateColumns:`repeat(${group.length},1fr)`}}>{group.map(tile=><button key={tile[0]} disabled={busy} onClick={()=>act(()=>create(tile),tile[1]==='rich'&&tile[2]==='blank')}><Glyph kind={tile[2]==='blank'?tile[1]:tile[2]}/>{tile[0]}</button>)}</div></section>)}<section><small>更多</small><div className="tiles"><button onClick={()=>{N(false);pick.current.click()}}><span className="tile-extra"><Upload/></span>上传</button><button onClick={()=>{N(false);wordImport.current.click()}}><span className="tile-extra"><FilePlus2/></span>导入 Word</button><button onClick={()=>go('云盘')}><span className="tile-extra"><FolderOpen/></span>云盘</button></div></section></>;
 return <div className={'workspace '+(mobile?'nav-open':'')}>
 {mobile&&<button className="scrim" aria-label="收起导航" onClick={()=>M(false)}/>}
 <aside><div className="brandline"><Brand/></div>
 <Popup className="new-panel" side={innerWidth>640?'right':'bottom'} open={newOpen} onOpenChange={N} trigger={<button className="newbtn" disabled={busy}>{busy?'处理中…':'新建'}</button>}>{picker}</Popup>
 <button className="uploadbtn" disabled={busy} onClick={()=>pick.current.click()}>上传</button>
 <nav>{views.map(([v,I])=><button key={v} className={view===v?'current':''} onClick={()=>go(v)}><I size={17}/>{v}{v==='星标'&&rows.filter(x=>md[x.key]?.star&&!md[x.key]?.trashed).length>0&&<em>{rows.filter(x=>md[x.key]?.star&&!md[x.key]?.trashed).length}</em>}</button>)}</nav>
 <div className="sidefoot"><div className="server-dot"/><span>本机工作区</span><a href="/studio/about.html" title="关于与源码"><Info size={15}/></a></div></aside>
 <section className="maincol"><header className="workhead"><button className="mobmenu tool" aria-label="展开导航" onClick={()=>M(true)}><PanelLeftOpen size={20}/></button><label className="search"><Search size={16}/><input ref={input} value={q} onChange={e=>Q(e.target.value)} placeholder="搜索文档、表格、幻灯片" aria-label="搜索文件"/>{q?<button aria-label="清除搜索" onClick={()=>Q('')}><X size={14}/></button>:<kbd>⌘ F</kbd>}</label><span className="grow"/><AppearancePicker/><span className="avatar">即</span></header>
 <main className="workbody"><div className="breadcrumb">工作台 <span>/</span> {view}</div><div className="viewtitle center-title-row"><h1>{q?'搜索结果':view==='最近'?'最近使用':view==='云盘'?'我的云盘':view}</h1><span className="count">{shown.length}</span></div>
 <div className="list-tools"><select aria-label="文件类型" value={filter} onChange={e=>H(e.target.value)}><option>全部类型</option>{Object.entries(formats).map(([k,[v]])=><option key={k} value={k}>{v}</option>)}</select><span className="grow"/><button onClick={()=>O(!order)}>{order?'按名称':'最近打开'}<ChevronDown size={13}/></button><i className="sep"/><button title={grid?'列表视图':'网格视图'} aria-label={grid?'列表视图':'网格视图'} onClick={()=>G(!grid)}>{grid?<List size={17}/>:<LayoutGrid size={16}/>}</button></div>
 {!grid&&<div className="colhead"><span>名称</span><span>文件类型</span><span>最近打开</span><span/></div>}
 <div className={grid?'cards':'rows'}>{shown.map(({name,key,kind})=>{const m=md[key]||{},ext=kind||extOf(name);return <div key={key} className="file-row"><button className="file-id" disabled={!!m.trashed} onClick={()=>open(key)}><Glyph kind={ext} small/><span>{name}</span>{m.star&&<Star size={13} fill="#efb54a" color="#efb54a"/>}</button><span className="file-kind">{formats[ext]?.[0]||ext}</span><span className="file-time">{when(m.opened)}</span><Popup align="end" trigger={<button className="tool more" aria-label={'操作 '+name}><Ellipsis size={16}/></button>}>{m.trashed?<Action onClick={()=>mark(key,{trashed:false})}><RotateCcw/>还原到工作台</Action>:<><Action onClick={()=>open(key)}><ArrowUpRight/>打开</Action>{ext==='docx'&&<Action disabled={busy} onClick={()=>act(()=>convertOfficeDocument(name))}><FilePlus2/>转为在线文档</Action>}<Action onClick={()=>mark(key,{star:!m.star})}><Star/>{m.star?'取消星标':'添加星标'}</Action><Action onClick={()=>mark(key,{trashed:true})}><Trash2/>移入本机回收站</Action></>}</Popup></div>})}</div>
 {!shown.length&&<div className="empty"><Files size={34} strokeWidth={1}/><strong>{loading?'正在读取文件…':q?'没有匹配的文件':'暂无文件'}</strong></div>}
 </main><footer><span>{PRODUCT_NAME}</span><i/>Euro‑Office <a href="/studio/about.html">关于与源码</a></footer></section>
 <input type="file" hidden ref={wordImport} aria-label="导入 Word 为在线文档" accept=".docx" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)act(()=>importDocument(file))}}/>
 <input type="file" hidden ref={pick} accept=".docx,.xlsx,.pptx,.pdf,.md" onChange={e=>{let f=e.target.files?.[0];e.target.value='';if(f)act(()=>upload(f,f.name))}}/>
 </div>
}
function App(){const [msg,S]=useState(''),tm=useRef(null);const notify=t=>{S(t);clearTimeout(tm.current);tm.current=setTimeout(()=>S(''),3200)};return <>{qs.has('doc')?<React.Suspense fallback={<p role="status">正在打开在线文档…</p>}><RichEditor id={qs.get('doc')} notify={notify}/></React.Suspense>:qs.has('md')?<React.Suspense fallback={<p role="status">正在打开 Markdown…</p>}><MarkdownEditor id={qs.get('md')} notify={notify}/></React.Suspense>:qs.get('file')?<Editor name={qs.get('file')} notify={notify}/>:<Workspace notify={notify}/ >}{msg&&<div className="toast" role="status">{msg}</div>}</>}
createRoot(document.getElementById('root')).render(<App/>);
