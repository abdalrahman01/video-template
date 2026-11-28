#!/usr/bin/env python3
"""gallery.py — contact sheet per component family, in every theme.
Usage: python3 -I tools/gallery.py <family|all> [--themes sham-riyada,ababil] [--scale 0.3]
Reads content/demo_<family>.json; its meta.gallery = [[t, "label"], ...] picks the frames.
Writes out/gallery/<family>.png (one row per theme)."""
import argparse, asyncio, glob, json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from snap import shots
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def run(fam, themes, scale):
    cj = os.path.join(ROOT, 'content', f'demo_{fam}.json'); G = json.load(open(cj, encoding='utf-8'))['meta']['gallery']
    rows, errs_all = [], []
    for th in themes:
        out = os.path.join(ROOT, 'out', 'gallery', f'demo_{fam}_{th}.html')
        subprocess.run([sys.executable, '-I', os.path.join(ROOT, 'tools', 'build.py'), cj, '--theme', th, '--out', out], check=True, capture_output=True)
        ims, errs = asyncio.run(shots(out, [g[0] for g in G], scale)); rows.append((th, ims)); errs_all += [f'{th}: {e}' for e in errs]
    w, h = rows[0][1][0].size; lab = 30
    S = Image.new('RGB', (w * len(G), (h + lab) * len(rows)), (16, 16, 16)); d = ImageDraw.Draw(S)
    try: fnt = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 17)
    except Exception: fnt = None
    for r, (th, ims) in enumerate(rows):
        for i, im in enumerate(ims):
            x, y = i * w, r * (h + lab); S.paste(im, (x, y + lab)); d.text((x + 6, y + 6), f'{th} · {G[i][1]} · {G[i][0]}s', fill=(235, 235, 235), font=fnt)
    p = os.path.join(ROOT, 'out', 'gallery', f'{fam}.png'); S.save(p)
    for e in errs_all: print('  [err]', e)
    print(p)

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('family'); ap.add_argument('--themes', default='sham-riyada,ababil'); ap.add_argument('--scale', type=float, default=0.3)
    a = ap.parse_args(); os.makedirs(os.path.join(ROOT, 'out', 'gallery'), exist_ok=True)
    fams = [os.path.basename(f)[5:-5] for f in sorted(glob.glob(os.path.join(ROOT, 'content', 'demo_*.json')))] if a.family == 'all' else [a.family]
    for f in fams: run(f, a.themes.split(','), a.scale)
