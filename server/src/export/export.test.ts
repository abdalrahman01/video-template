import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExportManager,
  PLAYWRIGHT_INSTALL_CMD,
  PLAYWRIGHT_MISSING_ERROR,
  formatExportError,
  parseProgressLine,
  resolvePythonExecutable,
  type ExportProcessRunner,
  type ExportRunContext,
} from './export-manager.js';
import { createExportRoutes, type ExportRoutesHandler } from './routes.js';

interface InvokeResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: string;
  json<T = unknown>(): T;
}

async function invokeRoute(
  handler: ExportRoutesHandler,
  method: string,
  rawUrl: string,
  body?: unknown,
): Promise<InvokeResponse> {
  const payload =
    body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const reqStream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  const req = Object.assign(reqStream, {
    method,
    url: rawUrl,
    headers: payload ? { 'content-type': 'application/json' } : {},
  }) as unknown as IncomingMessage;

  let statusCode = 200;
  const headers: Record<string, string | string[]> = {};
  const chunks: Buffer[] = [];

  const resObj = {
    writableEnded: false,
    writeHead(code: number, hdrs?: Record<string, string | string[]>) {
      statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = v;
        }
      }
      return resObj;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
      }
      resObj.writableEnded = true;
      return resObj;
    },
  };
  const res = resObj as unknown as ServerResponse;

  const url = new URL(rawUrl, 'http://127.0.0.1');
  const handled = await handler.handleRequest(req, res, url);
  if (!handled) {
    statusCode = 404;
    chunks.push(Buffer.from(JSON.stringify({ error: 'not found' }), 'utf8'));
  }

  const text = Buffer.concat(chunks).toString('utf8');
  return {
    status: statusCode,
    headers,
    body: text,
    json<T = unknown>() {
      return JSON.parse(text) as T;
    },
  };
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

describe('parseProgressLine', () => {
  it('parses structured PROGRESS JSON lines accurately', () => {
    const parsed = parseProgressLine(
      'PROGRESS {"percent": 42, "frame": 120, "totalFrames": 300, "etaSec": 12, "stage": "rendering"}',
    );
    expect(parsed).toEqual({
      percent: 42,
      frame: 120,
      totalFrames: 300,
      etaSec: 12,
      stage: 'rendering',
    });
  });

  it('ignores non-progress lines and malformed JSON', () => {
    expect(parseProgressLine('  frame 60/300  t=2.00')).toBeNull();
    expect(parseProgressLine('PROGRESS not-json')).toBeNull();
    expect(parseProgressLine('')).toBeNull();
  });

  it('clamps out-of-range percent and handles null etaSec', () => {
    const parsed = parseProgressLine(
      'PROGRESS {"percent": 150, "frame": 300, "totalFrames": 300, "etaSec": null}',
    );
    expect(parsed).toEqual({
      percent: 100,
      frame: 300,
      totalFrames: 300,
      etaSec: null,
    });
  });
});

describe('ExportManager & createExportRoutes', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'video-export-test-'));
    await fsp.mkdir(path.join(tmpRoot, 'content'), { recursive: true });
    await fsp.mkdir(path.join(tmpRoot, 'out'), { recursive: true });
    await fsp.writeFile(
      path.join(tmpRoot, 'content', 'sample.json'),
      JSON.stringify({ meta: { title: 'Sample', theme: 'sham-riyada' }, scenes: [] }),
      'utf8',
    );
  });

  afterEach(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('runs export job lifecycle, updates progress, and returns outputPath inside out/', async () => {
    const capturedContexts: ExportRunContext[] = [];
    const mockRunner: ExportProcessRunner = async (ctx) => {
      capturedContexts.push(ctx);
      ctx.onStatus('building');
      await new Promise((r) => setTimeout(r, 10));
      ctx.onStatus('rendering');
      const p1 = parseProgressLine(
        'PROGRESS {"percent": 40, "frame": 120, "totalFrames": 300, "etaSec": 9}',
      );
      if (p1) ctx.onProgress(p1);
      await new Promise((r) => setTimeout(r, 10));
      const p2 = parseProgressLine(
        'PROGRESS {"percent": 90, "frame": 270, "totalFrames": 300, "etaSec": 2}',
      );
      if (p2) ctx.onProgress(p2);
      await fsp.writeFile(ctx.outputPath, Buffer.from('fake-mp4-bytes'));
    };

    const revealSpy = vi.fn();
    const manager = new ExportManager({
      projectRoot: tmpRoot,
      runner: mockRunner,
      revealRunner: revealSpy,
    });
    const routes = createExportRoutes({ projectRoot: tmpRoot, manager });

    // Start export
    const startRes = await invokeRoute(routes, 'POST', '/api/export/sample', {
      quality: 'draft',
      theme: 'ababil',
      from: 1,
      to: 5,
      workers: 2,
    });
    expect(startRes.status).toBe(202);
    const startBody = startRes.json<{ jobId: string; status: string }>();
    expect(startBody.jobId).toMatch(/^exp_/);

    // Wait for completion
    let finalJob: Record<string, unknown> = {};
    await waitFor(async () => {
      const pollRes = await invokeRoute(routes, 'GET', `/api/export/jobs/${startBody.jobId}`);
      expect(pollRes.status).toBe(200);
      finalJob = pollRes.json<Record<string, unknown>>();
      return finalJob.status === 'done';
    });

    expect(finalJob.percent).toBe(100);
    expect(finalJob.frame).toBe(300);
    expect(finalJob.totalFrames).toBe(300);
    expect(finalJob.etaSec).toBe(0);
    expect(finalJob.outputRelativePath).toBe('out/sample_ababil_draft_1-5s.mp4');
    expect(String(finalJob.outputPath)).toBe(
      path.join(tmpRoot, 'out', 'sample_ababil_draft_1-5s.mp4'),
    );

    const capturedCtx = capturedContexts[0];
    expect(capturedCtx?.quality).toBe('draft');
    expect(capturedCtx?.workers).toBe(2);
    expect(capturedCtx?.from).toBe(1);
    expect(capturedCtx?.to).toBe(5);

    // Reveal output calls injected revealRunner with verified path inside out/
    const revealRes = await invokeRoute(
      routes,
      'POST',
      `/api/export/jobs/${startBody.jobId}/reveal`,
    );
    expect(revealRes.status).toBe(200);
    const revealBody = revealRes.json<{ ok: boolean; outputPath: string }>();
    expect(revealBody.ok).toBe(true);
    expect(revealBody.outputPath).toBe(finalJob.outputPath);
    expect(revealSpy).toHaveBeenCalledWith(finalJob.outputPath);
  });

  it('prevents concurrent exports for the same clip and supports cancellation', async () => {
    let abortObserved = false;
    let releaseRunner!: () => void;
    const runnerGate = new Promise<void>((resolve) => {
      releaseRunner = resolve;
    });

    const slowRunner: ExportProcessRunner = async (ctx) => {
      ctx.onStatus('rendering');
      ctx.onProgress({ percent: 25, frame: 50, totalFrames: 200, etaSec: 15 });
      await new Promise<void>((resolve, reject) => {
        ctx.signal.addEventListener(
          'abort',
          () => {
            abortObserved = true;
            reject(new DOMException('Cancelled', 'AbortError'));
          },
          { once: true },
        );
        void runnerGate.then(resolve);
      });
    };

    const manager = new ExportManager({ projectRoot: tmpRoot, runner: slowRunner });
    const routes = createExportRoutes({ projectRoot: tmpRoot, manager });

    const firstRes = await invokeRoute(routes, 'POST', '/api/export/sample', { quality: 'full' });
    expect(firstRes.status).toBe(202);
    const { jobId } = firstRes.json<{ jobId: string }>();

    // Second concurrent export for same clip -> 409 Conflict
    const secondRes = await invokeRoute(routes, 'POST', '/api/export/sample', { quality: 'draft' });
    expect(secondRes.status).toBe(409);

    // Reveal before completion -> 400 Bad Request
    const prematureReveal = await invokeRoute(
      routes,
      'POST',
      `/api/export/jobs/${jobId}/reveal`,
    );
    expect(prematureReveal.status).toBe(400);

    // Cancel running job
    const cancelRes = await invokeRoute(routes, 'POST', `/api/export/jobs/${jobId}/cancel`);
    expect(cancelRes.status).toBe(200);
    const cancelledJob = cancelRes.json<{ status: string }>();
    expect(cancelledJob.status).toBe('cancelled');
    expect(abortObserved).toBe(true);

    // After cancellation, starting a new export for the same clip is allowed
    releaseRunner();
    const retryRes = await invokeRoute(routes, 'POST', '/api/export/sample', { quality: 'draft' });
    expect(retryRes.status).toBe(202);
    manager.cancelAll();
  });

  it('rejects path traversal, invalid themes, invalid time ranges, and missing clips', async () => {
    const noopRunner: ExportProcessRunner = async () => {};
    const manager = new ExportManager({ projectRoot: tmpRoot, runner: noopRunner });
    const routes = createExportRoutes({ projectRoot: tmpRoot, manager });

    // Path traversal via encoded ..
    const traversalRes = await invokeRoute(routes, 'POST', '/api/export/..%2Fetc%2Fpasswd', {});
    expect(traversalRes.status).toBe(403);

    // Missing clip -> 404
    const missingRes = await invokeRoute(routes, 'POST', '/api/export/nonexistent', {});
    expect(missingRes.status).toBe(404);

    // Invalid theme -> 400
    const badThemeRes = await invokeRoute(routes, 'POST', '/api/export/sample', {
      theme: '../evil',
    });
    expect(badThemeRes.status).toBe(400);

    // Invalid time range (to <= from) -> 400
    const badRangeRes = await invokeRoute(routes, 'POST', '/api/export/sample', {
      from: 10,
      to: 5,
    });
    expect(badRangeRes.status).toBe(400);

    // Unknown job -> 404
    const unknownJobRes = await invokeRoute(routes, 'GET', '/api/export/jobs/exp_000000000000');
    expect(unknownJobRes.status).toBe(404);

    // Non-export route returns unhandled (false -> 404 from test wrapper)
    const nonExportRes = await invokeRoute(routes, 'GET', '/api/health');
    expect(nonExportRes.status).toBe(404);
  });

  it('converts missing playwright ModuleNotFoundError into a clear Arabic error with install command', async () => {
    const failingRunner: ExportProcessRunner = async (ctx) => {
      ctx.onStatus('rendering');
      throw new Error(
        "فشلت عملية التصدير: Traceback (most recent call last):\nModuleNotFoundError: No module named 'playwright'",
      );
    };

    const manager = new ExportManager({ projectRoot: tmpRoot, runner: failingRunner });
    const routes = createExportRoutes({ projectRoot: tmpRoot, manager });

    const startRes = await invokeRoute(routes, 'POST', '/api/export/sample', { quality: 'draft' });
    expect(startRes.status).toBe(202);
    const { jobId } = startRes.json<{ jobId: string }>();

    let failedJob: Record<string, unknown> = {};
    await waitFor(async () => {
      const pollRes = await invokeRoute(routes, 'GET', `/api/export/jobs/${jobId}`);
      expect(pollRes.status).toBe(200);
      failedJob = pollRes.json<Record<string, unknown>>();
      return failedJob.status === 'error';
    });

    expect(failedJob.error).toBe(PLAYWRIGHT_MISSING_ERROR);
    expect(String(failedJob.error)).toContain(PLAYWRIGHT_INSTALL_CMD);
    expect(String(failedJob.error)).toContain('Playwright');
    expect(formatExportError(new Error('ffmpeg exited with code 1'))).toBe(
      'ffmpeg exited with code 1',
    );
  });
});

describe('resolvePythonExecutable', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'video-python-resolve-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  async function touch(relPath: string): Promise<string> {
    const full = path.join(tmpRoot, relPath);
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, '#!/bin/sh\n', 'utf8');
    return full;
  }

  it('falls back to python3 when no virtual environment or env override exists', () => {
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe('python3');
  });

  it('follows priority: VIDEO_EDITOR_PYTHON > .venv/bin/python3 > .venv/bin/python > venv/bin/python3 > venv/bin/python', async () => {
    const venvPy = await touch(path.join('venv', 'bin', 'python'));
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe(venvPy);

    const venvPy3 = await touch(path.join('venv', 'bin', 'python3'));
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe(venvPy3);

    const dotVenvPy = await touch(path.join('.venv', 'bin', 'python'));
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe(dotVenvPy);

    const dotVenvPy3 = await touch(path.join('.venv', 'bin', 'python3'));
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe(dotVenvPy3);

    // Non-existent VIDEO_EDITOR_PYTHON is ignored
    expect(
      resolvePythonExecutable(tmpRoot, {
        env: { VIDEO_EDITOR_PYTHON: path.join(tmpRoot, 'does-not-exist') },
        platform: 'darwin',
      }),
    ).toBe(dotVenvPy3);

    // Existing VIDEO_EDITOR_PYTHON takes highest precedence
    const customPy = await touch(path.join('custom', 'python3'));
    expect(
      resolvePythonExecutable(tmpRoot, {
        env: { VIDEO_EDITOR_PYTHON: customPy },
        platform: 'darwin',
      }),
    ).toBe(customPy);
  });

  it('detects Windows .venv/Scripts/python.exe when platform is win32', async () => {
    const winPy = await touch(path.join('.venv', 'Scripts', 'python.exe'));
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'darwin' })).toBe('python3');
    expect(resolvePythonExecutable(tmpRoot, { env: {}, platform: 'win32' })).toBe(winPy);
  });
});
