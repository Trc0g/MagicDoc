import React,{useState} from 'react';
import {Home,Star,Share,Link as LinkIcon,Plus,MoreVertical,Folder,Info,ExternalLink} from 'lucide-react';
import {Action,Popup,Tool} from './ui';
import {meta,update} from './files';
import './editor-header.css';
import './title-layout.css';

export function DocumentHeader({name,fileKey=name,leftTitle=false,status,state,notify,extra,standalone,menuOpen,onMenuChange,children}){
 const [star,setStar]=useState(()=>!!meta()[fileKey]?.star);
 const share=async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机文档链接')}catch{notify('请复制地址栏中的文档链接')}};
 const title=<h1 title={name}>{name.replace(/\.[^.]+$/,'')}</h1>;
 return <header className={'doc-mast '+(leftTitle?'sheet-title-row':'center-title-row')}>
    <div className="doc-name title-start">
      <a className="tool" aria-label="返回工作台" title="返回工作台" href="/studio/"><Home size={16}/></a>
      {leftTitle&&title}
      <Tool label="星标" icon={Star} active={star} aria-pressed={star} onClick={()=>{update(fileKey,{star:!star});setStar(!star)}}/>
      {status&&<span className="doc-sync" data-state={state} role="status" title={status}>{status}</span>}
    </div>
    {!leftTitle&&title}
    <div className="doc-actions title-end">
      <Popup align="end" trigger={<button className="doc-share" aria-label="分享"><Share size={14}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup>
      {extra}
      <Popup align="end" open={menuOpen} onOpenChange={onMenuChange} className="doc-title-menu" trigger={<button className="tool" aria-label="文档操作" title="文档操作"><MoreVertical size={16}/></button>}>
        {children}
        <Action onClick={()=>location.assign('/studio/')}><Home/>返回工作台</Action>
        <Action onClick={()=>location.assign('/studio/?view=云盘')}><Folder/>打开云盘</Action>
        {standalone&&<Action onClick={()=>window.open(standalone,'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>}
        <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action>
      </Popup>
      <a className="tool doc-create" aria-label="新建文件" title="新建文件" href="/studio/?new=1"><Plus size={17}/></a>
    </div>
 </header>;
}
