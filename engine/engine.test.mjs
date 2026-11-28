import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function loadCoreInVm() {
  const windowObj = {};
  const ctx = {
    window: windowObj,
    document: {},
    gsap: {
      parseEase: () => (p) => p,
      timeline: () => ({ seek() {}, set() {}, kill() {} }),
      ticker: { add() {} }
    },
    addEventListener: () => {},
    performance: { now: () => 0 },
    structuredClone,
    console
  };
  ctx.globalThis = ctx;
  const code = fs.readFileSync(path.join(ROOT, 'engine', 'core.js'), 'utf-8');
  vm.runInNewContext(code, ctx, { filename: 'engine/core.js' });
  return windowObj.Engine;
}

test('Engine.ensureIds preserves existing IDs and deterministically assigns missing IDs', () => {
  const Engine = loadCoreInVm();
  const input = {
    meta: { title: 'test' },
    scenes: [
      {
        layout: 'card',
        from: 0,
        to: 5,
        items: [
          { type: 'hookPill', at: 0.1, text: 'A' },
          { id: 'custom_item', type: 'hookPill', at: 1.0, text: 'B' },
          { type: 'hookPill', at: 2.0, text: 'C' }
        ]
      },
      {
        id: 'intro_scene',
        layout: 'full',
        from: 5,
        to: 10,
        items: [{ type: 'risePhrase', at: 5.5, text: 'D' }]
      }
    ]
  };
  const snapshot = JSON.stringify(input);
  const out1 = Engine.ensureIds(input);
  const out2 = Engine.ensureIds(input);

  // Input is never mutated
  assert.equal(JSON.stringify(input), snapshot);
  // Deterministic across runs
  assert.deepEqual(out1, out2);

  assert.equal(out1.scenes[0].id, 'sc_0');
  assert.equal(out1.scenes[0].items[0].id, 'sc_0_it_0');
  assert.equal(out1.scenes[0].items[1].id, 'custom_item');
  assert.equal(out1.scenes[0].items[2].id, 'sc_0_it_2');
  assert.equal(out1.scenes[1].id, 'intro_scene');
  assert.equal(out1.scenes[1].items[0].id, 'intro_scene_it_0');
});

test('Engine.ensureIds avoids collisions with pre-existing generated-style IDs', () => {
  const Engine = loadCoreInVm();
  const input = {
    scenes: [
      { layout: 'card', from: 0, to: 5, items: [] },
      { id: 'sc_0', layout: 'card', from: 5, to: 10, items: [] }
    ]
  };
  const out = Engine.ensureIds(input);
  assert.equal(out.scenes[1].id, 'sc_0');
  assert.equal(out.scenes[0].id, 'sc_0_2');
});

test('Engine.applyJsonPatch supports RFC 6902 add/remove/replace/move/copy/test', () => {
  const Engine = loadCoreInVm();
  const doc = {
    meta: { title: 'orig' },
    scenes: [{ id: 'sc_0', items: [{ id: 'a', text: 'first' }, { id: 'b', text: 'second' }] }]
  };

  const patched = Engine.applyJsonPatch(doc, [
    { op: 'test', path: '/meta/title', value: 'orig' },
    { op: 'replace', path: '/meta/title', value: 'updated' },
    { op: 'add', path: '/scenes/0/items/-', value: { id: 'c', text: 'third' } },
    { op: 'move', from: '/scenes/0/items/0', path: '/scenes/0/items/2' },
    { op: 'copy', from: '/scenes/0/items/0', path: '/scenes/0/items/0' },
    { op: 'remove', path: '/scenes/0/items/1' }
  ]);

  assert.equal(doc.meta.title, 'orig'); // immutable
  assert.equal(patched.meta.title, 'updated');
  assert.deepEqual(
    patched.scenes[0].items.map((x) => x.id),
    ['b', 'c', 'a']
  );

  assert.throws(
    () => Engine.applyJsonPatch(doc, [{ op: 'test', path: '/meta/title', value: 'wrong' }]),
    /test failed/i
  );
});

test('Both themes define identical color tokens and 9:16 + 16:9 layouts', () => {
  const sham = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes/sham-riyada/theme.json'), 'utf-8'));
  const ababil = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes/ababil/theme.json'), 'utf-8'));

  assert.deepEqual(Object.keys(sham.colors).sort(), Object.keys(ababil.colors).sort());

  for (const theme of [sham, ababil]) {
    assert.ok(theme.layouts, `${theme.name} missing layouts`);
    assert.deepEqual(theme.layouts['9:16'].stage, { width: 1080, height: 1920 });
    assert.deepEqual(theme.layouts['16:9'].stage, { width: 1920, height: 1080 });
    for (const aspect of ['9:16', '16:9']) {
      const L = theme.layouts[aspect];
      assert.ok(L.card && L.badge && L.rules && L.stars && L.presets && L.slots && L.safeArea);
      for (const preset of ['full', 'inset', 'insetSmall', 'insetTall', 'wide', 'top']) {
        assert.equal(L.presets[preset].length, 4, `${theme.name} ${aspect} preset ${preset}`);
      }
      for (const slot of ['underCard', 'underCard2', 'underCard3', 'bottom', 'top', 'center', 'inCard', 'inCardLow']) {
        assert.ok(L.slots[slot], `${theme.name} ${aspect} slot ${slot}`);
      }
    }
  }
});

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function cdpSession(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    }
  });
  return {
    send: (method, params = {}) =>
      new Promise((res, rej) => {
        const mid = ++id;
        pending.set(mid, { res, rej });
        ws.send(JSON.stringify({ id: mid, method, params }));
      }),
    close: () => ws.close()
  };
}

test('Browser integration: load, applyPatch, seek determinism, boundsOf, itemsAt, and 16:9 layout', async (t) => {
  const chrome = findChrome();
  if (!chrome) {
    t.skip('Chrome binary not found in environment');
    return;
  }

  const outHtml = path.join(ROOT, 'out', 'sample_engine_test.html');
  execFileSync('python3', ['-I', path.join(ROOT, 'tools/build.py'), path.join(ROOT, 'content/sample.json'), '--out', outHtml], {
    cwd: ROOT
  });

  const userDataDir = path.join(ROOT, 'out', '_engine_test_profile_' + process.pid);
  fs.mkdirSync(userDataDir, { recursive: true });
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn(chrome, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--allow-file-access-from-files',
    '--autoplay-policy=no-user-gesture-required',
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await r.json();
      const page = targets.find((x) => x.type === 'page');
      if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!wsUrl) {
    proc.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
    t.skip('Could not connect to headless Chrome CDP (likely sandboxed environment)');
    return;
  }

  const cdp = await cdpSession(wsUrl);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: 'file://' + outHtml + '?render' });

    for (let i = 0; i < 150; i++) {
      const res = await cdp.send('Runtime.evaluate', {
        expression: `window.__video ? (window.__rdy === 1 ? 'ready' : (window.__rdyInit || (window.__rdyInit = true, window.__video.ready.then(() => { window.__rdy = 1; })), 'waiting')) : 'loading'`,
        returnByValue: true
      });
      if (res.result.value === 'ready') break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalJson = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', {
        expression: `Promise.resolve(${expr}).then(v => JSON.stringify(v))`,
        awaitPromise: true,
        returnByValue: true
      });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return JSON.parse(r.result.value);
    };

    // 1. Check API surface and 9:16 stage + deterministic IDs
    const info = await evalJson(`({
      aspect: window.__video.aspect,
      stage: window.__video.stage,
      hasApi: ['load','applyPatch','seek','boundsOf','itemsAt'].every(k => typeof window.__video[k] === 'function'),
      scene0Id: window.__video.getContent().scenes[0].id,
      item0Id: window.__video.getContent().scenes[0].items[0].id
    })`);
    assert.equal(info.hasApi, true);
    assert.equal(info.aspect, '9:16');
    assert.deepEqual(info.stage, { width: 1080, height: 1920 });
    assert.equal(info.scene0Id, 'sc_0');
    assert.equal(info.item0Id, 'sc_0_it_0');

    const assertPixelsMatch = (bufA, bufB, threshold, label) => {
      if (bufA.equals(bufB)) return;
      const decode = (buf) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {
        input: buf,
        maxBuffer: 64 * 1024 * 1024
      });
      const rgbA = decode(bufA);
      const rgbB = decode(bufB);
      assert.equal(rgbA.length, rgbB.length, `${label}: image dimensions mismatch`);
      let sum = 0;
      for (let i = 0; i < rgbA.length; i++) sum += Math.abs(rgbA[i] - rgbB[i]);
      const meanDiff = sum / rgbA.length;
      assert.ok(meanDiff < threshold, `${label}: mean pixel diff ${meanDiff.toFixed(6)}/255 exceeded ${threshold}/255`);
    };

    // 2. Seek determinism: 1.5 -> 16.5 -> 1.5 produces identical pixels (mean diff < 0.05/255)
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(1.5)', awaitPromise: true });
    const shotA = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(16.5)', awaitPromise: true });
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(1.5)', awaitPromise: true });
    const shotB = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    assertPixelsMatch(shotA, shotB, 0.05, 'seek(1.5) determinism');

    // 3. boundsOf & itemsAt
    const bBefore = await evalJson(`(async () => { await window.__video.seek(0); return window.__video.boundsOf('sc_0_it_0'); })()`);
    assert.equal(bBefore, null, 'hookPill should have null bounds before its start time');

    const bVisible = await evalJson(`(async () => { await window.__video.seek(1.5); return window.__video.boundsOf('sc_0_it_0'); })()`);
    assert.ok(bVisible && bVisible.width > 100 && bVisible.height > 40, 'hookPill should have valid bounds at t=1.5');
    const cx = bVisible.x + bVisible.width / 2;
    const cy = bVisible.y + bVisible.height / 2;

    const hits = await evalJson(`window.__video.itemsAt(${cx}, ${cy}, 1.5)`);
    assert.ok(hits.some((h) => h.id === 'sc_0_it_0'), 'itemsAt center of hookPill should include sc_0_it_0');
    const emptyHits = await evalJson(`window.__video.itemsAt(5, 5, 1.5)`);
    assert.equal(emptyHits.length, 0, 'itemsAt empty corner should return []');

    // 4. applyPatch updates rendered text while preserving time and IDs
    const patchedText = await evalJson(`(async () => {
      await window.__video.seek(1.5);
      await window.__video.applyPatch([{ op: 'replace', path: '/scenes/0/items/0/text', value: 'اختبار مباشر' }]);
      return {
        t: window.__video.time(),
        text: window.__video.getContent().scenes[0].items[0].text,
        domText: document.querySelector('[data-item-id="sc_0_it_0"]').textContent
      };
    })()`);
    assert.equal(patchedText.t, 1.5);
    assert.equal(patchedText.text, 'اختبار مباشر');
    assert.ok(patchedText.domText.includes('اختبار مباشر'));

    // 5. load() with 16:9 switches stage to 1920x1080 and boundsOf/itemsAt work in 16:9
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    const wideRes = await evalJson(`(async () => {
      const c16 = {
        meta: { title: 'wide test', aspect: '16:9', fps: 30, duration: 5 },
        brand: { cardTitle: 'اختبار أفقي', cardSubtitle: 'شام الريادة' },
        media: {},
        scenes: [{
          id: 'wide_sc', layout: 'card', from: 0, to: 5,
          items: [{ id: 'wide_pill', type: 'hookPill', at: 0.1, text: 'مقاس أفقي', slot: 'underCard' }]
        }]
      };
      await window.__video.load(c16);
      await window.__video.seek(1.0);
      const b = window.__video.boundsOf('wide_pill');
      const hits = b ? window.__video.itemsAt(b.x + b.width / 2, b.y + b.height / 2, 1.0) : [];
      return {
        aspect: window.__video.aspect,
        stage: window.__video.stage,
        cardW: Engine.layouts.CARD.w,
        bounds: b,
        hitIds: hits.map(h => h.id)
      };
    })()`);
    assert.equal(wideRes.aspect, '16:9');
    assert.deepEqual(wideRes.stage, { width: 1920, height: 1080 });
    assert.equal(wideRes.cardW, 1240);
    assert.ok(wideRes.bounds && wideRes.bounds.x > 400 && wideRes.bounds.right < 1520, 'wide_pill should be centered on 1920 stage');
    assert.deepEqual(wideRes.hitIds, ['wide_pill']);

    // 6. 16:9 graphics scene seek(1.0) -> seek(3.5) -> seek(1.0) is deterministic
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(1.0)', awaitPromise: true });
    const wShotA = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(3.5)', awaitPromise: true });
    await cdp.send('Runtime.evaluate', { expression: 'window.__video.seek(1.0)', awaitPromise: true });
    const wShotB = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    assertPixelsMatch(wShotA, wShotB, 0.1, '16:9 seek(1.0) determinism');
  } finally {
    cdp.close();
    proc.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(outHtml, { force: true });
  }
});
