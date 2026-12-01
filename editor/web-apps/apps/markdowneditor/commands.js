/* SPDX-License-Identifier: AGPL-3.0-only */
import {undo,redo,undoDepth,redoDepth,indentMore,indentLess,isolateHistory} from '@codemirror/commands';

export function toolbarState(state){
    const level=/^ {0,3}(#{1,6})(?:\s|$)/.exec(state.doc.lineAt(state.selection.main.head).text);
    return {level:level?.[1].length||0,undo:undoDepth(state)>0,redo:redoDepth(state)>0};
}

export function format(view,id,value){
    const {state}=view,{doc}=state,{from,to}=state.selection.main;
    const selected=doc.sliceString(from,to);
    const transact=(changes,selection)=>view.dispatch({changes,selection,scrollIntoView:true,annotations:isolateHistory.of('full'),userEvent:'input.format'});
    if(['undo','redo','indent','outdent'].includes(id))({undo,redo,indent:indentMore,outdent:indentLess}[id])(view);
    else if(['heading','bullet','number','task','quote'].includes(id)){
        const first=doc.lineAt(from).number,last=doc.lineAt(to>from&&doc.lineAt(to).from===to?to-1:to).number;
        const lines=Array.from({length:last-first+1},(_,i)=>doc.line(first+i));
        const patterns={heading:/^ {0,3}#{1,6}(?:[ \t]+|$)/,bullet:/^[-*+] /,number:/^\d+[.)] /,task:/^[-*+] \[[ xX]\] /,quote:/^> ?/};
        const toggle=id!=='heading'&&lines.every(l=>patterns[id].test(l.text.trimStart()));
        const changes=lines.map((l,i)=>{
            const indent=l.text.match(/^[ \t]*/)[0].length,txt=l.text.slice(indent);
            const old=(['bullet','task','number'].includes(id)?/^(?:[-*+] (?:\[[ xX]\] )?|\d+[.)] )/:patterns[id]).exec(txt)?.[0]||'';
            const prefix=toggle?'':{heading:value?'#'.repeat(value)+' ':'',bullet:'- ',number:`${i+1}. `,task:'- [ ] ',quote:'> '}[id];
            return {from:l.from+indent,to:l.from+indent+old.length,insert:prefix};
        });
        const cs=state.changes(changes);
        transact(cs,{anchor:cs.mapPos(from,1),head:cs.mapPos(to,1)});
    }else{
        let a=from,b=to,left='',right='',body=selected||'文字';
        const wrappers={bold:'**',italic:'*',strike:'~~'};
        if(wrappers[id]){
            left=right=wrappers[id];
            if(selected&&from>=left.length&&doc.sliceString(from-left.length,from)===left&&doc.sliceString(to,to+right.length)===right){
                a-=left.length;b+=right.length;left=right='';
            }
        }else if(id==='link'||id==='image'){
            body=selected||(id==='link'?'链接文字':'图片说明');left=id==='link'?'[':'![';right='](https://)';
        }else if(['code','table','rule'].includes(id)){
            if(id!=='code')a=b=to;
            const sep=a>0&&!doc.sliceString(Math.max(0,a-2),a).endsWith('\n\n')?'\n\n':'';
            if(id==='code'){const fence='`'.repeat(Math.max(3,...(selected.match(/`+/g)||[]).map(s=>s.length+1)));left=sep+fence+'\n';body=selected||'代码';right='\n'+fence+'\n\n';}
            else if(id==='table'){left=sep+'| ';body='列名';right=' | 值 |\n| --- | --- |\n| 项目 | 内容 |\n\n';}
            else{left=sep+'---\n\n';body='';}
        }else return;
        const start=a+left.length;
        transact({from:a,to:b,insert:left+body+right},{anchor:start,head:start+body.length});
    }
    view.focus();
}
