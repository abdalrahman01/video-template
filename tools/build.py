#!/usr/bin/env python3
"""build.py — content/<video>.json + theme → out/<video>.html

Usage:  python3 -I tools/build.py content/<video>.json [--theme name] [--out path.html]

The page is self-contained (engine, GSAP, fonts, logos inlined) except media files,
which are referenced relative to the output file. Missing media are flagged so the
engine shows labelled placeholders instead of crashing.
"""
import json, base64, io, os, re, sys, argparse, hashlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
j = lambda *p: os.path.join(ROOT, *p)

def b64uri(path, mime=None):
    ext = path.rsplit('.', 1)[-1].lower()
    mime = mime or {'svg': 'image/svg+xml', 'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg',
                    'woff2': 'font/woff2', 'ttf': 'font/ttf'}[ext]
    return f'data:{mime};base64,' + base64.b64encode(open(path, 'rb').read()).decode()

def woff2_of(ttf_path):
    """ttf → woff2 (cached beside the font in _w2/)."""
    d = os.path.join(os.path.dirname(ttf_path), '_w2')
    os.makedirs(d, exist_ok=True)
    key = hashlib.md5((os.path.basename(ttf_path) + str(os.path.getmtime(ttf_path))).encode()).hexdigest()[:10]
    out = os.path.join(d, key + '.woff2')
    if not os.path.exists(out):
        from fontTools.ttLib import TTFont
        f = TTFont(ttf_path); f.flavor = 'woff2'; b = io.BytesIO(); f.save(b)
        open(out, 'wb').write(b.getvalue())
    return out

def font_css(theme, tdir):
    css, fams = [], {}
    faces_file = theme['fonts'].get('faces')
    if faces_file:                                     # pre-split faces (original woff2 set)
        for f in json.load(open(os.path.join(tdir, faces_file))):
            src = b64uri(os.path.join(tdir, os.path.dirname(faces_file), os.path.basename(f['file'])))
            ur = f" unicode-range:{f['unicodeRange']};" if f.get('unicodeRange') else ''
            css.append(f"@font-face{{font-family:'{f['family']}';font-weight:{f['weight']};font-style:normal;"
                       f"font-display:block;{ur}src:url({src}) format('woff2')}}")
    for role in ('display', 'body', 'verse', 'kufi'):
        spec = theme['fonts'].get(role)
        if not spec: fams[role] = fams.get('body', 'sans-serif'); continue
        if spec.get('family'):                         # faces already emitted above
            fams[role] = spec['family']; continue
        fam = 'F-' + role; fams[role] = fam
        adj = f"size-adjust:{spec['sizeAdjust']}%;" if spec.get('sizeAdjust') else ''
        files = spec.get('files') or {'1 1000': spec['file']}
        for wrange, rel in files.items():
            src = b64uri(woff2_of(os.path.join(tdir, rel)))
            css.append(f"@font-face{{font-family:'{fam}';font-weight:{wrange};font-style:normal;"
                       f"font-display:block;{adj}src:url({src}) format('woff2')}}")
    return '\n'.join(css), fams

def resolve_theme(name):
    tdir = j('themes', name)
    theme = json.load(open(os.path.join(tdir, 'theme.json'), encoding='utf-8'))
    fcss, fams = font_css(theme, tdir)
    for k, v in list((theme.get('logos') or {}).items()):     # file paths → data URIs under <key>Uri
        if isinstance(v, str) and re.search(r'\.(svg|png|jpe?g)$', v) and os.path.exists(os.path.join(tdir, v)):
            theme['logos'][k + 'Uri'] = b64uri(os.path.join(tdir, v))
    d = theme.get('decor') or {}
    if d.get('pattern') and d['pattern'] != 'grid' and os.path.exists(os.path.join(tdir, d['pattern'])):
        d['patternUri'] = b64uri(os.path.join(tdir, d['pattern']))
    theme['decor'] = d
    # sizeAdjust on pre-split faces (faces.json entries may carry it)
    return theme, fcss, fams

def font_css_faces_adjust(css, tdir, theme):
    """faces.json entries may carry sizeAdjust; patch them in (font_css above ignores it)."""
    ff = theme['fonts'].get('faces')
    if not ff: return css
    for f in json.load(open(os.path.join(tdir, ff))):
        if f.get('sizeAdjust'):
            css = css.replace(f"@font-face{{font-family:'{f['family']}';font-weight:{f['weight']};",
                              f"@font-face{{font-family:'{f['family']}';font-weight:{f['weight']};size-adjust:{f['sizeAdjust']}%;")
    return css

def validate(content, comps_src):
    """Light checks with readable messages (Arabic + English)."""
    warn = []
    meta = content.get('meta') or {}
    aspect = meta.get('aspect') or meta.get('aspectRatio')
    if aspect and aspect not in ('9:16', '16:9'):
        warn.append(f'meta.aspect="{aspect}" غير مدعوم / unsupported (use "9:16" or "16:9")')
    known = set(re.findall(r"Lib\.register\('([A-Za-z0-9_]+)'", comps_src))
    media = content.get('media') or {}
    last = 0
    for i, sc in enumerate(content.get('scenes') or []):
        if sc.get('from', 0) < last - 1e-6: warn.append(f'scene {i}: from={sc.get("from")} يبدأ قبل نهاية المشهد السابق / overlaps previous scene')
        last = sc.get('to', last)
        if sc.get('layout') not in ('card', 'full'): warn.append(f'scene {i}: layout must be "card" or "full"')
        fl = sc.get('footage') or []
        for f in (fl if isinstance(fl, list) else [fl]):
            if f.get('media') not in media: warn.append(f'scene {i}: footage media "{f.get("media")}" غير معرّف في media')
        for it in sc.get('items') or []:
            if it.get('type') not in known: warn.append(f'scene {i}: نوع غير معروف / unknown component "{it.get("type")}"')
            if 'at' not in it: warn.append(f'scene {i}: "{it.get("type")}" بدون at')
            elif not (sc.get('from', 0) - 1e-6 <= it['at'] <= sc.get('to', 1e9)): warn.append(f'scene {i}: "{it.get("type")}" at={it["at"]} خارج حدود المشهد')
    return warn

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('content'); ap.add_argument('--theme'); ap.add_argument('--out')
    a = ap.parse_args()
    cpath = os.path.abspath(a.content)
    content = json.load(open(cpath, encoding='utf-8'))
    tname = a.theme or (content.get('meta') or {}).get('theme') or 'sham-riyada'
    theme, fcss, fams = resolve_theme(tname)
    fcss = font_css_faces_adjust(fcss, j('themes', tname), theme)
    name = os.path.splitext(os.path.basename(cpath))[0]
    out = os.path.abspath(a.out or j('out', name + ('' if not a.theme else '_' + tname) + '.html'))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    # media: relative URLs from the output file; flag missing ones
    media = {}
    for mid, m in (content.get('media') or {}).items():
        if isinstance(m, str): m = {'src': m}
        src = m.get('src', '')
        path = src if os.path.isabs(src) else os.path.join(ROOT, src)
        e = {'url': os.path.relpath(path, os.path.dirname(out)).replace(os.sep, '/'), 'label': m.get('label') or os.path.basename(src)}
        if not os.path.exists(path): e['missing'] = True; e['label'] = f'{e["label"]} (missing)'; print(f'  ! missing media "{mid}": {src}')
        if m.get('audio'): e['audio'] = True; e['audioOffset'] = m.get('audioOffset', 0)
        media[mid] = e
    comps = ''.join(f'\n/* ==== {f} ==== */\n' + open(j('components', f), encoding='utf-8').read()
                    for f in sorted(os.listdir(j('components'))) if f.endswith('.js'))
    for w in validate(content, comps): print('  ! ' + w)
    cvars = ';'.join(f'--c-{k}:{v}' for k, v in theme['colors'].items())
    fvars = ';'.join(f"--f-{r}:'{fam}',sans-serif" for r, fam in fams.items())
    T = {k: theme[k] for k in ('name', 'colors', 'logos', 'decor', 'layouts') if k in theme}
    J = lambda o: json.dumps(o, ensure_ascii=False).replace('</', '<\\/')
    html = f'''<!DOCTYPE html>
<html lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{(content.get('meta') or {}).get('title', name)}</title>
<style>{fcss}
:root{{{cvars};{fvars}}}</style>
</head><body>
<div id="viewport"></div><div id="ui"></div>
<script>{open(j('vendor', 'gsap.min.js'), encoding='utf-8').read()}</script>
<script>{open(j('engine', 'core.js'), encoding='utf-8').read()}</script>
<script>{open(j('engine', 'layouts.js'), encoding='utf-8').read()}</script>
<script>{comps}</script>
<script>Engine.boot({J(content)}, {J(T)}, {J(media)});</script>
</body></html>'''
    open(out, 'w', encoding='utf-8').write(html)
    print(out, f'{len(html)/1e6:.2f} MB, theme {tname}')

if __name__ == '__main__':
    main()
