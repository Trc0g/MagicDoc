import {guest,account} from './session';
import {MemberShare} from './sharing';
import {SharePopover} from './share-dialog';
import React,{useState,useSyncExternalStore} from 'react';
import {Search,Home,Share as ShareIcon,MoreVertical,Star,Download,Printer,ChevronRight} from 'lucide-react';
import {Action,Popup,Tool} from './ui';
import {meta,subscribeFileMeta,update} from './files';
import {formatTimestamp} from './utils';
import './editor-header.css';
import './title-layout.css';

export function OnlinePeople({people}) {
 if (people.length < 2) return null;
 return <span className="doc-presence peer-faces" aria-label={people.map(p=>p.name).join('、')}>
   {people.slice(0,4).map(p=><span key={p.id} title={p.name}
     style={{'--peer':'hsl('+parseInt(p.id.slice(0,4),16)%360+' 54% 42%)'}}>
     {p.avatar?<img src={p.avatar} alt={p.name} referrerPolicy="no-referrer"/>:Array.from(p.name)[0]}
   </span>)}
   {people.length} 人在线
 </span>;
}

export function DocumentHeader({beforeHome,fileKey,name,displayName=name,word=false,sheet=false,onRename,renameLimit=160,onFind,onMenuEscape,findTitle='查找',findActive=false,leftTitle=false,status,state,updatedAt,downloads,onPrint,notify,presence,extra,menuOpen,onMenuChange,children}){
 async function home(event){
   if(!beforeHome||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   event.preventDefault();
   if(await beforeHome())location.assign('/studio/');
   else notify('修改尚未保存，请先保留当前内容');
 }
 const Share=account?MemberShare:SharePopover;
 const starred=useSyncExternalStore(subscribeFileMeta,()=>!!meta()[fileKey]?.star);
 async function toggleFavorite(){
   const star=!meta()[fileKey]?.star;
   try{await update(fileKey,{star});notify(star?'已添加收藏':'已取消收藏')}
   catch {notify('无法保存收藏状态')}
 }
 const [draft,setDraft]=useState(''),[editing,setEditing]=useState(false),[original,setOriginal]=useState('');
 const [renaming,setRenaming]=useState(false);
 const [localMenuOpen,setLocalMenuOpen]=useState(false);
 const changeMenu=onMenuChange??setLocalMenuOpen;
 function changeEditing(open){
   if(renaming)return;
   setEditing(open);
   if(open){setOriginal(displayName);setDraft(displayName)}
 }
 async function submitRename(e){
   e.preventDefault();
   if(!onRename||renaming)return;
   setRenaming(true);
   try{if(await onRename(draft,original)!==false)setEditing(false)}
   finally{setRenaming(false)}
 }
 const modified=updatedAt==null?null:new Date(updatedAt);
 const title=<h1 title={name}>{displayName}</h1>;
 const editableTitle=<Popup onEscapeKeyDown={onMenuEscape} open={editing} onOpenChange={changeEditing} className="word-popover word-rename"
   trigger={<button type="button" className="word-name" aria-label="编辑文档标题" title={onRename?'点击修改标题':name}
     disabled={!onRename}><span>{displayName}</span></button>}>
   <form onSubmit={submitRename}>
     <input aria-label="新标题" value={draft} maxLength={renameLimit} autoFocus readOnly={renaming} onFocus={e=>e.target.select()} onChange={e=>setDraft(e.target.value)}/>
     <button type="submit" disabled={renaming}>确定</button>
   </form>
 </Popup>;
 return <header className={'doc-mast '+(word?'word-mast ':'')+(sheet?'workbook-mast ':'')+(leftTitle?'sheet-title-row':'center-title-row')}>
    <div className="doc-name title-start">
      <a className="tool" aria-label="返回工作台" title="返回工作台" href="/studio/" onClick={home}><Home size={16}/></a>
      {leftTitle&&(onRename||word?editableTitle:title)}
      {modified&&<time className="doc-modified" dateTime={modified.toISOString()} title={'最近修改于 '+modified.toLocaleString('zh-CN')}><span>修改于 </span>{formatTimestamp(modified)}</time>}
      {status&&<span className="doc-sync" data-state={state} role="status" title={status}>{status}</span>}
    </div>
    {!leftTitle&&title}
    <div className="doc-actions title-end">
      {presence}
      {!guest&&<Share onEscapeKeyDown={onMenuEscape} fileKey={fileKey} title={displayName} notify={notify} trigger={<button type="button" className="doc-share" aria-label="分享"><ShareIcon size={14}/>分享</button>}/>}
      {extra}
      {(!guest||!!downloads?.length||!!onPrint)&&<Popup onEscapeKeyDown={onMenuEscape} align="end" open={menuOpen??localMenuOpen} onOpenChange={changeMenu} className={word?"doc-title-menu word-popover":"doc-title-menu"} trigger={<button className="tool" aria-label="文档操作" title="文档操作"><MoreVertical size={16}/></button>}>
        {(downloads?.length>0||onPrint)&&<section>
          {downloads?.length===1&&<Action onClick={downloads[0].run}><Download/>{downloads[0].label}</Action>}
          {downloads?.length>1&&<Popup side="left" className="doc-download-menu" trigger={<button type="button" className="action"><Download/>下载到本地<ChevronRight/></button>}>
            {downloads.map(({id,label,run})=><Action key={id??label} onClick={()=>{changeMenu(false);run()}}>{label}</Action>)}
          </Popup>}
          {onPrint&&<Action onClick={onPrint}><Printer/>打印</Action>}
        </section>}
        {children}
        {!guest&&<Action onClick={toggleFavorite}><Star/>{starred?'取消收藏':'添加收藏'}</Action>}
      </Popup>}
      {word&&onFind&&<Tool label="查找" title={findTitle} icon={Search} active={findActive} aria-pressed={findActive||undefined} onClick={onFind}/>}
    </div>
 </header>;
}
