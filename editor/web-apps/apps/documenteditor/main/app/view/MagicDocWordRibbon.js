/* SPDX-License-Identifier: AGPL-3.0-only */
define(['documenteditor/main/app/view/MagicDocInsertPickers','documenteditor/main/app/view/MagicDocColorMenu'], function (pickers,colorMenu) {
    'use strict';
    const tabs = [['home','开始'],['ins','插入'],['layout','页面'],['links','引用'],['view','视图']];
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
        const enabled=sel=>{const btn=toolbar.querySelector(sel);return !!btn&&!btn.disabled&&!btn.classList.contains('disabled');};
        const complete=()=>Common.NotificationCenter.trigger('edit:complete',view);
        const cmd=(label,glyph,selector,action,children)=>({label,glyph,selector,action,children});
        const image=type=>DE.getController('HeaderFooterTab').onInsertImageClick(null,{value:type});
        const links=()=>DE.getController('Links'), text=()=>view.btnInsertText;
        const items=[
          cmd('图片','btn-insertimage','.slot-insertimage button',()=>image('file')),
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
            const target=anchor.closest?.('.md-point')||anchor;
            const a=target.getBoundingClientRect(),r=panel.getBoundingClientRect(),m=6;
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
        const fontNames={'Noto Sans SC':'思源黑体（Noto Sans SC）','文泉驛正黑':'文泉驿正黑','AR PL UKai CN':'文鼎楷体（简体）','AR PL UKai HK':'文鼎楷体（香港）','AR PL UKai TW':'文鼎楷体（台湾）'};
        const fontLabel=n=>fontNames[n]||n;
        function syncType(){
            const prop=typography(),font=prop?.get_FontFamily()?.get_Name();
            fontBtn.firstChild.textContent=font===defaultFont()?'默认':fontLabel(font)||'—';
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
                    const prefer=['Noto Sans SC','宋体','SimSun','微软雅黑','Microsoft YaHei','华文宋体','黑体','SimHei','Arial','文泉驛正黑','AR PL UKai CN','Liberation Sans'];
                    for(const n of new Set([...prefer.filter(n=>fonts.has(n)),...fonts]))option(fontLabel(n),n!==base&&n===font,()=>family(n));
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
        const parkedSlots=[];
        function claimNativeSlots(container,selectors){
            if(!container||container.dataset.claimed)return;
            container.dataset.claimed='1';
            for(const sel of selectors){
                if(sel==='|'){container.append(node('span','md-word-sep'));continue;}
                const slot=toolbar.querySelector(sel);
                if(!slot||slot.parentElement===container)continue;
                parkedSlots.push({slot,parent:slot.parentElement,next:slot.nextSibling});
                container.append(slot);
            }
        }
        function restoreNativeSlots(){
            for(const {slot,parent,next} of parkedSlots.splice(0).reverse()){
                if(parent)parent.insertBefore(slot,next&&next.parentElement===parent?next:null);
            }
        }
        const tabButtons=[...home.querySelectorAll('.md-word-tab[data-word-tab]')];
        const tabPanes=Object.fromEntries([...home.querySelectorAll('.md-word-pane[data-word-pane]')].map(el=>[el.dataset.wordPane,el]));
        let activeWordTab='home';
        function selectWordTab(key){
            if(!tabPanes[key])return;
            close();
            activeWordTab=key;
            for(const btn of tabButtons)btn.setAttribute('aria-selected',String(btn.dataset.wordTab===key));
            for(const [k,pane] of Object.entries(tabPanes))pane.hidden=k!==key;
            if(key==='ins')claimNativeSlots(tabPanes.ins.querySelector('.md-word-ins-native'),['#slot-btn-inschart','.slot-headerfooter','.slot-pagenumbers']);
            else if(key==='layout')claimNativeSlots(tabPanes.layout,['#slot-btn-pagemargins','#slot-btn-pageorient','#slot-btn-pagesize','#slot-btn-columns','|','#slot-btn-watermark','#slot-btn-pagecolor','#slot-btn-colorschemas','|','#slot-btn-line-numbers','#slot-btn-hyphenation']);
            else if(key==='links')claimNativeSlots(tabPanes.links,['.btn-contents','#slot-btn-add-text','#slot-btn-contents-update','|','.slot-notes','#slot-btn-caption','#slot-btn-crossref']);
            else if(key==='view')claimNativeSlots(tabPanes.view.querySelector('.md-word-view-native'),['#slot-chk-rulers','#slot-btn-hidenchars','|','#slot-btn-zoom-100','.slot-btn-ftp','.slot-btn-ftw','#slot-btn-multiple-pages']);
        }
        tabButtons.forEach((btn,i)=>{
            btn.onclick=()=>selectWordTab(btn.dataset.wordTab);
            btn.onkeydown=e=>{
                if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
                e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?tabButtons.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabButtons.length)%tabButtons.length;
                tabButtons[j].focus();tabButtons[j].click();
            };
        });
        // Populate Insert pane with flat non-duplicate commands + native slots
        const insPane=tabPanes.ins;
        const insButtons=[];
        const insGroups=[
            ['图片','表格','形状','文本框'],
            ['链接','公式','符号','书签'],
            ['分页符','空白页']
        ];
        insGroups.forEach((labels,gi)=>{
            if(gi>0)insPane.append(node('span','md-word-sep'));
            for(const lbl of labels){
                const item=items.find(x=>x.label===lbl);if(!item)continue;
                const b=node('button','md-word-cmd');b.type='button';b.title=item.label;
                if(item.children)b.setAttribute('aria-haspopup','menu');
                b.append(icon(item.glyph),node('span','',item.label));
                b.onmousedown=e=>e.preventDefault();
                b.onclick=e=>{if(item.selector&&!enabled(item.selector))return;if(item.children)show(b,item.children,e.detail===0);else{close();item.action();}};
                insPane.append(b);insButtons.push([b,item]);
            }
            if(gi===1){
                const cb=node('button','md-word-cmd');cb.type='button';cb.dataset.writingAction='comment';cb.title='添加批注';
                cb.innerHTML='<svg class="md-line-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 4h16v13H9l-5 4zM8 8h8M8 12h6"/></svg><span>批注</span>';
                insPane.append(cb);
            }
        });
        insPane.append(node('span','md-word-sep'));
        const insNative=node('div','md-word-native-group md-word-ins-native');
        insPane.append(insNative);
        // Populate View pane with Outline trigger + native view slots
        const viewPane=tabPanes.view;
        const outlineBtn=node('button','md-word-cmd');outlineBtn.type='button';outlineBtn.title='文档大纲';
        outlineBtn.innerHTML='<svg class="md-line-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16M4 12h12M4 18h14"/></svg><span>大纲</span>';
        outlineBtn.onmousedown=e=>e.preventDefault();
        outlineBtn.onclick=()=>{close();left.leftMenu.showMenu('navigation');};
        viewPane.append(outlineBtn,node('span','md-word-sep'));
        const viewNative=node('div','md-word-native-group md-word-view-native');
        viewPane.append(viewNative);

        api.asc_registerCallback('asc_onParaStyleName',name=>{if(!name)return;currentStyle=name;const sn=home.querySelector('[data-style-name]');if(sn)sn.textContent=styles.find(s=>s[0]===name)?.[1]||({'Body Text':'正文','First Paragraph':'首段','Source Code':'代码','Block Text':'引用'}[name])||name;});
        const strip=node('div','md-pro-tabs');strip.setAttribute('role','tablist');strip.setAttribute('aria-label','文字工具');toolbar.prepend(strip);
        const fileButton=node('button','md-file-trigger','文件');fileButton.setAttribute('aria-haspopup','menu');strip.append(fileButton);
        function tab(key){close();if(tabPanes[key]){selectWordTab(key);return;}view.requestToolbarTab(key);api.Resize();}
        function layout(next,remember=true){mode=next;pro=false;root.classList.remove('md-professional');root.classList.toggle('md-rail-hidden',next==='hidden');if(remember)try{localStorage.setItem('magicdoc.word.ribbon',next);}catch(_){}api.Resize();}
        const layoutItems=()=>[['compact','显示工具栏'],['hidden','隐藏工具栏']].map(([key,label])=>({layout:key,label,checked:key===mode,action:()=>layout(key)}));
        function refreshLocks(){for(const [b,item] of insButtons)b.disabled=!!item.selector&&!enabled(item.selector);updateActions();}
        const locks=new MutationObserver(refreshLocks);
        items.forEach(item=>{const btn=toolbar.querySelector(item.selector);if(btn)locks.observe(btn,{attributes:true,attributeFilter:['disabled','class']});});
        const controlsBtn=toolbar.querySelector('#slot-btn-controls button');
        if(controlsBtn)locks.observe(controlsBtn,{attributes:true,attributeFilter:['disabled','class']});
        const left=DE.getController('LeftMenu'),fileMenu=left.leftMenu.getMenu('file');
        fileButton.onclick=()=>fileMenu.show();
        const fileAnchor=()=>tabButtons[0]||fileButton;
        view.openCommandPanel=key=>{
            close();
            if(key==='file'){if(!fileMenu.isVisible())fileMenu.show();return;}
            if(mode==='hidden')layout('compact');
            if(tabPanes[key]){selectWordTab(key);return;}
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
        const widthItems=()=>[
            cmd('实际大小',null,null,()=>api.zoom(100)),
            cmd('适合宽度',null,null,()=>api.zoomFitToWidth()),
            cmd('适合整页',null,null,()=>api.zoomFitToPage())
        ];
        const menuItems=()=>[
            cmd('页面设置',null,'#slot-btn-pagemargins button',()=>ctl.onPageMarginsSelect(null,{value:'advanced'})),
            group('纸张方向',[['纵向',true],['横向',false]].map(([l,v])=>cmd(l,null,'#slot-btn-pageorient button',()=>ctl.onPageOrientSelect(null,{value:v,checked:true})))),
            {...cmd('大纲',null,null,()=>left.leftMenu.showMenu('navigation')),divide:true}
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
            task:{allowed:()=>enabled('#slot-btn-controls button')&&api.canEdit()&&!main.appOptions.isReviewOnly&&!AscCommon.CollaborativeEditing.Get_GlobalLock()&&!api.WordControl.m_oLogicDocument.IsSelectionLocked(AscCommon.changestype_Paragraph_Content,null,true),
                  run:()=>{api.asc_AddContentControlCheckBox();complete();}},
            search:{allowed:()=>true,run:()=>left.leftMenu.showMenu('advancedsearch',undefined,true)},
            comment:{allowed:()=>main.appOptions.canComments&&api.can_AddQuotedComment(),run:()=>DE.getController('Common.Controllers.Comments').addDummyComment()}
        };
        function updateActions(){
            if(!main._isDocReady)return;
            home.querySelectorAll('[data-writing-action]').forEach(b=>{b.disabled=!inlineActions[b.dataset.writingAction].allowed();});
        }
        api.asc_registerCallback('asc_onFocusObject',updateActions);
        Common.NotificationCenter.on('document:ready',updateActions);
        refreshLocks();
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
        window.addEventListener('pagehide',()=>{window.removeEventListener('keydown',quickInsert,true);close();restoreNativeSlots();locks.disconnect();pendingList=null;Common.NotificationCenter.off('document:ready',deliverList);Common.NotificationCenter.off('document:ready',updateActions);delete fileMenu.showRibbonMenu;window.removeEventListener('message',titleMenu);window.removeEventListener('keydown',dismiss,true);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',onResize);window.removeEventListener('blur',onResize);},{once:true});
        layout(mode,false);
        const rightPanel=document.querySelector('#right-menu .right-panel');
        if(rightPanel&&!rightPanel.querySelector('.md-right-panel-head')){
            const head=node('div','md-right-panel-head');
            const title=node('span','','属性设置');
            const x=node('button','','×');x.type='button';x.setAttribute('aria-label','关闭属性面板');x.title='关闭';
            x.onclick=()=>{const act=document.querySelector('#right-menu .tool-menu-btns button.active');if(act)act.click();else DE.getController('RightMenu')?.rightmenu?.onBtnMenuClick?.(null);requestAnimationFrame(()=>api?.Resize?.());};
            head.append(title,x);rightPanel.prepend(head);
        }
        root.classList.add('md-word-ribbon-ready');
    }
    return {mount};
});
