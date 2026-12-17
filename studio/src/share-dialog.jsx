import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Check,Link as LinkIcon,Loader2,Search,Send,Users,X} from 'lucide-react';
import {Popup} from './ui';
import {loadShareTargets,sendDocumentCard} from './im-bridge';
import './share-dialog.css';

const filterTabs = [['all','全部'],['direct','用户'],['group','群聊']];

function initialOf(name){
  return Array.from((name||'').trim())[0]?.toUpperCase() || '?';
}

function typeLabel(type){
  if(type==='group')return '群聊';
  if(type==='app')return 'Agent';
  return '用户';
}

function canonicalShareURL(){
  const url=new URL(location.href);
  url.searchParams.delete('mode');
  return url.href;
}

export async function copyText(text){
  if(navigator.clipboard?.writeText){
    try{await navigator.clipboard.writeText(text);return true}catch{}
  }
  try{
    const area=document.createElement('textarea');
    area.value=text;
    area.setAttribute('readonly','');
    area.style.cssText='position:fixed;opacity:0;pointer-events:none;left:-9999px';
    document.body.appendChild(area);
    area.select();
    const ok=document.execCommand('copy');
    area.remove();
    return ok;
  }catch{return false}
}

export function SharePopover({trigger,title,notify,fileKey}){
  const fallbackInput=useRef(null),copiedTimer=useRef(null);
  const [open,setOpen]=useState(false);
  const [targets,setTargets]=useState([]),[mode,setMode]=useState('loading'),[notice,setNotice]=useState('');
  const [query,setQuery]=useState(''),[tab,setTab]=useState('all');
  const [selectedIds,setSelectedIds]=useState([]);
  const [sending,setSending]=useState(false),[copied,setCopied]=useState(false),[showFallback,setShowFallback]=useState(false);

  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    setMode('loading');setNotice('');setQuery('');setTab('all');setSelectedIds([]);setShowFallback(false);setCopied(false);
    loadShareTargets(ctrl.signal)
      .then(res=>{if(!ctrl.signal.aborted){setMode(res.mode);setTargets(res.targets);setNotice(res.message||'')}})
      .catch(err=>{if(!ctrl.signal.aborted){setMode('error');setTargets([]);setNotice(err?.message||'加载用户和群聊失败')}});
    return ()=>ctrl.abort();
  },[open,fileKey]);

  useEffect(()=>()=>clearTimeout(copiedTimer.current),[]);

  function handleOpenChange(next){
    if(!next&&sending)return;
    setOpen(next);
  }

  function toggleTarget(id){
    if(sending)return;
    setSelectedIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
  }

  const visible=useMemo(()=>{
    const kw=query.trim().toLowerCase();
    return targets.filter(item=>{
      if(tab==='direct'&&item.type==='group')return false;
      if(tab==='group'&&item.type!=='group')return false;
      return !kw || item.name.toLowerCase().includes(kw);
    });
  },[targets,tab,query]);

  const selectedTargets=useMemo(()=>
    selectedIds.map(id=>targets.find(t=>t.id===id)).filter(Boolean),
    [selectedIds,targets]
  );

  async function handleCopyLink(){
    const shareURL=canonicalShareURL();
    const ok=await copyText(shareURL);
    if(ok){
      setCopied(true);setShowFallback(false);
      clearTimeout(copiedTimer.current);
      copiedTimer.current=setTimeout(()=>setCopied(false),1800);
      notify('已复制链接','success');
    }else{
      setShowFallback(true);
      requestAnimationFrame(()=>{fallbackInput.current?.focus();fallbackInput.current?.select()});
      notify('请复制选中的链接','warning');
    }
  }

  async function handleSubmit(e){
    e.preventDefault();
    if(!selectedTargets.length||sending)return;
    const shareURL=canonicalShareURL();
    if(mode==='preview'){
      const ok=await copyText(shareURL);
      const names=selectedTargets.map(t=>t.name).join('、');
      notify(ok?`当前未连接即应 IM，已复制链接（目标：${names}）`:`当前未连接即应 IM，请点击「复制链接」分享给 ${names}`,'info');
      setOpen(false);
      return;
    }
    setSending(true);
    try{
      const {sent,failed}=await sendDocumentCard(selectedTargets,{
        title:title||'无标题文档',
        description:'来自即应文档',
        url:shareURL,
      });
      if(failed>0){
        notify(`已发送到 ${sent} 个会话，${failed} 个发送失败`,'warning');
      }else if(selectedTargets.length===1){
        notify(`已发送到 ${selectedTargets[0].name}`,'success');
      }else{
        notify(`已发送到 ${sent} 个会话`,'success');
      }
      setOpen(false);
    }catch(err){
      notify(err?.message||'发送失败','error');
    }finally{
      setSending(false);
    }
  }

  return <Popup open={open} onOpenChange={handleOpenChange} align="end" sideOffset={8} className="share-popover" trigger={trigger}>
    <form className="share-panel" onSubmit={handleSubmit}>
      <div className="share-controls">
        <div className="share-search">
          <Search size={15} aria-hidden="true"/>
          <input aria-label="搜索用户或群聊" placeholder="搜索用户或群聊" value={query} disabled={sending} onChange={e=>setQuery(e.target.value)}/>
          {query&&<button type="button" className="share-clear" aria-label="清除搜索" onClick={()=>setQuery('')}><X size={14}/></button>}
        </div>
        <div className="share-tabs" role="tablist" aria-label="筛选会话类型">
          {filterTabs.map(([key,label])=><button key={key} type="button" role="tab" aria-selected={tab===key} onClick={()=>setTab(key)}>{label}</button>)}
        </div>
      </div>
      {selectedTargets.length>0&&<div className="share-selected" aria-label="已选择的接收对象">
        {selectedTargets.map(item=><span key={item.id} className="share-chip">
          <span>{item.name}</span>
          <button type="button" aria-label={'移除 '+item.name} disabled={sending} onClick={()=>toggleTarget(item.id)}><X size={12}/></button>
        </span>)}
      </div>}

      <div className="share-list-wrap">
        {mode==='preview'&&<div className="share-preview-bar">未连接即应 IM · 当前展示本地预览示例</div>}
        {mode==='loading'?<div className="share-empty"><Loader2 size={16} className="share-spin"/><span>正在加载用户和群聊…</span></div>
          :mode==='unauthenticated'||mode==='error'?<div className="share-empty"><span>{notice||'暂无法加载用户和群聊'}</span></div>
          :visible.length===0?<div className="share-empty"><span>{query?'没有匹配的用户或群聊':'暂无可发送的用户或群聊'}</span></div>
          :<div className="share-list" role="listbox" aria-multiselectable="true" aria-label="选择用户或群聊">
            {visible.map(item=>{
              const checked=selectedIds.includes(item.id);
              return <button key={item.id} type="button" role="option" aria-selected={checked} className="share-row" disabled={sending} onClick={()=>toggleTarget(item.id)}>
                <span className={'share-avatar'+(item.type==='group'?' is-group':'')} aria-hidden="true">
                  {item.avatar?<img src={item.avatar} alt=""/>:item.type==='group'?<Users size={14}/>:initialOf(item.name)}
                </span>
                <span className="share-row-info">
                  <span className="share-row-name">{item.name}</span>
                  {item.type==='group'&&item.memberCount>0&&<span className="share-row-meta">{item.memberCount} 人</span>}
                </span>
                <span className="share-badge">{typeLabel(item.type)}</span>
                <span className={'share-check'+(checked?' checked':'')} aria-hidden="true">{checked&&<Check size={12} strokeWidth={2.5}/>}</span>
              </button>;
            })}
          </div>}
      </div>

      {showFallback&&<div className="share-fallback">
        <input ref={fallbackInput} aria-label="文档链接" value={canonicalShareURL()} readOnly onFocus={e=>e.target.select()}/>
      </div>}

      <div className="share-footer">
        <button type="button" className={'share-copy-btn'+(copied?' copied':'')} onClick={handleCopyLink}>
          {copied?<Check size={14}/>:<LinkIcon size={14}/>}
          {copied?'已复制':'复制链接'}
        </button>
        <button type="submit" className="share-send-btn" disabled={!selectedTargets.length||sending}>
          {sending?<Loader2 size={14} className="share-spin"/>:<Send size={14}/>}
          {selectedTargets.length>1?`发送 (${selectedTargets.length})`:'发送'}
        </button>
      </div>
    </form>
  </Popup>;
}
