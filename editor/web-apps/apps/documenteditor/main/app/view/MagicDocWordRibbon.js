/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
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
          cmd('形状','btn-insertshape','#slot-btn-insshape button',null,[['矩形','rect'],['椭圆','ellipse'],['直线','line']].map(([l,t])=>cmd(l,null,null,()=>{view.btnInsertShape.toggle(true,true);ctl._addAutoshape(true,t);complete();}))),
          cmd('链接','btn-hyperlink','.slot-inshyperlink button',()=>links().onHyperlinkClick()),
          cmd('表格','btn-inserttable','#slot-btn-instable button',null,[...[[2,2],[3,3],[4,4]].map(([c,r])=>cmd(c+' × '+r,null,null,()=>ctl.onTablePickerSelect(null,c,r))),cmd('自定义行列…',null,null,()=>ctl.onInsertTableClick(null,{value:'custom'}))]),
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
            document.body.append(p);for(const item of entries)entry(p,item,trigger);return p;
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
        function showTools(anchor,focus){
            if(trigger===anchor){close(true);return;}
            close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            const p=popup=makePanel([]);p.classList.add('md-tools-panel');p.setAttribute('aria-label','文档工具');
            p.append(node('div','md-tools-heading','文档工具'));
            const key=/Mac/.test(navigator.platform)?'⌘':'Ctrl';
            const commands=[
                ['查找','M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12Zm5 11 5 5',key+' F',null,()=>left.leftMenu.showMenu('advancedsearch',undefined,true)],
                ['保存','M4 4h13l3 3v13H4ZM8 4v6h8V4M8 20v-7h8v7',key+' S','#slot-btn-save button'],
                ['打印','M7 8V3h10v5M7 17H3V9h18v8h-4M7 14h10v7H7Z',key+' P','#slot-btn-print button'],
                ['页面设置','M5 3h10l4 4v14H5ZM9 9v8m6-8v8M8 12h8','', '#slot-btn-pagemargins button',()=>ctl.onPageMarginsSelect(null,{value:'advanced'})]
            ];
            for(const [label,path,hint,selector,run] of commands){
                const b=node('button','md-tool-row');b.type='button';b.setAttribute('role','menuitem');b.disabled=!!selector&&!enabled(selector);
                const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),line=document.createElementNS(svg.namespaceURI,'path');
                svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');line.setAttribute('d',path);svg.append(line);
                b.append(svg,node('span','',label));if(hint)b.append(node('kbd','',hint));
                b.onclick=()=>{close();if(run)run();else toolbar.querySelector(selector)?.click();};p.append(b);
            }
            if(pro){const group=node('div','md-tools-tabs');for(const [k,l] of tabs.slice(1)){const b=node('button','',l);b.setAttribute('role','menuitem');b.onclick=()=>tab(k);group.append(b);}p.append(group);}
            position(p,anchor);
            p.style.left=Math.max(6,Math.min(innerWidth-p.offsetWidth-6,anchor.getBoundingClientRect().right-p.offsetWidth))+'px';
            if(focus)focusFirst(p);
        }
        const left=DE.getController('LeftMenu'),fileMenu=left.leftMenu.getMenu('file');
        fileButton.onclick=()=>fileMenu.show();
        const fileAnchor=()=>mode==='hidden'?toggle:strip.offsetHeight?fileButton:home.querySelector('[data-word-menu=file]');
        function allowed(key){const item=fileMenu._getMenuItem(key);
            return !!item&&item.$el.css('display')!=='none'&&!item.isDisabled();}
        function formats(key,anchor=fileAnchor()){
            const panel=fileMenu.panels[key];
            const labels={DOCX:'Word 文档',PDF:'PDF 文档',ODT:'开放文本文档',MD:'Markdown',TXT:'纯文本',
                DOTX:'Word 模板',RTF:'富文本文档',PDFA:'归档 PDF',OTT:'开放文档模板',DOCM:'启用宏的 Word 文档',
                FB2:'电子书 · FB2',EPUB:'电子书 · EPUB','HTML (Zipped)':'网页压缩包',JPG:'JPEG 图片',PNG:'PNG 图片'};
            if(!panel||!allowed(key))return [];
            const entries=panel.formats.flat().filter(f=>f.name!=='DOCM'||panel.fileType==='docm').map(f=>({
                label:labels[f.name]||f.name,ext:f.name==='HTML (Zipped)'?'HTML':f.name,
                action:()=>{if(allowed(key))left.clickSaveAsFormat({hide:complete},f.type,key==='save-copy'?f.ext:undefined);}
            }));
            const primary=entries.filter(f=>['DOCX','PDF','ODT'].includes(f.ext)),rest=entries.filter(f=>!primary.includes(f));
            if(rest.length)primary.push({label:'更多格式…',divide:true,action:()=>show(anchor,rest,true)});
            return primary;
        }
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
        const exportButton=home.querySelector('.md-export');
        exportButton.disabled=!view.mode?.canDownload;
        const paragraphItems=()=>[
            ['左对齐','align-left'],['居中对齐','align-center'],['右对齐','align-right'],
            ['减少缩进','decoffset'],['增加缩进','incoffset']
        ].map(([label,id],i)=>{
            const selector='#slot-btn-'+id+' button', control=toolbar.querySelector(selector);
            return {...cmd(label,'btn-'+id,selector,()=>{if(enabled(selector))control.click();}),divide:i===3};
        });
        home.addEventListener('click',e=>{
            const a=e.target.closest('[data-md-menu]');if(!a)return;
            if(a.dataset.mdMenu==='工具'){showTools(a,e.detail===0);return;}
            if(a===exportButton&&!fileMenu.rendered)fileMenu.render();
            const entries={'插入':()=>items,'样式':()=>records(false),'段落':paragraphItems,'导出':()=>formats('saveas',a)}[a.dataset.mdMenu]?.();
            if(entries?.length)show(a,entries,e.detail===0);
        });
        const outside=e=>{if(popup&&!popup.contains(e.target)&&!sub?.contains(e.target)&&!trigger?.contains(e.target))close();};
        const dismiss=e=>{if(popup&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}};
        window.addEventListener('keydown',dismiss,true);
        document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',()=>close());
        window.addEventListener('pagehide',()=>{close();locks.disconnect();delete fileMenu.showRibbonMenu;window.removeEventListener('keydown',dismiss,true);document.removeEventListener('pointerdown',outside,true);},{once:true});
        layout(mode,false);
        root.classList.add('md-word-ribbon-ready');
    }
    return {mount};
});
