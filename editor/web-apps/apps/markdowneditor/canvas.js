/* SPDX-License-Identifier: AGPL-3.0-only */
import {EditorState,ChangeSet,Compartment,Transaction} from '@codemirror/state';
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

export function mountCanvas(parent,preview,initial,{connect,onToolbar,clientID,upload,notify}){
 const media=mediaInput(upload,notify);
 let paint,view,sync,visible=true;
 const permission=new Compartment();
 let viewer=initial.role==='viewer';
 const policy=()=>[EditorState.readOnly.of(viewer),EditorView.editable.of(!viewer)];
 function setViewer(value){
    if(viewer===value)return;
    viewer=value;
    if(viewer)media.cancel();
    view.dispatch({effects:permission.reconfigure(policy())});
 }
 const painter=fencePainter();
 function render(){cancelAnimationFrame(paint);paint=requestAnimationFrame(()=>{preview.innerHTML=renderMarkdown(view.state.doc.toString());painter.preview(preview);});}
 const adapter={
    dirty:()=>sendableUpdates(view.state).length>0,
    paint:peers=>showPeers(view,peers),
    request(write,name){
       const state=view.state;
       const pending=sendableUpdates(state);
       const count=write?Math.min(100,pending.length):0;
       const updates=pending.slice(0,count).map(({clientID,changes})=>({clientID,changes:changes.toJSON()}));
       let {anchor,head}=state.selection.main;
       // Express the cursor at the end of the submitted batch. This also
       // covers selection-only messages emitted while typing is buffered.
       for(let i=pending.length-1;i>=count;i--){
          const inverse=pending[i].changes.invertedDesc;
          anchor=inverse.mapPos(anchor);
          head=inverse.mapPos(head);
       }
       return {version:getSyncedVersion(state),updates,cursor:{clientID,name,visible,anchor,head}};
    },
    receive(data){
       if(data.updates.length){
          view.dispatch(receiveUpdates(view.state,data.updates.map(u=>({...u,changes:ChangeSet.fromJSON(u.changes)}))));
       }
       setViewer(data.role==='viewer');
       return {behind:getSyncedVersion(view.state)<data.version,remote:data.updates.some(u=>u.clientID!==clientID)};
    },
 };
 view=new EditorView({parent,state:EditorState.create({doc:initial.text,extensions:[
    permission.of(policy()),media.extension,markdown(),syntaxHighlighting(HighlightStyle.define([
        {tag:tags.heading,color:'var(--md-heading,#26364d)',fontWeight:'bold'},{tag:tags.strong,fontWeight:'bold'},
        {tag:tags.emphasis,fontStyle:'italic'},{tag:tags.strikethrough,textDecoration:'line-through'},
        {tag:[tags.link,tags.url],color:'var(--md-link,#365989)'},{tag:[tags.processingInstruction,tags.meta,tags.quote],color:'var(--md-meta,#647184)'}
    ])),painter.source,history(),EditorView.lineWrapping,lineNumbers(),highlightActiveLine(),highlightActiveLineGutter(),
    presenceField,collab({startVersion:initial.version,clientID}),
    keymap.of([{key:'Mod-s',run:()=>{sync.flush();return true;}},...historyKeymap,...defaultKeymap]),
    placeholder('用 Markdown 开始写作…'),EditorView.contentAttributes.of({'aria-label':'Markdown 源码',spellcheck:'false'}),
    EditorView.updateListener.of(u=>{
       if(u.docChanged||u.selectionSet)onToolbar(toolbarState(u.state));
       if(u.docChanged){
          render();
          const local=u.transactions.filter(tr=>tr.docChanged&&!tr.annotation(Transaction.remote));
          if(local.length)sync.changed(local.some(tr=>['input.paste','input.drop','input.upload'].some(event=>tr.isUserEvent(event))));
       }else if(u.selectionSet)sync.cursor();
    })
 ]})});
 sync=connect({root:view.contentDOM,adapter,hasUploads:media.active,setViewer});
 render();
 return {
    insertFiles:(files,kind)=>!viewer&&media.insert(view,files,kind),
    flush:sync.flush,text:()=>view.state.doc.toString(),focus:()=>view.focus(),
    cursorVisible(v){visible=v;sync.cursor();},
    command:(id,value)=>!viewer&&format(view,id,value),
    destroy(){sync.destroy();media.destroy();cancelAnimationFrame(paint);view.destroy();},
 };
}
