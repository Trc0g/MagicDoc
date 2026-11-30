/* SPDX-License-Identifier: AGPL-3.0-only */
define(['spreadsheeteditor/main/app/view/MagicDocSheetSurface'],function(Surface){
    'use strict';
    function bind(view,mode){
        const bar=view.el,home=bar.querySelector('.md-sheet');if(!home||home.dataset.bound)return;
        home.dataset.bound='1';document.documentElement.classList.add('md-sheet-editor');
        if(window.parent!==window.top)document.documentElement.classList.add('md-sheet-workspace');
        Surface.bind(view,home);
        let menu,trigger;
        function close(focus=false){menu?.remove();trigger?.setAttribute('aria-expanded','false');if(focus)trigger?.focus();menu=trigger=null;}
        const native=selector=>bar.querySelector(selector+' button');
        const enabled=b=>b&&!b.disabled&&!b.classList.contains('disabled');
        const tools=[...home.querySelectorAll('[data-forward],[data-sheet-target]')];
        const target=b=>b.dataset.forward||b.dataset.sheetTarget;
        function sync(){for(const b of tools)b.disabled=!enabled(native(target(b)));}
        const locks=new MutationObserver(sync);
        for(const b of tools){const slot=bar.querySelector(target(b));if(slot)locks.observe(slot,{attributes:true,childList:true,subtree:true,attributeFilter:['disabled','class']});}
        sync();
        function open(anchor){
            if(trigger===anchor){close(true);return;}close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            menu=document.createElement('div');menu.className='md-sheet-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label',anchor.dataset.sheetMenu);
            function row(label,run,available=true){
                const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=!available;b.setAttribute('role','menuitem');
                b.onmousedown=e=>e.preventDefault();b.onclick=()=>{close();run();};menu.append(b);
            }
            function slot(label,sel,tab){const b=native(sel);row(label,()=>{if(enabled(b)){if(tab)view.setTab(tab);b.click();}},!!enabled(b));}
            function download(label,fmt){row(label,()=>{if(mode.canDownload&&view.api)view.api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[fmt]));},!!mode.canDownload);}
            if(anchor.dataset.sheetMenu==='文件'){
                slot('保存','#slot-btn-save');slot('打印','#slot-btn-print');menu.append(document.createElement('hr'));
                download('下载 Excel 工作簿','XLSX');download('下载 PDF','PDF');
            }else if(anchor.dataset.sheetMenu==='插入'){
                for(const [l,id] of [['图片','insimage'],['图表','inschart'],['链接','inshyperlink'],['复选框','inscheckbox']])slot(l,'#slot-btn-'+id,'ins');
                row('更多插入选项',()=>view.setTab('ins'));
            }else{
                const root=document.documentElement;
                row(root.classList.contains('md-sheet-sidebars')?'收起侧栏':'显示侧栏',()=>{root.classList.toggle('md-sheet-sidebars');view.api?.asc_Resize();});
                slot('数据验证','#slot-btn-data-validation','data');slot('自定义排序','#slot-btn-custom-sort','data');
                for(const [l,id] of [['数据','data'],['公式','formula'],['视图','view'],['保护','protect']])if(bar.querySelector('.panel[data-tab="'+id+'"]'))row(l,()=>view.setTab(id));
            }
            document.body.append(menu);const r=anchor.getBoundingClientRect();
            menu.style.left=Math.max(5,Math.min(innerWidth-menu.offsetWidth-5,r.left))+'px';menu.style.top=Math.max(5,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-5))+'px';
            menu.querySelector('button:not(:disabled)')?.focus();
        }
        home.addEventListener('mousedown',e=>{if(e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target]'))e.preventDefault();});
        home.addEventListener('click',e=>{const a=e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target]');if(!a)return;
            if(a.dataset.sheetMenu)open(a);else{const b=native(target(a));if(enabled(b)){if(a.dataset.tabKey)view.setTab(a.dataset.tabKey);b.click();}}});
        const outside=e=>{if(menu&&!menu.contains(e.target)&&!trigger.contains(e.target))close();};
        const keys=e=>{if(!menu)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}else if(['ArrowUp','ArrowDown'].includes(e.key)){
            e.preventDefault();e.stopPropagation();const all=[...menu.querySelectorAll('button:not(:disabled)')];all[(all.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+all.length)%all.length]?.focus();
        }else if(e.key==='Tab')close();};
        window.addEventListener('keydown',keys,true);document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',close);
        window.addEventListener('pagehide',()=>{locks.disconnect();window.removeEventListener('keydown',keys,true);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',close);close();},{once:true});
    }
    return {bind};
});
