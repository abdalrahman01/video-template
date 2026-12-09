import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { resolveSafePath } from './paths.js';

interface FontFaceSpec {
  family: string;
  weight: string | number;
  file: string;
  unicodeRange?: string;
  sizeAdjust?: number;
}

interface ThemeJson {
  name: string;
  label?: string;
  colors: Record<string, string>;
  fonts: {
    faces?: string;
    display?: { family?: string; file?: string; files?: Record<string, string>; sizeAdjust?: number };
    body?: { family?: string; file?: string; files?: Record<string, string>; sizeAdjust?: number };
    verse?: { family?: string; file?: string; files?: Record<string, string>; sizeAdjust?: number };
    kufi?: { family?: string; file?: string; files?: Record<string, string>; sizeAdjust?: number };
  };
  logos?: Record<string, string>;
  decor?: Record<string, unknown>;
  layouts?: Record<string, unknown>;
}

const SAFE_THEME_NAME = /^[a-z0-9_-]+$/i;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeJsonScript(value: unknown): string {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}

export async function loadThemeForBrowser(
  projectRoot: string,
  themeName: string,
): Promise<{
  themeName: string;
  themePayload: Record<string, unknown>;
  fontCss: string;
  rootVarsCss: string;
}> {
  const safeName = SAFE_THEME_NAME.test(themeName) ? themeName : 'sham-riyada';
  const themeDir = resolveSafePath(projectRoot, 'themes', safeName);
  const rawTheme = await fsp.readFile(resolveSafePath(themeDir, 'theme.json'), 'utf8');
  const theme = JSON.parse(rawTheme) as ThemeJson;

  const fontCssLines: string[] = [];
  const fams: Record<string, string> = {};

  if (theme.fonts?.faces) {
    const facesPath = resolveSafePath(themeDir, theme.fonts.faces);
    const facesDirRel = path.dirname(theme.fonts.faces).replace(/\\/g, '/');
    const faces = JSON.parse(await fsp.readFile(facesPath, 'utf8')) as FontFaceSpec[];
    for (const f of faces) {
      const fileBase = path.basename(f.file);
      const url = `/assets/themes/${encodeURIComponent(safeName)}/${facesDirRel}/${encodeURIComponent(fileBase)}`;
      const ur = f.unicodeRange ? ` unicode-range:${f.unicodeRange};` : '';
      const adj = f.sizeAdjust ? ` size-adjust:${f.sizeAdjust}%;` : '';
      fontCssLines.push(
        `@font-face{font-family:'${f.family}';font-weight:${f.weight};font-style:normal;font-display:block;${adj}${ur}src:url('${url}') format('woff2')}`,
      );
    }
  }

  for (const role of ['display', 'body', 'verse', 'kufi'] as const) {
    const spec = theme.fonts?.[role];
    if (!spec) {
      fams[role] = fams.body ?? 'sans-serif';
      continue;
    }
    if (spec.family) {
      fams[role] = spec.family;
    } else {
      fams[role] = `F-${role}`;
    }
  }

  const logos: Record<string, string> = { ...(theme.logos ?? {}) };
  for (const [key, val] of Object.entries(logos)) {
    if (typeof val === 'string' && /\.(svg|png|jpe?g)$/i.test(val)) {
      const logoFile = resolveSafePath(themeDir, val);
      if (fs.existsSync(logoFile)) {
        logos[`${key}Uri`] = `/assets/themes/${encodeURIComponent(safeName)}/${val.replace(/\\/g, '/')}`;
      }
    }
  }

  const decor: Record<string, unknown> = { ...(theme.decor ?? {}) };
  if (typeof decor.pattern === 'string' && decor.pattern !== 'grid') {
    const patFile = resolveSafePath(themeDir, decor.pattern);
    if (fs.existsSync(patFile)) {
      decor.patternUri = `/assets/themes/${encodeURIComponent(safeName)}/${decor.pattern.replace(/\\/g, '/')}`;
    }
  }

  const colorVars = Object.entries(theme.colors ?? {})
    .map(([k, v]) => `--c-${k}:${v}`)
    .join(';');
  const fontVars = Object.entries(fams)
    .map(([r, fam]) => `--f-${r}:'${fam}',sans-serif`)
    .join(';');

  const themePayload: Record<string, unknown> = {
    name: theme.name,
    colors: theme.colors,
    logos,
    decor,
    ...(theme.layouts ? { layouts: theme.layouts } : {}),
  };

  return {
    themeName: safeName,
    themePayload,
    fontCss: fontCssLines.join('\n'),
    rootVarsCss: `:root{${colorVars};${fontVars}}`,
  };
}

export function buildMediaMapForBrowser(
  projectRoot: string,
  content: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  const mediaOut: Record<string, Record<string, unknown>> = {};
  const rawMedia = (content.media ?? {}) as Record<string, unknown>;

  for (const [mid, entry] of Object.entries(rawMedia)) {
    const spec = typeof entry === 'string' ? { src: entry } : ((entry ?? {}) as Record<string, unknown>);
    const src = typeof spec.src === 'string' ? spec.src : '';
    const label = (typeof spec.label === 'string' && spec.label) || path.basename(src) || mid;
    let missing = true;
    let url = src;

    if (src) {
      try {
        const resolved = resolveSafePath(projectRoot, src);
        if (fs.existsSync(resolved)) {
          missing = false;
          const rel = path.relative(projectRoot, resolved).split(path.sep).map(encodeURIComponent).join('/');
          url = `/assets/${rel}`;
        }
      } catch {
        missing = true;
      }
    }

    const mapped: Record<string, unknown> = {
      url,
      label: missing ? `${label} (missing)` : label,
    };
    if (missing) mapped.missing = true;
    if (spec.audio) {
      mapped.audio = true;
      mapped.audioOffset = typeof spec.audioOffset === 'number' ? spec.audioOffset : 0;
    }
    mediaOut[mid] = mapped;
  }

  const meta = (content.meta ?? {}) as Record<string, unknown>;
  if (typeof meta.audio === 'string' && meta.audio.trim() && !mediaOut[meta.audio]) {
    const src = meta.audio.trim();
    const label = path.basename(src) || src;
    let missing = true;
    let url = src;
    try {
      const resolved = resolveSafePath(projectRoot, src);
      if (fs.existsSync(resolved)) {
        missing = false;
        const rel = path.relative(projectRoot, resolved).split(path.sep).map(encodeURIComponent).join('/');
        url = `/assets/${rel}`;
      }
    } catch {
      missing = true;
    }
    const mapped: Record<string, unknown> = {
      url,
      label: missing ? `${label} (missing)` : label,
      audio: true,
      audioOffset: typeof meta.audioOffset === 'number' ? meta.audioOffset : 0,
    };
    if (missing) mapped.missing = true;
    mediaOut.__meta_audio = mapped;
  }

  return mediaOut;
}

export async function renderEmbedHtml(
  projectRoot: string,
  clip: string,
  content: Record<string, unknown>,
  requestedTheme?: string,
): Promise<string> {
  const meta = (content.meta ?? {}) as Record<string, unknown>;
  const themeName =
    requestedTheme || (typeof meta.theme === 'string' && meta.theme) || 'sham-riyada';
  const themeData = await loadThemeForBrowser(projectRoot, themeName);
  const mediaMap = buildMediaMapForBrowser(projectRoot, content);

  const componentsDir = resolveSafePath(projectRoot, 'components');
  const compFiles = (await fsp.readdir(componentsDir))
    .filter((f) => f.endsWith('.js'))
    .sort();
  const compScripts = compFiles
    .map((f) => `<script src="/assets/components/${encodeURIComponent(f)}"></script>`)
    .join('\n');

  const title = typeof meta.title === 'string' ? meta.title : clip;

  return `<!DOCTYPE html>
<html lang="ar">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} — Embed</title>
  <style>
${themeData.fontCss}
${themeData.rootVarsCss}
body.embed-mode #ui { display: none !important; }
  </style>
</head>
<body class="embed-mode">
  <div id="viewport"></div>
  <div id="ui"></div>
  <script src="/assets/vendor/gsap.min.js"></script>
  <script src="/assets/engine/core.js"></script>
  <script src="/assets/engine/layouts.js"></script>
  ${compScripts}
  <script>
  (function () {
    const INITIAL_CONTENT = ${safeJsonScript(content)};
    const INITIAL_THEME = ${safeJsonScript(themeData.themePayload)};
    const INITIAL_MEDIA = ${safeJsonScript(mediaMap)};

    function notifyParent(type, payload) {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: 'video-engine-embed', type, ...payload }, window.location.origin);
      }
    }

    let lastTickSent = -1;
    let lastTickAt = 0;
    gsap.ticker.add(() => {
      const now = performance.now();
      const curT = Engine.t || 0;
      if (Math.abs(curT - lastTickSent) > 0.015 && now - lastTickAt >= 50) {
        lastTickSent = curT;
        lastTickAt = now;
        notifyParent('tick', { time: curT, duration: Engine.duration });
      }
    });

    Engine.boot(INITIAL_CONTENT, INITIAL_THEME, INITIAL_MEDIA).then(() => {
      notifyParent('ready', {
        duration: Engine.duration,
        aspect: Engine.aspect,
        stage: { width: Engine.stageW, height: Engine.stageH },
        time: Engine.t || 0
      });
    });

    window.addEventListener('message', async (event) => {
      if (event.origin !== window.location.origin) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.target !== 'video-engine-embed') return;
      const reqId = msg.reqId;
      try {
        if (msg.type === 'load') {
          await Engine.load(msg.content, {
            preserveTime: msg.preserveTime !== false,
            seekTo: msg.seekTo,
            media: msg.media
          });
          notifyParent('loaded', {
            reqId,
            duration: Engine.duration,
            aspect: Engine.aspect,
            stage: { width: Engine.stageW, height: Engine.stageH },
            time: Engine.t || 0
          });
        } else if (msg.type === 'applyPatch') {
          const updated = await Engine.applyPatch(msg.ops || []);
          notifyParent('patched', {
            reqId,
            duration: Engine.duration,
            time: Engine.t || 0,
            sceneCount: (updated.scenes || []).length
          });
        } else if (msg.type === 'seek') {
          await Engine.seek(msg.t);
          notifyParent('seeked', { reqId, time: Engine.t || 0 });
        } else if (msg.type === 'play') {
          window.__video && window.__video.play();
          notifyParent('playing', { reqId, time: Engine.t || 0 });
        } else if (msg.type === 'pause') {
          window.__video && window.__video.pause();
          notifyParent('paused', { reqId, time: Engine.t || 0 });
        } else if (msg.type === 'setMuted') {
          if (window.__video && typeof window.__video.setMuted === 'function') {
            window.__video.setMuted(!!msg.muted);
          }
          notifyParent('muted', {
            reqId,
            muted: window.__video && typeof window.__video.isMuted === 'function' ? window.__video.isMuted() : !!msg.muted
          });
        } else if (msg.type === 'setExternalAudio') {
          if (window.__video && typeof window.__video.setExternalAudio === 'function') {
            window.__video.setExternalAudio(!!msg.enabled);
          }
          notifyParent('externalAudio', {
            reqId,
            enabled: window.__video && typeof window.__video.isExternalAudio === 'function' ? window.__video.isExternalAudio() : !!msg.enabled
          });
        } else if (msg.type === 'setMixVideoAudio') {
          if (window.__video && typeof window.__video.setMixVideoAudio === 'function') {
            window.__video.setMixVideoAudio(!!msg.enabled);
          }
          notifyParent('mixVideoAudio', {
            reqId,
            enabled: window.__video && typeof window.__video.isMixVideoAudio === 'function' ? window.__video.isMixVideoAudio() : !!msg.enabled
          });
        } else if (msg.type === 'boundsOf') {
          notifyParent('bounds', { reqId, bounds: Engine.boundsOf(msg.itemId) });
        } else if (msg.type === 'itemsAt') {
          notifyParent('hits', { reqId, hits: Engine.itemsAt(msg.x, msg.y, msg.t) });
        }
      } catch (err) {
        notifyParent('error', { reqId, message: err && err.message ? err.message : String(err) });
      }
    });
  })();
  </script>
</body>
</html>`;
}

export async function renderLiveViewerHtml(
  projectRoot: string,
  clips: string[],
  activeClip: string,
  requestedTheme?: string,
): Promise<string> {
  const themeData = await loadThemeForBrowser(projectRoot, requestedTheme || 'sham-riyada');
  const clipOptions = clips
    .map(
      (c) =>
        `<option value="${escapeHtml(c)}"${c === activeClip ? ' selected' : ''}>${escapeHtml(c)}.json</option>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>العارض الحي — شام الريادة</title>
  <style>
${themeData.fontCss}
${themeData.rootVarsCss}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  height: 100%;
  background: var(--c-bgDark);
  color: var(--c-text);
  font-family: var(--f-body);
}
.app {
  display: grid;
  grid-template-rows: auto auto 1fr auto;
  height: 100vh;
}
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px;
  background: var(--c-bg);
  border-bottom: 1px solid var(--c-primary2);
}
.brand-title {
  font-family: var(--f-display);
  font-size: 18px;
  color: var(--c-accent);
  display: flex;
  align-items: center;
  gap: 10px;
}
.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
select, button {
  font-family: var(--f-body);
  background: var(--c-primaryDeep);
  color: var(--c-text);
  border: 1px solid var(--c-primary2);
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 14px;
  cursor: pointer;
}
button:hover, select:hover {
  border-color: var(--c-accent);
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 13px;
  background: var(--c-panelDark);
  border: 1px solid var(--c-primaryBright);
  color: var(--c-textSoft);
}
.status-pill.error {
  border-color: var(--c-danger);
  color: var(--c-phrasePink);
}
.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c-primaryBright);
}
.status-pill.error .status-dot {
  background: var(--c-danger);
}
.banners {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 18px;
}
.banner {
  display: none;
  margin-top: 8px;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 14px;
  line-height: 1.5;
}
.banner.visible { display: block; }
.banner.conflict {
  background: var(--c-panelDark);
  border: 1px solid var(--c-accent);
  color: var(--c-phraseGold);
}
.banner.validation {
  background: var(--c-panelDark);
  border: 1px solid var(--c-danger);
  color: var(--c-text);
}
.banner ul {
  margin: 6px 0 0;
  padding-inline-start: 20px;
}
.stage-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  min-height: 0;
}
iframe#engineFrame {
  width: 100%;
  height: 100%;
  border: 1px solid var(--c-primary);
  border-radius: 12px;
  background: var(--c-bgDark);
}
.timeline-bar {
  background: var(--c-bg);
  border-top: 1px solid var(--c-primary2);
  padding: 10px 18px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.transport {
  display: flex;
  align-items: center;
  gap: 12px;
}
.transport input[type="range"] {
  flex: 1;
  accent-color: var(--c-accent);
}
.clock {
  font-variant-numeric: tabular-nums;
  min-width: 96px;
  text-align: center;
  color: var(--c-accent);
  font-weight: 600;
}
.audio-status {
  font-size: 12px;
  color: var(--c-textSoft);
  white-space: nowrap;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
}
button.active {
  border-color: var(--c-accent);
  color: var(--c-accent);
}
.scene-strip {
  display: flex;
  gap: 4px;
  height: 28px;
  width: 100%;
  overflow: hidden;
  border-radius: 6px;
  background: var(--c-panelDark);
  padding: 3px;
}
.scene-chip {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  border-radius: 4px;
  padding: 0 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  background: var(--c-primary);
  color: var(--c-textSoft);
  border: 1px solid var(--c-primary2);
  transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
}
.scene-chip.full {
  background: var(--c-primaryDeep);
}
.scene-chip.active {
  border: 2px solid var(--c-accent);
  color: var(--c-accent);
  font-weight: 700;
  box-shadow: inset 0 0 0 1px var(--c-accent);
}
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div class="brand-title">
        <span>العارض الحي</span>
        <span id="revBadge" style="font-size:12px;color:var(--c-textSoft)"></span>
      </div>
      <div class="controls">
        <label>
          المقطع:
          <select id="clipSelect">${clipOptions}</select>
        </label>
        <label>
          الهوية:
          <select id="themeSelect">
            <option value="sham-riyada"${themeData.themeName === 'sham-riyada' ? ' selected' : ''}>شام الريادة</option>
            <option value="ababil"${themeData.themeName === 'ababil' ? ' selected' : ''}>أبابيل</option>
          </select>
        </label>
        <span id="statusPill" class="status-pill">
          <span class="status-dot"></span>
          <span id="statusText">جارٍ الاتصال...</span>
        </span>
      </div>
    </header>

    <div class="banners">
      <div id="conflictBanner" class="banner conflict"></div>
      <div id="validationBanner" class="banner validation"></div>
      <div id="audioNotice" class="banner conflict" role="status" aria-live="polite"></div>
    </div>

    <audio id="hostAudio" preload="auto" aria-hidden="true"></audio>

    <main class="stage-wrap">
      <iframe id="engineFrame" allow="autoplay" src="/embed/${encodeURIComponent(activeClip)}?theme=${encodeURIComponent(themeData.themeName)}" title="مسرح المعاينة الحية"></iframe>
    </main>

    <section class="timeline-bar">
      <div class="transport">
        <button id="playBtn" type="button">▶ تشغيل</button>
        <button id="muteBtn" type="button" aria-label="كتم الصوت" aria-pressed="false" title="كتم الصوت">🔊</button>
        <button id="videoAudioBtn" type="button" style="display:none" aria-label="صوت الفيديو" aria-pressed="false" title="دمج صوت مقاطع الفيديو مع الصوت الرئيسي">🎬 صوت الفيديو</button>
        <span id="audioStatus" class="audio-status"></span>
        <input id="scrub" type="range" min="0" max="10" step="0.01" value="0">
        <span id="clock" class="clock">0.00s / 0.00s</span>
      </div>
      <div id="sceneStrip" class="scene-strip"></div>
    </section>
  </div>

  <script>
  (function () {
    const state = {
      clip: ${safeJsonScript(activeClip)},
      theme: ${safeJsonScript(themeData.themeName)},
      revision: 0,
      duration: 10,
      t: 0,
      playing: false,
      muted: false,
      mixVideoAudio: false,
      hasVideoFootage: false,
      loadedAudioUrl: '',
      ws: null,
      content: null,
      audioTrack: null,
      pendingAudioSeek: null
    };

    const frame = document.getElementById('engineFrame');
    const clipSelect = document.getElementById('clipSelect');
    const themeSelect = document.getElementById('themeSelect');
    const statusPill = document.getElementById('statusPill');
    const statusText = document.getElementById('statusText');
    const revBadge = document.getElementById('revBadge');
    const conflictBanner = document.getElementById('conflictBanner');
    const validationBanner = document.getElementById('validationBanner');
    const audioNotice = document.getElementById('audioNotice');
    const hostAudio = document.getElementById('hostAudio');
    const playBtn = document.getElementById('playBtn');
    const muteBtn = document.getElementById('muteBtn');
    const videoAudioBtn = document.getElementById('videoAudioBtn');
    const audioStatus = document.getElementById('audioStatus');
    const scrub = document.getElementById('scrub');
    const clock = document.getElementById('clock');
    const sceneStrip = document.getElementById('sceneStrip');

    function encodeSegment(seg) {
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
      if (/^(?:\\/|https?:\\/\\/|data:|blob:)/i.test(trimmed)) return trimmed;
      const clean = trimmed.replace(/^\\.\\/+/, '').replace(/\\\\/g, '/');
      return '/assets/' + clean.split('/').filter(Boolean).map(encodeSegment).join('/');
    }

    function resolvePrimaryAudioTrack(content) {
      if (!content || typeof content !== 'object') return null;
      const media = content.media || {};
      for (const [id, entry] of Object.entries(media)) {
        if (!entry || typeof entry !== 'object' || !entry.audio) continue;
        const src = typeof entry.src === 'string' ? entry.src.trim() : '';
        if (!src) continue;
        return {
          id,
          url: toAssetUrl(src),
          offset: Number.isFinite(Number(entry.audioOffset)) ? Math.max(0, Number(entry.audioOffset)) : 0,
          label: (typeof entry.label === 'string' && entry.label) || id
        };
      }
      const meta = content.meta || {};
      const metaAudio = meta.audio;
      if (metaAudio) {
        const raw = typeof metaAudio === 'string' ? metaAudio.trim() : (metaAudio.id || metaAudio.src || '');
        const metaOffset = (typeof metaAudio === 'object' && metaAudio.offset != null) ? metaAudio.offset : (meta.audioOffset || 0);
        if (raw) {
          const mediaEntry = media[raw];
          const src = mediaEntry ? (typeof mediaEntry === 'string' ? mediaEntry : (mediaEntry.src || '')) : raw;
          if (src) {
            return {
              id: raw,
              url: toAssetUrl(src),
              offset: Number.isFinite(Number(metaOffset)) ? Math.max(0, Number(metaOffset)) : 0,
              label: (mediaEntry && typeof mediaEntry === 'object' && mediaEntry.label) || raw
            };
          }
        }
      }
      return null;
    }

    function hasVideoFootageInContent(content) {
      const scenes = (content && Array.isArray(content.scenes)) ? content.scenes : [];
      return scenes.some((sc) => {
        if (!sc || !sc.footage) return false;
        return Array.isArray(sc.footage) ? sc.footage.length > 0 : true;
      });
    }

    function updateAudioStatusUi() {
      if (videoAudioBtn) {
        const showMix = Boolean(state.audioTrack && state.hasVideoFootage);
        videoAudioBtn.style.display = showMix ? '' : 'none';
        videoAudioBtn.setAttribute('aria-pressed', String(state.mixVideoAudio));
        videoAudioBtn.classList.toggle('active', !!state.mixVideoAudio);
      }
      if (audioStatus) {
        if (state.muted) {
          audioStatus.textContent = 'مكتوم';
          audioStatus.title = 'الصوت مكتوم';
        } else if (state.audioTrack) {
          const suffix = state.mixVideoAudio && state.hasVideoFootage ? ' + فيديو' : '';
          audioStatus.textContent = '🎵 ' + state.audioTrack.label + suffix;
          audioStatus.title = 'مسار الصوت: ' + state.audioTrack.label;
        } else if (state.hasVideoFootage) {
          audioStatus.textContent = '🎵 صوت الفيديو';
          audioStatus.title = 'صوت مقاطع الفيديو مفعّل';
        } else {
          audioStatus.textContent = 'بدون مسار صوتي';
          audioStatus.title = 'لا يوجد مسار صوتي في هذا المقطع';
        }
      }
    }

    function showAudioNotice(message) {
      if (!audioNotice) return;
      if (!message) {
        audioNotice.classList.remove('visible');
        audioNotice.textContent = '';
        return;
      }
      audioNotice.textContent = message;
      audioNotice.classList.add('visible');
    }

    function setExternalAudioMode(enabled) {
      const api = getFrameApi();
      if (api && typeof api.setExternalAudio === 'function') {
        api.setExternalAudio(!!enabled);
      } else {
        sendToFrame({ type: 'setExternalAudio', enabled: !!enabled });
      }
    }

    function setMixVideoAudioMode(enabled) {
      state.mixVideoAudio = !!enabled;
      const api = getFrameApi();
      if (api && typeof api.setMixVideoAudio === 'function') {
        api.setMixVideoAudio(state.mixVideoAudio);
      } else {
        sendToFrame({ type: 'setMixVideoAudio', enabled: state.mixVideoAudio });
      }
      updateAudioStatusUi();
    }

    function seekHostAudio(t, onlyIfDrifted) {
      if (!hostAudio || !state.audioTrack) return;
      const target = Math.max(0, (state.audioTrack.offset || 0) + Math.max(0, Number(t) || 0));
      const threshold = onlyIfDrifted ? 0.35 : 0.02;
      if (hostAudio.readyState >= 1) {
        const hasDur = Number.isFinite(hostAudio.duration) && hostAudio.duration > 0;
        const clamped = hasDur ? Math.min(target, Math.max(0, hostAudio.duration - 0.02)) : target;
        try {
          if (Math.abs((hostAudio.currentTime || 0) - clamped) > threshold) {
            hostAudio.currentTime = clamped;
          }
        } catch {}
        state.pendingAudioSeek = null;
      } else {
        state.pendingAudioSeek = target;
      }
    }

    function playHostAudio() {
      if (!hostAudio || !state.audioTrack) return;
      hostAudio.volume = 1;
      hostAudio.muted = !!state.muted;
      const startAt = state.t >= state.duration - 0.01 ? 0 : state.t;
      const target = Math.max(0, (state.audioTrack.offset || 0) + startAt);
      const hasDur = Number.isFinite(hostAudio.duration) && hostAudio.duration > 0;
      if (hasDur && target >= hostAudio.duration - 0.03) return;
      if (!hostAudio.paused) {
        seekHostAudio(startAt, true);
        return;
      }
      seekHostAudio(startAt, false);
      try {
        const p = hostAudio.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            if (err && err.name === 'AbortError') return;
            if (err && err.name === 'NotAllowedError') {
              showAudioNotice('تعذّر تشغيل الصوت تلقائياً — اضغط على زر التشغيل مجدداً لتفعيل الصوت.');
            } else {
              showAudioNotice('تعذّر تشغيل ملف الصوت — تأكد من وجود الملف وصلاحيته.');
            }
          });
        }
      } catch {
        showAudioNotice('تعذّر تشغيل ملف الصوت.');
      }
    }

    function syncHostAudioSource(content) {
      const nextTrack = resolvePrimaryAudioTrack(content);
      state.audioTrack = nextTrack;
      state.hasVideoFootage = hasVideoFootageInContent(content);
      setExternalAudioMode(!!nextTrack);
      updateAudioStatusUi();
      if (!hostAudio) return;
      if (!nextTrack) {
        if (state.loadedAudioUrl) {
          state.loadedAudioUrl = '';
          try { hostAudio.pause(); hostAudio.removeAttribute('src'); hostAudio.load(); } catch {}
        }
        showAudioNotice('');
        return;
      }
      hostAudio.volume = 1;
      hostAudio.muted = !!state.muted;
      if (state.loadedAudioUrl !== nextTrack.url) {
        state.loadedAudioUrl = nextTrack.url;
        showAudioNotice('');
        hostAudio.src = nextTrack.url;
        seekHostAudio(state.t, false);
        if (state.playing) {
          playHostAudio();
        }
      }
    }

    if (hostAudio) {
      hostAudio.addEventListener('loadedmetadata', () => {
        if (state.pendingAudioSeek != null) {
          const hasDur = Number.isFinite(hostAudio.duration) && hostAudio.duration > 0;
          const clamped = hasDur ? Math.min(state.pendingAudioSeek, Math.max(0, hostAudio.duration - 0.02)) : state.pendingAudioSeek;
          try { hostAudio.currentTime = clamped; } catch {}
          state.pendingAudioSeek = null;
        }
      });
      const onHostAudioReady = () => {
        showAudioNotice('');
        if (state.playing && state.audioTrack && hostAudio.paused) {
          playHostAudio();
        }
      };
      hostAudio.addEventListener('canplay', onHostAudioReady);
      hostAudio.addEventListener('loadeddata', onHostAudioReady);
      hostAudio.addEventListener('error', () => {
        if (state.audioTrack) {
          showAudioNotice('تعذّر تحميل ملف الصوت — تحقق من وجود الملف في مجلد media.');
        }
      });
    }

    function setStatus(text, isError) {
      statusText.textContent = text;
      statusPill.classList.toggle('error', !!isError);
    }

    function getFrameApi() {
      try {
        return (frame.contentWindow && frame.contentWindow.__video) || null;
      } catch {
        return null;
      }
    }

    function sendToFrame(msg) {
      if (!frame.contentWindow) return;
      frame.contentWindow.postMessage({ target: 'video-engine-embed', ...msg }, window.location.origin);
    }

    function applyMute(nextMuted) {
      state.muted = !!nextMuted;
      if (hostAudio) {
        hostAudio.muted = state.muted;
      }
      if (muteBtn) {
        muteBtn.textContent = state.muted ? '🔇' : '🔊';
        muteBtn.setAttribute('aria-pressed', String(state.muted));
        muteBtn.setAttribute('aria-label', state.muted ? 'إلغاء كتم الصوت' : 'كتم الصوت');
        muteBtn.title = state.muted ? 'إلغاء كتم الصوت' : 'كتم الصوت';
      }
      const api = getFrameApi();
      if (api && typeof api.setMuted === 'function') {
        api.setMuted(state.muted);
      } else {
        sendToFrame({ type: 'setMuted', muted: state.muted });
      }
      if (!state.muted && state.playing && state.audioTrack && hostAudio && hostAudio.paused) {
        playHostAudio();
      }
      updateAudioStatusUi();
    }

    function setPlaying(nextPlaying) {
      state.playing = !!nextPlaying;
      playBtn.textContent = state.playing ? '❚❚ إيقاف' : '▶ تشغيل';
      const api = getFrameApi();
      if (state.playing) {
        showAudioNotice('');
        setExternalAudioMode(!!state.audioTrack);
        setMixVideoAudioMode(state.mixVideoAudio);
        playHostAudio();
        if (api && typeof api.setMuted === 'function') api.setMuted(state.muted);
        if (api && typeof api.play === 'function') {
          api.play();
        } else {
          sendToFrame({ type: 'play' });
        }
      } else {
        if (hostAudio) {
          try { hostAudio.pause(); } catch {}
        }
        if (api && typeof api.pause === 'function') {
          api.pause();
        } else {
          sendToFrame({ type: 'pause' });
        }
      }
    }

    function seekTo(t) {
      updateClock(t);
      seekHostAudio(t, false);
      const api = getFrameApi();
      if (api && typeof api.seek === 'function') {
        api.seek(t);
      } else {
        sendToFrame({ type: 'seek', t });
      }
    }

    function updateActiveScene(t) {
      const chips = sceneStrip.querySelectorAll('.scene-chip');
      let activeIndex = -1;
      chips.forEach((chip, idx) => {
        const from = Number(chip.dataset.from || 0);
        const to = Number(chip.dataset.to || 0);
        if (t >= from - 0.001 && t < to - 0.001) {
          activeIndex = idx;
        }
      });
      if (activeIndex === -1 && chips.length > 0) {
        const lastChip = chips[chips.length - 1];
        const lastFrom = Number(lastChip.dataset.from || 0);
        activeIndex = t >= lastFrom ? chips.length - 1 : 0;
      }
      chips.forEach((chip, idx) => {
        chip.classList.toggle('active', idx === activeIndex);
      });
    }

    function updateClock(t, duration) {
      state.t = t;
      if (typeof duration === 'number' && duration > 0) {
        state.duration = duration;
        scrub.max = String(duration);
      }
      scrub.value = String(t);
      clock.textContent = t.toFixed(2) + 's / ' + state.duration.toFixed(2) + 's';
      updateActiveScene(t);
    }

    function renderSceneStrip(content) {
      sceneStrip.innerHTML = '';
      const scenes = (content && content.scenes) || [];
      const dur = (content && content.meta && content.meta.duration) || state.duration || 1;
      scenes.forEach((sc, idx) => {
        const from = Number(sc.from || 0);
        const to = Number(sc.to != null ? sc.to : dur);
        const span = Math.max(0.1, to - from);
        const el = document.createElement('div');
        el.className = 'scene-chip' + (sc.layout === 'full' ? ' full' : '');
        el.style.flex = String(span);
        el.dataset.from = String(from);
        el.dataset.to = String(to);
        const itemCount = Array.isArray(sc.items) ? sc.items.length : 0;
        el.textContent = (sc.id || ('مشهد ' + (idx + 1))) + ' (' + itemCount + ')';
        el.title = 'من ' + from + 's إلى ' + to + 's';
        el.onclick = () => {
          seekTo(from);
        };
        sceneStrip.appendChild(el);
      });
      updateActiveScene(state.t);
    }

    function showValidationErrors(issues, parseError) {
      if ((!issues || !issues.length) && !parseError) {
        validationBanner.classList.remove('visible');
        validationBanner.innerHTML = '';
        return;
      }
      const itemsHtml = (issues || []).map((it) => '<li><code>' + (it.path || '$') + '</code>: ' + it.message + '</li>').join('');
      validationBanner.innerHTML =
        '<strong>تنبيه: الملف المحفوظ غير صالح — تبقى آخر نسخة صالحة قيد العرض.</strong>' +
        (itemsHtml ? '<ul>' + itemsHtml + '</ul>' : '');
      validationBanner.classList.add('visible');
    }

    function showConflict(message) {
      conflictBanner.textContent = message;
      conflictBanner.classList.add('visible');
      setTimeout(() => conflictBanner.classList.remove('visible'), 6000);
    }

    function connectWs() {
      if (state.ws) {
        try { state.ws.close(); } catch {}
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = proto + '//' + window.location.host + '/ws?clip=' + encodeURIComponent(state.clip);
      const ws = new WebSocket(url);
      state.ws = ws;

      ws.addEventListener('open', () => {
        setStatus('متصل • مزامنة فورية', false);
      });

      ws.addEventListener('close', () => {
        setStatus('انقطع الاتصال — جارٍ إعادة المحاولة...', true);
        setTimeout(() => {
          if (state.ws === ws) connectWs();
        }, 1200);
      });

      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'init') {
          state.revision = msg.revision;
          revBadge.textContent = 'المراجعة #' + msg.revision;
          if (msg.valid && msg.content) {
            state.content = msg.content;
            showValidationErrors([], null);
            renderSceneStrip(msg.content);
            syncHostAudioSource(msg.content);
          } else {
            showValidationErrors(msg.issues, msg.parseError);
          }
        } else if (msg.type === 'external_update' || msg.type === 'patch') {
          state.revision = msg.revision;
          state.content = msg.content;
          revBadge.textContent = 'المراجعة #' + msg.revision;
          showValidationErrors([], null);
          renderSceneStrip(msg.content);
          syncHostAudioSource(msg.content);
          setStatus('تم التحديث لحظياً (مراجعة #' + msg.revision + ')', false);
          if (Array.isArray(msg.ops) && msg.ops.length > 0 && msg.ops.length <= 24) {
            sendToFrame({ type: 'applyPatch', ops: msg.ops });
          } else {
            sendToFrame({ type: 'load', content: msg.content, preserveTime: true, seekTo: state.t });
          }
        } else if (msg.type === 'validation_error') {
          state.revision = msg.revision;
          revBadge.textContent = 'المراجعة #' + msg.revision + ' (خطأ)';
          setStatus('خطأ في الملف — عرض آخر نسخة صالحة', true);
          showValidationErrors(msg.issues, msg.parseError);
        } else if (msg.type === 'conflict') {
          state.revision = msg.currentRevision;
          showConflict(msg.message);
          if (msg.content) {
            state.content = msg.content;
            renderSceneStrip(msg.content);
            syncHostAudioSource(msg.content);
            sendToFrame({ type: 'load', content: msg.content, preserveTime: true, seekTo: state.t });
          }
        }
      });
    }

    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return;
      const msg = event.data;
      if (!msg || msg.source !== 'video-engine-embed') return;
      if (msg.type === 'ready' || msg.type === 'loaded' || msg.type === 'patched' || msg.type === 'tick') {
        updateClock(msg.time || 0, msg.duration);
        if (msg.type === 'ready' || msg.type === 'loaded' || msg.type === 'patched') {
          setExternalAudioMode(!!state.audioTrack);
          setMixVideoAudioMode(state.mixVideoAudio);
          applyMute(state.muted);
          if (state.playing && (msg.type === 'loaded' || msg.type === 'patched')) {
            const api = getFrameApi();
            if (api && typeof api.play === 'function') {
              api.play();
            } else {
              sendToFrame({ type: 'play' });
            }
          }
        }
        if (msg.type === 'tick' && state.playing && state.audioTrack && hostAudio && hostAudio.readyState >= 2 && !hostAudio.seeking) {
          const target = Math.max(0, (state.audioTrack.offset || 0) + (msg.time || 0));
          if (Math.abs((hostAudio.currentTime || 0) - target) > 0.35) {
            try { hostAudio.currentTime = target; } catch {}
          }
        }
        if (msg.type === 'tick' && state.playing && state.duration > 0 && (msg.time || 0) >= state.duration - 0.005) {
          state.playing = false;
          playBtn.textContent = '▶ تشغيل';
          if (hostAudio) { try { hostAudio.pause(); } catch {} }
        }
      } else if (msg.type === 'seeked') {
        updateClock(msg.time || 0);
      }
    });

    playBtn.addEventListener('click', () => {
      setPlaying(!state.playing);
    });

    if (muteBtn) {
      muteBtn.addEventListener('click', () => {
        applyMute(!state.muted);
      });
    }

    if (videoAudioBtn) {
      videoAudioBtn.addEventListener('click', () => {
        setMixVideoAudioMode(!state.mixVideoAudio);
      });
    }

    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Space') return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag)) return;
      event.preventDefault();
      setPlaying(!state.playing);
    });

    scrub.addEventListener('input', () => {
      const t = Number(scrub.value);
      seekTo(t);
    });

    clipSelect.addEventListener('change', () => {
      window.location.href = '/viewer/' + encodeURIComponent(clipSelect.value) + '?theme=' + encodeURIComponent(themeSelect.value);
    });

    themeSelect.addEventListener('change', () => {
      window.location.href = '/viewer/' + encodeURIComponent(clipSelect.value) + '?theme=' + encodeURIComponent(themeSelect.value);
    });

    connectWs();
  })();
  </script>
</body>
</html>`;
}
