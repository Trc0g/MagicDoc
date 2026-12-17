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

    return { place, bindDismiss, rovingFocus };
});
