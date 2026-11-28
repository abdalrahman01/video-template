#!/usr/bin/env python3
"""render.py — out/<video>.html → out/<video>.mp4 (H.264 + audio).

Usage: python3 -I tools/render.py out/<video>.html [--from S] [--to S] [--fps N] [--out path.mp4]
Seeks every frame deterministically, pipes PNGs to ffmpeg, then muxes audio
from the media flagged `audio: true` in the content (via window.__video.audio).
"""
import argparse, asyncio, os, subprocess, sys, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('html'); ap.add_argument('--from', dest='t0', type=float, default=0.0)
    ap.add_argument('--to', dest='t1', type=float, default=None)
    ap.add_argument('--fps', type=int, default=30); ap.add_argument('--out'); ap.add_argument('--crf', default='18')
    a = ap.parse_args()
    html = os.path.abspath(a.html)
    out = a.out or os.path.splitext(html)[0] + '.mp4'
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome',
            args=['--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required',
                  '--force-device-scale-factor=1', '--hide-scrollbars'])
        pg = await b.new_page(viewport={'width': 1080, 'height': 1920})
        pg.on('console', lambda m: m.type == 'error' and print('[console]', m.text[:300]))
        pg.on('pageerror', lambda e: print('[pageerror]', str(e)[:300]))
        await pg.goto('file://' + html + '?render')
        await pg.wait_for_function('window.__video && window.__video.__isReady===undefined ? !!window.__video : true', timeout=20000)
        await pg.evaluate('window.__video.ready.then(()=>window.__rdy=1)')
        await pg.wait_for_function('window.__rdy===1', timeout=120000)
        stage = await pg.evaluate('window.__video.stage || {width:1080,height:1920}')
        if stage.get('width', 1080) != 1080 or stage.get('height', 1920) != 1920:
            await pg.set_viewport_size({'width': int(stage['width']), 'height': int(stage['height'])})
            await pg.evaluate('window.Engine && window.Engine.fit && window.Engine.fit()')
        dur = await pg.evaluate('window.__video.duration')
        audio = await pg.evaluate('window.__video.audio')
        t1 = min(a.t1 if a.t1 is not None else dur, dur)
        n = max(1, round((t1 - a.t0) * a.fps))
        tmp = out + '.video.mp4'
        ff = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-vcodec', 'png',
                               '-framerate', str(a.fps), '-i', '-', '-c:v', 'libx264', '-preset', 'medium',
                               '-crf', a.crf, '-pix_fmt', 'yuv420p', tmp], stdin=subprocess.PIPE)
        for i in range(n):
            t = min(a.t0 + i / a.fps, dur - 1e-4)
            await pg.evaluate(f'window.__video.seek({t})')
            ff.stdin.write(await pg.screenshot(type='png'))
            if i % 60 == 0: print(f'  frame {i}/{n}  t={t:.2f}', flush=True)
        ff.stdin.close(); ff.wait(); await b.close()
    if ff.returncode: sys.exit('ffmpeg video pass failed')
    if audio:
        m = audio[0]
        src = m['url']; src = src if os.path.isabs(src) else os.path.normpath(os.path.join(os.path.dirname(html), src))
        off = (m.get('offset') or 0) + a.t0
        cmd = ['ffmpeg', '-v', 'error', '-y', '-i', tmp, '-ss', f'{off:.3f}', '-i', src,
               '-map', '0:v', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', out]
        subprocess.run(cmd, check=True); os.remove(tmp)
    else:
        os.replace(tmp, out)
    print(out, f'{os.path.getsize(out)/1e6:.1f} MB, {n} frames @ {a.fps}fps' + ('' if audio else ' (no audio)'))

asyncio.run(main())