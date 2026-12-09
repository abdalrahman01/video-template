import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_HOST,
  PathSecurityError,
  assertLoopbackHost,
  canonicalizeContent,
  diffJsonPatch,
  resolveSafePath,
  serializeCanonicalJson,
  startLocalSyncServer,
  type RunningLocalSyncServer,
} from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const tempDirs: string[] = [];
const runningServers: RunningLocalSyncServer[] = [];

async function createTempProjectFixture(): Promise<{
  root: string;
  samplePath: string;
}> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sham-sync-test-'));
  tempDirs.push(root);

  await fsp.mkdir(path.join(root, 'content'), { recursive: true });
  const sampleSrc = path.join(REPO_ROOT, 'content', 'sample.json');
  const sampleDst = path.join(root, 'content', 'sample.json');
  await fsp.copyFile(sampleSrc, sampleDst);

  // Copy read-only project asset directories so /embed and /assets pass strict realpath containment
  for (const dir of ['themes', 'engine', 'components', 'vendor']) {
    const target = path.join(REPO_ROOT, dir);
    if (fs.existsSync(target)) {
      await fsp.cp(target, path.join(root, dir), { recursive: true });
    }
  }

  return { root, samplePath: sampleDst };
}

function connectWs(url: string): Promise<{
  ws: WebSocket;
  nextMessage: (predicate?: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue: Record<string, unknown>[] = [];
    const waiters: Array<{
      predicate: (msg: Record<string, unknown>) => boolean;
      resolve: (msg: Record<string, unknown>) => void;
    }> = [];

    ws.addEventListener('message', (event) => {
      const parsed = JSON.parse(String(event.data)) as Record<string, unknown>;
      const idx = waiters.findIndex((w) => w.predicate(parsed));
      if (idx >= 0) {
        const waiter = waiters.splice(idx, 1)[0]!;
        waiter.resolve(parsed);
      } else {
        queue.push(parsed);
      }
    });

    const nextMessage = (
      predicate: (msg: Record<string, unknown>) => boolean = () => true,
      timeoutMs = 3000,
    ): Promise<Record<string, unknown>> => {
      const queuedIdx = queue.findIndex(predicate);
      if (queuedIdx >= 0) {
        return Promise.resolve(queue.splice(queuedIdx, 1)[0]!);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const pos = waiters.findIndex((w) => w.resolve === wrappedResolve);
          if (pos >= 0) waiters.splice(pos, 1);
          rej(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);
        const wrappedResolve = (msg: Record<string, unknown>) => {
          clearTimeout(timer);
          res(msg);
        };
        waiters.push({ predicate, resolve: wrappedResolve });
      });
    };

    ws.addEventListener('open', () => resolve({ ws, nextMessage }), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop()!;
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe('@video-editor/server — security & canonical JSON', () => {
  it('defaults to 127.0.0.1 and rejects non-loopback hosts', () => {
    expect(DEFAULT_HOST).toBe('127.0.0.1');
    expect(assertLoopbackHost('127.0.0.1')).toBe('127.0.0.1');
    expect(assertLoopbackHost('localhost')).toBe('127.0.0.1');
    expect(() => assertLoopbackHost('0.0.0.0')).toThrow();
    expect(() => assertLoopbackHost('192.168.1.5')).toThrow();
  });

  it('rejects path traversal outside project root', () => {
    expect(() => resolveSafePath(REPO_ROOT, '..', 'etc', 'passwd')).toThrow(PathSecurityError);
    expect(() => resolveSafePath(REPO_ROOT, 'content', '../../AGENTS.md')).toThrow(PathSecurityError);
  });

  it('serializes content JSON with stable top-level and item key ordering', () => {
    const unordered = {
      scenes: [
        {
          items: [{ text: 'مرحباً', type: 'caption', at: 1.5, id: 'it_1' }],
          from: 0,
          layout: 'card',
          to: 5,
          id: 'sc_0',
        },
      ],
      meta: { duration: 5, title: 'اختبار' },
      version: 1,
    };
    const canonical = canonicalizeContent(unordered);
    expect(Object.keys(canonical)).toEqual(['version', 'meta', 'scenes']);
    expect(Object.keys(canonical.meta)).toEqual(['title', 'duration']);
    expect(Object.keys(canonical.scenes[0]!)).toEqual(['id', 'layout', 'from', 'to', 'items']);
    expect(Object.keys(canonical.scenes[0]!.items[0]!)).toEqual(['id', 'type', 'at', 'text']);
    expect(serializeCanonicalJson(unordered).endsWith('\n')).toBe(true);
  });
});

describe('@video-editor/server — round-trip, live sync (< 1s), conflict & viewer', () => {
  it('preserves sample.json byte-for-byte on no-op round-trip save', async () => {
    const { root, samplePath } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const originalBytes = await fsp.readFile(samplePath, 'utf8');
    const getRes = await fetch(`${server.url}/api/clips/sample`);
    expect(getRes.status).toBe(200);
    const doc = (await getRes.json()) as {
      revision: number;
      valid: boolean;
      content: Record<string, unknown>;
    };
    expect(doc.valid).toBe(true);

    const putRes = await fetch(`${server.url}/api/clips/sample`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision: doc.revision, content: doc.content }),
    });
    expect(putRes.status).toBe(200);
    const saveBody = (await putRes.json()) as { status: string; changed: boolean };
    expect(saveBody.status).toBe('saved');
    expect(saveBody.changed).toBe(false);

    const afterBytes = await fsp.readFile(samplePath, 'utf8');
    expect(afterBytes).toBe(originalBytes);
  });

  it('applies JSON Patch and writes canonical JSON to disk', async () => {
    const { root, samplePath } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const getRes = await fetch(`${server.url}/api/clips/sample`);
    const initial = (await getRes.json()) as { revision: number; content: { meta: { title: string } } };

    const patchRes = await fetch(`${server.url}/api/clips/sample/patch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseRevision: initial.revision,
        ops: [{ op: 'replace', path: '/meta/title', value: 'عنوان محدّث عبر المحرر' }],
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      status: string;
      revision: number;
      changed: boolean;
    };
    expect(patched.status).toBe('applied');
    expect(patched.changed).toBe(true);
    expect(patched.revision).toBe(initial.revision + 1);

    const diskJson = JSON.parse(await fsp.readFile(samplePath, 'utf8')) as {
      meta: { title: string };
    };
    expect(diskJson.meta.title).toBe('عنوان محدّث عبر المحرر');
  });

  it('broadcasts external disk edits over WebSocket in under 1 second', async () => {
    const { root, samplePath } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const wsUrl = server.url.replace(/^http/, 'ws') + '/ws?clip=sample';
    const { ws, nextMessage } = await connectWs(wsUrl);

    const initMsg = await nextMessage((m) => m.type === 'init');
    expect(initMsg.valid).toBe(true);
    expect(initMsg.clip).toBe('sample');

    // Simulate external save by Copilot / VS Code
    const diskDoc = JSON.parse(await fsp.readFile(samplePath, 'utf8')) as {
      meta: { title: string };
    };
    const nextDoc = structuredClone(diskDoc);
    nextDoc.meta.title = 'تعديل خارجي من Copilot';

    const t0 = performance.now();
    await fsp.writeFile(samplePath, JSON.stringify(nextDoc, null, 2) + '\n', 'utf8');

    const updateMsg = await nextMessage((m) => m.type === 'external_update', 2000);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(1000);
    expect(updateMsg.clip).toBe('sample');
    expect(Array.isArray(updateMsg.ops)).toBe(true);
    expect(updateMsg.ops).toEqual(diffJsonPatch(diskDoc, nextDoc));

    ws.close();
  });

  it('enforces File-Wins + Alert on stale revision conflict', async () => {
    const { root, samplePath } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const initial = (await (await fetch(`${server.url}/api/clips/sample`)).json()) as {
      revision: number;
      content: { meta: { title: string } };
    };

    // External edit happens while user is dragging
    const externalDoc = structuredClone(initial.content);
    externalDoc.meta.title = 'نسخة القرص الفائزة';
    await fsp.writeFile(samplePath, JSON.stringify(externalDoc, null, 2) + '\n', 'utf8');

    // Give watcher/store a moment, then attempt stale patch with old revision
    const stalePatchRes = await fetch(`${server.url}/api/clips/sample/patch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseRevision: initial.revision,
        ops: [{ op: 'replace', path: '/meta/title', value: 'تعديل متعارض' }],
      }),
    });

    expect(stalePatchRes.status).toBe(409);
    const conflictBody = (await stalePatchRes.json()) as {
      status: string;
      message: string;
      content: { meta: { title: string } };
      discardedOps: unknown[];
    };
    expect(conflictBody.status).toBe('conflict');
    expect(conflictBody.message).toContain('نسخة القرص');
    expect(conflictBody.content.meta.title).toBe('نسخة القرص الفائزة');
    expect(conflictBody.discardedOps).toHaveLength(1);
  });

  it('keeps lastValidContent alive and broadcasts validation_error when disk file becomes invalid', async () => {
    const { root, samplePath } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const wsUrl = server.url.replace(/^http/, 'ws') + '/ws?clip=sample';
    const { ws, nextMessage } = await connectWs(wsUrl);
    await nextMessage((m) => m.type === 'init');

    // Write broken JSON externally
    await fsp.writeFile(samplePath, '{ invalid json', 'utf8');
    const errMsg = await nextMessage((m) => m.type === 'validation_error', 2000);
    expect(errMsg.lastValidContent).toBeTruthy();
    expect(Array.isArray(errMsg.issues)).toBe(true);

    // Embed page still renders lastValidContent cleanly instead of crashing
    const embedRes = await fetch(`${server.url}/embed/sample`);
    expect(embedRes.status).toBe(200);
    const embedHtml = await embedRes.text();
    expect(embedHtml).toContain('Engine.boot(');

    ws.close();
  });

  it('serves live viewer HTML, embed iframe HTML, and blocks unauthorized asset paths', async () => {
    const { root } = await createTempProjectFixture();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0, debounceMs: 20 });
    runningServers.push(server);

    const viewerRes = await fetch(`${server.url}/`);
    expect(viewerRes.status).toBe(200);
    const viewerHtml = await viewerRes.text();
    expect(viewerHtml).toContain('dir="rtl"');
    expect(viewerHtml).toContain('id="engineFrame"');
    expect(viewerHtml).toContain('/embed/sample');

    const embedRes = await fetch(`${server.url}/embed/sample?theme=ababil`);
    expect(embedRes.status).toBe(200);
    const embedHtml = await embedRes.text();
    expect(embedHtml).toContain('--c-bg:');
    expect(embedHtml).toContain('Engine.boot(');
    expect(embedHtml).toContain('video-engine-embed');

    // Blocked directory outside allowed asset roots
    const forbiddenRes = await fetch(`${server.url}/assets/content/sample.json`);
    expect(forbiddenRes.status).toBe(403);

    // HTTP Range requests (206 Partial Content) for smooth video seeking & playback
    const rangeRes = await fetch(`${server.url}/assets/engine/core.js`, {
      headers: { Range: 'bytes=0-63' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 0-63\/\d+$/);
    const partialBytes = await rangeRes.arrayBuffer();
    expect(partialBytes.byteLength).toBe(64);
    expect(viewerHtml).toContain('scene-chip.active');
    expect(viewerHtml).toContain('updateActiveScene');
  });
});
