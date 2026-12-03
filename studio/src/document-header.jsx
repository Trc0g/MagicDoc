import {AppearancePicker} from './appearance';
import React,{useRef,useState} from 'react';
import {ChevronDown,Search,Home,Star,Share,Link as LinkIcon,Plus,MoreVertical,Folder,Info,ExternalLink} from 'lucide-react';
import {Action,Popup,Tool} from './ui';
import {meta,update} from './files';
import './editor-header.css';
import './title-layout.css';

export function DocumentHeader({name,fileKey=name,word=false,sheet=false,details,onRename,onIcon,iconOpen,setIconOpen,onFind,leftTitle=false,status,state,notify,extra,standalone,menuOpen,onMenuChange,children}){
 const [star,setStar]=useState(()=>!!meta()[fileKey]?.star);
 const linkInput=useRef(null);
 const share=async()=>{
   try{await navigator.clipboard.writeText(location.href);notify('已复制文档链接')}
   catch{
     linkInput.current?.focus();linkInput.current?.select();
     notify(document.execCommand('copy')?'已复制文档链接':'请复制选中的链接');
   }
 };
 const [draft,setDraft]=useState(''),[editing,setEditing]=useState(false),[original,setOriginal]=useState('');
 const displayName=details?.title||name.replace(/\.[^.]+$/,'');
 const title=<h1 title={name}>{displayName}</h1>;
 return <header className={'doc-mast '+(word?'word-mast ':'')+(sheet?'workbook-mast ':'')+(leftTitle?'sheet-title-row':'center-title-row')}>
    <div className="doc-name title-start">
      <a className="tool" aria-label="返回工作台" title="返回工作台" href="/studio/"><Home size={16}/></a>
      {word?<><Popup open={editing} onOpenChange={open=>{setEditing(open);if(open){setOriginal(displayName);setDraft(displayName)}}} className="word-popover word-rename"
        trigger={<button className="word-name" aria-label="编辑文档标题" disabled={!onRename}><span>{details?.icon} {displayName}</span></button>}>
        <form onSubmit={e=>{e.preventDefault();if(onRename){onRename(draft,original);setEditing(false)}}}>
          <button className="rename-icon" type="button" aria-label="选择标题图标" onClick={()=>{setEditing(false);setIconOpen(true)}}>{details?.icon||'☺'}</button>
          <input aria-label="新标题" value={draft} maxLength={160} autoFocus onFocus={e=>e.target.select()} onChange={e=>setDraft(e.target.value)}/><button type="submit">确定</button>
        </form>
      </Popup><Popup open={iconOpen} onOpenChange={setIconOpen} className="word-popover word-icons" trigger={<span className="icon-anchor"/>}>
        <h4>文档图标</h4><div>{['📄','📝','📌','📚','💡','🎯','📊','🗓️','✅','⭐','📁','📋'].map(icon=><Action key={icon} onClick={()=>onIcon?.(icon)}>{icon}</Action>)}</div>
        {details?.icon&&<Action onClick={()=>onIcon?.('')}>移除图标</Action>}
      </Popup><Popup className="word-popover word-location" trigger={<button className="tool" aria-label="文档信息" title="文档位置"><ChevronDown size={13}/></button>}>
        <strong>{displayName}</strong><Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>即应文档 / 我的云盘</Action>
        {status&&<small>{status}</small>}
      </Popup></>:leftTitle&&title}
      {sheet&&<Popup className="word-popover word-location" trigger={<button className="tool" aria-label="工作簿位置"><ChevronDown size={14}/></button>}>
        <strong>{displayName}</strong><Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>即应文档 / 我的云盘</Action>
      </Popup>}
      <Tool label="星标"  icon={Star} active={star} aria-pressed={star} onClick={()=>{update(fileKey,{star:!star});setStar(!star)}}/>
      {!word&&!sheet&&status&&<span className="doc-sync" data-state={state} role="status" title={status}>{status}</span>}
    </div>
    {!leftTitle&&title}
    <div className="doc-actions title-end">
      {(word||sheet)&&status&&<span className="doc-sync" data-state={state} role="status">{sheet&&state==='ready'&&<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 18a5 5 0 0 1 0-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8z"/><path d="m9 12 2 2 4-4"/></svg>} {status}</span>}
      <Popup align="end" trigger={<button className="doc-share" aria-label="分享"><Share size={14}/>分享</button>}><h4>分享文档</h4><input className="doc-share-link" ref={linkInput} aria-label="文档链接" value={location.href} readOnly onFocus={e=>e.target.select()}/><button className="action" onClick={share}><LinkIcon/>复制文档链接</button></Popup>
      <AppearancePicker/>{extra}
      <Popup align="end" open={menuOpen} onOpenChange={onMenuChange} className={word?"doc-title-menu word-popover":"doc-title-menu"} trigger={<button className="tool" aria-label="文档操作" title="文档操作"><MoreVertical size={16}/></button>}>
        {children}
        {!word&&<><Action onClick={()=>location.assign('/studio/')}><Home/>返回工作台</Action>
        <Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>打开云盘</Action>
        {standalone&&<Action onClick={()=>window.open(standalone,'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>}
        <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></>}
      </Popup>
      {word&&<Tool label="查找" icon={Search} disabled={!onFind} onClick={onFind}/>}
      <a className="tool doc-create" aria-label="新建文件" title="新建文件" target="_blank" rel="noopener" href="/studio/?new=1"><Plus size={17}/></a>
    </div>
 </header>;
}
