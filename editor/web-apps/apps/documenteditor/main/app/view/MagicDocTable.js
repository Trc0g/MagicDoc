/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    const name='即应 · 轻线表格';
    function styleId(styles){
        const existing=styles.GetStyleIdByName(name);if(existing)return existing;
        const style=styles.Get(styles.Get_Default_TableGrid()).Copy();
        style.Name=name;style.Custom=true;
        for(const edge of Object.values(style.TablePr.TableBorders)){
            edge.Color=new AscCommonWord.CDocumentColor(216,219,223);edge.Unifill=undefined;
        }
        for(const side of ['Top','Bottom'])style.TablePr.TableCellMar[side].W=2;
        for(const section of [style.TableFirstRow,style.TableFirstCol]){
            const shade=new AscCommonWord.CDocumentShd();
            shade.Set_FromObject({Value:Asc.c_oAscShd.Clear,Color:{r:245,g:246,b:247}});
            section.TableCellPr.Shd=shade;
        }
        return styles.Add(style);
    }
    function insert(api,cols,rows){
        const doc=api.WordControl.m_oLogicDocument;
        if(doc.Document_Is_SelectionLocked(AscCommon.changestype_Document_Content_Add))return;
        doc.StartAction(AscDFH.historydescription_Document_AddTable);
        try{
            const id=styleId(doc.GetStyles());api.put_Table(cols,rows,id);
            const t=doc.GetCurrentTable();if(t&&t.Get_TableStyle()===id){
                const look=t.Get_TableLook().Copy();look.Set(false,true,false,false,false,false);t.Set_TableLook(look);
                doc.Recalculate();doc.Document_UpdateInterfaceState();
            }
        }finally{doc.FinalizeAction();}
    }
    function attach(api){
        const doc=api.WordControl.m_oLogicDocument,draw=api.WordControl.m_oDrawingDocument;
        const box=document.createElement('div'),button=document.createElement('button'),menu=document.createElement('div');
        box.className='md-table-options';box.hidden=true;button.type='button';button.textContent='表头设置 ⌄';
        button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');menu.hidden=true;menu.setAttribute('role','menu');
        box.append(button,menu);document.body.append(box);
        function expanded(value){menu.hidden=!value;button.setAttribute('aria-expanded',String(value));}
        function current(){const t=doc.GetCurrentTable();return t&&doc.GetStyles().GetName(t.Get_TableStyle())===name?t:null;}
        for(const [key,label] of [['FirstRow','标题行'],['FirstCol','标题列']]){
            const b=document.createElement('button');b.type='button';b.dataset.key=key;b.textContent=label;b.setAttribute('role','menuitemcheckbox');menu.append(b);
            b.onclick=()=>{const t=current();if(!t)return;
                const look=t.Get_TableLook().Copy();look['put_'+key](!look['get_'+key]());
                const props=new Asc.CTableProp();props.put_TableLook(look);api.tblApply(props);expanded(false);schedule();};
        }
        function place(){
            const t=current(),toolbar=document.querySelector('#toolbar');
            if(!t||!t.Pages?.length||document.querySelector('.modals-mask:not([style*="display: none"])')||document.documentElement.classList.contains('md-file-open')){box.hidden=true;expanded(false);return;}
            const page=t.GetAbsolutePage?.(0),bounds=t.Get_PageBounds(0);
            if(!Number.isInteger(page)||!bounds){box.hidden=true;expanded(false);return;}
            const p=draw.ConvertCoordsToCursorWR((bounds.Left+bounds.Right)/2,bounds.Top,page);
            box.hidden=p.Y-29<(toolbar?.getBoundingClientRect().bottom||0)||p.Y>innerHeight||p.X<0||p.X>innerWidth;
            if(box.hidden){expanded(false);return;}
            box.style.left=Math.max(68,Math.min(innerWidth-68,p.X))+'px';box.style.top=(p.Y-29)+'px';
            for(const b of menu.children)b.setAttribute('aria-checked',String(t.Get_TableLook()['get_'+b.dataset.key]()));
        }
        let tick;function schedule(){cancelAnimationFrame(tick);tick=requestAnimationFrame(place);}
        box.onmousedown=e=>e.preventDefault();button.onclick=()=>{expanded(menu.hidden);if(!menu.hidden)menu.firstChild.focus();};
        box.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();expanded(false);button.focus();}};
        const outside=e=>{if(!box.contains(e.target))expanded(false);};
        document.addEventListener('pointerdown',outside,true);
        for(const ev of ['asc_onFocusObject','asc_onDocumentPlaceChanged'])api.asc_registerCallback(ev,schedule);
        window.addEventListener('resize',schedule);window.addEventListener('pagehide',()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',schedule);cancelAnimationFrame(tick);},{once:true});
    }
    return {insert,attach};
});
