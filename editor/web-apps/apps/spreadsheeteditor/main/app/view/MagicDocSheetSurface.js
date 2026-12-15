/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/component/MagicDocCombo'],function(MagicDocCombo){
    'use strict';
    function bind(view,home){
        // These are renderer settings shared by sheets, not workbook formats.
        let original,frame;
        function draw(){
            const ws=view.api?.wb?.getWorksheet(),s=ws?.settings;if(!s)return;
            if(!original)original=[s.cells.defaultState.border,s.activeCellBorderColor];
            const dark=document.body.classList.contains('theme-type-dark');
            s.updateStyle();
            if(!dark){
                const [normal,selected,hover]=s.header.style;
                normal.background=s.getCColor('#f2f3f7');normal.border=s.getCColor('#e0e1e4');normal.color=s.getCColor('#424953');
                selected.background=s.getCColor('#dfe8ff');selected.border=s.getCColor('#4277ff');selected.color=s.getCColor('#234c9a');
                hover.background=s.getCColor('#e9edf5');
            }
            s.cells.defaultState.border=dark?original[0]:s.getCColor('#e0e1e4');
            s.activeCellBorderColor=dark?original[1]:s.getCColor('#3778f6');
            ws.draw();
        }
        const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
        for(const ev of ['app:ready','uitheme:changed'])Common.NotificationCenter.on(ev,schedule);
        schedule();
        const scroller=home.querySelector('.md-sheet-pane[data-sheet-pane="home"]')||home;
        const destroyCombos=MagicDocCombo.bind(view,home,scroller,[
            ['#slot-field-fontname','cmbFontName','字体列表'],
            ['#slot-field-fontsize','cmbFontSize','字号'],
            ['#slot-btn-format','cmbNumberFormat','数字格式']
        ]);
        window.addEventListener('pagehide',()=>{cancelAnimationFrame(frame);for(const ev of ['app:ready','uitheme:changed'])Common.NotificationCenter.off(ev,schedule);destroyCombos();},{once:true});
    }
    return {bind};
});
