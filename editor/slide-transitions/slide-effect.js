// SPDX-License-Identifier: AGPL-3.0-only
// Called by the SDK's animation clock in both the slide preview and the slideshow.
function drawSlideEffect(transition, nextFrame, directions, types) {
    transition.CurrentTime = Date.now();
    if (transition.CurrentTime >= transition.EndTime) {
        transition.End(false);
        return;
    }
    const {x, y, w, h} = transition.Rect;
    const demo = transition.DemonstrationObject;
    const canvas = demo ? demo.Canvas : transition.HtmlPage.m_oEditor.HtmlElement;
    const ctx = canvas.getContext('2d');
    transition.SetBaseTransform();
    if (!demo) {
        transition.HtmlPage.m_oOverlayApi.Clear();
        transition.HtmlPage.m_oOverlayApi.CheckRect(x, y, w, h);
    }
    const vertical = transition.Param === directions.Param_Top || transition.Param === directions.Param_Bottom;
    const reverse = transition.Param === directions.Param_Right || transition.Param === directions.Param_Bottom;
    const axis = vertical ? h : w, cross = vertical ? w : h;
    const progress = Math.max(0, Math.min(1, transition._getPart()));
    const flip = transition.Type === types.Flip;
    const angle = Math.PI * progress * (flip ? 1 : 0.5);
    const cos = Math.cos(angle), sin = Math.sin(angle);

    // Project both visible faces around their common edge. Keep that nearest
    // edge in the screen plane so the rotating box stays inside the slide.
    function project(position, depth) {
        const nearest = flip ? sin : cos + sin;
        const scale = 2.6 / (2.6 - depth + nearest);
        return {along: axis * (1 + (reverse ? -1 : 1) * position * scale) / 2, span: cross * scale};
    }
    function face(cache, start, end, light) {
        const first = project(...start), last = project(...end);
        const strips = Math.min(180, Math.ceil(Math.abs(last.along - first.along) / 6));
        const image = cache.Image, rgb = cache.Color;
        let before = first;
        for (let i = 0; i < strips; i++) {
            const t = (i + 1) / strips;
            const after = project(start[0] + t * (end[0] - start[0]), start[1] + t * (end[1] - start[1]));
            const along = Math.min(before.along, after.along);
            const span = (before.span + after.span) / 2, margin = (cross - span) / 2;
            const breadth = Math.abs(after.along - before.along) + 0.5;
            const dest = vertical ? [margin, along, span, breadth] : [along, margin, breadth, span];
            if (image) {
                const fraction = (reverse ? strips - i - 1 : i) / strips;
                const source = vertical ? [0, fraction * image.height, image.width, image.height / strips]
                                        : [fraction * image.width, 0, image.width / strips, image.height];
                ctx.drawImage(image, ...source, ...dest);
            } else {
                ctx.fillStyle = rgb ? 'rgb(' + [rgb.r,rgb.g,rgb.b].join(',') + ')' : '#000';
                ctx.fillRect(...dest);
            }
            before = after;
        }
        // Shade the face once, including its converging top and bottom edges.
        function corner(p, sign) {
            const v = (cross + sign * p.span) / 2;
            return vertical ? [v, p.along] : [p.along, v];
        }
        ctx.beginPath();
        ctx.moveTo(...corner(first,-1)); ctx.lineTo(...corner(last,-1));
        ctx.lineTo(...corner(last,1)); ctx.lineTo(...corner(first,1)); ctx.closePath();
        ctx.fillStyle = 'rgba(0,0,0,' + (0.30 * (1 - light)) + ')';
        ctx.fill();
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    ctx.fillStyle = '#181a1e'; ctx.fillRect(0, 0, w, h);
    if (transition.Type === types.SlideFade) {
        function layer(cache, dx, dy) {
            if (cache.Image) ctx.drawImage(cache.Image, dx, dy, w, h);
            else {
                const c = cache.Color;
                ctx.fillStyle = c ? 'rgb(' + [c.r,c.g,c.b].join(',') + ')' : '#000';
                ctx.fillRect(dx, dy, w, h);
            }
        }
        ctx.globalAlpha = 1 - progress;
        layer(transition.CacheImage1, 0, 0);
        ctx.globalAlpha = progress;
        const offset = (reverse ? 1 : -1) * (1 - progress);
        layer(transition.CacheImage2, vertical ? 0 : offset * w, vertical ? offset * h : 0);
    } else if (flip) {
        const incoming = progress >= 0.5;
        const halfWidth = Math.abs(cos), depth = incoming ? -sin : sin;
        face(incoming ? transition.CacheImage2 : transition.CacheImage1,
             [-halfWidth, -depth], [halfWidth, depth], halfWidth);
    } else {
        const seam = [cos - sin, cos + sin];
        face(transition.CacheImage1, [-cos - sin, cos - sin], seam, cos);
        face(transition.CacheImage2, seam, [cos + sin, sin - cos], sin);
    }
    ctx.restore();
    transition.TimerId = nextFrame(transition._startSlideEffect);
    transition.OnAfterAnimationDraw();
}
