/* =====================================================================
   engine/layouts.js — stage, scene layouts (9:16 & 16:9) and transitions
   Layouts
     card : background + stars + pattern, badge, side rules, the card (face, media box, logos,
            title bar). The badge + card ("assembly") can move: scene.assembly keys.
            Layers for items: underCard (rides with the assembly, stage px), card (inside the card
            face above the footage), cardTop (above the title bar),
            stage (fixed stage px, above the assembly), overlay (top of everything).
     full : full-frame footage + overlay layer (every layer name maps to the overlay).
   Aspect ratios:
     9:16 (1080×1920, default) and 16:9 (1920×1080), configured per theme via theme.layouts.
   Media box presets (card px): full, inset, insetSmall, insetTall, wide, top — or [x,y,w,h].
   Transitions (scene.transitionIn): cut, flash, whiteFrame, lightLeak, blurLift.
   Reference: kit chunks 000 (card, flash, intro push), 009/010 (wash, blurLift, full scenes),
   017 (light leak), 018 (push-in scale).
   ===================================================================== */
(function () {
'use strict';
const E = window.Engine, H = E.H;
const L = E.layouts = {};

const DEFAULT_LAYOUTS = {
  '9:16': {
    stage: { width: 1080, height: 1920 },
    assemblyOrigin: [540, 700],
    card: { left: 42, top: 447, width: 998, height: 560, barHeight: 67, borderRadius: 9, edgeOffset: 5 },
    badge: { left: 445, top: 238, width: 190, height: 190, borderRadius: 22 },
    rules: { top: 419, left: { left: 28, width: 412 }, right: { left: 640, width: 412 } },
    stars: { small: { left: 112, top: 82, size: 200 }, big: { left: 585, top: 1510, size: 900 } },
    presets: {
      full: [2, 2, 994, 491], inset: [140, 151, 714, 228], insetSmall: [180, 69, 635, 202],
      insetTall: [142, 89, 724, 382], wide: [99, 84, 798, 274], top: [76, 56, 783, 271]
    },
    slots: {
      underCard: { layer: 'underCard', x: 540, y: 1150 }, underCard2: { layer: 'underCard', x: 540, y: 1290 },
      underCard3: { layer: 'underCard', x: 540, y: 1430 }, bottom: { layer: 'stage', x: 540, y: 1560 },
      top: { layer: 'stage', x: 540, y: 300 }, center: { layer: 'stage', x: 540, y: 960 },
      inCard: { layer: 'card', x: 497, y: 300 }, inCardLow: { layer: 'card', x: 497, y: 420 }
    },
    safeArea: { top: 140, bottom: 260, left: 60, right: 60 }
  },
  '16:9': {
    stage: { width: 1920, height: 1080 },
    assemblyOrigin: [960, 500],
    card: { left: 340, top: 196, width: 1240, height: 616, barHeight: 62, borderRadius: 10, edgeOffset: 5 },
    badge: { left: 882, top: 28, width: 156, height: 156, borderRadius: 20 },
    rules: { top: 170, left: { left: 160, width: 706 }, right: { left: 1054, width: 706 } },
    stars: { small: { left: 96, top: 44, size: 160 }, big: { left: 1460, top: 620, size: 700 } },
    presets: {
      full: [2, 2, 1236, 550], inset: [200, 120, 840, 320], insetSmall: [270, 62, 700, 260],
      insetTall: [180, 64, 880, 440], wide: [120, 74, 1000, 360], top: [140, 48, 960, 330]
    },
    slots: {
      underCard: { layer: 'underCard', x: 960, y: 890 }, underCard2: { layer: 'underCard', x: 960, y: 970 },
      underCard3: { layer: 'underCard', x: 960, y: 1030 }, bottom: { layer: 'stage', x: 960, y: 980 },
      top: { layer: 'stage', x: 960, y: 120 }, center: { layer: 'stage', x: 960, y: 540 },
      inCard: { layer: 'card', x: 620, y: 290 }, inCardLow: { layer: 'card', x: 620, y: 430 }
    },
    safeArea: { top: 54, bottom: 80, left: 96, right: 96 }
  }
};

L.presets = DEFAULT_LAYOUTS['9:16'].presets;
L.slots = DEFAULT_LAYOUTS['9:16'].slots;
L.CARD = { left: 42, top: 447, w: 998, h: 560, bar: 67 };

L.resolveAspect = function (C) {
  const meta = (C && C.meta) || {};
  const raw = meta.aspect || meta.aspectRatio;
  if (raw === '16:9' || raw === '9:16') return raw;
  if (meta.width && meta.height && meta.width > meta.height) return '16:9';
  return '9:16';
};

L.resolveLayout = function (C, T) {
  const aspect = L.resolveAspect(C);
  const base = DEFAULT_LAYOUTS[aspect] || DEFAULT_LAYOUTS['9:16'];
  const custom = (T && T.layouts && T.layouts[aspect]) || {};
  const layout = {
    stage: { ...base.stage, ...(custom.stage || {}) },
    assemblyOrigin: custom.assemblyOrigin || base.assemblyOrigin,
    card: { ...base.card, ...(custom.card || {}) },
    badge: { ...base.badge, ...(custom.badge || {}) },
    rules: {
      top: custom.rules?.top ?? base.rules.top,
      left: { ...base.rules.left, ...(custom.rules?.left || {}) },
      right: { ...base.rules.right, ...(custom.rules?.right || {}) }
    },
    stars: {
      small: { ...base.stars.small, ...(custom.stars?.small || {}) },
      big: { ...base.stars.big, ...(custom.stars?.big || {}) }
    },
    presets: { ...base.presets, ...(custom.presets || {}) },
    slots: { ...base.slots, ...(custom.slots || {}) },
    safeArea: { ...base.safeArea, ...(custom.safeArea || {}) }
  };
  E.aspect = aspect;
  E.stageW = layout.stage.width;
  E.stageH = layout.stage.height;
  L.active = layout;
  L.presets = layout.presets;
  L.slots = layout.slots;
  L.CARD = { left: layout.card.left, top: layout.card.top, w: layout.card.width, h: layout.card.height, bar: layout.card.barHeight };
  return layout;
};

function buildCSS(layout, aspect) {
  const sw = layout.stage.width, sh = layout.stage.height;
  const c = layout.card, b = layout.badge, r = layout.rules, st = layout.stars;
  const [aox, aoy] = layout.assemblyOrigin;
  const capTop = c.height - c.barHeight;
  const bScale = b.width / 190;
  const isWide = aspect === '16:9';

  const vpRule = isWide
    ? `#viewport{position:relative;aspect-ratio:16/9;width:min(100vw,177.78vh);overflow:hidden}
body:not(.render) #viewport{width:min(100vw,calc((100vh - 52px) * 16 / 9));margin-bottom:52px}`
    : `#viewport{position:relative;aspect-ratio:9/16;height:min(100vh,177.78vw);overflow:hidden}
body:not(.render) #viewport{height:min(calc(100vh - 52px),177.78vw);margin-bottom:52px}`;

  const bgGrads = isWide
    ? `radial-gradient(ellipse 820px 640px at 1760px 920px, color-mix(in srgb,var(--c-bgGlow2) 75%,transparent), color-mix(in srgb,var(--c-bgGlow1) 45%,transparent) 55%, transparent 82%),
  radial-gradient(ellipse 680px 480px at 180px 140px, color-mix(in srgb,var(--c-bgGlow1) 88%,transparent), transparent 75%),
  radial-gradient(ellipse 760px 680px at 0px 540px, color-mix(in srgb,var(--c-bgGlow1) 85%,transparent), transparent 80%),
  radial-gradient(ellipse 1100px 520px at 960px 460px, color-mix(in srgb,var(--c-bgGlow2) 50%,transparent), transparent 80%),
  radial-gradient(ellipse 760px 460px at 1680px 160px, color-mix(in srgb,var(--c-bgDark) 90%,transparent), transparent 80%), var(--c-bg)`
    : `radial-gradient(ellipse 640px 820px at 1040px 1620px, color-mix(in srgb,var(--c-bgGlow2) 75%,transparent), color-mix(in srgb,var(--c-bgGlow1) 45%,transparent) 55%, transparent 82%),
  radial-gradient(ellipse 560px 560px at 120px 200px, color-mix(in srgb,var(--c-bgGlow1) 88%,transparent), transparent 75%),
  radial-gradient(ellipse 700px 1000px at 0px 960px, color-mix(in srgb,var(--c-bgGlow1) 85%,transparent), transparent 80%),
  radial-gradient(ellipse 900px 520px at 540px 760px, color-mix(in srgb,var(--c-bgGlow2) 50%,transparent), transparent 80%),
  radial-gradient(ellipse 700px 500px at 900px 260px, color-mix(in srgb,var(--c-bgDark) 90%,transparent), transparent 80%), var(--c-bg)`;

  const badgeTitleTop = Math.round(14 * bScale);
  const badgeTitleH = Math.round(96 * bScale);
  const badgeTitleFs = Math.round(74 * bScale);
  const badgeTileTitleTop = Math.round(12 * bScale);
  const badgeTileTitleH = Math.round(104 * bScale);
  const badgeImgH = Math.round(100 * bScale);
  const badgeRuleTop = Math.round(111 * bScale);
  const badgeTileRuleTop = Math.round(121 * bScale);
  const badgeSubTop = Math.round(124 * bScale);
  const badgeTileSubTop = Math.round(131 * bScale);
  const badgeSubFs = Math.round(18 * bScale);
  const badgeTileSubFs = Math.round(21 * bScale);

  return `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;background:#000;overflow:hidden}
body{display:flex;align-items:center;justify-content:center}
${vpRule}
#stage{position:absolute;left:0;top:0;width:${sw}px;height:${sh}px;transform-origin:0 0;overflow:hidden;background:var(--c-bg);font-family:var(--f-body)}
.abs{position:absolute}.rtl{direction:rtl}
#content{position:absolute;inset:0}
#bg{position:absolute;inset:0;background:
  ${bgGrads}}
#pattern{position:absolute;inset:0}
#pattern.grid{background-image:linear-gradient(color-mix(in srgb,var(--c-pattern) 50%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--c-pattern) 50%,transparent) 1px,transparent 1px);background-size:96px 96px}
.star{position:absolute;overflow:visible}
#starSmall{left:${st.small.left}px;top:${st.small.top}px;width:${st.small.size}px;height:${st.small.size}px;filter:drop-shadow(0 0 10px var(--c-starSmallGlow)) drop-shadow(0 0 26px var(--c-starSmallGlow))}
#starBig{left:${st.big.left}px;top:${st.big.top}px;width:${st.big.size}px;height:${st.big.size}px;filter:drop-shadow(0 0 14px var(--c-starBigGlow))}
#assembly{position:absolute;left:0;top:0;width:${sw}px;height:${sh}px;transform-origin:${aox}px ${aoy}px}
#badge{left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;border-radius:${b.borderRadius}px;text-align:center;color:var(--c-badgeText);overflow:hidden}
#badge.glass{border:3px solid var(--c-frame);background:linear-gradient(180deg,var(--c-badgeBg),var(--c-badgeBg2));box-shadow:0 0 18px var(--c-frameGlow),0 0 40px var(--c-frameGlow),inset 0 0 18px var(--c-frameGlow)}
#badge.tile{border:3px solid var(--c-frame);background:linear-gradient(180deg,var(--c-badgeBg),var(--c-badgeBg2));box-shadow:0 0 16px var(--c-frameGlow),0 8px 18px rgba(0,0,0,.35)}
#badgeTitle{position:absolute;left:0;right:0;top:${badgeTitleTop}px;height:${badgeTitleH}px;display:flex;align-items:center;justify-content:center;font-family:var(--f-verse);font-weight:700;font-size:${badgeTitleFs}px;line-height:1;text-shadow:0 2px 6px rgba(0,0,0,.45)}
#badge.tile #badgeTitle{top:${badgeTileTitleTop}px;height:${badgeTileTitleH}px;text-shadow:none}
#badgeTitle img{height:${badgeImgH}px;width:auto;display:block}
#badgeRule{position:absolute;left:11px;right:11px;top:${badgeRuleTop}px;height:3px;border-radius:2px;background:var(--c-cream);box-shadow:0 0 6px var(--c-glow),0 0 14px var(--c-glow)}
#badge.tile #badgeRule{top:${badgeTileRuleTop}px;left:34px;right:34px;background:var(--c-frame);box-shadow:none}
#badgeSub{position:absolute;left:4px;right:4px;top:${badgeSubTop}px;font-family:var(--f-verse);font-weight:600;font-size:${badgeSubFs}px;line-height:1.3}
#badge.tile #badgeSub{top:${badgeTileSubTop}px;font-family:var(--f-body);font-size:${badgeTileSubFs}px;line-height:1.15;color:var(--c-ink)}
.hrule{top:${r.top}px;height:3px;border-radius:2px;box-shadow:0 0 8px var(--c-frameGlow),0 0 18px var(--c-frameGlow)}
#ruleL{left:${r.left.left}px;width:${r.left.width}px;background:linear-gradient(90deg,transparent,var(--c-frame) 22%,var(--c-frame))}
#ruleR{left:${r.right.left}px;width:${r.right.width}px;background:linear-gradient(270deg,transparent,var(--c-frame) 22%,var(--c-frame))}
#card{left:${c.left}px;top:${c.top}px;width:${c.width}px;height:${c.height}px;border-radius:${c.borderRadius}px}
#cardEdge{position:absolute;left:${c.edgeOffset}px;top:${c.edgeOffset}px;width:${c.width}px;height:${c.height}px;border-radius:${c.borderRadius}px;background:var(--c-frame);box-shadow:0 0 16px var(--c-frameGlow)}
#cardFace{position:absolute;inset:0;border-radius:${c.borderRadius}px;overflow:hidden;border:2px solid var(--c-frame);background:var(--c-primary)}
#cardBg{position:absolute;inset:0;background:radial-gradient(ellipse 520px 380px at ${Math.round(c.width * 0.86)}px ${Math.round(c.height * 0.84)}px, color-mix(in srgb,var(--c-primaryBright) 60%,transparent), transparent 75%),
  linear-gradient(158deg,var(--c-primaryDeep) 0%,var(--c-primary) 35%,var(--c-primary2) 75%,var(--c-primaryBright) 130%)}
.streak{position:absolute;height:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.75),transparent)}
#mediaBox{position:absolute;overflow:hidden;background:#111;box-shadow:0 16px 26px rgba(0,0,0,.45),0 4px 8px rgba(0,0,0,.35)}
#logoR{right:40px;top:16px;font-family:var(--f-verse);font-weight:700;font-size:44px;color:var(--c-text);text-shadow:0 2px 4px rgba(0,0,0,.3)}
#logoR img{height:62px;width:auto;display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))}
#logoL{left:62px;top:28px;width:150px;font-weight:600;font-size:16px;line-height:1.15;color:var(--c-text);text-align:right}
#logoMark{left:20px;top:40px;width:46px;height:52px}
#logoMark.blob{border-radius:50%;background:radial-gradient(circle,#fff 0%,var(--c-primaryBright) 35%,transparent 72%)}
#logoMark img{width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 0 8px var(--c-glow))}
#capBar{position:absolute;left:0;right:0;top:${capTop}px;height:${c.barHeight}px;background:var(--c-titleBar);color:var(--c-titleBarText);font-weight:800;font-size:30px;line-height:${c.barHeight}px;padding:0 20px;white-space:nowrap;text-align:right;overflow:hidden}
.fullScene{position:absolute;inset:0;overflow:hidden}
.fullScene .foot{position:absolute;inset:0;background:#111}
#fx{position:absolute;inset:0;pointer-events:none}
#fx>div{position:absolute;inset:0;visibility:hidden}
.ph{position:absolute;inset:0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
  background:repeating-linear-gradient(135deg,var(--c-placeholderA) 0 18px,var(--c-placeholderB) 18px 36px);color:var(--c-placeholderText);font:600 20px/1.3 var(--f-body);text-align:center;border:2px dashed currentColor;direction:rtl}
.ph .ic{width:46px;height:46px;border-radius:50%;border:2px solid currentColor;display:flex;align-items:center;justify-content:center;font-size:20px}
.ph.doc{background:#fbfaf5;color:#6d6a60}.ph.doc .ln{width:86%;height:8px;border-radius:4px;background:#dcd8cc}.ph.doc .ln.hl{background:#bfe8c9;width:70%}
#ui{position:fixed;left:0;right:0;bottom:0;height:52px;display:flex;align-items:center;gap:10px;padding:0 14px;background:#0b1512;border-top:1px solid #1f3a33;font:14px system-ui;color:#cfe;z-index:10}
#ui button{background:#163;color:#dff;border:1px solid #3c9;border-radius:6px;padding:6px 14px;cursor:pointer;font-size:15px}
#ui input{flex:1;accent-color:#3c9}
body.render #ui{display:none}`;
}

let stage, content, assembly, cardFace, mediaBox, fx, sceneHost, scenes = [];
let asmKeys = [], boxKeys = [], badgeOff = [];

L.reset = function () {
  stage = content = assembly = cardFace = mediaBox = fx = sceneHost = null;
  scenes = [];
  asmKeys = [];
  boxKeys = [];
  badgeOff = [];
  L.fxFns = [];
};

L.buildStage = function (C, T, container) {
  const layout = L.resolveLayout(C, T);
  let st = document.getElementById('engine-layout-style');
  if (!st) { st = H.el('style'); st.id = 'engine-layout-style'; document.head.appendChild(st); }
  st.textContent = buildCSS(layout, E.aspect);

  const vp = container || document.getElementById('viewport');
  vp.innerHTML = '';
  stage = H.el('div', '', '', vp); stage.id = 'stage';
  stage.dataset.aspect = E.aspect;
  E.fit = () => { stage.style.transform = `scale(${vp.clientWidth / E.stageW})`; }; E.fit();
  content = H.el('div', '', '', stage); content.id = 'content';
  H.el('div', '', '', content).id = 'bg';
  const d = (T && T.decor) || {}, pat = H.el('div', '', `opacity:${d.patternOpacity ?? 0.07}`, content); pat.id = 'pattern';
  if (d.pattern === 'grid' || !d.patternUri) pat.className = 'grid';
  else { pat.style.background = `url(${d.patternUri}) center/${E.stageW}px ${E.stageH}px no-repeat`; }
  /* stars (continuous rotation; angle at t is a pure function of t) */
  const star = (id, vb, n, R, r, tok) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.id = id; s.setAttribute('class', 'star');
    s.setAttribute('viewBox', `${-vb} ${-vb} ${2 * vb} ${2 * vb}`); H.svgEl(s, 'polygon', { points: H.starPoints(n, R, r), fill: `var(--c-${tok})` }); content.appendChild(s); return s; };
  const sS = d.smallStar !== false ? star('starSmall', 100, 10, 80, 40, 'starSmall') : null;
  const sB = d.bigStar !== false ? star('starBig', 450, 14, 410, 270, 'starBig') : null;
  E.onFrame(t => { if (sS) sS.style.transform = `rotate(${13 + 15 * t}deg)`; if (sB) sB.style.transform = `rotate(${12 - 1.75 * t}deg)`; });

  /* ---- card assembly ---- */
  assembly = H.el('div', '', '', content); assembly.id = 'assembly';
  H.div(assembly, '', 'hrule').id = 'ruleL'; H.div(assembly, '', 'hrule').id = 'ruleR';
  const badge = H.div(assembly, '', 'rtl ' + (d.badgeStyle || 'glass')); badge.id = 'badge';
  const bt = H.el('div', '', '', badge); bt.id = 'badgeTitle'; H.el('div', '', '', badge).id = 'badgeRule';
  const bs = H.el('div', '', '', badge); bs.id = 'badgeSub';
  const lg = (T && T.logos) || {}, brand = C.brand || {};
  if (lg.badgeUri) { const im = H.el('img', '', '', bt); im.src = lg.badgeUri; im.alt = ''; } else bt.textContent = brand.badgeTitle || lg.badgeText || '';
  bs.textContent = brand.badgeSub || lg.badgeCaption || '';
  const maxBadgeSubH = Math.round(58 * (layout.badge.width / 190));
  E.afterFonts(() => { let fs = parseFloat(getComputedStyle(bs).fontSize); while (bs.scrollHeight > maxBadgeSubH && fs > 11) { fs -= 0.5; bs.style.fontSize = fs + 'px'; } });
  const card = H.div(assembly, ''); card.id = 'card';
  H.el('div', '', '', card).id = 'cardEdge';
  cardFace = H.el('div', '', '', card); cardFace.id = 'cardFace';
  const cbg = H.el('div', '', '', cardFace); cbg.id = 'cardBg';
  const cw = L.CARD.w, ch = L.CARD.h;
  [[10, 52, 120, 1], [44, 70, 90, .6], [cw - 108, ch - 120, 120, 1], [cw - 68, ch - 108, 80, .6]].forEach(([x, y, w, o]) =>
    H.el('div', 'streak', `left:${x}px;top:${y}px;width:${w}px;opacity:${o};transform:rotate(-48deg)`, cbg));
  mediaBox = H.el('div', '', '', cardFace); mediaBox.id = 'mediaBox';
  const mk = H.div(cardFace, ''); mk.id = 'logoMark';
  if (lg.markUri) { const im = H.el('img', '', '', mk); im.src = lg.markUri; im.alt = ''; } else mk.classList.add('blob');
  const ll = H.div(cardFace, '', 'rtl'); ll.id = 'logoL'; ll.textContent = brand.cardSubtitle || '';
  const lr = H.div(cardFace, '', 'rtl'); lr.id = 'logoR';
  if (lg.cardLogoUri) { const im = H.el('img', '', '', lr); im.src = lg.cardLogoUri; im.alt = lg.badgeCaption || ''; } else lr.textContent = brand.cardLogo || lg.cardLogoText || '';
  L.cardLayer = H.layer(cardFace, cw, ch); L.cardLayer.id = 'cardItems';
  const bar = H.el('div', 'rtl', '', cardFace); bar.id = 'capBar';
  const bsp = H.el('span', '', 'display:inline-block', bar); bsp.textContent = brand.cardTitle || '';
  E.afterFonts(() => { let fs = 30; bar.style.fontSize = fs + 'px'; while (bsp.offsetWidth > cw - 40 && fs > 12) { fs -= 0.5; bar.style.fontSize = fs + 'px'; } });
  L.cardTopLayer = H.layer(cardFace, cw, ch);
  L.underLayer = H.layer(assembly);
  sceneHost = H.layer(content);         // full scenes + stage layers
  fx = H.el('div', '', '', stage); fx.id = 'fx';
  L.fx = { flash: H.el('div', '', 'background:#fff', fx), wash: H.el('div', '', '', fx), lift: H.el('div', '', 'mix-blend-mode:screen', fx) };
  L.overlayLayer = H.layer(stage);
  /* UI */
  const ui = document.getElementById('ui');
  if (ui && !ui.querySelector('#playBtn')) {
    ui.innerHTML = '<button id="playBtn">▶</button><input id="scrub" type="range" min="0" step="0.001" value="0"><span id="clock">0.00s</span>';
  }
};

/* ------------------------------------------------------------- scenes */
L.buildScene = function (sc, i) {
  const scFrom = sc.from ?? 0, scTo = sc.to ?? E.duration;
  const ctxLayers = {};
  let parts, root = null;
  if (sc.layout === 'full') {
    root = H.div(sceneHost, `left:0;top:0;width:${E.stageW}px;height:${E.stageH}px`, 'fullScene');
    root.dataset.sceneId = sc.id;
    const foot = H.div(root, '', 'foot');
    L.footage(sc, foot, scFrom, scTo);
    const ov = H.layer(root);
    ['stage', 'overlay', 'underCard', 'card', 'cardTop', 'full'].forEach(k => ctxLayers[k] = ov);
    parts = [root];
  } else {
    const under = H.layer(L.underLayer), cardL = H.layer(L.cardLayer, L.CARD.w, L.CARD.h), cardT = H.layer(L.cardTopLayer, L.CARD.w, L.CARD.h),
      stg = H.layer(sceneHost), ov = H.layer(L.overlayLayer);
    Object.assign(ctxLayers, { underCard: under, card: cardL, cardTop: cardT, stage: stg, overlay: ov, full: stg });
    parts = [under, cardL, cardT, stg, ov];
    parts.forEach(pt => { pt.dataset.sceneId = sc.id; });
    L.footage(sc, mediaBox, scFrom, scTo);
    /* media box keys */
    (sc.mediaBox || []).forEach((k, j) => { const b = Array.isArray(k.box) ? k.box : (L.presets[k.box] || L.presets.inset);
      const r = k.radius ?? (k.box === 'full' ? 8 : 12);
      boxKeys.push({ at: k.at, v: [...b, r], dur: k.dur ?? (k.at <= scFrom + 1e-3 && j === 0 ? 0 : 0.9), ease: k.ease || 'expo.out' }); });
    /* assembly keys: y, scale */
    if (sc.intro) asmKeys.push({ at: scFrom, v: [440, 1.34, 4], dur: 0 }, { at: scFrom + 0.033, v: [0, 1, 0], dur: 1.1, ease: 'expo.out' });
    (sc.assembly || []).forEach(k => asmKeys.push({ at: k.at, v: [k.y ?? 0, k.scale ?? 1, 0], dur: k.dur ?? 1.2, ease: k.ease || 'power2.inOut', partial: k }));
    if (sc.badge === false) badgeOff.push([scFrom, scTo]);
  }
  scenes.push({ sc, index: i, from: scFrom, to: scTo, parts, root });
  /* scene window */
  E.onFrame(t => { const on = t >= scFrom && (t < scTo || (i === E.content.scenes.length - 1)); parts.forEach(p => p.style.display = on ? '' : 'none'); });
  L.transition(sc);
  /* items */
  const ctx = L.ctx(sc, ctxLayers);
  (sc.items || []).forEach((it, j) => {
    const def = window.Lib.comps[it.type];
    if (!def) { console.error('unknown component', it.type); L.missing(ctxLayers.stage, it); return; }
    const p = Object.assign({}, def.defaults || {}, it);
    if (p.slot && L.slots[p.slot]) {
      const s = L.slots[p.slot];
      if (!it.layer) p.layer = s.layer;
      if (it.x == null) p.x = s.x;
      if (it.y == null) p.y = s.y;
    }
    const itemCtx = Object.assign({}, ctx, {
      item: j,
      itemId: it.id,
      sceneId: sc.id,
      place: (params, defLayer) => ctx.place(params, defLayer, it)
    });
    try { def.build(itemCtx, p); } catch (e) { console.error(it.type, e); L.missing(ctxLayers.stage, it, String(e)); }
  });
};
/* footage: one entry, or a list of cuts [{media, at, offset}] inside the scene */
L.footage = (sc, host, scFrom = sc.from, scTo = sc.to ?? E.duration) => { if (!sc.footage) return; const list = Array.isArray(sc.footage) ? sc.footage : [sc.footage];
  list.forEach((f, k) => { const a = f.at ?? (k ? list[k - 1].at : scFrom) ?? scFrom, b = list[k + 1] ? list[k + 1].at : scTo;
    H.video(host, f.media, a, b, f.offset ?? (list.length > 1 ? 0 : a), f); }); };
L.missing = (layer, it, err) => { const d = H.div(layer, 'left:140px;top:860px;width:800px;padding:20px;background:#a22;color:#fff;font:600 26px/1.4 sans-serif;direction:ltr;border-radius:12px');
  d.textContent = `component "${it.type}" @${it.at}: ${err || 'unknown type'}`; H.window(d, it.at || 0, (it.at || 0) + 3); };

L.ctx = (sc, layers) => ({
  scene: sc, tl: E.tl, theme: E.theme, H, E,
  layer: name => layers[name] || layers.stage,
  media: id => E.mediaInfo(id), onFrame: E.onFrame,
  text: (parent, o) => H.textLine(parent, o),
  /* layer for an item: item.layer or the component's default; x/y default from slot */
  /* each item gets its own wrapper inside its layer; item.move = [{at, x, y, dur, ease}] moves it */
  place: (p, def, rawItem) => {
    const name = p.layer || def, base = layers[name] || layers.stage, card = name === 'card' || name === 'cardTop';
    const w = H.layer(base, card ? L.CARD.w : E.stageW, card ? L.CARD.h : E.stageH);
    const it = rawItem || p;
    if (it && it.id) {
      w.dataset.itemId = it.id;
      w.dataset.sceneId = sc.id;
      w.dataset.itemType = it.type || '';
      E.registerItem({ id: it.id, sceneId: sc.id, scene: sc, item: it, el: w, layerName: name });
    }
    if (p.move) { const keys = p.move.map(k => ({ at: k.at, v: [k.x || 0, k.y || 0], dur: k.dur ?? 0.6, ease: k.ease || 'power2.inOut' }));
      E.onFrame(t => { const v = H.keyed(keys, t, [0, 0], H.mixArr); w.style.transform = v[0] || v[1] ? `translate(${v[0]}px,${v[1]}px)` : ''; }); }
    return w;
  },
});

L.finish = function () {
  const init = [...L.presets.inset, 12];
  boxKeys.sort((a, b) => a.at - b.at); asmKeys.sort((a, b) => a.at - b.at);
  E.onFrame(t => { const b = H.keyed(boxKeys, t, init, H.mixArr); H.box(mediaBox, b); mediaBox.style.borderRadius = b[4] + 'px';
    const a = H.keyed(asmKeys, t, [0, 1, 0], H.mixArr);
    assembly.style.transform = `translateY(${a[0]}px) scale(${a[1]})`; assembly.style.filter = a[2] > 0.05 ? `blur(${a[2]}px)` : 'none';
    const cur = L.sceneAt(t), card = cur && cur.layout !== 'full';
    assembly.style.visibility = card ? 'visible' : 'hidden';
    const boff = badgeOff.some(([x, y]) => t >= x && t < y);
    ['badge', 'ruleL', 'ruleR'].forEach(id => { const el = document.getElementById(id); if (el) el.style.visibility = card && !boff ? '' : 'hidden'; }); });
  L.fxCompose();
};
L.showAll = on => { scenes.forEach(rec => rec.parts.forEach(p => { p.style.display = on ? '' : 'none'; })); };
L.sceneAt = t => { let s = null; for (const rec of scenes) if (t >= rec.from) s = rec.sc; return s; };
L.assemblyY = t => H.keyed(asmKeys, t, [0, 1, 0], H.mixArr)[0];

/* ------------------------------------------------------------- transitions */
L.fxFns = [];
L.transition = function (sc) {
  const kind = sc.transitionIn || 'cut', t0 = sc.from, F = 1 / (E.fps || 30);
  if (kind === 'flash')        /* kit 000: one pure white frame, then a soft wash decaying over 0.43 s */
    L.fxFns.push(t => ({ flash: t < t0 - 1e-4 || t > t0 + 0.5 ? 0 : t < t0 + F ? 1 : 0.55 * (1 - Math.pow(H.clamp01((t - t0 - F) / 0.433), 0.8)) }));
  if (kind === 'whiteFrame')   /* kit 009/010: cream wash for two frames */
    L.fxFns.push(t => ({ wash: t >= t0 - 1e-4 && t < t0 + 2 * F ? 1 : 0, washKind: 'wash' }));
  if (kind === 'lightLeak')    /* kit 017: warm leak builds before the cut and fades after (screen) */
    L.fxFns.push(t => ({ wash: t < t0 - 0.25 || t > t0 + 0.4 ? 0 : t < t0 ? H.prog(t, t0 - 0.25, 0.25, 'power1.in') : 1 - H.prog(t, t0 + F, 0.33, 'power1.out'), washKind: 'leak' }));
  if (kind === 'blurLift')     /* kit 010: blur + grey screen lift out, blurred arrival with warm lift */
    L.fxFns.push(t => { if (t < t0 - 0.37 || t > t0 + 0.3) return {};
      if (t < t0) { const p = H.prog(t, t0 - 0.37, 0.37, 'power1.in'); return { blur: 30 * p, lift: 53 * p }; }
      const p = H.prog(t, t0, 0.3, 'power2.out'); return { blur: 35 * (1 - p), lift: 61 * (1 - p) }; });
};
L.fxCompose = function () {
  const X = L.fx;
  const bgWash = `linear-gradient(180deg,${H.c('wash')} 0 40%, transparent 82%), radial-gradient(ellipse 500px 900px at 0 900px, ${H.c('wash')}, transparent 70%)`;
  const bgLeak = `radial-gradient(ellipse 760px 900px at 0 ${Math.round(E.stageH * 0.91)}px, ${H.c('phrasePink')}, transparent 70%), linear-gradient(180deg,${H.c('wash')} 0 45%, transparent 85%)`;
  E.onFrame(t => { let f = 0, w = 0, l = 0, b = 0, wk = 'wash';
    for (const fn of L.fxFns) { const r = fn(t); f = Math.max(f, r.flash || 0); if ((r.wash || 0) > w) { w = r.wash; wk = r.washKind; } l = Math.max(l, r.lift || 0); b = Math.max(b, r.blur || 0); }
    X.flash.style.visibility = f > 0.003 ? 'visible' : 'hidden'; X.flash.style.opacity = f;
    X.wash.style.visibility = w > 0.003 ? 'visible' : 'hidden'; X.wash.style.opacity = w;
    X.wash.style.background = wk === 'leak' ? bgLeak : bgWash; X.wash.style.mixBlendMode = wk === 'leak' ? 'screen' : 'normal';
    X.lift.style.visibility = l > 0.5 ? 'visible' : 'hidden'; X.lift.style.background = `rgb(${Math.round(l)},${Math.round(l * .92)},${Math.round(l * .82)})`;
    content.style.filter = b > 0.05 ? `blur(${b.toFixed(2)}px)` : 'none'; });
};
})();
