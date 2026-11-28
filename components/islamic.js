/* =====================================================================
   components/islamic.js — Phase B2
   verseBlock   Qur'an lines typed word by word (fade/blur/rise), reference lines, highlight bands
                that sweep RTL behind a line (following the recitation).  ref 001 / 018
     at, lines:[{text, kind='ayah'|'ref', at?, wordGap?}], x=499, y=372 (first line centre), size=34, refSize=0.85·size,
     lineGap=1.9·size, wordGap=0.07, highlights:[{line, at, dur, ease='none'}], out=null, layer='card'
     Tip: wrap the ayah in ﴿ ﴾ yourself; ayah numbers can be written as (٢٢٢).
   hadithPanel  the quote scene: medallion, gold frame drawn from the centre, 8-point stars, side white
                lines growing, drifting white rules, dark inner panel + warm ambient, the hadith typed word by
                word, optional red band behind one line, optional exit slide.  ref 003 / 004 / 005 / 010
     at, lines:[text,…], medallion=null (image id; CSS medallion if missing), label='محمد ﷺ', top=1115 (frame y),
     size=81, band:{line, at, dur=3}, out=null, exit='slide'|'fade', layer='stage'
   documentCard a page (image) flies up or flips into the card, then a highlighter sweeps RTL over a line.  ref 004 / 010
     at, image, box=[213,271,587,222] (card px), entry='fly'|'flip', highlight:{y=13,h=28,at,dur=4,from=1,to=0.3},
     out=null, exit='left'|'fade', layer='card'
   ===================================================================== */
(function () {
const H = Engine.H, E = Engine;

Lib.register('verseBlock', {
  defaults: { x: 499, y: 372, size: 34, wordGap: 0.07, highlights: [], out: null, layer: 'card' },
  build(ctx, p) {
    const L = ctx.place(p, 'card'), g = H.layer(L, 1080, 1920);
    const gap = p.lineGap || p.size * 1.9, rows = [];
    /* band layer first (under the text) */
    const bands = H.layer(g, 1080, 1920);
    let y = p.y, tcur = p.at;
    p.lines.forEach((ln, i) => { const ref = ln.kind === 'ref', size = ref ? (p.refSize || p.size * 0.85) : p.size;
      const d = H.textLine(g, { x: ln.x ?? p.x, y: ln.y ?? y, size, role: 'verse', weight: ref ? 600 : 700, text: '', color: ref ? 'verseRef' : 'verseText', scaleY: ref ? 1 : 1.12, lh: 2,
        shadow: `0 0 10px ${H.c('verseGlow')}, 0 2px 4px rgba(0,0,0,.45)`, maxWidth: p.maxWidth || 960 });
      const ws = H.words(d.ink, ln.text), t0 = ln.at ?? tcur, wg = ln.wordGap ?? p.wordGap;
      ws.forEach((s, k) => { const tw = t0 + k * wg; E.onFrame(t => { const q = H.clamp01((t - tw) / 0.25), e = 1 - (1 - q) ** 3;
        s.style.opacity = e; s.style.transform = `translateY(${8 * (1 - e)}px)`; s.style.filter = q < 1 ? `blur(${6 * (1 - e)}px)` : 'none'; }); });
      tcur = t0 + ws.length * wg + 0.1; rows.push({ d, y: ln.y ?? y, size }); y = (ln.y ?? y) + gap * (ref ? 0.8 : 1); });
    p.highlights.forEach(hl => { const r = rows[hl.line || 0]; if (!r) return;
      const band = H.div(bands, `top:${r.y - r.size * 0.72}px;height:${r.size * 1.48}px;background:${H.c('verseBand')};border-radius:4px`);
      let x0 = 0, x1 = 0; E.afterFonts(() => { const w = r.d.offsetWidth; x0 = r.d.offsetLeft - w / 2 - 6; x1 = x0 + w + 12; });
      E.onFrame(t => { const q = H.prog(t, hl.at, hl.dur || 3, hl.ease || 'none'), l = H.lerp(x1, x0, q);
        band.style.left = l + 'px'; band.style.width = Math.max(0, x1 - l) + 'px'; band.style.visibility = t >= hl.at ? 'visible' : 'hidden'; }); });
    H.outro(g, p.out, 0.5, { blur: 8, dy: -30 });
  }
});

Lib.register('hadithPanel', {
  defaults: { medallion: null, label: 'محمد ﷺ', top: 1115, size: 81, band: null, out: null, exit: 'slide', layer: 'stage', wordGap: 0.1, lineGap: 120 },
  build(ctx, p) {
    const L = ctx.place(p, 'stage'), g = H.layer(L), a = p.at, GF = p.top, bottom = Math.min(1840, GF + 603);
    const glowW = `drop-shadow(0 0 2px ${H.c('line')}) drop-shadow(0 0 7px ${H.c('lineGlow')}) drop-shadow(0 0 18px ${H.c('lineGlow')})`;
    const glowG = `drop-shadow(0 0 2px ${H.c('accent')}) drop-shadow(0 0 8px ${H.c('glow')}) drop-shadow(0 0 20px ${H.c('glow')})`;
    /* ambient + dark inner panel */
    const amb = H.div(g, `left:0;top:${GF - 120}px;width:1080px;height:${1920 - GF + 120}px;background:radial-gradient(ellipse 900px 640px at 540px 420px, ${H.c('ambient')} 0%, ${H.alpha('ambient', .5)} 60%, transparent 100%);` +
      `-webkit-mask-image:linear-gradient(180deg,#000 62%,transparent 88%);mask-image:linear-gradient(180deg,#000 62%,transparent 88%)`);
    const shade = H.div(g, `left:100px;width:900px;top:${GF + 81}px;background:${H.c('panelDark')}`);
    const botY = t => H.lerp(GF + 243, bottom - 6, H.prog(t, a + 1.3, 2.8, 'power2.out'));
    E.onFrame(t => { amb.style.opacity = H.prog(t, a + 0.7, 0.6, 'none') * H.lerp(0.55, 1, H.prog(t, a + 1.3, 3, 'power1.inOut'));
      shade.style.opacity = H.prog(t, a + 0.9, 0.2, 'none'); shade.style.height = Math.max(0, (t < a + 1.3 ? H.lerp(GF + 85, GF + 243, H.prog(t, a + 0.9, 0.4, 'none')) : botY(t)) - GF - 81) + 'px'; });
    const sv = H.svgLayer(g);
    const path = (d, stroke, w, glow) => { const e = H.svgEl(sv, 'path', { d, fill: 'none', stroke, 'stroke-width': w, 'stroke-linecap': 'round' }); e.style.filter = glow; return e; };
    /* gold frame: left half drawn from its outer end, right half from the centre */
    const gL = path(`M-10 ${GF + 70} Q0 ${GF} 70 ${GF} L540 ${GF}`, H.c('accent'), 3.5, glowG), gR = path(`M540 ${GF} L1010 ${GF} Q1080 ${GF} 1090 ${GF + 70}`, H.c('accent'), 3.5, glowG);
    H.drawOn(gL, a + 0.53, 0.24, 'none'); H.drawOn(gR, a + 0.83, 0.47, 'power1.out');
    /* side lines */
    const wL = path('', H.c('line'), 5, glowW), wR = path('', H.c('line'), 5, glowW);
    E.onFrame(t => { const b = H.lerp(GF + 127, bottom - 49, H.prog(t, a + 0.6, 1.47, 'power2.out')), c = H.lerp(bottom - 119, GF + 46, H.prog(t, a + 0.52, 1.7, 'power2.out'));
      wL.setAttribute('d', `M82 ${GF + 127} L82 ${b}`); wR.setAttribute('d', `M1002 ${bottom - 119} L1002 ${c}`);
      wL.style.visibility = t >= a + 0.6 ? 'visible' : 'hidden'; wR.style.visibility = t >= a + 0.52 ? 'visible' : 'hidden'; });
    /* drifting white rules (constant speed, clipped) */
    const rule = (y0, yfn, x0, x1, speed, len, tf) => { const w = H.div(g, `left:${x0}px;width:${x1 - x0}px;top:0;height:1920px;overflow:hidden`);
      const b = H.div(w, `height:5px;width:${len}px;border-radius:3px;background:linear-gradient(90deg,${H.c('line')} 0%,${H.alpha('line', .85)} 45%,${H.alpha('line', .6)} 80%,transparent 100%);filter:${glowW}`);
      E.onFrame(t => { w.style.opacity = H.prog(t, a + tf, 0.2, 'none'); const xl = (speed < 0 ? x1 - 90 : x0 + 10) + speed * (t - a - tf);
        b.style.left = (xl - x0) + 'px'; b.style.top = ((yfn ? yfn(t) : y0) - 2.5) + 'px'; }); };
    rule(GF + 80, null, 116, 1000, -94, 740, 0.95); rule(0, t => botY(t), 100, 990, 94.5, 690, 1.27);
    /* 8-point stars */
    const star8 = (cx, cy, r, t0, i) => { let d = ''; for (let k = 0; k < 16; k++) { const an = k * Math.PI / 8 - Math.PI / 2, rr = k % 2 ? r * 0.45 : r; d += (k ? 'L' : 'M') + (cx + rr * Math.cos(an)).toFixed(1) + ' ' + (cy + rr * Math.sin(an)).toFixed(1); }
      const s = H.svgEl(sv, 'path', { d: d + 'Z', fill: H.c('accent') }); s.style.filter = `drop-shadow(0 0 4px ${H.c('accent')}) drop-shadow(0 0 14px ${H.c('glow')})`; s.style.transformOrigin = `${cx}px ${cy}px`;
      E.onFrame(t => { const q = H.prog(t, t0, 0.1, 'power2.out'), br = t > t0 + 0.2 ? 1 + 0.04 * (1 - Math.cos((t - t0 - 0.2 - i * 0.3) * Math.PI / 0.6)) : 1;
        s.style.opacity = q; s.style.transform = `scale(${H.lerp(0.5, 1, q) * br})`; }); };
    star8(1000, bottom - 75, 32, a + 0.45, 0); star8(80, GF + 80, 30, a + 0.52, 1);
    /* band behind one line, then the hadith words */
    const lines = p.lines.map(x => typeof x === 'string' ? { text: x } : x);
    const lineY = i => GF + 213 + i * p.lineGap;
    if (p.band) { const B = p.band, y = lineY(B.line || 0), bd = H.div(g, `top:${y - 2}px;height:${p.size * 0.93}px;background:${H.alpha('danger2', .78)}`);
      E.onFrame(t => { const q = H.prog(t, B.at, B.dur || 3, 'power2.out'); const r = 975 - 46 * q, l = H.lerp(975, 196, q);
        bd.style.left = l + 'px'; bd.style.width = Math.max(0, r - l) + 'px'; bd.style.visibility = t >= B.at && r - l > 1 ? 'visible' : 'hidden'; }); }
    let tw = a + 0.96;
    lines.forEach((ln, i) => { const d = H.textLine(g, { x: ln.x ?? 564, y: lineY(i) + p.size * 0.38, size: p.size, text: '', color: 'quoteText', maxWidth: 860,
        shadow: `0 0 4px ${H.c('glow')}, 0 0 14px ${H.c('glow')}, 0 0 34px ${H.alpha('accent', .35)}, 0 3px 4px rgba(0,0,0,.45)` });
      H.words(d.ink, ln.text).forEach(s => { const t0 = ln.at != null && s === d.ink.firstChild ? ln.at : tw; tw = t0 + p.wordGap;
        H.fadeIn(s, t0, 0.2, { blur: 8, dy: 6 }); }); tw += 0.12; });
    /* medallion (in front of the frame) */
    const M = H.div(g, `left:${540 - 110}px;top:${GF - 115}px;width:220px;height:220px;filter:drop-shadow(0 0 10px ${H.alpha('cream', .75)}) drop-shadow(0 0 34px ${H.alpha('cream', .45)})`);
    const info = p.medallion && E.mediaInfo(p.medallion);
    const css = () => { M.innerHTML = `<div style="position:absolute;inset:14%;border-radius:50%;background:radial-gradient(circle,#fffdf3 0 56%,${H.c('accent')} 57% 60%,#fff8e4 61% 70%,transparent 72%);display:flex;align-items:center;justify-content:center;font-family:var(--f-verse);font-weight:700;font-size:26px;color:${H.c('ink')}"><div style="border-radius:50%;width:58%;height:58%;border:2px solid ${H.c('accent')};display:flex;align-items:center;justify-content:center;background:#f6edd2;direction:rtl">${p.label}</div></div>`; };
    if (info && !info.missing) { const im = H.el('img', '', 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain', M); im.alt = '';
      E.extraReady.push(new Promise(r => { im.onload = r; im.onerror = () => { css(); r(); }; })); im.src = info.url; } else css();
    E.onFrame(t => { M.style.opacity = H.prog(t, a + 0.1, 0.1, 'none'); M.style.transform = `translateY(${-78 * (1 - H.prog(t, a + 0.1, 0.63, 'power2.out'))}px)`; });
    /* exit */
    if (p.out != null) { if (p.exit === 'fade') H.outro(g, p.out, 0.8, { blur: 8 });
      else E.onFrame(t => { const q = H.prog(t, p.out, 2, 'power2.inOut'); g.style.transform = `translateX(${996 * q}px)`; g.style.visibility = q >= 1 ? 'hidden' : ''; }); }
  }
});

Lib.register('documentCard', {
  defaults: { box: [213, 271, 587, 222], entry: 'fly', highlight: null, out: null, exit: 'left', layer: 'card' },
  build(ctx, p) {
    const L = ctx.place(p, 'card'), [x, y, w, h] = p.box, a = p.at;
    const doc = H.div(L, `left:${x}px;top:${y}px;width:${w}px;height:${h}px;box-shadow:0 10px 24px rgba(0,0,0,.35);background:#fbfaf5;transform-origin:50% 50%`);
    doc.appendChild(H.image(p.image, 'doc', 'fill'));
    if (p.highlight) { const Hl = p.highlight, hl = H.div(doc, `top:${Hl.y ?? 13}px;height:${Hl.h ?? 28}px;background:${H.c('highlightMark')};mix-blend-mode:multiply`);
      E.onFrame(t => { const q = H.prog(t, Hl.at, Hl.dur ?? 4, Hl.ease || 'none'), r = (Hl.from ?? 1) * w, l = H.lerp(r, (Hl.to ?? 0.3) * w, q);
        hl.style.left = l + 'px'; hl.style.width = Math.max(0, r - l) + 'px'; hl.style.visibility = t >= Hl.at ? 'visible' : 'hidden'; }); }
    E.onFrame(t => { let tr = '';
      if (t < a) { doc.style.visibility = 'hidden'; return; } doc.style.visibility = 'visible';
      if (p.entry === 'flip') { const q = H.prog(t, a, 0.34, 'power2.out'), s = H.lerp(1.035, 1, H.prog(t, a + 0.34, 0.28, 'power1.out'));
        tr = `perspective(1400px) translateX(${-640 * (1 - q)}px) rotate(${10 * (1 - q)}deg) rotateY(${180 * (1 - q)}deg) scale(${s})`; }
      else { const q = H.prog(t, a, 0.233, 'power2.in'); tr = `translateY(${262 * (1 - q)}px) rotate(${-2 * (1 - H.prog(t, a + 0.17, 0.06, 'none'))}deg)`; }
      if (p.out != null && t >= p.out) { const q = H.prog(t, p.out, 0.34, 'power1.in');
        if (p.exit === 'fade') doc.style.opacity = 1 - q; else tr += ` translateX(${-900 * q}px) rotate(${10 * q}deg) scaleX(${H.lerp(1, -0.92, q)})`; }
      doc.style.transform = tr; });
  }
});
})();
