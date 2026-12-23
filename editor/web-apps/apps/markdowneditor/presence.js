/* SPDX-License-Identifier: AGPL-3.0-only */
import {StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,WidgetType} from '@codemirror/view';
import {sendableUpdates} from '@codemirror/collab';

const colors=['#4267a5','#84538c','#a65343','#4c7569','#785fad','#966122'];
const paint=StateEffect.define();
export const presenceField=StateField.define({
    create:()=>Decoration.none,
    update(set,tr){
        const fresh=tr.effects.find(e=>e.is(paint));
        return fresh?fresh.value:set.map(tr.changes);
    },
    provide:f=>EditorView.decorations.from(f)
});
class Cursor extends WidgetType{
    constructor(name,color,avatar){super();this.avatar=avatar;this.name=name;this.color=color;}
    eq(other){return this.avatar===other.avatar&&this.name===other.name&&this.color===other.color;}
    toDOM(){
        const el=document.createElement('span'),tag=document.createElement('span');
        el.className='md-peer-caret';el.style.setProperty('--peer',this.color);
        tag.className='md-peer-name';tag.textContent=this.name;el.append(tag);
        if(this.avatar){
            const image=document.createElement('img');
            image.src=this.avatar;image.alt='';image.referrerPolicy='no-referrer';tag.prepend(image);
        }
        el.setAttribute('aria-label',this.name+'的光标');return el;
    }
}
export function showPeers(view,peers){
    // Server positions refer to confirmed text. Map over local unacknowledged
    // changes before overlaying widgets; decorations never enter document data.
    const local=sendableUpdates(view.state),marks=[];
    const confirmedLength=local[0]?.changes.length??view.state.doc.length;
    for(const p of peers){
        let {anchor,head}=p;
        if(anchor>confirmedLength||head>confirmedLength)continue;
        for(const {changes} of local){anchor=changes.mapPos(anchor,1);head=changes.mapPos(head,1);}
        const color=colors[parseInt((p.id||p.clientID).slice(0,6),16)%colors.length];
        if(anchor!==head)marks.push(Decoration.mark({class:'md-peer-selection',attributes:{style:`--peer:${color}`}}).range(Math.min(anchor,head),Math.max(anchor,head)));
        marks.push(Decoration.widget({widget:new Cursor(p.name,color,p.avatar),side:1}).range(head));
    }
    view.dispatch({effects:paint.of(Decoration.set(marks,true))});
}
