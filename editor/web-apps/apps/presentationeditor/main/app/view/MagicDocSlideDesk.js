/* SPDX-License-Identifier: AGPL-3.0-only */
define(['presentationeditor/main/app/view/MagicDocSlidePanels','presentationeditor/main/app/view/MagicDocSlideMedia','presentationeditor/main/app/view/MagicDocSlideIcons'],function(Panels,Media,Icons){
    'use strict';
    const paths={icon:'m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z',emoji:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M8 14q4 5 8 0 M8 9h1m6 0h1',media:'M3 5h13v14H3z M16 10l5-3v10l-5-3',undo:'M9 5 3 11l6 5M4 11h10a6 6 0 0 1 6 6',redo:'m15 5 6 6-6 5m5-5H10a6 6 0 0 0-6 6',text:'M3 5h18m-9 0v15m-4 0h8',shape:'M3 3h12v12H3z M16 10a6 6 0 1 1-6 6',line:'M3 4h7v13h10m-4-4 4 4-4 4',image:'M3 4h18v16H3z M3 17l6-6 4 3 4-5 4 5',format:'m5 15 10-10 4 4L9 19l-6 2z M12 8l4 4',theme:'M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3s0-3 2-3h2c5 0 3-11-6-12z M7 10h1m2-3h1m4 1h1',table:'M3 4h18v16H3z M3 10h18M10 10v10',draw:'M12 19l7-7 3 3-7 7-3-3z M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z',transit:'M4 6h10v12H4z M16 9l4 3-4 3',animate:'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',more:'M4 12h2m5 0h2m5 0h2'};
    function mount({view,rail,button,open,openOrigin,close,pop,groups,file}){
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
        const layoutNames={
            'Title Slide':'标题幻灯片','Title and Content':'标题和内容','Section Header':'章节标题',
            'Two Content':'两栏内容','Comparison':'比较','Title Only':'仅标题','Blank':'空白',
            'Content with Caption':'内容与说明','Picture with Caption':'图片与说明',
            'Title and Vertical Text':'标题与竖排文本','Vertical Title and Text':'竖排标题与文本'
        };
        const layoutName=layout=>layoutNames[layout.get('title')]||layout.get('title');
        const panels=Panels.mount(view,ctl,layoutName);
        const addOpts=button('',anchor=>{
            const layouts=PE.getCollection('SlideLayouts').models.map(layout=>[
                layoutName(layout),()=>ctl.onAddSlide(layout.get('data').idx),allowed('#slot-addslide button'),layout.get('imageUrl')
            ]);
            pop(anchor,[...layouts,['复制当前页',()=>ctl.onDuplicateSlide(),allowed('#slot-addslide button')]],'md-slide-layouts');
        });
        addOpts.className='md-slide-add-opts';addOpts.setAttribute('aria-label','幻灯片操作');
        addOpts.setAttribute('aria-haspopup','menu');
        const caret=document.createElementNS('http://www.w3.org/2000/svg','svg');
        caret.setAttribute('viewBox','0 0 12 12');caret.setAttribute('aria-hidden','true');
        const caretPath=document.createElementNS(caret.namespaceURI,'path');
        caretPath.setAttribute('d','M3 4.5 6 7.5 9 4.5');caret.append(caretPath);addOpts.append(caret);
        add.after(addOpts);bindings.push([addOpts,'#slot-addslide button']);
        function sep(){const s=document.createElement('span');s.className='md-slide-sep';s.setAttribute('aria-hidden','true');actions.append(s);}
        for(const [label,id] of [['撤销','undo'],['重做','redo']]){const sel='#slot-btn-'+id+' button';action(label,id,sel,()=>source(sel).click());}
        sep();
        const textBar=document.createElement('div');textBar.className='md-slide-text-format';actions.append(textBar);
        const parkedSlots=[];
        for(const sel of ['#slot-field-fontname','#slot-field-fontsize','#slot-btn-bold','#slot-btn-italic','#slot-btn-underline','#slot-btn-fontcolor','#slot-btn-halign']){
            const slot=source(sel);
            if(!slot)continue;
            parkedSlots.push([slot,slot.parentNode,slot.nextSibling]);
            textBar.append(slot);
        }
        sep();
        action('文本','text','.slot-instext button',()=>source('.slot-instext button').click());
        const insShapes='section[data-tab="ins"] .slot-combo-insertshape .open-menu', shapes='.slot-combo-insertshape .open-menu';
        action('形状','shape',insShapes,b=>openOrigin('ins',b,'.slot-combo-insertshape .open-menu',380));
        const imageButton='.slot-insertimg button',symbol='#slot-btn-inssymbol button',tableBtn='#slot-btn-inserttable button';
        action('图片','image',imageButton,()=>ctl.onInsertImageClick('file'));
        action('表格','table',tableBtn,b=>openOrigin('ins',b,tableBtn,240));
        sep();
        action('绘图','draw',null,b=>open('draw',b));
        action('切换','transit',null,b=>open('transit',b));
        action('动画','animate',null,b=>open('animate',b));
        action('格式','format',null,b=>panels.open('格式',b));
        action('主题','theme',null,b=>panels.open('主题',b));
        sep();
        const emojiGroups=[
            ['表情',['😀','🙂','👍','👏','🎉','❤️','😁','😊','🤔','😅','😎','🙌']],
            ['工具',['🔧','🔨','📎','📌','🔍','🔑','📏','💡']],
            ['优先级',['🔴','🟠','🟡','🟢','🔵','🟣']],
            ['任务',['✅','❌','⌛','📅','📋','🎯','🚧','🏁']]
        ];
        const openConnectors=b=>pop(b,[['折线','bentConnector5'],['曲线','curvedConnector3'],['多段线','polyline2'],['直线','line']].map(([l,id])=>[l,()=>ctl.onInsertShape(id),allowed(shapes)]),'md-slide-compact');
        const openIcons=b=>{
            const enabled=allowed(shapes);
            const quickShapes=[['五角星','star5'],['爱心','heart'],['闪电','lightningBolt'],['向右箭头','rightArrow']];
            pop(b,[...Icons.menu(view.api,allowed(imageButton)),['常用形状',quickShapes.map(([name,id])=>[name,()=>ctl.onInsertShape(id),enabled])]],'md-slide-icons');
        };
        const openEmoji=b=>pop(b,emojiGroups.map(([name,faces])=>[
            name,faces.map(face=>[face,()=>ctl.insertSymbol('Segoe UI Emoji',face.codePointAt(0),false),allowed(symbol)])
        ]),'md-slide-emoji');
        const promoted=new Set(['draw','transit','animate','design','review']);
        action('更多','more',null,b=>pop(b,[
            ...[...groups.querySelectorAll('button')]
                .filter(t=>!promoted.has(t.dataset.commandGroup))
                .map(t=>{const label=t.dataset.commandGroup==='review'?'审阅':t.textContent;return [label,()=>open(t.dataset.commandGroup,b,label)];}),
            ['连接线',()=>openConnectors(b),allowed(shapes)],
            ['图标',()=>openIcons(b),allowed(shapes)],
            ['表情',()=>openEmoji(b),allowed(symbol)],
            ['媒体',()=>Media.choose(view.api,()=>allowed(imageButton)),allowed(imageButton)]
        ],'md-slide-compact'));
        const sync=()=>bindings.forEach(([b,s])=>{b.disabled=!allowed(s);});
        const locks=new MutationObserver(sync);for(const [,s] of bindings){const slot=source(s.split(' ')[0]);if(slot)locks.observe(slot,{attributes:true,subtree:true,childList:true,attributeFilter:['class','disabled']});}sync();
        function surface(){if(!view.api?.WordControl||document.body.classList.contains('theme-type-dark'))return;
            Object.assign(AscCommon.GlobalSkin,{BackgroundColor:'#f4f5f4',BackgroundColorThumbnails:'#ffffff',BackgroundColorThumbnailsActive:'#ffffff',ThumbnailsPageOutlineActive:'#1a1a1a',ThumbnailsPageOutlineHover:'#b8b8b8',ThumbnailsPageNumberTextActive:'#1a1a1a'});view.api.updateSkin();}
        const start=(fromCurrent=false)=>{if(view.api?.getCountPages()>0){
            window.focus();PE.getController('Statusbar').onPreview(fromCurrent?view.api.getCurrentPage():0,false,fromCurrent);
        }};
        const message=e=>{if(e.origin===location.origin&&e.source===top&&e.data?.type==='magicdoc:start-slides')start(e.data.fromCurrent===true);};
        const ready=()=>{surface();sync();
            const w=view.api?.WordControl,split=w?.splitters?.[0];
            if(split?.position>0&&innerWidth>=640){
                const mm=Math.min(190,innerWidth*.17)*25.4/96;split.setPosition(mm);w.onSplitterResize();
            }
            if(top!==parent)top.postMessage({type:'magicdoc:slides-ready'},location.origin);};
        Common.NotificationCenter.on('app:ready',ready);Common.NotificationCenter.on('uitheme:changed',surface);
        if(PE.getController('Main')._isDocReady)ready();
        if(top===parent)button('开始演示',()=>start()).className='md-slide-play';
        window.addEventListener('message',message);
        return ()=>{for(const [slot,parent,next] of parkedSlots)parent?.insertBefore(slot,next);panels.destroy();locks.disconnect();root.classList.remove('md-slide-desk');Common.NotificationCenter.off('app:ready',ready);Common.NotificationCenter.off('uitheme:changed',surface);window.removeEventListener('message',message);};
    }
    return {mount};
});
