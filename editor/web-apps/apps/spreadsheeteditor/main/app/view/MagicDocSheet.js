/* SPDX-License-Identifier: AGPL-3.0-only */
define(['spreadsheeteditor/main/app/view/MagicDocSheetSurface','spreadsheeteditor/main/app/view/MagicDocSheetColors'],function(Surface,Colors){
    'use strict';
    const formats=[
        ['常规','General'],['文本','@'],null,
        ['数字','#,##0'],['数字（小数点）','#,##0.00'],['百分数','0%'],['百分数（小数点）','0.00%'],['科学计数','0.00E+00'],null,
        ['人民币','"¥"#,##0'],['人民币（小数点）','"¥"#,##0.00'],['美元','"$"#,##0'],['美元（小数点）','"$"#,##0.00'],null,
        ['日期','yyyy/m/d'],['时间','hh:mm:ss'],['日期时间','yyyy/m/d hh:mm:ss']
    ];
    function bind(view,mode){
        const bar=view.el,home=bar.querySelector('.md-sheet');if(!home||home.dataset.bound)return;
        home.dataset.bound='1';document.documentElement.classList.add('md-sheet-editor');
        if(window.parent!==window.top)document.documentElement.classList.add('md-sheet-workspace');
        Surface.bind(view,home);
        Colors.bind(view,home);
        const glyphs={top:'top',middle:'middle',bottom:'bottom',undo:'undo',redo:'redo',merge:'merge','digit-inc':'decimals-plus','digit-dec':'decimals-minus'};
        for(const [slot,glyph] of Object.entries(glyphs)){
            const icon=home.querySelector('#slot-btn-'+slot+' button svg');
            if(icon){icon.setAttribute('class','md-control-icon');icon.querySelector('use')?.setAttribute('href','#md-sheet-'+glyph);}
        }
        let menu,trigger,group,source,caption;
        const branches=[];
        function closeBranches(depth=0){
            for(const {panel,button} of branches.splice(depth).reverse()){
                panel.remove();
                button.setAttribute('aria-expanded','false');
            }
        }
        function close(focus=false){
            Common.UI.Menu.Manager.hideAll();
            closeBranches();menu?.remove();caption?.remove();group?.removeAttribute('data-md-sheet-panel');source?.removeAttribute('data-md-native-anchor');
            trigger?.setAttribute('aria-expanded','false');if(focus)trigger?.focus({preventScroll:true});menu=trigger=group=source=caption=null;
        }
        const native=selector=>bar.querySelector(selector+' button');
        const enabled=b=>b&&!b.disabled&&!b.classList.contains('disabled');
        const tools=[...home.querySelectorAll('[data-forward],[data-sheet-target]')];
        const target=b=>b.dataset.forward||b.dataset.sheetTarget;
        const formatButton=home.querySelector('[data-sheet-menu="数字格式"]');
        const wrapButton=home.querySelector('[data-sheet-menu="换行方式"]');
        const listButton=home.querySelector('[data-validation-list]');
        const imageButton=home.querySelector('[data-insert-image]');
        const indentButtons=[...home.querySelectorAll('[data-indent]')];
        let indent=0;
        function syncIndent(){
            const unlocked=enabled(native('#slot-btn-align-left'));
            for(const b of indentButtons)b.disabled=!unlocked||(b.dataset.indent==='1'?indent>=250:indent<=0);
        }
        function sync(){
            syncIndent();
            home.querySelector('[data-sheet-menu="公式"]').disabled=!enabled(native('#slot-btn-formula'));
            if(imageButton)imageButton.disabled=!enabled(native('#slot-btn-insimage'));
            home.querySelector('[data-sheet-menu="重复项"]').disabled=!enabled(native('#slot-btn-rem-duplicates'))&&!enabled(native('#slot-btn-condformat'));
            listButton.disabled=!enabled(native('#slot-btn-data-validation'));
            for(const b of tools)b.disabled=!enabled(native(target(b)));
            formatButton.disabled=!view.cmbNumberFormat||view.cmbNumberFormat.isDisabled();
            wrapButton.disabled=!enabled(native('#slot-btn-wrap'));
            home.querySelector('[data-yuan]').disabled=formatButton.disabled;
            home.querySelector('[data-sheet-menu="冻结"]').disabled=!enabled(native('#slot-btn-freeze'));
        }
        function selection(xfs){
            indent=xfs?.asc_getIndent()||0;syncIndent();
            const font=xfs?.asc_getFontName(),slot=home.querySelector('#slot-field-fontname');
            slot.classList.toggle('md-default-font',!!font&&font===view.api?.getDefaultFontFamily?.());
            const code=xfs?.asc_getNumFormat();
            if(!code)return;
            formatButton.firstElementChild.textContent=formats.find(f=>f&&f[1]===code)?.[0]||'自定义';
            wrapButton.querySelector('span').textContent=xfs.asc_getWrapText()?'自动换行':'溢出';
        }
        Common.NotificationCenter.on('fonts:change',selection);
        const locks=new MutationObserver(sync);
        for(const b of tools){const slot=bar.querySelector(target(b));if(slot)locks.observe(slot,{attributes:true,childList:true,subtree:true,attributeFilter:['disabled','class']});}
        for(const sel of ['#slot-btn-freeze','#slot-btn-wrap','#slot-btn-format','#slot-btn-formula','#slot-btn-rem-duplicates','#slot-btn-insimage']){
            const holder=bar.querySelector(sel);if(holder)locks.observe(holder,{attributes:true,childList:true,subtree:true,attributeFilter:['disabled','class']});
        }
        sync();
        for(const b of home.querySelectorAll('[data-sheet-menu]'))b.setAttribute('oo_editor_input','true');
        const parkedSlots=[];
        function claimNativeSlots(container,selectors){
            if(!container||container.dataset.claimed)return;
            container.dataset.claimed='1';
            for(const sel of selectors){
                if(sel==='|'){const sep=document.createElement('span');sep.className='md-sheet-sep';container.append(sep);continue;}
                const slot=bar.querySelector(sel);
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
        const tabButtons=[...home.querySelectorAll('.md-sheet-tab[data-sheet-tab]')];
        const tabPanes=Object.fromEntries([...home.querySelectorAll('.md-sheet-pane[data-sheet-pane]')].map(el=>[el.dataset.sheetPane,el]));
        const tabNativeMap={
            ins:['.md-sheet-ins-native',['#slot-btn-inssparkline','#slot-btn-insshape','#slot-btn-insslicer','|','#slot-btn-inshyperlink','#slot-btn-instext','#slot-btn-insequation','#slot-btn-inssymbol']],
            formula:['.md-sheet-formula-native',['#slot-btn-additional-formula','|','#slot-btn-financial','#slot-btn-logical','#slot-btn-text','#slot-btn-datetime','#slot-btn-lookup','#slot-btn-math','|','#slot-btn-trace-prec','#slot-btn-trace-dep','#slot-btn-remove-arrows','#slot-btn-show-formulas','#slot-btn-calculate']],
            data:['.md-sheet-data-native',['#slot-btn-text-column','|','#slot-btn-group','#slot-btn-ungroup','#slot-btn-show-details','#slot-btn-hide-details','|','#slot-btn-goal-seek']],
            layout:['.md-sheet-layout-native',['#slot-btn-pagemargins','#slot-btn-pageorient','#slot-btn-pagesize','#slot-btn-printarea','#slot-btn-pagebreak','#slot-btn-scale','#slot-btn-printtitles','|','#slot-chk-print-gridlines','#slot-chk-print-headings','|','#slot-btn-colorschemas']],
            draw:['.md-sheet-draw-native',['#slot-btn-draw-select','#slot-btn-draw-pen-0','#slot-btn-draw-pen-1','#slot-btn-draw-pen-2','#slot-btn-draw-eraser']],
            protect:['.md-sheet-protect-native',['#slot-btn-protect-sheet','#slot-btn-protect-wb','#slot-btn-protect-range','|','#slot-chk-locked-cell','#slot-chk-hidden-formula']],
            view:['.md-sheet-view-native',['#slot-btn-view-normal','#slot-btn-view-pagebreak','|','#slot-chk-formula','#slot-chk-heading','#slot-chk-gridlines','#slot-chk-zeros']]
        };
        function selectSheetTab(key){
            if(!tabPanes[key])return;
            close();
            for(const btn of tabButtons)btn.setAttribute('aria-selected',String(btn.dataset.sheetTab===key));
            for(const [k,pane] of Object.entries(tabPanes))pane.hidden=k!==key;
            const cfg=tabNativeMap[key];
            if(cfg){
                const host=tabPanes[key].querySelector(cfg[0]);
                claimNativeSlots(host,cfg[1]);
                if(key==='draw'&&host){
                    for(const pen of host.querySelectorAll('[id^="slot-btn-draw-pen-"]')){
                        const n=Number(pen.id.split('-').pop())+1,b=pen.querySelector('.inner-box-icon');
                        if(b){b.dataset.mdPen='画笔 '+n;b.setAttribute('aria-label',b.dataset.mdPen);}
                    }
                }
            }
        }
        tabButtons.forEach((btn,i)=>{
            btn.onclick=()=>selectSheetTab(btn.dataset.sheetTab);
            btn.onkeydown=e=>{
                if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
                e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?tabButtons.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabButtons.length)%tabButtons.length;
                tabButtons[j].focus();tabButtons[j].click();
            };
        });
        const more=tabButtons[0],file=tabButtons[0];
        function panelFor(id){return [...bar.querySelectorAll('.box-panels>.panel[data-tab]')].find(p=>p.dataset.tab===id);}
        function dock(panel,anchor,width){
            const r=anchor.getBoundingClientRect();panel.style.setProperty('--md-panel-x',Math.max(6,Math.min(innerWidth-width-6,r.left))+'px');
            panel.style.setProperty('--md-panel-y',Math.min(innerHeight-42,r.bottom+4)+'px');
        }
        function groupMenu(id,anchor=more){
            close();
            if(tabPanes[id]){selectSheetTab(id);return;}
            const p=panelFor(id);if(!p||!p.children.length)return;
            if(id==='tabledesign'||id==='pivot'){
                const cell=view.api?.asc_getCellInfo();
                const props=id==='tabledesign'?cell?.asc_getFormatTableInfo():cell?.asc_getPivotTableInfo();
                if(!props)return;
                SSE.getController(id==='tabledesign'?'TableDesignTab':'PivotTable').ChangeSettings(props);
            }
            group=p;trigger=anchor;anchor.setAttribute('aria-expanded','true');
            const tab=bar.querySelector('.ribtab>a[data-tab="'+CSS.escape(id)+'"]');
            caption=document.createElement('header');caption.className='md-sheet-panel-heading';caption.textContent=id==='review'?'审阅':(tab?.dataset.title||tab?.textContent||'工作表工具');
            const back=document.createElement('button');back.type='button';back.setAttribute('aria-label','关闭工具面板');back.textContent='×';back.onclick=()=>close(true);
            caption.append(back);p.prepend(caption);p.dataset.mdSheetPanel='commands';dock(p,anchor,332);
            back.focus();
        }
        function invoke(sel,anchor){
            const first=native(sel);if(!enabled(first))return;close();
            const b=(anchor.hasAttribute('data-sheet-disclosure')&&bar.querySelector(sel+' button.dropdown-toggle'))||first;
            const p=b.closest('.panel[data-tab]');if(p&&p.dataset.tab!=='home'){
                group=p;source=b.closest('.btn-slot');if(!source){close();return;}
                trigger=anchor;p.dataset.mdSheetPanel='origin';source.dataset.mdNativeAnchor='';dock(p,anchor,240);
            }
            b.click();
        }
        view.openCommandPanel=id=>{if(tabPanes[id]){selectSheetTab(id);return;}groupMenu(id);};
        function open(anchor){
            if(trigger===anchor){close(true);return;}close();trigger=anchor;anchor.setAttribute('aria-expanded','true');
            menu=document.createElement('div');menu.className='md-sheet-menu';menu.setAttribute('oo_editor_input','true');menu.setAttribute('role','menu');menu.setAttribute('aria-label',anchor.dataset.sheetMenu==='文件'?'菜单':anchor.dataset.sheetMenu);
            let list=menu;
            function row(label,run,available=true,example='',selected=false){
                const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('oo_editor_input','true');b.setAttribute('aria-label',label);b.disabled=!available;b.setAttribute('role','menuitem');
                if(example){const sample=document.createElement('small');sample.textContent=example;b.append(sample);}
                if(selected){b.classList.add('md-chosen');b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked','true');}
                b.onmousedown=e=>e.preventDefault();
                b.onclick=e=>{e.stopPropagation();close();run();};
                const depth=branches.length;
                b.onpointerenter=()=>closeBranches(depth);
                list.append(b);return b;
            }
            const divider=()=>list.append(document.createElement('hr'));
            function section(label,fill){
                const b=row(label,()=>{});b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');
                const depth=branches.length;
                function expand(focus){
                    if(branches[depth]?.button!==b){
                        closeBranches(depth);
                        b.setAttribute('aria-expanded','true');
                        const panel=document.createElement('div');
                        panel.className='md-sheet-menu';
                        panel.setAttribute('oo_editor_input','true');
                        panel.setAttribute('role','menu');
                        panel.setAttribute('aria-label',label);
                        branches.push({panel,button:b});
                        const parent=list;
                        list=panel;
                        fill();
                        list=parent;
                        document.body.append(panel);
                        const r=b.getBoundingClientRect(),w=panel.offsetWidth;
                        panel.style.left=(r.right+w+6<innerWidth?r.right-2:Math.max(4,r.left-w+2))+'px';
                        panel.style.top=Math.max(4,Math.min(r.top-4,innerHeight-panel.offsetHeight-6))+'px';
                    }
                    if(focus)branches[depth].panel.querySelector('button:not(:disabled)')?.focus();
                }
                b.onclick=e=>{e.stopPropagation();expand(true)};b.onpointerenter=()=>expand(false);
            }
            function slot(label,sel,hint=''){row(label,()=>invoke(sel,anchor),!!enabled(native(sel)),hint);}
            function nativeOptions(control,handler){
                for(const item of control.menu.items){
                    row(item.caption,()=>{
                        if(!control.isDisabled()&&!item.isDisabled())SSE.getController('Toolbar')[handler](control.menu,item);
                    },!control.isDisabled()&&!item.isDisabled(),'',item.isChecked());
                }
            }
            function download(label,fmt){row(label,()=>{if(mode.canDownload&&view.api)view.api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[fmt]));},!!mode.canDownload);}
            function numberMenu(){
                const ctl=SSE.getController('Toolbar'),code=view.api?.asc_getCellInfo()?.asc_getXfs()?.asc_getNumFormat();
                const allowed=!view.cmbNumberFormat.isDisabled();
                const now=new Date();
                const dateValue=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds())/86400000+25569;
                for(const f of formats){
                    if(!f){divider();continue;}
                    const [name,format]=f;
                    row(name,()=>{if(!view.cmbNumberFormat.isDisabled())ctl.onNumberFormatSelect(view.cmbNumberFormat,{format})},allowed,
                        format==='General'?'':view.api?.asc_getLocaleExample(format,/[ymdh]/i.test(format)?dateValue:1234.1234),format===code);
                }
            }
            function sortMenu(){
                const ctl=SSE.getController('Toolbar');
                for(const [scope,expand] of [['表格',true],['选区',false]]){
                    for(const [label,slot,order] of [['升序','.slot-sortasc',Asc.c_oAscSortOptions.Ascending],['降序','.slot-sortdesc',Asc.c_oAscSortOptions.Descending]]){
                        row(scope+label,()=>{if(enabled(native(slot)))ctl.onSortType(order,null,expand);},enabled(native(slot)));
                    }
                    divider();
                }
                slot('自定义排序','#slot-btn-custom-sort');
            }
            function duplicateMenu(){
                const ctl=SSE.getController('Toolbar'),button=view.btnCondFormat;
                row('高亮重复项',()=>{
                    if(!button.isDisabled())ctl.onCondFormatMenu(button.menu,{options:{type:Asc.c_oAscCFType.duplicateValues}});
                },!button.isDisabled());
                slot('删除重复项','#slot-btn-rem-duplicates');
            }
            function formulaMenu(){
                const ctl=SSE.getController('Toolbar'),button=view.btnInsertFormula;
                for(const [label,value] of [['Sum(求和)','SUM'],['Average(均值)','AVERAGE'],['Count(计数)','COUNT'],['Max(最大值)','MAX'],['Min(最小值)','MIN'],['全部函数','more']]){
                    const item=button.menu.items.find(item=>item.value===value);
                    if(item)row(label,()=>{if(!button.isDisabled())ctl.onInsertFormulaMenu(button.menu,item);},!button.isDisabled());
                }
                divider();
                section('计算选项',()=>{
                    const slot='#slot-btn-calculate';
                    for(const [label,type] of [['计算整个工作簿',Asc.c_oAscCalculateType.All],['计算当前工作表',Asc.c_oAscCalculateType.ActiveSheet]]){
                        row(label,()=>{if(enabled(native(slot)))SSE.getController('FormulaDialog').onCalculate({type});},enabled(native(slot)));
                    }
                });
            }
            function freezeMenu(){
                const ctl=SSE.getController('ViewTab'),frozen=view.api?.asc_getSheetViewSettings()?.asc_getIsFreezePane();
                const allowed=!!enabled(native('#slot-btn-freeze'));
                const freeze=type=>{if(enabled(native('#slot-btn-freeze')))ctl.onFreeze(type)};
                row('冻结首行',()=>freeze(Asc.c_oAscFrozenPaneAddType.firstRow),allowed);
                row('冻结首列',()=>freeze(Asc.c_oAscFrozenPaneAddType.firstCol),allowed);
                row('冻结至当前行列',()=>freeze(),allowed&&!frozen);
                row('取消冻结行列',()=>freeze(),allowed&&frozen);
            }
            function wrapMenu(){
                const wrapped=!!view.api?.asc_getCellInfo()?.asc_getXfs()?.asc_getWrapText();
                for(const [label,value] of [['自动换行',true],['溢出',false]])row(label,()=>{
                    if(enabled(native('#slot-btn-wrap'))){view.api.asc_setCellTextWrap(value);Common.NotificationCenter.trigger('edit:complete',view);}
                },!wrapButton.disabled,'',wrapped===value);
            }
            const command=Common.Utils.isMac?'⌘':'Ctrl';
            function insertMenu(){
                slot('透视表','.slot-add-pivot');
                divider();
                row('图片',()=>{if(enabled(native('#slot-btn-insimage')))SSE.getController('Toolbar').onInsertImageMenu(null,{value:'file'});},!!enabled(native('#slot-btn-insimage')));
                divider();
                slot('图表','#slot-btn-inschart');
                slot('公式','#slot-btn-additional-formula');
                divider();
                slot('评论','.slot-comment',Common.Utils.isMac?'⌘ ⌥ A':'Alt H');
                slot('链接','#slot-btn-inshyperlink',command+' K');
                divider();
                slot('复选框','#slot-btn-inscheckbox');
                row('下拉列表',()=>listButton.click(),!listButton.disabled);
                divider();
                row('更多插入选项',()=>groupMenu('ins',anchor));
            }
            const key=anchor.dataset.sheetMenu;
            if(key==='文件'){
                const hosted=window.parent!==window.top;
                if(!hosted){
                    section('表格',()=>{
                        section('下载为',()=>{download('Excel 表格 (.xlsx)','XLSX');download('PDF 文档 (.pdf)','PDF');download('CSV 数据 (.csv)','CSV');download('PNG 图片 (.png)','PNG');});
                        slot('打印','#slot-btn-print',command+' P');
                    });
                    divider();
                }
                section('文字旋转',()=>nativeOptions(view.btnTextOrient,'onTextOrientationMenu'));
                divider();
                section('分组',()=>{slot('组合','#slot-btn-group');slot('取消组合','#slot-btn-ungroup');});
                slot('分列','#slot-btn-text-column');
                divider();
                const controller=SSE.getController('ViewTab'),grid=controller.view.chGridlines;
                const visible=view.api?.asc_getSheetViewSettings()?.asc_getShowGridLines();
                row(visible?'隐藏网格':'显示网格',()=>{
                    if(grid&&!grid.isDisabled())controller.onViewSettings(2,!visible);
                },grid&&!grid.isDisabled());
                divider();
                row('快捷键',()=>new Common.Views.ShortcutsDialog({api:view.api}).show());
            }else if(key==='插入'){
                insertMenu();
            }else if(key==='数字格式'){numberMenu();
            }else if(key==='冻结'){freezeMenu();
            }else if(key==='重复项'){duplicateMenu();
            }else if(key==='公式'){formulaMenu();
            }else if(key==='排序'){sortMenu();
            }else if(key==='换行方式'){wrapMenu();
            }else{
                slot('表格样式','#slot-btn-table-tpl');
                for(const tab of bar.querySelectorAll('.ribtab>a[data-tab]')){
                    const id=tab.dataset.tab;if(['home','file','ins','plugins','review'].includes(id)||tab.parentElement.style.display==='none'||!panelFor(id))continue;
                    row(tab.dataset.title||tab.textContent,()=>groupMenu(id,anchor));
                }
            }
            document.body.append(menu);const r=anchor.getBoundingClientRect();
            menu.style.left=Math.max(5,Math.min(innerWidth-menu.offsetWidth-5,r.left))+'px';menu.style.top=Math.max(5,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-5))+'px';
            menu.tabIndex=-1;menu.focus({preventScroll:true});
        }
        home.querySelector('[data-yuan]').onclick=()=>{
            if(!formatButton.disabled)SSE.getController('Toolbar').onNumberFormatSelect(view.cmbNumberFormat,{format:formats.find(f=>f?.[0]==='人民币（小数点）')[1]});
        };
        listButton.onclick=()=>{if(!listButton.disabled){close();SSE.getController('DataTab').onDataValidation(Asc.c_oAscEDataValidationType.List);}};
        if(imageButton)imageButton.onclick=()=>{if(!imageButton.disabled&&enabled(native('#slot-btn-insimage'))){close();SSE.getController('Toolbar').onInsertImageMenu(null,{value:'file'});}};
        for(const b of indentButtons)b.onclick=()=>{
            if(b.disabled)return;
            const current=view.api.asc_getCellInfo().asc_getXfs().asc_getIndent()||0;
            view.api.asc_setCellIndent(Math.max(0,Math.min(250,current+Number(b.dataset.indent))));
            Common.NotificationCenter.trigger('edit:complete',view);
        };
        home.addEventListener('mousedown',e=>{if(e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target],[data-indent],[data-validation-list],[data-insert-image],[data-yuan]'))e.preventDefault();});
        home.addEventListener('click',e=>{const a=e.target.closest('[data-sheet-menu],[data-forward],[data-sheet-target]');if(!a)return;
            e.stopPropagation();
            if(a.dataset.sheetMenu)open(a);else invoke(target(a),a);});
        const outside=e=>{if((menu||group)&&!menu?.contains(e.target)&&!branches.some(({panel})=>panel.contains(e.target))&&!group?.contains(e.target)&&!trigger?.contains(e.target)&&!e.target.closest('.dropdown-menu,.asc-window,.modals-mask'))close();};
        const keys=e=>{if(!menu&&!group)return;if(e.key==='Escape'){
            if(document.querySelector('.asc-window:not([style*="display: none"])')||group?.querySelector('.open'))return;
            e.preventDefault();e.stopImmediatePropagation();
            if(branches.length){const previous=branches.at(-1).button;closeBranches(branches.length-1);previous.focus()}else close(true);
        }else if(menu&&['Enter',' '].includes(e.key)&&document.activeElement?.matches('.md-sheet-menu button:not(:disabled)')){
            e.preventDefault();e.stopImmediatePropagation();document.activeElement.click();
        }else if(branches.length&&e.key==='ArrowLeft'){
            const previous=branches.at(-1).button;closeBranches(branches.length-1);previous.focus();e.preventDefault();e.stopPropagation();
        }else if(menu&&e.key==='ArrowRight'&&document.activeElement?.matches('[aria-haspopup=menu]')){
            document.activeElement.click();e.preventDefault();e.stopPropagation();
        }else if(menu&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
            e.preventDefault();e.stopPropagation();const activeList=document.activeElement?.closest('.md-sheet-menu')||menu;
            const all=[...activeList.querySelectorAll('button:not(:disabled)')],at=all.indexOf(document.activeElement);
            const index=e.key==='Home'?0:e.key==='End'?all.length-1:at<0?(e.key==='ArrowDown'?0:all.length-1):(at+(e.key==='ArrowDown'?1:-1)+all.length)%all.length;
            const depth=branches.findIndex(({panel})=>panel===activeList)+1;
            if(branches[depth]?.button!==all[index])closeBranches(depth);
            all[index]?.focus();
        }else if(e.key==='Tab')close();};
        window.addEventListener('keydown',keys,true);document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',close);window.addEventListener('blur',close);
        const rightPanel=document.querySelector('#right-menu .right-panel');
        if(rightPanel&&!rightPanel.querySelector('.md-right-panel-head')){
            const head=document.createElement('div');head.className='md-right-panel-head';
            const title=document.createElement('span');title.textContent='属性设置';
            const x=document.createElement('button');x.type='button';x.textContent='×';x.setAttribute('aria-label','关闭属性面板');x.title='关闭';
            x.onclick=()=>{const act=document.querySelector('#right-menu .tool-menu-btns button.active');if(act)act.click();else SSE.getController('RightMenu')?.rightmenu?.onBtnMenuClick?.(null);requestAnimationFrame(()=>view.api?.Resize?.());};
            head.append(title,x);rightPanel.prepend(head);
        }
        window.addEventListener('pagehide',()=>{Common.NotificationCenter.off('fonts:change',selection);locks.disconnect();restoreNativeSlots();window.removeEventListener('keydown',keys,true);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',close);window.removeEventListener('blur',close);close();},{once:true});
    }
    return {bind};
});
