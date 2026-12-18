/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';

    const FONT_LABELS = {
        'Noto Sans SC': '思源黑体（Noto Sans SC）',
        '文泉驛正黑': '文泉驿正黑',
        '文泉驛等寬正黑': '文泉驿等宽正黑',
        '文泉驛點陣正黑': '文泉驿点阵正黑',
        'AR PL UKai CN': '文鼎楷体（简体）',
        'AR PL UKai HK': '文鼎楷体（香港）',
        'AR PL UKai TW': '文鼎楷体（台湾）'
    };

    const PREFERRED_FONTS = [
        'Noto Sans SC',
        '文泉驛正黑',
        'AR PL UKai CN',
        'Liberation Sans',
        'Liberation Serif',
        'Liberation Mono'
    ];

    function fontLabel(name, defaultFont) {
        if (!name) return '';
        if (defaultFont && name === defaultFont) return '默认';
        return FONT_LABELS[name] || name;
    }

    function bind(view, root, scroller, combos) {
        if (!view || !root) return () => {};

        function position(el, menu) {
            const r = el.getBoundingClientRect();
            const top = r.bottom + 4;
            menu.style.setProperty('--md-list-top', top + 'px');
            menu.style.setProperty('--md-list-left', Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 5)) + 'px');
            menu.style.setProperty('--md-list-height', Math.max(40, Math.min(menu.getAttribute('aria-label') === '字体列表' ? innerHeight : 410, innerHeight - top - 9)) + 'px');
        }

        const observers = [];
        const updates = [];

        for (const [selector, field, title] of combos) {
            const slot = root.querySelector(selector);
            if (!slot) continue;

            const update = records => {
                if (!records.some(r => r.target.classList.contains('combobox'))) return;
                const el = slot.querySelector('.combobox.open');
                const combo = view[field];
                if (!el || !combo) return;
                const menu = el.querySelector('.dropdown-menu');
                if (!menu) return;

                menu.classList.add('md-combo-options', 'md-sheet-options');
                menu.setAttribute('aria-label', title);

                const current = combo.getRawValue?.();
                const defaultFont = selector === '#slot-field-fontname' ? view.api?.getDefaultFontFamily?.() : null;

                for (const li of menu.querySelectorAll(':scope > li[id]')) {
                    const record = combo.store?.get?.(li.id);
                    const a = li.querySelector('a');
                    if (!record || !a) continue;
                    const name = record.get('name') || record.get('displayValue') || record.get('value');
                    if (selector === '#slot-field-fontname') {
                        const label = fontLabel(name, defaultFont);
                        a.dataset.fontName = label;
                        a.title = name;
                        a.setAttribute('aria-label', label);
                    }
                    li.classList.toggle('md-current', String(name) === String(current));
                }

                position(el, menu);
                combo.scroller?.update?.();
            };

            const ob = new MutationObserver(update);
            ob.observe(slot, { subtree: true, attributes: true, attributeFilter: ['class'] });
            observers.push(ob);
            updates.push(() => {
                const el = slot.querySelector('.combobox.open');
                const menu = el?.querySelector('.dropdown-menu');
                if (el && menu) position(el, menu);
            });
        }

        const align = () => updates.forEach(fn => fn());
        scroller?.addEventListener('scroll', align);
        window.addEventListener('resize', align);

        return () => {
            observers.forEach(o => o.disconnect());
            scroller?.removeEventListener('scroll', align);
            window.removeEventListener('resize', align);
        };
    }

    return { FONT_LABELS, PREFERRED_FONTS, fontLabel, bind };
});
