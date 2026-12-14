/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    const standard='C00000 FF0000 FFC000 FFFF00 92D050 00B050 00B0F0 0070C0 002060 7030A0'.split(' ');
    function render(panel,highlight,view,ctl,finish){
        panel.setAttribute('aria-label',highlight?'突出显示颜色':'文字颜色');
        const control=highlight?view.btnHighlightColor:view.btnFontColor;
        const current=control.currentColor;
        const selected=typeof current==='string'?current:current?.color;
        function apply(color){
            if(control.isDisabled())return;
            if(highlight)ctl.onSelectHighlightColor(view.mnuHighlightColorPicker,color);
            else if(color===null)ctl.onAutoFontColor();
            else ctl.onSelectFontColor(control,color);
            finish();
        }
        function action(label,fn){
            const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;
        }
        const head=document.createElement('div');head.className='md-color-head';
        head.append(action(highlight?'无颜色':'默认',()=>apply(highlight?'transparent':null)));
        const caption=document.createElement('span');caption.textContent='标准色卡';head.append(caption);panel.append(head);
        function grid(values){
            const grid=document.createElement('div');grid.className='md-color-grid';
            for(const value of values){
                const hex=typeof value==='string'?value:value.color;
                if(!/^[a-f0-9]{6}$/i.test(hex))continue;
                const b=action('',()=>apply(value));
                b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(selected?.toString().toUpperCase()===hex.toUpperCase()));
                b.title=b.ariaLabel='#'+hex;b.style.backgroundColor='#'+hex;grid.append(b);
            }
            panel.append(grid);
        }
        grid(standard);
        const effects=Common.Utils.ThemeColor.getEffectColors();
        if(effects?.length===60){
            // The SDK stores six variants per theme color, the picker shows one tint per row.
            grid(Array.from({length:60},(_,i)=>{const swatch=effects[(i%10)*6+Math.floor(i/10)];return highlight?swatch.color:swatch;}));
        }
        const custom=action('其他颜色',()=>{
            finish();
            if(control.isDisabled())return;
            if(!highlight&&typeof control.addNewColor==='function'){control.addNewColor();return;}
            const win=new Common.UI.ExtendedColorDialog({});
            win.on('onmodalresult',mr=>{if(mr===1)apply(win.getColor());});
            win.setColor(typeof selected==='string'&&/^[a-f0-9]{6}$/i.test(selected)?selected:'17181C');
            win.show();
        });
        custom.className='md-color-custom';
        panel.append(custom);
    }
    return {render};
});
