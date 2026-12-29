/* SPDX-License-Identifier: AGPL-3.0-only */
define([], function () {
    'use strict';

    const HEADER_H = 24;
    const MOVE_W = 16;
    const BTN_W = 24;
    const FONT_SIZE = 12;
    const TAB_RADIUS = 5;
    const FONT_FAMILY = '"MiSans", "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

    function isDarkTheme() {
        return document.documentElement.getAttribute('data-theme') === 'dark' ||
            document.body.classList.contains('theme-type-dark') ||
            (window.AscCommon && window.AscCommon.GlobalSkin && window.AscCommon.GlobalSkin.Type === 'dark');
    }

    function getPalette(dark) {
        if (dark) {
            return {
                bg: '#262626',
                hover: '#333333',
                active: '#404040',
                border: '#444444',
                outlineHoverFill: 'rgba(255, 255, 255, 0.06)',
                divider: 'rgba(255, 255, 255, 0.14)',
                text: '#e5e5e5',
                textActive: '#ffffff',
                chevron: '#a3a3a3',
                icon: '#cccccc',
                iconActive: '#ffffff',
                grip: '#737373',
                gripActive: '#cccccc'
            };
        }
        return {
            bg: '#f7f8fa',
            hover: '#eceff3',
            active: '#e2e6ec',
            border: '#d0d5dd',
            outlineHoverFill: 'rgba(15, 23, 42, 0.04)',
            divider: 'rgba(15, 23, 42, 0.11)',
            text: '#262626',
            textActive: '#111111',
            chevron: '#666666',
            icon: '#4b5563',
            iconActive: '#111111',
            grip: '#a3a3a3',
            gripActive: '#525252'
        };
    }

    function traceRoundedRect(ctx, x, y, w, h, tl, tr, br, bl) {
        const maxR = Math.min(w / 2, h / 2);
        tl = Math.min(tl, maxR);
        tr = Math.min(tr, maxR);
        br = Math.min(br, maxR);
        bl = Math.min(bl, maxR);
        ctx.beginPath();
        ctx.moveTo(x + tl, y);
        ctx.lineTo(x + w - tr, y);
        if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
        ctx.lineTo(x + w, y + h - br);
        if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
        ctx.lineTo(x + bl, y + h);
        if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
        ctx.lineTo(x, y + tl);
        if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
        ctx.closePath();
    }

    function drawRefreshIcon(ctx, cx, cy, rPR, color) {
        // Mathematically tangent Lucide-style clockwise refresh icon fitted in [-r, r] (~11px optical size in 24px cell).
        const r = 4.8 * rPR;
        const tipX = cx + r;
        const tipY = cy - (Math.SQRT2 - 1) * r;
        const arm = (2 - Math.SQRT2) * r;

        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, 1.35 * rPR);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        ctx.arc(cx, cy, r, 0.16 * Math.PI, -0.25 * Math.PI, false);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(tipX, tipY - arm);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(tipX - arm, tipY);
        ctx.stroke();
        ctx.restore();
    }

    function drawImageIcon(ctx, cx, cy, rPR, color) {
        const w = 10.4 * rPR;
        const h = 8.6 * rPR;
        const x = cx - w / 2;
        const y = cy - h / 2;
        const rad = 1.6 * rPR;

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = Math.max(1, 1.25 * rPR);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        traceRoundedRect(ctx, x, y, w, h, rad, rad, rad, rad);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x + 3.1 * rPR, y + 2.8 * rPR, 0.9 * rPR, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(x + 1.5 * rPR, y + h - 1.3 * rPR);
        ctx.lineTo(x + 4.2 * rPR, y + h - 4.0 * rPR);
        ctx.lineTo(x + 6.0 * rPR, y + h - 2.3 * rPR);
        ctx.lineTo(x + 7.4 * rPR, y + h - 3.6 * rPR);
        ctx.lineTo(x + w - 1.4 * rPR, y + h - 1.5 * rPR);
        ctx.stroke();
        ctx.restore();
    }

    function drawChevron(ctx, cx, cy, rPR, color) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, 1.25 * rPR);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 2.8 * rPR, cy - 1.3 * rPR);
        ctx.lineTo(cx, cy + 1.6 * rPR);
        ctx.lineTo(cx + 2.8 * rPR, cy - 1.3 * rPR);
        ctx.stroke();
        ctx.restore();
    }

    function drawGripDots(ctx, cx, cy, rPR, color) {
        const dotR = Math.max(0.85, 0.9 * rPR);
        const dx = 1.75 * rPR;
        const dy = 3.25 * rPR;

        ctx.save();
        ctx.fillStyle = color;
        for (let row = -1; row <= 1; row++) {
            for (let col = -1; col <= 1; col += 2) {
                ctx.beginPath();
                ctx.arc(cx + col * dx, cy + row * dy, dotR, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    function makeIconCanvas(type, dark, isActive, isHover, rPR) {
        const size = Math.max(20, Math.round(BTN_W * rPR));
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const palette = getPalette(dark);
        const color = (isActive || isHover) ? palette.iconActive : palette.icon;
        if (type === window.AscCommon.CCButtonType.Toc) {
            drawRefreshIcon(ctx, size / 2, size / 2, rPR, color);
        } else if (type === window.AscCommon.CCButtonType.Image) {
            drawImageIcon(ctx, size / 2, size / 2, rPR, color);
        }
        canvas.asc_complete = true;
        return canvas;
    }

    function patchTrackPrototype(track) {
        if (!track) return null;
        const proto = Object.getPrototypeOf(track);
        if (!proto) return null;
        if (proto._magicDocStyled) return proto;

        const origCalcName = proto.CalculateNameRect;
        const origCalcMove = proto.CalculateMoveRect;
        const origGetButton = proto.getButton;
        if (typeof origCalcName !== 'function' ||
            typeof origCalcMove !== 'function' ||
            typeof origGetButton !== 'function') {
            return null;
        }
        proto._magicDocStyled = true;
        proto._magicDocOrig = {
            CalculateNameRect: origCalcName,
            CalculateMoveRect: origCalcMove,
            getButton: origGetButton
        };

        proto.CalculateNameRect = function (koefX, koefY) {
            if (this.isForm || this.transform) {
                return origCalcName.call(this, koefX, koefY);
            }
            if ('' == this.Name) return null;
            const naturalW = Math.ceil(this.parent.measure(this.Name));
            const hasMove = this.IsUseMoveRect();
            const hasArrow = this.IsNameAdvanced() && !this.IsNoUseButtons();
            const padL = hasMove ? 4 : 8;
            const padR = hasArrow ? 16 : 8;
            const width = naturalW + padL + padR;
            const rect = {
                X: this.Pos.X,
                Y: this.Pos.Y - HEADER_H / koefY,
                W: width / koefX,
                H: HEADER_H / koefY
            };
            if (hasMove) rect.X += MOVE_W / koefX;
            return rect;
        };

        proto.CalculateMoveRect = function (koefX, koefY, isCheckTrack) {
            if (this.isForm || this.transform || (this.formInfo && this.formInfo.MoveRectH !== undefined)) {
                return origCalcMove.call(this, koefX, koefY, isCheckTrack);
            }
            if (this.IsNoUseButtons() || this.IsFillFormsMode || this.isFixedForm) {
                if (isCheckTrack !== true) return null;
                const rectEmpty = { X: this.Pos.X, Y: this.Pos.Y, W: 0, H: HEADER_H / koefY };
                rectEmpty.Y -= rectEmpty.H;
                return rectEmpty;
            }
            const rect = { X: this.Pos.X, Y: this.Pos.Y, W: MOVE_W / koefX, H: HEADER_H / koefY };
            if ('' == this.Name && 0 == this.Buttons.length) rect.X -= rect.W;
            else rect.Y -= rect.H;
            return rect;
        };

        proto.getButton = function (xPos, yPos, koefX, koefY) {
            if (this.formInfo || this.isForm || this.transform) {
                return origGetButton.call(this, xPos, yPos, koefX, koefY);
            }
            if (!this.Buttons.length) return null;
            const rectOrigin = this.CalculateNameRect(koefX, koefY) || this.CalculateMoveRect(koefX, koefY);
            if (!rectOrigin) return null;
            let x = rectOrigin.X + rectOrigin.W;
            const y = rectOrigin.Y;
            const w = BTN_W / koefX;
            const h = HEADER_H / koefY;
            for (let indexB = 0; indexB < this.Buttons.length; indexB++) {
                if (xPos > x && xPos < x + w && yPos > y && yPos < y + h) {
                    return {
                        index: indexB,
                        x: x + this.OffsetX,
                        y: rectOrigin.Y + rectOrigin.H + this.OffsetY,
                        button: this.Buttons[indexB]
                    };
                }
                x += w;
            }
            return null;
        };
        return proto;
    }

    function restoreTrackPrototype(proto) {
        if (!proto || !proto._magicDocOrig) return;
        proto.CalculateNameRect = proto._magicDocOrig.CalculateNameRect;
        proto.CalculateMoveRect = proto._magicDocOrig.CalculateMoveRect;
        proto.getButton = proto._magicDocOrig.getButton;
        delete proto._magicDocOrig;
        delete proto._magicDocStyled;
    }

    function applyOutlineColor(ctx, obj, palette) {
        if (obj.Color && typeof obj.SetColor === 'function') {
            obj.SetColor(ctx);
        } else {
            ctx.strokeStyle = palette.border;
            ctx.fillStyle = palette.outlineHoverFill;
        }
    }

    function attach(api) {
        const drawDoc = api && api.WordControl && api.WordControl.m_oDrawingDocument;
        const cc = drawDoc && drawDoc.contentControls;
        if (!cc || cc._magicDocStyled || !window.AscCommon ||
            !AscCommon.CCButtonType || !AscCommon.ContentControlTrack ||
            typeof cc.DrawContentControlsTrack !== 'function' ||
            typeof cc.ContentControlsSaveLast !== 'function') {
            return;
        }
        cc._magicDocStyled = true;

        const patchedProtos = [];
        function ensureTrackPatched(track) {
            const proto = patchTrackPrototype(track);
            if (proto && patchedProtos.indexOf(proto) === -1) {
                patchedProtos.push(proto);
            }
            return !!proto;
        }

        const iconCache = Object.create(null);
        const origGetImageFn = cc.icons && typeof cc.icons.getImage === 'function' ? cc.icons.getImage : null;
        if (origGetImageFn) {
            const origGetImage = origGetImageFn.bind(cc.icons);
            cc.icons.getImage = function (type, isActive, isHover) {
                if (type === AscCommon.CCButtonType.Toc || type === AscCommon.CCButtonType.Image) {
                    const dark = isDarkTheme();
                    const rPR = (AscCommon.AscBrowser && AscCommon.AscBrowser.retinaPixelRatio) || 1;
                    const key = type + ':' + (dark ? 'd' : 'l') + ':' + (isActive ? 'a' : isHover ? 'h' : 'n') + ':' + Math.round(rPR * 100);
                    if (!iconCache[key]) {
                        iconCache[key] = makeIconCanvas(type, dark, !!isActive, !!isHover, rPR);
                    }
                    return iconCache[key];
                }
                return origGetImage(type, isActive, isHover);
            };
        }

        const origMeasures = cc.measures;
        const origMeasure = cc.measure;
        const origGetFont = cc.getFont;
        const origAddInFn = typeof cc.addTrackIn === 'function' ? cc.addTrackIn : null;
        const origAddHoverFn = typeof cc.addTrackHover === 'function' ? cc.addTrackHover : null;
        const origDrawFn = cc.DrawContentControlsTrack;
        const origDraw = origDrawFn.bind(cc);

        cc.measures = {};
        cc.measure = function (text) {
            if (!this.measures[text]) {
                const ctx = this.document && this.document.CanvasHitContext;
                if (!ctx || typeof ctx.measureText !== 'function') {
                    return typeof origMeasure === 'function' ? origMeasure.call(this, text) : 0;
                }
                ctx.font = FONT_SIZE + 'px ' + FONT_FAMILY;
                this.measures[text] = ctx.measureText(text).width;
            }
            return this.measures[text];
        };

        cc.getFont = function (koef) {
            if (!koef) return FONT_SIZE + 'px ' + FONT_FAMILY;
            const size = (1 + (FONT_SIZE * 2) / koef) | 0;
            return (1 & size ? (size >> 1) + '.5px ' : (size >> 1) + 'px ') + FONT_FAMILY;
        };

        if (origAddInFn) {
            const origAddIn = origAddInFn.bind(cc);
            cc.addTrackIn = function (obj, geom) {
                const res = origAddIn(obj, geom);
                if (cc.ContentControlObjects && cc.ContentControlObjects.length) {
                    ensureTrackPatched(cc.ContentControlObjects[cc.ContentControlObjects.length - 1]);
                }
                return res;
            };
        }
        if (origAddHoverFn) {
            const origAddHover = origAddHoverFn.bind(cc);
            cc.addTrackHover = function (obj, geom) {
                const res = origAddHover(obj, geom);
                if (cc.ContentControlObjects && cc.ContentControlObjects.length) {
                    ensureTrackPatched(cc.ContentControlObjects[cc.ContentControlObjects.length - 1]);
                }
                return res;
            };
        }

        function fallbackToNative(err) {
            cc.DrawContentControlsTrack = origDrawFn;
            cc.measures = (origMeasures && typeof origMeasures === 'object') ? origMeasures : {};
            cc.measure = origMeasure;
            cc.getFont = origGetFont;
            if (origGetImageFn && cc.icons) cc.icons.getImage = origGetImageFn;
            if (origAddInFn) cc.addTrackIn = origAddInFn;
            if (origAddHoverFn) cc.addTrackHover = origAddHoverFn;
            for (let i = 0; i < patchedProtos.length; i++) {
                restoreTrackPrototype(patchedProtos[i]);
            }
            patchedProtos.length = 0;
            if (typeof console !== 'undefined' && console.warn) {
                console.warn('[MagicDoc] ContentControls custom draw fell back to native renderer:', err);
            }
        }

        cc.DrawContentControlsTrack = function (overlay) {
            const ctx = overlay && overlay.m_oContext;
            if (!ctx || !this.document || !this.document.m_arrPages ||
                typeof overlay.CheckRect !== 'function' || typeof overlay.CheckPoint !== 'function') {
                fallbackToNative(new Error('Incompatible SDK overlay or document interface'));
                return origDraw(overlay);
            }

            let ctxDepth = 0;
            const saveCtx = function () { ctx.save(); ctxDepth++; };
            const restoreCtx = function () { if (ctxDepth > 0) { ctx.restore(); ctxDepth--; } };

            try {
                const pages = this.document.m_arrPages;
                const pageStart = this.document.m_lDrawingFirst;
                const pageEnd = this.document.m_lDrawingEnd;
                if (pageStart < 0) return;

                const objects = this.ContentControlObjects;
                if (!objects || !objects.length) {
                    this.ContentControlsSaveLast();
                    return;
                }

                const startPage = pages[pageStart];
                if (!startPage || !startPage.drawingPage) {
                    return origDraw(overlay);
                }
                const koefX = (startPage.drawingPage.right - startPage.drawingPage.left) / startPage.width_mm;
                const koefY = (startPage.drawingPage.bottom - startPage.drawingPage.top) / startPage.height_mm;
                const rPR = (AscCommon.AscBrowser && AscCommon.AscBrowser.retinaPixelRatio) || 1;
                const lw = Math.max(1, Math.round(rPR));
                const snap = function (v) { return (v | 0) + (lw % 2 ? 0.5 : 0); };
                const dark = isDarkTheme();
                const palette = getPalette(dark);
                const headerH = Math.round(HEADER_H * rPR);
                const moveW = Math.round(MOVE_W * rPR);
                const btnW = Math.round(BTN_W * rPR);
                const tabRadius = TAB_RADIUS * rPR;

                for (let nIdx = 0; nIdx < objects.length; nIdx++) {
                    const obj = objects[nIdx];
                    const patched = ensureTrackPatched(obj);

                    if (!patched || obj.isForm || obj.transform) {
                        const saved = this.ContentControlObjects;
                        this.ContentControlObjects = [obj];
                        try {
                            origDraw(overlay);
                        } finally {
                            this.ContentControlObjects = saved;
                        }
                        continue;
                    }

                    saveCtx();
                    applyOutlineColor(ctx, obj, palette);
                    ctx.lineWidth = lw;

                    // 1. Body outline (rects or paths)
                    if (obj.rects) {
                        for (let j = 0; j < obj.rects.length; j++) {
                            const geom = obj.rects[j];
                            if (geom.Page < pageStart || geom.Page > pageEnd) continue;
                            const drPage = pages[geom.Page].drawingPage;
                            const rx = (drPage.left + koefX * (geom.X + obj.OffsetX)) * rPR;
                            const ry = (drPage.top + koefY * (geom.Y + obj.OffsetY)) * rPR;
                            const rr = (drPage.left + koefX * (geom.R + obj.OffsetX)) * rPR;
                            const rb = (drPage.top + koefY * (geom.B + obj.OffsetY)) * rPR;
                            overlay.CheckRect(rx - lw, ry - lw, rr - rx + lw * 2, rb - ry + lw * 2);
                            ctx.beginPath();
                            ctx.rect(snap(rx), snap(ry), (rr - rx) | 0, (rb - ry) | 0);
                            if (obj.state == AscCommon.ContentControlTrack.Hover) ctx.fill();
                            ctx.stroke();
                        }
                    } else if (obj.paths) {
                        for (let j = 0; j < obj.paths.length; j++) {
                            const geom = obj.paths[j];
                            if (geom.Page < pageStart || geom.Page > pageEnd) continue;
                            const drPage = pages[geom.Page].drawingPage;
                            ctx.beginPath();
                            for (let p = 0; p < geom.Points.length; p++) {
                                const px = (drPage.left + koefX * (geom.Points[p].X + obj.OffsetX)) * rPR;
                                const py = (drPage.top + koefY * (geom.Points[p].Y + obj.OffsetY)) * rPR;
                                overlay.CheckPoint(px, py);
                                if (p === 0) ctx.moveTo(snap(px), snap(py));
                                else ctx.lineTo(snap(px), snap(py));
                            }
                            ctx.closePath();
                            if (obj.state == AscCommon.ContentControlTrack.Hover) ctx.fill();
                            ctx.stroke();
                        }
                    }

                    // 2. Active Content Control header tab & ComboRect
                    if (obj.state == AscCommon.ContentControlTrack.In &&
                        obj.Pos.Page >= pageStart && obj.Pos.Page <= pageEnd) {
                        const drPage = pages[obj.Pos.Page].drawingPage;
                        const sideOnly = ('' == obj.Name && 0 == obj.Buttons.length);
                        let hx = snap((drPage.left + koefX * (obj.Pos.X + obj.OffsetX)) * rPR);
                        let hy = snap((drPage.top + koefY * (obj.Pos.Y + obj.OffsetY)) * rPR);
                        if (sideOnly) hx -= moveW;
                        else hy -= headerH;

                        const hasMove = obj.IsUseMoveRect();
                        const nameRect = '' != obj.Name ? obj.CalculateNameRect(koefX, koefY) : null;
                        const widthName = nameRect ? Math.round(nameRect.W * koefX * rPR) : 0;
                        const xText = hx + (hasMove ? moveW : 0);
                        const widthHeader = (hasMove ? moveW : 0) + widthName + btnW * obj.Buttons.length;

                        if (widthHeader > 0) {
                            const pad = Math.ceil(3 * rPR);
                            overlay.CheckRect(hx - pad, hy - pad, widthHeader + pad * 2, headerH + pad * 2);

                            const tl = tabRadius;
                            const tr = sideOnly ? 0 : tabRadius;
                            const br = 0;
                            const bl = sideOnly ? tabRadius : 0;

                            // Base tab fill
                            traceRoundedRect(ctx, hx, hy, widthHeader, headerH, tl, tr, br, bl);
                            ctx.fillStyle = palette.bg;
                            ctx.fill();

                            // Segment highlights clipped cleanly inside the rounded tab silhouette
                            saveCtx();
                            traceRoundedRect(ctx, hx, hy, widthHeader, headerH, tl, tr, br, bl);
                            ctx.clip();

                            // 2a. Drag handle segment
                            if (hasMove) {
                                const moveActive = 1 === obj.visualState;
                                const moveHover = 0 === obj.visualState;
                                if (moveActive || moveHover) {
                                    ctx.fillStyle = moveActive ? palette.active : palette.hover;
                                    ctx.fillRect(hx, hy, moveW, headerH);
                                }
                                drawGripDots(
                                    ctx,
                                    hx + moveW / 2,
                                    hy + headerH / 2,
                                    rPR,
                                    (moveActive || moveHover) ? palette.gripActive : palette.grip
                                );
                            }

                            // 2b. Label + dropdown chevron segment
                            const nameActive = -1 === obj.ActiveButtonIndex;
                            const nameHover = -1 === obj.HoverButtonIndex;
                            if ('' != obj.Name && widthName > 0) {
                                if (nameActive || nameHover) {
                                    ctx.fillStyle = nameActive ? palette.active : palette.hover;
                                    ctx.fillRect(xText, hy, widthName, headerH);
                                }

                                const hasArrow = obj.IsNameAdvanced() && !obj.IsNoUseButtons();
                                const isRtl = ctx.direction === 'rtl';
                                const padL = (hasMove ? 4 : 8) * rPR;
                                const naturalW = obj.CalculateNameRectNatural() * rPR;

                                ctx.font = Math.round(FONT_SIZE * rPR) + 'px ' + FONT_FAMILY;
                                ctx.textAlign = 'start';
                                ctx.textBaseline = 'middle';
                                ctx.fillStyle = (nameActive || nameHover) ? palette.textActive : palette.text;

                                const textX = isRtl
                                    ? xText + widthName - padL
                                    : xText + padL;
                                obj.fillText(ctx, obj.Name, textX, hy + headerH / 2 + 0.5 * rPR, naturalW);

                                if (hasArrow) {
                                    const chevX = isRtl ? xText + 9 * rPR : xText + widthName - 9 * rPR;
                                    drawChevron(
                                        ctx,
                                        chevX,
                                        hy + headerH / 2,
                                        rPR,
                                        (nameActive || nameHover) ? palette.textActive : palette.chevron
                                    );
                                }
                            }

                            // 2c. Action buttons (e.g. TOC refresh, Picture pick, plugin buttons)
                            for (let bIdx = 0; bIdx < obj.Buttons.length; bIdx++) {
                                const btnType = obj.Buttons[bIdx];
                                if (btnType === AscCommon.CCButtonType.Signature) continue;
                                const bx = xText + widthName + btnW * bIdx;
                                const btnActive = obj.ActiveButtonIndex === bIdx;
                                const btnHover = obj.HoverButtonIndex === bIdx;

                                // Subtle vertical divider before this button unless either side is highlighted
                                const prevHighlighted = bIdx === 0
                                    ? (nameActive || nameHover)
                                    : (obj.ActiveButtonIndex === bIdx - 1 || obj.HoverButtonIndex === bIdx - 1);
                                if ((bIdx > 0 || widthName > 0) && !btnActive && !btnHover && !prevHighlighted) {
                                    const divX = snap(bx);
                                    ctx.beginPath();
                                    ctx.moveTo(divX, hy + 5 * rPR);
                                    ctx.lineTo(divX, hy + headerH - 5 * rPR);
                                    ctx.strokeStyle = palette.divider;
                                    ctx.lineWidth = lw;
                                    ctx.stroke();
                                }

                                if (btnActive || btnHover) {
                                    ctx.fillStyle = btnActive ? palette.active : palette.hover;
                                    ctx.fillRect(bx, hy, btnW, headerH);
                                }

                                const iconColor = (btnActive || btnHover) ? palette.iconActive : palette.icon;
                                if (btnType === AscCommon.CCButtonType.Toc) {
                                    drawRefreshIcon(ctx, bx + btnW / 2, hy + headerH / 2, rPR, iconColor);
                                } else if (btnType === AscCommon.CCButtonType.Image) {
                                    drawImageIcon(ctx, bx + btnW / 2, hy + headerH / 2, rPR, iconColor);
                                } else if (this.icons && typeof this.icons.getImage === 'function') {
                                    const image = this.icons.getImage(btnType, btnActive, btnHover);
                                    if (image) {
                                        const imgSize = Math.min(btnW - 6 * rPR, headerH - 6 * rPR);
                                        ctx.drawImage(
                                            image,
                                            Math.round(bx + (btnW - imgSize) / 2),
                                            Math.round(hy + (headerH - imgSize) / 2),
                                            Math.round(imgSize),
                                            Math.round(imgSize)
                                        );
                                    }
                                }
                            }

                            restoreCtx();

                            // Crisp outer tab border
                            applyOutlineColor(ctx, obj, palette);
                            ctx.lineWidth = lw;
                            traceRoundedRect(ctx, hx, hy, widthHeader, headerH, tl, tr, br, bl);
                            ctx.stroke();
                        }

                        // 2d. ComboBox / DropDownList right trigger button
                        if (obj.ComboRect) {
                            const cx = snap((drPage.left + koefX * (obj.ComboRect.X + obj.OffsetX)) * rPR);
                            const cy = snap((drPage.top + koefY * (obj.ComboRect.Y + obj.OffsetY)) * rPR);
                            const cb = snap((drPage.top + koefY * (obj.ComboRect.B + obj.OffsetY)) * rPR);
                            const ch = cb - cy;
                            const cw = Math.round(20 * rPR);
                            const comboIdx = obj.Buttons.length;
                            const comboActive = obj.ActiveButtonIndex === comboIdx;
                            const comboHover = obj.HoverButtonIndex === comboIdx;
                            const cr = Math.min(4 * rPR, ch / 2);

                            overlay.CheckRect(cx - lw, cy - lw, cw + lw * 2, ch + lw * 2);
                            traceRoundedRect(ctx, cx, cy, cw, ch, 0, cr, cr, 0);
                            ctx.fillStyle = comboActive ? palette.active : comboHover ? palette.hover : palette.bg;
                            ctx.fill();
                            applyOutlineColor(ctx, obj, palette);
                            ctx.lineWidth = lw;
                            ctx.stroke();

                            if (Math.round(7 * rPR) < ch) {
                                drawChevron(
                                    ctx,
                                    cx + cw / 2,
                                    cy + ch / 2,
                                    rPR,
                                    (comboActive || comboHover) ? palette.textActive : palette.chevron
                                );
                            }
                        }
                    }

                    restoreCtx();
                    ctx.beginPath();
                }

                this.ContentControlsSaveLast();
            } catch (err) {
                while (ctxDepth > 0) restoreCtx();
                fallbackToNative(err);
                return origDraw(overlay);
            }
        };

        if (cc.ContentControlObjects && cc.ContentControlObjects.length) {
            for (let i = 0; i < cc.ContentControlObjects.length; i++) {
                ensureTrackPatched(cc.ContentControlObjects[i]);
            }
            if (api.WordControl.OnUpdateOverlay) api.WordControl.OnUpdateOverlay();
        }
    }

    return { attach: attach };
});
