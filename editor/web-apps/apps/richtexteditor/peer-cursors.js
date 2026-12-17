import {Plugin, PluginKey} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {sendableSteps} from 'prosemirror-collab';

const key = new PluginKey('richPeerCursors');
export const peerCursors = new Plugin({
  key,
  state:{
    init:()=>DecorationSet.empty,
    apply:(tr, previous)=>tr.getMeta(key) ?? previous.map(tr.mapping, tr.doc),
  },
  props:{decorations:state=>key.getState(state)},
});

export function paintCursors(editor, peers) {
  const {doc} = editor.state;
  const pending = sendableSteps(editor.state)?.steps || [];
  const marks = [];
  for (const peer of peers) {
    let pos = peer.head;
    for (const step of pending) pos = step.getMap().map(pos);
    if (pos < 0 || pos > doc.content.size || !doc.resolve(pos).parent.inlineContent) continue;
    marks.push(Decoration.widget(pos, ()=>{
      const cursor = document.createElement('span'), label = document.createElement('span');
      cursor.className = 'rich-peer-caret';
      cursor.style.setProperty('--peer', 'hsl('+parseInt((peer.id||peer.client).slice(0,4),16)%360+' 54% 42%)');
      label.textContent = peer.name;
      if(peer.avatar){
        const image=document.createElement('img');
        image.src=peer.avatar;image.alt='';image.referrerPolicy='no-referrer';label.prepend(image);
      }
      cursor.append(label);
      cursor.setAttribute('aria-label',peer.name+'的光标');
      return cursor;
    },{key:peer.client+peer.name+(peer.avatar||""),side:-1}));
  }
  editor.view.dispatch(editor.state.tr.setMeta(key, DecorationSet.create(doc, marks)).setMeta('addToHistory',false));
}
