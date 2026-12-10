/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';
    const cards = {
        '标准色卡': [
            'C10002 FE0300 FCC102 FEFF00 92D04F 00B14D 04B0F1 0071C1 00205C 6E30A4',
            'FFFFFF 000000 E8E6E7 44536B 4472C6 ED7D33 A5A5A5 FFC000 579AD5 70AD48',
            'F3F3F3 7F7F7F CFCECF D7DCE5 DAE2F6 F9E5D7 ECECEC FFF3CE DFEBF6 E4EDDB',
            'D8D8D8 595959 B0ABAC AEB9CC B2C7E6 F6CCAC DBDBDB FEE598 BDD8EE C5DFB4',
            'BFBFBF 3F3F3F 76716F 8495B1 90A9DC F7B07F CACACA FFD966 9EC3E7 A9D08D',
            'A4A5A5 262626 3A3839 333E4E 305299 C65A14 7B7B7B BF900A 3076B6 558036',
            '7E7F7F 0C0C0C 191718 222A35 1F3762 88370A 525252 7F6100 224E7C 375621'
        ],
        '艺术色卡': [
            '222328 9B9A97 64473A D9730D DFAB01 0F7B6C 408BFB 6940A5 AD1A72 E03E3E',
            'FFFFFF F5F6F7 F5F1F0 FEF6E9 FFFAE5 ECF9F0 E8F2FE F0EBF7 FCEFF3 FEF3F3',
            '858689 E6E7E7 D7CCC8 F9DDB2 FFF8B9 D8ECE7 B7DCFB D5C8EE F4B9CD F2BABA',
            '646568 CBCCCD C0A9A1 FFA726 FFEE58 B0D4CC 72B7EF 9C79D9 EB6793 EE7268',
            '434448 B6B8B9 9F786B FB8C00 FDD835 5DBEAC 0089FF 6C3BCF D81B60 E53935',
            '222328 979A9B 704F43 D16A15 DFB600 16816D 1564DC 44279B A41D57 BB2626'
        ]
    };
    function bind(view, home) {
        const ctl = SSE.getController('Toolbar');
        let panel, anchor, current, card = '标准色卡', native = false;
        function close(focus) {
            if (!panel) return;
            panel.remove(); panel = null;
            anchor?.setAttribute('aria-expanded', 'false');
            if (focus) anchor?.focus();
        }
        function element(tag, parent, cls) {
            const el = document.createElement(tag); if (cls) el.className = cls; parent.append(el); return el;
        }
        function button(parent, label, fn) {
            const el = element('button', parent); el.type = 'button'; el.textContent = label;
            el.onclick = event => {
                event.stopPropagation();
                if (!anchor.disabled && !anchor.closest('.disabled')) fn();
            };
            return el;
        }
        function choose(parent, label, values, selected, apply) {
            const sel = element('select', parent); sel.setAttribute('aria-label',label);
            for (const [value,text] of values) sel.add(new Option(text,value));
            sel.value = selected; sel.onchange = () => { if (!anchor.disabled && !anchor.closest('.disabled')) apply(sel.value); };
            return sel;
        }
        function showOriginal() {
            const target = anchor;
            close();
            requestAnimationFrame(() => {
                if (!target.isConnected || target.disabled || target.closest('.disabled')) return;
                native = true;
                try { target.click(); } finally { native = false; }
            });
        }
        function borderButton(item) {
            ctl.onBordersMenu(view.btnBorders.menu, item); close();
        }
        function borders() {
            panel.replaceChildren();
            const body = element('div',panel,'md-border-body'), grid = element('div',body,'md-border-grid');
            const items = view.btnBorders.menu.items;
            for (const icon of ['out','inside','all','left','insidevert','right','top','insidehor','bottom']) {
                const item = items.find(i => i.options.icls === 'btn-border-'+icon);
                const el = button(grid, '', () => borderButton(item));
                el.title = item.caption; el.setAttribute('aria-label',item.caption);
                const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
                const use = document.createElementNS(svg.namespaceURI,'use'); use.setAttribute('href','#btn-border-'+icon);
                svg.append(use); el.append(svg);
            }
            const settings = element('div',body,'md-border-settings');
            const color = view.mnuBorderColorPicker.currentColor;
            const colorRow = element('div',settings); colorRow.append('颜色');
            const swatch = button(colorRow,'',() => palette('border')); swatch.setAttribute('aria-label','边框颜色');
            swatch.style.setProperty('--swatch','#'+(typeof color==='string'?color:typeof color?.color==='string'?color.color:'000000'));
            const styles = {DashDot:'点划线',MediumDashDot:'中点划线',DashDotDot:'双点划线',MediumDashDotDot:'中双点划线',SlantDashDot:'斜点划线',Thin:'细实线',Hair:'发丝线',Dotted:'点线',Dashed:'虚线',Medium:'中实线',Thick:'粗实线',Double:'双线',MediumDashed:'中虚线'};
            const lineRow = element('div',settings); lineRow.append('线型');
            const lineControl = element('div',lineRow,'md-line-control');
            const linePreview = document.createElementNS('http://www.w3.org/2000/svg','svg');
            const lineUse = document.createElementNS(linePreview.namespaceURI,'use');
            linePreview.setAttribute('aria-hidden','true');linePreview.append(lineUse);lineControl.append(linePreview);
            const widths = view.mnuBorderWidth.items;
            const setLine = item => lineUse.setAttribute('href','#'+item.options.imgId);
            const active = widths.find(item=>item.value===view.btnBorders.options.borderswidth);if(active)setLine(active);
            choose(lineControl,'线型',widths.map(i => [i.value,Object.keys(styles).find(k=>Asc.c_oAscBorderStyles[k]===i.value)]).map(([v,k])=>[v,styles[k]||'点划线']),view.btnBorders.options.borderswidth,
                value => {const item=widths.find(i=>i.value===Number(value));item.setChecked(true,true);setLine(item);ctl.onBordersWidth(view.mnuBorderWidth,item,true);});
            button(panel,'默认',()=>borderButton(items.find(i=>i.options.borderId==='none')));
            button(panel,'更多边框',showOriginal);
        }
        function palette(kind) {
            panel.replaceChildren();
            const fill = kind==='fill', border = kind==='border';
            const control = fill ? view.btnBackColor : view.btnTextColor;
            const picker = border ? view.mnuBorderColorPicker : control.colorPicker;
            function apply(hex) {
                picker.trigger('select',picker,hex);
                if (border) borders(); else close();
            }
            const head=element('div',panel,'md-color-head');
            button(head,fill?'无颜色':'默认',()=>{
                if (fill) apply('transparent');
                else if (border) {ctl.onAutoBorderColor();borders();}
                else {control.onAutoColorSelect();close();}
            });
            choose(head,'色卡',Object.keys(cards).map(c=>[c,c]),card,value=>{card=value;palette(kind);panel.querySelector('select').focus();});
            const selected=picker.currentColor?.color||picker.currentColor;
            for (const row of cards[card]) {
                const grid=element('div',panel,'md-swatch-row');
                for (const hex of row.split(' ')) {
                    const swatch=button(grid,'',()=>apply(hex));
                    swatch.title='#'+hex; swatch.setAttribute('aria-label','#'+hex);
                    swatch.setAttribute('aria-pressed',String(String(selected).toUpperCase()===hex));
                    swatch.style.setProperty('--swatch','#'+hex);
                }
            }
            button(panel,'其他颜色',()=>{close();if(border)picker.addNewColor();else control.addNewColor();});
            if(fill) button(panel,'斑马色',()=>{
                panel.replaceChildren();
                const grid=element('div',panel,'md-band-colors');
                for(const hex of ['DFEBF6','E4EDDB','FFF3CE','F9E5D7','F0EBF7','F3F3F3']){
                    const el=button(grid,'',()=>{
                        const rule=new Asc.asc_CConditionalFormattingRule(), dxf=new Asc.asc_CellXfs();
                        rule.asc_setType(Asc.c_oAscCFType.expression);rule.asc_setValue1('=MOD(ROW(),2)=0');
                        dxf.asc_setFillColor(Common.Utils.ThemeColor.getRgbColor(hex));rule.asc_setDxf(dxf);
                        view.api.asc_setCF([rule],[]);close();
                    });el.setAttribute('aria-label','交替行 #'+hex);el.style.setProperty('--swatch','#'+hex);
                }
            });
            if(!border) button(panel,'工作簿主题色',showOriginal);
        }
        const slots={'slot-btn-fontcolor':'font','slot-btn-fillparag':'fill','slot-btn-borders':'borders'};
        const click=e=>{
            const b=e.target.closest('button.dropdown-toggle'), slot=b?.closest('[id^="slot-btn-"]');
            if(native||!b||!(slot?.id in slots)||b.disabled||b.closest('.disabled'))return;
            e.preventDefault();e.stopImmediatePropagation();
            const toggle=panel&&anchor===b;close();if(toggle)return;
            anchor=b;current=slots[slot.id];panel=element('div',document.body,'md-sheet-colors');
            panel.setAttribute('role','dialog');panel.setAttribute('aria-label',{font:'字体颜色',fill:'填充颜色',borders:'边框'}[current]);
            panel.setAttribute('oo_editor_input','true');anchor.setAttribute('aria-expanded','true');
            if(current==='borders')borders();else palette(current);
            const r=slot.getBoundingClientRect();
            panel.style.left=Math.max(4,Math.min(r.left,innerWidth-panel.offsetWidth-4))+'px';
            panel.style.top=r.bottom+4+'px';panel.style.maxHeight=Math.max(40,innerHeight-r.bottom-8)+'px';
            panel.querySelector('button').focus({preventScroll:true});
        };
        home.addEventListener('click',click,true);
        const outside=e=>{if(panel&&!panel.contains(e.target)&&!anchor.contains(e.target))close();};
        const escape=e=>{if(panel&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}};
        document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape,true);
        window.addEventListener('resize',close);window.addEventListener('blur',close);
        window.addEventListener('pagehide',()=>{close();home.removeEventListener('click',click,true);
            document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape,true);window.removeEventListener('resize',close);window.removeEventListener('blur',close);},{once:true});
    }
    return {bind};
});
