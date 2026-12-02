/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function () {
    'use strict';
    // Studio reserves a 39 pt gap under the editable title for document details.
    // Imported Word files keep their own pagination and title formatting.
    function titleParagraph(doc) {
        const p=doc?.Content[0];
        if (!p?.GetParagraphStyle || doc.GetStyles().GetName(p.GetParagraphStyle())!=='Title') return null;
        const spacing=p.Get_CompiledPr2(false)?.ParaPr.Spacing.After;
        return Math.abs(spacing-39*25.4/72)<0.1 ? p : null;
    }
    function titleIcon(api){
        const property=api.asc_getAllCustomProperties()?.find(prop=>prop.asc_getName()==='MagicDocIcon');
        return property?String(property.asc_getValue()).slice(0,16):'';
    }
    function readTitle(main){
        const api=main.api,p=titleParagraph(api.WordControl.m_oLogicDocument);
        return (p?.GetText()?.trim() || api.asc_getCoreProps()?.asc_getTitle() || (main.document?.title||'').replace(/\.[^.]+$/,''));
    }
    function attach(api,home) {
        const main=DE.getController('Main');
        const wrapper=document.createElement('div');
        wrapper.className='md-document-heading';
        wrapper.hidden=true;
        wrapper.innerHTML='<div class="md-title-actions"><button type="button" class="md-heading-icon">添加图标</button><button type="button" class="md-heading-info">设置文档信息</button></div><input type="text" class="form-control" aria-label="文档标题" placeholder="无标题文档" maxlength="160"><div class="md-document-details"><button type="button" title="设置文档信息"></button></div>';
        const input=wrapper.querySelector('input'),details=wrapper.querySelector('.md-document-details button'),iconButton=wrapper.querySelector('.md-heading-icon');
        document.body.append(wrapper);
        let modelTitle='',original='',editing=false,lastState='';
        const clean=s=>String(s||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,160);
        const doc=()=>api.WordControl.m_oLogicDocument;
        const canRename=()=>main._isDocReady && api.canEdit() && !main.appOptions.isReviewOnly && !AscCommon.CollaborativeEditing.Get_GlobalLock();
        function title(p){return p?clean(p.GetText()):clean(api.asc_getCoreProps()?.asc_getTitle()) || (main.document?.title||'').replace(/\.[^.]+$/,'');}
        function notify(msg){window.top.postMessage({type:'magicdoc:title-feedback',message:msg},location.origin);}
        function setIcon(value){
            if(!canRename() || typeof value!=='string' || !['','📄','📝','📌','📚','💡','🎯','📊','🗓️','✅','⭐','📁','📋'].includes(value))return;
            const index=api.asc_getAllCustomProperties().findIndex(prop=>prop.asc_getName()==='MagicDocIcon'),key='MagicDocIcon',type=AscCommon.c_oVariantTypes.vtLpwstr;
            if(index>=0 && !value)api.asc_removeCustomProperty(index);
            else if(index>=0)api.asc_modifyCustomProperty(index,key,type,value);
            else if(value)api.asc_addCustomProperty(key,type,value);
            refresh();
        }
        function setTitle(text,expected,restoreBody=false){
            const logic=doc(),p=titleParagraph(logic),value=clean(text)||'无标题文档';
            if(!canRename() || title(p)!==expected){notify('标题已被修改或暂时无法编辑，请重新打开标题。');return;}
            if(value===expected)return;
            if(p){
                const saved=logic.GetSelectionState(),wasInBody=logic.GetCurrentParagraph()!==p;
                logic.MoveCursorToStartPos(false);
                for(const char of Array.from(p.GetText().replace(/\r?\n$/,'')))logic.MoveCursorRight(true,false);
                if(logic.IsSelectionLocked(AscCommon.changestype_Paragraph_Content,null,true) || clean(api.asc_GetSelectedText())!==expected){
                    logic.SetSelectionState(saved);notify('标题暂时无法编辑。');return;
                }
                api.asc_AddText(value);
                if(restoreBody && wasInBody){logic.SetSelectionState(saved);api.UpdateInterfaceState();}
            }else{
                const props=api.asc_getCoreProps();
                if(!props)return;
                props.asc_putTitle(value);api.asc_setCoreProps(props);
            }
            refresh();
        }
        function finish(commit){
            if(!editing)return;
            editing=false;wrapper.classList.remove('editing');home.inert=false;
            document.documentElement.classList.remove('md-title-focus');
            if(commit)setTitle(input.value,original);
            refresh();
        }
        input.onfocus=()=>{
            if(!canRename()){input.blur();return;}
            original=modelTitle;editing=true;
            input.value=original==='无标题文档'?'':original;
            wrapper.classList.add('editing');home.inert=true;document.documentElement.classList.add('md-title-focus');
        };
        input.onblur=()=>finish(true);
        input.onkeydown=e=>{
            if(e.isComposing || !['Enter','Escape'].includes(e.key))return;
            e.preventDefault();finish(e.key==='Enter');
            if(e.key==='Enter' && doc().Content[1]?.MoveCursorToStartPos){
                const body=doc().Content[1];body.SetThisElementCurrent(true);body.MoveCursorToStartPos(false);
            }
            document.getElementById('area_id')?.focus();
        };
        details.onclick=()=>DE.getController('LeftMenu').leftMenu.getMenu('file').show('info');
        wrapper.querySelector('.md-heading-info').onclick=details.onclick;
        iconButton.onclick=()=>window.top.postMessage({type:'magicdoc:open-title-icon'},location.origin);
        function refresh(){
            if(!main._isDocReady || !doc())return;
            const logic=doc(),p=titleParagraph(logic),props=api.asc_getCoreProps();
            modelTitle=title(p);
            const created=props?.asc_getCreated(),updated=props?.asc_getModified();
            const info=main.document?.info||{};
            const owner=props?.asc_getCreator() || (info.owner==='Me'?'我':info.owner) || '';
            const stamp=created||info.uploaded;
            const format=date=>{
                const d=new Date(date);
                if(!date||Number.isNaN(d.getTime()))return '';
                return d.toLocaleDateString('zh-CN',{month:'short',day:'numeric'})+(created?' '+d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'');
            };
            const caption=[owner,stamp&&format(stamp)+(created?' 创建':' 上传')].filter(Boolean).join('   │   ');
            if(details.textContent!==caption)details.textContent=caption;
            const icon=titleIcon(api);
            iconButton.textContent=icon||'添加图标';
            iconButton.disabled=!canRename() || window.top===window.parent;
            wrapper.classList.toggle('has-title-icon',!!icon);
            const state=JSON.stringify({title:modelTitle,icon,owner,created:created||null,modified:updated||null,canRename:canRename()});
            if(state!==lastState && window.top!==window.parent){
                lastState=state;window.top.postMessage({type:'magicdoc:document-details',...JSON.parse(state)},location.origin);
            }
            wrapper.classList.toggle('untitled',modelTitle==='无标题文档');
            wrapper.hidden=!p || document.documentElement.classList.contains('md-file-open');
            if(wrapper.hidden)return;
            const canvas=document.getElementById('id_main_view')?.getBoundingClientRect();
            const b=p.GetPageBounds(0),drawing=logic.DrawingDocument;
            const start=drawing.ConvertCoordsToCursorWR(b.Left,b.Top,0),end=drawing.ConvertCoordsToCursorWR(b.Right,b.Bottom,0);
            const z=api.WordControl.m_nZoomValue/100;
            if(!canvas||start.Error||end.Error||start.Y<0||end.Y>canvas.height){wrapper.hidden=true;return;}
            wrapper.style.left=canvas.x+start.X+'px';wrapper.style.top=canvas.y+start.Y+'px';
            wrapper.style.width=Math.max(20,end.X-start.X)+'px';
            wrapper.style.height=Math.max(20,end.Y-start.Y)+'px';
            input.style.fontSize=(32*z)+'px';input.style.height=(62*z)+'px';
            details.style.bottom=(24*z)+'px';
            if(!editing){input.value=modelTitle==='无标题文档'?'':modelTitle;input.readOnly=!canRename();}
        }
        function message(e){
            if(e.origin!==location.origin||e.source!==window.top)return;
            if(e.data?.type==='magicdoc:focus-title' && canRename() && !wrapper.hidden){input.focus();return;}
            if(e.data?.type==='magicdoc:set-title-icon'){setIcon(e.data.value);return;}
            if(e.data?.type!=='magicdoc:rename-title')return;
            if(typeof e.data.value==='string'&&typeof e.data.expected==='string')setTitle(e.data.value,e.data.expected,true);
        }
        window.addEventListener('message',message);
        window.addEventListener('pagehide',()=>window.removeEventListener('message',message),{once:true});
        return refresh;
    }
    return {attach,titleParagraph,titleIcon,readTitle};
});
