/* SPDX-License-Identifier: AGPL-3.0-only */
define(['documenteditor/main/app/view/MagicDocInsertPickers','documenteditor/main/app/view/MagicDocColorMenu'], function (pickers,colorMenu) {
    'use strict';
    const tabs = [['home','开始'],['ins','插入'],['layout','页面'],['links','引用'],['review','审阅'],['view','视图']];
    const styles = [['Normal','正文',14],['Title','标题',30],['Subtitle','副标题',24],
        ...[1,2,3,4,5,6].map((n,i)=>['Heading '+n,'标题 '+n,[22,19,17,15,14,13][i]])];
    const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;};
    const filePaths={
        save:'M4 3h13l3 3v15H4z M8 3v7h8V3 M8 21v-7h8v7',
        rename:'m5 15-1 5 5-1L20 8l-4-4z M13 7l4 4',
        download:'M12 3v12m-5-5 5 5 5-5 M4 16v4h16v-4',
        copy:'M9 8h11v13H9z M16 5V3H4v14h2',
        print:'M7 8V3h10v5 M7 17H3V9h18v8h-4 M7 14h10v7H7z',
        history:'M3 5v5h5 M3.5 10a8.5 8.5 0 1 1 1 7 M12 7v5l3 2',
        info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z M12 11v6 M12 7v.5',
        layout:'M3 4h18v16H3z M3 9h18 M7 6.5h1m2 0h1',
        tabs:'M3 5h18v14H3z M3 10h18 M9 5v5',
        search:'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0z M15 15l6 6',
        settings:'M5 3h10l4 4v14H5z M9 10v7m6-7v7 M8 13h8'
    };
    function icon(id) {
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        if(id.startsWith('file:')){
            const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',filePaths[id.slice(5)]);
            svg.setAttribute('class','md-file-icon');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.append(path);return svg;
        }
        const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#'+id);
        svg.setAttribute('class','icon md-cmd-icon');svg.setAttribute('aria-hidden','true');svg.append(use);return svg;
    }
    function mount(view,api,home){
        const root=document.documentElement, toolbar=view.el, ctl=DE.getController('Toolbar');
        let pro=true, currentStyle='Normal', trigger=null, popup=null, sub=null, owner=null,commandPanel=null,commandHeading=null;
        let mode='compact';
        try {const saved=localStorage.getItem('magicdoc.word.ribbon');if(['pro','compact','hidden'].includes(saved))mode=saved;}catch(_){}
        const enabled=sel=>{const btn=toolbar.querySelector(sel);return !!btn&&!btn.disabled&&!btn.classList.contains('disabled');};
        const complete=()=>Common.NotificationCenter.trigger('edit:complete',view);
        const cmd=(label,glyph,selector,action,children)=>({label,glyph,selector,action,children});
        const image=type=>DE.getController('HeaderFooterTab').onInsertImageClick(null,{value:type});
        const links=()=>DE.getController('Links'), text=()=>view.btnInsertText;
        const items=[
          cmd('图片','btn-insertimage','.slot-insertimage button',null,[cmd('本地图片',null,null,()=>image('file')),cmd('网络图片',null,null,()=>image('url'))]),
          cmd('形状','btn-insertshape','#slot-btn-insshape button',null,p=>pickers.shapes(p,ctl.getApplication().getCollection('ShapeGroups'),type=>{
              close();if(!enabled('#slot-btn-insshape button'))return;
              view.btnInsertShape.toggle(true,true);ctl._addAutoshape(true,type);ctl._isAddingShape=true;
              if(view.btnInsertText.pressed)view.btnInsertText.toggle(false,true);
              Common.NotificationCenter.trigger('edit:complete',view,view.btnInsertShape);
          })),
          cmd('链接','btn-hyperlink','.slot-inshyperlink button',()=>links().onHyperlinkClick()),
          cmd('表格','btn-inserttable','#slot-btn-instable button',null,p=>pickers.table(p,(c,r)=>{close();if(enabled('#slot-btn-instable button'))ctl.onTablePickerSelect(null,c,r);},
              ()=>{close();if(enabled('#slot-btn-instable button'))ctl.onInsertTableClick(null,{value:'custom'});})),
          cmd('文本框','btn-textbox','#slot-btn-instext button',()=>{text().toggle(true,true);ctl.onBtnInsertTextClick(text());}),
          cmd('书签','btn-bookmark','#slot-btn-bookmarks button',()=>links().onBookmarksClick()),
          cmd('公式','btn-equation','#slot-btn-insequation button',()=>ctl.onInsertEquationClick()),
          cmd('符号','btn-symbol','#slot-btn-inssymbol button',()=>ctl.onInsertSymbolClick()),
          cmd('分页符','btn-page-break','.btn-pagebreak button',()=>ctl.onClickPageBreak('page')),
          cmd('空白页','btn-blank-page','#slot-btn-blankpage button',()=>ctl.onBtnBlankPageClick(view.btnBlankPage))
        ];
        // Reuse the glyph that this build actually registers for each control.
        for(const item of items){const use=toolbar.querySelector(item.selector)?.querySelector('use');const href=use?.getAttribute('href')||use?.getAttribute('xlink:href');if(href)item.glyph=href.slice(1);}
        function close(refocus=false){commandHeading?.remove();commandPanel?.removeAttribute('data-md-sheet-panel');commandPanel=commandHeading=null;sub?.remove();popup?.remove();trigger?.setAttribute('aria-expanded','false');
            if(refocus){if(trigger?.id==='id_target_cursor')document.getElementById('area_id')?.focus();else trigger?.focus();}sub=popup=trigger=owner=null;}
        function position(panel,anchor,side=false){
            const a=anchor.getBoundingClientRect(),r=panel.getBoundingClientRect(),m=6;
            let x=side?a.right+3:a.left, y=side?a.top:a.bottom+5;
            if(x+r.width>innerWidth-m)x=side?a.left-r.width-3:innerWidth-r.width-m;
            panel.style.left=Math.max(m,x)+'px';panel.style.top=Math.max(m,Math.min(y,innerHeight-r.height-m))+'px';
        }
        const focusFirst=el=>el?.querySelector('button:not(:disabled)')?.focus();
        const useStyle=rec=>{api.put_Style(rec);complete();};
        function entry(parent,item,anchor){
            const b=node('button','md-fly-row');b.type='button';b.setAttribute('role',item.style?'menuitemradio':'menuitem');
            b.disabled=!!item.disabled||!!item.selector&&!enabled(item.selector);
            if(item.divide)b.classList.add('md-section-start');
            if(item.style){b.setAttribute('aria-checked',String(currentStyle===item.style));const check=node('span','md-mark',currentStyle===item.style?'✓':'');b.append(check);}
            else if(item.ext){const badge=node('span','md-format-badge',item.ext);badge.dataset.ext=item.ext;b.append(badge);}
            else if(item.glyph)b.append(icon(item.glyph));
            const label=node('span','md-fly-label',item.label);if(item.size){label.style.fontSize=item.size+'px';label.style.fontWeight=item.style==='Normal'?'400':'600';b.classList.add('md-preview-row');}
            b.append(label);
            if(item.layout){b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(item.checked));if(item.checked)b.append(node('span','md-mark','✓'));}
            if(item.children){b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');b.append(node('span','md-chevron','›'));}
            else if(item.label==='链接')b.append(node('small','md-shortcut',/Mac/.test(navigator.platform)?'⌘ K':'Ctrl K'));
            function expand(focus){if(owner!==b){sub?.remove();owner?.setAttribute('aria-expanded','false');owner=b;sub=makePanel(item.children,true);position(sub,b,true);b.setAttribute('aria-expanded','true');}if(focus)focusFirst(sub);}
            b.onpointerenter=()=>{if(parent===popup){if(item.children&&!b.disabled)expand(false);else{sub?.remove();sub=null;owner?.setAttribute('aria-expanded','false');owner=null;}}};
            b.onclick=()=>{if(b.disabled)return;if(item.children){expand(true);return;}const button=trigger;close();item.action?.(button||anchor);};
            b.onkeydown=e=>{if(e.key==='ArrowRight'&&item.children){e.preventDefault();expand(true);}};
            parent.append(b);
        }
        function makePanel(entries,isSub=false){
            const p=node('div','md-fly');p.setAttribute('role','menu');
            p.addEventListener('mousedown',e=>e.preventDefault());
            p.onkeydown=e=>{if(e.key==='Escape'||(e.key==='ArrowLeft'&&isSub)){e.preventDefault();if(isSub){sub.remove();sub=null;owner?.focus();owner?.setAttribute('aria-expanded','false');owner=null;}else close(true);return;}
                const all=[...p.querySelectorAll('button:not(:disabled)')],i=all.indexOf(document.activeElement);
                if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();all[e.key==='Home'?0:e.key==='End'?all.length-1:(i+(e.key==='ArrowUp'?-1:1)+all.length)%all.length]?.focus();}
                if(e.key==='Tab')close();};
            document.body.append(p);if(typeof entries==='function')entries(p);else for(const item of entries)entry(p,item,trigger);return p;
        }
        function show(anchor,entries,focus=false,panelClass){if(trigger===anchor){close();return;}close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            popup=makePanel(entries);if(panelClass)popup.classList.add(panelClass);position(popup,anchor);if(focus)focusFirst(popup);}
        function records(extended){const store=view.listStyles?.menuPicker?.store;const list=store?.models||[];
            const extras=list.filter(r=>!styles.some(s=>s[0]===r.get('title')));
            const out=styles.filter(s=>!list.length||list.some(r=>r.get('title')===s[0])).map(([style,label,size])=>({style,label,size,action:()=>useStyle(style)}));
            if(extended)extras.forEach(r=>out.push({style:r.get('title'),label:r.get('tip')||r.get('title'),size:14,action:()=>useStyle(r.get('title'))}));
            else if(extras.length)out.push(cmd('显示更多样式',null,null,a=>show(a,records(true),true)));
            return out;
        }
        const fontBtn=home.querySelector('.md-font-trigger'),sizeInput=home.querySelector('.md-point input'),sizeBtn=home.querySelector('[data-md-menu="字号"]');
        const typography=()=>api.get_TextProps()?.get_TextPr();
        function defaultFont(){
            const doc=api.WordControl.m_oLogicDocument;
            return doc.GetStyles().Get_DefaultTextPr()?.RFonts?.Ascii?.Name||doc.GetTheme?.()?.themeElements?.fontScheme?.minorFont?.latin||'Arial';
        }
        function syncType(){
            const prop=typography(),font=prop?.get_FontFamily()?.get_Name();
            fontBtn.firstChild.textContent=font===defaultFont()?'默认':font||'—';
            if(document.activeElement!==sizeInput)sizeInput.value=prop?.get_FontSize()??'';
        }
        function locksType(){fontBtn.disabled=view.cmbFontName.isDisabled();sizeBtn.disabled=sizeInput.disabled=view.cmbFontSize.isDisabled();}
        const typeObserver=new MutationObserver(locksType);
        for(const combo of [view.cmbFontName,view.cmbFontSize])if(combo.el)typeObserver.observe(combo.el,{subtree:true,attributes:true,attributeFilter:['class','disabled']});
        locksType();
        Common.NotificationCenter.on('fonts:change',syncType);
        api.asc_registerCallback('asc_onFontSize',syncType);
        api.asc_registerCallback('asc_onFocusObject',syncType);
        window.addEventListener('pagehide',()=>{typeObserver.disconnect();Common.NotificationCenter.off('fonts:change',syncType);},{once:true});
        function setSize(n){if(n>=1&&n<=300&&!view.cmbFontSize.isDisabled()){ctl.onFontSizeSelect(view.cmbFontSize,{value:n});sizeInput.value=String(n);}}
        function typeMenu(anchor,kind,focus=false){
            const current=typography(),font=current?.get_FontFamily()?.get_Name(),size=current?.get_FontSize(),base=defaultFont();
            show(anchor,p=>{
                p.classList.add('md-type-list','md-list-'+kind);p.setAttribute('aria-label',kind==='font'?'字体列表':kind==='size'?'字号列表':'段落样式列表');
                function option(text,active,fn,badge){
                    const b=node('button','md-type-option');b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(active));
                    if(badge){const i=node('i','',badge);i.setAttribute('aria-hidden','true');b.append(i);}
                    b.append(node('span','',text));b.onclick=()=>{close();fn();};p.append(b);
                }
                if(kind==='font'){
                    p.append(node('div','md-type-heading','字体列表'));
                    const family=n=>{if(!view.cmbFontName.isDisabled()){ctl.onFontNameSelect(view.cmbFontName,{name:n});syncType();}};
                    option('默认',font===base,()=>family(base));
                    const fonts=new Set(view.cmbFontName.store.pluck('name').filter(Boolean));if(font)fonts.add(font);
                    const prefer=['宋体','SimSun','微软雅黑','Microsoft YaHei','华文宋体','黑体','SimHei','Arial','文泉驛正黑','AR PL UKai CN','Liberation Sans'];
                    for(const n of new Set([...prefer.filter(n=>fonts.has(n)),...fonts]))option(n,n!==base&&n===font,()=>family(n));
                }else if(kind==='size'){
                    const sizes=new Set([9,10,11,12,14,16,18,20,22,24,26,28,36,42,48,72]);if(size)sizes.add(size);
                    for(const n of [...sizes].sort((a,b)=>a-b))option(String(n),n===size,()=>setSize(n));
                }else{
                    const all=records(true),simple=all.filter(s=>s.style==='Normal'||/^Heading [1-6]$/.test(s.style));
                    for(const s of simple)option(s.label.replace('标题 ','标题'),s.style===currentStyle,s.action,s.style==='Normal'?'T':'H'+s.style.slice(-1));

                }
            },focus);
        }
        sizeInput.onclick=()=>{sizeInput.select();if(trigger!==sizeBtn)typeMenu(sizeBtn,'size');};
        sizeInput.onkeydown=e=>{
            if(e.key==='Enter'){e.preventDefault();close();const n=Number(sizeInput.value);if(n>=1&&n<=300)setSize(Math.round(n*2)/2);else sizeInput.value=typography()?.get_FontSize()??'';sizeInput.blur();complete();}
            else if(e.key==='ArrowDown'){e.preventDefault();if(trigger!==sizeBtn)typeMenu(sizeBtn,'size',true);else focusFirst(popup);}
        };
        syncType();
        const gallery=home.querySelector('.md-stylestrip');
        for(const [i,s] of [styles[0],...styles.slice(3,9)].entries()){const b=node('button','md-style-chip',s[1]);b.dataset.styleKey=s[0];b.append(node('small','',i?'H'+i:'Text'));b.onclick=()=>useStyle(s[0]);gallery.append(b);}
        const more=node('button','md-style-more','▾');more.setAttribute('aria-label','更多段落样式');more.dataset.mdMenu='样式';gallery.append(more);
        api.asc_registerCallback('asc_onParaStyleName',name=>{if(!name)return;currentStyle=name;home.querySelector('[data-style-name]').textContent=styles.find(s=>s[0]===name)?.[1]||({'Body Text':'正文','First Paragraph':'首段','Source Code':'代码','Block Text':'引用'}[name])||name;
            gallery.querySelectorAll('[data-style-key]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.styleKey===name)));});
        const strip=node('div','md-pro-tabs');strip.setAttribute('role','tablist');strip.setAttribute('aria-label','文字工具');toolbar.prepend(strip);
        const fileButton=node('button','md-file-trigger','文件');fileButton.setAttribute('aria-haspopup','menu');strip.append(fileButton);
        function tab(key){close();view.requestToolbarTab(key);strip.querySelectorAll('[data-md-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.mdTab==='home')));api.Resize();}
        tabs.forEach(([k,l],i)=>{const b=node('button','',l);b.type='button';b.dataset.mdTab=k;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(k==='home'));b.onclick=()=>tab(k);
            b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
                const next=strip.querySelector('[data-md-tab="'+tabs[j][0]+'"]');next.focus();next.click();};strip.append(b);});
        function layout(next,remember=true){mode=next;pro=next==='pro';root.classList.toggle('md-professional',pro);root.classList.toggle('md-rail-hidden',next==='hidden');if(remember)try{localStorage.setItem('magicdoc.word.ribbon',next);}catch(_){}tab('home');}
        const layoutItems=()=>[['compact','单行工具栏'],['pro','双行工具栏'],['hidden','隐藏工具栏']].map(([key,label])=>({layout:key,label,checked:key===mode,action:()=>layout(key)}));
        const insert=toolbar.querySelector('section[data-tab=ins]'),rail=node('div','md-insert-rail');insert?.prepend(rail);
        const quick=home.querySelector('.md-quick-insert'),quickItems=[items[0],items[3],items[2]];
        quickItems.forEach(item=>{const b=node('button','md-command');b.type='button';b.append(icon(item.glyph),node('span','',item.label));b.onmousedown=e=>e.preventDefault();
            b.onclick=e=>{if(item.children)show(b,item.children,e.detail===0);else{close();item.action();}};quick.append(b);});
        function refreshLocks(){for(const [el,list] of [[quick,quickItems],[rail,items]])el.querySelectorAll('button').forEach((b,i)=>b.disabled=!!list[i].selector&&!enabled(list[i].selector));}
        items.forEach(item=>{const b=node('button','md-command');b.type='button';b.title=item.label;b.append(icon(item.glyph),node('span','',item.label+(item.children?' ⌄':'')));
            b.onmousedown=e=>e.preventDefault();b.onclick=e=>{if(item.selector&&!enabled(item.selector))return;if(item.children)show(b,item.children,e.detail===0);else{close();item.action();}};rail.append(b);});
        const locks=new MutationObserver(refreshLocks);
        items.forEach(item=>{const btn=toolbar.querySelector(item.selector);if(btn)locks.observe(btn,{attributes:true,attributeFilter:['disabled','class']});});refreshLocks();
        const left=DE.getController('LeftMenu'),fileMenu=left.leftMenu.getMenu('file');
        fileButton.onclick=()=>fileMenu.show();
        const fileAnchor=()=>mode==='hidden'||strip.offsetHeight?fileButton:home.querySelector('[data-word-menu=file]');
        view.openCommandPanel=key=>{
            close();
            if(key==='file'){if(!fileMenu.isVisible())fileMenu.show();return;}
            if(mode==='hidden')layout('pro');
            if(key==='ins'){show(home.querySelector('[data-md-menu="插入"]'),items,true);return;}
            const panel=[...toolbar.querySelectorAll('.box-panels>.panel[data-tab]')].find(p=>p.dataset.tab===key);
            if(!panel)return;
            commandPanel=panel;trigger=fileAnchor();trigger.setAttribute('aria-expanded','true');
            const r=trigger.getBoundingClientRect();panel.style.setProperty('--md-panel-x',Math.max(6,Math.min(innerWidth-338,r.left))+'px');
            panel.style.setProperty('--md-panel-y',Math.min(innerHeight-40,r.bottom+4)+'px');
            commandHeading=node('header','md-sheet-panel-heading',tabs.find(t=>t[0]===key)?.[1]||toolbar.querySelector('.ribtab>a[data-tab="'+CSS.escape(key)+'"]')?.dataset.title||'编辑工具');
            const back=node('button','','×');back.type='button';back.setAttribute('aria-label','关闭工具面板');back.onclick=()=>close(true);
            commandHeading.append(back);panel.prepend(commandHeading);panel.dataset.mdSheetPanel='commands';
            if(key!=='headerfooter')back.focus();
        };
        function allowed(key){const item=fileMenu._getMenuItem(key);
            return !!item&&item.$el.css('display')!=='none'&&!item.isDisabled();}
        function formats(key,anchor=fileAnchor(),flat=false){
            const panel=fileMenu.panels[key];
            const labels={DOCX:'Word 文档 (.docx)',PDF:'PDF 文档 (.pdf)',MD:'Markdown (.md)',DOCM:'启用宏的 Word 文档 (.docm)',
                'HTML (Zipped)':'HTML 网页 (.html)',JPG:'JPEG 图片 (.jpg)',PNG:'PNG 图片 (.png)'};
            if(!panel||!allowed(key))return [];
            const allowedFormats=new Set(['DOCX','PDF','MD','HTML','JPG','PNG',...(panel.fileType==='docm'?['DOCM']:[])]);
            const entries=panel.formats.flat().map(f=>({
                label:labels[f.name]||f.name,ext:f.name==='HTML (Zipped)'?'HTML':f.name,
                action:()=>{if(allowed(key))left.clickSaveAsFormat({hide:complete},f.type,key==='save-copy'?f.ext:undefined);}
            })).filter(entry=>allowedFormats.has(entry.ext));
            if(flat)return entries;
            const primary=entries.filter(f=>['DOCX','PDF','MD'].includes(f.ext)),rest=entries.filter(f=>!primary.includes(f));
            if(rest.length)primary.push({label:'更多格式…',divide:true,action:()=>show(anchor,rest,true)});
            return primary;
        }
        function toolItems(){
            return [
                cmd('查找',null,null,()=>left.leftMenu.showMenu('advancedsearch',undefined,true)),
                cmd('保存',null,'#slot-btn-save button',()=>toolbar.querySelector('#slot-btn-save button').click()),
                cmd('打印',null,'#slot-btn-print button',()=>toolbar.querySelector('#slot-btn-print button').click()),
                cmd('页面设置',null,'#slot-btn-pagemargins button',()=>ctl.onPageMarginsSelect(null,{value:'advanced'}))
            ];
        }
        const tabItems=()=>tabs.slice(1).map(([id,label])=>cmd(label,null,null,()=>tab(id)));
        let pendingList;
        const deliverList=()=>{const e=pendingList;pendingList=null;if(e)titleMenu(e);};
        Common.NotificationCenter.on('document:ready',deliverList);
        function titleMenu(event){
            if(event.origin!==location.origin||event.source!==window.top||window.parent===window.top||event.data?.type!=='magicdoc:title-menu')return;
            if(!Common.Controllers.LaunchController.isScriptLoaded()||!DE.getController('Main')._isDocReady){
                if(event.data.request==='list')pendingList=event;
                return;
            }
            if(!fileMenu.rendered)fileMenu.render();
            const fileCommands=[];
            for(const [key,label] of [['info','文档信息'],['history','历史记录'],['save-copy','添加副本'],['opts','偏好设置']]){
                if(allowed(key))fileCommands.push(cmd(label,null,null,()=>key==='history'?left.clickMenuFileItem(null,key,false):fileMenu.show(key)));
            }
            const all=[...fileCommands,...widthItems(),...toolItems(),...layoutItems(),...tabItems(),...(view.mode.canDownload?formats('saveas',fileAnchor(),true):[])];
            const entries=all.map(({label,selector,ext,layout,checked})=>({id:ext?'download:'+ext:layout?'layout:'+layout:label,label,ext,layout,checked,disabled:!!selector&&!enabled(selector)}));
            if(event.data.request==='list')event.source.postMessage({type:'magicdoc:title-items',entries},event.origin);
            else if(event.data.request==='run'){const i=entries.findIndex(e=>e.id===event.data.id&&!e.disabled);if(i>=0){close();window.focus();all[i].action();}}
        }
        window.addEventListener('message',titleMenu);
        function fileItems(){
            const list=[];const add=(key,label,glyph,act,children)=>{if(allowed(key))list.push(cmd(label,glyph,null,act,children))};
            add('save','保存','file:save',()=>left.clickMenuFileItem(null,'save',false));
            add('rename','重命名','file:rename',()=>left.clickMenuFileItem(null,'rename',false));
            if(fileMenu.panels.saveas)add('saveas','下载为','file:download',null,formats('saveas'));
            else add('saveas','下载原文件','file:download',()=>api.asc_DownloadOrigin());
            add('save-copy','另存副本','file:copy',null,formats('save-copy'));
            if(fileMenu.mode.canPrint)list.push(cmd('打印','file:print',null,()=>left.clickMenuFileItem(null,'print',false)));
            const start=list.length;
            if(allowed('history'))list.push(cmd('版本历史','file:history',null,()=>left.clickMenuFileItem(null,'history',false)));
            if(allowed('info'))list.push(cmd('文件详情','file:info',null,()=>fileMenu.show('info')));
            list.push(cmd('工具栏布局','file:layout',null,null,layoutItems()));
            if(start)list[start].divide=true;
            if(window.top===window.parent){
                const glyphs={'查找':'search','保存':'save','打印':'print','页面设置':'settings'};
                list.push(...toolItems().filter(i=>!list.some(x=>x.label===i.label)).map(i=>({...i,glyph:'file:'+glyphs[i.label]})),cmd('专业选项卡','file:tabs',null,null,tabItems()));
            }
            return list;
        }
        const native = (label,id) => {
            const selector='#slot-btn-'+id+' button';
            return cmd(label,'btn-'+id,selector,()=>{if(enabled(selector))toolbar.querySelector(selector).click();});
        };
        const alignItems=()=>[['左对齐','align-left'],['居中对齐','align-center'],['右对齐','align-right'],['两端对齐','align-just']].map(([label,id])=>native(label,id));
        const group=(label,children)=>cmd(label,null,null,null,children);
        const moreOptions=(label,create)=>cmd(label,null,null,anchor=>show(anchor,create(),true));
        const widthItems=()=>[
            cmd('实际大小',null,null,()=>api.zoom(100)),
            cmd('适合宽度',null,null,()=>api.zoomFitToWidth()),
            cmd('适合整页',null,null,()=>api.zoomFitToPage())
        ];
        const menuItems=()=>[
            group('格式',[
                moreOptions('文本',()=>[['粗体','bold'],['斜体','italic'],['下划线','underline'],['删除线','strikeout']].map(([label,id])=>native(label,id))),
                moreOptions('水平对齐',alignItems),
                moreOptions('缩进',()=>[native('减少缩进','decoffset'),native('增加缩进','incoffset')]),
                moreOptions('行距',()=>[1,1.15,1.5,2,2.5,3].map(n=>cmd(String(n),null,'#slot-btn-linespace button',()=>ctl.onLineSpaceToggle(null,{value:n},true))))
            ]),
            group('布局',[
                cmd('页边距',null,'#slot-btn-pagemargins button',()=>ctl.onPageMarginsSelect(null,{value:'advanced'})),
                moreOptions('纸张方向',()=>[['纵向',true],['横向',false]].map(([l,v])=>cmd(l,null,'#slot-btn-pageorient button',()=>ctl.onPageOrientSelect(null,{value:v,checked:true})))),
                moreOptions('页面宽度',widthItems)
            ]),
            group('视图',[cmd('大纲',null,null,()=>left.leftMenu.showMenu('navigation')),moreOptions('工具栏布局',layoutItems)]),
            group('工具',[cmd('页面设置',null,'#slot-btn-pagemargins button',()=>ctl.onPageMarginsSelect(null,{value:'advanced'})),cmd('审阅',null,null,()=>tab('review'))])
        ];
        fileMenu.showRibbonMenu=key=>{
            if(key&&!['saveas','save-copy'].includes(key))return false;
            let anchor=fileAnchor();if(!anchor.getBoundingClientRect().width){tab('home');anchor=fileAnchor();}
            const entries=key?formats(key):mode==='hidden'?fileItems():menuItems();
            if(!entries.length)return false;
            show(anchor,entries,true,key?undefined:'md-file-list');
            popup?.setAttribute('aria-label',key==='saveas'?'下载为':key==='save-copy'?'另存副本':'文档菜单');
            return true;
        };
        function insertPicker(panel) {
            panel.classList.add('md-insert-picker');
            const search=node('input','md-insert-search');
            search.type='search';search.placeholder='搜索内容';search.setAttribute('aria-label','搜索插入内容');
            panel.append(search);
            const sections=[
                ['通用',['图片','表格','链接','公式','符号']],
                ['样式布局',['文本框','分页符','空白页']],
                ['画板图形',['形状']],['小工具',['书签']]
            ];
            const draw=()=>{
                for(const child of Array.from(panel.children))if(child!==search)child.remove();
                sub?.remove();sub=null;owner=null;
                const query=search.value.trim();
                for(const [name,labels] of sections){
                    const matches=labels.map(label=>items.find(item=>item.label===label)).filter(i=>i.label.includes(query));
                    if(!matches.length)continue;
                    panel.append(node('div','md-type-heading',name));
                    for(const item of matches)entry(panel,item,trigger);
                }
                if(panel.children.length===1)panel.append(node('div','md-type-heading','没有匹配的内容'));
            };
            search.oninput=draw;search.onmousedown=e=>e.stopPropagation();
            draw();
        }
        home.addEventListener('click',e=>{
            const arrow=e.target.closest('#slot-btn-fontcolor .dropdown-toggle,#slot-btn-highlight .dropdown-toggle');
            if(!arrow || arrow.disabled || arrow.classList.contains('disabled'))return;
            e.preventDefault();e.stopImmediatePropagation();
            show(arrow,p=>colorMenu.render(p,!!arrow.closest('#slot-btn-highlight'),view,ctl,()=>{close();complete();}),false,'md-color-picker');
        },true);
        const main=DE.getController('Main');
        const inlineActions={
            link:{allowed:()=>enabled('.slot-inshyperlink button'),run:()=>links().onHyperlinkClick()},
            task:{allowed:()=>api.canEdit()&&!main.appOptions.isReviewOnly&&!AscCommon.CollaborativeEditing.Get_GlobalLock()&&!api.WordControl.m_oLogicDocument.IsSelectionLocked(AscCommon.changestype_Paragraph_Content,null,true),
                  run:()=>{api.asc_AddContentControlCheckBox(new AscCommon.CSdtCheckBoxPr());complete();}},
            search:{allowed:()=>true,run:()=>left.leftMenu.showMenu('advancedsearch',undefined,true)},
            comment:{allowed:()=>main.appOptions.canComments&&api.can_AddQuotedComment(),run:()=>DE.getController('Common.Controllers.Comments').addDummyComment()}
        };
        function updateActions(){
            if(!main._isDocReady)return;
            home.querySelectorAll('[data-writing-action]').forEach(b=>{b.disabled=!inlineActions[b.dataset.writingAction].allowed();});
        }
        api.asc_registerCallback('asc_onFocusObject',updateActions);
        Common.NotificationCenter.on('document:ready',updateActions);
        updateActions();
        home.addEventListener('mousedown',e=>{if(e.target.closest('[data-md-menu],[data-style-key],[data-writing-action]'))e.preventDefault();});
        home.addEventListener('click',e=>{
            const button=e.target.closest('[data-writing-action]');
            if(button){const action=inlineActions[button.dataset.writingAction];if(action.allowed()){close();action.run();}return;}
            const a=e.target.closest('[data-md-menu]');if(!a)return;
            const kind={'字体':'font','样式':'style','字号':'size'}[a.dataset.mdMenu];
            if(kind){typeMenu(a,kind,e.detail===0);return;}
            if(a.dataset.mdMenu==='插入'){show(a,insertPicker,false);popup?.querySelector('input')?.focus();return;}
            if(a.dataset.mdMenu==='段落')show(a,alignItems(),e.detail===0);
        });
        // Quick insert shares the toolbar commands and their permission checks.
        function quickInsert(e) {
            if (e.key !== '/' || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
                e.target.id !== 'area_id' || !api.canEdit() || AscCommon.CollaborativeEditing.Get_GlobalLock()) return;
            const doc = api.WordControl.m_oLogicDocument;
            const caret = document.getElementById('id_target_cursor');
            if (!caret || doc.IsSelectionUse() || !doc.GetCurrentParagraph()?.IsEmpty() ||
                doc.IsSelectionLocked(AscCommon.changestype_Paragraph_Content, null, true)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const literal = cmd('输入 /', null, null, () => api.asc_AddText('/'));
            show(caret, [...items, literal], true);
        }
        window.addEventListener('keydown',quickInsert,true);
        const outside=e=>{if((popup||commandPanel)&&!popup?.contains(e.target)&&!sub?.contains(e.target)&&!trigger?.contains(e.target)&&!commandPanel?.contains(e.target)&&!(commandPanel&&e.target.closest('.dropdown-menu,.asc-window,.modals-mask')))close();};
        const dismiss=e=>{if((popup||commandPanel)&&e.key==='Escape'&&!(commandPanel&&(commandPanel.querySelector('.open')||Common.Utils.ModalWindow.isVisible()))){e.preventDefault();e.stopImmediatePropagation();close(true);}};
        window.addEventListener('keydown',dismiss,true);
        const onResize=()=>close();
        document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',onResize);window.addEventListener('blur',onResize);
        window.addEventListener('pagehide',()=>{window.removeEventListener('keydown',quickInsert,true);close();locks.disconnect();pendingList=null;Common.NotificationCenter.off('document:ready',deliverList);Common.NotificationCenter.off('document:ready',updateActions);delete fileMenu.showRibbonMenu;window.removeEventListener('message',titleMenu);window.removeEventListener('keydown',dismiss,true);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',onResize);window.removeEventListener('blur',onResize);},{once:true});
        layout(mode,false);
        root.classList.add('md-word-ribbon-ready');
    }
    return {mount};
});
