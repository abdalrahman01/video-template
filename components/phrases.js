/* =====================================================================
   components/phrases.js — Phase B1 (display phrases and labelled bars)
   kineticPhrase  big gradient phrase: rises in from blur, slow drift, echo copies, blur out.  ref 000 / 006 / 007
     text, at, out=null, x=540, y=1200, size=128, color='gold'|'cream'|'pink', drift={x:0,y:-20,scale:1.04},
     echoes=[1.3] (scales of faint outline echoes), maxWidth=1000, layer='underCard'
   risePhrase     phrase settling from below, steady upward drift, big faint echo, fast exit.  ref 014 / 016 / 017
     text, at, out=at+1.6, x=540, y=1460, size=112, color='phrasePink'|'phraseYellow'|token, echo=1.6, echoDy=-34,
     scaleX=1, scaleY=1, maxWidth=960, layer='stage'
   cardWords      words that pop inside the card (0.6 opacity → full), small rise.  ref 005 / 006
     at, words:[{text, x, y, at?, size?}], size=132, gap=0.43, dur=0.17, rise=14, color='text', layer='card'
   wordFade       groups of words fading in one after another while sliding sideways.  ref 013 / 015
     at, text | groups:[{text, at}], stagger=0.4, x=540, y=1030, size=104, color='text', dur=1, dx=38, out=null, layer='stage'
   labelBand      coloured band with text, revealed RTL (or grown from its centre with edge bars).  ref 008 / 013
     at, text, box=[78,999,946,138], color='danger', variant='reveal'|'center', dur=1.9, size=92, role='display',
     textColor='text', out=null, layer='underCard'
   captionRow     dot + rule growing out of it + words fading in one by one.  ref 014 / 015 / 016
     at, text, y=1080, side='right'|'left', dur=1.7, size=66, dot='dot', rule='rule', petals=0, out=null, layer='stage'
   openBox        white lead box then accent box opening from a centre, text clipped by the box.  ref 011
     at, text, x=588, y=1049 (top), h=216, size=150, width=null (auto), dur=0.9, color='accent', textColor='ink', out=null, layer='stage'
   ===================================================================== */
(function () {
const H = Engine.H, E = Engine;
const FILLS = { gold: ['phraseGold', 'phraseGold2'], cream: ['cream', 'phraseGold'], pink: ['phrasePink', 'danger'], mint: ['capCream', 'capMint'] };
const fillOf = c => { const f = FILLS[c] || [c, c]; return H.grad(f[0], f[1]); };

Lib.register('kineticPhrase', {
  defaults: { out: null, x: 540, y: 1200, size: 128, color: 'gold', drift: { x: 0, y: -20, scale: 1.04 }, echoes: [1.3], maxWidth: 1000, layer: 'underCard', hold: 4 },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), g = H.div(L, `left:0;top:0;width:1080px;height:1920px;transform-origin:${p.x}px ${p.y}px`);
    const echoes = p.echoes.map(s => { const e = H.textLine(g, { x: p.x, y: p.y, size: p.size, text: p.text, color: 'transparent', maxWidth: p.maxWidth });
      e.ink.style.webkitTextStroke = `2.5px ${H.alpha(FILLS[p.color] ? FILLS[p.color][1] : p.color, .75)}`; e.style.opacity = 0; e.dataset.s = s; return e; });
    const m = H.textLine(g, { x: p.x, y: p.y, size: p.size, text: p.text, fill: fillOf(p.color), maxWidth: p.maxWidth,
      glow: `drop-shadow(0 0 10px ${H.c('phraseGlow')}) drop-shadow(0 4px 3px rgba(0,0,0,.55))` });
    const end = p.out ?? p.at + p.hold, D = p.drift;
    E.onFrame(t => { if (t < p.at) { g.style.visibility = 'hidden'; return; } g.style.visibility = 'visible';
      const a = H.prog(t, p.at, 0.45, 'expo.out'), dr = H.prog(t, p.at + 0.38, Math.max(0.1, end - p.at - 0.38), 'none');
      let y = 110 * (1 - a) + D.y * dr, x = D.x * dr, s = H.lerp(1.25, 1, a) * H.lerp(1, D.scale, dr), op = a, blur = 16 * (1 - H.prog(t, p.at, 0.38, 'power2.out'));
      if (p.out != null && t >= p.out) { const q = H.prog(t, p.out, 0.6, 'power2.in'); y += -95 * q; op *= 1 - q; blur += 10 * q; }
      g.style.opacity = op; g.style.transform = `translate(${x}px,${y}px) scale(${s})`;
      m.ink.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
      echoes.forEach(e => { const es = +e.dataset.s, k = H.prog(t, p.at, 0.5, 'power2.out'); e.style.opacity = 0.5 * k;
        e.style.transform = `translate(-50%,-50%) scale(${H.lerp(es + 0.4, es, k) * H.lerp(1, 1.09, dr)})`; }); });
  }
});

Lib.register('risePhrase', {
  defaults: { x: 540, y: 1460, size: 112, color: 'phrasePink', echo: 1.6, echoDy: -34, scaleX: 1, scaleY: 1, maxWidth: 960, layer: 'stage' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), out = p.out ?? p.at + 1.6;
    const echoTok = p.color === 'phraseYellow' ? 'accent' : 'phraseEcho';
    const gh = H.textLine(g, { x: p.x, y: p.y, size: p.size, text: p.text, color: echoTok, maxWidth: p.maxWidth });
    gh.style.transform = `translate(-50%,-50%) translateY(${p.echoDy}px) scale(${p.echo * p.scaleX},${p.echo * p.scaleY})`; gh.style.filter = 'blur(3px)'; gh.style.opacity = p.color === 'phraseYellow' ? .25 : 1;
    const m = H.textLine(g, { x: p.x, y: p.y, size: p.size, text: p.text, color: p.color, scaleX: p.scaleX, scaleY: p.scaleY, maxWidth: p.maxWidth, shadow: '0 5px 4px rgba(0,0,0,.45)' });
    void m;
    E.onFrame(t => { if (t < p.at || t > out + 0.4) { g.style.visibility = 'hidden'; return; } g.style.visibility = 'visible';
      const k = (t - p.at) * 30, settle = 37 * (1 - H.prog(t, p.at, 0.4, 'power2.out'));
      let y = settle - 1.8 * Math.max(0, k - 12), op = H.prog(t, p.at, 0.12, 'none'), b = 0;
      if (t >= out) { const q = H.prog(t, out, 0.34, 'power2.in'); y -= 60 * q; op *= 1 - q; b = 8 * q; }
      g.style.opacity = op; g.style.transform = `translateY(${y}px)`; g.style.filter = b > 0.05 ? `blur(${b}px)` : 'none'; });
  }
});

Lib.register('cardWords', {
  defaults: { size: 132, gap: 0.43, dur: 0.17, rise: 14, color: 'text', layer: 'card', out: null },
  build(ctx, p) {
    const L = ctx.place(p, 'card'), g = H.layer(L, 998, 560);
    p.words.forEach((w, i) => { const t0 = w.at ?? p.at + i * p.gap;
      const d = H.textLine(g, { x: w.x ?? 216, y: w.y ?? 221 + i * 131, size: w.size || p.size, text: w.text, color: p.color,
        shadow: `0 0 18px ${H.c('glowCool')}, 0 0 4px ${H.c('glowCool')}, 0 4px 4px rgba(0,0,0,.35)` });
      const base = d.style.transform;
      E.onFrame(t => { const a = t >= t0 ? 0.6 : 0, b = H.prog(t, t0, p.dur, 'power1.in'); d.style.opacity = t < t0 ? 0 : 0.6 + 0.4 * b;
        d.style.transform = `${base} translateY(${p.rise * (1 - b)}px)`; d.style.visibility = a ? 'visible' : 'hidden'; }); });
    H.outro(g, p.out, 0.4, { blur: 8 });
  }
});

Lib.register('wordFade', {
  defaults: { stagger: 0.4, x: 540, y: 1030, size: 104, color: 'text', dur: 1, dx: 38, out: null, layer: 'stage', shadow: '0 4px 4px rgba(0,0,0,.35)' },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L);
    const groups = p.groups || p.text.split(/\s+/).map((tx, i) => ({ text: tx, at: p.at + i * p.stagger }));
    const d = H.textLine(g, { x: p.x, y: p.y, size: p.size, text: '', color: p.color, shadow: p.shadow, scaleX: p.scaleX, scaleY: p.scaleY, maxWidth: p.maxWidth || 1000 });
    groups.forEach((gr, i) => { const s = H.el('span', '', 'display:inline-block;white-space:pre', d.ink); s.textContent = gr.text + (i < groups.length - 1 ? ' ' : '');
      E.onFrame(t => { const q = H.clamp01((t - gr.at) / p.dur); s.style.opacity = H.ease('power1.out')(q); s.style.transform = `translateX(${p.dx * (1 - H.ease('power3.out')(q))}px)`; }); });
    H.outro(g, p.out, 0.5, { blur: 6, dy: 40 });
  }
});

Lib.register('labelBand', {
  defaults: { box: [78, 999, 946, 138], color: 'danger', variant: 'reveal', dur: 1.9, size: 92, role: 'display', textColor: 'text', out: null, layer: 'underCard' },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), [x, y, w, h] = p.box, g = H.layer(L);
    const band = H.div(g, `left:${x}px;top:${y}px;width:${w}px;height:${h}px;overflow:hidden;` +
      `background:linear-gradient(90deg,${H.c2(p.color)} 0%,${H.c(p.color)} 60%,${H.c(p.color)} 100%);box-shadow:inset 0 3px 0 rgba(255,255,255,.22),0 0 14px ${H.alpha(p.color, .3)}`, 'rtl');
    const tx = H.textLine(band, { x: w / 2, y: h / 2 + h * 0.06, size: p.size, role: p.role, weight: p.weight, text: p.text, color: p.textColor, maxWidth: w - 40, shadow: '0 4px 0 rgba(0,0,0,.28)' });
    void tx;
    if (p.variant === 'center') {
      const bars = [0, 1].map(() => H.div(g, `top:${y - 4}px;height:${h + 8}px;background:${H.c('cream')};box-shadow:0 0 10px rgba(255,255,255,.4)`));
      E.onFrame(t => { const q = H.prog(t, p.at, p.dur, 'expo.out'), hw = w / 2 * q, cx = x + w / 2, bw = H.lerp(45, 10, q);
        band.style.clipPath = `inset(-2px ${w / 2 - hw}px -2px ${w / 2 - hw}px)`; band.style.visibility = t >= p.at ? 'visible' : 'hidden';
        bars[0].style.left = (cx - hw - bw) + 'px'; bars[1].style.left = (cx + hw) + 'px'; bars.forEach(b => { b.style.width = bw + 'px'; b.style.visibility = t >= p.at ? 'visible' : 'hidden'; }); });
    } else {
      E.onFrame(t => { const q = H.prog(t, p.at, p.dur, 'expo.out'); band.style.clipPath = `inset(-2px 0 -2px ${(1 - q) * 100}%)`; band.style.visibility = t >= p.at ? 'visible' : 'hidden'; });
    }
    H.outro(g, p.out, 0.5, { blur: 8, dy: 30 });
  }
});

Lib.register('captionRow', {
  defaults: { y: 1080, side: 'right', dur: 1.7, size: 66, dot: 'dot', rule: 'rule', petals: 0, out: null, layer: 'stage', x0: 113, x1: 994, color: null },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), R = p.side === 'right', r = 26;
    const dotX0 = R ? p.x1 + 106 : p.x0 + 85, dotX = R ? p.x1 : p.x0 + 29;
    const rule = H.div(g, `top:${p.y}px;height:7px;border-radius:3px;background:${H.c(p.rule)};box-shadow:0 0 8px ${H.c('glow')}`);
    let dot;
    if (p.petals) { dot = H.svgLayer(g, 2 * r, 2 * r); dot.setAttribute('viewBox', `${-r} ${-r} ${2 * r} ${2 * r}`); const n = p.petals, pr = r * Math.sin(Math.PI / n) * 1.12, cr = r - pr;
      H.svgEl(dot, 'circle', { r: cr + .5, fill: H.c(p.dot) }); for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; H.svgEl(dot, 'circle', { cx: cr * Math.cos(a), cy: cr * Math.sin(a), r: pr, fill: H.c(p.dot) }); } }
    else dot = H.div(g, `width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:${H.c(p.dot)};box-shadow:0 0 12px ${H.c('glow')}`);
    dot.style.left = -r + 'px'; dot.style.top = (p.y + 3.5 - r) + 'px';
    const txt = H.textLine(g, { x: (p.x0 + p.x1) / 2, y: p.y - p.size * 0.62, size: p.size, role: 'body', weight: 700, text: p.text, scaleX: p.scaleX || 0.9, scaleY: p.scaleY || 1.2, maxWidth: (p.x1 - p.x0) / 0.75 });
    if (p.fit !== false) E.afterFonts(() => { const sy = p.scaleY || 1.2, sx = Math.max(0.75, Math.min(1.3, (p.x1 - p.x0 - 10) / txt.offsetWidth));
      txt.style.transform = `translate(-50%,-50%) scale(${sx},${sy})`; });
    const fill = p.color ? H.grad(p.color, p.color) : H.grad('text', 'rule', '270deg');
    const ws = H.words(txt.ink, p.text); txt.ink.style.color = 'transparent'; H.lineGradientWords(txt, ws, fill);
    const t0 = p.at, wt0 = t0 + 0.3, step = (p.dur - 0.3) / Math.max(1, ws.length);
    E.onFrame(t => { const pop = H.prog(t, t0, 0.07, 'none'), mv = H.prog(t, t0, 0.9, 'power3.out'), x = H.lerp(dotX0, dotX, mv);
      dot.style.opacity = pop; dot.style.visibility = t >= t0 ? 'visible' : 'hidden'; dot.style.transform = `translateX(${x}px)`;
      const gr = H.prog(t, t0 + 0.15, p.dur, 'power2.out');
      if (R) { const right = x - 37, left = H.lerp(right, p.x0, gr); rule.style.left = left + 'px'; rule.style.width = Math.max(0, right - left) + 'px'; }
      else { const left = x + r, right = H.lerp(left, p.x1, gr); rule.style.left = left + 'px'; rule.style.width = Math.max(0, right - left) + 'px'; }
      rule.style.visibility = t >= t0 + 0.15 ? 'visible' : 'hidden';
      ws.forEach((s, i) => { s.style.opacity = H.clamp01((t - wt0 - i * step) / 0.19); }); });
    H.outro(g, p.out, 0.5, { blur: 6, dy: 40 });
  }
});

Lib.register('openBox', {
  defaults: { x: 588, y: 1049, h: 216, size: 150, width: null, dur: 0.9, color: 'accent', textColor: 'ink', out: null, layer: 'stage', lead: 0.167 },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L);
    const white = H.div(g, `top:${p.y}px;height:${p.h}px;background:#fff`), box = H.div(g, `top:${p.y}px;height:${p.h}px;background:${H.c(p.color)};overflow:hidden`, 'rtl');
    const tx = H.textLine(box, { x: 0, y: p.h / 2 + p.h * 0.05, size: p.size, text: p.text, color: p.textColor, scaleX: p.scaleX || 1.13, maxWidth: 1000 });
    let hw = (p.width || 0) / 2;
    E.afterFonts(() => { if (!p.width) hw = Math.min(520, tx.offsetWidth * (p.scaleX || 1.13) / 2 + 50); });
    E.onFrame(t => { const a = H.prog(t, p.at, p.dur, 'expo.out'), b = H.prog(t, p.at + p.lead, p.dur, 'expo.out');
      const set = (el, q) => { const w = 2 * hw * q; el.style.left = (p.x - w / 2) + 'px'; el.style.width = w + 'px'; el.style.visibility = q > 0.002 ? 'visible' : 'hidden'; };
      set(white, a); set(box, b); tx.style.left = hw * b + 'px'; });
    H.outro(g, p.out, 0.6, { blur: 4 });
  }
});
})();
