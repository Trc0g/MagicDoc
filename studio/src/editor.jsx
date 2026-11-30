import React,{useEffect,useState} from 'react';
import {Home,Plus,Star,Share2,Menu,PanelTop,Link as LinkIcon,Info,ExternalLink} from 'lucide-react';
import {Action,Popup,Tool,PRODUCT_NAME} from './ui';
import {nativeURL,meta,update} from './files';

// The workspace owns navigation and file identity. All editor commands,
// selections and layout live inside the compiled web-apps frontend.
export function Editor({name,notify}){
 const [star,setStar]=useState(!!meta()[name]?.star);
 useEffect(()=>{document.title=name+' · '+PRODUCT_NAME;update(name,{opened:Date.now()})},[name]);
 const share=async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机文档链接')}catch{notify('请复制地址栏中的文档链接')}};
 const toggle=()=>{const classic=localStorage.getItem('magicdoc.layout')==='classic';
   localStorage.setItem('magicdoc.layout',classic?'compact':'classic');
   notify(`下次打开时使用${classic?'紧凑':'完整'}工具栏`);
 };
 return <main className="edit-page">
  <header className="doc-head"><a className="tool" href="/studio/" aria-label="工作台"><Home size={17}/></a><a className="tool" href="/studio/?new=1" aria-label="新建"><Plus size={18}/></a><i className="sep"/>
   <strong title={name}>{name.replace(/\.[^.]+$/,'')}</strong><Tool label="星标" icon={Star} active={star} onClick={()=>{update(name,{star:!star});setStar(!star)}}/>
   <div className="grow"/><Popup align="end" trigger={<button className="tool" aria-label="文档操作"><Menu size={18}/></button>}>
   <Action onClick={toggle}><PanelTop/>切换默认工具栏（下次打开）</Action>
   <Action onClick={()=>window.open(nativeURL(name),'_blank','noopener')}><ExternalLink/>单独打开编辑器</Action>
   <Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></Popup>
   <Popup align="end" trigger={<button className="sharebtn"><Share2 size={13}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup><span className="avatar tiny">即</span>
  </header>
  <div className="editor-host"><iframe title="Office 编辑器" src={nativeURL(name)}/></div>
 </main>
}
