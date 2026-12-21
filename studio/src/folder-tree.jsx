import React,{useState,useRef,useEffect} from 'react';
import {BookOpen,ChevronRight,Ellipsis,Files,FilePlus2,Folder,FolderOpen,FolderPlus,FolderInput,LockKeyhole,Plus,Pencil,Trash2,UserRound,Users,UserRoundCog,Link2,UserPlus,ShieldCheck,Check,Search,TriangleAlert,X,Loader2} from 'lucide-react';
import {Popup,Action,MenuSeparator,Dropdown} from './ui';
import {knowledgeAPI} from './knowledge-api';
import {loginURL} from './session';
import {copyText} from './utils';
import './folder-tree.css';

export function FolderTree({nodes,node,choose,trail,dialog,createDoc,busy,notify,menu,setMenu}){
 const [expanded,setExpanded]=useState({});
 const anchor=useRef(null);
 const selected=menu?.item;
 const children=new Map(),known=new Set(nodes.map(n=>n.id));
 for(const n of nodes){
   const key=known.has(n.parent)?n.parent:null;
   if(!children.has(key))children.set(key,[]);
   children.get(key).push(n);
 }
 const roots=children.get(null)||[];
 const ancestors=trail(node).map(n=>n.id).join(',');
 useEffect(()=>{if(ancestors)setExpanded(prev=>({...prev,...Object.fromEntries(ancestors.split(',').map(id=>[id,true]))}))},[ancestors]);
 if(menu)anchor.current={getBoundingClientRect:()=>new DOMRect(menu.x,menu.y,1,1)};
 const show=(e,item)=>{
   e.preventDefault();
   const rect=e.currentTarget.getBoundingClientRect();
   setMenu({item,x:e.clientX||rect.right,y:e.clientY||rect.bottom});
 };
 const row=(n,depth=0)=>{
   const list=children.get(n.id)||[],personal=n.id==='default',open=expanded[n.id]??(!depth&&!personal);
   const Icon=personal?Files:n.parent?(open&&list.length?FolderOpen:Folder):BookOpen;
   const toggle=()=>setExpanded(prev=>({...prev,[n.id]:!open}));
   const select=()=>{
     if(node===n.id&&list.length>0){toggle();return;}
     choose(n.id);
     if(list.length>0)setExpanded(prev=>({...prev,[n.id]:true}));
   };
   return <React.Fragment key={n.id}>
    <div className="knowledge-row branch" data-personal={personal||undefined} data-active={selected?.id===n.id} style={depth?{paddingLeft:Math.min(depth,5)*16}:undefined} onContextMenu={e=>show(e,n)} onClick={e=>{if(!e.target.closest('button'))select()}}>
     <button className="knowledge-link" title={n.name} aria-current={node===n.id?'page':undefined} onClick={select}><Icon size={16}/><span>{n.name}</span>{n.restricted&&<LockKeyhole size={12} aria-label="已限制继承"/>}</button>
     {list.length>0&&<button className="fold" aria-expanded={open} aria-label={(open?'折叠':'展开')+n.name} onClick={toggle}><span className="fold-glyph"><ChevronRight size={14}/></span></button>}
     <button className="knowledge-more" aria-label={'管理'+n.name} disabled={busy} onClick={e=>show(e,n)}><Ellipsis size={16}/></button>
    </div>
    {open&&list.map(item=>row(item,depth+1))}
   </React.Fragment>;
 };
 const manage=manage=>dialog({manage,knowledge:selected});
 const admin=['owner','admin'].includes(selected?.role)&&!selected.space&&selected.id!=='default';
 const lifecycle=admin&&(selected.role==='owner'||!!selected.parent);
 const legacy=selected?.role==='legacy'&&!selected.parent&&selected.id!=='default';
 return <>
 {roots.filter(n=>n.id==='default').map(n=>row(n))}
 <div className="knowledge-nav-heading"><span className="knowledge-nav-label">知识库</span><button className="knowledge-add" aria-label="新建知识库" title="新建知识库" disabled={!nodes.length} onClick={()=>dialog({parent:null})}><Plus size={16}/></button></div>
 {roots.filter(n=>n.id!=='default').map(n=>row(n))}
 {selected&&<Popup open onOpenChange={v=>{if(!v)setMenu(null)}} anchorRef={anchor} sideOffset={3} className="workspace-menu knowledge-actions branch-menu" trigger={<button hidden style={{display:'none'}}/>}>
 {selected.role!=='viewer'&&<>
 <Action onClick={()=>createDoc(selected.id)}><FilePlus2/>新建文档</Action>
 <Action onClick={()=>dialog({parent:selected.id})}><FolderPlus/>新建子目录</Action>
 {selected.id!=='default'&&<MenuSeparator/>}</>}
 {selected.id!=='default'&&<Action onClick={async()=>{if(await copyText(location.origin+'/studio/?knowledge='+selected.id))notify('已复制链接，访问权限不变');else notify('无法复制，请检查剪贴板权限')}}><Link2/>复制链接</Action>}
 {admin&&<Action onClick={()=>manage('permissions')}><ShieldCheck/>分享与权限</Action>}
 {(admin||legacy)&&<><MenuSeparator/><Action onClick={()=>manage('rename')}><Pencil/>重命名</Action>
 {lifecycle&&<><Action onClick={()=>manage('relocate')}><FolderInput/>移动到</Action>
 {(!selected.library||!selected.parent)&&<Action onClick={()=>manage('transfer')}><UserRoundCog/>转移所有权</Action>}</>}
 {(legacy||lifecycle)&&<><MenuSeparator/><Action danger onClick={()=>manage('delete')}><Trash2/>删除</Action></>}</>}
 </Popup>}
 </>;
}

export function FolderSettings({dialog,nodes,trail,onClose,onChange}){
 const ref=useRef(null),n=dialog.knowledge,move=dialog.manage==='relocate',transfer=dialog.manage==='transfer';
 const [data,setData]=useState(null),[error,fail]=useState(''),[busy,setBusy]=useState(false),[query,search]=useState(''),[target,pick]=useState(''),[role,setRole]=useState('viewer');
 const [adding,setAdding]=useState(false);
 const resetPicker=()=>{setAdding(false);pick('');search('');setRole('viewer');fail('')};
 const load=()=>knowledgeAPI({action:'permissions',node:n.id}).then(setData);
 useEffect(()=>{ref.current.showModal();if(!move)load().catch(e=>fail(e.message))},[]);
 async function save(update){
   setBusy(true);fail('');
   try{
    await knowledgeAPI({...update,node:n.id});
    onChange();
    if(move||transfer){onClose();return}
    resetPicker();await load();
   }catch(e){fail(e.message)}finally{setBusy(false)}
 }
 const grants=data?.grants||[];
 const options=Object.entries(data?.people||{}).filter(([id,p])=>(transfer?p.type==='user':!grants.some(g=>g.id===id))&&p.name?.includes(query.trim()));
 const grant=(principal,role)=>save({action:'grant',principal,role});
 const roles=[['viewer','可查看'],['editor','可编辑']];
 const choices=id=>data?.canAppoint&&id&&!id.startsWith('group:')?[...roles,['admin','管理员']]:roles;
 const selectProps={container:ref,menuClassName:'workspace-menu',disabled:busy};
 const path=trail(n.id).map(x=>x.name).join(' / ');
 const destination=nodes.find(x=>x.id===target);
 const outOfLibrary=n.library&&destination&&!destination.library;
 const title=move?'移动到':transfer?'转移所有权':adding?'添加成员':'分享与权限';
 const cancel=<button className="dialog-cancel" disabled={busy} onClick={onClose}>取消</button>;
 return <dialog ref={ref} className="workspace-menu knowledge-dialog folder-settings" aria-labelledby="folder-heading" onCancel={e=>{e.preventDefault();if(!busy)(adding?resetPicker:onClose)()}}>
   <button className="dialog-close" disabled={busy} aria-label="关闭" onClick={onClose}><X size={17}/></button>
   <h2 id="folder-heading">{title}</h2>
   <p className="folder-path" title={path}>{n.parent?<Folder size={15}/>:<BookOpen size={15}/>}<span dir="auto">{path}</span></p>
   {error&&<p role="alert">{error}</p>}
   {move?<section className="knowledge-target">
     <label htmlFor="folder-destination">目标位置</label>
     <Dropdown {...selectProps} id="folder-destination" label="目标位置" value={target} onChange={pick}
       options={[["","选择目标位置"],...(n.parent?[["root","提升为独立知识库"]]:[]),
         ...nodes.filter(x=>!x.space&&x.role!=='viewer'&&x.role!=='legacy'&&x.id!==n.parent&&!trail(x.id).includes(n))
           .map(x=>[x.id,trail(x.id).map(a=>a.name).join(' / ')])]}/>
     <p>{!n.parent?'移动后，知识库将变为普通目录，并移除管理员身份。':''}{target==='root'?'你将成为新知识库的所有者。':outOfLibrary?'移出知识库后，此目录及其内容将归你所有。':destination?.library?'此目录及其内容将由目标知识库统一管理。':'移动后，继承权限将按新位置计算。'}</p>
   </section>:data?<>
     {!transfer&&!adding?<AccessList {...{data,n,grant,choices,selectProps,busy,save}} invite={()=>setAdding(true)}/>:<>
     {data.unavailable&&<p>部分通讯录暂不可用，请稍后重试或<a href={loginURL('/studio/')} target="_blank" rel="noopener">重新授权</a>。</p>}
     <label className="folder-search">{transfer?'新所有者':'添加协作者'}
       <span><Search size={16}/><input type="search" disabled={busy} placeholder={transfer?'搜索成员':'搜索成员或群聊'} value={query} onChange={e=>{search(e.target.value);pick('');setRole('viewer')}}/></span>
     </label>
     <div className="folder-options">
       {options.map(([id,p])=><button key={id} disabled={busy} aria-pressed={id===target} onClick={()=>{pick(id);if(role==="admin")setRole("viewer")}}>
         <MemberIcon name={p.name} group={p.type==='group'}/><span className="member-name">{p.name}</span>
         <span className="member-tick" aria-hidden="true">{id===target&&<Check size={13} strokeWidth={3}/>}</span>
       </button>)}
       {!options.length&&<p>{query?'未找到匹配的成员'+(transfer?'':'或群聊'):'暂无可选成员'+(transfer?'':'或群聊')}</p>}
     </div>
     {transfer?<p className="transfer-note"><TriangleAlert size={16}/><span>{n.parent?'仅转移当前目录，子目录和文件的所有者不变。':'新所有者将接管整个知识库，包括受限目录和文档。'}转移后，你可能失去访问权限。</span></p>:<>
       <div className="folder-control">成员权限
         <Dropdown {...selectProps} label="新增权限" value={role} options={choices(target)} onChange={setRole}/>
       </div>
       {role==='editor'&&<p className="permission-note">可编辑成员也可以删除权限范围内的文档。</p>}
       {role==='admin'&&<p className="permission-note">管理员可以管理整个知识库，包括受限目录和文档。</p>}
       <div className="dialog-footer">
         <button className="dialog-cancel" disabled={busy} onClick={resetPicker}>取消</button>
         <button className="newbtn" disabled={busy||!target} onClick={()=>grant(target,role)}>确认添加</button>
       </div>
     </>}
     </>}
   </>:!error&&<div className="folder-loading" role="status"><Loader2 size={18}/>正在加载成员…</div>}
   {(move||transfer)&&<div className="dialog-footer">{cancel}
     <button className="newbtn" disabled={busy||!target} onClick={()=>save(transfer?{action:'transfer',principal:target}:{action:'relocate',promote:target==='root',parent:target==='root'?null:target})}>
       {busy?'处理中…':transfer?'确认转移':'确认移动'}
     </button>
   </div>}
 </dialog>
}

function MemberIcon({name,group}){
 return <span className="member-icon" aria-hidden="true">{group?<Users size={16}/>:name?Array.from(name)[0]:<UserRound size={15}/>}</span>
}

function AccessList({data,n,grant,choices,selectProps,busy,save,invite}){
 const [appoint,setAppoint]=useState(null);
 const members=new Map([[data.owner.id,{...data.owner,role:'owner'}]]);
 for(const g of data.grants)members.set(g.id,g);
 for(const g of data.inherited){
   if(!members.has(g.id))members.set(g.id,{...g,role:null});
   const member=members.get(g.id);
   members.set(g.id,{...member,sources:[...(member.sources||[]),g]});
 }
 const labels={owner:data.library&&n.parent?'知识库所有者':'所有者',admin:'管理员',editor:'可编辑',viewer:'可查看'};
 const canInherit=n.parent&&n.parent!=='default';
 return <>
   {appoint&&<>
     <p>将「{appoint.name}」设为管理员？</p>
     <p className="permission-note">该成员将能管理整个知识库，包括受限目录和文档。</p>
     <div className="dialog-footer"><button className="dialog-cancel" disabled={busy} onClick={()=>setAppoint(null)}>取消</button>
       <button className="newbtn" disabled={busy} onClick={()=>{grant(appoint.id,'admin');setAppoint(null)}}>确认设置</button></div>
   </>}
   {!appoint&&<>
   {data.library&&n.parent&&n.creator&&<p className="access-hint">创建人 · {n.creator}</p>}
   {canInherit&&<div className="folder-control">访问范围
     <Dropdown {...selectProps} label="访问范围" value={data.restricted?'restricted':'inherit'}
       options={[["inherit","继承上级权限"],["restricted","仅指定成员"]]} onChange={mode=>save({action:'inherit',mode})}/>
   </div>}
   {canInherit&&data.library&&data.restricted&&<p className="access-hint">知识库所有者和管理员仍可管理此目录。</p>}
   <div className="folder-control access-heading"><strong>成员与群聊 · {members.size}</strong>
     <button className="newbtn" disabled={busy} onClick={invite}><UserPlus size={15}/>添加成员</button>
   </div>
   <div className="access-members">
   {[...members.values()].map(g=>{
     const inherited=g.sources?.some(s=>s.role==='editor')?'editor':g.sources?.length?'viewer':null;
     const fixed=!g.role||g.role==='owner'||(g.role==='admin'&&!data.canAppoint);
     return <div className="folder-control" key={g.id}>
       <MemberIcon name={g.name} group={g.id.startsWith('group:')}/>
       <div className="member-name">{g.name||'未命名成员'}
         {g.sources&&<details><summary>{g.role==='viewer'&&inherited==='editor'?'上级已授予编辑权限':'来自上级'}</summary>
           {g.sources.map((s,i)=><small key={i}>{s.source} · {labels[s.role]}</small>)}
         </details>}
       </div>
       {fixed?<span className="folder-role">{labels[g.role||inherited]}</span>:
         <Dropdown {...selectProps} label={g.name+'的权限'} value={g.role} onChange={role=>role==='admin'?setAppoint(g):grant(g.id,role)}
           options={[...choices(g.id).filter(([key])=>g.available||key===g.role),['none',inherited?'恢复继承':'移除']]}/>}
     </div>
   })}
   </div>
   </>}
 </>
}
