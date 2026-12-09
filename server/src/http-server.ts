import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { ContentStore } from './content-store.js';
import { createExportRoutes } from './export/routes.js';
import type { JsonPatchOp } from './json-patch.js';
import { renderEmbedHtml, renderLiveViewerHtml } from './live-viewer.js';
import { MediaProcessor } from './media/processor.js';
import { createMediaRoutes } from './media/routes.js';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  PathSecurityError,
  assertLoopbackHost,
  normalizeClipName,
  resolveSafePath,
} from './paths.js';
import { MinimalWebSocketHub } from './ws.js';

export interface LocalSyncServerOptions {
  projectRoot: string;
  host?: string;
  port?: number;
  debounceMs?: number;
}

export interface RunningLocalSyncServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly store: ContentStore;
  readonly mediaProcessor: MediaProcessor;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
};

const ALLOWED_ASSET_ROOTS = new Set(['vendor', 'engine', 'components', 'themes', 'media']);

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

class HttpRequestError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'HttpRequestError';
    this.statusCode = statusCode;
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 10 * 1024 * 1024) {
      throw new HttpRequestError('حجم الطلب يتجاوز الحد المسموح (10MB)', 413);
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpRequestError('صيغة JSON غير صالحة في جسم الطلب', 400);
  }
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
}

export async function startLocalSyncServer(
  options: LocalSyncServerOptions,
): Promise<RunningLocalSyncServer> {
  const host = assertLoopbackHost(options.host ?? DEFAULT_HOST);
  const requestedPort = options.port ?? DEFAULT_PORT;
  const projectRoot = path.resolve(options.projectRoot);

  const store = new ContentStore(projectRoot, { debounceMs: options.debounceMs });
  store.startWatching();

  const mediaProcessor = new MediaProcessor({ projectRoot });
  const mediaRoutes = createMediaRoutes({ projectRoot, store, processor: mediaProcessor });
  const exportRoutes = createExportRoutes({ projectRoot });

  const wsHub = new MinimalWebSocketHub({
    onConnect: (client) => {
      void store
        .getClip(client.clip)
        .then((doc) => {
          client.sendJson({
            type: 'init',
            clip: doc.clip,
            revision: doc.revision,
            valid: doc.valid,
            content: doc.content,
            lastValidContent: doc.lastValidContent,
            issues: doc.issues,
            parseError: doc.parseError,
          });
        })
        .catch((err) => {
          client.sendJson({
            type: 'error',
            message: err instanceof Error ? err.message : String(err),
          });
        });
    },
    onMessage: (client, rawData) => {
      void (async () => {
        try {
          const msg = JSON.parse(rawData) as {
            type?: string;
            reqId?: string;
            baseRevision?: number;
            ops?: JsonPatchOp[];
          };
          if (msg.type === 'patch' && Array.isArray(msg.ops)) {
            const result = await store.applyPatchToClip(client.clip, msg.ops, {
              baseRevision: msg.baseRevision,
            });
            if (result.status === 'applied') {
              client.sendJson({
                type: 'ack',
                reqId: msg.reqId,
                revision: result.revision,
                changed: result.changed,
              });
              if (result.changed) {
                wsHub.broadcast(
                  client.clip,
                  {
                    type: 'patch',
                    clip: client.clip,
                    revision: result.revision,
                    ops: result.ops,
                    content: result.content,
                  },
                  client.id,
                );
              }
            } else if (result.status === 'conflict') {
              client.sendJson({
                type: 'conflict',
                reqId: msg.reqId,
                message: result.message,
                currentRevision: result.currentRevision,
                content: result.content,
                discardedOps: result.discardedOps,
              });
            } else {
              client.sendJson({
                type: 'invalid',
                reqId: msg.reqId,
                message: result.message,
                issues: result.issues,
              });
            }
          }
        } catch (err) {
          client.sendJson({
            type: 'error',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      })();
    },
  });

  const unsubscribeExternal = store.onExternalChange((event) => {
    wsHub.broadcast(event.clip, event);
  });

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const rawUrl = req.url ?? '/';
        const parsedUrl = new URL(rawUrl, `http://${host}`);
        const pathname = decodeURIComponent(parsedUrl.pathname);
        const method = req.method ?? 'GET';

        // 1. Health endpoint
        if (method === 'GET' && pathname === '/api/health') {
          const addr = server.address() as AddressInfo | null;
          sendJson(res, 200, { ok: true, host, port: addr?.port ?? requestedPort });
          return;
        }

        // 2. List available clips
        if (method === 'GET' && pathname === '/api/clips') {
          const clips = await store.listClips();
          sendJson(res, 200, { clips });
          return;
        }

        // 2b. Local media upload & processing routes: /api/media/*
        if (await mediaRoutes.handleRequest(req, res, parsedUrl)) {
          return;
        }

        // 2c. Local video export routes: /api/export/*
        if (await exportRoutes.handleRequest(req, res, parsedUrl)) {
          return;
        }

        // 3. Patch clip: POST /api/clips/:clip/patch
        const patchMatch = pathname.match(/^\/api\/clips\/([^/]+)\/patch$/);
        if (method === 'POST' && patchMatch) {
          const clipName = patchMatch[1]!;
          const body = (await readJsonBody(req)) as {
            baseRevision?: number;
            ops?: JsonPatchOp[];
          };
          if (!Array.isArray(body.ops)) {
            sendJson(res, 400, { error: 'حقل ops يجب أن يكون مصفوفة من عمليات JSON Patch' });
            return;
          }
          const result = await store.applyPatchToClip(clipName, body.ops, {
            baseRevision: body.baseRevision,
          });
          if (result.status === 'applied') {
            if (result.changed) {
              const clip = normalizeClipName(clipName);
              wsHub.broadcast(clip, {
                type: 'patch',
                clip,
                revision: result.revision,
                ops: result.ops,
                content: result.content,
              });
            }
            sendJson(res, 200, result);
            return;
          }
          if (result.status === 'conflict') {
            sendJson(res, 409, result);
            return;
          }
          sendJson(res, 422, result);
          return;
        }

        // 4. Read / Save clip: GET or PUT /api/clips/:clip
        const clipMatch = pathname.match(/^\/api\/clips\/([^/]+)$/);
        if (clipMatch) {
          const clipName = clipMatch[1]!;
          if (method === 'GET') {
            const doc = await store.getClip(clipName);
            sendJson(res, 200, doc);
            return;
          }
          if (method === 'PUT') {
            const body = (await readJsonBody(req)) as {
              baseRevision?: number;
              content?: unknown;
            };
            const payload = body && typeof body === 'object' && 'content' in body ? body.content : body;
            const baseRevision =
              body && typeof body === 'object' && typeof body.baseRevision === 'number'
                ? body.baseRevision
                : undefined;
            const result = await store.saveClip(clipName, payload, { baseRevision });
            if (result.status === 'saved') {
              if (result.changed) {
                const clip = normalizeClipName(clipName);
                wsHub.broadcast(clip, {
                  type: 'patch',
                  clip,
                  revision: result.revision,
                  ops: result.ops,
                  content: result.content,
                });
              }
              sendJson(res, 200, result);
              return;
            }
            if (result.status === 'conflict') {
              sendJson(res, 409, result);
              return;
            }
            sendJson(res, 422, result);
            return;
          }
        }

        // 5. Engine embed iframe: GET /embed/:clip
        const embedMatch = pathname.match(/^\/embed\/([^/]+)$/);
        if (method === 'GET' && embedMatch) {
          const clipName = embedMatch[1]!;
          const doc = await store.getClip(clipName);
          const content = doc.valid ? doc.content : doc.lastValidContent;
          if (!content) {
            sendHtml(res, 422, '<!DOCTYPE html><html lang="ar" dir="rtl"><body>ملف المحتوى غير صالح</body></html>');
            return;
          }
          const themeParam = parsedUrl.searchParams.get('theme') ?? undefined;
          const html = await renderEmbedHtml(projectRoot, doc.clip, content, themeParam);
          sendHtml(res, 200, html);
          return;
        }

        // 6. Live viewer page: GET / or GET /viewer/:clip
        if (method === 'GET' && (pathname === '/' || pathname.startsWith('/viewer/'))) {
          const clips = await store.listClips();
          const requestedClip = pathname.startsWith('/viewer/')
            ? pathname.slice('/viewer/'.length)
            : clips[0] ?? 'sample';
          const clip = normalizeClipName(requestedClip);
          const themeParam = parsedUrl.searchParams.get('theme') ?? undefined;
          const html = await renderLiveViewerHtml(projectRoot, clips, clip, themeParam);
          sendHtml(res, 200, html);
          return;
        }

        // 7. Static project assets with HTTP Range support (206 Partial Content for smooth video seeking)
        if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/assets/')) {
          const relAsset = pathname.slice('/assets/'.length);
          const safeFile = resolveSafePath(projectRoot, relAsset);
          const normalizedRel = path.relative(projectRoot, safeFile);
          const firstSeg = normalizedRel.split(path.sep)[0] ?? '';
          if (!ALLOWED_ASSET_ROOTS.has(firstSeg)) {
            sendJson(res, 403, { error: 'الوصول لهذا المجلد غير مسموح' });
            return;
          }
          const realRoot = await fsp.realpath(projectRoot);
          const realFile = await fsp.realpath(safeFile);
          const realRel = path.relative(realRoot, realFile);
          if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
            sendJson(res, 403, { error: 'الوصول خارج مجلد المشروع غير مسموح' });
            return;
          }
          const realFirstSeg = realRel.split(path.sep)[0] ?? '';
          if (!ALLOWED_ASSET_ROOTS.has(realFirstSeg)) {
            sendJson(res, 403, { error: 'الوصول لهذا المجلد غير مسموح' });
            return;
          }
          const stat = await fsp.stat(realFile);
          if (!stat.isFile()) {
            sendJson(res, 404, { error: 'الملف غير موجود' });
            return;
          }
          const ext = path.extname(safeFile).toLowerCase();
          const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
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
            const stream = fs.createReadStream(safeFile, { start, end });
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
          const stream = fs.createReadStream(safeFile);
          stream.on('error', () => {
            if (!res.writableEnded) res.end();
          });
          stream.pipe(res);
          return;
        }

        sendJson(res, 404, { error: 'المسار غير موجود' });
      } catch (err) {
        if (err instanceof PathSecurityError || err instanceof HttpRequestError) {
          sendJson(res, err.statusCode, { error: err.message });
          return;
        }
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') {
          sendJson(res, 404, { error: 'الملف غير موجود' });
          return;
        }
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      const originHeader = req.headers.origin;
      if (typeof originHeader === 'string' && originHeader && !isLoopbackOrigin(originHeader)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const parsedUrl = new URL(req.url ?? '/', `http://${host}`);
      if (parsedUrl.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const clipParam = parsedUrl.searchParams.get('clip') ?? 'sample';
      const clip = normalizeClipName(clipParam);
      wsHub.handleUpgrade(req, socket, head, clip);
    } catch {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const url = `http://${host}:${actualPort}`;

  return {
    host,
    port: actualPort,
    url,
    store,
    mediaProcessor,
    close: async () => {
      unsubscribeExternal();
      store.stopWatching();
      exportRoutes.manager.cancelAll();
      wsHub.closeAll();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
