/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/component/MagicDocIcons'], function (Icons) {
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

    const RIGHT_PANEL_ORDER = [
        'id-right-menu-shape', 'id-right-menu-image', 'id-right-menu-chart',
        'id-right-menu-textart', 'id-right-menu-table', 'id-right-menu-pivot',
        'id-right-menu-slicer', 'id-right-menu-form', 'id-right-menu-text',
        'id-right-menu-cell', 'id-right-menu-slide', 'id-right-menu-signature'
    ];
    const RIGHT_PANEL_LABELS = {
        'id-right-menu-shape': '形状',
        'id-right-menu-image': '图片',
        'id-right-menu-chart': '图表',
        'id-right-menu-textart': '艺术字',
        'id-right-menu-table': '表格',
        'id-right-menu-pivot': '透视表',
        'id-right-menu-slicer': '切片器',
        'id-right-menu-form': '表单',
        'id-right-menu-text': '文本',
        'id-right-menu-cell': '单元格',
        'id-right-menu-slide': '幻灯片',
        'id-right-menu-signature': '签名'
    };
    const OBJECT_PANEL_TITLES = {
        'id-right-menu-shape': '形状样式',
        'id-right-menu-image': '图片样式',
        'id-right-menu-chart': '图表设置',
        'id-right-menu-textart': '艺术字样式',
        'id-right-menu-table': '表格样式',
        'id-right-menu-pivot': '透视表设置',
        'id-right-menu-slicer': '切片器设置',
        'id-right-menu-form': '表单设置'
    };

    function mountRightPanel(app, getApi, {showTabs = true} = {}) {
        const rightMenu = document.getElementById('right-menu');
        const rightPanel = rightMenu?.querySelector('.right-panel');
        const btnBar = rightMenu?.querySelector('.tool-menu-btns');
        const tabRow = document.querySelector('.md-word-tabrow, .md-sheet-tabrow');
        if (!rightMenu || !rightPanel) return () => {};

        const getEnabledButtons = () => {
            if (!btnBar) return [];
            const list = [...btnBar.querySelectorAll('button[id]')].filter(b => {
                if (!RIGHT_PANEL_LABELS[b.id]) return false;
                if (b.disabled || b.classList.contains('disabled') || b.classList.contains('hidden')) return false;
                if (b.style.display === 'none') return false;
                return true;
            });
            list.sort((a, b) => {
                const ia = RIGHT_PANEL_ORDER.indexOf(a.id);
                const ib = RIGHT_PANEL_ORDER.indexOf(b.id);
                return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
            });
            return list;
        };

        const isPanelOpen = () => {
            if (rightPanel.style.display === 'none') return false;
            if (rightMenu.style.width === '40px') return false;
            return getComputedStyle(rightPanel).display !== 'none';
        };

        const closePanel = () => {
            const act = btnBar?.querySelector('button.active');
            if (act) act.click();
            else {
                const rm = app?.getController?.('RightMenu')?.rightmenu;
                if (rm?.clearSelection) rm.clearSelection();
                else rm?.onBtnMenuClick?.(null);
            }
            if (rightPanel.style.display === 'none' && rightMenu.style.width !== '40px') {
                rightMenu.style.width = '40px';
            }
            Common.NotificationCenter.trigger('layout:changed', 'rightmenu');
            requestAnimationFrame(() => getApi()?.Resize?.());
        };

        const openBestPanel = () => {
            const run = () => {
                app?.getController?.('RightMenu')?.tryToShowRightMenu?.();
                const enabled = getEnabledButtons();
                const target = enabled[0];
                if (target && (!isPanelOpen() || !target.classList.contains('active'))) target.click();
                document.querySelectorAll('[data-value="prevent-canvas-click"]').forEach(el => el.setAttribute('data-value', ''));
                window.Common?.UI?.Menu?.Manager?.hideAll?.();
                requestAnimationFrame(() => getApi()?.Resize?.());
            };
            if (document.querySelector('.open > ul.dropdown-menu')) setTimeout(run, 0);
            else run();
        };
        if (window.Common && Common.UI) Common.UI.openMagicDocRightPanel = openBestPanel;

        let tabsBox = rightPanel.querySelector('.md-right-panel-tabs');
        let panelTitle = rightPanel.querySelector('.md-right-panel-head > .md-right-panel-title');
        if (!rightPanel.querySelector('.md-right-panel-head')) {
            const head = document.createElement('div');
            head.className = 'md-right-panel-head';
            if (showTabs) {
                tabsBox = document.createElement('div');
                tabsBox.className = 'md-right-panel-tabs';
                tabsBox.setAttribute('role', 'tablist');
                head.append(tabsBox);
            } else {
                panelTitle = document.createElement('span');
                panelTitle.className = 'md-right-panel-title';
                head.append(panelTitle);
            }
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'md-right-panel-close';
            closeBtn.textContent = '×';
            closeBtn.setAttribute('aria-label', '关闭属性面板');
            closeBtn.title = '关闭';
            closeBtn.onclick = closePanel;
            head.append(closeBtn);
            rightPanel.prepend(head);
        }

        let toggleBtn = tabRow?.querySelector('.md-props-toggle');
        if (tabRow && !toggleBtn) {
            toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'md-props-toggle';
            toggleBtn.hidden = true;
            toggleBtn.setAttribute('aria-pressed', 'false');
            toggleBtn.title = '展开或收起右侧属性面板（填充、边框、阴影等）';
            const toggleLabel = document.createElement('span');
            toggleLabel.textContent = '属性';
            toggleBtn.append(Icons.createSvg('sliders'), toggleLabel);
            toggleBtn.onclick = () => {
                if (isPanelOpen()) closePanel();
                else openBestPanel();
            };
            tabRow.append(toggleBtn);
        }

        let lastKey = '';
        const syncUI = () => {
            if (rightPanel.style.display === 'none' && rightMenu.style.width !== '40px') {
                rightMenu.style.width = '40px';
                Common.NotificationCenter.trigger('layout:changed', 'rightmenu');
            }
            const open = isPanelOpen();
            if (panelTitle) {
                const pane = rightPanel.querySelector('.content-box > .settings-panel.active');
                const source = pane && btnBar?.querySelector('button[content-target="' + CSS.escape(pane.id) + '"]');
                const label = RIGHT_PANEL_LABELS[source?.id];
                panelTitle.textContent = label ? label + '设置' : '属性设置';
            }
            if (!toggleBtn && !tabsBox) return;
            const enabled = getEnabledButtons();
            const primaryObj = enabled.find(b => OBJECT_PANEL_TITLES[b.id]);
            if (toggleBtn) {
                toggleBtn.hidden = !open && !primaryObj;
                toggleBtn.setAttribute('aria-pressed', String(open));
                toggleBtn.disabled = !open && enabled.length === 0;
                const labelEl = toggleBtn.querySelector('span');
                if (labelEl) labelEl.textContent = primaryObj ? OBJECT_PANEL_TITLES[primaryObj.id] : '属性';
            }
            if (tabsBox) {
                const activePaneId = rightPanel.querySelector('.content-box > .settings-panel.active')?.id || '';
                const key = enabled.map(b => b.id + (b.classList.contains('active') || b.getAttribute('content-target') === activePaneId ? '*' : '')).join('|');
                if (key !== lastKey) {
                    lastKey = key;
                    tabsBox.replaceChildren();
                    if (enabled.length <= 1) {
                        const title = document.createElement('span');
                        title.className = 'md-right-panel-title';
                        title.textContent = enabled[0] ? (RIGHT_PANEL_LABELS[enabled[0].id] + '设置') : '属性设置';
                        tabsBox.append(title);
                    } else {
                        for (const src of enabled) {
                            const active = src.classList.contains('active') || src.getAttribute('content-target') === activePaneId;
                            const tab = document.createElement('button');
                            tab.type = 'button';
                            tab.role = 'tab';
                            tab.textContent = RIGHT_PANEL_LABELS[src.id];
                            tab.setAttribute('aria-selected', String(active));
                            if (active) tab.className = 'active';
                            tab.onclick = () => {
                                if (!src.classList.contains('active')) src.click();
                            };
                            tabsBox.append(tab);
                        }
                    }
                }
            }
        };

        let raf = 0, lastOpen = isPanelOpen();
        const scheduleSync = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => {
                syncUI();
                const open = isPanelOpen();
                if (open !== lastOpen) {
                    lastOpen = open;
                    getApi()?.Resize?.();
                }
            });
        };

        const observer = new MutationObserver(scheduleSync);
        observer.observe(rightMenu, { attributes: true, attributeFilter: ['style'] });
        observer.observe(rightPanel, { attributes: true, attributeFilter: ['style'] });
        if (btnBar && (toggleBtn || tabsBox)) observer.observe(btnBar, { subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'style'] });
        const contentBox = rightPanel.querySelector('.content-box');
        if (contentBox && tabsBox) observer.observe(contentBox, { subtree: true, attributes: true, attributeFilter: ['class'] });
        if (contentBox && panelTitle) {
            for (const pane of contentBox.children) observer.observe(pane, { attributes: true, attributeFilter: ['class'] });
        }

        syncUI();
        return () => {
            cancelAnimationFrame(raf);
            observer.disconnect();
            toggleBtn?.remove();
            if (window.Common?.UI?.openMagicDocRightPanel === openBestPanel) {
                delete Common.UI.openMagicDocRightPanel;
            }
        };
    }

    function toggleCommentsPanel(app) {
        const btn = document.getElementById('left-btn-comments');
        if (btn?.classList.contains('active')) btn.click();
        else app?.getController?.('LeftMenu')?.leftMenu?.showMenu?.('comments');
    }

    return { labelDrawPen, createSlotClaimer, bindTabKeyboard, fireTabActive, mountRightPanel, toggleCommentsPanel };
});
