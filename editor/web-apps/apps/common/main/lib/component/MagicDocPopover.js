/* SPDX-License-Identifier: AGPL-3.0-only */
/* Shared viewport-clamped positioning, outside/Escape dismiss, and roving keyboard focus
   for Office floating menus, drawers, color pickers, and popovers. */
define([], function () {
    'use strict';

    function place(el, anchor, opts) {
        if (!el || !anchor) return;
        const {
            side = false,
            gap = 4,
            margin = 8,
            width = 0,
            setVars = false,
            clampHeight = false,
            minHeight = 80
        } = opts || {};
        const a = anchor.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const w = width || r.width || el.offsetWidth || 200;
        const h = r.height || el.offsetHeight || 0;
        let left = side ? a.right + gap : a.left;
        let top = side ? a.top : a.bottom + gap;
        if (left + w > innerWidth - margin) {
            left = side ? a.left - w - gap : innerWidth - w - margin;
        }
        left = Math.max(margin, left);
        if (h && !clampHeight) {
            top = Math.max(margin, Math.min(top, innerHeight - h - margin));
        } else {
            top = Math.max(margin, Math.min(top, innerHeight - minHeight));
        }
        if (setVars) {
            el.style.setProperty('--md-left', left + 'px');
            el.style.setProperty('--md-top', top + 'px');
        } else {
            el.style.left = left + 'px';
            el.style.top = top + 'px';
        }
        if (clampHeight) {
            el.style.maxHeight = Math.max(minHeight, innerHeight - top - margin) + 'px';
        }
    }

    function bindDismiss(opts) {
        const { isOpen, inside, onClose, ignoreEscape, captureKey = false } = opts;
        const onPointerDown = e => {
            if (!isOpen()) return;
            if (inside && inside(e.target)) return;
            onClose(false);
        };
        const onKeyDown = e => {
            if (!isOpen() || e.key !== 'Escape') return;
            if (ignoreEscape && ignoreEscape(e)) return;
            e.preventDefault();
            if (captureKey) e.stopImmediatePropagation();
            onClose(true);
        };
        const onViewportChange = () => {
            if (isOpen()) onClose(false);
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('keydown', onKeyDown, captureKey);
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('blur', onViewportChange);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('keydown', onKeyDown, captureKey);
            window.removeEventListener('resize', onViewportChange);
            window.removeEventListener('blur', onViewportChange);
        };
    }

    function rovingFocus(container, key, selector) {
        if (!container || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return null;
        const items = [...container.querySelectorAll(selector || 'button:not(:disabled)')];
        if (!items.length) return null;
        const i = items.indexOf(document.activeElement);
        const next = key === 'Home' ? 0
            : key === 'End' ? items.length - 1
            : i < 0 ? (key === 'ArrowDown' ? 0 : items.length - 1)
            : (i + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
        return items[next] || null;
    }

    function choice(parent, label, entries, value, change, disabled = false) {
        const root = document.createElement('span');
        root.className = 'md-choice';
        root.setAttribute('oo_editor_input', 'true');
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'md-choice-trigger';
        trigger.disabled = !!disabled;
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        root.append(trigger);
        parent.append(root);
        let list;
        function display(text) {
            trigger.textContent = text;
            trigger.setAttribute('aria-label', label + '：' + text);
        }
        display(entries.find(([key]) => key === value)?.[1] || '当前设置');
        function close(restore) {
            if (!list) return;
            const old = list;
            list = null;
            trigger.setAttribute('aria-expanded', 'false');
            old.remove();
            if (restore) trigger.focus({preventScroll:true});
        }
        function open() {
            list = document.createElement('span');
            list.className = 'md-choice-list';
            list.setAttribute('oo_editor_input', 'true');
            list.setAttribute('role', 'listbox');
            list.setAttribute('aria-label', label);
            for (const [key, text] of entries) {
                const item = document.createElement('button');
                item.type = 'button';
                item.tabIndex = -1;
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', String(key === value));
                item.textContent = text;
                item.onclick = e => {
                    e.stopPropagation();
                    close(true);
                    if (trigger.disabled || key === value) return;
                    value = key;
                    display(text);
                    change(key);
                };
                list.append(item);
            }
            root.append(list);
            trigger.setAttribute('aria-expanded', 'true');
            list.style.minWidth = trigger.offsetWidth + 'px';
            place(list, trigger, {margin:4});
            (list.querySelector('[aria-selected=true]') || list.firstChild)?.focus();
        }
        root.onmousedown = e => { if (list && e.target.closest('button')) e.preventDefault(); };
        trigger.onclick = e => { e.stopPropagation(); list ? close(true) : open(); };
        root.onfocusout = e => { if (!root.contains(e.relatedTarget)) close(false); };
        root.onkeydown = e => {
            if (e.key === 'Escape' && list) close(true);
            else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
                if (list) rovingFocus(list, e.key);
                else open();
            } else return;
            e.preventDefault();
            e.stopPropagation();
        };
        return trigger;
    }

    return { place, bindDismiss, rovingFocus, choice };
});
