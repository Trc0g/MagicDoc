/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';
    // Studio can itself be embedded. Its direct DocsAPI frame uses a fixed
    // placeholder ID. The older /example/editor wrapper adds one parent.
    const direct = window.frameEditorId === 'magicdoc-office';
    const host = window.parent === window ? null : direct ? window.parent :
        window.parent !== window.top ? window.parent.parent : null;

    function accepts(event) {
        return !!host && event.origin === location.origin && event.source === host;
    }

    function send(data) {
        if (host) host.postMessage(data, location.origin);
    }

    return {host, accepts, send};
});
