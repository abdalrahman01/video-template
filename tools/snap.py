#!/usr/bin/env python3
"""snap.py — contact sheet of frames from a built page.
Usage: python3 -I tools/snap.py out/<video>.html t1,t2,... [--scale 0.35] [--out sheet.png] [--labels]"""
import argparse, asyncio, io, os
from PIL import Image, ImageDraw, ImageFont

async def shots(html, ts, scale):
    from playwright.async_api import async_playwright
    errs, ims = [], []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars'])
        pg = await b.new_page(viewport={'width': 1080, 'height': 1920}, device_scale_factor=scale)
        pg.on('console', lambda m: m.type == 'error' and errs.append(m.text[:200]))
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)[:300]))
        await pg.goto('file://' + os.path.abspath(html) + '?render')
        await pg.wait_for_function('!!window.__video', timeout=20000)
        await pg.evaluate('window.__video.ready')
        for t in ts:
            await pg.evaluate(f'window.__video.seek({t})')
            ims.append(Image.open(io.BytesIO(await pg.screenshot(type='png'))).convert('RGB'))
        await b.close()
    return ims, errs

def sheet(ims, labels, out, cols=None):
    cols = cols or len(ims); rows = (len(ims) + cols - 1) // cols
    w, h = ims[0].size; S = Image.new('RGB', (w * cols, (h + 34) * rows), (20, 20, 20)); d = ImageDraw.Draw(S)
    try: fnt = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 22)
    except Exception: fnt = None
    for i, im in enumerate(ims):
        x, y = (i % cols) * w, (i // cols) * (h + 34); S.paste(im, (x, y + 34)); d.text((x + 8, y + 5), labels[i], fill=(230, 230, 230), font=fnt)
    S.save(out); return out

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('html'); ap.add_argument('times')
    ap.add_argument('--scale', type=float, default=0.35); ap.add_argument('--out'); ap.add_argument('--cols', type=int)
    a = ap.parse_args(); ts = [float(x) for x in a.times.split(',')]
    ims, errs = asyncio.run(shots(a.html, ts, a.scale))
    for e in errs: print('[err]', e)
    print(sheet(ims, [f't={t:.2f}' for t in ts], a.out or os.path.splitext(a.html)[0] + '_sheet.png', a.cols))
