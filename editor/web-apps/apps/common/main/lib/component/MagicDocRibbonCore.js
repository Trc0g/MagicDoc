/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';

    function labelDrawPen(slot) {
        if (!slot?.id?.startsWith('slot-btn-draw-pen-')) return;
        const n = Number(slot.id.split('-').pop()) + 1;
        const btn = slot.querySelector('.inner-box-icon');
        if (btn) {
            btn.dataset.mdPen = '画笔 ' + n;
            btn.setAttribute('aria-label', btn.dataset.mdPen);
        }
    }

    function createSlotClaimer(root, sepClass) {
        const parked = [];
        const claimed = new Set();

        function move(container, sel) {
            if (claimed.has(sel)) return;
            const slot = root.querySelector(sel);
            if (!slot || slot.parentElement === container) return;
            claimed.add(sel);
            parked.push({ slot, parent: slot.parentElement, next: slot.nextSibling });
            labelDrawPen(slot);
            container.append(slot);
        }

        function claim(container, selectors) {
            if (!container || container.dataset.claimed) return;
            container.dataset.claimed = '1';
            for (const sel of selectors) {
                if (sel === '|') {
                    const sep = document.createElement('span');
                    sep.className = sepClass;
                    sep.setAttribute('aria-hidden', 'true');
                    container.append(sep);
                    continue;
                }
                move(container, sel);
            }
        }

        function claimGroups(pane, groups, wrapClass) {
            groups.forEach((sels, idx) => {
                if (idx > 0) {
                    const sep = document.createElement('span');
                    sep.className = sepClass;
                    sep.setAttribute('aria-hidden', 'true');
                    pane.append(sep);
                }
                const wrap = document.createElement('div');
                wrap.className = wrapClass;
                pane.append(wrap);
                for (const sel of sels) move(wrap, sel);
            });
        }

        function restore() {
            for (const { slot, parent, next } of parked.splice(0).reverse()) {
                if (parent) parent.insertBefore(slot, next && next.parentElement === parent ? next : null);
            }
            claimed.clear();
        }

        return { claim, claimGroups, restore };
    }

    function bindTabKeyboard(tabButtons, onSelect) {
        const list = [...tabButtons];
        list.forEach((btn, i) => {
            btn.onclick = e => { e.stopPropagation(); onSelect(btn); };
            btn.onkeydown = e => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
                e.preventDefault();
                const j = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
                    : (i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
                list[j].focus();
                list[j].click();
            };
        });
    }

    function fireTabActive(view, key) {
        view.fireEvent('tab:active:before', [key]);
        view.fireEvent('tab:active', [key]);
        Common.NotificationCenter.trigger('tab:active', [key]);
    }

    function mountRightPanel(app, getApi) {
        const rightMenu = document.getElementById('right-menu');
        const rightPanel = rightMenu?.querySelector('.right-panel');
        if (rightPanel && !rightPanel.querySelector('.md-right-panel-head')) {
            const head = document.createElement('div');
            head.className = 'md-right-panel-head';
            const title = document.createElement('span');
            title.textContent = '属性设置';
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.textContent = '×';
            closeBtn.setAttribute('aria-label', '关闭属性面板');
            closeBtn.title = '关闭';
            closeBtn.onclick = () => {
                const act = rightMenu.querySelector('.tool-menu-btns button.active');
                if (act) act.click();
                else app?.getController?.('RightMenu')?.rightmenu?.onBtnMenuClick?.(null);
                requestAnimationFrame(() => getApi()?.Resize?.());
            };
            head.append(title, closeBtn);
            rightPanel.prepend(head);
        }
        const observer = rightMenu ? new MutationObserver(() => requestAnimationFrame(() => getApi()?.Resize?.())) : null;
        if (rightMenu) observer.observe(rightMenu, { attributes: true, attributeFilter: ['style'] });
        return () => observer?.disconnect();
    }

    return { createSlotClaimer, bindTabKeyboard, fireTabActive, mountRightPanel };
});
