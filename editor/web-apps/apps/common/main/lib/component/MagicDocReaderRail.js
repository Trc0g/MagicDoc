/* SPDX-License-Identifier: AGPL-3.0-only */
define(['presentationeditor/main/app/view/MagicDocSlideDesk','presentationeditor/main/app/view/MagicDocSlideMedia'],function(SlideDesk,Media){
    'use strict';
    const profiles={
        presentationeditor:['幻灯片','PPTX'],pdfeditor:['PDF','PDF'],visioeditor:['图页','VSDX'],
        documenteditor:['文档','DOCX'],spreadsheeteditor:['工作表','XLSX']
    };
    function mount(view,mode){
        const host=view.el,root=document.documentElement;
        view.releaseReaderRail?.();
        const app=Object.keys(profiles).find(k=>location.pathname.includes('/'+k+'/'));
        if(!app)return;
        const application={presentationeditor:window.PE,pdfeditor:window.PDFE,visioeditor:window.VE,documenteditor:window.DE,spreadsheeteditor:window.SSE}[app];
        const main=()=>application.getController('Main'),apiFor=()=>view.api||main().api;
        const [label,format]=profiles[app],rail=document.createElement('nav');
        rail.className='md-reader-rail';rail.setAttribute('aria-label',label+'工具栏');
        const isSlideDesk=app==='presentationeditor'&&mode.isEdit&&!mode.isRestrictedEdit;
        const isHostedPreview=parent!==top&&!isSlideDesk&&
            (main().editorConfig?.mode==='view'||!mode.isEdit||(app==='pdfeditor'&&!mode.isPDFEdit&&!mode.isPDFAnnotate));
        root.classList.add('md-reader');root.classList.toggle('md-reader-hosted',parent!==top);
        root.classList.toggle('md-reader-preview',isHostedPreview);
        root.classList.toggle('md-slide-preview',app==='presentationeditor'&&isHostedPreview);
        const button=(text,fn,parent=rail)=>{
            const b=document.createElement('button');b.type='button';b.textContent=text;b.onmousedown=e=>e.preventDefault();
            b.onclick=e=>{e.stopPropagation();fn(b);};parent.append(b);return b;
        };
        const badge=document.createElement('span');badge.className='md-reader-kind';badge.textContent=label;rail.append(badge);
        let panel,heading,menu,anchor,originAnchor;
        function close(focus=false){
            originAnchor?.removeAttribute('data-md-origin-anchor');
            panel?.removeAttribute('data-md-command-surface');heading?.remove();menu?.remove();anchor?.setAttribute('aria-expanded','false');
            if(focus)anchor?.focus();panel=heading=menu=anchor=originAnchor=null;
        }
        function position(el,b,w){const r=b.getBoundingClientRect();el.style.setProperty('--md-left',Math.max(8,Math.min(innerWidth-w-8,r.left))+'px');el.style.setProperty('--md-top',Math.max(4,r.bottom+6)+'px');}
        const file=button('菜单',b=>open('file',b));file.className='md-reader-file-btn';file.setAttribute('aria-haspopup','menu');
        const categories=document.createElement('div');categories.className='md-reader-groups';rail.append(categories);
        const zoom=document.createElement('div');zoom.className='md-reader-zoom';rail.append(zoom);
        function scale(dir){
            const api=apiFor();if(!api)return;
            if(dir==='fit')api.zoomFitToWidth?.();else if(api.zoomIn&&api.zoomOut)api[dir==='in'?'zoomIn':'zoomOut']();
            else if(api.asc_setZoom&&api.asc_getZoom)api.asc_setZoom(Math.min(5,Math.max(.1,api.asc_getZoom()+(dir==='in'?.1:-.1))));
        }
        button('−',()=>scale('out'),zoom).setAttribute('aria-label','缩小');
        if(format!=='XLSX')button('适合宽度',()=>scale('fit'),zoom);
        button('＋',()=>scale('in'),zoom).setAttribute('aria-label','放大');
        const access=document.createElement('span');access.className='md-reader-access';
        access.textContent=mode.isRestrictedEdit?'受限编辑':main().editorConfig?.mode==='view'||!mode.isEdit?'只读':'编辑';rail.append(access);
        host.prepend(rail);
        function buttons(){
            if(isHostedPreview)return;
            const live=[...host.querySelectorAll('.box-tabs .ribtab>a[data-tab]')].filter(a=>a.dataset.tab!=='file'&&a.dataset.tab!=='plugins'&&a.dataset.tab!=='review'&&a.parentElement.style.display!=='none'&&view.getTab(a.dataset.tab)?.length);
            const key=live.map(a=>a.dataset.tab+':'+a.dataset.title).join('|');if(categories.dataset.key===key)return;
            categories.dataset.key=key;categories.replaceChildren();
            for(const a of live){const b=button(a.dataset.title||a.textContent,el=>open(a.dataset.tab,el),categories);
                b.dataset.commandGroup=a.dataset.tab;b.setAttribute('aria-haspopup','dialog');}
        }
        function open(key,b,title){
            if(!key){close();return;}
            if(!b&&key==='home'){close();return;}
            b=b||categories.querySelector('[data-command-group="'+CSS.escape(key)+'"]')||file;
            if(anchor===b&&(menu||panel?.dataset.tab===key)){close(true);return;}
            close();
            if(key==='file'){
                anchor=file;menu=document.createElement('div');menu.className='md-reader-menu';menu.setAttribute('role','menu');
                const add=(text,fn)=>button(text,()=>{close();fn();},menu).setAttribute('role','menuitem');
                const api=apiFor(),permissions=main().appOptions||mode;
                if(permissions.canDownloadOrigin&&api?.asc_DownloadOrigin)add('下载原文件',()=>api.asc_DownloadOrigin());
                if(permissions.canDownload&&api?.asc_DownloadAs&&Asc.c_oAscFileType[format]!=null)add('下载 '+format,()=>api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[format])));
                if(permissions.canPrint&&api?.asc_Print)add('打印',()=>api.asc_Print(new Asc.asc_CDownloadOptions(null,Common.Utils.isChrome||Common.Utils.isOpera)));
                add('返回工作台',()=>window.top.location.assign('/studio/'));
                document.body.append(menu);position(menu,file,178);menu.firstChild.focus();
            }else{
                const target=view.getTab(key)?.[0];if(!target)return;
                // The SDK retains ownership, permissions and listeners of every control.
                // Only its presentation changes: commands live in an anchored drawer.
                const label=title||(key==='review'?'审阅':b.textContent);
                anchor=b;panel=target;panel.dataset.mdCommandSurface='';panel.setAttribute('aria-label',label);
                heading=document.createElement('header');heading.className='md-reader-heading';heading.textContent=label;
                button('×',()=>close(true),heading).setAttribute('aria-label','关闭工具面板');panel.prepend(heading);
                position(panel,b,360);heading.lastChild.focus();
                view.fireEvent('tab:active:before',[key]);view.fireEvent('tab:active',[key]);Common.NotificationCenter.trigger('tab:active',[key]);
                if(app==='presentationeditor'){
                    panel.classList.add('md-slide-commands');
                    const galleries={design:'主题',ins:'形状',transit:'切换效果',animate:'动画效果'};
                    for(const combo of panel.querySelectorAll('.group > .combo-dataview')){
                        const btn=combo.querySelector(':scope > .button .open-menu');
                        if(!btn)continue;
                        btn.dataset.mdGallery=galleries[key]||'选择样式';
                        btn.setAttribute('aria-label',btn.dataset.mdGallery);
                    }
                    for(const pen of panel.querySelectorAll('[id^="slot-btn-draw-pen-"]')){
                        const n=Number(pen.id.split('-').pop())+1,b=pen.querySelector('.inner-box-icon');
                        if(b){b.dataset.mdPen='画笔 '+n;b.setAttribute('aria-label',b.dataset.mdPen);}
                    }
                }
            }
            anchor?.setAttribute('aria-expanded','true');
        }
        function openOrigin(key,b,selector,width=300){
            const target=view.getTab(key)?.[0];if(!target)return;
            const control=target.querySelector(selector);
            const slot=control?.closest('#slot-btn-inserttable,.slot-combo-insertshape,.btn-slot,.combo-dataview');
            if(!control||!slot)return;
            if(anchor===b&&originAnchor===slot){close(true);return;}
            close();
            anchor=b;panel=target;originAnchor=slot;
            panel.dataset.mdCommandSurface='origin';
            slot.dataset.mdOriginAnchor='';
            position(panel,b,width);
            view.fireEvent('tab:active:before',[key]);view.fireEvent('tab:active',[key]);Common.NotificationCenter.trigger('tab:active',[key]);
            anchor.setAttribute('aria-expanded','true');
            control.click();
        }
        view.readerNavigation=open;
        function pop(b,entries,style){close();anchor=b;menu=document.createElement('div');menu.className='md-reader-menu';if(style)menu.classList.add(style);menu.setAttribute('role','menu');
            function addItem([label,fn,enabled=true,preview],parent){
                const item=button(label,()=>{close();fn();},parent);
                item.disabled=!enabled;item.setAttribute('role','menuitem');
                if(preview){const image=document.createElement('img');image.src=preview;image.alt='';item.prepend(image);}
            }
            for(const entry of entries){
                if(!Array.isArray(entry[1])){addItem(entry,menu);continue;}
                const [label,items]=entry,group=document.createElement('div'),title=document.createElement('strong');
                group.setAttribute('role','group');group.setAttribute('aria-label',label);
                title.textContent=label;group.append(title);menu.append(group);
                items.forEach(item=>addItem(item,group));
            }
            document.body.append(menu);position(menu,b,menu.offsetWidth);anchor.setAttribute('aria-expanded','true');menu.querySelector('button:not(:disabled)')?.focus();}
        const outside=e=>{
            if(!anchor)return;
            if(originAnchor&&e.target.closest('.dropdown-menu')){
                setTimeout(()=>{if(originAnchor&&!originAnchor.querySelector('.open'))close();},0);
                return;
            }
            if(!rail.contains(e.target)&&!panel?.contains(e.target)&&!menu?.contains(e.target)&&!e.target.closest('.dropdown-menu,.asc-window,.modals-mask'))close();
        };
        const keys=e=>{if(anchor&&e.key==='Escape'&&!panel?.querySelector('.open')&&!Common.Utils.ModalWindow.isVisible()){e.preventDefault();close(true);}};
        const resize=()=>close(),observer=new MutationObserver(buttons);
        if(view.$boxpanels[0])observer.observe(view.$boxpanels[0],{childList:true});
        const tabs=host.querySelector('.box-tabs .tabs');if(tabs)observer.observe(tabs,{childList:true,subtree:true,attributes:true,attributeFilter:['style']});
        buttons();document.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',keys);window.addEventListener('resize',resize);window.addEventListener('blur',resize);
        const releaseMedia=app==='presentationeditor'?Media.playback(view):null;
        const releaseDesk=isSlideDesk?SlideDesk.mount({view,rail,button,open,openOrigin,close,pop,groups:categories,file}):null;
        let releasePreviewLayout=null;
        if(isHostedPreview){
            const syncPreviewLayout=()=>requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
            Common.NotificationCenter.on('app:ready',syncPreviewLayout);
            syncPreviewLayout();
            releasePreviewLayout=()=>Common.NotificationCenter.off('app:ready',syncPreviewLayout);
        }
        let releaseSlideLayout=null;
        if(app==='presentationeditor'){
            let patchedW=null,origRecalc=null,origResize2=null,origCheckHor=null,resizeQueued=false;
            const attachSlideLayout=()=>{
                const api=apiFor(),w=api?.WordControl;
                if(!w||patchedW===w)return;
                patchedW=w;
                const syncBounds=()=>{
                    const collapsed=!w.splitters?.[1]||w.splitters[1].position<=1.5;
                    const horShown=!!w.m_bIsHorScrollVisible&&w.m_oScrollHor?.HtmlElement?.style.display!=='none';
                    const bottom=horShown?(w.ScrollWidthMm||0):0;
                    let changed=false;
                    if(w.m_oMainContent?.Bounds&&collapsed&&(w.m_oMainContent.Bounds.B!==0||!w.m_oMainContent.Bounds.isAbsB)){
                        w.m_oMainContent.Bounds.B=0;w.m_oMainContent.Bounds.isAbsB=true;changed=true;
                    }
                    if(w.m_oPanelRight?.Bounds&&w.m_oPanelRight.Bounds.B!==bottom){w.m_oPanelRight.Bounds.B=bottom;changed=true;}
                    if(w.m_oMainView?.Bounds&&w.m_oMainView.Bounds.B!==bottom){w.m_oMainView.Bounds.B=bottom;changed=true;}
                    if(w.m_oBottomPanesContainer?.HtmlElement)w.m_oBottomPanesContainer.HtmlElement.style.visibility=collapsed?'hidden':'';
                    return changed;
                };
                const queueResize=()=>{if(resizeQueued)return;resizeQueued=true;requestAnimationFrame(()=>{resizeQueued=false;api.Resize?.();});};
                if(typeof w.recalculateMainContentBounds==='function'){
                    origRecalc=w.recalculateMainContentBounds;
                    w.recalculateMainContentBounds=function(){const r=origRecalc.apply(this,arguments);syncBounds();return r;};
                }
                if(typeof w.OnResize2==='function'){
                    origResize2=w.OnResize2;
                    w.OnResize2=function(){syncBounds();return origResize2.apply(this,arguments);};
                }
                if(typeof w.checkNeedHorScroll==='function'){
                    origCheckHor=w.checkNeedHorScroll;
                    w.checkNeedHorScroll=function(){const r=origCheckHor.apply(this,arguments);if(syncBounds())queueResize();return r;};
                }
                if(syncBounds())queueResize();
            };
            Common.NotificationCenter.on('app:ready',attachSlideLayout);
            if(main()._isDocReady)attachSlideLayout();
            releaseSlideLayout=()=>{
                Common.NotificationCenter.off('app:ready',attachSlideLayout);
                if(patchedW){
                    if(origRecalc)patchedW.recalculateMainContentBounds=origRecalc;
                    if(origResize2)patchedW.OnResize2=origResize2;
                    if(origCheckHor)patchedW.checkNeedHorScroll=origCheckHor;
                    patchedW=null;
                }
            };
        }
        let releaseSlidePreview=null;
        if(app==='presentationeditor'&&isHostedPreview){
            const startSlide=(fromCurrent=false)=>{
                const api=apiFor();if(!api||api.getCountPages?.()<=0)return;
                window.focus();PE.getController('Statusbar')?.onPreview?.(fromCurrent?api.getCurrentPage():0,false,fromCurrent);
            };
            const onSlideMessage=e=>{
                if(e.origin!==location.origin||e.source!==top)return;
                if(e.data?.type==='magicdoc:start-slides')startSlide(e.data.fromCurrent===true);
                else if(e.data?.type==='magicdoc:end-slides'&&PE.getController('Viewport')?.previewPanel?.isVisible())apiFor()?.EndDemonstration?.();
            };
            const blockSlideSelect=e=>{
                const mainView=e.target?.closest?.('#id_main_view');
                if(!mainView)return;
                const mainEl=document.getElementById('id_main');
                if(getComputedStyle(e.target).cursor==='pointer'||(mainEl&&getComputedStyle(mainEl).cursor==='pointer'))return;
                window.focus();
                e.preventDefault();e.stopImmediatePropagation();
            };
            const syncSlideSkin=()=>{
                const api=apiFor();if(!api?.WordControl||document.body.classList.contains('theme-type-dark'))return;
                Object.assign(AscCommon.GlobalSkin,{BackgroundColor:'#f4f5f4',BackgroundColorThumbnails:'#ffffff',BackgroundColorThumbnailsActive:'#ffffff',ThumbnailsPageOutlineActive:'#1a1a1a',ThumbnailsPageOutlineHover:'#b8b8b8',ThumbnailsPageNumberTextActive:'#1a1a1a'});
                api.updateSkin();
            };
            const announceSlides=()=>{syncSlideSkin();top.postMessage({type:'magicdoc:slides-ready'},location.origin);};
            Common.NotificationCenter.on('app:ready',announceSlides);
            Common.NotificationCenter.on('uitheme:changed',syncSlideSkin);
            if(main()._isDocReady)announceSlides();
            window.addEventListener('message',onSlideMessage);
            for(const ev of ['pointerdown','mousedown','dblclick','contextmenu'])document.addEventListener(ev,blockSlideSelect,true);
            releaseSlidePreview=()=>{Common.NotificationCenter.off('app:ready',announceSlides);Common.NotificationCenter.off('uitheme:changed',syncSlideSkin);window.removeEventListener('message',onSlideMessage);for(const ev of ['pointerdown','mousedown','dblclick','contextmenu'])document.removeEventListener(ev,blockSlideSelect,true);};
        }
        view.releaseReaderRail=()=>{releasePreviewLayout?.();releaseSlideLayout?.();releaseSlidePreview?.();releaseDesk?.();releaseMedia?.();close();rail.remove();observer.disconnect();document.removeEventListener('pointerdown',outside,true);
            window.removeEventListener('resize',resize);window.removeEventListener('blur',resize);window.removeEventListener('keydown',keys);delete view.readerNavigation;delete view.releaseReaderRail;root.classList.remove('md-reader','md-reader-hosted','md-reader-preview','md-slide-preview');};
    }
    return {mount};
});
