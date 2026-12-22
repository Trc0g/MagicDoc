/* SPDX-License-Identifier: AGPL-3.0-only */
import {EditorState,ChangeSet,Compartment} from '@codemirror/state';
import {EditorView,keymap,placeholder,lineNumbers,highlightActiveLine,highlightActiveLineGutter} from '@codemirror/view';
import {history,historyKeymap,defaultKeymap} from '@codemirror/commands';
import {collab,getSyncedVersion,sendableUpdates,receiveUpdates} from '@codemirror/collab';
import {markdown} from '@codemirror/lang-markdown';
import {syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {fencePainter} from './fence-colors';
import {renderMarkdown} from './render.mjs';
import {format,toolbarState} from './commands';
import {mediaInput} from './media';
import {presenceField,showPeers} from './presence';

function fallbackClientID(){
  return typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36);
}

export function mountCanvas(parent,preview,initial,exchange,status,onToolbar,nickname,providedClientID,upload,notify){
 const media=mediaInput(upload,notify);
 let stopped=false,inflight=false,timer,paint,dirty=false,view;
 const controller=new AbortController();
 const permission=new Compartment();
 let viewer=initial.role==='viewer';
 const policy=()=>[EditorState.readOnly.of(viewer),EditorView.editable.of(!viewer)];
 function setViewer(value){
    if(viewer===value)return;
    viewer=value;
    if(viewer)media.cancel();
    view.dispatch({effects:permission.reconfigure(policy())});
 }
 const clientID=providedClientID||fallbackClientID();
 let visible=true,peerKey='';
 const schedule=(delay)=>{clearTimeout(timer);if(!stopped&&!inflight)timer=setTimeout(sync,delay);};
 const painter=fencePainter();
 function render(){cancelAnimationFrame(paint);paint=requestAnimationFrame(()=>{preview.innerHTML=renderMarkdown(view.state.doc.toString());painter.preview(preview);});}
 async function sync(){
    if(stopped||inflight)return;
    inflight=true;let delay=800;
    try{
        const version=getSyncedVersion(view.state);
        const pending=sendableUpdates(view.state);
        const updates=pending.slice(0,100).map(({clientID,changes})=>({clientID,changes:changes.toJSON()}));
        const {anchor,head}=view.state.selection.main;
        const cursor={clientID,name:nickname(),visible:visible&&pending.length<=100,anchor,head};
        const data=await exchange(version,updates,controller.signal,cursor);if(stopped)return;
        if(data.updates.length)view.dispatch(receiveUpdates(view.state,data.updates.map(u=>({...u,changes:ChangeSet.fromJSON(u.changes)}))));
        dirty=sendableUpdates(view.state).length>0;
        if(getSyncedVersion(view.state)===data.version){
            const peers=data.peers||[],key=JSON.stringify([data.version,peers]);
            if(peerKey!==key){showPeers(view,peers);peerKey=key;}
        }
        status(dirty?'正在保存':'已保存');
        if(dirty||data.version>getSyncedVersion(view.state))delay=0;
     }catch(e){
       if(e.status===403||e.status===404){
         stopped=true;
         if(!dirty)location.reload();
         else {setViewer(true);status('未保存，权限已变更')}
         return;
       }
       if(!stopped){showPeers(view,[]);peerKey='';status(dirty?'未保存':'正在重连');}delay=2000;}
    finally{inflight=false;schedule(delay);}
 }
 const unload=e=>{if(dirty||media.active()){e.preventDefault();e.returnValue='';}};
 view=new EditorView({parent,state:EditorState.create({doc:initial.text,extensions:[
    permission.of(policy()),media.extension,markdown(),syntaxHighlighting(HighlightStyle.define([
        {tag:tags.heading,color:'var(--md-heading,#26364d)',fontWeight:'bold'},{tag:tags.strong,fontWeight:'bold'},
        {tag:tags.emphasis,fontStyle:'italic'},{tag:tags.strikethrough,textDecoration:'line-through'},
        {tag:[tags.link,tags.url],color:'var(--md-link,#365989)'},{tag:[tags.processingInstruction,tags.meta,tags.quote],color:'var(--md-meta,#647184)'}
    ])),painter.source,history(),EditorView.lineWrapping,lineNumbers(),highlightActiveLine(),highlightActiveLineGutter(),
    presenceField,collab({startVersion:initial.version,clientID}),
    keymap.of([{key:'Mod-s',run:()=>{schedule(0);return true;}},...historyKeymap,...defaultKeymap]),
    placeholder('用 Markdown 开始写作…'),EditorView.contentAttributes.of({'aria-label':'Markdown 源码',spellcheck:'false'}),
    EditorView.updateListener.of(u=>{if(u.docChanged||u.selectionSet)onToolbar(toolbarState(u.state));if(u.selectionSet)schedule(100);if(u.docChanged){render();dirty=sendableUpdates(u.state).length>0;if(dirty){status('正在保存');schedule(120);}}})
 ]})});
 render();status('已保存');schedule(0);window.addEventListener('beforeunload',unload);
 return {setViewer,insertFiles:(files,kind)=>!viewer&&media.insert(view,files,kind),dirty:()=>dirty||media.active(),text:()=>view.state.doc.toString(),focus:()=>view.focus(),cursorVisible:v=>{visible=v;schedule(0);},command:(id,value)=>!viewer&&format(view,id,value),destroy:()=>{stopped=true;media.destroy();controller.abort();clearTimeout(timer);cancelAnimationFrame(paint);window.removeEventListener('beforeunload',unload);view.destroy();}};
}
