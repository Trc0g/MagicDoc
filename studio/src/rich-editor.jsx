import {useRights} from './link-access';
import {guest} from './session';
import {DocumentOpening} from './document-opening';
import React, {useEffect, useRef, useState} from 'react';
import {Editor, Extension} from '@tiptap/core';
import {Plugin, PluginKey} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {collab} from 'prosemirror-collab';
import {peerCursors} from '../../editor/web-apps/apps/richtexteditor/peer-cursors';
import {newClientID} from './client-id';
import {connectDocument} from './rich-sync';
import {UserRound, Clock3, Copy, ChevronDown, ChevronUp, Search, X, FileText, Info} from 'lucide-react';
import {extensions} from '../../editor/web-apps/apps/richtexteditor/schema';
import {marginMm} from '../../editor/web-apps/apps/richtexteditor/document-menu';
import {TableTools} from '../../editor/web-apps/apps/richtexteditor/table-tools';
import {RichToolbar} from '../../editor/web-apps/apps/richtexteditor/toolbar';
import {DocumentHeader} from './document-header';
import {Action, PRODUCT_NAME} from './ui';
import {documentAPI, newDocument} from './rich-api';
import {fileNode, fileURL, meta, showTemplates, update} from './files';
import './rich-editor.css';

const findKey = new PluginKey('richFindHighlight');
const findHighlight = new Plugin({
  key: findKey,
  state:{
    init:()=>DecorationSet.empty,
    apply:(tr, previous)=>tr.getMeta(findKey) ?? previous.map(tr.mapping, tr.doc),
  },
  props:{decorations:state=>findKey.getState(state)},
});

export default function RichEditor({id, notify}) {
  const [initial,setInitial] = useState(null), [error,setError] = useState('');
  useEffect(()=>{
    const ctrl = new AbortController();
    documentAPI(id, undefined, ctrl.signal).then(setInitial).catch(e=>{if(!ctrl.signal.aborted)setError(e.message)});
    return ()=>ctrl.abort();
  },[id]);
  if (!initial) return <DocumentOpening error={error}/>;
  return <Document id={id} initial={initial} notify={notify}/>;
}

function Document({id, initial, notify}) {
  const [rights,setRights]=useState(initial.rights),allowed=useRights(rights);
  const canvas = useRef(null), titleInput = useRef(null);
  const [editor,setEditor] = useState(null), [,render] = useState(0);
  const [name,setName] = useState(initial.name), [icon,setIcon] = useState(initial.icon);
  const [infoOpen,setInfoOpen] = useState(false);
  const infoDialog = useRef(null);
  useEffect(()=>{if(infoOpen)infoDialog.current?.showModal();else if(infoDialog.current?.open)infoDialog.current.close()},[infoOpen]);
  const [insertOpen,setInsertOpen] = useState(false);
  const [readOnly,setReadOnly]=useState(initial.role==='viewer');
  const [status,setStatus] = useState('已保存'), [conflict,setConflict] = useState(false), [titleFocus,setTitleFocus] = useState(false);
  const [templatesClosed,setTemplatesClosed]=useState(false),[templateQuery,setTemplateQuery]=useState(''),[loadingTemplate,setLoadingTemplate]=useState(false);
  async function useTemplate(key,label){
    if(loadingTemplate||!editor?.isEditable||!editor.isEmpty)return;
    setLoadingTemplate(true);
    try {
      const {readWord}=await import('../../editor/web-apps/apps/richtexteditor/import-word');
      const response=await fetch('/studio/templates/'+key+'.docx');
      if(!response.ok)throw Error('无法读取模板');
      const content=await readWord(new File([await response.blob()],label+'.docx'));
      if(editor.isDestroyed||!editor.isEditable||!editor.isEmpty)return;
      editor.chain().focus().setContent(content).run();
      if(!draft.current.name)rename(label);
    } catch(e){notify(e.message)}finally{setLoadingTemplate(false)}
  }
  const [finding,setFinding] = useState(false), [query,setQuery] = useState(''), [hitIndex,setHitIndex] = useState(-1);
  const draft = useRef({name:initial.name,icon:initial.icon,content:initial.content});
  const sync = useRef(null), leaving = useRef(false);
  const [online,setOnline] = useState([]);
  // Show who created the document (recorded server-side), not whoever is viewing it.
  const author = typeof initial.creator==='string' && initial.creator.trim() ? initial.creator.trim() : '';
  const [updatedAt,setUpdatedAt] = useState(initial.updatedAt);
  const fileKey = 'rich:'+id;
  const [view,setView]=useState(()=>({width:'standard',title:true,outline:false,...meta()[fileKey]?.readingView}));
  const [stats,setStats]=useState({chars:0,words:0});
  function changeView(patch){
    const next={...view,...patch};setView(next);update(fileKey,{readingView:next});
  }
  // Always-on word count in the footer; debounced so large documents stay responsive while typing.
  const doc=editor?.state.doc;
  useEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    const timer=setTimeout(()=>{
      const text=editor.getText({blockSeparator:'\n'}),chars=Array.from(text.replace(/\s/gu,'')).length;
      const words=Array.from(new Intl.Segmenter('zh',{granularity:'word'}).segment(text)).filter(s=>s.isWordLike).length;
      setStats(old=>old.chars===chars&&old.words===words?old:{chars,words});
    },300);
    return ()=>clearTimeout(timer);
  },[editor,doc]);
  function flush() { return sync.current?.flush(); }
  function edit(changes) {
    Object.assign(draft.current, changes);
    sync.current?.changed(changes);
  }
  function rename(value) {setName(value);edit({name:value})}
  useEffect(()=>{
    const client=newClientID();
    const collaboration=Extension.create({name:"documentCollaboration",addProseMirrorPlugins:()=>[collab({clientID:client}),peerCursors,findHighlight]});
    const instance=new Editor({editable:!readOnly,element:canvas.current,extensions:[...extensions,collaboration],content:initial.content,
      editorProps:{attributes:{role:'textbox','aria-label':'文档正文','aria-multiline':'true'},
        handleKeyDown(view,e){if(view.editable && e.key==='/' && !e.metaKey && !e.ctrlKey && !view.state.selection.$from.parent.type.spec.code && !view.state.selection.$from.parent.content.size && !e.isComposing){e.preventDefault();setInsertOpen('caret');return true}return false}},
      onTransaction:()=>render(n=>n+1), onUpdate:({editor,transaction})=>{
        draft.current.content=editor.getJSON();
        if(!transaction.getMeta('remoteSync'))sync.current?.changed();
      }});
    sync.current=connectDocument({editor:instance,id,client,version:initial.version,
      onMeta:({name,icon,updatedAt,rights})=>{setRights(rights);Object.assign(draft.current,{name,icon});setName(name);setIcon(icon);if(updatedAt)setUpdatedAt(updatedAt)},
      onStatus:setStatus,onOnline:setOnline,onRole:role=>{const locked=role==='viewer';if(instance.isEditable===locked)instance.setEditable(!locked,false);setReadOnly(locked)},onConflict:message=>{setConflict(message||'另一窗口已保存修改。');setStatus(message?'未保存':'版本冲突')}});
    setEditor(instance);
    update(fileKey,{opened:Date.now()});
    if(sessionStorage.getItem('magicdoc.new-title')===fileKey){sessionStorage.removeItem('magicdoc.new-title');titleInput.current.focus()}
    function beforeUnload(e){if(!leaving.current && sync.current?.dirty()){e.preventDefault();e.returnValue='';flush()}}
    function hidden(){if(document.visibilityState==='hidden')flush()}
    window.addEventListener('beforeunload',beforeUnload);
    window.addEventListener('online',flush);
    document.addEventListener('visibilitychange',hidden);
    return ()=>{sync.current?.destroy();instance.destroy();window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('online',flush);document.removeEventListener('visibilitychange',hidden)};
  },[id]);
  useEffect(()=>{document.title=(name||'无标题文档')+' · '+PRODUCT_NAME},[name]);
  async function exportWord() {
    try {
      const {wordBlob}=await import('../../editor/web-apps/apps/richtexteditor/export-word');
      const url=URL.createObjectURL(await wordBlob(name||'无标题文档',draft.current.content));
      const a=document.createElement('a');a.href=url;a.download=(name||'无标题文档')+'.docx';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch(e){notify(e.message)}
  }
  async function copy() {
    try {
      const d=draft.current,key=await newDocument((d.name||'无标题文档').slice(0,155)+' 副本',d.content,d.icon,await fileNode(fileKey));
      leaving.current=true;location.assign(fileURL(key));
    } catch(e){notify(e.message)}
  }
  const findHits=[];
  if(finding && editor && query){
    const needle=query.toLowerCase();
    editor.state.doc.descendants((node,pos)=>{
      if(!node.isText)return;
      const text=node.text.toLowerCase();
      let at=text.indexOf(needle);
      while(at>=0){findHits.push(pos+at);at=text.indexOf(needle,at+needle.length)}
    });
  }
  const activeHit=findHits.length&&hitIndex>=0&&hitIndex<findHits.length?hitIndex:-1;
  useEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    const marks=finding&&query&&findHits.length
      ? findHits.map((pos,i)=>Decoration.inline(pos,pos+query.length,{class:i===activeHit?'rich-find-match rich-find-current':'rich-find-match'}))
      : [];
    editor.view.dispatch(editor.state.tr.setMeta(findKey,DecorationSet.create(editor.state.doc,marks)).setMeta('addToHistory',false));
  },[editor,finding,query,activeHit,findHits.length]);
  useEffect(()=>{setHitIndex(finding&&query&&findHits.length?0:-1)},[finding,query]);
  function closeFind(){setFinding(false);editor?.commands.focus()}
  function findMatch(step=1){
    if (!editor||!query) return;
    if(!findHits.length){notify('未找到匹配文字');return}
    const idx=activeHit<0?(step>0?0:findHits.length-1):(activeHit+step+findHits.length)%findHits.length;
    setHitIndex(idx);
    const from=findHits[idx];
    editor.chain().setTextSelection({from,to:from+query.length}).scrollIntoView().run();
  }
  const title=name||'无标题文档';
  const stamp=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const createdAt=new Date(initial.created).getTime();
  const edited=Number.isFinite(updatedAt)&&updatedAt-createdAt>60000;
  const time=edited?stamp.format(new Date(updatedAt))+' 更新':stamp.format(new Date(createdAt))+' 创建';
  const timeTitle='创建于 '+stamp.format(new Date(createdAt))+(edited?'，最近更新于 '+stamp.format(new Date(updatedAt)):'');
  const layout=editor?.state.doc.attrs||{}, landscape=layout.orientation==='landscape';
  const margin=marginMm[layout.paperMargin]||25.4;
  const width=view.width==='full'?'100%':(view.width==='wide'?1088:856)+(landscape?232:0)+'px';
  const paperPad=Math.round(margin*2.5)+'px';
  const headings=[];
  if(view.outline)editor?.state.doc.descendants((node,pos)=>{if(node.type.name==='heading'&&node.textContent)headings.push({pos,level:node.attrs.level,text:node.textContent})});
  const textSize=[9,10,11,12,14,16,18].includes(layout.baseFontSize)?layout.baseFontSize:11;
  const gap=[0,4,6,12].includes(layout.paragraphGap)?layout.paragraphGap+'pt':'.55em';
  return <main className="rich-page" style={{'--reading-width':width,'--paper-pad':paperPad,'--base-text':textSize+'pt','--paragraph-gap':gap}}>
    <style media="print">{'@page {size:A4 '+(landscape?'landscape':'portrait')+';margin:'+margin+'mm}'}</style>
    <DocumentHeader fileKey={fileKey} word leftTitle name={title} details={{title}}
      onRename={readOnly||!editor?undefined:async value=>{
        const trimmed=value.trim();
        if(!trimmed){notify('请输入文档名称');return false;}
        rename(trimmed);
        return flush();
      }} status={readOnly?'只读':status} state={readOnly?'readonly':status==='已保存'?'ready':status.includes('未保存')||status==='正在重连'||conflict?'offline':'editing'} downloads={allowed.download?[{label:'导出 Word (.docx)',run:exportWord}]:[]} onPrint={allowed.print?()=>window.print():undefined} presence={online.length>1&&<span className="doc-presence peer-faces" aria-label={online.map(p=>p.name).join('、')}>{online.slice(0,4).map(p=><span key={p.id} title={p.name} style={{'--peer':'hsl('+parseInt(p.id.slice(0,4),16)%360+' 54% 42%)'}}>{p.avatar?<img src={p.avatar} alt={p.name}/>:Array.from(p.name)[0]}</span>)}{online.length} 人在线</span>} notify={notify} findActive={finding} onFind={()=>setFinding(value=>!value)}>
      {!guest&&allowed.copy&&<Action onClick={copy}><Copy/>创建副本</Action>}
      <Action onClick={()=>setInfoOpen(true)}><Info/>文档信息</Action>
    </DocumentHeader>
    {editor && !readOnly && <RichToolbar actions={{view,changeView}} notify={notify} editor={editor} enabled={!readOnly&&!titleFocus} insertOpen={insertOpen} setInsertOpen={setInsertOpen}/>}
    {conflict && <div className="rich-notice" role="status">{conflict}{allowed.copy&&<button onClick={copy}>为当前编辑创建副本</button>}</div>}
    {!conflict && status.includes('未保存') && <div className="rich-notice" role="status">{status}<button onClick={flush}>重试保存</button>{allowed.download&&<button onClick={exportWord}>导出当前内容</button>}</div>}
    <div className="rich-stage">
      {finding && <form className="rich-find" role="search" aria-label="查找正文" onSubmit={e=>{e.preventDefault();findMatch(1)}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();closeFind()}}}>
        <Search size={14} className="rich-find-icon" aria-hidden="true"/>
        <input autoFocus aria-label="查找正文" placeholder="查找正文…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&e.shiftKey){e.preventDefault();findMatch(-1)}}}/>
        {query&&<span className="rich-find-count" aria-live="polite">{findHits.length?`${activeHit>=0?activeHit+1:0}/${findHits.length}`:'0/0'}</span>}
        <button type="button" className="rich-find-btn" aria-label="上一个" title="上一个 (Shift+Enter)" disabled={!findHits.length} onClick={()=>findMatch(-1)}><ChevronUp size={15}/></button>
        <button type="submit" className="rich-find-btn" aria-label="下一个" title="下一个 (Enter)" disabled={!findHits.length}><ChevronDown size={15}/></button>
        <button type="button" className="rich-find-btn" aria-label="关闭查找" title="关闭 (Esc)" onClick={closeFind}><X size={14}/></button>
      </form>}
      {view.outline&&<section className="rich-outline" aria-label="文档大纲"><header>大纲<button aria-label="关闭大纲" onClick={()=>changeView({outline:false})}><X size={14}/></button></header>
        {headings.length?headings.map(h=><button key={h.pos} style={{paddingInlineStart:8+(h.level-1)*10}} onClick={()=>{editor.chain().focus().setTextSelection(h.pos+1).scrollIntoView().run();if(innerWidth<900)changeView({outline:false})}}>{h.text}</button>):<small>输入的标题将展示在此</small>}</section>}
      <div className="rich-scroll"><article className="rich-paper">
        <input hidden={!view.title} ref={titleInput} className="rich-title" aria-label="文档标题" placeholder="无标题文档" maxLength={160} readOnly={readOnly} value={name} onFocus={()=>setTitleFocus(true)} onBlur={()=>setTitleFocus(false)} onChange={e=>rename(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(editor){editor.commands.setTextSelection(1);editor.view.focus()}}}}/>
        <div hidden={!view.title} className="rich-meta">{author&&<><span><UserRound size={14}/>{author}</span><i/></>}<span title={timeTitle}><Clock3 size={14}/>{time}</span></div>
        <div className="rich-body"><div className="rich-canvas" ref={canvas} data-empty={editor?.isEmpty} data-readonly={readOnly}/>
        {editor && !readOnly && <TableTools editor={editor} canvas={canvas}/>}</div>
      </article></div>
    </div>
    {showTemplates&&editor?.isEmpty&&!readOnly&&!templatesClosed&&<section className="rich-templates" aria-label="文档模板">
      <div><label><Search size={14}/><input aria-label="搜索模板" placeholder="输入关键词搜索模板" value={templateQuery} onChange={e=>setTemplateQuery(e.target.value)}/></label>
      <button aria-label="关闭模板" onClick={()=>setTemplatesClosed(true)}><X size={15}/></button></div>
      <div className="rich-template-cards">{[['meeting','会议纪要'],['brief','项目简报']].filter(([,label])=>label.includes(templateQuery.trim())).map(([key,label])=><button key={key} disabled={loadingTemplate} onClick={()=>useTemplate(key,label)}><FileText size={16}/>{label}</button>)}
      {!['会议纪要','项目简报'].some(label=>label.includes(templateQuery.trim()))&&<small>没有匹配的模板</small>}</div>
    </section>}
    <dialog ref={infoDialog} className="rich-info-dialog" aria-labelledby="rich-info-title" onCancel={e=>{e.preventDefault();setInfoOpen(false)}} onClick={e=>{if(e.target===infoDialog.current)setInfoOpen(false)}}>
      <div className="rich-info-head">
        <h2 id="rich-info-title">文档信息</h2>
        <button type="button" className="rich-info-close" aria-label="关闭" onClick={()=>setInfoOpen(false)}><X size={16}/></button>
      </div>
      <dl className="rich-info-list">
        <div><dt>文档名称</dt><dd title={title}>{title}</dd></div>
        {author&&<div><dt>创建人</dt><dd>{author}</dd></div>}
        <div><dt>创建时间</dt><dd>{stamp.format(new Date(createdAt))}</dd></div>
        {edited&&<div><dt>最近更新</dt><dd>{stamp.format(new Date(updatedAt))}</dd></div>}
      </dl>
      <div className="rich-info-stats">
        <div><strong>{stats.chars.toLocaleString('zh-CN')}</strong><span>字数</span></div>
        <div><strong>{stats.words.toLocaleString('zh-CN')}</strong><span>词数</span></div>
        <div><strong>{stats.chars>0?Math.max(1,Math.ceil(stats.chars/350))+' 分钟':'< 1 分钟'}</strong><span>预计阅读</span></div>
      </div>
    </dialog>
  </main>;
}
