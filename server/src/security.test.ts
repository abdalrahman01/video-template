import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_HOST,
  PathSecurityError,
  assertLoopbackHost,
  normalizeClipName,
  resolveContentFile,
  resolveSafePath,
  startLocalSyncServer,
  type RunningLocalSyncServer,
} from './index.js';
import { MediaProcessor, assertValidMediaKey } from './media/processor.js';
import { createMediaRoutes } from './media/routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const tempDirs: string[] = [];
const runningServers: RunningLocalSyncServer[] = [];
const rawServers: http.Server[] = [];

async function createIsolatedProject(): Promise<{
  root: string;
  outsideDir: string;
  outsideSecretPath: string;
}> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sham-sec-proj-'));
  const outsideDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sham-sec-outside-'));
  tempDirs.push(root, outsideDir);

  const outsideSecretPath = path.join(outsideDir, 'secret.txt');
  await fsp.writeFile(outsideSecretPath, 'TOP_SECRET_OUTSIDE_PROJECT', 'utf8');

  // Create minimal project structure with real directories (no symlinks to repo)
  await fsp.mkdir(path.join(root, 'content'), { recursive: true });
  await fsp.mkdir(path.join(root, 'media'), { recursive: true });
  await fsp.mkdir(path.join(root, 'server', 'src'), { recursive: true });
  await fsp.mkdir(path.join(root, '.git'), { recursive: true });

  const sampleSrc = path.join(REPO_ROOT, 'content', 'sample.json');
  await fsp.copyFile(sampleSrc, path.join(root, 'content', 'sample.json'));
  await fsp.writeFile(path.join(root, 'media', 'allowed.txt'), 'PUBLIC_MEDIA_OK', 'utf8');
  await fsp.writeFile(path.join(root, 'server', 'src', 'index.ts'), 'INTERNAL_SERVER_CODE', 'utf8');
  await fsp.writeFile(path.join(root, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n', 'utf8');

  return { root, outsideDir, outsideSecretPath };
}

/**
 * Sends a raw HTTP request without client-side URL normalization so encoded
 * and raw `..` traversal payloads reach the server verbatim.
 */
function rawHttpRequest(
  port: number,
  rawPath: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        agent: false,
        method: options.method ?? 'GET',
        path: rawPath,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

/**
 * Attempts a raw WebSocket upgrade request and returns the HTTP status line.
 */
function rawWsUpgrade(port: number, rawPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      agent: false,
      path: rawPath,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': Buffer.from('0123456789abcdef').toString('base64'),
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop()!;
    await srv.close();
  }
  while (rawServers.length > 0) {
    const srv = rawServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe('Security — 1. Loopback-only host enforcement', () => {
  it('defaults to 127.0.0.1 and accepts only loopback addresses', () => {
    expect(DEFAULT_HOST).toBe('127.0.0.1');
    expect(assertLoopbackHost('127.0.0.1')).toBe('127.0.0.1');
    expect(assertLoopbackHost('localhost')).toBe('127.0.0.1');
    expect(assertLoopbackHost('  LOCALHOST  ')).toBe('127.0.0.1');
    expect(assertLoopbackHost('::1')).toBe('::1');
  });

  it.each([
    '0.0.0.0',
    '192.168.1.5',
    '10.0.0.1',
    '172.16.0.1',
    '127.0.0.2',
    'example.com',
    'evil.local',
    '',
    '::',
  ])('rejects non-loopback host "%s" in assertLoopbackHost and startLocalSyncServer', async (badHost) => {
    expect(() => assertLoopbackHost(badHost)).toThrow();
    const { root } = await createIsolatedProject();
    await expect(
      startLocalSyncServer({ projectRoot: root, host: badHost, port: 0 }),
    ).rejects.toThrow();
  });

  it('binds startLocalSyncServer to 127.0.0.1 by default', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    expect(server.host).toBe('127.0.0.1');
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const res = await rawHttpRequest(server.port, '/api/health');
    expect(res.status).toBe(200);
    const json = JSON.parse(res.body) as { ok: boolean; host: string };
    expect(json.ok).toBe(true);
    expect(json.host).toBe('127.0.0.1');
  });
});

describe('Security — 2. Path traversal & asset allowlist', () => {
  it('resolveSafePath blocks .., absolute escapes, and null bytes', () => {
    expect(() => resolveSafePath(REPO_ROOT, '..')).toThrow(PathSecurityError);
    expect(() => resolveSafePath(REPO_ROOT, '..', 'etc', 'passwd')).toThrow(PathSecurityError);
    expect(() => resolveSafePath(REPO_ROOT, 'content', '../../etc/passwd')).toThrow(PathSecurityError);
    expect(() => resolveSafePath(REPO_ROOT, '/etc/passwd')).toThrow(PathSecurityError);
    expect(() => resolveSafePath(REPO_ROOT, 'media', 'file\0.mp4')).toThrow(PathSecurityError);
  });

  it('serves allowed files under /assets/media/ and blocks disallowed project directories', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    // Allowed file works
    const okRes = await rawHttpRequest(server.port, '/assets/media/allowed.txt');
    expect(okRes.status).toBe(200);
    expect(okRes.body).toBe('PUBLIC_MEDIA_OK');

    // Disallowed roots inside project must return 403
    const forbiddenPaths = [
      '/assets/server/src/index.ts',
      '/assets/.git/config',
      '/assets/content/sample.json',
      '/assets/package.json',
      '/assets//etc/passwd',
    ];
    for (const p of forbiddenPaths) {
      const res = await rawHttpRequest(server.port, p);
      expect(res.status, `Expected 403 for ${p}`).toBe(403);
    }
  });

  it('blocks raw and URL-encoded path traversal escaping projectRoot and null bytes on /assets/', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    const traversalPaths = [
      '/assets/../../../etc/passwd',
      '/assets/..%2F..%2Fetc%2Fpasswd',
      '/assets/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/assets/media/../../../etc/passwd',
      '/assets/media/%2e%2e/%2e%2e/%2e%2e/etc/passwd',
      '/assets/media/..%2F..%2F..%2Fetc%2Fpasswd',
      '/assets/media/allowed.txt%00.png',
    ];
    for (const p of traversalPaths) {
      const res = await rawHttpRequest(server.port, p);
      expect(
        [400, 403, 404].includes(res.status),
        `Expected 400/403/404 for ${p}, got ${res.status}`,
      ).toBe(true);
      expect(res.body).not.toContain('root:x:');
    }
  });

  // AUDIT FINDING SEC-01:
  // In server/src/http-server.ts, `firstSeg` is extracted from `relAsset` BEFORE
  // path normalization, so `/assets/media/%2e%2e/content/sample.json` passes
  // `ALLOWED_ASSET_ROOTS.has('media')` and `resolveSafePath(projectRoot, ...)`
  // allows it because the resolved target stays inside `projectRoot`.
  // Remove `.fails` once the coordinator fixes `http-server.ts` to validate
  // `ALLOWED_ASSET_ROOTS` on the normalized/resolved relative path.
  it.fails('SEC-01: blocks encoded intra-root traversal bypassing ALLOWED_ASSET_ROOTS', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    const res1 = await rawHttpRequest(server.port, '/assets/media/%2e%2e/content/sample.json');
    expect(res1.status).toBe(403);

    const res2 = await rawHttpRequest(server.port, '/assets/media/%2e%2e/.git/config');
    expect(res2.status).toBe(403);

    const res3 = await rawHttpRequest(server.port, '/assets/media/..%2Fserver%2Fsrc%2Findex.ts');
    expect(res3.status).toBe(403);
  });
});

describe('Security — 3. Clip name & media key injection across HTTP, WS, and upload', () => {
  it('normalizeClipName, resolveContentFile, and assertValidMediaKey reject malicious names', () => {
    const badClips = [
      '',
      '   ',
      '.',
      '..',
      '../etc/passwd',
      '..\\secret',
      'a/b',
      'clip\0name',
      'sample.words.json',
      'clip;rm -rf /',
      '%2e%2e',
    ];
    for (const clip of badClips) {
      expect(() => normalizeClipName(clip), `clip="${clip}"`).toThrow(PathSecurityError);
      expect(() => resolveContentFile(REPO_ROOT, clip), `clip="${clip}"`).toThrow(PathSecurityError);
    }

    const badKeys = ['', '..', '../etc', 'a/b', 'a\\b', 'key.ext', 'key\0x', 'key with space'];
    for (const key of badKeys) {
      expect(() => assertValidMediaKey(key), `key="${key}"`).toThrow(PathSecurityError);
    }
  });

  it('rejects malicious clip names on /api/clips, /api/content, /embed, and /viewer', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    const endpoints = [
      '/api/clips/..',
      '/api/clips/..%2Fetc%2Fpasswd',
      '/api/clips/%2e%2e%2fsecret',
      '/api/clips/sample.words.json',
      '/api/clips/bad%00clip',
      '/api/content/..%2Fetc%2Fpasswd',
      '/embed/..',
      '/embed/..%2Fetc%2Fpasswd',
      '/embed/sample.words.json',
      '/viewer/..%2Fetc%2Fpasswd',
      '/viewer/sample.words.json',
    ];

    for (const ep of endpoints) {
      const res = await rawHttpRequest(server.port, ep);
      expect(
        [400, 403, 404].includes(res.status),
        `Expected 400/403/404 for GET ${ep}, got ${res.status}`,
      ).toBe(true);
    }
  });

  it('rejects malicious clip names and unknown paths on WebSocket /ws upgrade', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    expect(await rawWsUpgrade(server.port, '/ws?clip=..%2Fetc%2Fpasswd')).toBe(403);
    expect(await rawWsUpgrade(server.port, '/ws?clip=../secret')).toBe(403);
    expect(await rawWsUpgrade(server.port, '/ws?clip=sample.words.json')).toBe(403);
    expect(await rawWsUpgrade(server.port, '/ws?clip=bad/name')).toBe(403);
    expect(await rawWsUpgrade(server.port, '/not-ws?clip=sample')).toBe(404);

    // Valid clip succeeds with 101
    expect(await rawWsUpgrade(server.port, '/ws?clip=sample')).toBe(101);
  });

  it('rejects path traversal and unsafe filenames/keys on /api/media/*', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    // Upload with traversal filename
    const r1 = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: '../../evil.mp4',
        clip: 'sample',
        base64: Buffer.from('abc').toString('base64'),
      }),
    });
    expect(r1.status).toBe(403);

    // Upload with traversal clip name
    const r2 = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'ok.mp4',
        clip: '../outside',
        base64: Buffer.from('abc').toString('base64'),
      }),
    });
    expect(r2.status).toBe(403);

    // Upload with traversal mediaKey
    const r3 = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'ok.mp4',
        mediaKey: '../badkey',
        base64: Buffer.from('abc').toString('base64'),
      }),
    });
    expect(r3.status).toBe(403);

    // Upload with null byte in x-file-name header
    const r4 = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': 'evil%00.mp4',
      },
      body: Buffer.from('abc'),
    });
    expect(r4.status).toBe(403);

    // Traversal on media GET routes
    const mediaGetAttacks = [
      '/api/media/..%2Fsecret/proxy',
      '/api/media/%2e%2e/waveform',
      '/api/media/validkey/thumbs/..%2Fsecret.jpg',
      '/api/media/validkey/thumbs/not_a_jpeg.png',
      '/api/media/status?key=../bad',
    ];
    for (const url of mediaGetAttacks) {
      const res = await rawHttpRequest(server.port, url);
      expect(res.status, `Expected 403 for ${url}`).toBe(403);
    }
  });
});

describe('Security — 4. Symlink escape protection', () => {
  // AUDIT FINDING SEC-02:
  // `resolveSafePath` in `server/src/paths.ts` only checks lexical paths and
  // `server/src/http-server.ts` calls `fsp.stat(safeFile)` without verifying
  // `fsp.realpath(safeFile)` stays inside `fsp.realpath(projectRoot)`.
  // As a result, a symlink inside `media/` pointing outside `projectRoot` is
  // currently served with HTTP 200.
  // Remove `.fails` once the coordinator adds `realpath` containment validation.
  it.fails('SEC-02: blocks reading a symlink inside media/ pointing outside projectRoot', async () => {
    const { root, outsideSecretPath } = await createIsolatedProject();
    await fsp.symlink(outsideSecretPath, path.join(root, 'media', 'escape-link.txt'));

    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    const res = await rawHttpRequest(server.port, '/assets/media/escape-link.txt');
    expect(res.status).toBe(403);
    expect(res.body).not.toContain('TOP_SECRET_OUTSIDE_PROJECT');
  });
});

describe('Security — 5. Body limits, malformed JSON, and disallowed uploads', () => {
  it('rejects malformed JSON and invalid patch payloads on clip endpoints', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    // Malformed JSON on PUT /api/clips/sample
    const malformedPut = await rawHttpRequest(server.port, '/api/clips/sample', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    expect(malformedPut.status).toBeGreaterThanOrEqual(400);

    // Malformed JSON on POST /api/clips/sample/patch
    const malformedPatch = await rawHttpRequest(server.port, '/api/clips/sample/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"ops": [',
    });
    expect(malformedPatch.status).toBeGreaterThanOrEqual(400);

    // Non-array ops returns 400
    const badOps = await rawHttpRequest(server.port, '/api/clips/sample/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: 'not-an-array' }),
    });
    expect(badOps.status).toBe(400);
  });

  it('rejects JSON request bodies exceeding the 10MB limit on /api/clips/:clip/patch', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1024, 'a');
    const res = await rawHttpRequest(server.port, '/api/clips/sample/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('rejects disallowed file extensions, empty uploads, and malformed JSON on /api/media/upload', async () => {
    const { root } = await createIsolatedProject();
    const server = await startLocalSyncServer({ projectRoot: root, port: 0 });
    runningServers.push(server);

    // Disallowed extensions
    for (const badFile of ['payload.sh', 'exploit.js', 'page.html', 'binary.exe', 'noext']) {
      const res = await rawHttpRequest(server.port, '/api/media/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: badFile,
          base64: Buffer.from('data').toString('base64'),
        }),
      });
      expect(res.status, `Expected 400 for ${badFile}`).toBe(400);
    }

    // Empty body
    const emptyRes = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': 'empty.mp4',
      },
      body: Buffer.alloc(0),
    });
    expect(emptyRes.status).toBe(400);

    // Malformed JSON
    const badJson = await rawHttpRequest(server.port, '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken',
    });
    expect(badJson.status).toBe(400);
  });

  it('returns 413 Payload Too Large when media upload exceeds configured maxUploadBytes', async () => {
    const { root } = await createIsolatedProject();
    const processor = new MediaProcessor({ projectRoot: root });
    const mediaRoutes = createMediaRoutes({
      projectRoot: root,
      processor,
      maxUploadBytes: 1024,
    });

    const srv = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      void mediaRoutes.handleRequest(req, res, url).then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    rawServers.push(srv);

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const tooBig = Buffer.alloc(2048, 0x41);
    const res = await rawHttpRequest(port, '/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': 'big.mp4',
      },
      body: tooBig,
    });
    expect(res.status).toBe(413);
  });
});
