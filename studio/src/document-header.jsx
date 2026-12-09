import {ShareDialog} from './share-dialog';
import React,{useState,useSyncExternalStore} from 'react';
import {Search,Home,Share,MoreVertical,Star,ExternalLink,Download,Printer,ChevronRight,Pencil} from 'lucide-react';
import {Action,Popup,Tool} from './ui';
import {meta,subscribeFileMeta,update} from './files';
import './editor-header.css';
import './title-layout.css';

function formatModified(date){
 const pad=n=>String(n).padStart(2,'0');
 const md=`${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
 return date.getFullYear()===new Date().getFullYear()?md:`${date.getFullYear()}-${md}`;
}

export function DocumentHeader({fileKey,name,displayName=name,word=false,sheet=false,details,onRename,renameLimit=160,onIcon,iconOpen,setIconOpen,onFind,leftTitle=false,status,state,updatedAt,downloads,onPrint,notify,extra,standalone,menuOpen,onMenuChange,children}){
 const [shareOpen,setShareOpen]=useState(false);
 const starred=useSyncExternalStore(subscribeFileMeta,()=>!!meta()[fileKey]?.star);
 function toggleFavorite(){
   const star=!meta()[fileKey]?.star;
   try{update(fileKey,{star});notify(star?'已添加收藏':'已取消收藏')}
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
 const editableTitle=<Popup open={editing} onOpenChange={changeEditing} className="word-popover word-rename"
   trigger={<button type="button" className="word-name" aria-label="编辑文档标题" title={onRename?'双击修改标题':name}
     disabled={!onRename} onClick={e=>{if(e.detail>0&&e.nativeEvent.pointerType!=='touch')e.preventDefault()}}
     onDoubleClick={()=>changeEditing(true)}><span>{details?.icon} {displayName}</span>{onRename&&<Pencil className="word-rename-cue" size={13} aria-hidden="true"/>}</button>}>
   <form onSubmit={submitRename}>
     {onIcon&&<button className="rename-icon" type="button" aria-label="选择标题图标" onClick={()=>{setEditing(false);setIconOpen(true)}}>{details?.icon||'☺'}</button>}
     <input aria-label="新标题" value={draft} maxLength={renameLimit} autoFocus readOnly={renaming} onFocus={e=>e.target.select()} onChange={e=>setDraft(e.target.value)}/>
     <button type="submit" disabled={renaming}>确定</button>
   </form>
 </Popup>;
 return <header className={'doc-mast '+(word?'word-mast ':'')+(sheet?'workbook-mast ':'')+(leftTitle?'sheet-title-row':'center-title-row')}>
    <div className="doc-name title-start">
      <a className="tool" aria-label="返回工作台" title="返回工作台" href="/studio/"><Home size={16}/></a>
      {leftTitle&&(onRename||word?editableTitle:title)}
      {onIcon&&<Popup open={iconOpen} onOpenChange={setIconOpen} className="word-popover word-icons" trigger={<span className="icon-anchor"/>}>
        <h4>文档图标</h4><div>{['📄','📝','📌','📚','💡','🎯','📊','🗓️','✅','⭐','📁','📋'].map(icon=><Action key={icon} onClick={()=>onIcon(icon)}>{icon}</Action>)}</div>
        {details?.icon&&<Action onClick={()=>onIcon('')}>移除图标</Action>}
      </Popup>}
      {modified&&<time className="doc-modified" dateTime={modified.toISOString()} title={'最近修改于 '+modified.toLocaleString('zh-CN')}><span>修改于 </span>{formatModified(modified)}</time>}
      {status&&<span className="doc-sync" data-state={state} role="status" title={status}>{status}</span>}
    </div>
    {!leftTitle&&title}
    <div className="doc-actions title-end">
      <button type="button" className="doc-share" aria-label="分享" onClick={()=>setShareOpen(true)}><Share size={14}/>分享</button>
      <ShareDialog open={shareOpen} onOpenChange={setShareOpen} title={displayName} notify={notify}/>
      {extra}
      <Popup align="end" open={menuOpen??localMenuOpen} onOpenChange={changeMenu} className={word?"doc-title-menu word-popover":"doc-title-menu"} trigger={<button className="tool" aria-label="文档操作" title="文档操作"><MoreVertical size={16}/></button>}>
        {(downloads?.length>0||onPrint)&&<section>
          {downloads?.length===1&&<Action onClick={downloads[0].run}><Download/>{downloads[0].label}</Action>}
          {downloads?.length>1&&<Popup side="left" className="doc-download-menu" trigger={<button type="button" className="action"><Download/>下载到本地<ChevronRight/></button>}>
            {downloads.map(({id,label,run})=><Action key={id??label} onClick={()=>{changeMenu(false);run()}}>{label}</Action>)}
          </Popup>}
          {onPrint&&<Action onClick={onPrint}><Printer/>打印</Action>}
        </section>}
        {children}
        {!word&&standalone&&<Action onClick={()=>window.open(standalone,'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>}
        <Action onClick={toggleFavorite}><Star/>{starred?'取消收藏':'添加收藏'}</Action>
      </Popup>
      {word&&<Tool label="查找" icon={Search} disabled={!onFind} onClick={onFind}/>}
    </div>
 </header>;
}
