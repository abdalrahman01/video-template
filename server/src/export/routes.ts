import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { PathSecurityError } from '../paths.js';
import {
  ExportBadRequestError,
  ExportConflictError,
  ExportManager,
  ExportNotFoundError,
  type ExportJobOptions,
  type ExportQuality,
} from './export-manager.js';

export interface CreateExportRoutesOptions {
  projectRoot: string;
  manager?: ExportManager;
}

export interface ExportRoutesHandler {
  readonly manager: ExportManager;
  handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MB

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function hasRawTraversal(rawUrl: string): boolean {
  const pathPart = rawUrl.split('?')[0] ?? '';
  const lower = pathPart.toLowerCase();
  return lower.includes('..') || lower.includes('%2e%2e') || lower.includes('%00');
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new ExportBadRequestError('حجم طلب التصدير يتجاوز الحد المسموح');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ExportBadRequestError('صيغة JSON غير صالحة في طلب التصدير');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ExportBadRequestError('جسم الطلب يجب أن يكون كائن JSON');
  }
  return parsed as Record<string, unknown>;
}

function parseStartOptions(body: Record<string, unknown>): ExportJobOptions {
  const opts: ExportJobOptions = {};
  if (body.quality !== undefined) {
    opts.quality = body.quality as ExportQuality;
  }
  if (body.theme !== undefined) {
    opts.theme = body.theme as string;
  }
  if (body.from !== undefined && body.from !== null && body.from !== '') {
    opts.from = typeof body.from === 'string' ? Number(body.from) : (body.from as number);
  }
  if (body.to !== undefined && body.to !== null && body.to !== '') {
    opts.to = typeof body.to === 'string' ? Number(body.to) : (body.to as number);
  }
  if (body.workers !== undefined && body.workers !== null && body.workers !== '') {
    opts.workers =
      typeof body.workers === 'string' ? Number(body.workers) : (body.workers as number);
  }
  if (body.fps !== undefined && body.fps !== null && body.fps !== '') {
    opts.fps = typeof body.fps === 'string' ? Number(body.fps) : (body.fps as number);
  }
  return opts;
}

export function createExportRoutes(options: CreateExportRoutesOptions): ExportRoutesHandler {
  const projectRoot = path.resolve(options.projectRoot);
  const manager = options.manager ?? new ExportManager({ projectRoot });

  return {
    manager,
    async handleRequest(
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
    ): Promise<boolean> {
      const rawUrl = req.url ?? url.pathname;
      const rawPath = rawUrl.split('?')[0] ?? '';

      if (!url.pathname.startsWith('/api/export') && !rawPath.startsWith('/api/export')) {
        return false;
      }

      const method = (req.method ?? 'GET').toUpperCase();

      try {
        if (hasRawTraversal(rawUrl)) {
          throw new PathSecurityError('مرفوض: محاولة تجاوز مسار المشروع في طلب التصدير');
        }

        const pathname = decodeURIComponent(url.pathname);

        // 1. GET /api/export/jobs
        if (method === 'GET' && pathname === '/api/export/jobs') {
          sendJson(res, 200, { jobs: manager.listJobs() });
          return true;
        }

        // 2. POST /api/export/jobs/:jobId/cancel
        const cancelMatch = pathname.match(/^\/api\/export\/jobs\/([^/]+)\/cancel$/);
        if (method === 'POST' && cancelMatch) {
          const jobId = cancelMatch[1]!;
          const job = manager.cancelJob(jobId);
          sendJson(res, 200, job);
          return true;
        }

        // 3. POST /api/export/jobs/:jobId/reveal
        const revealMatch = pathname.match(/^\/api\/export\/jobs\/([^/]+)\/reveal$/);
        if (method === 'POST' && revealMatch) {
          const jobId = revealMatch[1]!;
          const result = await manager.revealOutput(jobId);
          sendJson(res, 200, { ok: true, ...result });
          return true;
        }

        // 4. GET /api/export/jobs/:jobId
        const jobMatch = pathname.match(/^\/api\/export\/jobs\/([^/]+)$/);
        if (method === 'GET' && jobMatch) {
          const jobId = jobMatch[1]!;
          const job = manager.getJob(jobId);
          if (!job) {
            sendJson(res, 404, { error: `مهمة التصدير غير موجودة: "${jobId}"` });
            return true;
          }
          sendJson(res, 200, job);
          return true;
        }

        // 5. POST /api/export/:clip
        const startMatch = pathname.match(/^\/api\/export\/([^/]+)$/);
        if (method === 'POST' && startMatch && startMatch[1] !== 'jobs') {
          const clipName = startMatch[1]!;
          const body = await readJsonBody(req);
          const exportOpts = parseStartOptions(body);
          const job = await manager.startExport(clipName, exportOpts);
          sendJson(res, 202, {
            jobId: job.jobId,
            status: job.status,
            job,
          });
          return true;
        }

        sendJson(res, 404, { error: 'مسار التصدير غير موجود' });
        return true;
      } catch (err) {
        if (err instanceof PathSecurityError) {
          sendJson(res, err.statusCode, { error: err.message });
          return true;
        }
        if (
          err instanceof ExportBadRequestError ||
          err instanceof ExportNotFoundError ||
          err instanceof ExportConflictError
        ) {
          sendJson(res, err.statusCode, { error: err.message });
          return true;
        }
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        return true;
      }
    },
  };
}
