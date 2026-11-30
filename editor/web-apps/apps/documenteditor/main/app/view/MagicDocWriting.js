/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';
    function attach(view) {
        var home = view.$el.find('.md-word');
        if (!home.length || !view.api || view.magicWritingAttached) return;
        view.magicWritingAttached = true;
        var api = view.api, root = document.documentElement;
        root.classList.add('md-writing');
        if (window.parent !== window.top) root.classList.add('md-workspace-frame');
        function sendState(disconnected) {
            if (window.parent === window.top) return;
            window.top.postMessage({type:'magicdoc:writing-state', state:disconnected === true ? 'offline' :
                api.isDocumentModified() ? 'editing' : 'ready'}, location.origin);
        }
        sendState();
        api.asc_registerCallback('asc_onDocumentModifiedChanged', function () { sendState(); });
        api.asc_registerCallback('asc_onCoAuthoringDisconnect', function () { sendState(true); });
        home.on('click', '[data-word-menu]', function () {
            var left = DE.getController('LeftMenu').leftMenu;
            if (this.dataset.wordMenu === 'search') left.showMenu('advancedsearch', undefined, true);
            else left.showMenu('file');
        });
        home.on('change', '[data-md-style]', function () {
            api.put_Style(this.value);
            Common.NotificationCenter.trigger('edit:complete', view);
        });
        var select = home.find('[data-md-style]')[0];
        function styleChanged(name) {
            if (!name) return;
            if (!Array.from(select.options).some(function (o) { return o.value === name; })) {
                select.add(new Option(name, name));
            }
            select.value = name;
        }
        api.asc_registerCallback('asc_onParaStyleName', styleChanged);
        var hint = document.createElement('div');
        hint.className = 'md-writing-hint'; hint.hidden = true;
        hint.setAttribute('aria-hidden', 'true');
        var title = document.createElement('strong'), body = document.createElement('span');
        title.textContent = '请输入标题'; body.textContent = '请输入正文';
        hint.append(title, body); document.body.appendChild(hint);
        function place() {
            var doc = api.WordControl && api.WordControl.m_oLogicDocument;
            var caret = document.getElementById('id_target_cursor');
            var r = caret && caret.getBoundingClientRect();
            hint.hidden = !(doc && doc.Content.length === 1 && doc.Content[0].IsEmpty && doc.Content[0].IsEmpty() &&
                r && r.height && r.top > home[0].getBoundingClientRect().bottom && r.top < innerHeight &&
                home[0].offsetHeight && !document.querySelector('.modals-mask'));
            if (!hint.hidden) {
                hint.style.left = (r.left + 2) + 'px';
                hint.style.top = (r.top - 2) + 'px';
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
        window.addEventListener('resize', schedule);
        document.addEventListener('keyup', schedule, true);
        requestAnimationFrame(function () {
            api.asc_SetViewRulers(false); api.Resize(); api.UpdateInterfaceState(); schedule();
        });
        window.addEventListener('pagehide', function () { observer.disconnect(); cancelAnimationFrame(tick); }, {once:true});
    }
    return {attach: attach};
});
