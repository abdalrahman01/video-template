import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PathSecurityError, resolveSafePath } from '../paths.js';
import { needsProxy, probeMedia, type MediaMetadata } from './ffprobe.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_FFMPEG_PATH = '/opt/homebrew/bin/ffmpeg';

export type MediaJobStatus = 'queued' | 'processing' | 'ready' | 'error';

export interface MediaJobState {
  mediaKey: string;
  src: string;
  status: MediaJobStatus;
  progress: number;
  metadata?: MediaMetadata;
  waveformPath?: string;
  thumbFiles: string[];
  proxyPath?: string;
  error?: string;
}

export interface WaveformData {
  mediaKey: string;
  duration: number;
  peaks: number[];
}

export interface MediaProcessorOptions {
  projectRoot: string;
  ffmpegBin?: string;
  ffprobeBin?: string;
  waveformBars?: number;
  maxThumbs?: number;
  concurrency?: number;
}

export interface EnqueueMediaOptions {
  /** Relative or display source path stored on job state (defaults to path relative to projectRoot). */
  src?: string;
  /** Force proxy generation even when needsProxy(meta) is false (useful for testing). */
  forceProxy?: boolean;
}

const VALID_MEDIA_KEY = /^[A-Za-z0-9_\-\u0600-\u06FF]+$/;

export function assertValidMediaKey(mediaKey: string): string {
  const trimmed = mediaKey.trim();
  if (!trimmed || !VALID_MEDIA_KEY.test(trimmed)) {
    throw new PathSecurityError(`معرّف الوسيط غير صالح: "${mediaKey}"`);
  }
  return trimmed;
}

/**
 * Resolves the ffmpeg binary path, preferring an explicit option,
 * then `FFMPEG_BIN`, then `/opt/homebrew/bin/ffmpeg`, falling back to `ffmpeg` in PATH.
 */
export function resolveFfmpegBin(explicitBin?: string): string {
  if (explicitBin && explicitBin.trim()) {
    return explicitBin.trim();
  }
  const envBin = process.env.FFMPEG_BIN;
  if (envBin && envBin.trim()) {
    return envBin.trim();
  }
  if (fs.existsSync(DEFAULT_FFMPEG_PATH)) {
    return DEFAULT_FFMPEG_PATH;
  }
  return 'ffmpeg';
}

interface QueuedTask {
  mediaKey: string;
  absoluteSrcPath: string;
  forceProxy: boolean;
}

function computeNormalizedPeaks(pcmBuffer: Buffer, barCount: number): number[] {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount === 0 || barCount <= 0) {
    return new Array<number>(Math.max(0, barCount)).fill(0);
  }

  const rawPeaks = new Array<number>(barCount).fill(0);
  const samplesPerBar = sampleCount / barCount;
  let globalMax = 0;

  for (let bar = 0; bar < barCount; bar++) {
    const startSample = Math.floor(bar * samplesPerBar);
    const endSample = Math.min(sampleCount, Math.max(startSample + 1, Math.floor((bar + 1) * samplesPerBar)));
    let maxAbs = 0;
    for (let s = startSample; s < endSample; s++) {
      const val = Math.abs(pcmBuffer.readInt16LE(s * 2));
      if (val > maxAbs) maxAbs = val;
    }
    const normalized = maxAbs / 32768;
    rawPeaks[bar] = normalized;
    if (normalized > globalMax) globalMax = normalized;
  }

  if (globalMax <= 0) {
    return rawPeaks;
  }

  return rawPeaks.map((p) => Math.round((p / globalMax) * 10000) / 10000);
}

export class MediaProcessor {
  private readonly projectRoot: string;
  private readonly ffmpegBin: string;
  private readonly ffprobeBin?: string;
  private readonly waveformBars: number;
  private readonly maxThumbs: number;
  private readonly concurrency: number;

  private readonly jobs = new Map<string, MediaJobState>();
  private readonly waiters = new Map<string, Array<(state: MediaJobState) => void>>();
  private readonly queue: QueuedTask[] = [];
  private activeCount = 0;

  constructor(options: MediaProcessorOptions) {
    this.projectRoot = path.resolve(options.projectRoot);
    this.ffmpegBin = resolveFfmpegBin(options.ffmpegBin);
    this.ffprobeBin = options.ffprobeBin;
    this.waveformBars = Math.max(16, Math.min(2000, options.waveformBars ?? 240));
    this.maxThumbs = Math.max(1, Math.min(60, options.maxThumbs ?? 12));
    this.concurrency = Math.max(1, options.concurrency ?? 2);
  }

  getCacheDir(mediaKey: string): string {
    const safeKey = assertValidMediaKey(mediaKey);
    return resolveSafePath(this.projectRoot, '.media-cache', safeKey);
  }

  enqueue(
    mediaKey: string,
    absoluteSrcPath: string,
    opts: EnqueueMediaOptions = {},
  ): MediaJobState {
    const safeKey = assertValidMediaKey(mediaKey);
    const resolvedSrc = path.resolve(absoluteSrcPath);
    const relSrc =
      opts.src ??
      path.relative(this.projectRoot, resolvedSrc).split(path.sep).join('/');

    const state: MediaJobState = {
      mediaKey: safeKey,
      src: relSrc,
      status: 'queued',
      progress: 0,
      thumbFiles: [],
    };
    this.jobs.set(safeKey, state);

    // Replace any already-queued entry for the same mediaKey
    const existingIdx = this.queue.findIndex((t) => t.mediaKey === safeKey);
    const task: QueuedTask = {
      mediaKey: safeKey,
      absoluteSrcPath: resolvedSrc,
      forceProxy: Boolean(opts.forceProxy),
    };
    if (existingIdx >= 0) {
      this.queue[existingIdx] = task;
    } else {
      this.queue.push(task);
    }

    this.pumpQueue();
    return this.cloneState(state);
  }

  getStatus(mediaKey: string): MediaJobState | undefined {
    const safeKey = assertValidMediaKey(mediaKey);
    const job = this.jobs.get(safeKey);
    return job ? this.cloneState(job) : undefined;
  }

  listStatuses(): MediaJobState[] {
    return Array.from(this.jobs.values()).map((j) => this.cloneState(j));
  }

  async waitFor(mediaKey: string): Promise<MediaJobState> {
    const safeKey = assertValidMediaKey(mediaKey);
    const current = this.jobs.get(safeKey);
    if (!current) {
      throw new Error(`لا توجد مهمة معالجة مسجلة للوسيط "${safeKey}"`);
    }
    if (current.status === 'ready' || current.status === 'error') {
      return this.cloneState(current);
    }
    return new Promise<MediaJobState>((resolve) => {
      const list = this.waiters.get(safeKey) ?? [];
      list.push(resolve);
      this.waiters.set(safeKey, list);
    });
  }

  async getWaveform(mediaKey: string): Promise<WaveformData | null> {
    const safeKey = assertValidMediaKey(mediaKey);
    const waveformFile = resolveSafePath(
      this.projectRoot,
      '.media-cache',
      safeKey,
      'waveform.json',
    );
    try {
      const raw = await fsp.readFile(waveformFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WaveformData>;
      if (!Array.isArray(parsed.peaks)) return null;
      return {
        mediaKey: safeKey,
        duration: typeof parsed.duration === 'number' ? parsed.duration : 0,
        peaks: parsed.peaks.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  private cloneState(state: MediaJobState): MediaJobState {
    return {
      ...state,
      ...(state.metadata ? { metadata: { ...state.metadata } } : {}),
      thumbFiles: [...state.thumbFiles],
    };
  }

  private notifyWaiters(mediaKey: string, state: MediaJobState): void {
    const list = this.waiters.get(mediaKey);
    if (!list || list.length === 0) return;
    this.waiters.delete(mediaKey);
    const snapshot = this.cloneState(state);
    for (const resolve of list) {
      resolve(snapshot);
    }
  }

  private pumpQueue(): void {
    while (this.activeCount < this.concurrency && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.activeCount++;
      void this.runTask(next).finally(() => {
        this.activeCount--;
        this.pumpQueue();
      });
    }
  }

  private async runTask(task: QueuedTask): Promise<void> {
    const job = this.jobs.get(task.mediaKey);
    if (!job) return;

    job.status = 'processing';
    job.progress = 5;
    job.error = undefined;

    try {
      const cacheDir = this.getCacheDir(task.mediaKey);
      await fsp.mkdir(cacheDir, { recursive: true });

      // Step 1: Probe metadata
      const meta = await probeMedia(task.absoluteSrcPath, {
        ffprobeBin: this.ffprobeBin,
      });
      job.metadata = meta;
      job.progress = 20;

      const shouldGenerateWaveform = meta.hasAudio;
      const shouldGenerateThumbs = meta.kind === 'video';
      const shouldGenerateProxy =
        meta.kind === 'video' && (task.forceProxy || needsProxy(meta));

      // Step 2: Waveform extraction
      if (shouldGenerateWaveform) {
        const waveformPath = await this.extractWaveform(
          task.mediaKey,
          task.absoluteSrcPath,
          cacheDir,
          meta.duration,
        );
        job.waveformPath = path.relative(this.projectRoot, waveformPath).split(path.sep).join('/');
      }
      job.progress = shouldGenerateThumbs || shouldGenerateProxy ? 45 : 95;

      // Step 3: Thumbnail strip for video
      if (shouldGenerateThumbs) {
        const thumbFiles = await this.extractThumbnails(
          task.absoluteSrcPath,
          cacheDir,
          meta.duration,
        );
        job.thumbFiles = thumbFiles;
      }
      job.progress = shouldGenerateProxy ? 70 : 95;

      // Step 4: Lightweight H.264 proxy ONLY when needed (or forced)
      if (shouldGenerateProxy) {
        const proxyPath = await this.generateProxy(
          task.absoluteSrcPath,
          cacheDir,
          meta.hasAudio,
        );
        job.proxyPath = path.relative(this.projectRoot, proxyPath).split(path.sep).join('/');
      }

      job.progress = 100;
      job.status = 'ready';
      this.notifyWaiters(task.mediaKey, job);
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : String(err);
      this.notifyWaiters(task.mediaKey, job);
    }
  }

  private async extractWaveform(
    mediaKey: string,
    absoluteSrcPath: string,
    cacheDir: string,
    duration: number,
  ): Promise<string> {
    const pcmBuffer = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        this.ffmpegBin,
        [
          '-v',
          'error',
          '-i',
          absoluteSrcPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '8000',
          '-f',
          's16le',
          'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutChunks.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrChunks.push(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) {
          resolve(Buffer.concat(stdoutChunks));
        } else {
          const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
          reject(new Error(`فشل استخراج الموجة الصوتية (ffmpeg code ${code}): ${stderrText}`));
        }
      });
    });

    const peaks = computeNormalizedPeaks(pcmBuffer, this.waveformBars);
    const waveformData: WaveformData = {
      mediaKey,
      duration,
      peaks,
    };

    const waveformPath = path.join(cacheDir, 'waveform.json');
    const tmpPath = path.join(cacheDir, `.waveform.${Date.now()}.tmp.json`);
    await fsp.writeFile(tmpPath, JSON.stringify(waveformData), 'utf8');
    await fsp.rename(tmpPath, waveformPath);
    return waveformPath;
  }

  private async extractThumbnails(
    absoluteSrcPath: string,
    cacheDir: string,
    duration: number,
  ): Promise<string[]> {
    const thumbsDir = path.join(cacheDir, 'thumbs');
    await fsp.rm(thumbsDir, { recursive: true, force: true });
    await fsp.mkdir(thumbsDir, { recursive: true });

    const outPattern = path.join(thumbsDir, 'thumb_%03d.jpg');
    const args: string[] = ['-v', 'error', '-y', '-i', absoluteSrcPath];

    if (duration <= 0.15) {
      args.push('-vf', 'scale=320:-2', '-frames:v', '1', '-q:v', '6', outPattern);
    } else {
      const desiredCount = Math.min(this.maxThumbs, Math.max(1, Math.ceil(duration * 2)));
      const fps = Math.max(0.05, desiredCount / duration);
      args.push(
        '-vf',
        `fps=${fps.toFixed(4)},scale=320:-2`,
        '-frames:v',
        String(this.maxThumbs),
        '-q:v',
        '6',
        outPattern,
      );
    }

    await execFileAsync(this.ffmpegBin, args, {
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });

    const entries = await fsp.readdir(thumbsDir);
    return entries.filter((name) => name.endsWith('.jpg')).sort();
  }

  private async generateProxy(
    absoluteSrcPath: string,
    cacheDir: string,
    hasAudio: boolean,
  ): Promise<string> {
    const proxyPath = path.join(cacheDir, 'proxy.mp4');
    const tmpPath = path.join(cacheDir, `.proxy.${Date.now()}.tmp.mp4`);

    const scaleFilter =
      "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'";

    const args: string[] = [
      '-v',
      'error',
      '-y',
      '-i',
      absoluteSrcPath,
      '-vf',
      scaleFilter,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    ];

    if (hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-an');
    }

    args.push(tmpPath);

    try {
      await execFileAsync(this.ffmpegBin, args, {
        timeout: 300_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      await fsp.rename(tmpPath, proxyPath);
      return proxyPath;
    } catch (err) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      throw err;
    }
  }
}
