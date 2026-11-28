import path from 'node:path';

export const DEFAULT_HOST = '127.0.0.1' as const;
export const DEFAULT_PORT = 4173;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Ensures the local server only ever binds to a loopback interface.
 * Rejects 0.0.0.0, LAN IPs, or arbitrary hostnames per AGENTS.md.
 */
export function assertLoopbackHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `ممنوع تشغيل الخادم المحلي على العنوان "${host}". يُسمح فقط بالعنوان المحلي (127.0.0.1 / localhost).`,
    );
  }
  return normalized === 'localhost' ? '127.0.0.1' : normalized;
}

/**
 * Resolves a path strictly inside `rootDir`, preventing path traversal
 * (`..`, null bytes, or absolute escapes).
 */
export function resolveSafePath(rootDir: string, ...segments: string[]): string {
  const root = path.resolve(rootDir);
  for (const seg of segments) {
    if (seg.includes('\0')) {
      throw new PathSecurityError('مسار غير صالح يحتوي على بايت فارغ');
    }
  }
  const candidate = path.resolve(root, ...segments);
  const rel = path.relative(root, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new PathSecurityError(`مرفوض: محاولة الوصول خارج مجلد المشروع (${segments.join('/')})`);
  }
  return candidate;
}

const VALID_CLIP_NAME = /^[A-Za-z0-9_\-\u0600-\u06FF]+(?:\.json)?$/;

/**
 * Normalizes a clip name (e.g. "sample" or "sample.json") and returns
 * its validated file path under `<projectRoot>/content/<clip>.json`.
 */
export function normalizeClipName(clipName: string): string {
  const trimmed = clipName.trim();
  if (!trimmed || !VALID_CLIP_NAME.test(trimmed)) {
    throw new PathSecurityError(`اسم المقطع غير صالح: "${clipName}"`);
  }
  if (trimmed.endsWith('.words.json')) {
    throw new PathSecurityError('هذا المسار مخصص لملفات المحتوى فقط وليس لملفات الكلمات (.words.json)');
  }
  return trimmed.endsWith('.json') ? trimmed.slice(0, -5) : trimmed;
}

export function resolveContentFile(projectRoot: string, clipName: string): {
  clip: string;
  filePath: string;
  relativePath: string;
} {
  const clip = normalizeClipName(clipName);
  const contentDir = resolveSafePath(projectRoot, 'content');
  const filePath = resolveSafePath(contentDir, `${clip}.json`);
  return {
    clip,
    filePath,
    relativePath: `content/${clip}.json`,
  };
}

export class PathSecurityError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'PathSecurityError';
  }
}
