/* =====================================================================
   components/diagrams.js — Phase B3 (lines, panels, shapes)
   arcWords        dashed arc drawn over the top of a centre (the badge), a dot sliding on it, words wiping in.  ref 002 / 004
     at, center=[540,452], rx=470, ry=320, span=75 (deg each side of the top), dur=1.4,
     words:[{text, x, y, size=80, at}], dot=true, out=null, layer='underCard'
   dashedConnector dashed curve drawn along its length through points.  ref 009 / 017
     at, points:[[x,y],…], dur=1.2, dash='30 24', width=6, color='connector', ends=false (ring dots), out=null, layer='stage'
   noteCard        icon, double rules, growing cream box + plate, heading groups, dark cursor bar, three tiles.  ref 013 / 014
     at, heading:[text,…], bar:text, tiles:[text,text,text], box=[124,910,874,538], out=null, layer='stage'
   windowOutline   rounded outline drawn along its length from the bottom of the left leg; legs fade out.  ref 011
     at, dur=3, x0=138, x1=947, top=236, legEnd=560, radius=27, color='accent', width=5, out=null, layer='stage'
   glassPanel      frosted pane + white outline drawn round it as a "snake" (and erased at out).  ref 014 / 015
     at, box=[153,842,753,753], blur=11, drawDur=1.7, out=null, eraseDur=3, layer='stage'
   spinner         image (wheel / sprite) fading in from blur and rotating.  ref 007 / 008 / 011 / 015
     at, image, x=540, y=1480, size=340, speed=15 (deg/s, − = ccw), angle=0, fade=0.3, flicker=false, glow=true, out=null, layer='stage'
   shatter         text or image that appears, then breaks into falling, turning slices.  ref 008 / 017
     at, breakAt, text|image, x=540, y=1300, size=120, w=600, h=300 (image), color='text', slices=9, seed=3, layer='stage'
   calloutPill     pill with text revealed RTL, an L-shaped rule and a ring dot with a turning sparkle.  ref 009
     at, text, box=[161,1108,737,184], size=117, color='tagA', dur=1.4, out=null, layer='stage'
   pictureCard     framed picture: slides down / fades / zooms in.  ref 008 (zodiac picture), 000 (tag pictures)
     at, image, box=[226,1120,628,339], entry='slideDown'|'fade'|'zoom', dur=0.7, out=null, layer='stage'
   ===================================================================== */
(function () {
const H = Engine.H, E = Engine;
const outlineGlow = tok => `drop-shadow(0 0 2px ${H.c(tok)}) drop-shadow(0 0 8px ${H.alpha(tok, .5)})`;

Lib.register('arcWords', {
  defaults: { center: [540, 452], rx: 470, ry: 320, span: 75, dur: 1.4, dot: true, out: null, layer: 'underCard',
    words: [] },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), g = H.layer(L), [cx, cy] = p.center, a = p.at;
    const pt = th => [cx + p.rx * Math.sin(th * Math.PI / 180), cy - p.ry * Math.cos(th * Math.PI / 180)];
    const pts = []; for (let th = p.span; th >= -p.span; th -= 5) pts.push(pt(th));
    const sv = H.dashDraw(g, H.smoothPath(pts), { at: a, dur: p.dur, ease: 'power2.out', dash: '16 12', width: 4, color: 'arc', glow: `drop-shadow(0 0 4px ${H.c('glowCool')})` });
    E.onFrame(t => { sv.style.transformOrigin = `${cx}px ${cy}px`; sv.style.transform = `rotate(${4 * (1 - H.prog(t, a, 0.5, 'power2.out'))}deg)`; });
    if (p.dot) { const d = H.div(g, `width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;background:${H.c('dot')};box-shadow:0 0 14px ${H.c('glow')}`);
      E.onFrame(t => { const q = H.prog(t, a + 0.1, 0.5, 'power2.out'), [x, y] = pt(16 * (1 - q)); d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.opacity = H.prog(t, a + 0.1, 0.35, 'none'); }); }
    const def = [[880, 230], [915, 335], [200, 230], [165, 335]];
    p.words.forEach((w, i) => { const [x, y] = [w.x ?? def[i % 4][0], w.y ?? def[i % 4][1]];
      const d = H.textLine(g, { x, y, size: w.size || 80, text: w.text, fill: H.grad('capCream', 'capMint', '90deg'), glow: `drop-shadow(0 0 8px ${H.c('glowCool')}) drop-shadow(0 3px 3px rgba(0,0,0,.45))`, maxWidth: 420 });
      const t0 = w.at ?? a + 0.3 + i * 0.35; H.clipWipe(d, t0, 0.4, 'power2.out'); H.fadeIn(d.ink, t0, 0.4, { blur: 10 }); });
    H.outro(g, p.out, 0.9, { blur: 8 });
  }
});

Lib.register('dashedConnector', {
  defaults: { dur: 1.2, dash: '30 24', width: 6, color: 'connector', ends: false, out: null, layer: 'stage', ease: 'power2.inOut' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L);
    H.dashDraw(g, p.points.length > 2 ? H.smoothPath(p.points) : `M${p.points[0][0]} ${p.points[0][1]} L${p.points[1][0]} ${p.points[1][1]}`, { at: p.at, dur: p.dur, dash: p.dash, width: p.width, color: p.color, ease: p.ease });
    if (p.ends) { const sv = H.svgLayer(g); [[p.points[0], p.at], [p.points[p.points.length - 1], p.at + p.dur]].forEach(([q, t0]) => {
      const c = H.svgEl(sv, 'circle', { cx: q[0], cy: q[1], r: 6.5, fill: 'none', stroke: H.c(p.color), 'stroke-width': 2.5 }); E.onFrame(t => c.style.opacity = H.prog(t, t0, 0.15, 'none')); }); }
    H.outro(g, p.out, 0.4, { blur: 4 });
  }
});

Lib.register('noteCard', {
  defaults: { box: [124, 910, 874, 538], heading: [], bar: '', tiles: [], out: null, layer: 'stage' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), [bx, by, bw, bh] = p.box, a = p.at, R = bx + bw, B = by + bh;
    const cx = R - 9, cy = by + 15.5;          /* icon centre near the box's top-right corner */
    const plate = H.div(g, `background:${H.c('notePlate')}`), cream = H.div(g, `background:${H.c('noteBox')}`);
    E.onFrame(t => { const qx = H.prog(t, a + 0.31, 1.15, 'power2.out'), qy = H.prog(t, a + 0.31, 1.15, 'power3.out'), l = H.lerp(R, bx, qx), b = H.lerp(by, B, qy);
      [[cream, 0, 0], [plate, 8, 9]].forEach(([d, dx, dy]) => { H.box(d, [l + dx, by + dy, R - l, Math.max(0, b - by)]); d.style.visibility = R - l > .5 ? 'visible' : 'hidden'; }); });
    const lines = [[0, by - 15, 4], [8, by - 7, 4]].map(([o, y, h]) => { const d = H.div(g, `top:${y}px;height:${h}px;background:${H.c('line')}`); return [d, o]; });
    const vl = [[R + 12, 0], [R + 20, 8]].map(([x, o]) => [H.div(g, `left:${x}px;width:3.5px;top:${cy}px;background:${H.c('line')}`), o]);
    E.onFrame(t => { const q = H.prog(t, a + 0.33, 1.5, 'power2.out'), l = H.lerp(cx, bx - 12, q);
      lines.forEach(([d, o]) => { d.style.left = (l + o) + 'px'; d.style.width = Math.max(0, cx - 30 - l) + 'px'; d.style.visibility = t >= a + 0.33 ? 'visible' : 'hidden'; });
      const v = H.lerp(cy, B + 9, H.prog(t, a + 0.21, 0.75, 'power2.out')); vl.forEach(([d, o]) => { d.style.height = Math.max(0, v + o - cy) + 'px'; d.style.visibility = t >= a + 0.21 ? 'visible' : 'hidden'; }); });
    /* heading groups */
    const hd = H.textLine(g, { x: bx + bw / 2, y: by + 120, size: 104, text: '', color: 'noteText', scaleX: 0.94, maxWidth: bw - 80 });
    p.heading.forEach((tx, i) => { const s = H.el('span', '', 'display:inline-block;white-space:pre', hd.ink); s.textContent = tx + (i < p.heading.length - 1 ? ' ' : '');
      const t0 = a + 0.67 + i * 0.38; E.onFrame(t => { const q = H.clamp01((t - t0) / 1); s.style.opacity = H.ease('power1.out')(q); s.style.transform = `translateX(${38 * (1 - H.ease('power3.out')(q))}px)`; }); });
    /* cursor bar */
    const barBox = [bx + 19, by + 181, bw - 46, 177], bar = H.div(g, `background:${H.c('noteBar')};overflow:hidden`, 'rtl'); H.box(bar, barBox);
    H.textLine(bar, { x: barBox[2] / 2, y: barBox[3] / 2 + 6, size: 110, text: p.bar, color: 'noteBarText', scaleX: 1.1, maxWidth: barBox[2] - 40 });
    const cur = H.div(g, `top:${barBox[1] + 1}px;height:${barBox[3] - 1}px;background:#fff`);
    const lead = t => H.lerp(barBox[0] + barBox[2], barBox[0], H.prog(t, a + 2.13, 1.77, 'power2.inOut'));
    E.onFrame(t => { const l = lead(t - 2 / 30); bar.style.clipPath = `inset(0 0 0 ${Math.max(0, l - barBox[0])}px)`; bar.style.visibility = t >= a + 2.2 ? 'visible' : 'hidden';
      const c0 = lead(t), c1 = l - 3; cur.style.left = c0 + 'px'; cur.style.width = Math.max(0, c1 - c0) + 'px'; cur.style.visibility = t >= a + 2.17 && t < a + 3.9 && c1 - c0 > .5 ? 'visible' : 'hidden'; });
    /* tiles */
    const tw = (bw - 60) / 3;
    p.tiles.slice(0, 3).forEach((tx, i) => { const x = R - 20 - (i + 1) * tw - i * 10, t0 = a + 4.07 + i * 0.7;
      const d = H.div(g, `left:${x}px;top:${barBox[1] + 197}px;width:${tw}px;height:143px;background:${H.c('noteTile')};overflow:hidden`, 'rtl');
      const two = /\n|\//.test(tx); H.textLine(d, { x: tw / 2, y: 76, size: two ? 58 : 100, html: String(tx).replace(/\s*[\n/]\s*/g, '<br>'), lh: two ? 1.15 : 1.3, color: 'noteText', maxWidth: tw - 16 });
      E.onFrame(t => { const q = H.prog(t, t0, 1, 'power3.out'); d.style.clipPath = `inset(0 0 0 ${(1 - q) * 100}%)`; d.style.visibility = t >= t0 ? 'visible' : 'hidden';
        d.style.transform = `translateX(${-9 * (1 - H.prog(t, t0, 0.43, 'power2.out'))}px)`; }); });
    /* icon (on top): disc + crescent + turning sparkle, slides in from the right */
    const ic = H.div(g, 'left:0;top:0;width:0;height:0');
    H.div(ic, `left:${7 - 40}px;top:${7 - 40}px;width:80px;height:80px;border-radius:50%;background:${H.c('notePlate')}`);
    H.div(ic, `left:-40px;top:-40px;width:80px;height:80px;border-radius:50%;background:${H.c('noteBox')};border:3px solid #fff`);
    const sp = H.svgLayer(ic, 58, 58); sp.setAttribute('viewBox', '-29 -29 58 58'); sp.style.left = '-29px'; sp.style.top = '-29px';
    H.svgEl(sp, 'path', { d: 'M29 0 Q1 1 0 29 Q-1 1 -29 0 Q-1 -1 0 -29 Q1 -1 29 0Z', fill: '#fff' }); sp.style.filter = 'drop-shadow(0 0 2px rgba(255,255,255,.8))';
    E.onFrame(t => { ic.style.visibility = t >= a ? 'visible' : 'hidden'; ic.style.transform = `translate(${H.lerp(1180, cx, H.prog(t, a, 0.5, 'power3.out'))}px,${cy}px)`;
      sp.style.opacity = H.prog(t, a + 0.93, 0.57, 'none'); sp.style.transform = `rotate(${35 + 30 * (t - a - 1.1)}deg)`; });
    if (p.out != null) E.onFrame(t => { const q = H.prog(t, p.out, 1.2, 'power2.in'); g.style.transform = `translateY(${-118 * q}px)`; g.style.opacity = 1 - H.prog(t, p.out + 0.86, 0.34, 'none');
      g.style.filter = q > 0.7 ? `blur(${3 * H.prog(t, p.out + 0.86, 0.34, 'none')}px)` : 'none'; });
  }
});

Lib.register('windowOutline', {
  defaults: { dur: 3, x0: 138, x1: 947, top: 236, legEnd: 560, radius: 27, color: 'accent', width: 5, out: null, layer: 'stage' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), r = p.radius, sv = H.svgLayer(g);
    const d = `M${p.x0} ${p.legEnd} L${p.x0} ${p.top + r} Q${p.x0} ${p.top} ${p.x0 + r} ${p.top} L${p.x1 - r} ${p.top} Q${p.x1} ${p.top} ${p.x1} ${p.top + r} L${p.x1} ${p.legEnd}`;
    const pa = H.svgEl(sv, 'path', { d, fill: 'none', stroke: H.c(p.color), 'stroke-width': p.width, 'stroke-linecap': 'round' }); sv.style.filter = outlineGlow(p.color);
    const m = `linear-gradient(180deg,#000 ${p.top + (p.legEnd - p.top) * 0.45}px,transparent ${p.legEnd}px)`; sv.style.webkitMaskImage = m; sv.style.maskImage = m;
    H.drawOn(pa, p.at, p.dur, 'power1.inOut');
    H.outro(g, p.out, 0.5, { blur: 4 });
  }
});

Lib.register('glassPanel', {
  defaults: { box: [153, 842, 753, 753], blur: 11, drawDur: 1.7, out: null, eraseDur: 3, layer: 'stage', line: 'line' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), [x, y, w, h] = p.box;
    const pane = H.div(g, `background:${H.c('glass')};backdrop-filter:blur(${p.blur}px);-webkit-backdrop-filter:blur(${p.blur}px)`); H.box(pane, p.box);
    const sv = H.svgLayer(g), per = 2 * (w + h);
    const pa = H.svgEl(sv, 'path', { d: `M${x + w} ${y} L${x + w} ${y + h} L${x} ${y + h} L${x} ${y} Z`, fill: 'none', stroke: H.c(p.line), 'stroke-width': 5, 'stroke-linejoin': 'round' });
    sv.style.filter = outlineGlow(p.line);
    E.onFrame(t => { const head = per * H.prog(t, p.at, p.drawDur, 'power1.inOut'), tail = p.out != null ? per * H.prog(t, p.out, p.eraseDur, 'power2.in') : 0;
      pa.setAttribute('stroke-dasharray', `0 ${tail} ${Math.max(0, head - tail)} ${per + 10}`); sv.style.visibility = head - tail > 0.5 ? 'visible' : 'hidden';
      const o = H.prog(t, p.at, 0.1, 'none') * (p.out != null ? 1 - H.prog(t, p.out, 0.6, 'none') : 1); pane.style.opacity = o; pane.style.visibility = o > 0.01 ? 'visible' : 'hidden'; });
  }
});

Lib.register('spinner', {
  defaults: { x: 540, y: 1480, size: 340, speed: 15, angle: 0, fade: 0.3, flicker: false, glow: true, out: null, layer: 'stage' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.div(L, `left:${p.x - p.size / 2}px;top:${p.y - p.size / 2}px;width:${p.size}px;height:${p.size}px` + (p.glow ? `;filter:drop-shadow(0 0 18px ${H.c('glowCool')})` : ''));
    const inner = H.div(g, 'inset:0;border-radius:50%;overflow:hidden'); inner.appendChild(H.image(p.image, 'image', 'contain')); inner.style.borderRadius = '50%';
    E.onFrame(t => { const q = H.prog(t, p.at, p.fade, 'power2.out'); let o = q;
      if (p.flicker && t < p.at + 0.45) o *= [1, .3, .9, .4, 1, .6, 1][Math.floor((t - p.at) * 15) % 7];
      if (p.out != null) o *= 1 - H.prog(t, p.out, 0.4, 'power1.in');
      inner.style.opacity = o; inner.style.filter = q < 1 ? `blur(${10 * (1 - q)}px)` : 'none'; g.style.visibility = t >= p.at && o > 0.003 ? 'visible' : 'hidden';
      inner.style.transform = `rotate(${p.angle + p.speed * (t - p.at)}deg)`; });
  }
});

Lib.register('shatter', {
  defaults: { x: 540, y: 1300, size: 120, w: 600, h: 300, color: 'text', slices: 9, seed: 3, layer: 'stage', fadeIn: 0.3 },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), rnd = H.seeded(p.seed * 7919 + 1);
    const make = parent => { if (p.image) { const b = H.div(parent, `left:${p.x - p.w / 2}px;top:${p.y - p.h / 2}px;width:${p.w}px;height:${p.h}px;overflow:hidden;border-radius:8px`); b.appendChild(H.image(p.image)); return b; }
      return H.textLine(parent, { x: p.x, y: p.y, size: p.size, text: p.text, color: p.color, shadow: `0 0 14px ${H.alpha('danger', .6)}, 0 4px 4px rgba(0,0,0,.4)`, maxWidth: 1000 }); };
    const whole = make(H.layer(g)); H.fadeIn(whole.parentNode, p.at, p.fadeIn, { blur: 8 });
    const n = p.slices, W = p.image ? p.w : 1000, x0 = p.x - W / 2;
    const pieces = Array.from({ length: n }, (_, i) => { const layer = H.layer(g); make(layer);
      const a = x0 + i * W / n, b = a + W / n; layer.style.clipPath = `polygon(${a}px 0,${b}px 0,${b}px 1920px,${a}px 1920px)`; layer.style.transformOrigin = `${(a + b) / 2}px ${p.y}px`;
      return { layer, vx: (rnd() - .5) * 220, vy: -120 - rnd() * 200, rot: (rnd() - .5) * 70, delay: rnd() * 0.07 }; });
    E.onFrame(t => { const broke = t >= p.breakAt; whole.parentNode.style.display = broke ? 'none' : '';
      pieces.forEach(pc => { if (!broke) { pc.layer.style.display = 'none'; return; } pc.layer.style.display = '';
        const k = Math.max(0, t - p.breakAt - pc.delay); pc.layer.style.transform = `translate(${pc.vx * k}px,${pc.vy * k + 1400 * k * k}px) rotate(${pc.rot * k * 2}deg)`;
        pc.layer.style.opacity = 1 - H.clamp01(k / 0.47); }); });
  }
});

Lib.register('calloutPill', {
  defaults: { box: [161, 1108, 737, 184], size: 117, color: 'tagA', dur: 1.4, out: null, layer: 'stage' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), [x, y, w, h] = p.box, a = p.at, R = x + w;
    const vr = H.div(g, `left:${R + 20}px;width:5px;top:${y + 3}px;background:${H.c('line')};box-shadow:0 0 6px ${H.c('lineGlow')}`);
    const br = H.div(g, `top:${y + h + 15}px;height:5px;background:${H.c('line')};box-shadow:0 0 6px ${H.c('lineGlow')}`);
    const pill = H.div(g, `left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${h / 2}px;overflow:hidden;background:linear-gradient(90deg,${H.c(p.color)},${H.c2(p.color)});box-shadow:inset 0 3px 0 rgba(255,255,255,.45),0 6px 14px rgba(0,0,0,.25)`, 'rtl');
    H.textLine(pill, { x: w / 2, y: h / 2 + 6, size: p.size, text: p.text, color: 'text', maxWidth: w - 60, shadow: '0 3px 4px rgba(0,0,0,.3)' });
    const sv = H.svgLayer(g), rc = [R + 10, y + h + 8], ring = H.svgEl(sv, 'circle', { cx: rc[0], cy: rc[1], r: 34, fill: 'none', stroke: H.c('accent'), 'stroke-width': 5, transform: `rotate(-90 ${rc[0]} ${rc[1]})` });
    const fill = H.svgEl(sv, 'circle', { cx: rc[0], cy: rc[1], r: 31, fill: H.c('cream') });
    const spk = H.svgEl(sv, 'path', { d: 'M20 0 Q1 1 0 20 Q-1 1 -20 0 Q-1 -1 0 -20 Q1 -1 20 0Z', fill: H.c('accent') });
    const C = 2 * Math.PI * 34; ring.setAttribute('stroke-dasharray', `0 ${C}`);
    E.onFrame(t => { vr.style.height = 200 * H.prog(t, a, 0.14, 'none') + 'px'; vr.style.visibility = t >= a ? 'visible' : 'hidden';
      const bl = H.lerp(R + 24, x + 3, H.prog(t, a + 0.1, 1.47, 'power2.out')); br.style.left = bl + 'px'; br.style.width = Math.max(0, R + 24 - bl) + 'px'; br.style.visibility = t >= a + 0.1 ? 'visible' : 'hidden';
      pill.style.clipPath = `inset(0 0 0 ${(1 - H.prog(t, a + 0.24, p.dur, 'expo.out')) * 100}%)`; pill.style.visibility = t >= a + 0.24 ? 'visible' : 'hidden';
      ring.setAttribute('stroke-dasharray', `${C * H.prog(t, a, 1.07, 'power1.inOut')} ${C}`); fill.style.opacity = H.prog(t, a + 0.77, 0.2, 'none');
      const s = H.prog(t, a + 0.14, 0.26, 'power2.out'); spk.setAttribute('transform', `translate(${rc[0]} ${rc[1]}) rotate(${-37 + 32.5 * Math.max(0, t - a - 0.97)}) scale(${s})`); spk.style.opacity = s; });
    H.outro(g, p.out, 0.5, { blur: 6 });
  }
});

Lib.register('pictureCard', {
  defaults: { box: [226, 1120, 628, 339], entry: 'slideDown', dur: 0.7, out: null, layer: 'stage', radius: 10 },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), [x, y, w, h] = p.box, g = H.div(L, `left:${x}px;top:${y}px;width:${w}px;height:${h}px`);
    H.div(g, `left:6px;top:6px;right:-6px;bottom:-6px;border-radius:${p.radius}px;background:var(--c-frame);box-shadow:0 0 12px var(--c-frameGlow)`);
    const fr = H.div(g, `inset:0;border-radius:${p.radius}px;overflow:hidden;border:1.5px solid rgba(255,255,255,.55);background:#111`); fr.appendChild(H.image(p.image));
    E.onFrame(t => { const q = H.prog(t, p.at, p.dur, p.entry === 'slideDown' ? 'power3.out' : 'power2.out'); let tr = '', op = 1, b = 0;
      if (p.entry === 'slideDown') tr = `translateY(${-(h + 60) * (1 - q)}px)`; else if (p.entry === 'zoom') { tr = `scale(${H.lerp(0.85, 1, q)})`; op = q; b = 8 * (1 - q); } else { op = q; b = 8 * (1 - q); }
      if (p.entry === 'slideDown') g.style.clipPath = `inset(${-(1 - q) * 0}px -20px -20px -20px)`;
      if (p.out != null) { const k = H.prog(t, p.out, 0.4, 'power1.in'); op *= 1 - k; b += 6 * k; }
      g.style.transform = tr; g.style.opacity = op; g.style.filter = b > 0.05 ? `blur(${b}px)` : 'none'; g.style.visibility = t >= p.at && op > 0.003 ? 'visible' : 'hidden'; });
  }
});
})();
