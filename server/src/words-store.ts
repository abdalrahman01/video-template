import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  parseAiStudioTranscriptInput,
  validateWordsTranscript,
  type ValidationIssue,
  type WordsTranscript,
} from '@video-editor/schema';
import { PathSecurityError, normalizeClipName, resolveSafePath } from './paths.js';

export interface WordsDocumentState {
  readonly clip: string;
  readonly exists: boolean;
  readonly relativePath: string;
  readonly document: WordsTranscript | null;
  readonly issues: readonly ValidationIssue[];
  readonly parseError: string | null;
}

export type SaveWordsResult =
  | {
      readonly status: 'saved';
      readonly document: WordsTranscript;
    }
  | {
      readonly status: 'invalid';
      readonly issues: readonly ValidationIssue[];
    };

export interface WordsRoutesOptions {
  readonly wordsStore: WordsStore;
}

export interface WordsRouteHandler {
  handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('حجم الطلب يتجاوز الحد المسموح (10MB)');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export class WordsStore {
  private readonly projectRoot: string;

  constructor(projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
  }

  private resolveWordsFile(clipName: string): {
    clip: string;
    filePath: string;
    relativePath: string;
  } {
    const clip = normalizeClipName(clipName);
    const contentDir = resolveSafePath(this.projectRoot, 'content');
    const filePath = resolveSafePath(contentDir, `${clip}.words.json`);
    return {
      clip,
      filePath,
      relativePath: `content/${clip}.words.json`,
    };
  }

  private async atomicWrite(filePath: string, text: string): Promise<void> {
    const dir = path.dirname(filePath);
    await fsp.mkdir(dir, { recursive: true });
    const tmpName = `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 8)}.tmp`;
    const tmpPath = path.join(dir, tmpName);
    await fsp.writeFile(tmpPath, text, 'utf8');
    await fsp.rename(tmpPath, filePath);
  }

  async getWords(clipName: string): Promise<WordsDocumentState> {
    const { clip, filePath, relativePath } = this.resolveWordsFile(clipName);

    let raw: string;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return {
          clip,
          exists: false,
          relativePath,
          document: null,
          issues: [],
          parseError: null,
        };
      }
      throw err;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        clip,
        exists: true,
        relativePath,
        document: null,
        issues: [{ path: '(root)', message: `خطأ في صيغة JSON: ${msg}`, code: 'json_parse' }],
        parseError: msg,
      };
    }

    const validation = validateWordsTranscript(parsed);
    if (!validation.valid || !validation.data) {
      return {
        clip,
        exists: true,
        relativePath,
        document: null,
        issues: validation.issues,
        parseError: null,
      };
    }

    return {
      clip,
      exists: true,
      relativePath,
      document: validation.data,
      issues: [],
      parseError: null,
    };
  }

  async saveWords(clipName: string, input: unknown): Promise<SaveWordsResult> {
    const { filePath } = this.resolveWordsFile(clipName);
    const validation = validateWordsTranscript(input);
    if (!validation.valid || !validation.data) {
      return {
        status: 'invalid',
        issues: validation.issues,
      };
    }

    const doc: WordsTranscript = validation.data;
    const serialized = `${JSON.stringify(doc, null, 2)}\n`;
    await this.atomicWrite(filePath, serialized);

    return {
      status: 'saved',
      document: doc,
    };
  }
}

export function createWordsRoutes({ wordsStore }: WordsRoutesOptions): WordsRouteHandler {
  return {
    async handleRequest(
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
    ): Promise<boolean> {
      const method = req.method ?? 'GET';
      const pathname = decodeURIComponent(url.pathname);
      const match = pathname.match(/^\/api\/clips\/([^/]+)\/words$/);
      if (!match) {
        return false;
      }

      if (method !== 'GET' && method !== 'PUT') {
        return false;
      }

      const clipName = match[1]!;

      try {
        if (method === 'GET') {
          const state = await wordsStore.getWords(clipName);
          sendJson(res, 200, state);
          return true;
        }

        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'تعذّر قراءة جسم الطلب',
          });
          return true;
        }

        let payload: unknown = body;
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          const obj = body as Record<string, unknown>;
          if (typeof obj.rawText === 'string') {
            const parsed = parseAiStudioTranscriptInput(obj.rawText);
            if (!parsed.ok) {
              sendJson(res, 422, {
                status: 'invalid',
                error: parsed.error,
                issues: parsed.issues,
              });
              return true;
            }
            payload = parsed.document;
          } else if ('document' in obj) {
            payload = obj.document;
          }
        }

        const result = await wordsStore.saveWords(clipName, payload);
        if (result.status === 'saved') {
          sendJson(res, 200, result);
          return true;
        }
        sendJson(res, 422, result);
        return true;
      } catch (err) {
        if (err instanceof PathSecurityError) {
          sendJson(res, err.statusCode, { error: err.message });
          return true;
        }
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
        return true;
      }
    },
  };
}
