import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { validateContent, type ValidationIssue } from '@video-editor/schema';
import { canonicalizeContent, serializeCanonicalJson } from './canonical-json.js';
import { applyJsonPatch, deepEqual, diffJsonPatch, type JsonPatchOp } from './json-patch.js';
import { resolveContentFile, resolveSafePath } from './paths.js';

export interface ContentDocumentState {
  clip: string;
  relativePath: string;
  revision: number;
  hash: string;
  raw: string;
  valid: boolean;
  content: Record<string, unknown> | null;
  lastValidContent: Record<string, unknown> | null;
  issues: readonly ValidationIssue[];
  parseError: string | null;
}

export type ExternalChangeEvent =
  | {
      type: 'external_update';
      clip: string;
      revision: number;
      ops: JsonPatchOp[];
      content: Record<string, unknown>;
      detectedAt: number;
    }
  | {
      type: 'validation_error';
      clip: string;
      revision: number;
      parseError: string | null;
      issues: readonly ValidationIssue[];
      lastValidContent: Record<string, unknown> | null;
      detectedAt: number;
    };

export type PatchApplyResult =
  | {
      status: 'applied';
      revision: number;
      content: Record<string, unknown>;
      ops: JsonPatchOp[];
      changed: boolean;
    }
  | {
      status: 'conflict';
      message: string;
      currentRevision: number;
      content: Record<string, unknown> | null;
      discardedOps: readonly JsonPatchOp[];
    }
  | {
      status: 'invalid';
      message: string;
      issues: readonly ValidationIssue[];
    };

export type PutSaveResult =
  | {
      status: 'saved';
      revision: number;
      content: Record<string, unknown>;
      ops: JsonPatchOp[];
      changed: boolean;
    }
  | {
      status: 'conflict';
      message: string;
      currentRevision: number;
      content: Record<string, unknown> | null;
    }
  | {
      status: 'invalid';
      message: string;
      issues: readonly ValidationIssue[];
    };

interface TrackedClip {
  state: ContentDocumentState;
  lastSelfWriteHash: string | null;
  lastSelfWriteAt: number;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function parseAndValidate(
  clip: string,
  relativePath: string,
  raw: string,
  revision: number,
  previousValid: Record<string, unknown> | null,
): ContentDocumentState {
  const hash = sha256(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      clip,
      relativePath,
      revision,
      hash,
      raw,
      valid: false,
      content: null,
      lastValidContent: previousValid,
      issues: [{ path: '$', message: `خطأ في صيغة JSON: ${msg}`, code: 'json_parse' }],
      parseError: msg,
    };
  }

  const validation = validateContent(parsed);
  if (!validation.ok) {
    return {
      clip,
      relativePath,
      revision,
      hash,
      raw,
      valid: false,
      content: null,
      lastValidContent: previousValid,
      issues: validation.errors,
      parseError: null,
    };
  }

  const content = parsed as Record<string, unknown>;
  return {
    clip,
    relativePath,
    revision,
    hash,
    raw,
    valid: true,
    content,
    lastValidContent: content,
    issues: [],
    parseError: null,
  };
}

export class ContentStore {
  private readonly projectRoot: string;
  private readonly clips = new Map<string, TrackedClip>();
  private readonly listeners = new Set<(event: ExternalChangeEvent) => void>();
  private watcher: fs.FSWatcher | null = null;
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly debounceMs: number;

  constructor(projectRoot: string, opts: { debounceMs?: number } = {}) {
    this.projectRoot = path.resolve(projectRoot);
    this.debounceMs = opts.debounceMs ?? 35;
  }

  onExternalChange(listener: (event: ExternalChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async listClips(): Promise<string[]> {
    const contentDir = resolveSafePath(this.projectRoot, 'content');
    const entries = await fsp.readdir(contentDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.json') && !e.name.endsWith('.words.json'))
      .map((e) => e.name.slice(0, -5))
      .sort();
  }

  async getClip(clipName: string): Promise<ContentDocumentState> {
    const { clip, filePath, relativePath } = resolveContentFile(this.projectRoot, clipName);
    const existing = this.clips.get(clip);
    const raw = await fsp.readFile(filePath, 'utf8');
    const hash = sha256(raw);

    if (existing && existing.state.hash === hash) {
      return existing.state;
    }

    const nextRevision = existing ? existing.state.revision + 1 : 1;
    const state = parseAndValidate(
      clip,
      relativePath,
      raw,
      nextRevision,
      existing?.state.lastValidContent ?? null,
    );
    this.clips.set(clip, {
      state,
      lastSelfWriteHash: existing?.lastSelfWriteHash ?? null,
      lastSelfWriteAt: existing?.lastSelfWriteAt ?? 0,
    });
    return state;
  }

  private async atomicWrite(filePath: string, text: string): Promise<void> {
    const dir = path.dirname(filePath);
    const tmpName = `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 8)}.tmp`;
    const tmpPath = path.join(dir, tmpName);
    await fsp.writeFile(tmpPath, text, 'utf8');
    await fsp.rename(tmpPath, filePath);
  }

  /**
   * Saves full content document with deterministic key ordering.
   * Round-trip guarantee: if the document is semantically identical to what is on disk,
   * the disk file is left untouched byte-for-byte.
   */
  async saveClip(
    clipName: string,
    nextDoc: unknown,
    opts: { baseRevision?: number } = {},
  ): Promise<PutSaveResult> {
    const { clip, filePath, relativePath } = resolveContentFile(this.projectRoot, clipName);
    const current = await this.getClip(clip);

    if (opts.baseRevision !== undefined && opts.baseRevision !== current.revision) {
      return {
        status: 'conflict',
        message: 'تغيّر الملف على القرص من خارج المحرر — تم اعتماد نسخة القرص.',
        currentRevision: current.revision,
        content: current.valid ? current.content : current.lastValidContent,
      };
    }

    const validation = validateContent(nextDoc);
    if (!validation.ok) {
      return {
        status: 'invalid',
        message: 'الملف لا يطابق مخطط المحتوى',
        issues: validation.errors,
      };
    }

    const nextContent = nextDoc as Record<string, unknown>;
    if (current.valid && current.content && deepEqual(current.content, nextContent)) {
      return {
        status: 'saved',
        revision: current.revision,
        content: current.content,
        ops: [],
        changed: false,
      };
    }

    const canonical = canonicalizeContent(nextContent);
    const serialized = serializeCanonicalJson(canonical);
    const ops = current.content ? diffJsonPatch(current.content, canonical) : [];

    const nextRevision = current.revision + 1;
    const hash = sha256(serialized);
    const tracked = this.clips.get(clip);
    if (tracked) {
      tracked.lastSelfWriteHash = hash;
      tracked.lastSelfWriteAt = Date.now();
    }

    await this.atomicWrite(filePath, serialized);

    const nextState: ContentDocumentState = {
      clip,
      relativePath,
      revision: nextRevision,
      hash,
      raw: serialized,
      valid: true,
      content: canonical,
      lastValidContent: canonical,
      issues: [],
      parseError: null,
    };

    this.clips.set(clip, {
      state: nextState,
      lastSelfWriteHash: hash,
      lastSelfWriteAt: Date.now(),
    });

    return {
      status: 'saved',
      revision: nextRevision,
      content: canonical,
      ops,
      changed: true,
    };
  }

  /**
   * Applies RFC 6902 JSON Patch operations against the current file on disk.
   * Implements the "File Wins + Alert" conflict strategy when `baseRevision` is stale.
   */
  async applyPatchToClip(
    clipName: string,
    ops: readonly JsonPatchOp[],
    opts: { baseRevision?: number } = {},
  ): Promise<PatchApplyResult> {
    const { clip } = resolveContentFile(this.projectRoot, clipName);
    const current = await this.getClip(clip);

    if (opts.baseRevision !== undefined && opts.baseRevision !== current.revision) {
      return {
        status: 'conflict',
        message: 'تغيّر الملف على القرص من خارج المحرر — تم اعتماد نسخة القرص وتجاهل التعديل المتعارض.',
        currentRevision: current.revision,
        content: current.valid ? current.content : current.lastValidContent,
        discardedOps: ops,
      };
    }

    if (!current.valid || !current.content) {
      return {
        status: 'invalid',
        message: 'لا يمكن تطبيق تعديل على ملف يحتوي حالياً على أخطاء صيغة أو مخطط.',
        issues: current.issues,
      };
    }

    let patched: Record<string, unknown>;
    try {
      patched = applyJsonPatch(current.content, ops);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        status: 'invalid',
        message: `فشل تطبيق عملية JSON Patch: ${msg}`,
        issues: [{ path: '$', message: msg, code: 'json_patch' }],
      };
    }

    const saveRes = await this.saveClip(clip, patched, { baseRevision: current.revision });
    if (saveRes.status === 'invalid') {
      return saveRes;
    }
    if (saveRes.status === 'conflict') {
      return {
        status: 'conflict',
        message: saveRes.message,
        currentRevision: saveRes.currentRevision,
        content: saveRes.content,
        discardedOps: ops,
      };
    }

    return {
      status: 'applied',
      revision: saveRes.revision,
      content: saveRes.content,
      ops: saveRes.ops,
      changed: saveRes.changed,
    };
  }

  startWatching(): void {
    if (this.watcher) return;
    const contentDir = resolveSafePath(this.projectRoot, 'content');
    this.watcher = fs.watch(contentDir, (_eventType, filename) => {
      if (!filename) return;
      const name = String(filename);
      if (!name.endsWith('.json') || name.endsWith('.words.json') || name.startsWith('.')) {
        return;
      }
      const clip = name.slice(0, -5);
      const prevTimer = this.debounceTimers.get(clip);
      if (prevTimer) clearTimeout(prevTimer);

      const timer = setTimeout(() => {
        this.debounceTimers.delete(clip);
        void this.handleDiskChange(clip);
      }, this.debounceMs);
      this.debounceTimers.set(clip, timer);
    });
  }

  stopWatching(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
  }

  private async handleDiskChange(clipName: string): Promise<void> {
    let filePath: string;
    let relativePath: string;
    let clip: string;
    try {
      const resolved = resolveContentFile(this.projectRoot, clipName);
      clip = resolved.clip;
      filePath = resolved.filePath;
      relativePath = resolved.relativePath;
    } catch {
      return;
    }

    let raw: string;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch {
      return;
    }

    const hash = sha256(raw);
    const tracked = this.clips.get(clip);

    // Ignore events caused by our own atomic writes or unchanged content
    if (tracked && tracked.state.hash === hash) {
      return;
    }
    if (
      tracked &&
      tracked.lastSelfWriteHash === hash &&
      Date.now() - tracked.lastSelfWriteAt < 2000
    ) {
      return;
    }

    const prevContent = tracked?.state.valid ? tracked.state.content : tracked?.state.lastValidContent ?? null;
    const nextRevision = tracked ? tracked.state.revision + 1 : 1;
    const nextState = parseAndValidate(clip, relativePath, raw, nextRevision, prevContent);

    this.clips.set(clip, {
      state: nextState,
      lastSelfWriteHash: tracked?.lastSelfWriteHash ?? null,
      lastSelfWriteAt: tracked?.lastSelfWriteAt ?? 0,
    });

    const detectedAt = Date.now();
    const event: ExternalChangeEvent = nextState.valid && nextState.content
      ? {
          type: 'external_update',
          clip,
          revision: nextState.revision,
          ops: prevContent ? diffJsonPatch(prevContent, nextState.content) : [],
          content: nextState.content,
          detectedAt,
        }
      : {
          type: 'validation_error',
          clip,
          revision: nextState.revision,
          parseError: nextState.parseError,
          issues: nextState.issues,
          lastValidContent: nextState.lastValidContent,
          detectedAt,
        };

    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
