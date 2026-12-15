/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/component/MagicDocCombo','presentationeditor/main/app/view/MagicDocSlidePanels','presentationeditor/main/app/view/MagicDocSlideMedia','presentationeditor/main/app/view/MagicDocSlideIcons'],function(MagicDocCombo,Panels,Media,Icons){
    'use strict';
    const paths={
        undo:'M9 5 3 11l6 5M4 11h10a6 6 0 0 1 6 6',
        redo:'m15 5 6 6-6 5m5-5H10a6 6 0 0 0-6 6',
        text:'M3 5h18m-9 0v15m-4 0h8',
        shape:'M3 3h12v12H3z M16 10a6 6 0 1 1-6 6',
        line:'M3 4h7v13h10m-4-4 4 4-4 4',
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
            const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
            svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
            path.setAttribute('d',paths[id]);svg.append(path);b.prepend(svg);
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
        const panels=Panels.mount(view,ctl,layoutName);

        // Left persistent quick actions in row 1: + 新建幻灯片 ⌄ | 撤销 重做
        const quick=document.createElement('div');quick.className='md-slide-quick';tabRow.append(quick);
        const add=button('新建幻灯片',()=>{if(allowed('#slot-addslide button'))ctl.onAddSlide();},quick);
        add.className='md-slide-add';bindings.push([add,'#slot-addslide button']);
        const addOpts=button('',anchor=>{
            const layouts=PE.getCollection('SlideLayouts').models.map(layout=>[
                layoutName(layout),()=>ctl.onAddSlide(layout.get('data').idx),allowed('#slot-addslide button'),layout.get('imageUrl')
            ]);
            pop(anchor,[...layouts,['复制当前页',()=>ctl.onDuplicateSlide(),allowed('#slot-addslide button')]],'md-slide-layouts');
        },quick);
        addOpts.className='md-slide-add-opts';addOpts.setAttribute('aria-label','幻灯片操作');addOpts.setAttribute('aria-haspopup','menu');
        const caret=document.createElementNS('http://www.w3.org/2000/svg','svg');
        caret.setAttribute('viewBox','0 0 12 12');caret.setAttribute('aria-hidden','true');
        const caretPath=document.createElementNS(caret.namespaceURI,'path');
        caretPath.setAttribute('d','M3 4.5 6 7.5 9 4.5');caret.append(caretPath);addOpts.append(caret);
        bindings.push([addOpts,'#slot-addslide button']);
        sep(quick);
        for(const [label,id] of [['撤销','undo'],['重做','redo']]){
            const sel='#slot-btn-'+id+' button';
            const b=addBtn(quick,'',id,sel,()=>source(sel).click(),'md-slide-icon-btn');
            b.title=label;b.setAttribute('aria-label',label);
        }

        // Tab bar in row 1
        const tabNav=document.createElement('div');tabNav.className='md-slide-tabs';tabNav.setAttribute('role','tablist');tabRow.append(tabNav);
        const tabDefs=[['home','开始'],['ins','插入'],['design','设计'],['transit','切换'],['animate','动画'],['draw','绘图'],['view','视图']];
        const tabBtns=new Map(),panes=new Map();
        const parkedSlots=[],claimed=new Set();

        function claimSlots(pane,groups){
            groups.forEach((sels,idx)=>{
                if(idx>0)sep(pane);
                const wrap=document.createElement('div');wrap.className='md-slide-native-group';pane.append(wrap);
                for(const sel of sels){
                    if(claimed.has(sel))continue;
                    const slot=source(sel);
                    if(!slot)continue;
                    claimed.add(sel);
                    parkedSlots.push([slot,slot.parentNode,slot.nextSibling]);
                    if(sel.startsWith('#slot-btn-draw-pen-')){
                        const n=Number(sel.split('-').pop())+1,b=slot.querySelector('.inner-box-icon');
                        if(b){b.dataset.mdPen='画笔 '+n;b.setAttribute('aria-label',b.dataset.mdPen);}
                    }
                    wrap.append(slot);
                }
            });
        }

        // Build panes
        for(const [id,label] of tabDefs){
            const t=button(label,()=>selectTab(id),tabNav);
            t.className='md-slide-tab';t.setAttribute('role','tab');t.dataset.slideTab=id;
            tabBtns.set(id,t);
            const pane=document.createElement('div');pane.className='md-slide-pane';pane.dataset.slidePane=id;pane.hidden=true;
            bodyRow.append(pane);panes.set(id,pane);
        }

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
        addBtn(insPane,'图片','image',imageButton,()=>ctl.onInsertImageClick('file'),'md-slide-cmd');
        addBtn(insPane,'表格','table',tableBtn,b=>openOrigin('ins',b,tableBtn,240),'md-slide-cmd');
        sep(insPane);
        addBtn(insPane,'图表','chart','#slot-btn-insertchart button',()=>source('#slot-btn-insertchart button').click(),'md-slide-cmd');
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
        addBtn(insPane,'符号','symbol',symbol,()=>source(symbol).click(),'md-slide-cmd');
        addBtn(insPane,'页眉页脚','header','#slot-btn-editheader button',()=>source('#slot-btn-editheader button').click(),'md-slide-cmd');
        addBtn(insPane,'批注','comment','.slot-comment button',()=>source('.slot-comment button').click(),'md-slide-cmd');

        // 3. 设计 (design): layout, background popover, color scheme popover, native themes, slide size
        const designPane=panes.get('design');
        addBtn(designPane,'版式','layout','#slot-changeslide button',anchor=>{
            const layouts=PE.getCollection('SlideLayouts').models.map(layout=>[
                layoutName(layout),()=>ctl.onChangeSlide(layout.get('data').idx),allowed('#slot-changeslide button'),layout.get('imageUrl')
            ]);
            pop(anchor,layouts,'md-slide-layouts');
        },'md-slide-cmd');
        addBtn(designPane,'背景','format',null,b=>panels.open('背景',b),'md-slide-cmd');
        addBtn(designPane,'主题配色','theme',null,b=>panels.open('主题',b),'md-slide-cmd');
        addBtn(designPane,'内置主题','layout','#slot-field-styles .open-menu',b=>openOrigin('design',b,'#slot-field-styles .open-menu',420),'md-slide-cmd');
        addBtn(designPane,'幻灯片尺寸','size','#slot-btn-slidesize button',b=>openOrigin('design',b,'#slot-btn-slidesize button',240),'md-slide-cmd');

        // 4. 切换 (transit) & 5. 动画 (animate): gallery picker + flat native timing/effect controls
        const transitPane=panes.get('transit');
        addBtn(transitPane,'切换效果','transit','#transit-field-effects .open-menu',b=>openOrigin('transit',b,'#transit-field-effects .open-menu',420),'md-slide-cmd');
        const animatePane=panes.get('animate');
        addBtn(animatePane,'动画效果','animate','#animation-field-effects .open-menu',b=>openOrigin('animate',b,'#animation-field-effects .open-menu',420),'md-slide-cmd');

        // Lazy native slot groups for 切换, 动画, 绘图, 视图
        const transitGroups=[
            ['#transit-button-parameters','#transit-button-preview'],
            ['#transit-duration','#transit-spin-duration','#transit-checkbox-startonclick','#transit-checkbox-delay','#transit-spin-delay'],
            ['#transit-button-apply']
        ];
        const animateGroups=[
            ['#animation-button-add-effect','#animation-button-parameters','#animation-button-preview'],
            ['#animation-label-start','#animation-start','#animation-trigger'],
            ['#animation-duration','#animation-spin-duration','#animation-delay','#animation-spin-delay'],
            ['#animation-repeat','#animation-spin-repeat','#animation-checkbox-rewind'],
            ['#animation-moveearlier','#animation-movelater','#animation-button-pane']
        ];
        const drawGroups=[['#slot-btn-draw-select','#slot-btn-draw-pen-0','#slot-btn-draw-pen-1','#slot-btn-draw-pen-2','#slot-btn-draw-eraser']];
        const viewGroups=[
            ['#slot-btn-normal','#slot-btn-slide-master'],
            ['#slot-chk-notes','#slot-chk-rulers','#slot-btn-guides','#slot-btn-gridlines'],
            ['#slot-btn-fts','#slot-btn-ftw']
        ];
        const hydrateLazy=id=>{
            const pane=panes.get(id);
            if(!pane||pane.dataset.hydrated)return;
            const map={transit:transitGroups,animate:animateGroups,draw:drawGroups,view:viewGroups}[id];
            if(!map)return;
            if(map.flat().some(sel=>source(sel))){
                if(pane.children.length)sep(pane);
                claimSlots(pane,map);
                pane.dataset.hydrated='1';
            }
        };

        const sync=()=>bindings.forEach(([b,s])=>{b.disabled=!allowed(s);});
        const locks=new MutationObserver(sync);
        for(const [,s] of bindings){const slot=source(s.split(' ')[0]);if(slot)locks.observe(slot,{attributes:true,subtree:true,childList:true,attributeFilter:['class','disabled']});}

        let activeTab='home';
        function selectTab(id){
            close();panels.close();
            activeTab=id;
            hydrateLazy(id);
            for(const [k,t] of tabBtns)t.setAttribute('aria-selected',String(k===id));
            for(const [k,p] of panes)p.hidden=k!==id;
            view.fireEvent('tab:active:before',[id]);view.fireEvent('tab:active',[id]);Common.NotificationCenter.trigger('tab:active',[id]);
            sync();
        }
        selectTab('home');

        function surface(){
            if(!view.api?.WordControl||document.body.classList.contains('theme-type-dark'))return;
            Object.assign(AscCommon.GlobalSkin,{BackgroundColor:'#f4f5f4',BackgroundColorThumbnails:'#ffffff',BackgroundColorThumbnailsActive:'#ffffff',ThumbnailsPageOutlineActive:'#1a1a1a',ThumbnailsPageOutlineHover:'#b8b8b8',ThumbnailsPageNumberTextActive:'#1a1a1a'});
            view.api.updateSkin();
        }
        const start=(fromCurrent=false)=>{if(view.api?.getCountPages()>0){
            window.focus();PE.getController('Statusbar').onPreview(fromCurrent?view.api.getCurrentPage():0,false,fromCurrent);
        }};
        const message=e=>{if(e.origin===location.origin&&e.source===top&&e.data?.type==='magicdoc:start-slides')start(e.data.fromCurrent===true);};
        const ready=()=>{
            surface();hydrateLazy(activeTab);sync();
            const w=view.api?.WordControl,split=w?.splitters?.[0];
            if(split?.position>0&&innerWidth>=640){
                const mm=Math.min(190,innerWidth*.17)*25.4/96;split.setPosition(mm);w.onSplitterResize();
            }
            if(top!==parent)top.postMessage({type:'magicdoc:slides-ready'},location.origin);
        };
        Common.NotificationCenter.on('app:ready',ready);Common.NotificationCenter.on('uitheme:changed',surface);
        if(PE.getController('Main')._isDocReady)ready();
        if(top===parent)button('开始演示',()=>start(),tabRow).className='md-slide-play';
        const rightMenu=document.getElementById('right-menu');
        const rightPanel=rightMenu?.querySelector('.right-panel');
        if(rightPanel&&!rightPanel.querySelector('.md-right-panel-head')){
            const head=document.createElement('div');head.className='md-right-panel-head';
            const title=document.createElement('span');title.textContent='属性设置';
            const x=document.createElement('button');x.type='button';x.textContent='×';x.setAttribute('aria-label','关闭属性面板');x.title='关闭';
            x.onclick=()=>{const act=rightMenu.querySelector('.tool-menu-btns button.active');if(act)act.click();else PE.getController('RightMenu')?.rightmenu?.onBtnMenuClick?.(null);requestAnimationFrame(()=>view.api?.Resize?.());};
            head.append(title,x);rightPanel.prepend(head);
        }
        const rightObserver=rightMenu?new MutationObserver(()=>requestAnimationFrame(()=>view.api?.Resize())):null;
        if(rightMenu)rightObserver.observe(rightMenu,{attributes:true,attributeFilter:['style']});
        window.addEventListener('message',message);
        return ()=>{
            destroyCombos();
            rightObserver?.disconnect();
            for(const [slot,parent,next] of parkedSlots)parent?.insertBefore(slot,next);
            panels.destroy();locks.disconnect();root.classList.remove('md-slide-desk');
            Common.NotificationCenter.off('app:ready',ready);Common.NotificationCenter.off('uitheme:changed',surface);
            window.removeEventListener('message',message);
        };
    }
    return {mount};
});
