/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/component/MagicDocColorGrid'], function (ColorGrid) {
    'use strict';
    function render(panel, highlight, view, ctl, finish) {
        panel.setAttribute('aria-label', highlight ? '突出显示颜色' : '文字颜色');
        const control = highlight ? view.btnHighlightColor : view.btnFontColor;
        const current = control.currentColor;
        const selected = typeof current === 'string' ? current : current?.color;
        function apply(color) {
            if (control.isDisabled()) return;
            if (highlight) ctl.onSelectHighlightColor(view.mnuHighlightColorPicker, color);
            else if (color === null) ctl.onAutoFontColor();
            else ctl.onSelectFontColor(control, color);
            finish();
        }
        function action(label, fn) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.onclick = fn;
            return b;
        }
        const head = document.createElement('div');
        head.className = 'md-color-head';
        head.append(action(highlight ? '无颜色' : '默认', () => apply(highlight ? 'transparent' : null)));
        const caption = document.createElement('span');
        caption.textContent = '标准色卡';
        head.append(caption);
        panel.append(head);

        const renderSwatches = values => ColorGrid.renderRow(panel, values, {
            cls: 'md-color-grid',
            selected,
            role: 'menuitemradio',
            onSelect: value => apply(value)
        });
        renderSwatches(ColorGrid.STANDARD_PALETTE);
        const effects = Common.Utils.ThemeColor.getEffectColors();
        if (effects?.length === 60) {
            // The SDK stores six variants per theme color, the picker shows one tint per row.
            renderSwatches(Array.from({ length: 60 }, (_, i) => {
                const swatch = effects[(i % 10) * 6 + Math.floor(i / 10)];
                return highlight ? swatch.color : swatch;
            }));
        }
        const custom = action('其他颜色', () => {
            finish();
            if (control.isDisabled()) return;
            if (!highlight && typeof control.addNewColor === 'function') { control.addNewColor(); return; }
            const win = new Common.UI.ExtendedColorDialog({});
            win.on('onmodalresult', mr => { if (mr === 1) apply(win.getColor()); });
            win.setColor(ColorGrid.normalizeHex(selected) || '17181C');
            win.show();
        });
        custom.className = 'md-color-custom';
        panel.append(custom);
    }
    return { render };
});
