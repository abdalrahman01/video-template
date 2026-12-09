import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildEditorUrl,
  buildServerUrl,
  checkPrerequisites,
  DEFAULT_CLIP,
  DEFAULT_EDITOR_PORT,
  DEFAULT_SERVER_PORT,
  formatPrerequisitesReport,
  getBrowserOpenCommand,
  parseCliArgs,
  PLAYWRIGHT_INSTALL_CMD,
  resolvePythonExecutable,
  shutdownChildren,
  waitForPort,
} from '../../scripts/start-editor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const LAUNCHER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'start-editor.mjs');

function makeTempProject({ withNodeModules = false, withSchemaBuild = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sham-launcher-test-'));
  if (withNodeModules) {
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  }
  if (withSchemaBuild) {
    fs.mkdirSync(path.join(dir, 'schema', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'schema', 'dist', 'index.js'), 'export {};\n', 'utf8');
  }
  return dir;
}

test('parseCliArgs parses defaults and custom CLI flags', () => {
  const defaults = parseCliArgs([]);
  assert.equal(defaults.clip, DEFAULT_CLIP);
  assert.equal(defaults.port, DEFAULT_SERVER_PORT);
  assert.equal(defaults.editorPort, DEFAULT_EDITOR_PORT);
  assert.equal(defaults.open, true);
  assert.equal(defaults.checkOnly, false);

  const custom = parseCliArgs([
    '--clip',
    'halaqa_05',
    '--port',
    '4200',
    '--editor-port',
    '5200',
    '--no-open',
    '--check-only',
  ]);
  assert.equal(custom.clip, 'halaqa_05');
  assert.equal(custom.port, 4200);
  assert.equal(custom.editorPort, 5200);
  assert.equal(custom.open, false);
  assert.equal(custom.checkOnly, true);

  const equalsForm = parseCliArgs(['--clip=demo', '--port=4300', '--editor-port=5300']);
  assert.equal(equalsForm.clip, 'demo');
  assert.equal(equalsForm.port, 4300);
  assert.equal(equalsForm.editorPort, 5300);

  assert.throws(() => parseCliArgs(['--port', '99999']), /قيمة غير صالحة للمنفذ/);
  assert.throws(() => parseCliArgs(['--unknown-flag']), /خيار غير معروف/);
});

test('buildEditorUrl, buildServerUrl, and getBrowserOpenCommand generate valid URLs and commands', () => {
  assert.equal(buildServerUrl(), 'http://127.0.0.1:4173');
  assert.equal(buildServerUrl({ port: 4999 }), 'http://127.0.0.1:4999');

  assert.equal(buildEditorUrl(), 'http://127.0.0.1:5173/?clip=sample');
  assert.equal(
    buildEditorUrl({ editorPort: 5200, clip: 'episode_01' }),
    'http://127.0.0.1:5200/?clip=episode_01',
  );
  assert.equal(
    buildEditorUrl({ editorPort: 5173, clip: 'حلقة 1' }),
    `http://127.0.0.1:5173/?clip=${encodeURIComponent('حلقة 1')}`,
  );
  assert.equal(buildEditorUrl({ editorPort: 5173, clip: '' }), 'http://127.0.0.1:5173/');

  const url = 'http://127.0.0.1:5173/?clip=sample';
  assert.deepEqual(getBrowserOpenCommand(url, 'darwin'), { command: 'open', args: [url] });
  assert.deepEqual(getBrowserOpenCommand(url, 'linux'), { command: 'xdg-open', args: [url] });
  assert.deepEqual(getBrowserOpenCommand(url, 'win32'), {
    command: 'cmd',
    args: ['/c', 'start', '', url],
  });
});

test('checkPrerequisites reports errors for missing core deps and soft warnings for optional tools', () => {
  const readyRoot = makeTempProject({ withNodeModules: true, withSchemaBuild: true });
  try {
    // All present
    const okReport = checkPrerequisites({
      projectRoot: readyRoot,
      nodeVersion: '22.5.0',
      hasCommand: () => true,
      hasPlaywright: () => true,
      env: {},
    });
    assert.equal(okReport.ok, true);
    assert.ok(okReport.checks.every((c) => c.status === 'ok'));

    // Missing ffmpeg/ffprobe/python3/playwright -> soft warnings only, still ok: true
    const warnReport = checkPrerequisites({
      projectRoot: readyRoot,
      nodeVersion: '22.5.0',
      hasCommand: () => false,
      hasPlaywright: () => false,
      env: {},
    });
    assert.equal(warnReport.ok, true);
    const ffmpegCheck = warnReport.checks.find((c) => c.id === 'ffmpeg');
    const ffprobeCheck = warnReport.checks.find((c) => c.id === 'ffprobe');
    const pythonCheck = warnReport.checks.find((c) => c.id === 'python3');
    const playwrightCheck = warnReport.checks.find((c) => c.id === 'playwright');
    assert.equal(ffmpegCheck?.status, 'warn');
    assert.match(ffmpegCheck?.fix ?? '', /brew install ffmpeg/);
    assert.equal(ffprobeCheck?.status, 'warn');
    assert.equal(pythonCheck?.status, 'warn');
    assert.equal(playwrightCheck?.status, 'warn');
    assert.equal(playwrightCheck?.fix, PLAYWRIGHT_INSTALL_CMD);

    // Local .venv/bin/python3 is detected and passed to hasPlaywright
    const venvPy = path.join(readyRoot, '.venv', 'bin', 'python3');
    fs.mkdirSync(path.dirname(venvPy), { recursive: true });
    fs.writeFileSync(venvPy, '#!/bin/sh\n', 'utf8');
    assert.equal(
      resolvePythonExecutable(readyRoot, { hasCommand: () => false, env: {}, platform: 'darwin' }),
      venvPy,
    );
    let checkedPython = null;
    const venvReport = checkPrerequisites({
      projectRoot: readyRoot,
      nodeVersion: '22.5.0',
      hasCommand: () => false,
      hasPlaywright: (py) => {
        checkedPython = py;
        return true;
      },
      env: {},
      platform: 'darwin',
    });
    assert.equal(checkedPython, venvPy);
    assert.equal(venvReport.checks.find((c) => c.id === 'python3')?.status, 'ok');
    assert.equal(venvReport.checks.find((c) => c.id === 'playwright')?.status, 'ok');

    // Old Node version -> error
    const oldNodeReport = checkPrerequisites({
      projectRoot: readyRoot,
      nodeVersion: '18.19.0',
      hasCommand: () => true,
      hasPlaywright: () => true,
      env: {},
    });
    assert.equal(oldNodeReport.ok, false);
    assert.equal(oldNodeReport.checks.find((c) => c.id === 'node')?.status, 'error');

    const formatted = formatPrerequisitesReport(oldNodeReport);
    assert.match(formatted, /فحص متطلبات تشغيل محرر شام الريادة/);
    assert.match(formatted, /الحل المقترح/);
  } finally {
    fs.rmSync(readyRoot, { recursive: true, force: true });
  }
});

test('CLI --check-only exits 0 when prerequisites exist and 1 when core deps are missing', () => {
  const readyRoot = makeTempProject({ withNodeModules: true, withSchemaBuild: true });
  const emptyRoot = makeTempProject({ withNodeModules: false, withSchemaBuild: false });

  try {
    const passResult = spawnSync(
      process.execPath,
      [LAUNCHER_SCRIPT, '--check-only', '--root', readyRoot],
      { encoding: 'utf8' },
    );
    assert.equal(passResult.status, 0, `Expected exit 0, got ${passResult.status}: ${passResult.stdout}${passResult.stderr}`);
    assert.match(passResult.stdout, /فحص متطلبات تشغيل محرر شام الريادة/);
    assert.match(passResult.stdout, /إصدار Node\.js/);

    const failResult = spawnSync(
      process.execPath,
      [LAUNCHER_SCRIPT, '--check-only', '--root', emptyRoot],
      { encoding: 'utf8' },
    );
    assert.equal(failResult.status, 1);
    assert.match(failResult.stdout, /npm install/);
    assert.match(failResult.stdout, /@video-editor\/schema/);
  } finally {
    fs.rmSync(readyRoot, { recursive: true, force: true });
    fs.rmSync(emptyRoot, { recursive: true, force: true });
  }
});

test('waitForPort retries until ready and aborts cleanly when requested', async () => {
  let attempts = 0;
  const mockCreateSocket = () => {
    attempts += 1;
    const emitter = new EventEmitter();
    emitter.end = () => {};
    emitter.destroy = () => {};
    queueMicrotask(() => {
      if (attempts < 3) {
        emitter.emit('error', new Error('ECONNREFUSED'));
      } else {
        emitter.emit('connect');
      }
    });
    return emitter;
  };

  await waitForPort(4173, {
    host: '127.0.0.1',
    timeoutMs: 2000,
    intervalMs: 10,
    createSocket: mockCreateSocket,
  });
  assert.equal(attempts, 3);

  await assert.rejects(
    () =>
      waitForPort(4173, {
        host: '127.0.0.1',
        timeoutMs: 2000,
        intervalMs: 10,
        shouldAbort: () => true,
        createSocket: mockCreateSocket,
      }),
    /توقفت العملية قبل جاهزية المنفذ/,
  );
});

test('shutdownChildren terminates spawned child processes cleanly', async () => {
  const childA = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
    stdio: 'ignore',
  });
  const childB = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
    stdio: 'ignore',
  });

  assert.equal(childA.exitCode, null);
  assert.equal(childB.exitCode, null);

  await shutdownChildren([childA, childB], { graceMs: 2000 });

  assert.ok(childA.exitCode !== null || childA.signalCode !== null, 'childA should have exited');
  assert.ok(childB.exitCode !== null || childB.signalCode !== null, 'childB should have exited');
});

test('.vscode/tasks.json defines the three required Arabic tasks', () => {
  const tasksPath = path.join(REPO_ROOT, '.vscode', 'tasks.json');
  const parsed = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
  assert.equal(parsed.version, '2.0.0');
  assert.ok(Array.isArray(parsed.tasks));

  const byLabel = new Map(parsed.tasks.map((t) => [t.label, t]));
  assert.equal(byLabel.get('تشغيل محرر شام الريادة')?.command, 'node scripts/start-editor.mjs');
  assert.equal(byLabel.get('فحص المتطلبات')?.command, 'node scripts/start-editor.mjs --check-only');
  assert.equal(byLabel.get('تشغيل الاختبارات')?.command, 'npm test');
});
