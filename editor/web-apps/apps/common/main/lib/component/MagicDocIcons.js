/* SPDX-License-Identifier: AGPL-3.0-only */
/* Shared inline SVG path definitions and factory for Office custom toolbar controls. */
define([], function () {
    'use strict';

    const PATHS = {
        undo: 'M9 5 3 11l6 5M4 11h10a6 6 0 0 1 6 6',
        redo: 'm15 5 6 6-6 5m5-5H10a6 6 0 0 0-6 6',
        comment: 'M4 4h16v13H9l-5 4zM8 8h8M8 12h6',
        outline: 'M4 6h16M4 12h12M4 18h14',
        sliders: 'M4 6h16M4 12h16M4 18h16',
        caretDown: 'M3 4.5 6 7.5 9 4.5'
    };

    const NS = 'http://www.w3.org/2000/svg';

    function createSvg(pathOrName, cls, viewBox) {
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', viewBox || '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        if (cls) svg.setAttribute('class', cls);
        if (pathOrName === 'endnote') {
            const brackets = document.createElementNS(NS, 'path');
            brackets.setAttribute('d', 'M9.5 6.5h-3a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h3M18.5 6.5h3a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-3');
            brackets.setAttribute('class', 'icon-stroke-gray-primary');
            const stem = document.createElementNS(NS, 'path');
            stem.setAttribute('d', 'M12.5 13H14v7.5m-2 0h4');
            stem.setAttribute('class', 'icon-stroke-blue-primary');
            const dot = document.createElementNS(NS, 'circle');
            dot.setAttribute('cx', '14');
            dot.setAttribute('cy', '9.2');
            dot.setAttribute('r', '1.15');
            dot.setAttribute('class', 'icon-fill-blue-primary');
            svg.append(brackets, stem, dot);
            return svg;
        }
        const d = PATHS[pathOrName] || pathOrName;
        if (d) {
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', d);
            svg.append(path);
        }
        if (pathOrName === 'sliders') {
            for (const [cx, cy] of [[9, 6], [15, 12], [10, 18]]) {
                const circle = document.createElementNS(NS, 'circle');
                circle.setAttribute('cx', String(cx));
                circle.setAttribute('cy', String(cy));
                circle.setAttribute('r', '2');
                circle.setAttribute('fill', 'currentColor');
                svg.append(circle);
            }
        }
        return svg;
    }

    return { PATHS, createSvg };
});
