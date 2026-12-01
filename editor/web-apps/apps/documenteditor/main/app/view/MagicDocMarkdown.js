/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    // Match at the live caret, never rewrite existing paragraphs or intercept IME composition.
    function attach(api){
        function space(e){
            if(e.key!==' '||e.isComposing||e.keyCode===229||e.ctrlKey||e.altKey||e.metaKey||
                e.target.id!=='area_id'||!api.canEdit()||AscCommon.CollaborativeEditing.Get_GlobalLock())return;
            const doc=api.WordControl.m_oLogicDocument,p=doc?.GetCurrentParagraph();
            if(!p?.IsCursorAtEnd()||doc.IsSelectionUse()||doc.IsSelectionLocked(AscCommon.changestype_Paragraph_Content,null,true))return;
            const line=p.GetText().replace(/\r?\n$/,'');
            const heading=/^#{1,6}$/.test(line);
            const inline=!heading&&/(?:^|[\s（(])(\*\*[^*\n]{1,160}\*\*|\*[^*\n]{1,160}\*|~~[^~\n]{1,160}~~)$/.exec(line);
            if(!heading&&!inline)return;
            if(heading&&doc.IsSelectionLocked(AscCommon.changestype_Paragraph_Properties,null,true))return;
            const marker=heading?line:inline[1], saved=doc.GetSelectionState();
            for(const ch of marker)doc.MoveCursorLeft(true,false);
            // Selecting all visible text in a paragraph adds CRLF to the SDK
            // text representation, even though we never selected across paragraphs.
            if(api.asc_GetSelectedText().replace(/\r?\n$/,'')!==marker){doc.SetSelectionState(saved);return;}
            e.preventDefault();e.stopImmediatePropagation();
            if(heading){
                doc.StartAction(AscDFH.historydescription_Document_AutoCorrectCommon);
                try{doc.Remove(-1,true,true);api.put_Style('Heading '+marker.length);}
                finally{doc.FinalizeAction();}
            }else{
                const tag=marker.startsWith('**')?'strong':marker.startsWith('~~')?'s':'em',k=tag==='em'?1:2;
                const wrapper=document.createElement('span'),run=document.createElement(tag);
                run.textContent=marker.slice(k,-k);wrapper.append(run,document.createTextNode('\u00a0'));
                // The paste engine reads computed text styles; attach the fragment
                // until the SDK finishes its normal, undoable paste transaction.
                wrapper.style.cssText='position:fixed;left:-10000px;white-space:pre-wrap';
                document.body.append(wrapper);
                const done=()=>wrapper.remove();
                api.asc_PasteData(AscCommon.c_oAscClipboardDataFormat.HtmlElement,wrapper,null,null,false,done,true,done);
            }
        }
        window.addEventListener('keydown',space,true);
        window.addEventListener('pagehide',()=>window.removeEventListener('keydown',space,true),{once:true});
    }
    return {attach};
});
