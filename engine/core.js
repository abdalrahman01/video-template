/* =====================================================================
   engine/core.js — embeddable runtime core of the motion template
   - Lib.register(name, def): component registry (see DESIGN.md "Component API")
   - Engine.H: helpers shared by layouts and components (text, eases, wipes, svg, media)
   - Embeddable API (exposed on both Engine and window.__video):
       load(content, opts?)   -> Promise<void>   (clean teardown + deterministic mount)
       applyPatch(ops)        -> Promise<object> (RFC 6902 JSON Patch + reload at current t)
       seek(t)                -> Promise<void>   (strictly deterministic: same t -> same pixels)
       boundsOf(itemId)       -> { id, x, y, width, height, right, bottom, sceneId, type, layer } | null
       itemsAt(x, y, t?)      -> Array<{ id, sceneId, type, layer, bounds }> (topmost first)
   - Engine.ensureIds(content): preserves existing scene/item `id`s and deterministically
     assigns missing ones (`sc_0`, `sc_0_it_0`, ...) without mutating input.
   - Engine.boot(CONTENT, THEME, MEDIA): backwards-compatible standalone entrypoint.
   Everything visual is a pure function of t: GSAP tweens on one paused master timeline,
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
H.layer = (parent, w, h) => { const W = w ?? E.stageW ?? 1080, Ht = h ?? E.stageH ?? 1920; return H.div(parent, `left:0;top:0;width:${W}px;height:${Ht}px`); };
H.svgLayer = (parent, w, h) => { const W = w ?? E.stageW ?? 1080, Ht = h ?? E.stageH ?? 1920;
  const s = document.createElementNS(svgNS, 'svg'); s.setAttribute('viewBox', `0 0 ${W} ${Ht}`);
  s.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${Ht}px;overflow:visible;pointer-events:none`; parent.appendChild(s); return s; };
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
H.dashDraw = (parent, d, o) => { const sv = H.svgLayer(parent, o.w || E.stageW || 1080, o.h || E.stageH || 1920); sv.style.filter = o.glow || 'drop-shadow(0 0 3px rgba(255,255,255,.6))';
  E._uid = (E._uid || 0) + 1;
  const id = 'm' + E._uid, mk = H.svgEl(sv, 'mask', { id, maskUnits: 'userSpaceOnUse' });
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
  const c = { v, from, to, offset, host, id, mutedOpt: o.muted };
  v.addEventListener('error', () => { c.failed = true; const p = H.placeholder('video', label); host.appendChild(p); });
  E.videos.push(c); return c; };

/* ------------------------------------------------------------------ deterministic IDs */
function deepClone(obj) {
  if (typeof structuredClone === 'function') return structuredClone(obj);
  return JSON.parse(JSON.stringify(obj));
}

function uniqueId(base, used) {
  let id = base, n = 2;
  while (used.has(id)) { id = `${base}_${n++}`; }
  used.add(id);
  return id;
}

E.ensureIds = function (content) {
  const copy = deepClone(content || {});
  const usedScenes = new Set();
  const usedItems = new Set();
  const scenes = Array.isArray(copy.scenes) ? copy.scenes : [];
  /* First pass: reserve all explicitly provided IDs so generated IDs never collide with them */
  scenes.forEach(sc => {
    if (sc && typeof sc.id === 'string' && sc.id.trim()) usedScenes.add(sc.id);
    (sc && Array.isArray(sc.items) ? sc.items : []).forEach(it => {
      if (it && typeof it.id === 'string' && it.id.trim()) usedItems.add(it.id);
    });
  });
  /* Second pass: assign deterministic IDs to any scene or item lacking one */
  scenes.forEach((sc, i) => {
    if (!sc || typeof sc !== 'object') return;
    if (typeof sc.id !== 'string' || !sc.id.trim()) {
      sc.id = uniqueId(`sc_${i}`, usedScenes);
    }
    if (Array.isArray(sc.items)) {
      sc.items.forEach((it, j) => {
        if (!it || typeof it !== 'object') return;
        if (typeof it.id !== 'string' || !it.id.trim()) {
          it.id = uniqueId(`${sc.id}_it_${j}`, usedItems);
        }
      });
    }
  });
  return copy;
};

/* ------------------------------------------------------------------ RFC 6902 JSON Patch */
function decodePointerSegment(seg) {
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

function parsePointer(path) {
  if (path === '') return [];
  if (typeof path !== 'string' || path[0] !== '/') {
    throw new Error(`Invalid JSON Pointer: "${path}"`);
  }
  return path.slice(1).split('/').map(decodePointerSegment);
}

function resolveParent(doc, tokens) {
  let cur = doc;
  for (let i = 0; i < tokens.length - 1; i++) {
    const key = tokens[i];
    if (cur == null || typeof cur !== 'object') {
      throw new Error(`Cannot traverse non-object at "${tokens.slice(0, i + 1).join('/')}"`);
    }
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
        throw new Error(`Array index out of bounds: ${key}`);
      }
      cur = cur[idx];
    } else {
      if (!(key in cur)) {
        throw new Error(`Missing path segment: ${key}`);
      }
      cur = cur[key];
    }
  }
  return { parent: cur, key: tokens[tokens.length - 1] };
}

function getByPointer(doc, path) {
  const tokens = parsePointer(path);
  let cur = doc;
  for (const key of tokens) {
    if (cur == null || typeof cur !== 'object') throw new Error(`Invalid path: ${path}`);
    cur = Array.isArray(cur) ? cur[Number(key)] : cur[key];
  }
  return cur;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
  return true;
}

E.applyJsonPatch = function (doc, ops) {
  if (!Array.isArray(ops)) throw new Error('applyPatch expects an array of patch operations');
  let root = deepClone(doc);
  for (const op of ops) {
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') {
      throw new Error('Invalid patch operation');
    }
    const tokens = parsePointer(op.path);
    if (op.op === 'add') {
      if (tokens.length === 0) { root = deepClone(op.value); continue; }
      const { parent, key } = resolveParent(root, tokens);
      if (Array.isArray(parent)) {
        if (key === '-') parent.push(deepClone(op.value));
        else {
          const idx = Number(key);
          if (!Number.isInteger(idx) || idx < 0 || idx > parent.length) throw new Error(`Invalid array add index: ${key}`);
          parent.splice(idx, 0, deepClone(op.value));
        }
      } else {
        parent[key] = deepClone(op.value);
      }
    } else if (op.op === 'remove') {
      if (tokens.length === 0) throw new Error('Cannot remove document root');
      const { parent, key } = resolveParent(root, tokens);
      if (Array.isArray(parent)) {
        const idx = Number(key);
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) throw new Error(`Invalid array remove index: ${key}`);
        parent.splice(idx, 1);
      } else {
        if (!(key in parent)) throw new Error(`Cannot remove missing key: ${key}`);
        delete parent[key];
      }
    } else if (op.op === 'replace') {
      if (tokens.length === 0) { root = deepClone(op.value); continue; }
      const { parent, key } = resolveParent(root, tokens);
      if (Array.isArray(parent)) {
        const idx = Number(key);
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) throw new Error(`Invalid array replace index: ${key}`);
        parent[idx] = deepClone(op.value);
      } else {
        parent[key] = deepClone(op.value);
      }
    } else if (op.op === 'move') {
      const val = deepClone(getByPointer(root, op.from));
      root = E.applyJsonPatch(root, [
        { op: 'remove', path: op.from },
        { op: 'add', path: op.path, value: val }
      ]);
    } else if (op.op === 'copy') {
      const val = deepClone(getByPointer(root, op.from));
      root = E.applyJsonPatch(root, [{ op: 'add', path: op.path, value: val }]);
    } else if (op.op === 'test') {
      const actual = getByPointer(root, op.path);
      if (!deepEqual(actual, op.value)) {
        throw new Error(`JSON Patch test failed at "${op.path}"`);
      }
    } else {
      throw new Error(`Unsupported JSON Patch op: "${op.op}"`);
    }
  }
  return root;
};

/* ------------------------------------------------------------------ engine state */
E.videos = []; E.frames = []; E.extraReady = []; E.fontJobs = [];
E.items = new Map(); E.itemOrder = [];
E.stageW = 1080; E.stageH = 1920; E.aspect = '9:16'; E._uid = 0;
E.onFrame = fn => E.frames.push(fn);
E.afterFonts = fn => E.fontJobs.push(fn);
E.registerItem = (rec) => {
  const existing = E.items.get(rec.id);
  if (existing) {
    existing.els.push(rec.el);
  } else {
    E.items.set(rec.id, { ...rec, els: [rec.el] });
    E.itemOrder.push(rec.id);
  }
};
function encodePathSegment(seg) {
  try {
    return encodeURIComponent(decodeURIComponent(seg));
  } catch {
    return encodeURIComponent(seg);
  }
}

function toAssetUrl(src) {
  if (!src || typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';
  if (/^(?:\/|https?:\/\/|data:|blob:|file:)/i.test(trimmed)) return trimmed;
  const isHttp = typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:');
  if (!isHttp) return trimmed;
  const clean = trimmed.replace(/^\.\/+/, '').replace(/\\/g, '/');
  return '/assets/' + clean.split('/').filter(Boolean).map(encodePathSegment).join('/');
}

E.mediaInfo = id => {
  if (!id) return null;
  if (E.media && E.media[id]) return E.media[id];
  if (E.content && E.content.media && E.content.media[id]) {
    const m = E.content.media[id];
    const src = typeof m === 'string' ? m : (m.src || '');
    return { url: toAssetUrl(src), label: (typeof m === 'object' && m.label) || src || id };
  }
  if (/\.(png|jpe?g|svg|webp|mp4|webm|m4a|mp3|wav|ogg|aac|flac)$/i.test(id)) return { url: toAssetUrl(id), label: id };
  return { missing: true, label: id + ' (missing)' };
};

let playing = false, clock0 = 0, start0 = 0, audioEl = null, audioTrack = null, audioMuted = false, externalAudio = false, mixVideoAudio = false, audioBlocked = false, pendingAudioSeek = null, globalsBound = false, loadSeq = 0;

function isExportMode() {
  try {
    const params = new URLSearchParams(location.search);
    return params.has('render') || params.has('export');
  } catch {
    return false;
  }
}

function resolveAudioTracks(normalized) {
  const tracks = [];
  const seenIds = new Set();
  const seenUrls = new Set();
  const pushTrack = (id, url, offset) => {
    if (!url || seenUrls.has(url)) return;
    if (id && seenIds.has(id)) return;
    if (id) seenIds.add(id);
    seenUrls.add(url);
    tracks.push({ id: id || 'audio', url, offset: Number.isFinite(Number(offset)) ? Math.max(0, Number(offset)) : 0 });
  };

  for (const [id, m] of Object.entries(E.media || {})) {
    if (m && m.audio && !m.missing && m.url) {
      pushTrack(id, m.url, m.audioOffset || 0);
    }
  }

  const contentMedia = (normalized && normalized.media) || {};
  for (const [id, spec] of Object.entries(contentMedia)) {
    if (!spec || typeof spec !== 'object' || !spec.audio) continue;
    if (E.media && E.media[id] && E.media[id].missing) continue;
    const info = E.mediaInfo(id);
    if (info && !info.missing && info.url) {
      pushTrack(id, info.url, spec.audioOffset || 0);
    }
  }

  const metaAudio = normalized && normalized.meta && normalized.meta.audio;
  if (metaAudio) {
    const rawId = typeof metaAudio === 'string' ? metaAudio : (metaAudio.id || metaAudio.src || '');
    const metaOffset = (typeof metaAudio === 'object' && metaAudio.offset != null)
      ? metaAudio.offset
      : (normalized.meta.audioOffset || 0);
    if (rawId) {
      const info = E.mediaInfo(rawId);
      if (info && !info.missing && info.url) {
        pushTrack(rawId, info.url, metaOffset);
      } else if (typeof rawId === 'string' && rawId.trim() && (rawId.includes('/') || /\.(m4a|mp3|wav|ogg|aac|flac|mp4|webm)$/i.test(rawId))) {
        pushTrack('__meta_audio', toAssetUrl(rawId), metaOffset);
      }
    }
  }

  return tracks;
}

function shouldMuteVideo(c) {
  if (isExportMode() || !playing || audioMuted) return true;
  if (c.mutedOpt === true) return true;
  if (c.mutedOpt === false) return false;
  if (mixVideoAudio) return false;
  const mediaSpec = E.content && E.content.media && E.content.media[c.id];
  if (mediaSpec && typeof mediaSpec === 'object' && mediaSpec.audio && (!audioTrack || audioTrack.id !== c.id)) {
    return false;
  }
  if (audioTrack) return true;
  return false;
}

function applyAudioMuteState() {
  if (audioEl) {
    audioEl.volume = 1;
    audioEl.muted = !!(audioMuted || externalAudio);
    if (externalAudio && !audioEl.paused) {
      try { audioEl.pause(); } catch {}
    }
  }
  for (const c of E.videos) {
    if (c.failed) continue;
    c.v.muted = shouldMuteVideo(c);
  }
}

function safePlayMedia(mediaEl, isPrimaryAudio) {
  if (!mediaEl || typeof mediaEl.play !== 'function') return;
  try {
    const p = mediaEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(err => {
        if (err && err.name === 'NotAllowedError') {
          if (isPrimaryAudio) {
            audioBlocked = true;
          } else if (!mediaEl.muted) {
            mediaEl.muted = true;
            try {
              const retry = mediaEl.play();
              if (retry && typeof retry.catch === 'function') retry.catch(() => {});
            } catch {}
          }
        }
      });
    }
  } catch (err) {
    if (err && err.name === 'NotAllowedError' && isPrimaryAudio) {
      audioBlocked = true;
    }
  }
}

function seekAudioTo(t) {
  if (!audioEl || !audioTrack || isExportMode()) return;
  const target = Math.max(0, (audioTrack.offset || 0) + Math.max(0, Number(t) || 0));
  if (audioEl.readyState >= 1) {
    const hasDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0;
    const clamped = hasDur ? Math.min(target, Math.max(0, audioEl.duration - 0.02)) : target;
    try {
      if (Math.abs((audioEl.currentTime || 0) - clamped) > 0.01) {
        audioEl.currentTime = clamped;
      }
    } catch {}
    pendingAudioSeek = null;
  } else {
    pendingAudioSeek = target;
  }
}

function syncAudioPlayback(t) {
  if (!audioEl || !audioTrack || isExportMode()) return;
  audioEl.volume = 1;
  audioEl.muted = !!(audioMuted || externalAudio);
  if (!playing || externalAudio) {
    if (!audioEl.paused) {
      try { audioEl.pause(); } catch {}
    }
    return;
  }
  const target = Math.max(0, (audioTrack.offset || 0) + Math.max(0, Number(t) || 0));
  const hasDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0;
  if (hasDur && target >= audioEl.duration - 0.03) {
    if (!audioEl.paused) {
      try { audioEl.pause(); } catch {}
    }
    return;
  }
  if (audioEl.readyState >= 2 && !audioEl.seeking && Math.abs((audioEl.currentTime || 0) - target) > 0.35) {
    try { audioEl.currentTime = target; } catch {}
  }
  if (audioEl.paused && !audioBlocked) {
    safePlayMedia(audioEl, true);
  }
}

function render(t) {
  const safeT = Math.max(0, Number(t) || 0);
  E.t = safeT;
  if (E.tl) E.tl.seek(safeT, false);
  for (const f of E.frames) f(safeT);
}
function syncVideos(t, hard) { const waits = [];
  for (const c of E.videos) { if (c.failed) continue;
    const on = t >= c.from && t < c.to; c.v.style.visibility = on ? 'visible' : 'hidden';
    if (!on) { c._entered = false; c.v.muted = true; if (!c.v.paused) c.v.pause(); continue; }
    const rawTarget = c.offset + (t - c.from) + 0.012;
    const hasDur = Number.isFinite(c.v.duration) && c.v.duration > 0;
    const atEnd = hasDur && rawTarget >= c.v.duration - 0.03;
    const target = Math.max(0, hasDur ? Math.min(rawTarget, c.v.duration - 0.02) : rawTarget);
    if (hard) { c._entered = true; c.v.muted = true; waits.push(new Promise(res => { if (Math.abs(c.v.currentTime - target) < 0.002 && c.v.readyState >= 2) return res();
        const done = () => res(); c.v.addEventListener('seeked', done, { once: true }); setTimeout(done, 3000); c.v.currentTime = target; })); }
    else {
      c.v.muted = shouldMuteVideo(c);
      if (atEnd) {
        if (!c.v.paused) c.v.pause();
        if (!c.v.seeking && Math.abs(c.v.currentTime - target) > 0.1) c.v.currentTime = target;
        c._entered = true;
        continue;
      }
      if (!c._entered) {
        c._entered = true;
        if (!c.v.seeking && Math.abs(c.v.currentTime - target) > 0.05) c.v.currentTime = target;
      } else if (!c.v.seeking && c.v.readyState >= 2 && Math.abs(c.v.currentTime - target) > 0.35) {
        c.v.currentTime = target;
      }
      if (playing && c.v.paused && !c.v.seeking) safePlayMedia(c.v, false);
      if (!playing && !c.v.paused) c.v.pause();
    } }
  return Promise.all(waits); }

/* ------------------------------------------------------------------ boundsOf & itemsAt */
const SVG_GEOM_TAGS = new Set(['path', 'line', 'circle', 'ellipse', 'rect', 'polygon', 'polyline', 'text', 'image']);
const LAYER_Z = { underCard: 1, card: 2, cardTop: 3, stage: 4, full: 4, overlay: 5 };

function isInvisibleSubtree(el) {
  const cs = getComputedStyle(el);
  if (cs.display === 'none') return true;
  if (parseFloat(cs.opacity) <= 0.003) return true;
  return false;
}

function isFullLayerWrapper(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (tag !== 'div' && tag !== 'svg') return false;
  if (el.children.length === 0) return false;
  const w = parseFloat(el.style.width) || 0;
  const h = parseFloat(el.style.height) || 0;
  const isStageSized = w >= (E.stageW || 1080) - 2 && h >= (E.stageH || 1920) - 2;
  const cardW = (E.layouts && E.layouts.CARD && E.layouts.CARD.w) || 998;
  const cardH = (E.layouts && E.layouts.CARD && E.layouts.CARD.h) || 560;
  const isCardSized = w >= cardW - 2 && h >= cardH - 2;
  if (!isStageSized && !isCardSized) return false;
  const cs = getComputedStyle(el);
  const hasBg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
  const hasBgImg = cs.backgroundImage && cs.backgroundImage !== 'none';
  const hasBorder = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
  return !hasBg && !hasBgImg && !hasBorder;
}

function collectVisualRects(root, out) {
  if (!root || root.nodeType !== 1) return;
  if (isInvisibleSubtree(root)) return;
  const tag = root.tagName.toLowerCase();
  if (isFullLayerWrapper(root)) {
    for (let i = 0; i < root.children.length; i++) collectVisualRects(root.children[i], out);
    return;
  }
  const cs = getComputedStyle(root);
  const visible = cs.visibility !== 'hidden';
  if (tag === 'svg') {
    if (!visible) return;
    for (let i = 0; i < root.children.length; i++) collectVisualRects(root.children[i], out);
    return;
  }
  if (SVG_GEOM_TAGS.has(tag)) {
    if (!visible) return;
    const r = root.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) out.push(r);
    return;
  }
  /* HTML element: if it has children, inspect children; also include self if it has direct text or painted box */
  const hasBg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
  const hasBgImg = cs.backgroundImage && cs.backgroundImage !== 'none';
  const hasBorder = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
  const isMedia = tag === 'img' || tag === 'video' || tag === 'canvas';
  let hasDirectText = false;
  for (let i = 0; i < root.childNodes.length; i++) {
    if (root.childNodes[i].nodeType === 3 && root.childNodes[i].nodeValue.trim()) { hasDirectText = true; break; }
  }
  if (visible && (hasBg || hasBgImg || hasBorder || isMedia || hasDirectText)) {
    const r = root.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push(r);
  }
  for (let i = 0; i < root.children.length; i++) collectVisualRects(root.children[i], out);
}

E.boundsOf = function (itemId) {
  const rec = E.items.get(itemId);
  if (!rec) return null;
  const stageEl = document.getElementById('stage');
  if (!stageEl) return null;
  const stageRect = stageEl.getBoundingClientRect();
  if (!stageRect.width || !stageRect.height) return null;
  const scaleX = stageRect.width / (E.stageW || 1080);
  const scaleY = stageRect.height / (E.stageH || 1920);

  /* Check if any ancestor of the item wrapper is display:none or visibility:hidden */
  const rects = [];
  for (const el of rec.els) {
    let cur = el, hidden = false;
    while (cur && cur !== stageEl) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || parseFloat(cs.opacity) <= 0.003) { hidden = true; break; }
      cur = cur.parentElement;
    }
    if (hidden) continue;
    collectVisualRects(el, rects);
  }
  if (!rects.length) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rects) {
    const x1 = (r.left - stageRect.left) / scaleX;
    const y1 = (r.top - stageRect.top) / scaleY;
    const x2 = (r.right - stageRect.left) / scaleX;
    const y2 = (r.bottom - stageRect.top) / scaleY;
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  return {
    id: itemId,
    x: Math.round(minX * 100) / 100,
    y: Math.round(minY * 100) / 100,
    width: Math.round((maxX - minX) * 100) / 100,
    height: Math.round((maxY - minY) * 100) / 100,
    right: Math.round(maxX * 100) / 100,
    bottom: Math.round(maxY * 100) / 100,
    sceneId: rec.sceneId,
    type: rec.item.type,
    layer: rec.layerName
  };
};

E.itemsAt = function (x, y, t) {
  const prevT = E.t || 0;
  const needSwitch = t != null && Math.abs(Number(t) - prevT) > 1e-6;
  if (needSwitch) render(Number(t));
  const hits = [];
  for (let i = 0; i < E.itemOrder.length; i++) {
    const id = E.itemOrder[i];
    const b = E.boundsOf(id);
    if (!b) continue;
    if (x >= b.x && x <= b.right && y >= b.y && y <= b.bottom) {
      hits.push({
        id,
        sceneId: b.sceneId,
        type: b.type,
        layer: b.layer,
        bounds: b,
        _z: LAYER_Z[b.layer] || 0,
        _order: i
      });
    }
  }
  if (needSwitch) render(prevT);
  /* Sort topmost first: higher layer priority, then later in scene/item order */
  hits.sort((a, b) => (b._z - a._z) || (b._order - a._order));
  return hits.map(({ id, sceneId, type, layer, bounds }) => ({ id, sceneId, type, layer, bounds }));
};

/* ------------------------------------------------------------------ lifecycle: teardown, load, applyPatch, seek */
function teardown() {
  pause();
  if (audioEl) {
    try { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); } catch {}
    audioEl.remove();
    audioEl = null;
  }
  audioTrack = null;
  pendingAudioSeek = null;
  audioBlocked = false;
  for (const c of E.videos) { try { c.v.pause(); c.v.removeAttribute('src'); c.v.load(); } catch {} }
  if (E.tl) { E.tl.kill(); E.tl = null; }
  E.videos = []; E.frames = []; E.extraReady = []; E.fontJobs = [];
  E.items = new Map(); E.itemOrder = [];
  E._uid = 0;
  if (E.layouts && E.layouts.reset) E.layouts.reset();
}

function bindGlobalsOnce() {
  if (globalsBound) return;
  globalsBound = true;
  addEventListener('keydown', e => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || '')) {
      e.preventDefault(); playing ? pause() : play();
    }
  });
  gsap.ticker.add(() => {
    if (!playing) return;
    let t = start0 + (performance.now() - clock0) / 1000;
    if (t >= E.duration) { t = E.duration - 0.001; pause(); }
    render(t); syncVideos(t, false); syncAudioPlayback(t);
    if (E.ui) { E.ui.sc.value = t; E.ui.ck.textContent = t.toFixed(2) + 's'; }
  });
  addEventListener('resize', () => E.fit && E.fit());
}

E.seek = async function (t) {
  const safeT = Math.max(0, Number(t) || 0);
  if (playing) {
    start0 = safeT;
    clock0 = performance.now();
  }
  seekAudioTo(safeT);
  render(safeT);
  await syncVideos(safeT, true);
  if (playing) {
    start0 = safeT;
    clock0 = performance.now();
    syncVideos(safeT, false);
    syncAudioPlayback(safeT);
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
};

E.setMuted = function (muted) {
  audioMuted = !!muted;
  if (!audioMuted) audioBlocked = false;
  applyAudioMuteState();
  if (playing && !isExportMode()) {
    syncVideos(E.t || 0, false);
    syncAudioPlayback(E.t || 0);
  }
};

E.isMuted = function () {
  return !!audioMuted;
};

E.setExternalAudio = function (enabled) {
  externalAudio = !!enabled;
  applyAudioMuteState();
  if (!externalAudio && playing && !isExportMode()) {
    syncAudioPlayback(E.t || 0);
  }
};

E.isExternalAudio = function () {
  return !!externalAudio;
};

E.setMixVideoAudio = function (enabled) {
  mixVideoAudio = !!enabled;
  applyAudioMuteState();
  if (playing && !isExportMode()) {
    syncVideos(E.t || 0, false);
  }
};

E.isMixVideoAudio = function () {
  return !!mixVideoAudio;
};

E.load = function (CONTENT, opts = {}) {
  const mySeq = ++loadSeq;
  const targetT = opts.seekTo != null ? Math.max(0, Number(opts.seekTo) || 0) : (opts.preserveTime ? (E.t || 0) : 0);
  teardown();
  bindGlobalsOnce();

  const normalized = E.ensureIds(CONTENT);
  E.content = normalized;
  if (opts.theme) E.theme = opts.theme;
  if (opts.media) E.media = opts.media;
  if (!E.media) E.media = {};

  const meta = normalized.meta || {};
  E.fps = meta.fps || 30;
  E.duration = meta.duration || Math.max(...(normalized.scenes || []).map(s => s.to || 0), 1);
  E.tl = gsap.timeline({ paused: true });

  E.layouts.buildStage(normalized, E.theme, opts.container);
  (normalized.scenes || []).forEach((sc, i) => E.layouts.buildScene(sc, i));
  E.layouts.finish();
  E.tl.set({}, {}, E.duration);

  /* audio */
  const audio = resolveAudioTracks(normalized);
  audioTrack = audio.length ? audio[0] : null;
  if (audioTrack && !isExportMode()) {
    audioEl = H.el('audio', '', '', document.body);
    audioEl.preload = 'auto';
    audioEl.volume = 1;
    audioEl.muted = !!(audioMuted || externalAudio);
    audioEl.addEventListener('loadedmetadata', () => {
      if (pendingAudioSeek != null && audioEl) {
        const hasDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0;
        const clamped = hasDur ? Math.min(pendingAudioSeek, Math.max(0, audioEl.duration - 0.02)) : pendingAudioSeek;
        try { audioEl.currentTime = clamped; } catch {}
        pendingAudioSeek = null;
      }
    });
    const onAudioReady = () => {
      if (!audioEl || !playing || externalAudio || audioBlocked || isExportMode()) return;
      seekAudioTo(E.t || 0);
      if (audioEl.paused) safePlayMedia(audioEl, true);
    };
    audioEl.addEventListener('canplay', onAudioReady);
    audioEl.addEventListener('loadeddata', onAudioReady);
    audioEl.src = audioTrack.url;
  }

  const initialT = Math.min(targetT, Math.max(0, E.duration - 1e-4));

  /* readiness: fonts, then layout jobs (autofit etc.), then media */
  const fontsReady = document.fonts.ready.then(() => {
    if (mySeq !== loadSeq) return;
    E.layouts.showAll(true); E.fontJobs.forEach(f => f()); E.layouts.showAll(false);
    render(initialT);
  });
  const vidReady = E.videos.map(c => new Promise(r => {
    if (c.v.readyState >= 2) r();
    else { c.v.addEventListener('loadeddata', r, { once: true }); c.v.addEventListener('error', r, { once: true }); setTimeout(r, 8000); }
  }));
  const ready = Promise.all([fontsReady, ...vidReady])
    .then(() => Promise.all(E.extraReady))
    .then(() => {
      if (mySeq !== loadSeq) return;
      render(initialT);
      return syncVideos(initialT, true);
    });
  E.ready = ready;

  const api = {
    duration: E.duration,
    ready,
    audio,
    aspect: E.aspect,
    stage: { width: E.stageW, height: E.stageH },
    load: (c, o) => E.load(c, o),
    applyPatch: ops => E.applyPatch(ops),
    seek: t => E.seek(t),
    boundsOf: id => E.boundsOf(id),
    itemsAt: (x, y, t) => E.itemsAt(x, y, t),
    getContent: () => deepClone(E.content),
    play: () => play(),
    pause: () => pause(),
    setMuted: m => E.setMuted(m),
    isMuted: () => E.isMuted(),
    setExternalAudio: enabled => E.setExternalAudio(enabled),
    isExternalAudio: () => E.isExternalAudio(),
    setMixVideoAudio: enabled => E.setMixVideoAudio(enabled),
    isMixVideoAudio: () => E.isMixVideoAudio(),
    time: () => E.t || 0,
  };
  window.__video = api;
  window.__seek = api.seek;

  render(initialT);
  syncVideos(initialT, false);
  seekAudioTo(initialT);

  /* transport UI */
  const ui = document.getElementById('ui');
  if (isExportMode()) document.body.classList.add('render');
  if (ui) {
    const pb = ui.querySelector('#playBtn'), sc = ui.querySelector('#scrub'), ck = ui.querySelector('#clock');
    if (sc) { sc.max = E.duration; sc.value = initialT; }
    if (ck) ck.textContent = initialT.toFixed(2) + 's';
    if (pb) pb.onclick = () => playing ? pause() : play();
    if (sc) sc.oninput = () => { pause(); const t = +sc.value; render(t); syncVideos(t, false); seekAudioTo(t); if (ck) ck.textContent = t.toFixed(2) + 's'; };
    E.ui = { pb, sc, ck };
  }
  return ready;
};

E.applyPatch = async function (ops) {
  if (!E.content) throw new Error('Engine.applyPatch called before Engine.load');
  const next = E.applyJsonPatch(E.content, ops);
  const curT = E.t || 0;
  await E.load(next, { preserveTime: true, seekTo: curT });
  return deepClone(E.content);
};

E.getContent = function () {
  return E.content ? deepClone(E.content) : null;
};

E.destroy = function () {
  teardown();
  const vp = document.getElementById('viewport');
  if (vp) vp.innerHTML = '';
};

E.boot = function (CONTENT, THEME, MEDIA) {
  return E.load(CONTENT, { theme: THEME, media: MEDIA });
};

function play() {
  if (isExportMode()) return;
  audioBlocked = false;
  if (playing) {
    applyAudioMuteState();
    syncAudioPlayback(E.t || 0);
    return;
  }
  playing = true;
  start0 = (E.t || 0) >= E.duration - 0.01 ? 0 : (E.t || 0);
  clock0 = performance.now();
  applyAudioMuteState();
  if (audioEl && audioTrack && !externalAudio) {
    audioEl.volume = 1;
    audioEl.muted = !!audioMuted;
    seekAudioTo(start0);
    const target = Math.max(0, (audioTrack.offset || 0) + start0);
    const hasDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0;
    if (!hasDur || target < audioEl.duration - 0.03) {
      if (audioEl.readyState < 2) {
        const resumeWhenReady = () => {
          if (!audioEl || !playing || externalAudio || audioBlocked || isExportMode()) return;
          seekAudioTo(E.t || start0);
          if (audioEl.paused) safePlayMedia(audioEl, true);
        };
        audioEl.addEventListener('canplay', resumeWhenReady, { once: true });
        audioEl.addEventListener('loadeddata', resumeWhenReady, { once: true });
      }
      safePlayMedia(audioEl, true);
    }
  }
  syncVideos(start0, false);
  if (E.ui && E.ui.pb) E.ui.pb.textContent = '❚❚';
}
function pause() {
  playing = false;
  if (audioEl) { try { audioEl.pause(); } catch {} }
  E.videos.forEach(c => { try { c.v.pause(); c.v.muted = true; } catch {} });
  if (E.ui && E.ui.pb) E.ui.pb.textContent = '▶';
}
})();
