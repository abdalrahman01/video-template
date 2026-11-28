/* =====================================================================
   engine/core.js — runtime core of the motion template
   - Lib.register(name, def): component registry (see DESIGN.md "Component API")
   - Engine.H: helpers shared by layouts and components (text, eases, wipes, svg, media)
   - Engine.boot(CONTENT, THEME, MEDIA): builds the stage + timeline, exposes window.__video
   Everything visual is a pure function of t: gsap tweens on one paused master timeline,
   plus onFrame(fn) callbacks run on every seek/tick. seek(t) also seeks every <video>
   and waits for 'seeked', so the same t always gives the same pixels.
   ===================================================================== */
(function () {
'use strict';
const Lib = window.Lib = { comps: {}, register(name, def) { this.comps[name] = def; } };
const E = window.Engine = {};
const svgNS = 'http://www.w3.org/2000/svg';

/* ------------------------------------------------------------------ helpers */
const H = E.H = {};
H.clamp01 = v => Math.min(1, Math.max(0, v));
H.lerp = (a, b, p) => a + (b - a) * p;
H.ease = name => (typeof name === 'function' ? name : gsap.parseEase(name || 'none') || (p => p));
/* eased progress of a tween starting at t0 lasting dur */
H.prog = (t, t0, dur, ease) => H.ease(ease)(H.clamp01(dur > 0 ? (t - t0) / dur : (t >= t0 ? 1 : 0)));
/* piecewise-linear keyframes [[t,v],...] */
H.kfAt = (kf, t) => { if (t <= kf[0][0]) return kf[0][1];
  for (let i = 1; i < kf.length; i++) if (t <= kf[i][0]) { const a = kf[i - 1], b = kf[i]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]); }
  return kf[kf.length - 1][1]; };
/* keyed value: keys [{at, v, dur, ease}] — from the previous value to v over [at, at+dur] */
H.keyed = (keys, t, init, mix) => { mix = mix || H.lerp; let v = init;
  for (const k of keys) { if (t < k.at) break; const p = H.prog(t, k.at, k.dur || 0, k.ease || 'power2.inOut'); v = p >= 1 ? k.v : mix(v, k.v, p); }
  return v; };
H.mixArr = (a, b, p) => a.map((x, i) => H.lerp(x, b[i], p));

H.el = (tag, cls, css, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (css) e.style.cssText = css; if (parent) parent.appendChild(e); return e; };
H.div = (parent, css, cls) => H.el('div', 'abs' + (cls ? ' ' + cls : ''), css, parent);
H.box = (el, b) => { el.style.left = b[0] + 'px'; el.style.top = b[1] + 'px'; el.style.width = b[2] + 'px'; el.style.height = b[3] + 'px'; };
H.layer = (parent, w = 1080, h = 1920) => H.div(parent, `left:0;top:0;width:${w}px;height:${h}px`);
H.svgLayer = (parent, w = 1080, h = 1920) => { const s = document.createElementNS(svgNS, 'svg'); s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  s.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;overflow:visible;pointer-events:none`; parent.appendChild(s); return s; };
H.svgEl = (parent, tag, attrs) => { const e = document.createElementNS(svgNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
H.starPoints = (n, R, r) => { const p = []; for (let i = 0; i < 2 * n; i++) { const a = (i * Math.PI / n) - Math.PI / 2, rr = i % 2 ? r : R; p.push((rr * Math.cos(a)).toFixed(2) + ',' + (rr * Math.sin(a)).toFixed(2)); } return p.join(' '); };
/* Catmull-Rom → cubic bezier through points */
H.smoothPath = p => { let d = `M${p[0][0]} ${p[0][1]}`; for (let i = 0; i < p.length - 1; i++) { const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c;
  d += ` C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`; } return d; };
H.seeded = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/* colours / fonts: theme tokens only. A token name → var(--c-token); css literals pass through (for alpha tweaks inside components) */
H.c = v => (v && E.theme && E.theme.colors[v] != null) ? `var(--c-${v})` : v;
/* token + '2' when the theme has it (gradient partner), else the token itself */
H.c2 = v => H.c(E.theme && E.theme.colors[v + '2'] != null ? v + '2' : v);
H.f = role => `var(--f-${role || 'display'})`;
/* text gradient between two tokens (top→bottom unless dir given) */
H.grad = (a, b, dir = '180deg') => `linear-gradient(${dir},${H.c(a)},${H.c(b || a)})`;
H.alpha = (tok, a) => `color-mix(in srgb, ${H.c(tok)} ${Math.round(a * 100)}%, transparent)`;

/* split text into inline-block word spans (never characters: keeps Arabic joining intact) */
H.words = (el, text) => { el.textContent = ''; const list = Array.isArray(text) ? text : String(text).split(/\s+/).filter(Boolean);
  return list.map((w, i) => { const s = H.el('span', 'w', 'display:inline-block;white-space:pre', el); s.textContent = w + (i < list.length - 1 ? ' ' : ''); return s; }); };

/* one line of display text centred at (x, y). opts: size, role, weight, color|fill(css gradient), glow (css filter),
   shadow (text-shadow), scaleX, scaleY, maxWidth (autofit), align ('center'|'right'|'left': x is that edge) */
H.textLine = (parent, o) => { const d = H.div(parent, '', 'rtl txtline');
  const align = o.align || 'center', tx = align === 'center' ? '-50%' : align === 'right' ? '-100%' : '0';
  d.dataset.tx = tx; d.dataset.sx = o.scaleX || 1; d.dataset.sy = o.scaleY || 1;
  d.style.cssText += `;left:${o.x}px;top:${o.y}px;width:max-content;white-space:nowrap;direction:rtl;text-align:center;line-height:${o.lh || 1.35};` +
    `font-family:${H.f(o.role)};font-weight:${o.weight || 400};font-size:${o.size}px;transform-origin:${align === 'center' ? '50%' : align === 'right' ? '100%' : '0'} 50%;` +
    `transform:translate(${tx},-50%) scale(${o.scaleX || 1},${o.scaleY || 1})` + (o.glow ? `;filter:${o.glow}` : '');
  const s = H.el('span', 'ink', 'display:inline-block;padding:0 .12em', d);
  if (o.html) s.innerHTML = o.html; else s.textContent = o.text || '';
  if (o.fill) { s.style.background = o.fill; s.style.webkitBackgroundClip = 'text'; s.style.backgroundClip = 'text'; s.style.webkitTextFillColor = 'transparent'; s.style.color = 'transparent'; }
  else s.style.color = H.c(o.color || 'text');
  if (o.shadow) s.style.textShadow = o.shadow;
  if (o.maxWidth) E.afterFonts(() => H.autofit(d, o.maxWidth));
  d.ink = s; return d; };
/* shrink a textLine (by font-size) until its width fits */
H.autofit = (d, maxW) => { const fs0 = parseFloat(d.style.fontSize); let fs = fs0, i = 0;
  while (d.offsetWidth > maxW && fs > fs0 * 0.4 && i++ < 60) { fs *= 0.97; d.style.fontSize = fs + 'px'; } };
/* fill a word span with a slice of a line-wide gradient so the line reads as one gradient */
H.lineGradientWords = (lineEl, spans, fill) => E.afterFonts(() => { const W = lineEl.ink.offsetWidth, L0 = lineEl.ink.offsetLeft;
  spans.forEach(s => { s.style.background = fill; s.style.backgroundSize = W + 'px 100%'; s.style.backgroundRepeat = 'no-repeat';
    s.style.backgroundPosition = (-(s.offsetLeft - L0)) + 'px 0'; s.style.webkitBackgroundClip = 'text'; s.style.backgroundClip = 'text'; s.style.webkitTextFillColor = 'transparent'; }); });

/* ---- reveals (all per frame, deterministic) ---- */
const setMask = (n, m) => { n.style.webkitMaskImage = m; n.style.maskImage = m; };
/* soft RTL wipe: sharp copy lags a blurred lead (kit softWipe). track: fraction 0..1 eased over [t0, t0+dur] */
H.softWipe = (el, t0, dur, o = {}) => { const lag = o.lag ?? 90, blur = o.blur ?? 9, ease = o.ease || 'power2.out';
  const ghost = el.cloneNode(true); ghost.style.filter = (el.style.filter && el.style.filter !== 'none' ? el.style.filter + ' ' : '') + `blur(${blur}px)`; el.parentNode.insertBefore(ghost, el);
  E.onFrame(t => { const W = el.offsetWidth * (parseFloat(el.dataset.sx) || 1) + lag + 40, f = H.prog(t, t0, dur, ease), p = f * W;
    if (t < t0) { el.style.visibility = ghost.style.visibility = 'hidden'; return; }
    el.style.visibility = 'visible';
    if (f >= 1) { setMask(el, 'none'); ghost.style.visibility = 'hidden'; return; }
    ghost.style.visibility = 'visible';
    setMask(el, `linear-gradient(to left,#000 ${Math.max(0, p - lag - 30)}px,transparent ${Math.max(1, p - lag)}px)`);
    setMask(ghost, `linear-gradient(to left,transparent ${Math.max(0, p - lag - 30)}px,#000 ${Math.max(1, p - lag * 0.6)}px,transparent ${p + 1}px)`); });
  return ghost; };
/* hard clip wipe. dir 'rtl' reveals from the right edge, 'ltr' from the left, 'down', 'up', 'center' */
H.clipWipe = (el, t0, dur, ease = 'power2.out', dir = 'rtl') => E.onFrame(t => { const p = H.prog(t, t0, dur, ease), q = (1 - p) * 100;
  el.style.visibility = t < t0 ? 'hidden' : 'visible';
  el.style.clipPath = dir === 'rtl' ? `inset(-20% -2% -20% ${q}%)` : dir === 'ltr' ? `inset(-20% ${q}% -20% -2%)` : dir === 'down' ? `inset(-2% -2% ${q}% -2%)` : dir === 'up' ? `inset(${q}% -2% -2% -2%)` : `inset(-20% ${q / 2}% -20% ${q / 2}%)`; });
/* fade/blur/rise in (and optional out) */
H.fadeIn = (el, t0, dur, o = {}) => { const blur = o.blur ?? 8, dy = o.dy ?? 0, sc = o.scale ?? 1, ease = o.ease || 'power2.out', base = el.style.transform || '';
  E.onFrame(t => { const p = H.prog(t, t0, dur, ease); let op = p, b = blur * (1 - p), y = dy * (1 - p), s = H.lerp(sc, 1, p);
    if (o.out != null && t >= o.out) { const q = H.prog(t, o.out, o.outDur || 0.4, o.outEase || 'power2.in'); op *= 1 - q; b += (o.outBlur ?? blur) * q; y += (o.outDy || 0) * q; }
    el.style.opacity = op; el.style.visibility = op > 0.003 ? 'visible' : 'hidden';
    el.style.filter = b > 0.05 ? `blur(${b.toFixed(2)}px)` : (o.keepFilter || 'none');
    el.style.transform = `${base} translateY(${y}px) scale(${s})`; }); };
/* exit: fade (+blur, +dy) out from `out` over dur; hides before `from` if given */
H.outro = (el, out, dur = 0.5, o = {}) => { if (out == null) return; const blur = o.blur ?? 8, dy = o.dy ?? 0, ease = o.ease || 'power1.out';
  E.onFrame(t => { const q = H.prog(t, out, dur, ease); el.style.opacity = 1 - q; el.style.filter = q > 0.001 && blur ? `blur(${(blur * q).toFixed(2)}px)` : 'none';
    el.style.translate = dy ? `0 ${dy * q}px` : ''; el.style.visibility = q >= 0.999 ? 'hidden' : ''; }); };
/* hide outside [a, b) */
H.window = (el, a, b) => E.onFrame(t => { el.style.display = (t >= a && (b == null || t < b)) ? '' : 'none'; });
/* draw a path along its length */
H.drawOn = (p, t0, dur, ease = 'power2.out', reverse = false) => { const L = p.getTotalLength(); p.setAttribute('stroke-dasharray', `${L} ${L + 2}`);
  E.onFrame(t => { const f = H.prog(t, t0, dur, ease); p.setAttribute('stroke-dashoffset', (reverse ? -1 : 1) * L * (1 - f)); p.style.visibility = f > 0.001 ? 'visible' : 'hidden'; }); };
/* dashed path revealed along its length (mask) — kit dashDraw */
H.dashDraw = (parent, d, o) => { const sv = H.svgLayer(parent, o.w || 1080, o.h || 1920); sv.style.filter = o.glow || 'drop-shadow(0 0 3px rgba(255,255,255,.6))';
  const id = 'm' + Math.random().toString(36).slice(2, 8), mk = H.svgEl(sv, 'mask', { id, maskUnits: 'userSpaceOnUse' });
  const ml = H.svgEl(mk, 'path', { d, fill: 'none', stroke: '#fff', 'stroke-width': (o.width || 4) + 6, 'stroke-linecap': 'round' });
  const p = H.svgEl(sv, 'path', { d, fill: 'none', stroke: H.c(o.color || 'connector'), 'stroke-width': o.width || 4, 'stroke-dasharray': o.dash || '18 12', 'stroke-linecap': 'round', mask: `url(#${id})` });
  const L = p.getTotalLength();
  E.onFrame(t => { const f = H.prog(t, o.at, o.dur, o.ease || 'power2.inOut') * L; ml.setAttribute('stroke-dasharray', `${f} ${L + 20}`); sv.style.visibility = f > 0.5 ? 'visible' : 'hidden'; });
  sv.path = p; return sv; };

/* ---- media ---- */
H.placeholder = (kind, label) => { const d = H.el('div', 'ph' + (kind === 'doc' ? ' doc' : ''));
  if (kind === 'doc') d.innerHTML = '<div class="ln hl"></div><div class="ln"></div><div class="ln" style="width:60%"></div><div class="ln"></div><div class="lab"></div>';
  else d.innerHTML = `<div class="ic">${kind === 'video' ? '▶' : '▣'}</div><div class="lab"></div>`;
  d.querySelector('.lab').textContent = label; return d; };
/* image from a content media id (or url); a missing file becomes a labelled placeholder */
H.image = (id, kind = 'image', fit = 'cover') => { const m = E.mediaInfo(id), label = (m && m.label) || id || '(no file)';
  if (!m || m.missing) return H.placeholder(kind, label);
  const im = H.el('img', '', `position:absolute;inset:0;width:100%;height:100%;object-fit:${fit}`); im.alt = '';
  E.extraReady.push(new Promise(r => { im.onload = r; im.onerror = () => { const p = H.placeholder(kind, label); im.replaceWith(p); r(); }; }));
  im.src = m.url; return im; };
/* video bound to the timeline: plays media `id` from `offset` while t in [from, to) */
H.video = (host, id, from, to, offset = 0, o = {}) => { const m = E.mediaInfo(id), label = (m && m.label) || id || '(no footage)';
  if (!m || m.missing) { const p = H.placeholder('video', label); host.appendChild(p); return null; }
  const v = H.el('video', 'vid', `position:absolute;inset:0;width:100%;height:100%;object-fit:${o.fit || 'cover'};object-position:${(o.focus || [50, 50]).map(x => x + '%').join(' ')};visibility:hidden`, host);
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = m.url;
  const c = { v, from, to, offset, host };
  v.addEventListener('error', () => { c.failed = true; const p = H.placeholder('video', label); host.appendChild(p); });
  E.videos.push(c); return c; };

/* ------------------------------------------------------------------ engine state */
E.videos = []; E.frames = []; E.extraReady = []; E.fontJobs = [];
E.onFrame = fn => E.frames.push(fn);
E.afterFonts = fn => E.fontJobs.push(fn);
E.mediaInfo = id => { if (!id) return null; if (E.media[id]) return E.media[id]; if (/\.(png|jpe?g|svg|webp|mp4|webm)$/i.test(id)) return { url: id, label: id }; return { missing: true, label: id + ' (missing)' }; };

let playing = false, clock0 = 0, start0 = 0, audioEl = null;
function render(t) { E.t = t; E.tl.seek(t, false); for (const f of E.frames) f(t); }
function syncVideos(t, hard) { const waits = [];
  for (const c of E.videos) { if (c.failed) continue;
    const on = t >= c.from && t < c.to; c.v.style.visibility = on ? 'visible' : 'hidden';
    if (!on) { if (!c.v.paused) c.v.pause(); continue; }
    const target = Math.max(0, Math.min(c.offset + (t - c.from) + 0.012, (c.v.duration || 1e9) - 0.02));
    if (hard) { waits.push(new Promise(res => { if (Math.abs(c.v.currentTime - target) < 0.002 && c.v.readyState >= 2) return res();
        const done = () => res(); c.v.addEventListener('seeked', done, { once: true }); setTimeout(done, 3000); c.v.currentTime = target; })); }
    else { if (playing && c.v.paused) c.v.play().catch(() => {}); if (!playing && !c.v.paused) c.v.pause(); if (Math.abs(c.v.currentTime - target) > 0.15) c.v.currentTime = target; } }
  return Promise.all(waits); }

E.boot = function (CONTENT, THEME, MEDIA) {
  E.content = CONTENT; E.theme = THEME; E.media = MEDIA || {};
  const meta = CONTENT.meta || {};
  E.fps = meta.fps || 30;
  E.duration = meta.duration || Math.max(...(CONTENT.scenes || []).map(s => s.to || 0), 1);
  E.tl = gsap.timeline({ paused: true });
  E.layouts.buildStage(CONTENT, THEME);
  (CONTENT.scenes || []).forEach((sc, i) => E.layouts.buildScene(sc, i));
  E.layouts.finish();
  E.tl.set({}, {}, E.duration);
  /* audio */
  const audio = Object.entries(E.media).filter(([, m]) => m.audio && !m.missing).map(([id, m]) => ({ id, url: m.url, offset: m.audioOffset || 0 }));
  if (audio.length) { audioEl = H.el('audio', '', '', document.body); audioEl.preload = 'auto'; audioEl.src = audio[0].url; }
  /* readiness: fonts, then layout jobs (autofit etc.), then media */
  const fontsReady = document.fonts.ready.then(() => { E.layouts.showAll(true); E.fontJobs.forEach(f => f()); E.layouts.showAll(false); render(0); });
  const vidReady = E.videos.map(c => new Promise(r => { if (c.v.readyState >= 2) r(); else { c.v.addEventListener('loadeddata', r, { once: true }); c.v.addEventListener('error', r, { once: true }); setTimeout(r, 8000); } }));
  const ready = Promise.all([fontsReady, ...vidReady]).then(() => Promise.all(E.extraReady)).then(() => { render(0); return syncVideos(0, true); });
  window.__video = {
    duration: E.duration, ready, audio,
    seek: async t => { render(t); await syncVideos(t, true); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); },
    play: () => play(), pause: () => pause(), time: () => E.t || 0,
  };
  window.__seek = window.__video.seek;
  render(0); syncVideos(0, false);
  /* transport UI */
  const ui = document.getElementById('ui');
  if (new URLSearchParams(location.search).has('render')) document.body.classList.add('render');
  if (ui) { const pb = ui.querySelector('#playBtn'), sc = ui.querySelector('#scrub'), ck = ui.querySelector('#clock');
    sc.max = E.duration;
    pb.onclick = () => playing ? pause() : play();
    sc.oninput = () => { pause(); const t = +sc.value; render(t); syncVideos(t, false); ck.textContent = t.toFixed(2) + 's'; };
    E.ui = { pb, sc, ck }; }
  addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); } });
};
function play() { playing = true; start0 = (E.t || 0) >= E.duration - 0.01 ? 0 : (E.t || 0); clock0 = performance.now();
  if (audioEl) { const a = window.__video.audio[0]; audioEl.currentTime = a.offset + start0; audioEl.play().catch(() => {}); }
  if (E.ui) E.ui.pb.textContent = '❚❚'; }
function pause() { playing = false; if (audioEl) audioEl.pause(); E.videos.forEach(c => c.v.pause()); if (E.ui) E.ui.pb.textContent = '▶'; }
gsap.ticker.add(() => { if (!playing) return; let t = start0 + (performance.now() - clock0) / 1000;
  if (t >= E.duration) { t = E.duration - 0.001; pause(); }
  render(t); syncVideos(t, false); if (E.ui) { E.ui.sc.value = t; E.ui.ck.textContent = t.toFixed(2) + 's'; } });
addEventListener('resize', () => E.fit && E.fit());
})();
