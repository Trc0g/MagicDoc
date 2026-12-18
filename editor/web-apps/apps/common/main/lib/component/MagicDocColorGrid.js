/* SPDX-License-Identifier: AGPL-3.0-only */
/* Shared 10-column color swatch grid & standard palette for Word and Sheet color menus. */
define([], function () {
    'use strict';

    const STANDARD_PALETTE = 'C00000 FF0000 FFC000 FFFF00 92D050 00B050 00B0F0 0070C0 002060 7030A0'.split(' ');

    function normalizeHex(value) {
        const raw = typeof value === 'string' ? value : value?.color;
        return typeof raw === 'string' && /^[a-f0-9]{6}$/i.test(raw) ? raw.toUpperCase() : null;
    }

    function renderRow(parent, values, opts) {
        const {
            cls = 'md-color-grid',
            selected = '',
            role = 'menuitemradio',
            useCssVar = false,
            onSelect
        } = opts || {};
        const selectedHex = normalizeHex(selected);
        const grid = document.createElement('div');
        grid.className = cls;
        for (const value of values) {
            const hex = normalizeHex(value);
            if (!hex) continue;
            const b = document.createElement('button');
            b.type = 'button';
            b.title = '#' + hex;
            b.setAttribute('aria-label', '#' + hex);
            const active = !!selectedHex && selectedHex === hex;
            if (role === 'menuitemradio') {
                b.setAttribute('role', 'menuitemradio');
                b.setAttribute('aria-checked', String(active));
            } else {
                b.setAttribute('aria-pressed', String(active));
            }
            if (useCssVar) b.style.setProperty('--swatch', '#' + hex);
            else b.style.backgroundColor = '#' + hex;
            b.onclick = event => {
                event.stopPropagation();
                onSelect(value, hex);
            };
            grid.append(b);
        }
        parent.append(grid);
        return grid;
    }

    return { STANDARD_PALETTE, normalizeHex, renderRow };
});
