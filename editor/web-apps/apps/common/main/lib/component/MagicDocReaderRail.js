/* SPDX-License-Identifier: AGPL-3.0-only */
/* Shared desktop command rail for PDF, Visio, read-only/restricted modes, and adapter-hosted editors.
   Editor-specific hooks (e.g. Presentation desk/media/skin) are registered via registerAppAdapter()
   from their own editor package so common/ never statically bundles presentationeditor code. */
define(['common/main/lib/util/MagicDocStudio','common/main/lib/component/MagicDocRibbonCore', 'common/main/lib/component/MagicDocPopover'], function (Studio, RibbonCore, Popover) {
    'use strict';
    const profiles = {
        presentationeditor: ['幻灯片', 'PPTX'],
        pdfeditor: ['PDF', 'PDF'],
        visioeditor: ['图页', 'VSDX'],
        documenteditor: ['文档', 'DOCX'],
        spreadsheeteditor: ['工作表', 'XLSX']
    };
    const adapters = Object.create(null);

    function registerAppAdapter(appName, adapter) {
        adapters[appName] = adapter;
    }

    function mount(view, mode) {
        const host = view.el, root = document.documentElement;
        view.releaseReaderRail?.();
        const app = Object.keys(profiles).find(k => location.pathname.includes('/' + k + '/'));
        if (!app) return;
        const application = {
            presentationeditor: window.PE,
            pdfeditor: window.PDFE,
            visioeditor: window.VE,
            documenteditor: window.DE,
            spreadsheeteditor: window.SSE
        }[app];
        const adapter = adapters[app];
        const main = () => application.getController('Main');
        const apiFor = () => view.api || main().api;
        const [label, format] = profiles[app];
        const rail = document.createElement('nav');
        rail.className = 'md-reader-rail';
        rail.setAttribute('aria-label', label + '工具栏');
        const isSlideDesk = app === 'presentationeditor' && mode.isEdit && !mode.isRestrictedEdit;
        const isHostedPreview = !!Studio.host && !isSlideDesk &&
            (main().editorConfig?.mode === 'view' || !mode.isEdit || (app === 'pdfeditor' && !mode.isPDFEdit && !mode.isPDFAnnotate));
        root.classList.add('md-reader');
        root.classList.toggle('md-reader-hosted', !!Studio.host);
        root.classList.toggle('md-reader-preview', isHostedPreview);
        root.classList.toggle('md-slide-preview', app === 'presentationeditor' && isHostedPreview);

        const button = (text, fn, parentEl = rail) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = text;
            b.onmousedown = e => e.preventDefault();
            b.onclick = e => { e.stopPropagation(); fn(b); };
            parentEl.append(b);
            return b;
        };

        const badge = document.createElement('span');
        badge.className = 'md-reader-kind';
        badge.textContent = label;
        rail.append(badge);

        let panel, heading, menu, anchor, originAnchor;
        function close(focus = false) {
            originAnchor?.removeAttribute('data-md-origin-anchor');
            panel?.removeAttribute('data-md-command-surface');
            heading?.remove();
            menu?.remove();
            anchor?.setAttribute('aria-expanded', 'false');
            if (focus) anchor?.focus();
            panel = heading = menu = anchor = originAnchor = null;
        }
        function position(el, b, w) {
            Popover.place(el, b, { gap: 6, margin: 8, width: w, setVars: true });
        }

        const file = button('菜单', b => open('file', b));
        file.className = 'md-reader-file-btn';
        file.setAttribute('aria-haspopup', 'menu');
        const categories = document.createElement('div');
        categories.className = 'md-reader-groups';
        rail.append(categories);
        const zoom = document.createElement('div');
        zoom.className = 'md-reader-zoom';
        rail.append(zoom);
        function scale(dir) {
            const api = apiFor();
            if (!api) return;
            if (dir === 'fit') api.zoomFitToWidth?.();
            else if (api.zoomIn && api.zoomOut) api[dir === 'in' ? 'zoomIn' : 'zoomOut']();
            else if (api.asc_setZoom && api.asc_getZoom) api.asc_setZoom(Math.min(5, Math.max(.1, api.asc_getZoom() + (dir === 'in' ? .1 : -.1))));
        }
        button('−', () => scale('out'), zoom).setAttribute('aria-label', '缩小');
        if (format !== 'XLSX') button('适合宽度', () => scale('fit'), zoom);
        button('＋', () => scale('in'), zoom).setAttribute('aria-label', '放大');

        const access = document.createElement('span');
        access.className = 'md-reader-access';
        access.textContent = mode.isRestrictedEdit ? '受限编辑' : main().editorConfig?.mode === 'view' || !mode.isEdit ? '只读' : '编辑';
        rail.append(access);
        host.prepend(rail);

        function buttons() {
            if (isHostedPreview) return;
            const live = [...host.querySelectorAll('.box-tabs .ribtab>a[data-tab]')].filter(
                a => a.dataset.tab !== 'file' && a.dataset.tab !== 'plugins' && a.dataset.tab !== 'review' &&
                    a.parentElement.style.display !== 'none' && view.getTab(a.dataset.tab)?.length
            );
            const key = live.map(a => a.dataset.tab + ':' + a.dataset.title).join('|');
            if (categories.dataset.key === key) return;
            categories.dataset.key = key;
            categories.replaceChildren();
            for (const a of live) {
                const b = button(a.dataset.title || a.textContent, el => open(a.dataset.tab, el), categories);
                b.dataset.commandGroup = a.dataset.tab;
                b.setAttribute('aria-haspopup', 'dialog');
            }
        }

        function open(key, b, title, opts) {
            if (!key) { close(); return; }
            if (!b && key === 'home') { close(); return; }
            const { width = 360, heading: showHeading = true } = typeof opts === 'number' ? { width: opts } : (opts || {});
            b = b || categories.querySelector('[data-command-group="' + CSS.escape(key) + '"]') || file;
            if (anchor === b && (menu || panel?.dataset.tab === key)) { close(true); return; }
            close();
            if (key === 'file') {
                anchor = file;
                menu = document.createElement('div');
                menu.className = 'md-reader-menu';
                menu.setAttribute('role', 'menu');
                const add = (text, fn) => button(text, () => { close(); fn(); }, menu).setAttribute('role', 'menuitem');
                const api = apiFor(), permissions = main().appOptions || mode;
                if (permissions.canDownloadOrigin && api?.asc_DownloadOrigin) add('下载原文件', () => api.asc_DownloadOrigin());
                if (permissions.canDownload && api?.asc_DownloadAs && Asc.c_oAscFileType[format] != null) {
                    add('下载 ' + format, () => api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[format])));
                }
                if (permissions.canPrint && api?.asc_Print) {
                    add('打印', () => api.asc_Print(new Asc.asc_CDownloadOptions(null, Common.Utils.isChrome || Common.Utils.isOpera)));
                }
                add('返回工作台', () => (Studio.host || window.top).location.assign('/studio/'));
                document.body.append(menu);
                position(menu, file, 178);
                menu.firstChild?.focus();
            } else {
                const target = view.getTab(key)?.[0];
                if (!target) return;
                // The SDK retains ownership, permissions and listeners of every control.
                // Only its presentation changes: commands live in an anchored drawer.
                const headingLabel = title || (key === 'review' ? '审阅' : b.textContent);
                anchor = b;
                panel = target;
                panel.dataset.mdCommandSurface = '';
                panel.setAttribute('aria-label', headingLabel);
                if (showHeading) {
                    heading = document.createElement('header');
                    heading.className = 'md-reader-heading';
                    heading.textContent = headingLabel;
                    button('×', () => close(true), heading).setAttribute('aria-label', '关闭工具面板');
                    panel.prepend(heading);
                }
                RibbonCore.fireTabActive(view, key);
                adapter?.onOpenCommandPanel?.(panel, key);
                position(panel, b, width);
                (heading?.lastChild || panel.querySelector('button:not(:disabled)'))?.focus();
            }
            anchor?.setAttribute('aria-expanded', 'true');
        }

        function openOrigin(key, b, selector, width = 300) {
            const target = view.getTab(key)?.[0];
            if (!target) return;
            const control = target.querySelector(selector);
            const slot = control?.closest('#slot-btn-inserttable,.slot-combo-insertshape,.btn-slot,.combo-dataview');
            if (!control || !slot) return;
            if (anchor === b && originAnchor === slot) { close(true); return; }
            close();
            anchor = b;
            panel = target;
            originAnchor = slot;
            panel.dataset.mdCommandSurface = 'origin';
            slot.dataset.mdOriginAnchor = '';
            position(panel, b, width);
            RibbonCore.fireTabActive(view, key);
            anchor.setAttribute('aria-expanded', 'true');
            control.click();
        }

        view.readerNavigation = open;

        function pop(b, entries, style) {
            close();
            anchor = b;
            menu = document.createElement('div');
            menu.className = 'md-reader-menu';
            if (style) menu.classList.add(style);
            menu.setAttribute('role', 'menu');
            function addItem([itemLabel, fn, enabled = true, preview, cls], parentEl) {
                const item = button(itemLabel, () => { close(); fn(); }, parentEl);
                item.disabled = !enabled;
                item.setAttribute('role', 'menuitem');
                if (cls) item.classList.add(cls);
                if (preview) {
                    const image = document.createElement('img');
                    image.src = preview;
                    image.alt = '';
                    item.prepend(image);
                }
            }
            for (const entry of entries) {
                if (!Array.isArray(entry[1])) { addItem(entry, menu); continue; }
                const [groupLabel, items] = entry;
                const group = document.createElement('div');
                const titleEl = document.createElement('strong');
                group.setAttribute('role', 'group');
                group.setAttribute('aria-label', groupLabel);
                titleEl.textContent = groupLabel;
                group.append(titleEl);
                menu.append(group);
                items.forEach(item => addItem(item, group));
            }
            document.body.append(menu);
            position(menu, b, menu.offsetWidth);
            anchor.setAttribute('aria-expanded', 'true');
            menu.querySelector('button:not(:disabled)')?.focus();
        }

        const releaseDismiss = Popover.bindDismiss({
            isOpen: () => !!anchor,
            inside: target => {
                if (originAnchor && target.closest('.dropdown-menu')) {
                    setTimeout(() => { if (originAnchor && !originAnchor.querySelector('.open')) close(); }, 0);
                    return true;
                }
                return rail.contains(target) || panel?.contains(target) || menu?.contains(target) ||
                    !!target.closest('.dropdown-menu,.asc-window,.modals-mask');
            },
            onClose: focus => close(focus),
            ignoreEscape: () => !!panel?.querySelector('.open') || Common.Utils.ModalWindow.isVisible()
        });

        const observer = new MutationObserver(buttons);
        if (view.$boxpanels[0]) observer.observe(view.$boxpanels[0], { childList: true });
        const tabs = host.querySelector('.box-tabs .tabs');
        if (tabs) observer.observe(tabs, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
        buttons();

        const releaseAdapter = adapter?.mount?.({
            view, mode, rail, button, open, openOrigin, close, pop,
            groups: categories, file, isSlideDesk, isHostedPreview,
            apiFor, isDocReady: () => !!main()._isDocReady
        });

        let releasePreviewLayout = null;
        if (isHostedPreview) {
            const syncPreviewLayout = () => requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
            Common.NotificationCenter.on('app:ready', syncPreviewLayout);
            syncPreviewLayout();
            releasePreviewLayout = () => Common.NotificationCenter.off('app:ready', syncPreviewLayout);
        }

        view.releaseReaderRail = () => {
            releasePreviewLayout?.();
            releaseAdapter?.();
            close();
            rail.remove();
            observer.disconnect();
            releaseDismiss();
            delete view.readerNavigation;
            delete view.releaseReaderRail;
            root.classList.remove('md-reader', 'md-reader-hosted', 'md-reader-preview', 'md-slide-preview');
        };
    }

    return { mount, registerAppAdapter };
});
