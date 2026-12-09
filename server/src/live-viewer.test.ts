import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMediaMapForBrowser,
  renderEmbedHtml,
  renderLiveViewerHtml,
} from './live-viewer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe('live-viewer — audio controls, embed bridge, and media mapping', () => {
  it('renders live viewer HTML with mute button, autoplay iframe, host audio, Space shortcut, and direct __video playback', async () => {
    const html = await renderLiveViewerHtml(REPO_ROOT, ['sample', 'tajruba'], 'sample', 'sham-riyada');

    expect(html).toContain('id="muteBtn"');
    expect(html).toContain('id="videoAudioBtn"');
    expect(html).toContain('id="audioStatus"');
    expect(html).toContain('id="hostAudio"');
    expect(html).toContain('id="audioNotice"');
    expect(html).toContain('aria-label="كتم الصوت"');
    expect(html).toContain('allow="autoplay"');
    expect(html).toContain("event.code !== 'Space'");
    expect(html).toContain('frame.contentWindow.__video');
    expect(html).toContain('api.setExternalAudio');
    expect(html).toContain('api.setMixVideoAudio');
    expect(html).toContain('api.setMuted(state.muted)');
    expect(html).toContain('api.play()');
    expect(html).toContain('api.pause()');
  });

  it('generates syntactically valid inline JavaScript in renderLiveViewerHtml and renderEmbedHtml', async () => {
    const liveHtml = await renderLiveViewerHtml(REPO_ROOT, ['sample', 'tajruba'], 'sample', 'sham-riyada');
    const liveScripts = [...liveHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
    expect(liveScripts.length).toBeGreaterThanOrEqual(1);
    for (const body of liveScripts) {
      expect(() => new Function(body)).not.toThrow();
    }

    const sample = JSON.parse(
      await fsp.readFile(path.join(REPO_ROOT, 'content', 'sample.json'), 'utf8'),
    ) as Record<string, unknown>;
    const embedHtml = await renderEmbedHtml(REPO_ROOT, 'sample', sample, 'sham-riyada');
    const embedScripts = [...embedHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
    expect(embedScripts.length).toBeGreaterThanOrEqual(1);
    for (const body of embedScripts) {
      expect(() => new Function(body)).not.toThrow();
    }
  });

  it('renders embed HTML with setMuted and setExternalAudio postMessage support', async () => {
    const sample = JSON.parse(
      await fsp.readFile(path.join(REPO_ROOT, 'content', 'sample.json'), 'utf8'),
    ) as Record<string, unknown>;
    const html = await renderEmbedHtml(REPO_ROOT, 'sample', sample, 'sham-riyada');

    expect(html).toContain("msg.type === 'setMuted'");
    expect(html).toContain('window.__video.setMuted');
    expect(html).toContain('window.__video.isMuted');
    expect(html).toContain("msg.type === 'setExternalAudio'");
    expect(html).toContain('window.__video.setExternalAudio');
  });

  it('maps media.*.audio and meta.audio in buildMediaMapForBrowser', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sham-audio-map-'));
    tempDirs.push(root);
    await fsp.mkdir(path.join(root, 'media'), { recursive: true });
    await fsp.writeFile(path.join(root, 'media', 'voice.m4a'), 'fake-audio');
    await fsp.writeFile(path.join(root, 'media', 'meta-track.m4a'), 'fake-meta-audio');

    const mapped = buildMediaMapForBrowser(root, {
      meta: { audio: 'media/meta-track.m4a', audioOffset: 1.25 },
      media: {
        voice: { src: 'media/voice.m4a', audio: true, audioOffset: 0.5 },
      },
    });

    expect(mapped.voice).toMatchObject({
      url: '/assets/media/voice.m4a',
      audio: true,
      audioOffset: 0.5,
    });
    expect(mapped.__meta_audio).toMatchObject({
      url: '/assets/media/meta-track.m4a',
      audio: true,
      audioOffset: 1.25,
    });
  });
});

interface MockMediaEl {
  tagName: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  muted: boolean;
  volume: number;
  paused: boolean;
  seeking: boolean;
  preload: string;
  playsInline: boolean;
  src: string;
  currentTime: number;
  duration: number;
  readyState: number;
  playCalls: number;
  pauseCalls: number;
  play: () => Promise<void>;
  pause: () => void;
  load: () => void;
  remove: () => void;
  removeAttribute: (k: string) => void;
  appendChild: (c: unknown) => unknown;
  addEventListener: (ev: string, fn: () => void) => void;
  _listeners: Record<string, Array<() => void>>;
}

function createEngineHarness(search = '', playRejectError?: Error) {
  const createdElements: MockMediaEl[] = [];
  const tickerFns: Array<() => void> = [];

  const makeEl = (tag: string): MockMediaEl => {
    const listeners: Record<string, Array<() => void>> = {};
    let curTime = 0;
    const el: MockMediaEl = {
      tagName: tag.toUpperCase(),
      className: '',
      style: { cssText: '' },
      dataset: {},
      muted: false,
      volume: 1,
      paused: true,
      seeking: false,
      preload: '',
      playsInline: false,
      src: '',
      get currentTime() {
        return curTime;
      },
      set currentTime(val: number) {
        curTime = val;
        const fns = (listeners.seeked || []).splice(0);
        fns.forEach((fn) => fn());
      },
      duration: 30,
      readyState: 4,
      playCalls: 0,
      pauseCalls: 0,
      _listeners: listeners,
      play() {
        el.playCalls += 1;
        if (playRejectError) {
          return Promise.reject(playRejectError);
        }
        el.paused = false;
        return Promise.resolve();
      },
      pause() {
        el.pauseCalls += 1;
        el.paused = true;
      },
      load() {},
      remove() {},
      removeAttribute(k: string) {
        if (k === 'src') el.src = '';
      },
      appendChild(c: unknown) {
        return c;
      },
      addEventListener(ev: string, fn: () => void) {
        (listeners[ev] ||= []).push(fn);
      },
    };
    createdElements.push(el);
    return el;
  };

  const body = {
    appendChild: (c: unknown) => c,
    classList: { add: vi.fn(), remove: vi.fn() },
  };

  const sandbox: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    performance: { now: () => 1000 },
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    addEventListener: vi.fn(),
    location: { search, protocol: 'http:' },
    document: {
      body,
      activeElement: null,
      fonts: { ready: Promise.resolve() },
      createElement: (tag: string) => makeEl(tag),
      createElementNS: (_ns: string, tag: string) => makeEl(tag),
      getElementById: () => null,
    },
    gsap: {
      parseEase: () => (p: number) => p,
      timeline: () => ({ seek: vi.fn(), set: vi.fn(), kill: vi.fn() }),
      ticker: { add: (fn: () => void) => tickerFns.push(fn) },
    },
  };
  sandbox.window = sandbox;

  const coreSrc = fs.readFileSync(path.join(REPO_ROOT, 'engine', 'core.js'), 'utf8');
  vm.runInNewContext(coreSrc, sandbox, { filename: 'engine/core.js' });

  const Engine = sandbox.Engine as {
    H: { video: (host: unknown, id: string, from: number, to: number, offset?: number, o?: Record<string, unknown>) => unknown };
    layouts: Record<string, unknown>;
    load: (content: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<void>;
    seek: (t: number) => Promise<void>;
    setMuted: (m: boolean) => void;
    isMuted: () => boolean;
  };

  Engine.layouts = {
    buildStage: vi.fn(),
    buildScene: vi.fn((sc: Record<string, unknown>) => {
      if (sc.footage && typeof sc.footage === 'object') {
        const f = sc.footage as { media: string; offset?: number; muted?: boolean };
        Engine.H.video(body, f.media, Number(sc.from ?? 0), Number(sc.to ?? 10), f.offset ?? 0, f);
      }
    }),
    finish: vi.fn(),
    showAll: vi.fn(),
    reset: vi.fn(),
  };

  return { sandbox, Engine, createdElements, tickerFns };
}

describe('engine/core.js — interactive audio playback, mute API, and export determinism', () => {
  it('plays, seeks, pauses, and mutes primary audio track cleanly', async () => {
    const { sandbox, Engine, createdElements } = createEngineHarness('');
    await Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: { voice: { src: 'media/voice.m4a', audio: true, audioOffset: 1 } },
        scenes: [{ id: 'sc_0', from: 0, to: 10, items: [] }],
      },
      {
        media: { voice: { url: '/assets/media/voice.m4a', audio: true, audioOffset: 1 } },
      },
    );

    const api = sandbox.__video as {
      play: () => void;
      pause: () => void;
      seek: (t: number) => Promise<void>;
      setMuted: (m: boolean) => void;
      isMuted: () => boolean;
      audio: Array<{ id: string; url: string; offset: number }>;
    };

    const audioEl = createdElements.find((el) => el.tagName === 'AUDIO')!;
    expect(audioEl).toBeDefined();
    expect(audioEl.src).toBe('/assets/media/voice.m4a');

    await api.seek(2.5);
    expect(audioEl.currentTime).toBeCloseTo(3.5, 2);

    api.play();
    expect(audioEl.playCalls).toBe(1);
    expect(audioEl.paused).toBe(false);
    expect(audioEl.muted).toBe(false);

    api.setMuted(true);
    expect(api.isMuted()).toBe(true);
    expect(audioEl.muted).toBe(true);

    api.setMuted(false);
    expect(api.isMuted()).toBe(false);
    expect(audioEl.muted).toBe(false);

    api.pause();
    expect(audioEl.paused).toBe(true);
    expect(audioEl.pauseCalls).toBeGreaterThanOrEqual(1);
  });

  it('unmutes active video footage during play when no primary audio track exists, and keeps it muted when primary audio exists', async () => {
    const h1 = createEngineHarness('');
    await h1.Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: { clip: { src: 'media/clip.mp4' } },
        scenes: [{ id: 'sc_0', from: 0, to: 10, footage: { media: 'clip', offset: 0 }, items: [] }],
      },
      { media: { clip: { url: '/assets/media/clip.mp4' } } },
    );
    const vid1 = h1.createdElements.find((el) => el.tagName === 'VIDEO')!;
    const api1 = h1.sandbox.__video as { play: () => void; pause: () => void; setMuted: (m: boolean) => void };
    expect(vid1.muted).toBe(true);
    api1.play();
    expect(vid1.muted).toBe(false);
    api1.setMuted(true);
    expect(vid1.muted).toBe(true);
    api1.pause();
    expect(vid1.muted).toBe(true);

    const h2 = createEngineHarness('');
    await h2.Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: {
          voice: { src: 'media/voice.m4a', audio: true },
          clip: { src: 'media/clip.mp4' },
        },
        scenes: [{ id: 'sc_0', from: 0, to: 10, footage: { media: 'clip', offset: 0 }, items: [] }],
      },
      {
        media: {
          voice: { url: '/assets/media/voice.m4a', audio: true },
          clip: { url: '/assets/media/clip.mp4' },
        },
      },
    );
    const vid2 = h2.createdElements.find((el) => el.tagName === 'VIDEO')!;
    const api2 = h2.sandbox.__video as { play: () => void };
    api2.play();
    expect(vid2.muted).toBe(true);
  });

  it('handles NotAllowedError gracefully without throwing unhandled rejections', async () => {
    const err = new Error('Autoplay blocked');
    err.name = 'NotAllowedError';
    const { sandbox, Engine, createdElements } = createEngineHarness('', err);
    await Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: { voice: { src: 'media/voice.m4a', audio: true } },
        scenes: [{ id: 'sc_0', from: 0, to: 10, items: [] }],
      },
      { media: { voice: { url: '/assets/media/voice.m4a', audio: true } } },
    );
    const api = sandbox.__video as { play: () => void };
    const audioEl = createdElements.find((el) => el.tagName === 'AUDIO')!;
    expect(() => api.play()).not.toThrow();
    expect(audioEl.playCalls).toBe(1);
    await Promise.resolve();
  });

  it('keeps seek(t) deterministic and skips audio playback in export mode (?export=1)', async () => {
    const { sandbox, Engine, createdElements } = createEngineHarness('?export=1');
    await Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: { voice: { src: 'media/voice.m4a', audio: true } },
        scenes: [{ id: 'sc_0', from: 0, to: 10, items: [] }],
      },
      { media: { voice: { url: '/assets/media/voice.m4a', audio: true } } },
    );

    const api = sandbox.__video as {
      play: () => void;
      seek: (t: number) => Promise<void>;
      audio: Array<{ id: string; url: string; offset: number }>;
    };

    expect(api.audio).toHaveLength(1);
    expect(createdElements.find((el) => el.tagName === 'AUDIO')).toBeUndefined();
    await expect(api.seek(4)).resolves.toBeUndefined();
    expect(() => api.play()).not.toThrow();
  });

  it('normalizes relative HTTP media paths (including Arabic filenames) when Engine.load is called without opts.media', async () => {
    const { Engine, createdElements } = createEngineHarness('');
    await Engine.load({
      meta: { duration: 10, fps: 30 },
      media: { voice: { src: 'media/تجربة.m4a', audio: true } },
      scenes: [{ id: 'sc_0', from: 0, to: 10, items: [] }],
    });

    const audioEl = createdElements.find((el) => el.tagName === 'AUDIO')!;
    expect(audioEl).toBeDefined();
    expect(audioEl.src).toBe(`/assets/media/${encodeURIComponent('تجربة.m4a')}`);
    expect(audioEl.volume).toBe(1);
  });

  it('resumes audio on canplay when readyState < 2 at play(), and suppresses engine audio when setExternalAudio(true)', async () => {
    const { sandbox, Engine, createdElements } = createEngineHarness('');
    await Engine.load({
      meta: { duration: 10, fps: 30 },
      media: { voice: { src: 'media/sample/audio_000_001.m4a', audio: true } },
      scenes: [{ id: 'sc_0', from: 0, to: 10, items: [] }],
    });

    const api = sandbox.__video as {
      play: () => void;
      pause: () => void;
      setExternalAudio: (enabled: boolean) => void;
      isExternalAudio: () => boolean;
    };
    const audioEl = createdElements.find((el) => el.tagName === 'AUDIO')!;

    // Simulate audio not yet buffered when play() is clicked
    audioEl.readyState = 0;
    api.play();
    expect(audioEl.playCalls).toBe(1);

    // Simulate element paused waiting for buffer, then canplay fires
    audioEl.paused = true;
    audioEl.readyState = 3;
    (audioEl._listeners.canplay || []).forEach((fn) => fn());
    expect(audioEl.playCalls).toBeGreaterThanOrEqual(2);
    expect(audioEl.paused).toBe(false);

    // Enabling external host audio mutes & pauses iframe audio to prevent echo
    api.setExternalAudio(true);
    expect(api.isExternalAudio()).toBe(true);
    expect(audioEl.muted).toBe(true);
    expect(audioEl.paused).toBe(true);
  });

  it('unmutes active video footage when setMixVideoAudio(true) is enabled alongside primary audio', async () => {
    const h = createEngineHarness('');
    await h.Engine.load(
      {
        meta: { duration: 10, fps: 30 },
        media: {
          voice: { src: 'media/voice.m4a', audio: true },
          clip: { src: 'media/clip.mp4' },
        },
        scenes: [{ id: 'sc_0', from: 0, to: 10, footage: { media: 'clip', offset: 0 }, items: [] }],
      },
      {
        media: {
          voice: { url: '/assets/media/voice.m4a', audio: true },
          clip: { url: '/assets/media/clip.mp4' },
        },
      },
    );

    const vid = h.createdElements.find((el) => el.tagName === 'VIDEO')!;
    const api = h.sandbox.__video as {
      play: () => void;
      setMixVideoAudio: (enabled: boolean) => void;
      isMixVideoAudio: () => boolean;
    };

    api.play();
    expect(api.isMixVideoAudio()).toBe(false);
    expect(vid.muted).toBe(true);

    api.setMixVideoAudio(true);
    expect(api.isMixVideoAudio()).toBe(true);
    expect(vid.muted).toBe(false);

    api.setMixVideoAudio(false);
    expect(vid.muted).toBe(true);
  });
});
