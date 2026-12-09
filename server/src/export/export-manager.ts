import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PathSecurityError, normalizeClipName, resolveContentFile, resolveSafePath } from '../paths.js';

export type ExportQuality = 'full' | 'draft';

export type ExportJobStatus = 'queued' | 'building' | 'rendering' | 'done' | 'error' | 'cancelled';

export interface ExportJobOptions {
  quality?: ExportQuality;
  theme?: string;
  from?: number;
  to?: number;
  workers?: number;
  fps?: number;
}

export interface ExportProgressUpdate {
  percent: number;
  frame: number;
  totalFrames: number;
  etaSec: number | null;
  stage?: string;
}

export interface ExportJobState {
  jobId: string;
  clip: string;
  status: ExportJobStatus;
  quality: ExportQuality;
  theme?: string;
  from?: number;
  to?: number;
  workers: number;
  percent: number;
  frame: number;
  totalFrames: number;
  etaSec: number | null;
  outputPath: string | null;
  outputRelativePath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ExportRunContext {
  jobId: string;
  projectRoot: string;
  clip: string;
  contentPath: string;
  htmlPath: string;
  outputPath: string;
  quality: ExportQuality;
  theme?: string;
  from?: number;
  to?: number;
  workers: number;
  fps?: number;
  signal: AbortSignal;
  onStatus: (status: 'building' | 'rendering') => void;
  onProgress: (update: ExportProgressUpdate) => void;
  onStdoutLine?: (line: string) => void;
}

export type ExportProcessRunner = (ctx: ExportRunContext) => Promise<void>;

export type ExportRevealRunner = (outputPath: string) => Promise<void> | void;

export interface ExportManagerOptions {
  projectRoot: string;
  pythonBin?: string;
  runner?: ExportProcessRunner;
  revealRunner?: ExportRevealRunner;
  /** When true, revealOutput skips launching OS file manager and only returns paths. */
  dryRunReveal?: boolean;
}

export class ExportBadRequestError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ExportBadRequestError';
  }
}

export class ExportNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'ExportNotFoundError';
  }
}

export class ExportConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ExportConflictError';
  }
}

const VALID_THEME_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const VALID_JOB_ID = /^[A-Za-z0-9_-]{4,64}$/;
const PROGRESS_PREFIX = 'PROGRESS ';

export const PLAYWRIGHT_INSTALL_CMD = 'python3 -m venv .venv && .venv/bin/pip install playwright';
export const PLAYWRIGHT_MISSING_ERROR = `مكتبة Playwright غير مثبّتة في بيئة Python المطلوبة للتصدير. يرجى تثبيتها داخل مجلد المشروع عبر الأمر: ${PLAYWRIGHT_INSTALL_CMD}`;

const PLAYWRIGHT_MISSING_RE = /No module named ['"]?playwright['"]?/i;

function isExistingFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export interface ResolvePythonOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

/**
 * Resolves the Python executable to use for build/render scripts:
 * 1. `VIDEO_EDITOR_PYTHON` env var (if it points to an existing file)
 * 2. `<projectRoot>/.venv/bin/python3` then `<projectRoot>/.venv/bin/python`
 * 3. `<projectRoot>/venv/bin/python3` then `<projectRoot>/venv/bin/python`
 * 4. On Windows: `<projectRoot>/.venv/Scripts/python.exe` (then `venv/Scripts/python.exe`)
 * 5. Fallback: `'python3'`
 */
export function resolvePythonExecutable(
  projectRoot: string,
  options: ResolvePythonOptions = {},
): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  const envPython = env.VIDEO_EDITOR_PYTHON?.trim();
  if (envPython && isExistingFile(envPython)) {
    return envPython;
  }

  const root = path.resolve(projectRoot);
  const candidates = [
    path.join(root, '.venv', 'bin', 'python3'),
    path.join(root, '.venv', 'bin', 'python'),
    path.join(root, 'venv', 'bin', 'python3'),
    path.join(root, 'venv', 'bin', 'python'),
  ];

  if (platform === 'win32') {
    candidates.push(
      path.join(root, '.venv', 'Scripts', 'python.exe'),
      path.join(root, 'venv', 'Scripts', 'python.exe'),
    );
  }

  for (const candidate of candidates) {
    if (isExistingFile(candidate)) {
      return candidate;
    }
  }

  return 'python3';
}

/**
 * Converts known export runtime errors into clear, actionable Arabic messages.
 */
export function formatExportError(err: unknown): string {
  const rawMessage = err instanceof Error ? err.message : String(err);
  if (PLAYWRIGHT_MISSING_RE.test(rawMessage)) {
    return PLAYWRIGHT_MISSING_ERROR;
  }
  return rawMessage;
}

/**
 * Parses a structured stdout progress line emitted by tools/render.py:
 * `PROGRESS {"percent": 42, "frame": 120, "totalFrames": 300, "etaSec": 12}`
 */
export function parseProgressLine(line: string): ExportProgressUpdate | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(PROGRESS_PREFIX)) {
    return null;
  }
  const rawJson = trimmed.slice(PROGRESS_PREFIX.length).trim();
  if (!rawJson.startsWith('{')) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const rawPercent = typeof obj.percent === 'number' && Number.isFinite(obj.percent) ? obj.percent : null;
  const rawFrame = typeof obj.frame === 'number' && Number.isFinite(obj.frame) ? obj.frame : 0;
  const rawTotal =
    typeof obj.totalFrames === 'number' && Number.isFinite(obj.totalFrames) ? obj.totalFrames : 0;
  const rawEta =
    typeof obj.etaSec === 'number' && Number.isFinite(obj.etaSec) && obj.etaSec >= 0
      ? Math.round(obj.etaSec)
      : null;

  const totalFrames = Math.max(0, Math.round(rawTotal));
  const frame = Math.max(0, Math.round(rawFrame));
  const computedPercent =
    rawPercent !== null
      ? rawPercent
      : totalFrames > 0
        ? Math.round((frame / totalFrames) * 100)
        : 0;
  const percent = Math.max(0, Math.min(100, Math.round(computedPercent)));
  const stage = typeof obj.stage === 'string' ? obj.stage : undefined;

  return {
    percent,
    frame,
    totalFrames,
    etaSec: rawEta,
    ...(stage ? { stage } : {}),
  };
}

function validateAndNormalizeOptions(options: ExportJobOptions): {
  quality: ExportQuality;
  theme?: string;
  from?: number;
  to?: number;
  workers: number;
  fps?: number;
} {
  const quality: ExportQuality = options.quality ?? 'full';
  if (quality !== 'full' && quality !== 'draft') {
    throw new ExportBadRequestError(`جودة التصدير غير صالحة: "${String(options.quality)}"`);
  }

  let theme: string | undefined;
  if (options.theme !== undefined && options.theme !== '') {
    if (typeof options.theme !== 'string' || !VALID_THEME_NAME.test(options.theme.trim())) {
      throw new ExportBadRequestError(`اسم الهوية غير صالح: "${String(options.theme)}"`);
    }
    theme = options.theme.trim();
  }

  let from: number | undefined;
  if (options.from !== undefined) {
    if (typeof options.from !== 'number' || !Number.isFinite(options.from) || options.from < 0) {
      throw new ExportBadRequestError('وقت البداية (from) يجب أن يكون رقماً غير سالب');
    }
    from = options.from;
  }

  let to: number | undefined;
  if (options.to !== undefined) {
    if (typeof options.to !== 'number' || !Number.isFinite(options.to) || options.to <= 0) {
      throw new ExportBadRequestError('وقت النهاية (to) يجب أن يكون رقماً أكبر من الصفر');
    }
    to = options.to;
  }

  if (from !== undefined && to !== undefined && to <= from) {
    throw new ExportBadRequestError('وقت النهاية (to) يجب أن يكون أكبر من وقت البداية (from)');
  }

  let workers = 0;
  if (options.workers !== undefined) {
    if (
      typeof options.workers !== 'number' ||
      !Number.isInteger(options.workers) ||
      options.workers < 0 ||
      options.workers > 16
    ) {
      throw new ExportBadRequestError('عدد العمال (workers) يجب أن يكون عدداً صحيحاً بين 0 و16');
    }
    workers = options.workers;
  }

  let fps: number | undefined;
  if (options.fps !== undefined) {
    if (
      typeof options.fps !== 'number' ||
      !Number.isInteger(options.fps) ||
      options.fps < 1 ||
      options.fps > 120
    ) {
      throw new ExportBadRequestError('معدل الإطارات (fps) يجب أن يكون عدداً صحيحاً بين 1 و120');
    }
    fps = options.fps;
  }

  return {
    quality,
    ...(theme ? { theme } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    workers,
    ...(fps !== undefined ? { fps } : {}),
  };
}

function buildOutputFilename(
  clip: string,
  opts: { quality: ExportQuality; theme?: string; from?: number; to?: number },
): string {
  const parts = [clip];
  if (opts.theme) {
    parts.push(opts.theme);
  }
  if (opts.quality === 'draft') {
    parts.push('draft');
  }
  if (opts.from !== undefined || opts.to !== undefined) {
    const f = opts.from !== undefined ? Math.round(opts.from) : 0;
    const t = opts.to !== undefined ? Math.round(opts.to) : 'end';
    parts.push(`${f}-${t}s`);
  }
  return `${parts.join('_')}.mp4`;
}

function runSpawnedProcess(
  command: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  onStdoutLine?: (line: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('تم إلغاء عملية التصدير', 'AbortError'));
      return;
    }

    const child: ChildProcess = spawn(command, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuffer = '';
    const stderrChunks: string[] = [];
    let killTimer: NodeJS.Timeout | undefined;

    const onAbort = () => {
      if (!child.killed) {
        child.kill('SIGTERM');
        killTimer = setTimeout(() => {
          if (child.exitCode === null && !child.killed) {
            child.kill('SIGKILL');
          }
        }, 2000);
        killTimer.unref?.();
      }
    };

    signal.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
    };

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdoutBuffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        onStdoutLine?.(line);
      }
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      cleanup();
      reject(err);
    });

    child.on('close', (code, termSignal) => {
      cleanup();
      if (stdoutBuffer.trim()) {
        onStdoutLine?.(stdoutBuffer);
      }
      if (signal.aborted) {
        reject(new DOMException('تم إلغاء عملية التصدير', 'AbortError'));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      const stderrText = stderrChunks.join('').trim();
      const reason = stderrText
        ? stderrText.slice(-400)
        : `exit code ${code ?? 'null'}${termSignal ? ` (${termSignal})` : ''}`;
      reject(new Error(`فشلت عملية التصدير: ${reason}`));
    });
  });
}

function createDefaultExportRunner(pythonBin: string): ExportProcessRunner {
  return async (ctx: ExportRunContext): Promise<void> => {
    const buildScript = resolveSafePath(ctx.projectRoot, 'tools', 'build.py');
    const renderScript = resolveSafePath(ctx.projectRoot, 'tools', 'render.py');

    await fsp.mkdir(path.dirname(ctx.outputPath), { recursive: true });

    // Step 1: Build self-contained HTML from latest content/<clip>.json
    ctx.onStatus('building');
    const buildArgs = ['-I', buildScript, ctx.contentPath, '--out', ctx.htmlPath];
    if (ctx.theme) {
      buildArgs.push('--theme', ctx.theme);
    }
    await runSpawnedProcess(pythonBin, buildArgs, ctx.projectRoot, ctx.signal);

    // Step 2: Render HTML frames to MP4 with progress reporting
    ctx.onStatus('rendering');
    const renderArgs = [
      '-I',
      renderScript,
      ctx.htmlPath,
      '--out',
      ctx.outputPath,
      '--quality',
      ctx.quality,
      '--workers',
      String(ctx.workers),
    ];
    if (ctx.from !== undefined) {
      renderArgs.push('--from', String(ctx.from));
    }
    if (ctx.to !== undefined) {
      renderArgs.push('--to', String(ctx.to));
    }
    if (ctx.fps !== undefined) {
      renderArgs.push('--fps', String(ctx.fps));
    }

    await runSpawnedProcess(pythonBin, renderArgs, ctx.projectRoot, ctx.signal, (line) => {
      ctx.onStdoutLine?.(line);
      const parsed = parseProgressLine(line);
      if (parsed) {
        ctx.onProgress(parsed);
      }
    });
  };
}

function defaultRevealFile(outputPath: string): void {
  if (process.platform === 'darwin') {
    const child = spawn('open', ['-R', outputPath], {
      shell: false,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return;
  }
  if (process.platform === 'linux') {
    const child = spawn('xdg-open', [path.dirname(outputPath)], {
      shell: false,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return;
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer', [`/select,${outputPath}`], {
      shell: false,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
}

export class ExportManager {
  private readonly projectRoot: string;
  private readonly outDir: string;
  private readonly runner: ExportProcessRunner;
  private readonly revealRunner?: ExportRevealRunner;
  private readonly dryRunReveal: boolean;

  private readonly jobs = new Map<string, ExportJobState>();
  private readonly activeByClip = new Map<string, string>();
  private readonly controllers = new Map<string, AbortController>();

  constructor(options: ExportManagerOptions) {
    this.projectRoot = path.resolve(options.projectRoot);
    this.outDir = resolveSafePath(this.projectRoot, 'out');
    this.runner =
      options.runner ??
      createDefaultExportRunner(options.pythonBin ?? resolvePythonExecutable(this.projectRoot));
    this.revealRunner = options.revealRunner;
    this.dryRunReveal = options.dryRunReveal ?? Boolean(process.env.VITEST);
  }

  /**
   * Starts an asynchronous export job for `clipName` into `<projectRoot>/out/`.
   * Rejects concurrent exports for the same clip and validates all paths strictly.
   */
  async startExport(clipName: string, rawOptions: ExportJobOptions = {}): Promise<ExportJobState> {
    const clip = normalizeClipName(clipName);
    const { filePath: contentPath } = resolveContentFile(this.projectRoot, clip);

    if (!fs.existsSync(contentPath)) {
      throw new ExportNotFoundError(`ملف المقطع غير موجود: content/${clip}.json`);
    }

    const existingJobId = this.activeByClip.get(clip);
    if (existingJobId) {
      throw new ExportConflictError(
        `يوجد تصدير جارٍ بالفعل للمقطع "${clip}" (رقم المهمة: ${existingJobId})`,
      );
    }

    const opts = validateAndNormalizeOptions(rawOptions);
    const jobId = `exp_${crypto.randomBytes(6).toString('hex')}`;
    const outputFileName = buildOutputFilename(clip, opts);
    const outputPath = resolveSafePath(this.outDir, outputFileName);
    const htmlFileName = `${clip}${opts.theme ? `_${opts.theme}` : ''}.html`;
    const htmlPath = resolveSafePath(this.outDir, htmlFileName);
    const outputRelativePath = `out/${outputFileName}`;

    const now = new Date().toISOString();
    const state: ExportJobState = {
      jobId,
      clip,
      status: 'queued',
      quality: opts.quality,
      ...(opts.theme ? { theme: opts.theme } : {}),
      ...(opts.from !== undefined ? { from: opts.from } : {}),
      ...(opts.to !== undefined ? { to: opts.to } : {}),
      workers: opts.workers,
      percent: 0,
      frame: 0,
      totalFrames: 0,
      etaSec: null,
      outputPath: null,
      outputRelativePath,
      error: null,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    const controller = new AbortController();
    this.jobs.set(jobId, state);
    this.activeByClip.set(clip, jobId);
    this.controllers.set(jobId, controller);

    const runPromise = this.runner({
      jobId,
      projectRoot: this.projectRoot,
      clip,
      contentPath,
      htmlPath,
      outputPath,
      quality: opts.quality,
      ...(opts.theme ? { theme: opts.theme } : {}),
      ...(opts.from !== undefined ? { from: opts.from } : {}),
      ...(opts.to !== undefined ? { to: opts.to } : {}),
      workers: opts.workers,
      ...(opts.fps !== undefined ? { fps: opts.fps } : {}),
      signal: controller.signal,
      onStatus: (nextStatus) => {
        if (state.status === 'cancelled') return;
        state.status = nextStatus;
        state.updatedAt = new Date().toISOString();
      },
      onProgress: (update) => {
        if (state.status === 'cancelled') return;
        state.status = 'rendering';
        state.percent = update.percent;
        state.frame = update.frame;
        if (update.totalFrames > 0) {
          state.totalFrames = update.totalFrames;
        }
        state.etaSec = update.etaSec;
        state.updatedAt = new Date().toISOString();
      },
    });

    void runPromise
      .then(() => {
        if (controller.signal.aborted || state.status === 'cancelled') {
          state.status = 'cancelled';
          state.finishedAt = state.finishedAt ?? new Date().toISOString();
          state.updatedAt = state.finishedAt;
          return;
        }
        const doneAt = new Date().toISOString();
        state.status = 'done';
        state.percent = 100;
        if (state.totalFrames > 0) {
          state.frame = state.totalFrames;
        }
        state.etaSec = 0;
        state.outputPath = outputPath;
        state.outputRelativePath = outputRelativePath;
        state.finishedAt = doneAt;
        state.updatedAt = doneAt;
      })
      .catch((err) => {
        const failedAt = new Date().toISOString();
        if (controller.signal.aborted || state.status === 'cancelled') {
          state.status = 'cancelled';
          state.error = null;
        } else {
          state.status = 'error';
          state.error = formatExportError(err);
        }
        state.finishedAt = failedAt;
        state.updatedAt = failedAt;
      })
      .finally(() => {
        if (this.activeByClip.get(clip) === jobId) {
          this.activeByClip.delete(clip);
        }
        this.controllers.delete(jobId);
      });

    return this.cloneState(state);
  }

  getJob(jobId: string): ExportJobState | null {
    this.assertValidJobId(jobId);
    const state = this.jobs.get(jobId);
    return state ? this.cloneState(state) : null;
  }

  listJobs(): ExportJobState[] {
    return Array.from(this.jobs.values()).map((j) => this.cloneState(j));
  }

  cancelJob(jobId: string): ExportJobState {
    this.assertValidJobId(jobId);
    const state = this.jobs.get(jobId);
    if (!state) {
      throw new ExportNotFoundError(`مهمة التصدير غير موجودة: "${jobId}"`);
    }

    if (state.status === 'done' || state.status === 'error' || state.status === 'cancelled') {
      return this.cloneState(state);
    }

    const now = new Date().toISOString();
    state.status = 'cancelled';
    state.error = null;
    state.etaSec = null;
    state.finishedAt = now;
    state.updatedAt = now;

    if (this.activeByClip.get(state.clip) === jobId) {
      this.activeByClip.delete(state.clip);
    }

    const controller = this.controllers.get(jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    this.controllers.delete(jobId);

    return this.cloneState(state);
  }

  async revealOutput(jobId: string): Promise<{
    jobId: string;
    outputPath: string;
    outputRelativePath: string;
    revealed: boolean;
  }> {
    this.assertValidJobId(jobId);
    const state = this.jobs.get(jobId);
    if (!state) {
      throw new ExportNotFoundError(`مهمة التصدير غير موجودة: "${jobId}"`);
    }
    if (state.status !== 'done' || !state.outputPath || !state.outputRelativePath) {
      throw new ExportBadRequestError('لا يمكن فتح المجلد قبل اكتمال التصدير');
    }

    // Re-verify outputPath is strictly inside `<projectRoot>/out/`
    const rel = path.relative(this.outDir, state.outputPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new PathSecurityError('مرفوض: مسار ملف الإخراج خارج مجلد out/');
    }

    if (this.revealRunner) {
      await this.revealRunner(state.outputPath);
      return {
        jobId,
        outputPath: state.outputPath,
        outputRelativePath: state.outputRelativePath,
        revealed: true,
      };
    }

    if (this.dryRunReveal) {
      return {
        jobId,
        outputPath: state.outputPath,
        outputRelativePath: state.outputRelativePath,
        revealed: false,
      };
    }

    defaultRevealFile(state.outputPath);
    return {
      jobId,
      outputPath: state.outputPath,
      outputRelativePath: state.outputRelativePath,
      revealed: true,
    };
  }

  cancelAll(): void {
    for (const jobId of Array.from(this.controllers.keys())) {
      try {
        this.cancelJob(jobId);
      } catch {
        // Ignore already finished jobs during shutdown
      }
    }
  }

  private assertValidJobId(jobId: string): void {
    if (!VALID_JOB_ID.test(jobId)) {
      throw new PathSecurityError(`معرّف مهمة التصدير غير صالح: "${jobId}"`);
    }
  }

  private cloneState(state: ExportJobState): ExportJobState {
    return { ...state };
  }
}
