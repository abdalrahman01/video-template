#!/usr/bin/env node
/**
 * سكربت التشغيل بأمر واحد لمحرر الفيديو (شام الريادة).
 *
 * يفحص المتطلبات الأساسية، يشغّل الخادم المحلي وواجهة المحرر معاً،
 * ينتظر جاهزية المنفذين، ثم يفتح المحرر تلقائياً في المتصفح.
 *
 * الاستخدام:
 *   node scripts/start-editor.mjs [options]
 *   --clip <name>          اسم الملف في مجلد content/ (الافتراضي: sample)
 *   --port <serverPort>    منفذ الخادم المحلي (الافتراضي: 4173)
 *   --editor-port <port>   منفذ واجهة المحرر Vite (الافتراضي: 5173)
 *   --no-open              عدم فتح المتصفح تلقائياً
 *   --check-only           فحص المتطلبات فقط ثم الخروج (0 عند النجاح، 1 عند النقص)
 *   --help, -h             عرض رسالة المساعدة
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_SERVER_PORT = 4173;
export const DEFAULT_EDITOR_PORT = 5173;
export const DEFAULT_CLIP = 'sample';
export const MIN_NODE_MAJOR = 20;
export const PLAYWRIGHT_INSTALL_CMD = 'python3 -m venv .venv && .venv/bin/pip install playwright';

/**
 * تحليل معاملات سطر الأوامر.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const options = {
    clip: DEFAULT_CLIP,
    port: DEFAULT_SERVER_PORT,
    editorPort: DEFAULT_EDITOR_PORT,
    open: true,
    checkOnly: false,
    help: false,
    projectRoot: DEFAULT_PROJECT_ROOT,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--no-open') {
      options.open = false;
    } else if (arg === '--check-only') {
      options.checkOnly = true;
    } else if (arg === '--clip' && argv[i + 1]) {
      options.clip = argv[++i];
    } else if (arg.startsWith('--clip=')) {
      options.clip = arg.slice('--clip='.length);
    } else if (arg === '--port' && argv[i + 1]) {
      options.port = parsePort(argv[++i], '--port');
    } else if (arg.startsWith('--port=')) {
      options.port = parsePort(arg.slice('--port='.length), '--port');
    } else if (arg === '--editor-port' && argv[i + 1]) {
      options.editorPort = parsePort(argv[++i], '--editor-port');
    } else if (arg.startsWith('--editor-port=')) {
      options.editorPort = parsePort(arg.slice('--editor-port='.length), '--editor-port');
    } else if (arg === '--root' && argv[i + 1]) {
      options.projectRoot = path.resolve(argv[++i]);
    } else if (arg.startsWith('--root=')) {
      options.projectRoot = path.resolve(arg.slice('--root='.length));
    } else {
      throw new Error(`خيار غير معروف: ${arg}. استخدم --help لعرض الخيارات المتاحة.`);
    }
  }

  return options;
}

/**
 * التحقق من صحة رقم المنفذ.
 * @param {string} raw
 * @param {string} flagName
 */
function parsePort(raw, flagName) {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`قيمة غير صالحة للمنفذ في ${flagName}: "${raw}" (يجب أن تكون بين 1 و 65535).`);
  }
  return num;
}

/**
 * توليد رابط واجهة المحرر مع اسم المقطع.
 */
export function buildEditorUrl({
  editorPort = DEFAULT_EDITOR_PORT,
  clip = DEFAULT_CLIP,
  host = DEFAULT_HOST,
} = {}) {
  const base = `http://${host}:${editorPort}/`;
  if (!clip || !String(clip).trim()) {
    return base;
  }
  return `${base}?clip=${encodeURIComponent(String(clip).trim())}`;
}

/**
 * توليد رابط الخادم المحلي.
 */
export function buildServerUrl({ port = DEFAULT_SERVER_PORT, host = DEFAULT_HOST } = {}) {
  return `http://${host}:${port}`;
}

/**
 * التحقق من توفر أمر في بيئة النظام.
 * @param {string} cmd
 * @returns {boolean}
 */
export function commandExists(cmd) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(probe, [cmd], { stdio: 'ignore' });
  return res.status === 0;
}

function isExistingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * اكتشاف مسار Python المناسب للمشروع (.venv أو venv أو python3 من النظام).
 */
export function resolvePythonExecutable(
  projectRoot = DEFAULT_PROJECT_ROOT,
  { hasCommand = commandExists, env = process.env, platform = process.platform } = {},
) {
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

  return hasCommand('python3') ? 'python3' : null;
}

/**
 * التحقق من توفر مكتبة playwright داخل بيئة Python المحددة.
 * @param {string | null} pythonBin
 * @returns {boolean}
 */
export function checkPythonPlaywright(pythonBin) {
  if (!pythonBin) {
    return false;
  }
  const res = spawnSync(pythonBin, ['-I', '-c', 'import playwright'], { stdio: 'ignore' });
  return res.status === 0;
}

/**
 * فحص كافة المتطلبات اللازمة لتشغيل المحرر والتصدير.
 */
export function checkPrerequisites({
  projectRoot = DEFAULT_PROJECT_ROOT,
  nodeVersion = process.versions.node,
  hasCommand = commandExists,
  hasPlaywright = checkPythonPlaywright,
  env = process.env,
  platform = process.platform,
} = {}) {
  const checks = [];

  // 1. فحص إصدار Node.js (>= 20)
  const major = Number(String(nodeVersion).split('.')[0]);
  if (Number.isFinite(major) && major >= MIN_NODE_MAJOR) {
    checks.push({
      id: 'node',
      label: 'إصدار Node.js',
      status: 'ok',
      message: `Node.js v${nodeVersion} متوفر ويطابق الشرط (>= ${MIN_NODE_MAJOR}).`,
    });
  } else {
    checks.push({
      id: 'node',
      label: 'إصدار Node.js',
      status: 'error',
      message: `إصدار Node.js الحالي (${nodeVersion}) أقدم من المطلوب (>= ${MIN_NODE_MAJOR}).`,
      fix: 'ثبّت Node.js 20 أو أحدث عبر: brew install node أو من https://nodejs.org',
    });
  }

  // 2. فحص توفر node_modules
  const nodeModulesDir = path.join(projectRoot, 'node_modules');
  if (fs.existsSync(nodeModulesDir)) {
    checks.push({
      id: 'node_modules',
      label: 'اعتماديات المشروع (node_modules)',
      status: 'ok',
      message: 'مجلد node_modules موجود.',
    });
  } else {
    checks.push({
      id: 'node_modules',
      label: 'اعتماديات المشروع (node_modules)',
      status: 'error',
      message: 'مجلد الاعتماديات node_modules غير موجود.',
      fix: 'شغّل الأمر: npm install',
    });
  }

  // 3. فحص بناء حزمة @video-editor/schema
  const schemaDistEntry = path.join(projectRoot, 'schema', 'dist', 'index.js');
  if (fs.existsSync(schemaDistEntry)) {
    checks.push({
      id: 'schema_build',
      label: 'بناء @video-editor/schema',
      status: 'ok',
      message: 'حزمة @video-editor/schema مبنية وجاهزة (schema/dist/index.js).',
    });
  } else {
    checks.push({
      id: 'schema_build',
      label: 'بناء @video-editor/schema',
      status: 'error',
      message: 'حزمة @video-editor/schema غير مبنية بعد.',
      fix: 'شغّل الأمر: npm run build --workspace=@video-editor/schema',
    });
  }

  // 4. فحص ffmpeg (تنبيه لطيف عند النقص)
  if (hasCommand('ffmpeg')) {
    checks.push({
      id: 'ffmpeg',
      label: 'أداة ffmpeg',
      status: 'ok',
      message: 'أداة ffmpeg متوفرة.',
    });
  } else {
    checks.push({
      id: 'ffmpeg',
      label: 'أداة ffmpeg',
      status: 'warn',
      message: 'أداة ffmpeg غير مثبتة (مطلوبة لمعالجة الفيديو والصوت والتصدير؛ المحرر يعمل بدونها بمعاينة محدودة).',
      fix: 'brew install ffmpeg',
    });
  }

  // 5. فحص ffprobe (تنبيه لطيف عند النقص)
  if (hasCommand('ffprobe')) {
    checks.push({
      id: 'ffprobe',
      label: 'أداة ffprobe',
      status: 'ok',
      message: 'أداة ffprobe متوفرة.',
    });
  } else {
    checks.push({
      id: 'ffprobe',
      label: 'أداة ffprobe',
      status: 'warn',
      message: 'أداة ffprobe غير مثبتة (مطلوبة لقراءة مدة وأبعاد ملفات الوسائط تلقائياً).',
      fix: 'brew install ffmpeg',
    });
  }

  // 6. فحص python3 / البيئة الافتراضية (للتصدير)
  const pythonBin = resolvePythonExecutable(projectRoot, { hasCommand, env, platform });
  if (pythonBin) {
    const displayBin =
      pythonBin === 'python3' ? 'python3' : path.relative(projectRoot, pythonBin) || pythonBin;
    checks.push({
      id: 'python3',
      label: 'أداة python3 (للتصدير)',
      status: 'ok',
      message:
        displayBin === 'python3'
          ? 'أداة python3 متوفرة لتصدير الفيديو النهائي.'
          : `بيئة Python متوفرة (${displayBin}) لتصدير الفيديو النهائي.`,
    });
  } else {
    checks.push({
      id: 'python3',
      label: 'أداة python3 (للتصدير)',
      status: 'warn',
      message: 'أداة python3 غير مثبتة (مطلوبة لتصدير الفيديو عبر tools/render.py).',
      fix: 'brew install python3',
    });
  }

  // 7. فحص مكتبة Playwright داخل بيئة Python (للتصدير)
  if (pythonBin && hasPlaywright(pythonBin)) {
    checks.push({
      id: 'playwright',
      label: 'مكتبة Playwright (للتصدير)',
      status: 'ok',
      message: 'مكتبة Playwright متوفرة في بيئة Python وجاهزة لتصدير الفيديو.',
    });
  } else {
    checks.push({
      id: 'playwright',
      label: 'مكتبة Playwright (للتصدير)',
      status: 'warn',
      message:
        'مكتبة Playwright غير مثبتة في بيئة Python (مطلوبة لتصدير الفيديو النهائي عبر tools/render.py؛ المحرر يعمل بدونها).',
      fix: PLAYWRIGHT_INSTALL_CMD,
    });
  }

  const ok = checks.every((c) => c.status !== 'error');
  return { ok, checks };
}

/**
 * طباعة تقرير فحص المتطلبات بالعربية.
 */
export function formatPrerequisitesReport(report) {
  const lines = ['=== فحص متطلبات تشغيل محرر شام الريادة ==='];
  for (const check of report.checks) {
    const icon = check.status === 'ok' ? '✅' : check.status === 'warn' ? '⚠️' : '❌';
    lines.push(`${icon} ${check.label}: ${check.message}`);
    if (check.fix) {
      lines.push(`   ↳ الحل المقترح: ${check.fix}`);
    }
  }
  if (report.ok) {
    const hasWarnings = report.checks.some((c) => c.status === 'warn');
    lines.push(
      hasWarnings
        ? '✔ المتطلبات الأساسية متوفرة (مع وجود تنبيهات اختيارية أعلاه).'
        : '✔ جميع المتطلبات متوفرة وجاهزة للتشغيل.',
    );
  } else {
    lines.push('✖ توجد متطلبات أساسية ناقصة. يرجى تنفيذ الحلول المقترحة أعلاه ثم إعادة المحاولة.');
  }
  return lines.join('\n');
}

/**
 * تحديد أمر فتح المتصفح المناسب لنظام التشغيل.
 */
export function getBrowserOpenCommand(url, platform = process.platform) {
  if (platform === 'darwin') {
    return { command: 'open', args: [url] };
  }
  if (platform === 'win32') {
    return { command: 'cmd', args: ['/c', 'start', '', url] };
  }
  return { command: 'xdg-open', args: [url] };
}

/**
 * فتح الرابط في المتصفح الافتراضي.
 */
export function openBrowser(url, platform = process.platform) {
  const { command, args } = getBrowserOpenCommand(url, platform);
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * الانتظار حتى يبدأ المنفذ المحلي بالاستماع.
 */
export function waitForPort(
  port,
  {
    host = DEFAULT_HOST,
    timeoutMs = 30_000,
    intervalMs = 200,
    shouldAbort = () => false,
    createSocket = net.createConnection,
  } = {},
) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      if (shouldAbort()) {
        reject(new Error(`توقفت العملية قبل جاهزية المنفذ ${port}.`));
        return;
      }

      const socket = createSocket({ host, port });
      let settled = false;

      socket.once('connect', () => {
        settled = true;
        socket.end();
        socket.destroy();
        resolve();
      });

      socket.once('error', () => {
        if (settled) return;
        settled = true;
        socket.destroy();

        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`انتهت مهلة انتظار جاهزية المنفذ ${host}:${port} (${timeoutMs}ms).`));
          return;
        }
        setTimeout(tryConnect, intervalMs);
      });
    };

    tryConnect();
  });
}

/**
 * إغلاق قائمة عمليات فرعية بنظافة مع مهلة أمان.
 */
export function shutdownChildren(children, { graceMs = 3000 } = {}) {
  const active = children.filter((child) => child && child.exitCode === null && !child.killed);
  if (active.length === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let remaining = active.length;
    const done = () => {
      remaining -= 1;
      if (remaining <= 0) {
        clearTimeout(forceTimer);
        resolve();
      }
    };

    for (const child of active) {
      child.once('exit', done);
      try {
        child.kill('SIGTERM');
      } catch {
        done();
      }
    }

    const forceTimer = setTimeout(() => {
      for (const child of active) {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // تجاهل إذا كانت العملية قد أُغلقت بالفعل
          }
        }
      }
      resolve();
    }, graceMs);
    forceTimer.unref();
  });
}

function printHelp() {
  console.log(`محرر الفيديو — شام الريادة (التشغيل بأمر واحد)

الاستخدام:
  npm start -- [خيارات]
  node scripts/start-editor.mjs [خيارات]

الخيارات:
  --clip <name>          اسم ملف المحتوى داخل مجلد content/ (الافتراضي: ${DEFAULT_CLIP})
  --port <serverPort>    منفذ الخادم المحلي (الافتراضي: ${DEFAULT_SERVER_PORT})
  --editor-port <port>   منفذ واجهة المحرر Vite (الافتراضي: ${DEFAULT_EDITOR_PORT})
  --no-open              تشغيل الخادم والواجهة دون فتح المتصفح تلقائياً
  --check-only           فحص المتطلبات فقط والخروج برمز 0 (جاهز) أو 1 (ناقص)
  --help, -h             عرض هذه الرسالة

أمثلة:
  npm start
  node scripts/start-editor.mjs --clip sample
  node scripts/start-editor.mjs --check-only
  node scripts/start-editor.mjs --clip episode01 --no-open
`);
}

function ensureBuilt(projectRoot, workspaceName, expectedFile) {
  if (fs.existsSync(expectedFile)) {
    return;
  }
  console.log(`🔨 جارٍ بناء ${workspaceName}...`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCmd, ['run', 'build', `--workspace=${workspaceName}`], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`فشل بناء الحزمة ${workspaceName}. راجع الرسائل أعلاه.`);
  }
}

export async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseCliArgs(argv);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    printHelp();
    return;
  }

  const report = checkPrerequisites({ projectRoot: options.projectRoot });
  console.log(formatPrerequisitesReport(report));

  if (options.checkOnly) {
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  // منع التشغيل فقط إذا كانت Node أو node_modules ناقصة (بينما يمكن بناء schema تلقائياً)
  const blockingErrors = report.checks.filter(
    (c) => c.status === 'error' && c.id !== 'schema_build',
  );
  if (blockingErrors.length > 0) {
    process.exitCode = 1;
    return;
  }

  // التأكد من بناء schema و server قبل التشغيل
  try {
    ensureBuilt(
      options.projectRoot,
      '@video-editor/schema',
      path.join(options.projectRoot, 'schema', 'dist', 'index.js'),
    );
    ensureBuilt(
      options.projectRoot,
      '@video-editor/server',
      path.join(options.projectRoot, 'server', 'dist', 'cli.js'),
    );
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  const serverUrl = buildServerUrl({ port: options.port });
  const editorUrl = buildEditorUrl({ editorPort: options.editorPort, clip: options.clip });

  const children = [];
  let shuttingDown = false;
  let aborted = false;

  const handleShutdown = async (signalLabel) => {
    if (shuttingDown) return;
    shuttingDown = true;
    aborted = true;
    console.log(`\n🛑 جارٍ إيقاف الخادم والمحرر بنظافة (${signalLabel})...`);
    await shutdownChildren(children);
    console.log('👋 تم الإغلاق بنجاح.');
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });

  console.log(`\n🚀 جارٍ تشغيل الخادم المحلي على ${serverUrl} ...`);
  const serverChild = spawn(
    process.execPath,
    [
      path.join(options.projectRoot, 'server', 'dist', 'cli.js'),
      '--host',
      DEFAULT_HOST,
      '--port',
      String(options.port),
      '--root',
      options.projectRoot,
    ],
    {
      cwd: options.projectRoot,
      stdio: 'inherit',
    },
  );
  children.push(serverChild);

  serverChild.once('exit', (code, signal) => {
    if (!shuttingDown) {
      aborted = true;
      console.error(`❌ توقف الخادم المحلي بشكل غير متوقع (code=${code}, signal=${signal}).`);
      void shutdownChildren(children).then(() => process.exit(1));
    }
  });

  console.log(`🎨 جارٍ تشغيل واجهة المحرر على http://${DEFAULT_HOST}:${options.editorPort} ...`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const editorChild = spawn(
    npmCmd,
    [
      'run',
      'dev',
      '--workspace=@video-editor/editor',
      '--',
      '--host',
      DEFAULT_HOST,
      '--port',
      String(options.editorPort),
      '--strictPort',
    ],
    {
      cwd: options.projectRoot,
      stdio: 'inherit',
    },
  );
  children.push(editorChild);

  editorChild.once('exit', (code, signal) => {
    if (!shuttingDown) {
      aborted = true;
      console.error(`❌ توقفت واجهة المحرر بشكل غير متوقع (code=${code}, signal=${signal}).`);
      void shutdownChildren(children).then(() => process.exit(1));
    }
  });

  try {
    await Promise.all([
      waitForPort(options.port, {
        host: DEFAULT_HOST,
        timeoutMs: 30_000,
        shouldAbort: () => aborted,
      }),
      waitForPort(options.editorPort, {
        host: DEFAULT_HOST,
        timeoutMs: 30_000,
        shouldAbort: () => aborted,
      }),
    ]);
  } catch (err) {
    if (!shuttingDown) {
      console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
      shuttingDown = true;
      await shutdownChildren(children);
      process.exit(1);
    }
    return;
  }

  console.log('\n==================================================');
  console.log('🎬 محرر شام الريادة جاهز للعمل!');
  console.log(`   • رابط المحرر:   ${editorUrl}`);
  console.log(`   • الخادم المحلي: ${serverUrl}`);
  console.log('   • لإيقاف التشغيل اضغط Ctrl+C');
  console.log('==================================================\n');

  if (options.open) {
    const opened = openBrowser(editorUrl);
    if (!opened) {
      console.log(`ℹ️ تعذّر فتح المتصفح تلقائياً. افتح الرابط يدوياً: ${editorUrl}`);
    }
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  void main();
}
