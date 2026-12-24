/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/util/MagicDocStudio','common/main/lib/component/MagicDocCombo','common/main/lib/component/MagicDocRibbonCore','common/main/lib/component/MagicDocIcons','presentationeditor/main/app/view/MagicDocSlidePanels','presentationeditor/main/app/view/MagicDocSlideMedia','presentationeditor/main/app/view/MagicDocSlideIcons','presentationeditor/main/app/view/MagicDocSlideSkin'],function(Studio, MagicDocCombo,RibbonCore,IconsHelper,Panels,Media,Icons,SlideSkin){
    'use strict';
    const paths={
        undo:IconsHelper.PATHS.undo,
        redo:IconsHelper.PATHS.redo,
        back:'M19 12H5m6-6-6 6 6 6',
        text:'M3 5h18m-9 0v15m-4 0h8',
        shape:'M3 3h12v12H3z M16 10a6 6 0 1 1-6 6',
        line:'M3 4h7v13h10m-4-4 4 4-4 4',
        draw:'M15.5 3.5a2.1 2.1 0 0 1 3 3L9 16l-4 1 1-4z M4 20c2.5-1.8 4.5 1.8 7 0s4.5 1.8 7 0',
        image:'M3 4h18v16H3z M3 17l6-6 4 3 4-5 4 5',
        table:'M3 4h18v16H3z M3 10h18M10 10v10',
        chart:'M4 20V10h4v10M10 20V4h4v16M16 20v-7h4v7',
        icon:'m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z',
        emoji:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M8 14q4 5 8 0 M8 9h1m6 0h1',
        media:'M3 5h13v14H3z M16 10l5-3v10l-5-3',
        link:'M10 13a5 5 0 0 0 7.5.5l2.5-2.5a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7.5-.5L4 13a5 5 0 0 0 7 7l1.5-1.5',
        equation:'M18 5H6l6 7-6 7h12',
        symbol:'M12 4a6 6 0 1 0 3.5 10.9L15 19h4M8.5 14.9 9 19H5',
        header:'M4 4h16v16H4z M4 9h16',
        comment:'M20 14.5a6 6 0 0 1-6 6H4v-7.8a8.3 8.3 0 0 1 16-3.4zM8 10h8m-8 4h5',
        layout:'M3 4h18v16H3z M3 10h18M10 10v10',
        format:'m5 15 10-10 4 4L9 19l-6 2z M12 8l4 4',
        theme:'M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3s0-3 2-3h2c5 0 3-11-6-12z M7 10h1m2-3h1m4 1h1',
        size:'M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4',
        transit:'M4 6h10v12H4z M16 9l4 3-4 3',
        animate:'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
        applyAll:'M8 8h12v12H8z M4 16V4h12'
    };
    function mount({view,rail,button,open,openOrigin,close,pop}){
        const root=document.documentElement;root.classList.add('md-slide-desk');
        const ctl=PE.getController('Toolbar'),host=view.el;
        const source=s=>host.querySelector(s);
        const allowed=s=>{const b=source(s);return !!b&&!b.disabled&&!b.closest('.disabled');};
        const glyph=(b,id)=>{
            b.prepend(IconsHelper.createSvg(paths[id]));
        };
        const sep=parent=>{const s=document.createElement('span');s.className='md-slide-sep';s.setAttribute('aria-hidden','true');parent.append(s);};

        // Two-row structure: compact tab strip on top + single-row tools below.
        const tabRow=document.createElement('div');tabRow.className='md-slide-tabrow';
        const bodyRow=document.createElement('div');bodyRow.className='md-slide-tools';
        rail.prepend(tabRow,bodyRow);

        const bindings=[];
        const addBtn=(parent,label,id,selector,fn,cls)=>{
            const b=button(label,anchor=>{if(selector&&!allowed(selector))return;close();fn(anchor);},parent);
            if(cls)b.className=cls;
            if(id)glyph(b,id);
            if(selector)bindings.push([b,selector]);
            return b;
        };

        const layoutNames={
            'Title Slide':'标题幻灯片','Title and Content':'标题和内容','Section Header':'章节标题',
            'Two Content':'两栏内容','Comparison':'比较','Title Only':'仅标题','Blank':'空白',
            'Content with Caption':'内容与说明','Picture with Caption':'图片与说明',
            'Title and Vertical Text':'标题与竖排文本','Vertical Title and Text':'竖排标题与文本'
        };
        const layoutName=layout=>layoutNames[layout.get('title')]||layout.get('title');
        const panels=Panels.mount(view,ctl,layoutName,openOrigin);

        // Left persistent quick actions in row 1: + 新建幻灯片 ⌄ (or ← 退出母版 in master mode) | 撤销 重做
        const quick=document.createElement('div');quick.className='md-slide-quick';tabRow.append(quick);
        const add=button('新建幻灯片',()=>{if(allowed('#slot-addslide button'))ctl.onAddSlide();},quick);
        add.className='md-slide-add';bindings.push([add,'#slot-addslide button']);
        const addOpts=button('',anchor=>{
            const layouts=PE.getCollection('SlideLayouts').models.map(layout=>[
                layoutName(layout),()=>ctl.onAddSlide(layout.get('data').idx),allowed('#slot-addslide button'),layout.get('imageUrl')
            ]);
            pop(anchor,[...layouts,['复制当前页',()=>ctl.onDuplicateSlide(),allowed('#slot-addslide button'),null,'md-slide-layout-action']],'md-slide-layouts');
        },quick);
        addOpts.className='md-slide-add-opts';addOpts.setAttribute('aria-label','幻灯片操作');addOpts.setAttribute('aria-haspopup','menu');
        addOpts.append(IconsHelper.createSvg('caretDown',null,'0 0 12 12'));
        bindings.push([addOpts,'#slot-addslide button']);
        const exitMasterBtn=button('退出母版',()=>{
            close();panels.close();
            PE.getController('ViewTab')?.changeViewMode('normal');
        },quick);
        exitMasterBtn.className='md-slide-exit-master';exitMasterBtn.hidden=true;
        glyph(exitMasterBtn,'back');
        sep(quick);
        for(const [label,id] of [['撤销','undo'],['重做','redo']]){
            const sel='#slot-btn-'+id+' button';
            const b=addBtn(quick,'',id,sel,()=>source(sel).click(),'md-slide-icon-btn');
            b.title=label;b.setAttribute('aria-label',label);
        }

        // Tab bar in row 1
        const tabNav=document.createElement('div');tabNav.className='md-slide-tabs';tabNav.setAttribute('role','tablist');tabRow.append(tabNav);
        const tabDefs=[['slideMaster','幻灯片母版'],['home','开始'],['ins','插入'],['design','设计'],['transit','切换'],['animate','动画'],['view','视图']];
        const tabBtns=new Map(),panes=new Map();
        const slotClaimer=RibbonCore.createSlotClaimer(host,'md-slide-sep');
        const claimSlots=(pane,groups)=>slotClaimer.claimGroups(pane,groups,'md-slide-native-group');

        // Build panes
        for(const [id,label] of tabDefs){
            const t=button(label,()=>selectTab(id),tabNav);
            t.className='md-slide-tab';t.setAttribute('role','tab');t.dataset.slideTab=id;
            if(id==='slideMaster')t.hidden=true;
            tabBtns.set(id,t);
            const pane=document.createElement('div');pane.className='md-slide-pane';pane.dataset.slidePane=id;pane.hidden=true;
            bodyRow.append(pane);panes.set(id,pane);
        }
        RibbonCore.bindTabKeyboard(tabBtns.values(),btn=>selectTab(btn.dataset.slideTab));

        // 1. 开始 (home): native text formatting, lists, alignment, arrange, replace
        const homeGroups=[
            ['#slot-field-fontname','#slot-field-fontsize','#slot-btn-bold','#slot-btn-italic','#slot-btn-underline','#slot-btn-strikeout','#slot-btn-superscript','#slot-btn-subscript','#slot-btn-fontcolor','#slot-btn-highlight','#slot-btn-clearstyle'],
            ['#slot-btn-markers','#slot-btn-numbering','#slot-btn-decoffset','#slot-btn-incoffset','#slot-btn-halign','#slot-btn-valign','#slot-btn-linespace'],
            ['#slot-btn-arrange-shape','#slot-btn-align-shape','#slot-btn-replace']
        ];
        claimSlots(panes.get('home'),homeGroups);
        const destroyCombos=MagicDocCombo.bind(view,panes.get('home'),bodyRow,[
            ['#slot-field-fontname','cmbFontName','字体列表'],
            ['#slot-field-fontsize','cmbFontSize','字号']
        ]);

        // 2. 插入 (ins): all insert tools flat, zero duplicates
        const insPane=panes.get('ins');
        const insShapes='section[data-tab="ins"] .slot-combo-insertshape .open-menu',shapes='.slot-combo-insertshape .open-menu';
        const imageButton='.slot-insertimg button',symbol='#slot-btn-inssymbol button',tableBtn='#slot-btn-inserttable button';
        const emojiGroups=[
            ['表情',['😀','🙂','👍','👏','🎉','❤️','😁','😊','🤔','😅','😎','🙌']],
            ['工具',['🔧','🔨','📎','📌','🔍','🔑','📏','💡']],
            ['优先级',['🔴','🟠','🟡','🟢','🔵','🟣']],
            ['任务',['✅','❌','⌛','📅','📋','🎯','🚧','🏁']]
        ];
        addBtn(insPane,'文本','text','.slot-instext button',()=>source('.slot-instext button').click(),'md-slide-cmd');
        addBtn(insPane,'形状','shape',insShapes,b=>openOrigin('ins',b,'.slot-combo-insertshape .open-menu',380),'md-slide-cmd');
        addBtn(insPane,'连接线','line',shapes,b=>pop(b,[['折线','bentConnector5'],['曲线','curvedConnector3'],['多段线','polyline2'],['直线','line']].map(([l,id])=>[l,()=>ctl.onInsertShape(id),allowed(shapes)]),'md-slide-compact'),'md-slide-cmd');
        const drawPen='#slot-btn-draw-pen-0 button';
        const drawMenuOpts={width:176,heading:false};
        const drawBtn=button('手绘',b=>{
            if(!allowed(drawPen))return;
            panels.close();
            open('draw',b,'手绘',drawMenuOpts);
        },insPane);
        drawBtn.className='md-slide-cmd';
        drawBtn.setAttribute('aria-haspopup','true');
        drawBtn.setAttribute('aria-expanded','false');
        glyph(drawBtn,'draw');
        bindings.push([drawBtn,drawPen]);
        const onDrawStart=()=>drawBtn.setAttribute('aria-pressed','true');
        const onDrawStop=()=>drawBtn.setAttribute('aria-pressed','false');
        Common.NotificationCenter.on('draw:start',onDrawStart);
        Common.NotificationCenter.on('draw:stop',onDrawStop);
        addBtn(insPane,'图片','image',imageButton,()=>ctl.onInsertImageClick('file'),'md-slide-cmd');
        addBtn(insPane,'表格','table',tableBtn,b=>openOrigin('ins',b,tableBtn,240),'md-slide-cmd');
        sep(insPane);
        addBtn(insPane,'图表','chart','#slot-btn-insertchart button',b=>openOrigin('ins',b,'#slot-btn-insertchart button',364),'md-slide-cmd');
        addBtn(insPane,'图标','icon',shapes,b=>{
            const enabled=allowed(shapes);
            const quickShapes=[['五角星','star5'],['爱心','heart'],['闪电','lightningBolt'],['向右箭头','rightArrow']];
            pop(b,[...Icons.menu(view.api,allowed(imageButton)),['常用形状',quickShapes.map(([name,id])=>[name,()=>ctl.onInsertShape(id),enabled])]],'md-slide-icons');
        },'md-slide-cmd');
        addBtn(insPane,'表情','emoji',symbol,b=>pop(b,emojiGroups.map(([name,faces])=>[
            name,faces.map(face=>[face,()=>ctl.insertSymbol('Segoe UI Emoji',face.codePointAt(0),false),allowed(symbol)])
        ]),'md-slide-emoji'),'md-slide-cmd');
        addBtn(insPane,'媒体','media',imageButton,()=>Media.choose(view.api,()=>allowed(imageButton)),'md-slide-cmd');
        sep(insPane);
        addBtn(insPane,'链接','link','#slot-btn-insertlink button',()=>source('#slot-btn-insertlink button').click(),'md-slide-cmd');
        addBtn(insPane,'公式','equation','#slot-btn-insertequation button',()=>source('#slot-btn-insertequation button').click(),'md-slide-cmd');
        addBtn(insPane,'符号','symbol',symbol,b=>openOrigin('ins',b,symbol,200),'md-slide-cmd');
        addBtn(insPane,'页眉页脚','header','#slot-btn-editheader button',()=>source('#slot-btn-editheader button').click(),'md-slide-cmd');
        addBtn(insPane,'批注','comment','.slot-comment button',()=>source('.slot-comment button').click(),'md-slide-cmd');

        // 3. 设计 (design): inline theme strip + more themes, color schemes, background, layout, slide size, master
        const designPane=panes.get('design');
        const themeStrip=document.createElement('div');
        themeStrip.className='md-slide-themes';
        themeStrip.setAttribute('role','group');
        themeStrip.setAttribute('aria-label','内置主题');
        themeStrip.hidden=true;
        designPane.append(themeStrip);
        const themeStore=PE.getCollection('SlideThemes');
        const syncThemeActive=activeId=>{
            const cur=activeId!==undefined?activeId:ctl._state?.themeId;
            for(const b of themeStrip.querySelectorAll('.md-slide-theme-thumb')){
                b.setAttribute('aria-pressed',String(cur!==undefined&&String(b.dataset.themeId)===String(cur)));
            }
        };
        const renderThemes=()=>{
            const models=(themeStore?.models||[]).slice(0,5);
            themeStrip.replaceChildren();
            themeStrip.hidden=!models.length;
            const dis=!allowed('#slot-field-styles .open-menu');
            for(const m of models){
                const tid=m.get('themeId'), tip=m.get('tip')||'主题', img=m.get('imageUrl'), off=m.get('offsety')||0;
                const b=document.createElement('button');
                b.type='button';b.className='md-slide-theme-thumb';b.dataset.themeId=String(tid);
                b.title=tip;b.setAttribute('aria-label',tip);b.disabled=dis;
                const thumb=document.createElement('span');thumb.className='item-theme';
                if(img)thumb.style.backgroundImage='url('+img+')';
                thumb.style.backgroundPosition='0 -'+off+'px';
                b.append(thumb);
                b.onclick=e=>{
                    e.stopPropagation();
                    if(!allowed('#slot-field-styles .open-menu'))return;
                    close();panels.close();
                    ctl.onListThemeSelect(view.listTheme,m);
                    syncThemeActive(tid);
                };
                themeStrip.append(b);
            }
            syncThemeActive();
        };
        themeStore?.on('reset',renderThemes);
        addBtn(designPane,'更多主题','layout','#slot-field-styles .open-menu',b=>openOrigin('design',b,'#slot-field-styles .open-menu',420),'md-slide-cmd');
        sep(designPane);
        addBtn(designPane,'主题配色','theme',null,b=>panels.open('主题',b),'md-slide-cmd');
        addBtn(designPane,'背景','format',null,b=>panels.open('背景',b),'md-slide-cmd');
        sep(designPane);
        addBtn(designPane,'版式','layout','#slot-changeslide button',anchor=>{
            const layouts=PE.getCollection('SlideLayouts').models.map(layout=>[
                layoutName(layout),()=>ctl.onChangeSlide(layout.get('data').idx),allowed('#slot-changeslide button'),layout.get('imageUrl')
            ]);
            pop(anchor,layouts,'md-slide-layouts');
        },'md-slide-cmd');
        addBtn(designPane,'幻灯片尺寸','size','#slot-btn-slidesize button',b=>openOrigin('design',b,'#slot-btn-slidesize button',240),'md-slide-cmd');
        let activeTab='home',prevNormalTab=null,exitMasterTarget=null,inMasterMode=false,masterTipTimer=0;
        const syncMaster=forceMode=>{
            const viewCtl=PE.getController('ViewTab');
            const isMaster=typeof forceMode==='boolean'?forceMode:forceMode==='master'?true:forceMode==='normal'?false:!!viewCtl?._state?.slideMasterMode;
            const wasMaster=inMasterMode;
            inMasterMode=isMaster;
            const masterTab=tabBtns.get('slideMaster');
            if(masterTab)masterTab.hidden=!isMaster;
            for(const id of ['transit','animate']){
                const t=tabBtns.get(id);
                if(t)t.hidden=isMaster;
            }
            add.hidden=isMaster;
            addOpts.hidden=isMaster;
            exitMasterBtn.hidden=!isMaster;
            if(isMaster){
                Common.UI.TooltipManager?.closeTip?.('masterTab');
                clearTimeout(masterTipTimer);
                masterTipTimer=setTimeout(()=>Common.UI.TooltipManager?.closeTip?.('masterTab'),150);
            }else if(wasMaster){
                const fallback=activeTab==='slideMaster'?(prevNormalTab&&prevNormalTab!=='slideMaster'?prevNormalTab:'home'):activeTab;
                prevNormalTab=null;
                exitMasterTarget=fallback;
                queueMicrotask(()=>{exitMasterTarget=null;});
                if(activeTab!==fallback)selectTab(fallback);
            }
        };
        const onTabVisible=(name,visible)=>{
            if(name==='slideMaster')syncMaster(!!visible);
        };
        const viewTabView=PE.getController('ViewTab')?.view;
        viewTabView?.on('viewmode:change',syncMaster);
        Common.NotificationCenter.on('tab:visible',onTabVisible);
        renderThemes();

        // 4. 切换 (transit) & 5. 动画 (animate): gallery picker + flat native timing/effect controls
        const transitPane=panes.get('transit');
        addBtn(transitPane,'切换效果','transit','#transit-field-effects .open-menu',b=>openOrigin('transit',b,'#transit-field-effects .open-menu',420),'md-slide-cmd');
        const animatePane=panes.get('animate');
        addBtn(animatePane,'动画效果','animate','#animation-field-effects .open-menu',b=>openOrigin('animate',b,'#animation-field-effects .open-menu',420),'md-slide-cmd');
        addBtn(panes.get('view'),'批注','comment',null,()=>RibbonCore.toggleCommentsPanel(PE),'md-slide-cmd');

        // Lazy native slot groups for 幻灯片母版, 切换, 动画, 视图
        const slideMasterGroups=[
            ['span.btn-slot#id-toolbar-btn-add-slide-master','span.btn-slot#id-toolbar-btn-add-layout'],
            ['span.btn-slot#tlbtn-insertplaceholder'],
            ['span.btn-slot#slot-chk-title','span.btn-slot#slot-chk-footers']
        ];
        const transitGroups=[
            ['#transit-button-parameters','#transit-button-preview'],
            ['#transit-duration','#transit-spin-duration','#transit-checkbox-startonclick','#transit-checkbox-delay','#transit-spin-delay'],
            ['#transit-button-apply']
        ];
        const animateGroups=[
            ['#animation-button-parameters','#animation-button-preview'],
            ['#animation-label-start','#animation-start','#animation-trigger'],
            ['#animation-duration','#animation-spin-duration','#animation-delay','#animation-spin-delay'],
            ['#animation-repeat','#animation-spin-repeat','#animation-checkbox-rewind'],
            ['#animation-moveearlier','#animation-movelater','#animation-button-pane']
        ];
        const viewGroups=[
            ['#slot-btn-normal','#slot-btn-slide-master'],
            ['#slot-chk-notes','#slot-chk-rulers','#slot-btn-guides','#slot-btn-gridlines'],
            ['#slot-btn-fts','#slot-btn-ftw']
        ];
        const hydrateLazy=id=>{
            const pane=panes.get(id);
            if(!pane||pane.dataset.hydrated)return;
            const map={slideMaster:slideMasterGroups,transit:transitGroups,animate:animateGroups,view:viewGroups}[id];
            if(!map)return;
            if(map.flat().some(sel=>source(sel))){
                if(pane.children.length)sep(pane);
                claimSlots(pane,map);
                pane.dataset.hydrated='1';
            }
        };

        const sync=()=>{
            bindings.forEach(([b,s])=>{b.disabled=!allowed(s);});
            const themesDisabled=!allowed('#slot-field-styles .open-menu');
            for(const b of themeStrip.querySelectorAll('.md-slide-theme-thumb'))b.disabled=themesDisabled;
            syncThemeActive();
            syncMaster();
        };
        const locks=new MutationObserver(sync);
        const observedSlots=new Set();
        const observeBindings=()=>{
            for(const [,s] of bindings){
                const slot=source(s.split(' ')[0]);
                if(slot&&!observedSlots.has(slot)){
                    observedSlots.add(slot);
                    locks.observe(slot,{attributes:true,subtree:true,childList:true,attributeFilter:['class','disabled']});
                }
            }
        };
        observeBindings();

        function selectTab(id){
            close();panels.close();
            activeTab=id;
            hydrateLazy(id);
            for(const [k,t] of tabBtns)t.setAttribute('aria-selected',String(k===id));
            for(const [k,p] of panes)p.hidden=k!==id;
            RibbonCore.fireTabActive(view,id);
            sync();
        }
        const baseNavigation=view.readerNavigation;
        view.readerNavigation=(key,b,title,opts)=>{
            if(key==='draw'){
                selectTab('ins');
                if(allowed(drawPen))open('draw',drawBtn,'手绘',drawMenuOpts);
                return;
            }
            if(key==='slideMaster'){
                if(activeTab!=='slideMaster')prevNormalTab=activeTab;
                syncMaster(true);
                selectTab('slideMaster');
                return;
            }
            if(!b&&panes.has(key)){
                if(key==='home'&&exitMasterTarget){
                    const target=exitMasterTarget;
                    exitMasterTarget=null;
                    if(activeTab!==target)selectTab(target);
                    return;
                }
                selectTab(key);
                return;
            }
            baseNavigation?.(key,b,title,opts);
        };
        selectTab('home');

        const getApi=()=>view.api;
        const surface=()=>SlideSkin.syncSlideSkin(getApi);
        const start=(fromCurrent=false)=>SlideSkin.startSlideshow(getApi,fromCurrent);
        const releaseIPC=SlideSkin.bindSlideshowIPC(getApi);
        const ready=()=>{
            surface();hydrateLazy(activeTab);renderThemes();observeBindings();sync();
            const w=view.api?.WordControl,split=w?.splitters?.[0];
            if(split?.position>0&&innerWidth>=640){
                const mm=Math.min(190,innerWidth*.17)*25.4/96;split.setPosition(mm);w.onSplitterResize();
            }
            if(Studio.host)Studio.send({type:'magicdoc:slides-ready'});
        };
        Common.NotificationCenter.on('app:ready',ready);Common.NotificationCenter.on('uitheme:changed',surface);
        if(PE.getController('Main')._isDocReady)ready();
        if(!Studio.host)button('开始演示',()=>start(),tabRow).className='md-slide-play';
        const releaseRightPanel=RibbonCore.mountRightPanel(PE,getApi,{showTabs:false});
        return ()=>{
            destroyCombos();
            releaseRightPanel();
            releaseIPC();
            slotClaimer.restore();
            clearTimeout(masterTipTimer);
            if(view.readerNavigation!==baseNavigation)view.readerNavigation=baseNavigation;
            Common.NotificationCenter.off('draw:start',onDrawStart);
            Common.NotificationCenter.off('draw:stop',onDrawStop);
            Common.NotificationCenter.off('tab:visible',onTabVisible);
            themeStore?.off('reset',renderThemes);
            viewTabView?.off('viewmode:change',syncMaster);
            panels.destroy();locks.disconnect();root.classList.remove('md-slide-desk');
            Common.NotificationCenter.off('app:ready',ready);Common.NotificationCenter.off('uitheme:changed',surface);
        };
    }
    return {mount};
});
