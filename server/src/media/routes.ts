import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { MediaEntry } from '@video-editor/schema';
import type { ContentDocumentState, PatchApplyResult } from '../content-store.js';
import { escapePointerSegment, type JsonPatchOp } from '../json-patch.js';
import { PathSecurityError, normalizeClipName, resolveSafePath } from '../paths.js';
import { assertValidMediaKey, type MediaProcessor } from './processor.js';

export interface MediaRoutesStore {
  getClip?(clipName: string): Promise<ContentDocumentState>;
  applyPatchToClip?(
    clipName: string,
    ops: readonly JsonPatchOp[],
    opts?: { baseRevision?: number },
  ): Promise<PatchApplyResult>;
  applyPatch?(
    clipName: string,
    ops: readonly JsonPatchOp[],
    opts?: { baseRevision?: number },
  ): Promise<PatchApplyResult>;
}

export interface CreateMediaRoutesOptions {
  projectRoot: string;
  store?: MediaRoutesStore;
  processor: MediaProcessor;
  maxUploadBytes?: number;
}

export interface MediaRoutesHandler {
  handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}

const DEFAULT_MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MB

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.m4v',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.svg',
  '.mp3',
  '.m4a',
  '.wav',
  '.aac',
  '.ogg',
  '.flac',
]);

const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.flac']);

const VALID_THUMB_FILENAME = /^[A-Za-z0-9_-]+\.jpe?g$/i;

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function safeDecodeHeader(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

async function readRequestBuffer(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeError(`حجم الملف يتجاوز الحد المسموح (${Math.round(maxBytes / (1024 * 1024))}MB)`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

class PayloadTooLargeError extends Error {
  readonly statusCode = 413;
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

class BadRequestError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

function sanitizeUploadFilename(rawFilename: string): string {
  const trimmed = rawFilename.trim();
  if (!trimmed) {
    throw new BadRequestError('اسم الملف مطلوب في رأس x-file-name أو حقل filename');
  }
  if (
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new PathSecurityError(`اسم ملف غير آمن: "${rawFilename}"`);
  }

  const ext = path.extname(trimmed).toLowerCase();
  if (!ext || !ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    throw new BadRequestError(`امتداد الملف غير مدعوم: "${ext || '(بدون امتداد)'}"`);
  }

  const base = trimmed.slice(0, -ext.length);
  const cleanedBase = base
    .replace(/[^A-Za-z0-9_\-\u0600-\u06FF\s.]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/\.+/g, '_')
    .replace(/^_+|_+$/g, '');

  const finalBase = cleanedBase || `media_${Date.now()}`;
  return `${finalBase}${ext}`;
}

function deriveMediaKey(safeFilename: string, explicitKey?: string): string {
  if (explicitKey !== undefined && explicitKey.trim() !== '') {
    return assertValidMediaKey(explicitKey);
  }
  const ext = path.extname(safeFilename);
  const stem = safeFilename.slice(0, -ext.length);
  const sanitized = stem
    .replace(/[^A-Za-z0-9_\-\u0600-\u06FF]/g, '_')
    .replace(/^_+|_+$/g, '');
  return sanitized || `media_${Date.now()}`;
}

async function atomicWriteBuffer(filePath: string, data: Buffer): Promise<void> {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmpName = `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  await fsp.writeFile(tmpPath, data);
  await fsp.rename(tmpPath, filePath);
}

async function streamFileWithRange(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  contentType: string,
  method: string,
): Promise<void> {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) {
    sendJson(res, 404, { error: 'الملف غير موجود' });
    return;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && stat.size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    const startStr = match[1]!;
    const endStr = match[2]!;
    let start = startStr ? Number.parseInt(startStr, 10) : 0;
    let end = endStr ? Number.parseInt(endStr, 10) : stat.size - 1;
    if (!startStr && endStr) {
      const suffixLen = Number.parseInt(endStr, 10);
      start = Math.max(0, stat.size - suffixLen);
      end = stat.size - 1;
    }
    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start < 0 ||
      end < start ||
      start >= stat.size
    ) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    end = Math.min(end, stat.size - 1);
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(chunkSize),
      'Cache-Control': 'no-cache',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(stat.size),
    'Cache-Control': 'no-cache',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
}

async function registerMediaInClip(
  store: MediaRoutesStore,
  clip: string,
  mediaKey: string,
  entry: MediaEntry,
): Promise<void> {
  const applyFn = store.applyPatchToClip?.bind(store) ?? store.applyPatch?.bind(store);
  if (!applyFn) return;

  let ops: JsonPatchOp[];
  if (store.getClip) {
    const doc = await store.getClip(clip);
    const hasMediaMap =
      doc.content !== null &&
      typeof doc.content === 'object' &&
      'media' in doc.content &&
      doc.content.media !== null &&
      typeof doc.content.media === 'object';
    ops = hasMediaMap
      ? [{ op: 'add', path: `/media/${escapePointerSegment(mediaKey)}`, value: entry }]
      : [{ op: 'add', path: '/media', value: { [mediaKey]: entry } }];
  } else {
    ops = [{ op: 'add', path: `/media/${escapePointerSegment(mediaKey)}`, value: entry }];
  }

  const patchRes = await applyFn(clip, ops);
  if (patchRes.status === 'invalid') {
    throw new BadRequestError(`تعذر تسجيل الوسيط في ملف المقطع: ${patchRes.message}`);
  }
}

function hasRawTraversal(rawUrl: string): boolean {
  const pathPart = rawUrl.split('?')[0] ?? '';
  const lower = pathPart.toLowerCase();
  return lower.includes('..') || lower.includes('%2e%2e') || lower.includes('%00');
}

export function createMediaRoutes(options: CreateMediaRoutesOptions): MediaRoutesHandler {
  const projectRoot = path.resolve(options.projectRoot);
  const maxUploadBytes = options.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const { store, processor } = options;

  async function handleUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const contentType = (req.headers['content-type'] ?? '').toLowerCase();
    const rawBuffer = await readRequestBuffer(req, maxUploadBytes);

    let rawFilename: string | undefined;
    let rawClip: string | undefined;
    let rawMediaKey: string | undefined;
    let fileBuffer: Buffer;

    if (contentType.includes('application/json')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBuffer.toString('utf8'));
      } catch {
        throw new BadRequestError('صيغة JSON غير صالحة في طلب رفع الوسيط');
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new BadRequestError('جسم الطلب يجب أن يكون كائن JSON');
      }
      const body = parsed as {
        filename?: unknown;
        clip?: unknown;
        mediaKey?: unknown;
        base64?: unknown;
      };
      if (typeof body.filename !== 'string') {
        throw new BadRequestError('حقل filename مطلوب ويجب أن يكون نصاً');
      }
      if (typeof body.base64 !== 'string' || body.base64.length === 0) {
        throw new BadRequestError('حقل base64 مطلوب لرفع الملف بصيغة JSON');
      }
      rawFilename = body.filename;
      rawClip = typeof body.clip === 'string' && body.clip.trim() ? body.clip.trim() : undefined;
      rawMediaKey =
        typeof body.mediaKey === 'string' && body.mediaKey.trim()
          ? body.mediaKey.trim()
          : undefined;
      const cleanedBase64 = body.base64.replace(/^data:[^;]+;base64,/, '');
      fileBuffer = Buffer.from(cleanedBase64, 'base64');
    } else {
      rawFilename = safeDecodeHeader(req.headers['x-file-name']);
      rawClip = safeDecodeHeader(req.headers['x-clip']);
      rawMediaKey = safeDecodeHeader(req.headers['x-media-key']);
      fileBuffer = rawBuffer;
    }

    if (!rawFilename) {
      throw new BadRequestError('اسم الملف مطلوب في رأس x-file-name أو حقل filename');
    }
    if (fileBuffer.length === 0) {
      throw new BadRequestError('الملف المرفوع فارغ');
    }

    const safeFilename = sanitizeUploadFilename(rawFilename);
    const clip = rawClip ? normalizeClipName(rawClip) : undefined;
    const mediaKey = deriveMediaKey(safeFilename, rawMediaKey);
    const targetSubdir = clip ?? 'uploads';

    const destPath = resolveSafePath(projectRoot, 'media', targetSubdir, safeFilename);
    await atomicWriteBuffer(destPath, fileBuffer);

    const src = `media/${targetSubdir}/${safeFilename}`;
    const ext = path.extname(safeFilename).toLowerCase();
    const entry: MediaEntry = {
      src,
      ...(AUDIO_EXTENSIONS.has(ext) ? { audio: true } : {}),
      label: safeFilename,
    };

    if (clip && store) {
      await registerMediaInClip(store, clip, mediaKey, entry);
    }

    const job = processor.enqueue(mediaKey, destPath, { src });

    sendJson(res, 201, {
      mediaKey,
      src,
      entry,
      job,
    });
  }

  return {
    async handleRequest(
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
    ): Promise<boolean> {
      const rawUrl = req.url ?? url.pathname;
      const rawPath = rawUrl.split('?')[0] ?? '';

      if (!url.pathname.startsWith('/api/media') && !rawPath.startsWith('/api/media')) {
        return false;
      }

      const method = (req.method ?? 'GET').toUpperCase();

      try {
        if (hasRawTraversal(rawUrl)) {
          throw new PathSecurityError('مرفوض: محاولة تجاوز مسار المشروع في طلب الوسائط');
        }

        const pathname = decodeURIComponent(url.pathname);

        // 1. POST /api/media/upload
        if (method === 'POST' && pathname === '/api/media/upload') {
          await handleUpload(req, res);
          return true;
        }

        // 2. GET /api/media/status
        if (method === 'GET' && pathname === '/api/media/status') {
          const keyParam = url.searchParams.get('key');
          if (keyParam !== null && keyParam !== '') {
            const safeKey = assertValidMediaKey(keyParam);
            const job = processor.getStatus(safeKey);
            if (!job) {
              sendJson(res, 404, { error: `لا توجد مهمة معالجة للوسيط "${safeKey}"` });
              return true;
            }
            sendJson(res, 200, { job });
            return true;
          }
          sendJson(res, 200, { jobs: processor.listStatuses() });
          return true;
        }

        // 3. GET /api/media/:key/waveform
        const waveformMatch = pathname.match(/^\/api\/media\/([^/]+)\/waveform$/);
        if (method === 'GET' && waveformMatch) {
          const safeKey = assertValidMediaKey(waveformMatch[1]!);
          const waveform = await processor.getWaveform(safeKey);
          if (!waveform) {
            sendJson(res, 404, { error: 'موجة الصوت غير متوفرة أو لم تكتمل معالجتها بعد' });
            return true;
          }
          sendJson(res, 200, waveform);
          return true;
        }

        // 4. GET /api/media/:key/thumbs/:file
        const thumbMatch = pathname.match(/^\/api\/media\/([^/]+)\/thumbs\/(.+)$/);
        if ((method === 'GET' || method === 'HEAD') && thumbMatch) {
          const safeKey = assertValidMediaKey(thumbMatch[1]!);
          const fileName = thumbMatch[2]!;
          if (!VALID_THUMB_FILENAME.test(fileName)) {
            throw new PathSecurityError(`اسم الصورة المصغرة غير صالح: "${fileName}"`);
          }
          const thumbPath = resolveSafePath(
            projectRoot,
            '.media-cache',
            safeKey,
            'thumbs',
            fileName,
          );
          await streamFileWithRange(req, res, thumbPath, 'image/jpeg', method);
          return true;
        }

        // 5. GET / HEAD /api/media/:key/proxy
        const proxyMatch = pathname.match(/^\/api\/media\/([^/]+)\/proxy$/);
        if ((method === 'GET' || method === 'HEAD') && proxyMatch) {
          const safeKey = assertValidMediaKey(proxyMatch[1]!);
          const proxyPath = resolveSafePath(projectRoot, '.media-cache', safeKey, 'proxy.mp4');
          await streamFileWithRange(req, res, proxyPath, 'video/mp4', method);
          return true;
        }

        sendJson(res, 404, { error: 'مسار الوسائط غير موجود' });
        return true;
      } catch (err) {
        if (err instanceof PathSecurityError) {
          sendJson(res, err.statusCode, { error: err.message });
          return true;
        }
        if (err instanceof BadRequestError || err instanceof PayloadTooLargeError) {
          sendJson(res, err.statusCode, { error: err.message });
          return true;
        }
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          sendJson(res, 404, { error: 'الملف غير موجود' });
          return true;
        }
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        return true;
      }
    },
  };
}
