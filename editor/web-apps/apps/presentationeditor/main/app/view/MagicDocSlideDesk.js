/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    const paths={undo:'M9 5 3 11l6 5M4 11h10a6 6 0 0 1 6 6',redo:'m15 5 6 6-6 5m5-5H10a6 6 0 0 0-6 6',text:'M3 5h18m-9 0v15m-4 0h8',shape:'M3 3h12v12H3z M16 10a6 6 0 1 1-6 6',line:'M3 4h7v13h10m-4-4 4 4-4 4',image:'M3 4h18v16H3z M3 17l6-6 4 3 4-5 4 5',format:'m5 15 10-10 4 4L9 19l-6 2z M12 8l4 4',theme:'M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3s0-3 2-3h2c5 0 3-11-6-12z M7 10h1m2-3h1m4 1h1',table:'M3 4h18v16H3z M3 10h18M10 10v10',more:'M4 12h2m5 0h2m5 0h2'};
    function mount({view,rail,button,open,close,pop,groups,file}){
        const root=document.documentElement;root.classList.add('md-slide-desk');
        const ctl=PE.getController('Toolbar'),host=view.el;
        function source(s){return host.querySelector(s);}
        const allowed=s=>{const b=source(s);return !!b&&!b.disabled&&!b.closest('.disabled');};
        const actions=document.createElement('div');actions.className='md-slide-tools';rail.prepend(actions);
        function glyph(b,id){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',paths[id]);svg.append(path);b.prepend(svg);}
        const bindings=[];
        function action(label,id,selector,fn){
            const b=button(label,anchor=>{if(selector&&!allowed(selector))return;close();fn(anchor);},actions);glyph(b,id);
            if(selector)bindings.push([b,selector]);return b;
        }
        const add=button('新建幻灯片',()=>{if(allowed('#slot-addslide button'))ctl.onAddSlide();});
        add.className='md-slide-add';rail.prepend(add);bindings.push([add,'#slot-addslide button']);
        const addOpts=button('⌄',a=>pop(a,[['新建幻灯片',()=>ctl.onAddSlide(),allowed('#slot-addslide button')],['复制当前页',()=>ctl.onDuplicateSlide(),allowed('#slot-addslide button')]]));
        addOpts.className='md-slide-add-opts';addOpts.setAttribute('aria-label','幻灯片操作');add.after(addOpts);
        for(const [label,id] of [['撤销','undo'],['重做','redo']]){const sel='#slot-btn-'+id+' button';action(label,id,sel,()=>source(sel).click());}
        action('文本','text','.slot-instext button',()=>source('.slot-instext button').click());
        const shapes='.slot-combo-insertshape .open-menu';
        action('形状','shape',shapes,b=>{open('ins',b);source(shapes)?.click();});
        action('连接线','line',shapes,b=>pop(b,[['直线','line'],['折线','bentConnector5'],['曲线','curvedConnector3']].map(([l,id])=>[l,()=>ctl.onInsertShape(id),allowed(shapes)])));
        action('图片','image','.slot-insertimg button',b=>pop(b,[['本地图片',()=>ctl.onInsertImageClick('file')],['网络图片',()=>ctl.onInsertImageClick('url')]]));
        action('表格','table','#slot-btn-inserttable button',b=>{open('ins',b);source('#slot-btn-inserttable button').click();});
        action('格式','format',null,b=>open('home',b));
        action('主题','theme',null,b=>open('design',b));
        action('更多','more',null,b=>pop(b,[...groups.querySelectorAll('button')].map(t=>[t.textContent,()=>open(t.dataset.commandGroup,b)])));
        const sync=()=>bindings.forEach(([b,s])=>{b.disabled=!allowed(s);});
        const locks=new MutationObserver(sync);for(const [,s] of bindings){const slot=source(s.split(' ')[0]);if(slot)locks.observe(slot,{attributes:true,subtree:true,childList:true,attributeFilter:['class','disabled']});}sync();
        function surface(){if(!view.api?.WordControl||document.body.classList.contains('theme-type-dark'))return;
            Object.assign(AscCommon.GlobalSkin,{BackgroundColor:'#f7f8fa',BackgroundColorThumbnails:'#ffffff',BackgroundColorThumbnailsActive:'#ffffff',ThumbnailsPageOutlineActive:'#417bff',ThumbnailsPageNumberTextActive:'#386fff'});view.api.updateSkin();}
        const start=()=>{if(view.api?.getCountPages()>0){window.focus();PE.getController('Statusbar').onPreview(0,false,false);}};
        const message=e=>{if(e.origin===location.origin&&e.source===top&&e.data?.type==='magicdoc:start-slides')start();};
        const ready=()=>{surface();sync();
            const w=view.api?.WordControl,split=w?.splitters?.[0];
            if(split?.position>0&&innerWidth>=640){
                const mm=Math.min(190,innerWidth*.17)*25.4/96;split.setPosition(mm);w.onSplitterResize();
            }
            if(top!==parent)top.postMessage({type:'magicdoc:slides-ready'},location.origin);};
        Common.NotificationCenter.on('app:ready',ready);Common.NotificationCenter.on('uitheme:changed',surface);
        if(PE.getController('Main')._isDocReady)ready();
        if(top===parent)button('开始演示',start).className='md-slide-play';
        window.addEventListener('message',message);
        return ()=>{locks.disconnect();root.classList.remove('md-slide-desk');Common.NotificationCenter.off('app:ready',ready);Common.NotificationCenter.off('uitheme:changed',surface);window.removeEventListener('message',message);};
    }
    return {mount};
});
