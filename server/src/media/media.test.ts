import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContentStore } from '../content-store.js';
import { needsProxy, probeMedia, type MediaMetadata } from './ffprobe.js';
import { MediaProcessor, resolveFfmpegBin } from './processor.js';
import { createMediaRoutes, type MediaRoutesHandler } from './routes.js';

const execFileAsync = promisify(execFile);

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

interface MockResponseResult {
  handled: boolean;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  json<T = unknown>(): T;
}

async function invokeRoute(
  routes: MediaRoutesHandler,
  opts: {
    method: string;
    urlPath: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
  },
): Promise<MockResponseResult> {
  const payload =
    opts.body === undefined
      ? []
      : [Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body, 'utf8')];
  const req = Readable.from(payload) as unknown as IncomingMessage;
  req.method = opts.method;
  req.url = opts.urlPath;
  req.headers = {};
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    req.headers[k.toLowerCase()] = v;
  }

  let statusCode = 200;
  const respHeaders: Record<string, string> = {};
  const chunks: Buffer[] = [];
  let finishedResolve!: () => void;
  const finished = new Promise<void>((resolve) => {
    finishedResolve = resolve;
  });

  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  }) as unknown as ServerResponse;

  res.writeHead = ((
    code: number,
    headersArg?: Record<string, string | number | readonly string[]>,
  ) => {
    statusCode = code;
    if (headersArg && typeof headersArg === 'object') {
      for (const [k, v] of Object.entries(headersArg)) {
        respHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
    }
    return res;
  }) as ServerResponse['writeHead'];

  res.on('finish', () => finishedResolve());

  const parsedUrl = new URL(opts.urlPath, 'http://127.0.0.1');
  const handled = await routes.handleRequest(req, res, parsedUrl);
  if (handled && !res.writableFinished) {
    await finished;
  }

  const body = Buffer.concat(chunks);
  return {
    handled,
    status: statusCode,
    headers: respHeaders,
    body,
    json<T = unknown>(): T {
      return JSON.parse(body.toString('utf8')) as T;
    },
  };
}

describe('Media pipeline (ffprobe, MediaProcessor, HTTP routes)', () => {
  let tmpRoot: string;
  let sampleVideoPath: string;
  let sampleVideoBytes: Buffer;
  let sampleVideoSha: string;

  beforeAll(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'video-editor-media-test-'));
    await fsp.mkdir(path.join(tmpRoot, 'content'), { recursive: true });
    await fsp.mkdir(path.join(tmpRoot, 'media'), { recursive: true });

    // Minimal valid clip file for ContentStore registration tests
    const minimalClip = {
      version: 1,
      meta: {
        title: 'اختبار مسار الوسائط',
        theme: 'sham-riyada',
        fps: 30,
        duration: 5,
      },
      media: {},
      scenes: [
        {
          id: 's1',
          layout: 'card',
          from: 0,
          to: 5,
        },
      ],
    };
    await fsp.writeFile(
      path.join(tmpRoot, 'content', 'demo.json'),
      JSON.stringify(minimalClip, null, 2),
      'utf8',
    );

    // Generate a tiny 1-second 320x180 H.264 + AAC video with a 440Hz sine tone
    sampleVideoPath = path.join(tmpRoot, 'media', 'synthetic.mp4');
    const ffmpegBin = resolveFfmpegBin();
    await execFileAsync(ffmpegBin, [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=15:duration=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-shortest',
      sampleVideoPath,
    ]);

    sampleVideoBytes = await fsp.readFile(sampleVideoPath);
    sampleVideoSha = sha256Buffer(sampleVideoBytes);
  }, 30_000);

  afterAll(async () => {
    if (tmpRoot) {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('extracts structured metadata via ffprobe (duration, dimensions, codecs, orientation)', async () => {
    const meta = await probeMedia(sampleVideoPath);

    expect(meta.kind).toBe('video');
    expect(meta.width).toBe(320);
    expect(meta.height).toBe(180);
    expect(meta.orientation).toBe('landscape');
    expect(meta.videoCodec).toBe('h264');
    expect(meta.audioCodec).toBe('aac');
    expect(meta.hasAudio).toBe(true);
    expect(meta.duration).toBeGreaterThanOrEqual(0.8);
    expect(meta.duration).toBeLessThanOrEqual(1.4);
    expect(meta.fps).toBeGreaterThanOrEqual(14);
    expect(meta.sizeBytes).toBe(sampleVideoBytes.length);
  });

  it('decides needsProxy accurately (1080p H.264 -> false; 4K or HEVC/AV1 -> true)', () => {
    const h2641080p: MediaMetadata = {
      kind: 'video',
      duration: 10,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      hasAudio: true,
      sizeBytes: 1_000_000,
    };
    const h264Portrait1080p: MediaMetadata = {
      kind: 'video',
      duration: 10,
      width: 1080,
      height: 1920,
      videoCodec: 'h264',
      hasAudio: true,
      sizeBytes: 1_000_000,
    };
    const h2644k: MediaMetadata = {
      kind: 'video',
      duration: 10,
      width: 3840,
      height: 2160,
      videoCodec: 'h264',
      hasAudio: true,
      sizeBytes: 5_000_000,
    };
    const hevc1080p: MediaMetadata = {
      kind: 'video',
      duration: 10,
      width: 1920,
      height: 1080,
      videoCodec: 'hevc',
      hasAudio: true,
      sizeBytes: 1_000_000,
    };
    const av1720p: MediaMetadata = {
      kind: 'video',
      duration: 10,
      width: 1280,
      height: 720,
      videoCodec: 'av1',
      hasAudio: false,
      sizeBytes: 500_000,
    };
    const image4k: MediaMetadata = {
      kind: 'image',
      duration: 0,
      width: 4000,
      height: 3000,
      videoCodec: 'mjpeg',
      hasAudio: false,
      sizeBytes: 400_000,
    };

    expect(needsProxy(h2641080p)).toBe(false);
    expect(needsProxy(h264Portrait1080p)).toBe(false);
    expect(needsProxy(h2644k)).toBe(true);
    expect(needsProxy(hevc1080p)).toBe(true);
    expect(needsProxy(av1720p)).toBe(true);
    expect(needsProxy(image4k)).toBe(false);
  });

  it('generates waveform.json, thumbs/*.jpg, and proxy.mp4 (when forced) without touching original file', async () => {
    const processor = new MediaProcessor({
      projectRoot: tmpRoot,
      waveformBars: 200,
      maxThumbs: 6,
    });

    // Normal H.264 320x180 should NOT create proxy
    processor.enqueue('clip_normal', sampleVideoPath);
    const normalResult = await processor.waitFor('clip_normal');
    expect(normalResult.status).toBe('ready');
    expect(normalResult.progress).toBe(100);
    expect(normalResult.waveformPath).toBe('.media-cache/clip_normal/waveform.json');
    expect(normalResult.thumbFiles.length).toBeGreaterThanOrEqual(1);
    expect(normalResult.thumbFiles[0]).toBe('thumb_001.jpg');
    expect(normalResult.proxyPath).toBeUndefined();

    const waveform = await processor.getWaveform('clip_normal');
    expect(waveform).not.toBeNull();
    expect(waveform!.peaks).toHaveLength(200);
    expect(Math.max(...waveform!.peaks)).toBeCloseTo(1, 2);
    expect(waveform!.peaks.every((p) => p >= 0 && p <= 1)).toBe(true);

    // Forced proxy should generate lightweight H.264 proxy.mp4
    processor.enqueue('clip_proxied', sampleVideoPath, { forceProxy: true });
    const proxiedResult = await processor.waitFor('clip_proxied');
    expect(proxiedResult.status).toBe('ready');
    expect(proxiedResult.proxyPath).toBe('.media-cache/clip_proxied/proxy.mp4');

    const proxyAbsPath = path.join(tmpRoot, proxiedResult.proxyPath!);
    const proxyMeta = await probeMedia(proxyAbsPath);
    expect(proxyMeta.kind).toBe('video');
    expect(proxyMeta.videoCodec).toBe('h264');

    // Verify original file is byte-for-byte untouched
    const afterSha = sha256Buffer(await fsp.readFile(sampleVideoPath));
    expect(afterSha).toBe(sampleVideoSha);
  }, 30_000);

  it('serves upload, status, waveform, thumbs, proxy (with Range) and rejects path traversal', async () => {
    const store = new ContentStore(tmpRoot);
    const processor = new MediaProcessor({
      projectRoot: tmpRoot,
      waveformBars: 200,
      maxThumbs: 4,
    });
    const routes = createMediaRoutes({
      projectRoot: tmpRoot,
      store,
      processor,
    });

    // 1. Raw binary upload with clip registration
    const uploadRes = await invokeRoute(routes, {
      method: 'POST',
      urlPath: '/api/media/upload',
      headers: {
        'content-type': 'video/mp4',
        'x-file-name': 'intro_clip.mp4',
        'x-clip': 'demo',
        'x-media-key': 'introClip',
      },
      body: sampleVideoBytes,
    });
    expect(uploadRes.handled).toBe(true);
    expect(uploadRes.status).toBe(201);
    const uploadBody = uploadRes.json<{
      mediaKey: string;
      src: string;
      entry: { src: string; label?: string };
      job: { mediaKey: string; status: string };
    }>();
    expect(uploadBody.mediaKey).toBe('introClip');
    expect(uploadBody.src).toBe('media/demo/intro_clip.mp4');
    expect(uploadBody.entry.src).toBe('media/demo/intro_clip.mp4');

    // Verify registered in content/demo.json
    const clipDoc = await store.getClip('demo');
    const mediaMap = clipDoc.content?.media as Record<string, { src: string }>;
    expect(mediaMap.introClip?.src).toBe('media/demo/intro_clip.mp4');

    // Wait for background processing to complete
    const doneJob = await processor.waitFor('introClip');
    expect(doneJob.status).toBe('ready');

    // 2. GET /api/media/status?key=introClip
    const statusRes = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/status?key=introClip',
    });
    expect(statusRes.status).toBe(200);
    const statusBody = statusRes.json<{ job: { status: string; thumbFiles: string[] } }>();
    expect(statusBody.job.status).toBe('ready');
    expect(statusBody.job.thumbFiles.length).toBeGreaterThanOrEqual(1);

    // 3. GET /api/media/status (all jobs)
    const listRes = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/status',
    });
    expect(listRes.status).toBe(200);
    const listBody = listRes.json<{ jobs: Array<{ mediaKey: string }> }>();
    expect(listBody.jobs.some((j) => j.mediaKey === 'introClip')).toBe(true);

    // 4. GET /api/media/introClip/waveform
    const wfRes = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/introClip/waveform',
    });
    expect(wfRes.status).toBe(200);
    const wfBody = wfRes.json<{ mediaKey: string; peaks: number[]; duration: number }>();
    expect(wfBody.mediaKey).toBe('introClip');
    expect(wfBody.peaks).toHaveLength(200);
    expect(wfBody.duration).toBeGreaterThan(0);

    // 5. GET /api/media/introClip/thumbs/thumb_001.jpg
    const thumbRes = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/introClip/thumbs/thumb_001.jpg',
    });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers['content-type']).toBe('image/jpeg');
    expect(thumbRes.body.length).toBeGreaterThan(100);
    // JPEG magic bytes FF D8
    expect(thumbRes.body[0]).toBe(0xff);
    expect(thumbRes.body[1]).toBe(0xd8);

    // 6. Proxy streaming with Range header (enqueue forced proxy)
    processor.enqueue('introProxy', sampleVideoPath, { forceProxy: true });
    await processor.waitFor('introProxy');
    const proxyRes = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/introProxy/proxy',
      headers: { range: 'bytes=0-1023' },
    });
    expect(proxyRes.status).toBe(206);
    expect(proxyRes.headers['content-type']).toBe('video/mp4');
    expect(proxyRes.headers['accept-ranges']).toBe('bytes');
    expect(proxyRes.headers['content-range']).toMatch(/^bytes 0-1023\/\d+$/);
    expect(proxyRes.body.length).toBe(1024);

    // 7. JSON base64 upload without clip (defaults to media/uploads/)
    const jsonUploadRes = await invokeRoute(routes, {
      method: 'POST',
      urlPath: '/api/media/upload',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        filename: 'json_clip.mp4',
        mediaKey: 'jsonClip',
        base64: sampleVideoBytes.toString('base64'),
      }),
    });
    expect(jsonUploadRes.status).toBe(201);
    const jsonUploadBody = jsonUploadRes.json<{ src: string }>();
    expect(jsonUploadBody.src).toBe('media/uploads/json_clip.mp4');
    await processor.waitFor('jsonClip');

    // 8. Path traversal rejections (403)
    const travUpload = await invokeRoute(routes, {
      method: 'POST',
      urlPath: '/api/media/upload',
      headers: {
        'content-type': 'video/mp4',
        'x-file-name': '../escape.mp4',
      },
      body: sampleVideoBytes,
    });
    expect(travUpload.status).toBe(403);

    const travThumb = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/introClip/thumbs/..%2F..%2Fsecret.jpg',
    });
    expect(travThumb.status).toBe(403);

    const travKey = await invokeRoute(routes, {
      method: 'GET',
      urlPath: '/api/media/..%2Fetc/waveform',
    });
    expect(travKey.status).toBe(403);
  }, 30_000);
});
