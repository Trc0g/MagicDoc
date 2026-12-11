/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    function bind(view,home){
        // These are renderer settings shared by sheets, not workbook formats.
        let original,frame;
        function draw(){
            const ws=view.api?.wb?.getWorksheet(),s=ws?.settings;if(!s)return;
            if(!original)original=[s.cells.defaultState.border,s.activeCellBorderColor];
            const dark=document.body.classList.contains('theme-type-dark');
            s.updateStyle();
            if(!dark){
                const [normal,selected,hover]=s.header.style;
                normal.background=s.getCColor('#f2f3f7');normal.border=s.getCColor('#e0e1e4');normal.color=s.getCColor('#424953');
                selected.background=s.getCColor('#dfe8ff');selected.border=s.getCColor('#4277ff');selected.color=s.getCColor('#234c9a');
                hover.background=s.getCColor('#e9edf5');
            }
            s.cells.defaultState.border=dark?original[0]:s.getCColor('#e0e1e4');
            s.activeCellBorderColor=dark?original[1]:s.getCColor('#3778f6');
            ws.draw();
        }
        const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
        for(const ev of ['app:ready','uitheme:changed'])Common.NotificationCenter.on(ev,schedule);
        schedule();
        const combos=[
            ['#slot-field-fontname','cmbFontName','字体列表'],
            ['#slot-field-fontsize','cmbFontSize','字号'],
            ['#slot-btn-format','cmbNumberFormat','数字格式']
        ];
        function position(el,menu){
            const r=el.getBoundingClientRect(),top=r.bottom+3;
            menu.style.setProperty('--md-list-top',top+'px');
            menu.style.setProperty('--md-list-left',Math.max(4,Math.min(r.left,innerWidth-menu.offsetWidth-5))+'px');
            menu.style.setProperty('--md-list-height',Math.max(40,Math.min(menu.getAttribute('aria-label')==='字体列表'?innerHeight:410,innerHeight-top-9))+'px');
        }
        const observers=[],updates=[];
        for(const [selector,field,title] of combos){
            const slot=home.querySelector(selector);if(!slot)continue;
            const update=records=>{
                if(!records.some(r=>r.target.classList.contains('combobox')))return;
                const el=slot.querySelector('.combobox.open'),combo=view[field];if(!el||!combo)return;
                const menu=el.querySelector('.dropdown-menu');if(!menu)return;
                menu.classList.add('md-sheet-options');menu.setAttribute('aria-label',title);
                const current=combo.getRawValue();
                for(const li of menu.querySelectorAll(':scope > li[id]')){
                    const record=combo.store.get(li.id),a=li.querySelector('a');if(!record||!a)continue;
                    const name=record.get('name')||record.get('displayValue')||record.get('value');
                    if(selector==='#slot-field-fontname'){const label=name===view.api?.getDefaultFontFamily?.()?'默认':({'Noto Sans SC':'思源黑体（Noto Sans SC）','文泉驛正黑':'文泉驿正黑','AR PL UKai CN':'文鼎楷体（简体）'}[name]||name);a.dataset.fontName=label;a.title=name;a.setAttribute('aria-label',label);}
                    li.classList.toggle('md-current',String(name)===String(current));
                }
                position(el,menu);
                combo.scroller?.update?.();
            };
            const ob=new MutationObserver(update);ob.observe(slot,{subtree:true,attributes:true,attributeFilter:['class']});observers.push(ob);
            updates.push(()=>{const el=slot.querySelector('.combobox.open');if(el)position(el,el.querySelector('.dropdown-menu'));});
        }
        const align=()=>updates.forEach(fn=>fn());
        const scroller=home.querySelector('.md-sheet-pane[data-sheet-pane="home"]')||home;
        scroller.addEventListener('scroll',align);window.addEventListener('resize',align);
        window.addEventListener('pagehide',()=>{cancelAnimationFrame(frame);for(const ev of ['app:ready','uitheme:changed'])Common.NotificationCenter.off(ev,schedule);
            observers.forEach(o=>o.disconnect());scroller.removeEventListener('scroll',align);window.removeEventListener('resize',align);},{once:true});
    }
    return {bind};
});
