/* SPDX-License-Identifier: AGPL-3.0-only */
import {refractor} from 'refractor';
import jsx from 'refractor/jsx';
import dart from 'refractor/dart';
import julia from 'refractor/julia';
import graphql from 'refractor/graphql';
import scala from 'refractor/scala';
import powershell from 'refractor/powershell';
import docker from 'refractor/docker';
import toml from 'refractor/toml';
import latex from 'refractor/latex';
import mermaid from 'refractor/mermaid';
import {syntaxTree} from '@codemirror/language';
import {Decoration,ViewPlugin} from '@codemirror/view';

for(const grammar of [jsx,dart,julia,graphql,scala,powershell,docker,toml,latex,mermaid])refractor.register(grammar);
refractor.alias({cpp:['c++'],csharp:['c#'],markup:['vue'],powershell:['ps1']});
const roles=new Map(Object.entries({
    keyword:'keyword',directive:'keyword','directive-hash':'keyword',atrule:'keyword',important:'keyword',
    string:'string',char:'string','attr-value':'string',inserted:'string',regex:'string',
    function:'function','function-variable':'function',builtin:'function',selector:'function',
    'class-name':'type',tag:'type',property:'type','attr-name':'type',symbol:'type',variable:'type',
    number:'number',constant:'number',boolean:'number',deleted:'number',entity:'number',
    comment:'comment',prolog:'comment',doctype:'comment',operator:'operator',punctuation:'operator',
    title:'keyword',bold:'keyword',url:'string',coord:'comment'
}));

export function fencePainter(){
    const cache=new Map();
    function ranges(text,lang){
        lang=lang?.trim().split(/\s+/,1)[0].toLowerCase();
        if(!lang||!text||text.length>50000||!refractor.registered(lang))return [];
        const key=lang+'\0'+text;
        if(cache.has(key))return cache.get(key);
        const marks=[];let pos=0;
        function visit(node,inherited){
            if(node.type==='text'){
                const end=pos+node.value.length;
                if(inherited&&end>pos)marks.push({from:pos,to:end,role:inherited});
                pos=end;return;
            }
            const role=node.properties?.className?.map(c=>roles.get(c)).find(Boolean)||inherited;
            for(const child of node.children)visit(child,role);
        }
        visit(refractor.highlight(text,lang));
        if(cache.size>=100)cache.delete(cache.keys().next().value);
        cache.set(key,marks);return marks;
    }
    function preview(root){
        for(const code of root.querySelectorAll('pre > code[class^="language-"]')){
            const text=code.textContent,marks=ranges(text,code.className.slice(9));
            if(!marks.length)continue;
            const frag=document.createDocumentFragment();let end=0;
            for(const mark of marks){
                if(mark.from>end)frag.append(text.slice(end,mark.from));
                const span=document.createElement('span');span.className='syntax-'+mark.role;
                span.textContent=text.slice(mark.from,mark.to);frag.append(span);end=mark.to;
            }
            frag.append(text.slice(end));code.replaceChildren(frag);
        }
    }
    function decorate(view){
        const marks=[],state=view.state,tree=syntaxTree(state);
        tree.iterate({from:view.viewport.from,to:view.viewport.to,enter(cursor){
            if(cursor.name!=='FencedCode')return;
            const node=cursor.node,info=node.getChild('CodeInfo');
            if(info)for(const part of node.getChildren('CodeText')){
                for(const m of ranges(state.sliceDoc(part.from,part.to),state.sliceDoc(info.from,info.to)))
                    marks.push(Decoration.mark({class:'syntax-'+m.role}).range(part.from+m.from,part.from+m.to));
            }
            return false;
        }});
        return Decoration.set(marks,true);
    }
    const source=ViewPlugin.fromClass(class{
        constructor(view){this.marks=decorate(view);}
        update(u){if(u.docChanged||u.viewportChanged||syntaxTree(u.state)!==syntaxTree(u.startState))this.marks=decorate(u.view);}
    },{decorations:p=>p.marks});
    return {source,preview};
}
