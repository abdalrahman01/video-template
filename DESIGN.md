# Motion template — design (source of truth for all agents)

Goal: future videos (vertical 1080×1920, 30 fps, Arabic, a speaker talking + motion graphics) are made by editing ONE content file.
Same style as the reference video (kit chunks 000–018), any content. Fidelity target: the same visual language and motion
feel, using parametric eases. We do NOT reproduce the reference's per-frame tracks.

The reference implementation lives in /home/claude/kit:
- src/chunks/chunk_NNN.html: working code for every effect.
- specs/chunk_NNN_spec.md: measured looks and timings.
- tools/reskin.py: the Sham Al-Riyada identity, as it is today.
Mine them for code, looks and eases. Don't copy the tracked keyframe arrays.

## Folder layout (/home/claude/template)
```
DESIGN.md                this file
engine/core.js           stage, timeline, seek/play API, media sync, helpers (text, svg, eases, wipes)
engine/layouts.js        scene layouts: "card" and "full", plus scene transitions
components/*.js          one file per component family; each registers components by name
themes/<name>/theme.json identity: colours, fonts, logos, decorative options
themes/<name>/fonts/*, themes/<name>/logos/*
content/<video>.json     the ONLY file edited to make a video
media/                   footage, images, audio referenced by content files
tools/build.py           content + theme + engine + components → out/<video>.html (self-contained except media)
tools/render.py          out/<video>.html → out/<video>.mp4 (frame-accurate capture + audio mux)
tools/gallery.py         renders a contact sheet per component for QA
docs/GUIDE_AR.md         Arabic user guide (written in phase C)
```

## Runtime contract
- The page is a 1080×1920 stage, scaled to fit the window. `?render` hides the UI.
- `window.__video = {duration, seek(t), play(), pause(), ready: Promise}`.
- `seek(t)` must be deterministic: same t, same pixels, including <video> elements (seek and wait for 'seeked').
- One GSAP master timeline is built from content. Components add tweens at absolute times. Per-frame logic uses `onFrame(fn)`, which is called with t on every seek/tick.
- No network. GSAP and fonts are inlined by build.py; media stays as relative files (media/…).

## Theme (themes/<name>/theme.json)
Components may ONLY use theme tokens, exposed as CSS variables `--c-<token>` and fonts `--f-<role>`. No hard-coded colours.
```json
{
 "name": "sham-riyada",
 "colors": {
   "bg": "#0b2a1e", "bgGlow1": "#16543b", "bgGlow2": "#148051",
   "primary": "#16543b", "primary2": "#148051", "primaryBright": "#00aa5d",
   "accent": "#f8b425", "accent2": "#ef9f35",
   "danger": "#ec432c", "danger2": "#bc2023",
   "cream": "#f5fcf5", "text": "#ffffff", "textSoft": "#e9f5ee",
   "phraseGold": "#f8b425", "phrasePink": "#f0a8a2", "highlight": "rgba(0,170,93,.55)",
   "verseText": "#ffffff", "verseRef": "#9be7bf", "glow": "rgba(248,180,37,.45)"
 },
 "fonts": {
   "display":  {"file": "fonts/29LT Kaff Black.ttf", "sizeAdjust": 79},
   "body":     {"files": {"300": "fonts/…Light.ttf", "600": "fonts/…Semibold.ttf", "900": "fonts/…Black.ttf"}, "sizeAdjust": 87},
   "verse":    {"file": "...", "sizeAdjust": 96}
 },
 "logos": {"badge": "logos/emblem.svg", "badgeCaption": "مدارس شام الريادة", "cardLogo": "logos/name_ar_white.svg", "mark": "logos/sparkle.svg"},
 "decor": {"pattern": "logos/rings.svg", "patternOpacity": 0.07, "smallStar": true, "bigStar": true, "cardBar": "accent"}
}
```
Two themes ship. `sham-riyada` is the default; its values come from kit/tools/reskin.py OVERRIDE and brand/. `ababil` reproduces the original look (teal/blue, Lalezar/Cairo/Naskh; values from the kit chunks) and proves that swapping themes works. The token list may grow, but every token must exist in both themes.

## Content (content/<video>.json)
Times are absolute seconds on the video timeline (the timeline of the speaker footage/audio), because that is how a user matches graphics to speech.
```json
{
 "meta": {"title": "…", "theme": "sham-riyada", "fps": 30, "duration": 75.0},
 "brand": {"cardTitle": "عنوان الحلقة في شريط البطاقة", "cardSubtitle": "اسم الدورة الصغير"},
 "media": {
   "speaker": {"src": "media/speaker.mp4", "audio": true},
   "zodiac": {"src": "media/zodiac.jpg"}
 },
 "scenes": [
   {"layout": "card", "from": 0, "to": 12.0, "footage": {"media": "speaker", "offset": 0},
    "mediaBox": [{"at": 0, "box": "inset"}, {"at": 9.8, "box": "full", "ease": "expo.out", "dur": 1.35}],
    "items": [
      {"type": "hookPill", "at": 0.07, "text": "حد بيشـوف"},
      {"type": "tagPair", "at": 0.66, "right": {"text": "الأبــراج", "image": "zodiac"}, "left": {"text": "والخــرائط", "image": "map"}},
      {"type": "kineticPhrase", "at": 2.9, "text": "لكــن من بـاب تسليــة", "color": "phraseGold", "out": 4.7}
    ]},
   {"layout": "full", "from": 12.0, "to": 20.0, "footage": {"media": "speaker", "offset": 12.0}, "transitionIn": "flash", "items": []}
 ]
}
```
- `footage.offset` is the time in the media file that plays at scene start (normally equal to `from`).
- `mediaBox` boxes: named presets (`full`, `inset`, `insetSmall`, `insetTall`, `wide`) or `[x,y,w,h]` in card px.
- Every item has `type` and `at`. Optional fields: `out` (exit time) and `style` overrides (theme tokens only). Coordinates use named slots where possible (`"slot": "underCard"`, `"inCard"`, `"bottom"`); raw `x`/`y` are allowed.
- The card layout also takes: `assembly` (stage offset of badge+card, e.g. `[{"at":3.3,"y":-66,"dur":2}]`) and `badge: true|false`.
- Transitions (`transitionIn` on a scene): `cut`, `flash`, `blurLift`, `lightLeak`, `whiteFrame`.

## Component API (components/*.js)
```js
Lib.register('hookPill', {
  defaults: {dur: 0.75, color: 'danger'},
  slots: ['top', 'underCard'],           // documentation only
  build(ctx, p) {                         // p = item merged with defaults
    // ctx.layer(name) -> DOM layer of the current scene (stage/card/underCard/overlay)
    // ctx.tl          -> master GSAP timeline (add tweens at p.at)
    // ctx.theme, ctx.media(id) -> resolved url, ctx.onFrame(fn)
    // ctx.text(el, str, role) handles kashida/tatweel, autofit, RTL
  }
});
```
- Each component file starts with a header comment listing its components, every parameter with its default, and the reference chunk(s) it reproduces.
- Components are pure functions of (params, theme): no globals and no hard-coded copy.
- Engine helpers worth porting from the kit: softWipe, wipeIn, fracWipe, displayLine, drawOn, dashDraw, smoothPath, blurLift, labelBox, starPoints, medallionEl, placeholder, autofit.

## Component catalogue (owner phase → file)
Phase A, engine and layouts:
- layout `card`: background, stars, pattern, badge, rules, card, title bar, media box + presets, assembly moves, under-card caption area.
- layout `full`: full-frame footage plus overlay layer.
- Transitions; media sync; placeholder for missing media.
- components/core_text.js: `hookPill` (+ swoosh), `tagPair` (two tags + images + dashed links), `captionLines` (soft-wipe lines under the card or anywhere; per-line font size and colour; word-by-word option).

Phase B1, components/phrases.js:
- `kineticPhrase` (gold phrase with tatweel, blur in/out, drift, echo copies; ref 000 / 006 / 007)
- `risePhrase` (014 / 016 / 017)
- `cardWords` (pop-in words inside the card; 005 / 006)
- `wordFade`, `labelBand` (red/green band with text and RTL reveal; 008 / 013)
- `captionRow` (dot + rule + words; 014–016)
- `openBox` (011)

Phase B2, components/islamic.js:
- `verseBlock` (Qur'an lines typed word by word, reference line, highlight bands; 001 / 018)
- `hadithPanel` (medallion + gold frame + white lines + dark panel + quote typed word by word + red band on a line; 003–005 / 010)
- `documentCard` (page flies or flips in, highlighter sweep; 004 / 010)

Phase B3, components/diagrams.js:
- `arcWords` (dot + dashed arcs + words around them; 002)
- `dashedConnector` (009)
- `noteCard` (013)
- `windowOutline` / `glassPanel` / `glassSnake` (011 / 014 / 015)
- `spinner` (wheel/sprite image rotating; 007 / 008 / 011 / 015)
- `shatter` (008 / 017)
- `calloutPill` (009)

## Tools
- `python3 -I tools/build.py content/<video>.json [--theme name]` → out/<video>.html. Missing media → labelled placeholders, never a crash.
- `python3 -I tools/render.py out/<video>.html [--from s --to s]` → out/<video>.mp4 (H.264 yuv420p, 30 fps; audio muxed from the media marked `audio: true`, honouring offsets).
- `python3 -I tools/gallery.py <component|all>` → out/gallery/<component>.png (a contact sheet of a tiny content file per component).
- Chrome: /usr/bin/google-chrome via playwright. Run Python with -I.

## Rules for agents
- Own only your files. Don't edit engine/* unless you own Phase A. Other phases report needed engine changes in their final reply, or implement them inside their component file as local helpers.
- Every component needs: a header doc, defaults, a demo content file `content/demo_<family>.json`, and a gallery sheet, with the sheet verified visually in BOTH themes.
- Compare against the kit's look: render the matching kit preview (`/home/claude/kit/preview_NNN.html`, `window.__seek(t)`) next to your component at a similar moment.

## Status (2026-11-18)
Phases A, B1, B2, B3 and C are implemented. Every component has a header doc, defaults, a demo file and a gallery sheet checked in both themes.

### Engine additions beyond the plan
- Scene `footage` can be a list of cuts: `[{media, at, offset}]`.
- Every item can take `move: [{at, x, y, dur, ease}]`. ctx.place() gives each item its own wrapper layer.
- Slots: underCard, underCard2, underCard3, bottom, top, center, inCard, inCardLow (engine/layouts.js `L.slots`).
- Media box presets: full, inset, insetSmall, insetTall, wide, top.
- Transitions report values to one compositor (`L.fxFns`), so seeking anywhere is deterministic.
- Layout jobs (autofit, line-wide gradients) run after fonts load with every scene shown, so hidden scenes measure correctly.
- Theme tokens grew from the plan's list. Both theme.json files define every token. Fonts come from `fonts/faces.json` (woff2 extracted from the kit, with size-adjust); roles are display, body, verse, kufi.
- build.py validates content (unknown types, items outside their scene, undefined media) and prints warnings instead of failing.
- tools/snap.py makes quick contact sheets. gallery.py uses `meta.gallery` from each demo file.

### Known gaps
- The sliced-glass big star (002–005, 010) is not ported.
- Echo copies and the shatter are simplified, as they were in the kit.
- The full-frame sample clips (c014/c015/c016) are coarse inpaints from the kit and show smears. Use clean source footage for real videos.
