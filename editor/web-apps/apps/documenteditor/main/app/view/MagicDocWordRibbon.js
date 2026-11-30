/* SPDX-License-Identifier: AGPL-3.0-only */
define(['documenteditor/main/app/view/MagicDocInsertPickers'], function (pickers) {
    'use strict';
    const tabs = [['home','开始'],['ins','插入'],['layout','页面'],['links','引用'],['review','审阅'],['view','视图']];
    const styles = [['Normal','正文',14],['Title','标题',30],['Subtitle','副标题',24],
        ...[1,2,3,4,5,6].map((n,i)=>['Heading '+n,'标题 '+n,[22,19,17,15,14,13][i]])];
    const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;};
    function icon(id) {
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#'+id);
        svg.setAttribute('class','icon md-cmd-icon');svg.setAttribute('aria-hidden','true');svg.append(use);return svg;
    }
    function mount(view,api,home){
        const root=document.documentElement, toolbar=view.el, ctl=DE.getController('Toolbar');
        let pro=true, currentStyle='Normal', trigger=null, popup=null, sub=null, owner=null;
        let mode='pro';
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
        function close(refocus=false){sub?.remove();popup?.remove();trigger?.setAttribute('aria-expanded','false');
            if(refocus)trigger?.focus();sub=popup=trigger=owner=null;}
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
            if(item.children){b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');b.append(node('span','md-chevron','›'));}
            else if(item.label==='链接')b.append(node('small','md-shortcut',/Mac/.test(navigator.platform)?'⌘ K':'Ctrl K'));
            function expand(focus){if(owner!==b){sub?.remove();owner?.setAttribute('aria-expanded','false');owner=b;sub=makePanel(item.children,true);position(sub,b,true);b.setAttribute('aria-expanded','true');}if(focus)focusFirst(sub);}
            b.onpointerenter=()=>{if(parent===popup){if(item.children&&!b.disabled)expand(false);else{sub?.remove();sub=null;owner?.setAttribute('aria-expanded','false');owner=null;}}};
            b.onclick=()=>{if(b.disabled)return;if(item.children){expand(true);return;}close();item.action?.(anchor);};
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
        function show(anchor,entries,focus=false){if(trigger===anchor){close();return;}close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            popup=makePanel(entries);position(popup,anchor);if(focus)focusFirst(popup);}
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
                    const prefer=['宋体','SimSun','微软雅黑','Microsoft YaHei','黑体','SimHei','Arial','文泉驛正黑','AR PL UKai CN','Liberation Sans'];
                    for(const n of new Set([...prefer.filter(n=>fonts.has(n)),...fonts]))option(n,n!==base&&n===font,()=>family(n));
                }else if(kind==='size'){
                    const sizes=new Set([9,10,11,12,14,16,18,20,21,22,24,26,28,32,36,48,72]);if(size)sizes.add(size);
                    for(const n of [...sizes].sort((a,b)=>a-b))option(String(n),n===size,()=>setSize(n));
                }else{
                    const all=records(true),simple=all.filter(s=>s.style==='Normal'||/^Heading [1-6]$/.test(s.style));
                    for(const s of simple)option(s.label.replace('标题 ','标题'),s.style===currentStyle,s.action,s.style==='Normal'?'T':'H'+s.style.slice(-1));
                    if(simple.length<all.length){const more=node('button','md-type-option md-type-more','更多样式…');more.type='button';more.setAttribute('role','menuitem');more.onclick=()=>{close();show(anchor,all,true);};p.append(more);}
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
        api.asc_registerCallback('asc_onParaStyleName',name=>{if(!name)return;currentStyle=name;home.querySelector('[data-style-name]').textContent=styles.find(s=>s[0]===name)?.[1]||name;
            gallery.querySelectorAll('[data-style-key]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.styleKey===name)));});
        const strip=node('div','md-pro-tabs');strip.setAttribute('role','tablist');strip.setAttribute('aria-label','文字工具');toolbar.prepend(strip);
        const fileButton=node('button','md-file-trigger','文件');fileButton.setAttribute('aria-haspopup','menu');strip.append(fileButton);
        function tab(key){close();view.setTab(key);strip.querySelectorAll('[data-md-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.mdTab===key)));api.Resize();}
        tabs.forEach(([k,l],i)=>{const b=node('button','',l);b.type='button';b.dataset.mdTab=k;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(k==='home'));b.onclick=()=>tab(k);
            b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
                const next=strip.querySelector('[data-md-tab="'+tabs[j][0]+'"]');next.focus();next.click();};strip.append(b);});
        const toggle=node('button','md-layout-picker');toggle.type='button';toggle.title='工具栏布局';toggle.setAttribute('aria-label','工具栏布局');toggle.setAttribute('aria-haspopup','menu');toolbar.append(toggle);
        function layout(next,remember=true){mode=next;pro=next==='pro';root.classList.toggle('md-professional',pro);root.classList.toggle('md-rail-hidden',next==='hidden');if(remember)try{localStorage.setItem('magicdoc.word.ribbon',next);}catch(_){}tab('home');}
        toggle.onmousedown=e=>e.preventDefault();
        toggle.onclick=e=>{
            const choices=[['compact','单行工具栏'],['pro','双行工具栏'],['hidden','隐藏工具栏']];
            show(toggle,choices.map(([id,label])=>({label,divide:id==='hidden',action:()=>{layout(id);toggle.focus();}})),e.detail===0);
            if(!popup)return;
            popup.classList.add('md-layout-options');popup.setAttribute('aria-label','工具栏布局');
            [...popup.children].forEach((b,i)=>{b.dataset.layout=choices[i][0];b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(mode===choices[i][0]));b.prepend(node('i','md-diagram'+(i===1?' two':'')));});
            position(popup,toggle);
        };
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
        const fileAnchor=()=>mode==='hidden'?toggle:strip.offsetHeight?fileButton:home.querySelector('[data-word-menu=file]');
        function allowed(key){const item=fileMenu._getMenuItem(key);
            return !!item&&item.$el.css('display')!=='none'&&!item.isDisabled();}
        function formats(key,anchor=fileAnchor(),flat=false){
            const panel=fileMenu.panels[key];
            const labels={DOCX:'Word 文档',PDF:'PDF 文档',ODT:'开放文本文档',MD:'Markdown',TXT:'纯文本',
                DOTX:'Word 模板',RTF:'富文本文档',PDFA:'归档 PDF',OTT:'开放文档模板',DOCM:'启用宏的 Word 文档',
                FB2:'电子书 · FB2',EPUB:'电子书 · EPUB','HTML (Zipped)':'网页压缩包',JPG:'JPEG 图片',PNG:'PNG 图片'};
            if(!panel||!allowed(key))return [];
            const entries=panel.formats.flat().filter(f=>f.name!=='DOCM'||panel.fileType==='docm').map(f=>({
                label:labels[f.name]||f.name,ext:f.name==='HTML (Zipped)'?'HTML':f.name,
                action:()=>{if(allowed(key))left.clickSaveAsFormat({hide:complete},f.type,key==='save-copy'?f.ext:undefined);}
            }));
            if(flat)return entries;
            const primary=entries.filter(f=>['DOCX','PDF','ODT'].includes(f.ext)),rest=entries.filter(f=>!primary.includes(f));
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
        const tabItems=()=>tabs.slice(1).map(([id,label])=>cmd(label,null,null,()=>{if(!pro)layout('pro');tab(id);}));
        function titleMenu(event){
            if(event.origin!==location.origin||event.source!==window.top||window.parent===window.top||event.data?.type!=='magicdoc:title-menu')return;
            if(!fileMenu.rendered)fileMenu.render();
            const all=[...toolItems(),...tabItems(),...(view.mode.canDownload?formats('saveas',fileAnchor(),true):[])];
            const entries=all.map(({label,selector,ext})=>({id:ext?'download:'+ext:label,label,ext,disabled:!!selector&&!enabled(selector)}));
            if(event.data.request==='list')event.source.postMessage({type:'magicdoc:title-items',entries},event.origin);
            else if(event.data.request==='run'){const i=entries.findIndex(e=>e.id===event.data.id&&!e.disabled);if(i>=0){close();window.focus();all[i].action();}}
        }
        window.addEventListener('message',titleMenu);
        function fileItems(){
            const list=[];const add=(key,label,glyph,act,children)=>{if(allowed(key))list.push(cmd(label,glyph,null,act,children))};
            add('save','保存','btn-save',()=>left.clickMenuFileItem(null,'save',false));
            add('rename','重命名','btn-rename',()=>left.clickMenuFileItem(null,'rename',false));
            if(fileMenu.panels.saveas)add('saveas','下载为','btn-download',null,formats('saveas'));
            else add('saveas','下载原文件','btn-download',()=>api.asc_DownloadOrigin());
            add('save-copy','另存副本','btn-save-copy',null,formats('save-copy'));
            if(fileMenu.mode.canPrint)list.push(cmd('打印','btn-print',null,()=>left.clickMenuFileItem(null,'print',false)));
            if(allowed('history'))list.push({...cmd('版本历史','btn-history',null,()=>left.clickMenuFileItem(null,'history',false)),divide:true});
            if(allowed('info'))list.push(cmd('文件详情…','btn-info',null,()=>fileMenu.show('info')));
            if(window.top===window.parent)list.push(...toolItems().filter(i=>!list.some(x=>x.label===i.label)),cmd('专业选项卡',null,null,null,tabItems()));
            return list;
        }
        fileMenu.showRibbonMenu=key=>{
            if(key&&!['saveas','save-copy'].includes(key))return false;
            let anchor=fileAnchor();if(!anchor.getBoundingClientRect().width){tab('home');anchor=fileAnchor();}
            let entries=key?formats(key):fileItems();if(!entries.length)entries=fileItems();
            if(!entries.length)return false;
            show(anchor,entries,true);
            popup?.setAttribute('aria-label',key==='saveas'?'下载为':key==='save-copy'?'另存副本':'文件操作');
            return true;
        };
        home.addEventListener('mousedown',e=>{if(e.target.closest('[data-md-menu],[data-style-key]'))e.preventDefault();});
        const paragraphItems=()=>[
            ['左对齐','align-left'],['居中对齐','align-center'],['右对齐','align-right'],
            ['减少缩进','decoffset'],['增加缩进','incoffset']
        ].map(([label,id],i)=>{
            const selector='#slot-btn-'+id+' button', control=toolbar.querySelector(selector);
            return {...cmd(label,'btn-'+id,selector,()=>{if(enabled(selector))control.click();}),divide:i===3};
        });
        home.addEventListener('click',e=>{
            const a=e.target.closest('[data-md-menu]');if(!a)return;
            const kind={'字体':'font','样式':'style','字号':'size'}[a.dataset.mdMenu];
            if(kind){typeMenu(a,kind,e.detail===0);return;}
            const entries={'插入':()=>items,'段落':paragraphItems}[a.dataset.mdMenu]?.();
            if(entries?.length)show(a,entries,e.detail===0);
        });
        const outside=e=>{if(popup&&!popup.contains(e.target)&&!sub?.contains(e.target)&&!trigger?.contains(e.target))close();};
        const dismiss=e=>{if(popup&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}};
        window.addEventListener('keydown',dismiss,true);
        document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',()=>close());
        window.addEventListener('pagehide',()=>{close();locks.disconnect();delete fileMenu.showRibbonMenu;window.removeEventListener('message',titleMenu);window.removeEventListener('keydown',dismiss,true);document.removeEventListener('pointerdown',outside,true);},{once:true});
        layout(mode,false);
        root.classList.add('md-word-ribbon-ready');
    }
    return {mount};
});
