/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';
    const editors = {
        documenteditor: ['DE', ['DOCX', 'PDF', 'MD', 'HTML', 'JPG', 'PNG']],
        spreadsheeteditor: ['SSE', ['XLSX', 'PDF', 'CSV', 'PNG']],
        presentationeditor: ['PE', ['PPTX', 'PDF', 'PNG']],
        pdfeditor: ['PDFE', ['PDF']],
        visioeditor: ['VE', ['VSDX', 'PDF', 'PNG']]
    };

    function mount(view) {
        view.releaseHostedFile?.();
        if (window.parent === window.top) return;
        const type = location.pathname.split('/').find(segment => Object.hasOwn(editors, segment));
        if (!type) return;
        const [app, formats] = editors[type];
        let lastState;
        let wordApi, wordStats;

        function onDocInfo(info) {
            if (!info) return;
            const chars = info.get_SymbolsCount(), words = info.get_WordsCount(), pages = info.get_PageCount();
            if (chars >= 0 && words >= 0) {
                wordStats = {chars, words, pages};
                publish();
            }
        }

        function capabilities() {
            const main = window[app]?.getController('Main');
            const api = main?.api;
            const options = main?.appOptions;
            if (!main?._isDocReady || !api || !options) return;
            const readOnly = main.editorConfig?.mode === 'view' || !options.isEdit ||
                type === 'pdfeditor' && !options.isPDFEdit && !options.isPDFAnnotate;
            const dirty = api.asc_isDocumentModified?.() ?? api.isDocumentModified?.() ?? main._state?.isDocModified;
            const disconnected = !!main._state?.isDisconnected;
            const state = readOnly ? 'readonly' : disconnected ? dirty ? 'unsaved' : 'offline' : dirty ? 'editing' : 'ready';
            return {
                api, main, state,
                canSwitchMode: !disconnected && (type === 'pdfeditor'
                    ? options.canSwitchMode && (options.canPDFEdit || options.canPDFAnnotate) && main.editorConfig?.mode !== 'view'
                    : ['documenteditor', 'spreadsheeteditor', 'presentationeditor'].includes(type) &&
                      options.canLicense && main.permissions?.edit !== false),
                inPlaceMode: type === 'pdfeditor',
                canRename: !readOnly && !options.isReviewOnly && !options.isRestrictedEdit && !disconnected,
                canDownloadOriginal: !!(options.canDownloadOrigin || options.canDownload),
                canPrint: !!options.canPrint && typeof api.asc_Print === 'function',
                exports: options.canDownload && api.asc_DownloadAs ?
                    formats.filter(format => Asc.c_oAscFileType[format] != null) : []
            };
        }

        function publish() {
            const current = capabilities();
            if (!current) return;
            const {api, main, ...state} = current;
            if (type === 'documenteditor') state.wordStats = wordStats;
            else state.pageCount = type === 'spreadsheeteditor' ? api.asc_getWorksheetsCount?.() : api.getCountPages?.();
            const serialized = JSON.stringify(state);
            if (serialized === lastState) return;
            lastState = serialized;
            window.top.postMessage({type:'magicdoc:hosted-file', ...state}, location.origin);
        }

        function run(event) {
            if (event.origin !== location.origin || event.source !== window.top ||
                event.data?.type !== 'magicdoc:hosted-file-command') return;
            const current = capabilities();
            if (!current) return;
            const {command, format, mode} = event.data;
            if (command === 'document-info' && type === 'documenteditor' && current.api.startGetDocInfo) {
                if (wordApi !== current.api) {
                    wordApi?.asc_unregisterCallback('asc_onDocInfo', onDocInfo);
                    wordApi = current.api;
                    wordApi.asc_registerCallback('asc_onDocInfo', onDocInfo);
                }
                wordStats = undefined;
                publish();
                wordApi.startGetDocInfo();
                return;
            }
            if (command === 'save' && current.state === 'editing' && current.canSwitchMode) {
                current.api.asc_Save?.();
                return;
            }
            if (command === 'mode' && current.inPlaceMode && current.canSwitchMode && ['edit', 'view'].includes(mode)) {
                const {main} = current;
                const target = mode === 'edit' && !main.appOptions.canPDFEdit ? 'comment' : mode;
                main.onTryPdfModeApply(target, undefined, publish);
                return;
            }
            if (command === 'original' && current.canDownloadOriginal) {
                window.top.postMessage({type:'magicdoc:download-original'}, location.origin);
            } else if (command === 'print' && current.canPrint) {
                window.focus();
                if (typeof current.main.onPrint === 'function') {
                    current.main.onPrint();
                    return;
                }
                const inline = Common.Utils.isChrome || Common.Utils.isOpera ||
                    Common.Utils.isGecko && Common.Utils.firefoxVersion > 86;
                current.api.asc_Print(new Asc.asc_CDownloadOptions(null, inline));
            } else if (command === 'export' && current.exports.includes(format)) {
                window.focus();
                current.api.asc_DownloadAs(new Asc.asc_CDownloadOptions(Asc.c_oAscFileType[format]));
            }
        }

        // Report initial capabilities as soon as the editor is usable. Keep
        // polling for later permission, connection and save-state changes.
        Common.NotificationCenter.on('document:ready', publish);
        const timer = setInterval(publish, 500);
        window.addEventListener('message', run);
        publish();
        view.releaseHostedFile = () => {
            wordApi?.asc_unregisterCallback('asc_onDocInfo', onDocInfo);
            Common.NotificationCenter.off('document:ready', publish);
            clearInterval(timer);
            window.removeEventListener('message', run);
            delete view.releaseHostedFile;
        };
    }

    return {mount};
});
