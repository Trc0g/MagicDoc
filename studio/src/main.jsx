import {LinkReader,AccessRequest} from './link-access';
import {DocumentOpening} from './document-opening';
import {AppearancePicker} from './appearance';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Search,House,Star,Upload,ChevronDown,ChevronLeft,ChevronRight,Ellipsis,Files,PanelLeftOpen,LayoutGrid,List,ArrowUp,ArrowDown,ArrowUpDown,Plus,Info,X,FilePlus2,Filter,Loader2,UserRound,Copy,LogOut,LockKeyhole} from 'lucide-react';
import {Editor} from './editor';
import {Brand,Glyph,Popup,Action,MenuSeparator,Dropdown,Toast} from './ui';
import {convertOfficeDocument,copyFile,create,extOf,fileURL,formats,listFiles,startMeta,meta,renameFile,resolveDocument,showTemplates,subscribeFileMeta,tiles,update,upload} from './files';
import {account,startSession,loginURL,logout} from './session';
import {loadCurrentUser} from './im-bridge';
import './studio.css';
import './appearance.css';
import './workspace.css';
import {importDocument} from './rich-api';
import {knowledgeAPI} from './knowledge-api';
import {FolderTree,FolderSettings} from './folder-tree';
import {Folder,Trash2,Pencil} from 'lucide-react';
const RichEditor=React.lazy(()=>import('./rich-editor'));
const MarkdownEditor=React.lazy(()=>import('./markdown-editor'));
const fileTypes=[['全部类型','全部类型'],...Object.entries(formats).map(([key,[label]])=>[key,label])];
function fileLabel(name,kind){
 if(kind==='rich')return name;
 return name.replace(/\.(xlsx|pptx?|md)$/i,'')||name;
}
const qs=new URLSearchParams(location.search);
const embedded=window.self!==window.top;
function WorkspaceUser(){
 const [currentUser,setCurrentUser]=useState(account || {name:'本机用户',avatar:''});
 useEffect(()=>{const ctrl=new AbortController();loadCurrentUser(ctrl.signal).then(u=>{if(!ctrl.signal.aborted)setCurrentUser(u)}).catch(()=>{});return ()=>ctrl.abort()},[]);
 return (
   <div className="workspace-user" title={currentUser.name}>
     <span className="workspace-user-avatar" aria-hidden="true">{currentUser.avatar?<img src={currentUser.avatar} alt=""/>:currentUser.name&&currentUser.name!=='本机用户'?Array.from(currentUser.name)[0].toUpperCase():<UserRound size={15}/>}</span>
     <span className="workspace-user-name">{currentUser.name}</span>
   </div>
 );
}
function Workspace({notify}){
 const [rows,R]=useState([]),[loading,L]=useState(true),[busy,B]=useState(false),[view,V]=useState(['收藏','星标'].includes(qs.get('view'))?'收藏':'最近'),[q,Q]=useState(''),[grid,G]=useState(false),[filter,H]=useState('全部类型'),[order,O]=useState('recent'),[,setMetaRevision]=useState(0),[mobile,M]=useState(false),[newOpen,N]=useState(qs.has('new'));
 const wordImport=useRef(null),pick=useRef(null),input=useRef(null),navToggle=useRef(null),focusSearch=useRef(false);
 const [catalog,C]=useState(null),[node,D]=useState(qs.get('knowledge')),[dialog,J]=useState(null);
 const [trashView,showTrash]=useState(qs.get('view')==='trash'&&!qs.get('knowledge')),[pendingDelete,F]=useState(null);
 const confirmDelete=useRef(null);
 useEffect(()=>{if(pendingDelete)confirmDelete.current.showModal()},[pendingDelete]);
 const changeTrash=async (key,restore=false)=>{
   if(busy)return;
   B(true);
   try{
     await knowledgeAPI({action:restore?'restore-file':'trash-file',key});
     if(!restore)R(old=>old.filter(file=>file.key!==key));
     F(null);refresh();notify(restore?'文件已恢复':'文件已移入回收站');
   }catch(e){notify(e.message)}finally{B(false)}
 };
 const duplicateFile=async (key,name)=>{
   if(busy)return;
   B(true);
   try{
     await copyFile(key,name,locations[key]);
     refresh();notify('已创建副本');
   }catch(e){notify(e.message)}finally{B(false)}
 };
 const nodes=catalog?.nodes||[], locations=catalog?.files||{}, current=nodes.find(n=>n.id===node);
 const trail=id=>{const path=[];for(let n=nodes.find(n=>n.id===id);n;n=nodes.find(p=>p.id===n.parent))path.unshift(n);return path};
 const currentTrail=node?trail(node):[];
 const [menu,setMenu]=useState(null);
 const choose=(id,trash=false)=>{D(id);showTrash(trash);M(false);Q('');N(false);const url=new URL(location.href);url.searchParams.delete('new');if(trash)url.searchParams.set('view','trash');else if(url.searchParams.get('view')==='trash')url.searchParams.delete('view');if(id)url.searchParams.set('knowledge',id);else url.searchParams.delete('knowledge');history.replaceState(null,'',url)};
 const refresh=()=>{L(true);knowledgeAPI().then(C).catch(e=>notify(e.message));listFiles().then(R).catch(e=>notify(e.message)).finally(()=>L(false))};
 useEffect(()=>subscribeFileMeta(()=>setMetaRevision(value=>value+1)),[]);
 useEffect(()=>{refresh();window.addEventListener('pageshow',refresh);window.addEventListener('focus',refresh);const key=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();if(getComputedStyle(input.current).visibility==='hidden'){focusSearch.current=true;M(true)}else input.current.focus()}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('pageshow',refresh);window.removeEventListener('focus',refresh);window.removeEventListener('keydown',key)}},[]);
 useEffect(()=>{if(mobile&&focusSearch.current){focusSearch.current=false;input.current?.focus()}},[mobile]);
 const recordOpen=key=>{update(key,{opened:Date.now()})};
 const open=key=>{recordOpen(key);window.open(fileURL(key),'_blank','noopener')};
 const place=(key,target)=>knowledgeAPI({action:'move',key,node:target});
 const act=async (f,focusTitle=false,openEdit=false)=>{
   if(busy||node&&!current)return;
   // Reserve the tab during the click, before the server returns the file ID.
   const tab=window.open('about:blank','_blank');
   if(tab)tab.opener=null;
   B(true);N(false);
   try{
     const key=await f(current?.id);
     const target=new URL(fileURL(key),location.href);
     if(openEdit&&key.startsWith('office:'))target.searchParams.set('mode','edit');
     if(tab&&!tab.closed){
       if(focusTitle)tab.sessionStorage.setItem('magicdoc.new-title',key);
       recordOpen(key);tab.location.replace(target.href);
     }else notify(<>文件已创建。<a href={target.href} target="_blank" rel="noopener" onClick={()=>recordOpen(key)}>在新标签页打开</a></>);
     refresh();
   }catch(e){tab?.close();notify(e.message)}finally{B(false)}
 };
 const go=v=>{V(v);choose(null)};
 const renameExtension=dialog?.rename&&!dialog.key.startsWith('rich:')
   ? dialog.name.match(/\.[^.]+$/)?.[0]||''
   : '';
 const saveKnowledge=async e=>{e.preventDefault();if(busy)return;const form=new FormData(e.currentTarget);B(true);try{if(dialog.manage){const {id,parent}=dialog.knowledge,label=parent?'文件夹':'知识库';if(dialog.manage==='rename'){await knowledgeAPI({action:'rename',node:id,name:form.get('name')});refresh();notify(label+'已重命名')}else{await knowledgeAPI({action:'delete',node:id});C(old=>({...old,nodes:old.nodes.filter(item=>item.id!==id)}));if(node===id)choose(parent||null);notify(label+'已删除')}}else if(dialog.rename){const file=await renameFile(dialog.key,form.get('name').trim()+renameExtension);R(old=>old.map(row=>row.key===dialog.key?{...row,name:file.name}:row));notify('文件已重命名')}else if(dialog.key){const target=form.get('target');await place(dialog.key,target);C(old=>({...old,files:{...old.files,[dialog.key]:target}}));notify('文件归属已更新')}else{const n=await knowledgeAPI({action:'create',name:form.get('name'),parent:dialog.parent});C(old=>({files:{},...old,nodes:[...(old?.nodes||[]),n]}));choose(n.id);refresh()}J(null)}catch(err){notify(err.message)}finally{B(false)}};
 const mark=async(n,b)=>{try{await update(n,b)}catch{notify('收藏同步失败')}};
 const home=!node&&!trashView;
 const terms=q.trim().toLowerCase().split(/\s+/).filter(Boolean);
 const matchesQuery=fields=>{if(!terms.length)return true;const text=fields.filter(Boolean).join(' ').toLowerCase();return terms.every(term=>text.includes(term))};
 const trashed=(catalog?.trash||[]).filter(file=>matchesQuery([file.name,file.deletedBy])).sort((a,b)=>b.deletedAt-a.deletedAt);
 const roleOf=key=>catalog?.roles?.[key]||'legacy';
 const canManage=key=>['owner','admin','legacy'].includes(roleOf(key));
 const visibleHere=(key,m)=>{
    if(!account)return node?locations[key]===node:view!=='收藏'||m.star;
    if(node==='default')return roleOf(key)==='owner'&&locations[key]==='default';
    if(node)return locations[key]===node;
    if(view==='共享给我')return ['viewer','editor','admin'].includes(roleOf(key));
    return view==='全部'||(view==='收藏'?m.star:m.opened);
 };
 const md=meta(),shown=rows.filter(({name,key,kind,creator})=>{let m=md[key]||{};return visibleHere(key,m)&&matchesQuery([name,creator,trail(locations[key])[0]?.name])&&(filter==='全部类型'||(kind||extOf(name))===filter)}).sort((a,b)=>order==='name'?a.name.localeCompare(b.name,'zh'):(md[b.key]?.opened||0)-(md[a.key]?.opened||0));
 const childFolders=current?nodes.filter(n=>n.parent===current.id&&matchesQuery([n.name])).sort((a,b)=>a.name.localeCompare(b.name,'zh')):[];
 const folderCount=id=>nodes.filter(n=>n.parent===id).length+rows.filter(r=>locations[r.key]===id).length;
 const when=t=>{if(!t)return '—';const d=new Date(t),pad=n=>String(n).padStart(2,'0'),md=`${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;return d.getFullYear()===new Date().getFullYear()?md:`${d.getFullYear()}-${md}`};
 const shortcutHint=/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘F':'Ctrl F';
 const sortHeader=(key,label)=>{const active=order===key,Icon=active?(key==='name'?ArrowUp:ArrowDown):ArrowUpDown;return <button type="button" className="list-sort" aria-label={'按'+label+'排序'} aria-pressed={active} onClick={()=>O(key)}>{label}<Icon size={12} aria-hidden="true"/></button>};
 const [templates,T]=useState(false);
 const createAction=tile=><Action key={tile[0]} disabled={busy} onClick={()=>act(node=>create(tile,node),tile[1]==='rich'&&tile[2]==='blank',tile[1]!=='rich'&&tile[1]!=='md')}><Glyph kind={tile[1]} small/>{tile[0]}</Action>;
 const newActions=<><div className="new-group" role="group" aria-label="空白文件">{tiles.filter(t=>t[2]==='blank').map(createAction)}</div>{current&&<div className="new-group" role="group" aria-label="文件夹"><Action onClick={()=>J({parent:current.id})}><Folder/>新建文件夹</Action></div>}<div className="new-group" role="group" aria-label="导入文件"><Action onClick={()=>pick.current.click()}><Upload/>上传文件</Action><Action onClick={()=>wordImport.current.click()}><FilePlus2/>导入为在线文档</Action></div></>;
 return <div className={'workspace '+(mobile?'nav-open':'')}>
 {mobile&&<button className="scrim" aria-label="收起导航" onClick={()=>M(false)}/>}
 <aside><div className="brandline"><Brand/><a className="tool workspace-about" href="/studio/about.html" title="关于与源码" aria-label="关于与源码"><Info size={15}/></a></div>
 <form className="search sidebar-search" role="search" aria-label="文件搜索" onSubmit={e=>{e.preventDefault();if(mobile){M(false);navToggle.current?.focus()}}}><Search size={16}/><input ref={input} value={q} onChange={e=>Q(e.target.value)} placeholder="搜索文件" aria-label="搜索文件"/>{q?<button type="button" aria-label="清除搜索" onClick={()=>{Q('');input.current?.focus()}}><X size={14}/></button>:<kbd className="search-kbd">{shortcutHint}</kbd>}</form>
 <nav aria-label="工作台导航"><div className="workspace-nav-items"><button aria-current={home?'page':undefined} onClick={()=>go('最近')}><House size={17}/>首页</button><FolderTree {...{nodes,node,choose,trail,busy,notify,menu,setMenu}} dialog={d=>{M(false);J(d)}} createDoc={id=>act(()=>create(tiles.find(t=>t[1]==='rich'&&t[2]==='blank'),id),true)}/></div></nav>
 <div className="workspace-sidebar-footer">
   {!embedded && <WorkspaceUser/>}
   <div className="workspace-footer-actions">
     {!embedded && account && <form action="/studio/auth/logout" method="post" onSubmit={e=>{e.preventDefault();logout().catch(()=>notify("退出失败，请重试"))}}>
       <button className="workspace-trash-link" aria-label="退出即应文档" title="退出即应文档"><LogOut size={16}/></button>
     </form>}
     <button type="button" className="workspace-trash-link" aria-label="回收站" title={(catalog?.trash?.length||0)>0?`回收站（${catalog.trash.length}）`:'回收站'} aria-current={trashView?'page':undefined} onClick={()=>choose(null,true)}><Trash2 size={16} strokeWidth={1.75}/></button>
     <AppearancePicker side="top" align="end" menuClassName="workspace-menu"/>
   </div>
 </div>
 </aside>
 <section className="maincol"><header className="workhead"><button ref={navToggle} className="mobmenu tool" aria-label="展开导航" aria-expanded={mobile} onClick={()=>M(true)}><PanelLeftOpen size={20}/></button>{!trashView&&currentTrail.length>1?<nav className="workhead-breadcrumb" aria-label="目录路径">{currentTrail.map((item,i)=>i<currentTrail.length-1?<React.Fragment key={item.id}><button type="button" className="breadcrumb-item" title={item.name} onClick={()=>choose(item.id)}>{item.name}</button><ChevronRight size={14} className="breadcrumb-sep" aria-hidden="true"/></React.Fragment>:<h1 key={item.id} className="workhead-title" title={item.name}>{item.name}</h1>)}</nav>:<h1 className="workhead-title" title={current?.name}>{trashView?'回收站':node?(current?.name||(catalog?'目录不存在':'正在加载知识库…')):'首页'}</h1>}</header>
 <main className="workbody">{trashView?(
   <div className="file-list trash-list">
     <div role="table" aria-label="回收站文件">
       <div className="colhead" role="row">
         <span role="columnheader">名称</span>
         <span className="file-creator" role="columnheader">删除人</span>
         <span className="file-time" role="columnheader">删除时间</span>
         <span className="trash-action" role="columnheader">操作</span>
       </div>
       <div className="rows" role="rowgroup">
         {trashed.map(file=>{
           const kind=file.key.startsWith('office:')?extOf(file.name):file.key.split(':')[0];
           return <div className="file-row" role="row" key={file.key}>
             <div className="file-id" role="cell">
               <span aria-hidden="true"><Glyph kind={kind} small/></span>
               <span className="file-name" title={file.name}>{fileLabel(file.name,kind)}</span>
             </div>
             <span className="file-creator" role="cell" title={file.deletedBy||undefined}>{file.deletedBy||"—"}</span>
             <span className="file-time" role="cell">{when(file.deletedAt)}</span>
             <div className="trash-action" role="cell">
               <button type="button" aria-label={'恢复 '+file.name} disabled={busy} onClick={()=>changeTrash(file.key,true)}>恢复</button>
             </div>
           </div>;
         })}
       </div>
     </div>
     {!trashed.length&&(loading
       ?<div className="empty empty-loading" role="status"><Loader2 size={18} className="empty-spin" aria-hidden="true"/><span>正在加载文件…</span></div>
       :<div className="empty"><span className="empty-icon" aria-hidden="true">{q?<Search size={22}/>:<Trash2 size={22}/>}</span><strong>{q?'没有匹配的文件':'回收站为空'}</strong><p>{q?'尝试更换其他关键词进行搜索':'删除的文件会保留在这里，随时可以恢复'}</p></div>)}
   </div>
 ):<>
 <div className="list-tools">
 {home&&<div className="home-tabs" aria-label="首页视图">{(account?['最近','收藏','共享给我','全部']:['最近','收藏']).map(t=><button key={t} aria-pressed={view===t} onClick={()=>go(t)}>{t}</button>)}</div>}
 <div className="list-actions">{showTemplates&&<Popup open={templates} onOpenChange={T} align="end" className="workspace-menu template-menu" trigger={<button disabled={busy}><span>模板</span><ChevronDown size={14}/></button>}>{tiles.filter(t=>t[2]!=='blank').map(createAction)}</Popup>}
 <Dropdown label={filter==='全部类型'?'筛选文件类型':'筛选文件类型：'+fileTypes.find(([key])=>key===filter)?.[1]} value={filter} onChange={H} options={fileTypes} icon={Filter} align="end" menuClassName="workspace-menu"/>
 <button title={grid?'列表视图':'网格视图'} aria-label={grid?'列表视图':'网格视图'} onClick={()=>G(!grid)}>{grid?<List size={17}/>:<LayoutGrid size={16}/>}</button>
 <Popup className="new-panel workspace-menu" align="end" open={newOpen} onOpenChange={N} trigger={<button className="newbtn" disabled={busy||!!node&&!current||current?.role==='viewer'}><Plus size={16}/>{busy?'处理中…':'新建'}</button>}>{newActions}</Popup></div>
 </div>
 <div className={grid?undefined:home?'file-list file-list-home':'file-list'}>
 {!grid&&<div className="colhead">{sortHeader('name','名称')}{home&&<span className="file-kind">所在知识库</span>}<span className="file-creator">创建人</span>{sortHeader('recent','最近打开')}<span/></div>}
 <div className={grid?'cards':'rows'}>{childFolders.map(n=>{const count=folderCount(n.id);return <div key={'folder:'+n.id} className="file-row" onContextMenu={e=>{e.preventDefault();setMenu({item:n,x:e.clientX,y:e.clientY})}}><button className="file-id" onClick={()=>choose(n.id)}><Glyph kind="folder" small/><span className="file-name" title={n.name}>{n.name}</span></button>{grid&&<span className="file-kind">{count?`${count} 项`:'空文件夹'}</span>}{!grid&&<span className="file-creator">文件夹</span>}<span className="file-time">{count?`${count} 项`:'空'}</span><Popup align="end" className="workspace-menu" trigger={<button className="tool more" aria-label={'操作 '+n.name}><Ellipsis size={16}/></button>}><Action onClick={()=>J({manage:'rename',knowledge:n})}><Pencil aria-hidden="true"/>重命名</Action><MenuSeparator/><Action danger disabled={busy} onClick={()=>J({manage:'delete',knowledge:n})}><Trash2/>删除</Action></Popup></div>})}{shown.map(({name,key,kind,creator})=>{const m=md[key]||{},ext=kind||extOf(name);
   return <div key={key} className="file-row"><button className="file-id" onClick={()=>open(key)}><Glyph kind={ext} small/><span className="file-name" title={name}>{fileLabel(name,ext)}</span>{m.star&&<Star size={13} fill="#efb54a" color="#efb54a"/>}</button>{home&&<span className="file-kind">{trail(locations[key])[0]?.name||'—'}</span>}{!grid&&<span className="file-creator" title={creator||undefined}>{creator||'—'}</span>}<span className="file-time">{when(m.opened)}</span><Popup align="end" className="workspace-menu" trigger={<button className="tool more" aria-label={'操作 '+name}><Ellipsis size={16}/></button>}>{catalog?.rights?.[key]?.download!==false&&catalog?.rights?.[key]?.copy!==false&&ext==='docx'&&<Action disabled={busy} onClick={()=>act(node=>convertOfficeDocument(key,node))}><FilePlus2/>转为在线文档</Action>}<Action disabled={roleOf(key)==='viewer'} onClick={()=>J({key,name,rename:true})}><Pencil aria-hidden="true"/>重命名</Action>{catalog?.rights?.[key]?.copy!==false&&(!key.startsWith('office:')||catalog?.rights?.[key]?.download!==false)&&(!key.startsWith('office:')||['docx','xlsx','pptx','pdf'].includes(ext))&&<Action disabled={busy} onClick={()=>duplicateFile(key,name)}><Copy aria-hidden="true"/>创建副本</Action>}{catalog&&canManage(key)&&<Action onClick={()=>J({key,name})}><Folder/>调整知识库归属</Action>}<Action onClick={()=>mark(key,{star:!m.star})}><Star/>{m.star?'取消收藏':'添加收藏'}</Action><MenuSeparator/><Action danger disabled={busy||!catalog?.rights?.[key]?.delete} onClick={()=>F({key,name})}><Trash2/>删除</Action></Popup></div>})}</div>
 {!shown.length&&!childFolders.length&&(loading
   ?<div className="empty empty-loading" role="status"><Loader2 size={18} className="empty-spin" aria-hidden="true"/><span>正在加载文件…</span></div>
   :<div className="empty"><span className="empty-icon" aria-hidden="true">{q||filter!=='全部类型'?<Search size={22}/>:home&&view==='收藏'?<Star size={22}/>:<Files size={22}/>}</span><strong>{q||filter!=='全部类型'?'没有匹配的文件':home&&view==='收藏'?'还没有收藏的文件':'暂无文件'}</strong><p>{q||filter!=='全部类型'?'尝试更换关键词或切换类型筛选':home&&view==='收藏'?'在文件菜单中点击「添加收藏」即可快速访问':account&&home&&view==='最近'?'打开过的文件会显示在这里，可在「全部」中查找已有文件':account&&home&&view==='共享给我'?'其他人授权给你的文件会显示在这里':'点击右上角「新建」创建文档或上传文件'}</p></div>)}
 </div>
 </>}</main></section>
 {pendingDelete&&<dialog ref={confirmDelete} className="knowledge-dialog workspace-menu" aria-labelledby="delete-file-title" onCancel={e=>{e.preventDefault();if(!busy)F(null)}}><form onSubmit={e=>{e.preventDefault();changeTrash(pendingDelete.key)}}><h2 id="delete-file-title">删除文件</h2><p>将「{pendingDelete.name}」移入回收站？{canManage(pendingDelete.key)?"之后可以恢复。":"删除后，只有所有者或知识库管理员可以恢复。"}</p><div className="dialog-footer"><button type="button" className="dialog-cancel" autoFocus disabled={busy} onClick={()=>F(null)}>取消</button><button className="knowledge-delete" disabled={busy}>{busy?'处理中…':'删除'}</button></div></form></dialog>}
 {dialog&&(['permissions','transfer','relocate'].includes(dialog.manage)?<FolderSettings {...{dialog,nodes,trail}} onClose={()=>J(null)} onChange={()=>{if(dialog.manage==='transfer')choose(null);refresh()}}/>:<KnowledgeDialog dialog={dialog} nodes={nodes} locations={locations} trail={trail} busy={busy} onClose={()=>J(null)} onSubmit={saveKnowledge} extension={renameExtension}/>)}
 <input type="file" hidden ref={wordImport} aria-label="导入 Word 为在线文档" accept=".docx" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)act(node=>importDocument(file,node))}}/>
 <input type="file" hidden ref={pick} accept=".docx,.xlsx,.pptx,.pdf,.md" onChange={e=>{let f=e.target.files?.[0];e.target.value='';if(f)act(node=>upload(f,f.name,node))}}/>
 </div>
}
function KnowledgeDialog({dialog,nodes,locations,trail,busy,onClose,onSubmit,extension}){
 const ref=useRef(null);
 const [target,setTarget]=useState(()=>nodes.some(n=>n.id===locations[dialog.key])?locations[dialog.key]:nodes[0]?.id||'');
 useEffect(()=>{ref.current.showModal()},[]);
 const source=nodes.find(n=>n.id===locations[dialog.key]),destination=nodes.find(n=>n.id===target);
 const moveNote=destination?.library?'移入后，文档由目标知识库统一管理。':source?.library?'移出知识库后，文档将归你所有。':'';
 const basename=extension?dialog.name.slice(0,-extension.length):dialog.name;
 const nameLimit=dialog.key?.startsWith('rich:')?160:dialog.key?.startsWith('md:')?177:255-extension.length;
 const manageLabel=dialog.knowledge?.parent?'目录':'知识库';
 return <dialog ref={ref} className="knowledge-dialog workspace-menu" aria-labelledby="knowledge-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>{dialog.manage!=='delete'&&<button type="button" className="dialog-close" aria-label="关闭" disabled={busy} onClick={onClose}><X size={16}/></button>}<form onSubmit={onSubmit}><h2 id="knowledge-dialog-title">{dialog.manage==='delete'?'删除'+manageLabel:dialog.manage==='rename'?'重命名'+manageLabel:dialog.rename?'重命名文件':dialog.key?'调整知识库归属':dialog.parent?'新建子目录':'新建知识库'}</h2>{dialog.manage==='delete'?<p>确定删除「{dialog.knowledge.name}」？请确保其中没有文件或子目录。</p>:dialog.manage==='rename'?<label>名称<input name="name" autoFocus required maxLength={100} defaultValue={dialog.knowledge.name}/></label>:dialog.rename?<label>文件名<span className="rename-filename"><input name="name" autoFocus required aria-describedby={extension?'rename-file-extension':undefined} maxLength={nameLimit} defaultValue={basename} onFocus={e=>e.target.select()}/>{extension&&<span id="rename-file-extension" aria-label={'文件格式 '+extension}>{extension}</span>}</span></label>:dialog.key?<><p>{dialog.name}</p><section className="knowledge-target"><label htmlFor="knowledge-target">目标位置</label><Dropdown id="knowledge-target" label="目标位置" name="target" container={ref} menuClassName="workspace-menu" value={target} onChange={setTarget} disabled={busy} options={nodes.filter(n=>n.role!=='viewer').map(n=>[n.id,trail(n.id).map(x=>x.name).join(' / ')])} />{moveNote&&target!==source?.id&&<p className="access-hint">{moveNote}</p>}</section></>:<label>名称<input name="name" autoFocus required maxLength={100}/></label>}<div className="dialog-footer"><button type="button" className="dialog-cancel" onClick={onClose} autoFocus={dialog.manage==='delete'} disabled={busy}>取消</button><button className={dialog.manage==='delete'?'knowledge-delete':'newbtn'} disabled={busy}>{busy?'处理中…':dialog.manage==='delete'?'删除':'确认'}</button></div></form></dialog>
}
const documentId=location.pathname.match(/^\/studio\/docs\/([a-f0-9]{32})$/)?.[1];
function DocumentRoute({id,notify}){
 const [kind,setKind]=useState(null),[error,setError]=useState('');
 useEffect(()=>{
   const controller=new AbortController();
   resolveDocument(id,controller.signal).then(setKind).catch(e=>{if(!controller.signal.aborted)setError(e)});
   return()=>controller.abort();
 },[id]);
 if(error)return error.status===403?<AccessRequest id={id} message={error.message}/>:<DocumentOpening error={error.message}/>;
 const View={rich:RichEditor,md:MarkdownEditor,office:Editor}[kind];
 const loading=<DocumentOpening/>;
 return View?<React.Suspense fallback={loading}><View id={id} notify={notify}/></React.Suspense>:loading;
}
function App(){const [toast,setToast]=useState(null),tm=useRef(null);const notify=(message,tone)=>{setToast({message,tone});clearTimeout(tm.current);tm.current=setTimeout(()=>setToast(null),3200)};return <>{documentId?<LinkReader id={documentId}><DocumentRoute id={documentId} notify={notify}/></LinkReader>:qs.has('doc')||qs.has('md')||qs.has('file')?<p role="alert">此链接已停用，请从 <a href="/studio/">工作台</a> 重新打开文档。</p>:<Workspace notify={notify}/>}{toast&&<Toast message={toast.message} tone={toast.tone}/>}</>}
function SessionExpired({draft}){
 const dialog=useRef(null);
 React.useLayoutEffect(()=>{
   const el=dialog.current, title=document.title;
   document.title='登录已失效 · 即应文档';
   el.showModal();
   return ()=>{el.close();document.title=title};
 },[]);
 return <dialog className="session-expired" ref={dialog} aria-labelledby="expired-title" onCancel={e=>e.preventDefault()}>
   <div className="document-opening">
     <div className="document-opening-content">
       <span className="document-opening-icon"><LockKeyhole size={26} aria-hidden="true"/></span>
       <h1 id="expired-title">登录已失效</h1>
       <p>{draft?'有未保存的修改，请保留此标签页。在新标签页登录原账号后，返回这里继续编辑。':'请重新登录即应，继续访问'+(documentId?'这份文档。':'工作台。')}</p>
       <a href={draft?loginURL('/studio/'):loginURL()} target={draft?'_blank':'_self'} rel="noopener">重新登录</a>
     </div>
   </div>
 </dialog>;
}
const root=createRoot(document.getElementById('root'));
function renderSession(lock){
  root.render(<>{(!lock||lock.draft)&&<App/>}{lock&&<SessionExpired draft={lock.draft}/>}</>);
}
if(documentId) root.render(<DocumentOpening/>);
startSession(renderSession).then(ready=>{
  if(ready){startMeta();renderSession(null)}
}).catch(()=>root.render(<DocumentOpening error="暂时无法验证即应登录，请稍后重试"/>));
