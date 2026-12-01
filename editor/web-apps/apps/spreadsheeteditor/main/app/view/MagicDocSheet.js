/* SPDX-License-Identifier: AGPL-3.0-only */
define(['spreadsheeteditor/main/app/view/MagicDocSheetSurface'],function(Surface){
    'use strict';
    function bind(view,mode){
        const bar=view.el,home=bar.querySelector('.md-sheet');if(!home||home.dataset.bound)return;
        home.dataset.bound='1';document.documentElement.classList.add('md-sheet-editor');
        if(window.parent!==window.top)document.documentElement.classList.add('md-sheet-workspace');
        Surface.bind(view,home);
        let menu,trigger,group,source,caption;
        function close(focus=false){
            menu?.remove();caption?.remove();group?.removeAttribute('data-md-sheet-panel');source?.removeAttribute('data-md-native-anchor');
            trigger?.setAttribute('aria-expanded','false');if(focus)trigger?.focus();menu=trigger=group=source=caption=null;
        }
        const native=selector=>bar.querySelector(selector+' button');
        const enabled=b=>b&&!b.disabled&&!b.classList.contains('disabled');
        const tools=[...home.querySelectorAll('[data-forward],[data-sheet-target]')];
        const target=b=>b.dataset.forward||b.dataset.sheetTarget;
        function sync(){for(const b of tools)b.disabled=!enabled(native(target(b)));}
        const locks=new MutationObserver(sync);
        for(const b of tools){const slot=bar.querySelector(target(b));if(slot)locks.observe(slot,{attributes:true,childList:true,subtree:true,attributeFilter:['disabled','class']});}
        sync();
        const more=home.querySelector('[data-sheet-menu="更多"]'),file=home.querySelector('[data-sheet-menu="文件"]');
        function panelFor(id){return [...bar.querySelectorAll('.box-panels>.panel[data-tab]')].find(p=>p.dataset.tab===id);}
        function dock(panel,anchor,width){
            const r=anchor.getBoundingClientRect();panel.style.setProperty('--md-panel-x',Math.max(6,Math.min(innerWidth-width-6,r.left))+'px');
            panel.style.setProperty('--md-panel-y',Math.min(innerHeight-42,r.bottom+4)+'px');
        }
        function groupMenu(id,anchor=more){
            close();const p=panelFor(id);if(!p||!p.children.length)return;
            if(id==='tabledesign'||id==='pivot'){
                const cell=view.api?.asc_getCellInfo();
                const props=id==='tabledesign'?cell?.asc_getFormatTableInfo():cell?.asc_getPivotTableInfo();
                if(!props)return;
                SSE.getController(id==='tabledesign'?'TableDesignTab':'PivotTable').ChangeSettings(props);
            }
            group=p;trigger=anchor;anchor.setAttribute('aria-expanded','true');
            const tab=bar.querySelector('.ribtab>a[data-tab="'+CSS.escape(id)+'"]');
            caption=document.createElement('header');caption.className='md-sheet-panel-heading';caption.textContent=tab?.dataset.title||tab?.textContent||'工作表工具';
            const back=document.createElement('button');back.type='button';back.setAttribute('aria-label','关闭工具面板');back.textContent='×';back.onclick=()=>close(true);
            caption.append(back);p.prepend(caption);p.dataset.mdSheetPanel='commands';dock(p,anchor,332);back.focus();
        }
        function invoke(sel,anchor){
            const b=native(sel);if(!enabled(b))return;close();
            const p=b.closest('.panel[data-tab]');if(p&&p.dataset.tab!=='home'){
                group=p;source=b.closest('.btn-slot');if(!source){close();return;}
                trigger=anchor;p.dataset.mdSheetPanel='origin';source.dataset.mdNativeAnchor='';dock(p,anchor,240);
            }
            b.click();
        }
        view.openCommandPanel=id=>{if(id==='file'){open(file);return;}groupMenu(id);};
        function open(anchor){
            if(trigger===anchor){close(true);return;}close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            menu=document.createElement('div');menu.className='md-sheet-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label',anchor.dataset.sheetMenu);
            function row(label,run,available=true){
                const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=!available;b.setAttribute('role','menuitem');
                b.onmousedown=e=>e.preventDefault();b.onclick=e=>{e.stopPropagation();close();run();};menu.append(b);
            }
            function slot(label,sel){row(label,()=>invoke(sel,anchor),!!enabled(native(sel)));}
            function download(label,fmt){row(label,()=>{if(mode.canDownload&&view.api)view.api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[fmt]));},!!mode.canDownload);}
            if(anchor.dataset.sheetMenu==='文件'){
                slot('保存','#slot-btn-save');slot('打印','#slot-btn-print');menu.append(document.createElement('hr'));
                download('下载 Excel 工作簿','XLSX');download('下载 PDF','PDF');
            }else if(anchor.dataset.sheetMenu==='插入'){
                for(const [l,id] of [['图片','insimage'],['图表','inschart'],['链接','inshyperlink'],['复选框','inscheckbox']])slot(l,'#slot-btn-'+id);
                row('更多插入选项',()=>groupMenu('ins',anchor));
            }else{
                const root=document.documentElement;
                row(root.classList.contains('md-sheet-sidebars')?'收起侧栏':'显示侧栏',()=>{root.classList.toggle('md-sheet-sidebars');view.api?.asc_Resize();});
                row('设置选中列宽（16 字符）',()=>view.api.asc_setColumnWidth(16),enabled(native('#slot-btn-cell-format')));
                row('设置选中行高（21 磅）',()=>view.api.asc_setRowHeight(21),enabled(native('#slot-btn-cell-format')));
                slot('数据验证','#slot-btn-data-validation');slot('自定义排序','#slot-btn-custom-sort');
                for(const tab of bar.querySelectorAll('.ribtab>a[data-tab]')){
                    const id=tab.dataset.tab;if(['home','file','ins'].includes(id)||tab.parentElement.style.display==='none'||!panelFor(id))continue;
                    row(tab.dataset.title||tab.textContent,()=>groupMenu(id,anchor));
                }
            }
            document.body.append(menu);const r=anchor.getBoundingClientRect();
            menu.style.left=Math.max(5,Math.min(innerWidth-menu.offsetWidth-5,r.left))+'px';menu.style.top=Math.max(5,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-5))+'px';
            menu.querySelector('button:not(:disabled)')?.focus();
        }
        home.addEventListener('mousedown',e=>{if(e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target]'))e.preventDefault();});
        home.addEventListener('click',e=>{const a=e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target]');if(!a)return;
            e.stopPropagation();
            if(a.dataset.sheetMenu)open(a);else invoke(target(a),a);});
        const outside=e=>{if((menu||group)&&!menu?.contains(e.target)&&!group?.contains(e.target)&&!trigger?.contains(e.target)&&!e.target.closest('.dropdown-menu,.asc-window,.modals-mask'))close();};
        const keys=e=>{if(!menu&&!group)return;if(e.key==='Escape'){
            if(document.querySelector('.asc-window:not([style*="display: none"])')||group?.querySelector('.open'))return;
            e.preventDefault();e.stopImmediatePropagation();close(true);
        }else if(menu&&['ArrowUp','ArrowDown'].includes(e.key)){
            e.preventDefault();e.stopPropagation();const all=[...menu.querySelectorAll('button:not(:disabled)')];all[(all.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+all.length)%all.length]?.focus();
        }else if(e.key==='Tab')close();};
        window.addEventListener('keydown',keys,true);document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',close);
        window.addEventListener('pagehide',()=>{locks.disconnect();window.removeEventListener('keydown',keys,true);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',close);close();},{once:true});
    }
    return {bind};
});
