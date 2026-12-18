/* SPDX-License-Identifier: AGPL-3.0-only */
/* Presentation-only SDK skin sync, slide-pane layout bounds patch, and slideshow IPC.
   Shared between Presentation edit desk (MagicDocSlideDesk) and Presentation preview mode. */
define([], function () {
    'use strict';

    const LIGHT_SKIN = {
        BackgroundColor: '#f4f5f4',
        BackgroundColorThumbnails: '#ffffff',
        BackgroundColorThumbnailsActive: '#ffffff',
        ThumbnailsPageOutlineActive: '#1a1a1a',
        ThumbnailsPageOutlineHover: '#b8b8b8',
        ThumbnailsPageNumberTextActive: '#1a1a1a'
    };

    function syncSlideSkin(getApi) {
        const api = getApi();
        if (!api?.WordControl || document.body.classList.contains('theme-type-dark')) return;
        Object.assign(AscCommon.GlobalSkin, LIGHT_SKIN);
        api.updateSkin();
    }

    function startSlideshow(getApi, fromCurrent) {
        const api = getApi();
        if (!api || !(api.getCountPages?.() > 0)) return;
        window.focus();
        PE.getController('Statusbar')?.onPreview?.(fromCurrent ? api.getCurrentPage() : 0, false, !!fromCurrent);
    }

    function bindSlideshowIPC(getApi) {
        const onMessage = e => {
            if (e.origin !== location.origin || e.source !== top) return;
            if (e.data?.type === 'magicdoc:start-slides') startSlideshow(getApi, e.data.fromCurrent === true);
            else if (e.data?.type === 'magicdoc:end-slides' && PE.getController('Viewport')?.previewPanel?.isVisible()) {
                getApi()?.EndDemonstration?.();
            }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }

    function attachSlideLayout(getApi, isDocReady) {
        let patchedW = null, origRecalc = null, origResize2 = null, origCheckHor = null, resizeQueued = false;
        const attach = () => {
            const api = getApi(), w = api?.WordControl;
            if (!w || patchedW === w) return;
            patchedW = w;
            const syncBounds = () => {
                const collapsed = !w.splitters?.[1] || w.splitters[1].position <= 1.5;
                const horShown = !!w.m_bIsHorScrollVisible && w.m_oScrollHor?.HtmlElement?.style.display !== 'none';
                const bottom = horShown ? (w.ScrollWidthMm || 0) : 0;
                let changed = false;
                if (w.m_oMainContent?.Bounds && collapsed && (w.m_oMainContent.Bounds.B !== 0 || !w.m_oMainContent.Bounds.isAbsB)) {
                    w.m_oMainContent.Bounds.B = 0; w.m_oMainContent.Bounds.isAbsB = true; changed = true;
                }
                if (w.m_oPanelRight?.Bounds && w.m_oPanelRight.Bounds.B !== bottom) { w.m_oPanelRight.Bounds.B = bottom; changed = true; }
                if (w.m_oMainView?.Bounds && w.m_oMainView.Bounds.B !== bottom) { w.m_oMainView.Bounds.B = bottom; changed = true; }
                if (w.m_oBottomPanesContainer?.HtmlElement) w.m_oBottomPanesContainer.HtmlElement.style.visibility = collapsed ? 'hidden' : '';
                return changed;
            };
            const queueResize = () => {
                if (resizeQueued) return;
                resizeQueued = true;
                requestAnimationFrame(() => { resizeQueued = false; api.Resize?.(); });
            };
            if (typeof w.recalculateMainContentBounds === 'function') {
                origRecalc = w.recalculateMainContentBounds;
                w.recalculateMainContentBounds = function () { const r = origRecalc.apply(this, arguments); syncBounds(); return r; };
            }
            if (typeof w.OnResize2 === 'function') {
                origResize2 = w.OnResize2;
                w.OnResize2 = function () { syncBounds(); return origResize2.apply(this, arguments); };
            }
            if (typeof w.checkNeedHorScroll === 'function') {
                origCheckHor = w.checkNeedHorScroll;
                w.checkNeedHorScroll = function () { const r = origCheckHor.apply(this, arguments); if (syncBounds()) queueResize(); return r; };
            }
            if (syncBounds()) queueResize();
        };
        Common.NotificationCenter.on('app:ready', attach);
        if (isDocReady()) attach();
        return () => {
            Common.NotificationCenter.off('app:ready', attach);
            if (patchedW) {
                if (origRecalc) patchedW.recalculateMainContentBounds = origRecalc;
                if (origResize2) patchedW.OnResize2 = origResize2;
                if (origCheckHor) patchedW.checkNeedHorScroll = origCheckHor;
                patchedW = null;
            }
        };
    }

    function attachPreviewMode(getApi, isDocReady) {
        const blockSlideSelect = e => {
            const mainView = e.target?.closest?.('#id_main_view');
            if (!mainView) return;
            const mainEl = document.getElementById('id_main');
            if (getComputedStyle(e.target).cursor === 'pointer' || (mainEl && getComputedStyle(mainEl).cursor === 'pointer')) return;
            window.focus();
            e.preventDefault();
            e.stopImmediatePropagation();
        };
        const sync = () => syncSlideSkin(getApi);
        const announce = () => {
            sync();
            top.postMessage({ type: 'magicdoc:slides-ready' }, location.origin);
        };
        const releaseIPC = bindSlideshowIPC(getApi);
        Common.NotificationCenter.on('app:ready', announce);
        Common.NotificationCenter.on('uitheme:changed', sync);
        if (isDocReady()) announce();
        for (const ev of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu']) {
            document.addEventListener(ev, blockSlideSelect, true);
        }
        return () => {
            releaseIPC();
            Common.NotificationCenter.off('app:ready', announce);
            Common.NotificationCenter.off('uitheme:changed', sync);
            for (const ev of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu']) {
                document.removeEventListener(ev, blockSlideSelect, true);
            }
        };
    }

    return { syncSlideSkin, startSlideshow, bindSlideshowIPC, attachSlideLayout, attachPreviewMode };
});
