/* SPDX-License-Identifier: AGPL-3.0-only */
define(['common/main/lib/util/MagicDocStudio','documenteditor/main/app/view/MagicDocWordRibbon','documenteditor/main/app/view/MagicDocTable','documenteditor/main/app/view/MagicDocMarkdown','documenteditor/main/app/view/MagicDocBlankDocument','documenteditor/main/app/view/MagicDocHeading','documenteditor/main/app/view/MagicDocContentControls'], function (Studio, WordRibbon,MagicDocTable,Markdown,BlankDocument,Heading,ContentControls) {
    'use strict';
    function attach(view) {
        if (view.api) ContentControls.attach(view.api);
        var home = view.$el.find('.md-word');
        if (!home.length || !view.api || view.magicWritingAttached) return;
        view.magicWritingAttached = true;
        var api = view.api, root = document.documentElement;
        root.classList.add('md-writing');
        if (Studio.host) root.classList.add('md-workspace-frame');
        function sendState(disconnected) {
            if (!Studio.host) return;
            Studio.send({type:'magicdoc:writing-state', state:disconnected === true ? 'offline' :
                api.isDocumentModified() ? 'editing' : 'ready'});
        }
        function saveBeforeMode(e) {
            if(!Studio.accepts(e) || e.data?.type!=='magicdoc:save-before-mode')return;
            if(api.isDocumentModified())api.asc_Save();
            sendState();
        }
        window.addEventListener('message',saveBeforeMode);
        window.addEventListener('pagehide',()=>window.removeEventListener('message',saveBeforeMode),{once:true});
        sendState();
        const onStateChange = function () { sendState(); };
        const onDisconnect = function () { sendState(true); };
        api.asc_registerCallback('asc_onDocumentModifiedChanged', onStateChange);
        api.asc_registerCallback('asc_onDocumentCanSaveChanged', onStateChange);
        api.asc_registerCallback('asc_onEndAction', onStateChange);
        api.asc_registerCallback('asc_onCoAuthoringDisconnect', onDisconnect);
        home.on('click', '[data-word-menu]', function () {
            var left = DE.getController('LeftMenu').leftMenu;
            if (this.dataset.wordMenu === 'search') left.showMenu('advancedsearch', undefined, true);
            else left.showMenu('file');
        });
        WordRibbon.mount(view, api, home[0]);
        MagicDocTable.attach(api);
        Markdown.attach(api);
        const blank = BlankDocument.attach(api);
        const refreshHeading=Heading.attach(api,home[0]);
        var hint = document.createElement('div');
        hint.className = 'md-writing-hint'; hint.hidden = true;
        hint.setAttribute('aria-hidden', 'true');
        document.body.appendChild(hint);
        function place() {
            var doc = api.WordControl && api.WordControl.m_oLogicDocument;
            blank.refresh();
            refreshHeading();
            const starter = blank.isStarter(doc);
            var caret = document.getElementById('id_target_cursor');
            var r = caret && caret.getBoundingClientRect();
            hint.hidden = !(doc && ((doc.Content.length === 1 && doc.Content[0].IsEmpty?.()) || (starter && doc.GetCurrentParagraph() === doc.Content[1])) &&
                r && r.height && r.top > home[0].getBoundingClientRect().bottom && r.top < innerHeight &&
                home[0].offsetHeight && !document.querySelector('.modals-mask'));
            if (!hint.hidden) {
                var pr=api.get_TextProps().get_TextPr(), zoom=api.WordControl.m_nZoomValue/100;
                var style=doc.GetStyles().GetName(doc.GetCurrentParagraph().GetParagraphStyle());
                hint.textContent=starter?'输入“/”快速插入':/^(Title|Heading\b|标题)/i.test(style||'')?'请输入标题':'请输入正文';
                hint.style.fontFamily='"'+(pr.get_FontFamily()?.get_Name()||'').replace(/["\\]/g,'')+'","PingFang SC","Microsoft YaHei",sans-serif';
                hint.style.fontSize=Math.min(r.height,(pr.get_FontSize()||11)*96/72*zoom)+'px';
                hint.style.fontWeight=pr.get_Bold()?'700':'400';
                hint.style.fontStyle=pr.get_Italic()?'italic':'normal';
                hint.style.lineHeight=r.height+'px';
                hint.style.left = r.right + 'px';
                hint.style.top = r.top + 'px';
            }
        }
        var tick;
        function schedule() { cancelAnimationFrame(tick); tick = requestAnimationFrame(place); }
        // Decorations follow selection, scroll and page reflow, not document text.
        var observer = new MutationObserver(schedule);
        var caret = document.getElementById('id_target_cursor');
        if (caret) observer.observe(caret, {attributes:true, attributeFilter:['style']});
        api.asc_registerCallback('asc_onDocumentModifiedChanged', schedule);
        api.asc_registerCallback('asc_onDocumentPlaceChanged', schedule);
        api.asc_registerCallback('asc_onFocusObject', schedule);
        api.asc_registerCallback('asc_onZoomChange', schedule);
        window.addEventListener('resize', schedule);
        document.addEventListener('keyup', schedule, true);
        api.asc_SetViewRulers(false);
        requestAnimationFrame(function () {
            if (blank.isStarter(api.WordControl.m_oLogicDocument)) api.WordControl.m_oLogicDocument.MoveCursorToEndPos(false);
            if (root.classList.contains('md-workspace-frame') && !Common.UI.Themes.isDarkTheme()) api.asc_setSkin(Common.UI.Themes.getThemeColors());
            api.asc_SetViewRulers(false); api.Resize(); api.UpdateInterfaceState(); schedule();
        });
        window.addEventListener('pagehide', function () {
            observer.disconnect(); cancelAnimationFrame(tick);
            window.removeEventListener('resize', schedule);
            document.removeEventListener('keyup', schedule, true);
            api.asc_unregisterCallback?.('asc_onDocumentModifiedChanged', onStateChange);
            api.asc_unregisterCallback?.('asc_onDocumentCanSaveChanged', onStateChange);
            api.asc_unregisterCallback?.('asc_onEndAction', onStateChange);
            api.asc_unregisterCallback?.('asc_onCoAuthoringDisconnect', onDisconnect);
            api.asc_unregisterCallback?.('asc_onDocumentModifiedChanged', schedule);
            api.asc_unregisterCallback?.('asc_onDocumentPlaceChanged', schedule);
            api.asc_unregisterCallback?.('asc_onFocusObject', schedule);
            api.asc_unregisterCallback?.('asc_onZoomChange', schedule);
        }, {once:true});
    }
    return {attach: attach};
});
