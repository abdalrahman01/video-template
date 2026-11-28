/* =====================================================================
   components/core_text.js — Phase A text components
   hookPill      red banner (or gold text) wiping in RTL, optional swoosh.   ref kit 000 / 004
     text, at, x=547, y=1077 (centre, stage px of the assembly), size=106, color='danger',
     variant='pill'|'gold', dur=0.75, pad=60, out=null, swoosh=false, layer='underCard'
   tagPair       hub → two dashed links → two tags with pictures; optional centre words.   ref 000
     at, right:{text,image}, left:{text,image}, center:{small,big}, y=1272 (tag top), hub=[548,1150],
     colorRight='tagA', colorLeft='tagB', size=84, out=null, layer='underCard'
   captionLines  lines of text, revealed by soft RTL wipe / word by word / clip.  ref 005, 011, 012
     at, lines:[{text, at?, size=72, x?, y?, from='capCream', to='capMint', role='display'|'body',
     weight, scaleX, scaleY, maxWidth=960}], mode='softWipe'|'words'|'clip', dur=0.7, gap=110,
     stagger=0.6, lag=90, glow=true, out=null, slot='underCard'
   ===================================================================== */
(function () {
const H = Engine.H, E = Engine;

Lib.register('hookPill', {
  defaults: { x: 547, y: 1077, size: 106, color: 'danger', variant: 'pill', dur: 0.75, pad: 60, out: null, swoosh: false, layer: 'underCard' },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), g = H.layer(L);
    if (p.variant === 'gold') {
      const d = H.textLine(g, { x: p.x, y: p.y, size: p.size * 1.6, text: p.text, fill: H.grad('phraseGold', 'phraseGold2'),
        glow: `drop-shadow(0 0 12px ${H.c('phraseGlow')}) drop-shadow(0 5px 3px rgba(0,0,0,.5))`, maxWidth: 1000 });
      H.clipWipe(d, p.at, p.dur, 'power3.out', 'rtl');
    } else {
      const h = Math.round(p.size * 0.99), pill = H.div(g, `left:${p.x}px;top:${p.y - h / 2}px;height:${h}px;transform:translateX(-50%);padding:0 ${p.pad}px;white-space:nowrap;` +
        `background:linear-gradient(90deg,${H.c2(p.color)},${H.c(p.color)});box-shadow:0 0 14px ${H.alpha(p.color, .4)};` +
        `color:var(--c-text);font-family:var(--f-display);font-size:${p.size}px;line-height:${h * 1.2}px;text-align:center;text-shadow:0 3px 4px rgba(0,0,0,.35)`, 'rtl');
      pill.textContent = p.text;
      E.afterFonts(() => { if (pill.offsetWidth > 1000) { pill.style.fontSize = p.size * 1000 / pill.offsetWidth + 'px'; } });
      H.clipWipe(pill, p.at, p.dur, 'power3.out', 'rtl');
    }
    if (p.swoosh) { const sv = H.svgLayer(g), pa = H.svgEl(sv, 'path', { d: `M${p.x - 140} ${p.y + 85} C${p.x - 90} ${p.y + 40} ${p.x + 60} ${p.y + 40} ${p.x + 150} ${p.y + 60}`,
        fill: 'none', stroke: H.c('arc'), 'stroke-width': 4, 'stroke-linecap': 'round' }); sv.style.filter = `drop-shadow(0 0 6px ${H.c('glowCool')})`;
      H.drawOn(pa, p.at + 0.35, 0.4); }
    H.outro(g, p.out, 0.6, { blur: 8 });
  }
});

Lib.register('tagPair', {
  defaults: { y: 1272, hub: [548, 1150], colorRight: 'tagA', colorLeft: 'tagB', size: 84, out: null, layer: 'underCard', center: null },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), g = H.layer(L), dy = p.y - 1272, a = p.at;
    const sides = [['right', 698, p.colorRight, 0], ['left', 88, p.colorLeft, 0.39]];
    sides.forEach(([k, x, col, dt]) => { const s = p[k]; if (!s) return;
      const tx = x + 147, ty = p.y;
      /* dashed link from the hub to the tag top */
      const sv = H.svgLayer(g), ln = H.svgEl(sv, 'line', { x1: p.hub[0], y1: p.hub[1] + dy, x2: tx, y2: ty - 4, stroke: H.c('connector'), 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-dasharray': '22 14', opacity: .85 });
      const len = Math.hypot(tx - p.hub[0], ty - 4 - p.hub[1] - dy);
      E.onFrame(t => { const f = H.prog(t, a + dt, 0.45, 'power1.inOut'); ln.setAttribute('x2', p.hub[0] + (tx - p.hub[0]) * f); ln.setAttribute('y2', p.hub[1] + dy + (ty - 4 - p.hub[1] - dy) * f); sv.style.visibility = f > 0.01 ? 'visible' : 'hidden'; });
      void len;
      const tag = H.div(g, `left:${x}px;top:${ty}px;width:294px;height:99px;background:linear-gradient(90deg,${H.c(col)},${H.c2(col)});color:var(--c-text);` +
        `font-family:var(--f-display);font-size:${p.size}px;line-height:124px;text-align:center;white-space:nowrap;overflow:hidden;text-shadow:0 3px 4px rgba(0,0,0,.25)`, 'rtl');
      tag.textContent = s.text || '';
      E.afterFonts(() => { const sw = tag.scrollWidth; if (sw > 280) tag.style.fontSize = p.size * 280 / sw + 'px'; });
      H.clipWipe(tag, a + dt + 0.08, 0.3, 'power2.out', 'rtl');
      if (s.image) { const pic = H.div(g, `left:${x - 1}px;top:${ty + 123}px;width:300px;height:218px;border-radius:10px`);
        H.div(pic, `left:6px;top:6px;right:-6px;bottom:-6px;border-radius:10px;background:var(--c-frame);box-shadow:0 0 12px var(--c-frameGlow)`);
        const fr = H.div(pic, 'inset:0;border-radius:10px;overflow:hidden;border:1.5px solid rgba(255,255,255,.55);background:#111'); fr.appendChild(H.image(s.image));
        H.fadeIn(pic, a + dt + 0.12, 0.3, { blur: 8, scale: 0.9 }); }
    });
    if (p.center) { const c = p.center;
      if (c.small) { const d = H.textLine(g, { x: 540, y: 1340 + dy, size: 66, text: c.small, color: 'textSoft', shadow: `0 0 12px ${H.c('glowCool')}`, maxWidth: 360 });
        H.fadeIn(d, a + 1.12, 0.32, { blur: 12, scale: 1.12 }); }
      if (c.big) { const d = H.textLine(g, { x: 540, y: 1450 + dy, size: 106, text: c.big, color: 'textSoft', shadow: `0 0 18px ${H.c('glowCool')}`, maxWidth: 380 });
        H.clipWipe(d, a + 1.34, 0.45, 'power2.out'); H.fadeIn(d.ink, a + 1.34, 0.45, { blur: 12 });
        const sv = H.svgLayer(g), sw = H.svgEl(sv, 'path', { d: `M410 ${1598 + dy} C450 ${1538 + dy} 600 ${1528 + dy} 682 ${1545 + dy} C600 ${1554 + dy} 470 ${1562 + dy} 410 ${1598 + dy} Z`, fill: 'none', stroke: H.c('arc'), 'stroke-width': 3.5 });
        sv.style.filter = `drop-shadow(0 0 6px ${H.c('glowCool')})`; H.drawOn(sw, a + 1.14, 0.3); } }
    H.outro(g, p.out, 0.7, { blur: 8 });
  }
});

Lib.register('captionLines', {
  defaults: { mode: 'softWipe', dur: 0.7, gap: 110, stagger: 0.6, lag: 90, glow: true, out: null, slot: 'underCard' },
  build(ctx, p) {
    const L = ctx.place(p, 'underCard'), g = H.layer(L);
    let y = p.y;
    p.lines.forEach((ln, i) => {
      const size = ln.size || 72, t0 = ln.at ?? (p.at + i * p.stagger);
      const ly = ln.y ?? y; y = ly + (ln.gap || p.gap) * (size / 72);
      const fill = H.grad(ln.from || 'capCream', ln.to || 'capMint', ln.dir || '90deg');
      const d = H.textLine(g, { x: ln.x ?? p.x, y: ly, size, text: ln.text, role: ln.role || 'display', weight: ln.weight, fill, scaleX: ln.scaleX, scaleY: ln.scaleY,
        maxWidth: ln.maxWidth || 960, glow: p.glow ? `drop-shadow(0 0 8px ${H.c('glowCool')}) drop-shadow(0 3px 3px rgba(0,0,0,.45))` : null });
      const mode = ln.mode || p.mode;
      if (mode === 'words') { d.ink.textContent = ''; const ws = H.words(d.ink, ln.text); H.lineGradientWords(d, ws, fill); d.ink.style.background = 'none';
        ws.forEach((s, k) => { const tw = ln.times ? ln.times[k] : t0 + k * (ln.wordGap || 0.3); H.fadeIn(s, tw, 0.35, { blur: 10, dy: 24, ease: 'power3.out' }); }); }
      else if (mode === 'clip') H.clipWipe(d, t0, ln.dur || p.dur, 'power2.out');
      else H.softWipe(d, t0, ln.dur || p.dur, { lag: p.lag });
    });
    H.outro(g, p.out, 0.5, { blur: 10, dy: -20 });
  }
});
})();
