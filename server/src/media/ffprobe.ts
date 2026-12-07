import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_FFPROBE_PATH = '/opt/homebrew/bin/ffprobe';

export type MediaKind = 'video' | 'image' | 'audio';
export type MediaOrientation = 'portrait' | 'landscape' | 'square';

export interface MediaMetadata {
  kind: MediaKind;
  duration: number;
  width?: number;
  height?: number;
  rotation?: number;
  orientation?: MediaOrientation;
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  hasAudio: boolean;
  sizeBytes: number;
}

export interface ProbeMediaOptions {
  ffprobeBin?: string;
  timeoutMs?: number;
}

interface FfprobeSideData {
  rotation?: number | string;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  nb_frames?: string;
  tags?: Record<string, string | undefined>;
  disposition?: Record<string, number | undefined>;
  side_data_list?: FfprobeSideData[];
}

interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: FfprobeFormat;
}

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.tiff',
  '.tif',
  '.avif',
  '.svg',
]);

const IMAGE_CODECS = new Set(['mjpeg', 'png', 'webp', 'bmp', 'gif', 'tiff', 'svg', 'avif']);

const PROXY_REQUIRED_CODECS = new Set(['hevc', 'h265', 'h.265', 'av1', 'av01']);

/**
 * Resolves the ffprobe binary path, preferring an explicit option,
 * then `FFPROBE_BIN`, then `/opt/homebrew/bin/ffprobe`, falling back to `ffprobe` in PATH.
 */
export function resolveFfprobeBin(explicitBin?: string): string {
  if (explicitBin && explicitBin.trim()) {
    return explicitBin.trim();
  }
  const envBin = process.env.FFPROBE_BIN;
  if (envBin && envBin.trim()) {
    return envBin.trim();
  }
  if (fs.existsSync(DEFAULT_FFPROBE_PATH)) {
    return DEFAULT_FFPROBE_PATH;
  }
  return 'ffprobe';
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || raw === '0/0') return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
      return Math.round((num / den) * 1000) / 1000;
    }
    return undefined;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) / 1000 : undefined;
}

function parseRotation(stream: FfprobeStream): number {
  const tagRotate = stream.tags?.rotate;
  if (tagRotate !== undefined) {
    const parsed = Number(tagRotate);
    if (Number.isFinite(parsed)) {
      return ((Math.round(parsed) % 360) + 360) % 360;
    }
  }
  if (Array.isArray(stream.side_data_list)) {
    for (const side of stream.side_data_list) {
      if (side.rotation !== undefined) {
        const parsed = Number(side.rotation);
        if (Number.isFinite(parsed)) {
          return ((Math.round(parsed) % 360) + 360) % 360;
        }
      }
    }
  }
  return 0;
}

function computeOrientation(
  width: number | undefined,
  height: number | undefined,
  rotation: number,
): MediaOrientation | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const swapped = rotation === 90 || rotation === 270;
  const effWidth = swapped ? height : width;
  const effHeight = swapped ? width : height;
  if (effWidth === effHeight) return 'square';
  return effHeight > effWidth ? 'portrait' : 'landscape';
}

function parseDuration(raw?: string): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : 0;
}

/**
 * Probes a local media file with ffprobe and returns structured metadata.
 */
export async function probeMedia(
  filePath: string,
  options: ProbeMediaOptions = {},
): Promise<MediaMetadata> {
  const stat = await fsp.stat(filePath);
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.svg') {
    return {
      kind: 'image',
      duration: 0,
      hasAudio: false,
      sizeBytes: stat.size,
    };
  }

  const ffprobeBin = resolveFfprobeBin(options.ffprobeBin);
  const { stdout } = await execFileAsync(
    ffprobeBin,
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    {
      timeout: options.timeoutMs ?? 15_000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );

  const parsed = JSON.parse(stdout || '{}') as FfprobeOutput;
  const streams = parsed.streams ?? [];
  const format = parsed.format ?? {};

  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
  );
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const hasAudio = Boolean(audioStream);

  const videoCodec = videoStream?.codec_name?.toLowerCase();
  const audioCodec = audioStream?.codec_name?.toLowerCase();

  const formatName = (format.format_name ?? '').toLowerCase();
  const isImageByExt = IMAGE_EXTENSIONS.has(ext);
  const isImageByStream =
    Boolean(videoStream) &&
    !hasAudio &&
    ((videoCodec !== undefined && IMAGE_CODECS.has(videoCodec)) ||
      formatName.includes('image2') ||
      formatName.endsWith('_pipe'));

  let kind: MediaKind;
  if (isImageByExt || isImageByStream) {
    kind = 'image';
  } else if (videoStream) {
    kind = 'video';
  } else {
    kind = 'audio';
  }

  const duration =
    kind === 'image'
      ? 0
      : parseDuration(format.duration) ||
        parseDuration(videoStream?.duration) ||
        parseDuration(audioStream?.duration);

  const width = videoStream?.width && videoStream.width > 0 ? videoStream.width : undefined;
  const height = videoStream?.height && videoStream.height > 0 ? videoStream.height : undefined;
  const rotation = videoStream ? parseRotation(videoStream) : undefined;
  const orientation = computeOrientation(width, height, rotation ?? 0);
  const fps =
    kind === 'video' && videoStream
      ? parseFrameRate(videoStream.avg_frame_rate) ?? parseFrameRate(videoStream.r_frame_rate)
      : undefined;

  const sizeBytes = stat.size || (format.size ? Number(format.size) : 0);

  return {
    kind,
    duration,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(orientation !== undefined ? { orientation } : {}),
    ...(videoCodec !== undefined ? { videoCodec } : {}),
    ...(audioCodec !== undefined ? { audioCodec } : {}),
    ...(fps !== undefined ? { fps } : {}),
    hasAudio,
    sizeBytes,
  };
}

/**
 * Returns true ONLY when a lightweight H.264 preview proxy is needed:
 * - Video uses HEVC/H.265 or AV1 codec, OR
 * - Video resolution exceeds 1920px on the longest side (e.g. 4K).
 * Normal H.264 videos <= 1080p return false.
 */
export function needsProxy(meta: MediaMetadata): boolean {
  if (meta.kind !== 'video') {
    return false;
  }
  const codec = meta.videoCodec?.toLowerCase();
  if (codec && PROXY_REQUIRED_CODECS.has(codec)) {
    return true;
  }
  const longestSide = Math.max(meta.width ?? 0, meta.height ?? 0);
  if (longestSide > 1920) {
    return true;
  }
  return false;
}
