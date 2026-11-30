/* SPDX-License-Identifier: AGPL-3.0-only */
define(['underscore'], function (_) {
    'use strict';
    return {
        template: function (original, home) {
            var render = _.template(original);
            return function (options) {
                var compact = true;
                try { compact = localStorage.getItem('magicdoc.layout') !== 'classic'; } catch (_) {}
                return render(Object.assign({}, options, {magicHome: compact ? home : ''}));
            };
        },
        bind: function (view, mode) {
            var panel = view.$el.find('[data-magicdoc-home]');
            if (!panel.length) return;
            panel.find('[data-export]').prop('disabled', !mode.canDownload);
            panel.on('click.magicdoc', 'button[data-export]', function () {
                if (!mode.canDownload || !view.api) return;
                var format = Asc.c_oAscFileType[this.dataset.export];
                view.api.asc_DownloadAs(new Asc.asc_CDownloadOptions(format));
            });
            panel.on('click.magicdoc', 'button[data-panel]', function () {
                view.setTab(this.dataset.panel);
            });
        }
    };
});
