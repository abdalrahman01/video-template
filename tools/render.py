#!/usr/bin/env python3
"""render.py — out/<video>.html → out/<video>.mp4 (H.264 + audio).

Usage:
  python3 -I tools/render.py out/<video>.html [options]

Options:
  --from S              Start time in seconds (default: 0)
  --to S                End time in seconds (default: full duration)
  --fps N               Frames per second (default: 30)
  --out path.mp4        Output MP4 path (default: <html_stem>.mp4)
  --crf N               x264 CRF quality (default: 18 for full, 26 for draft)
  --quality full|draft  Render quality preset (default: full)
  --workers N           Parallel worker count (0 = auto, 1 = sequential, >1 = chunked)

Seeks every frame deterministically, pipes PNGs to ffmpeg, supports chunked
parallel rendering (merged with ffmpeg concat), muxes audio from media flagged
`audio: true` (via window.__video.audio), and emits structured PROGRESS lines
on stdout for editor/server progress tracking.
"""
import argparse
import asyncio
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

MACOS_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

CHROME_CANDIDATES = (
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    MACOS_CHROME_PATH,
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    os.path.expanduser('~/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    os.path.expanduser('~/Applications/Chromium.app/Contents/MacOS/Chromium'),
)

BROWSER_LAUNCH_ARGS = [
    '--allow-file-access-from-files',
    '--autoplay-policy=no-user-gesture-required',
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
]

# Minimum frame count before auto mode enables parallel workers.
AUTO_PARALLEL_MIN_FRAMES = 180  # ~6s @ 30fps


def detect_chrome_executable():
    """Return an installed Chrome/Chromium binary path if found, else None (use Playwright bundled)."""
    env_path = os.environ.get('CHROME_EXECUTABLE_PATH')
    if env_path and os.path.isfile(env_path):
        return env_path
    for candidate in CHROME_CANDIDATES:
        if os.path.isfile(candidate):
            return candidate
    return None


def resolve_worker_count(requested_workers: int, total_frames: int) -> int:
    """Resolve effective worker count (auto=0 picks a sensible Apple Silicon / multi-core count)."""
    if total_frames <= 1:
        return 1
    if requested_workers is None or requested_workers <= 0:
        if total_frames < AUTO_PARALLEL_MIN_FRAMES:
            return 1
        cpu_count = os.cpu_count() or 2
        auto_workers = max(1, min(4, cpu_count // 2))
        return min(auto_workers, total_frames)
    return max(1, min(int(requested_workers), 16, total_frames))


def split_frame_ranges(total_frames: int, workers: int):
    """Split [0, total_frames) into `workers` contiguous non-empty (start, end) ranges."""
    workers = max(1, min(workers, total_frames))
    base, rem = divmod(total_frames, workers)
    ranges = []
    start = 0
    for idx in range(workers):
        size = base + (1 if idx < rem else 0)
        end = start + size
        if size > 0:
            ranges.append((start, end))
        start = end
    return ranges


def format_progress_line(
    frame: int,
    total_frames: int,
    eta_sec=None,
    percent=None,
    stage: str = 'rendering',
) -> str:
    """Format a structured PROGRESS JSON line for stdout consumers."""
    safe_total = max(1, int(total_frames))
    safe_frame = max(0, min(int(frame), safe_total))
    if percent is None:
        pct = min(99, int((safe_frame / safe_total) * 100)) if safe_frame < safe_total else 100
    else:
        pct = max(0, min(100, int(round(percent))))
    payload = {
        'percent': pct,
        'frame': safe_frame,
        'totalFrames': safe_total,
        'etaSec': None if eta_sec is None else max(0, int(round(eta_sec))),
        'stage': stage,
    }
    return 'PROGRESS ' + json.dumps(payload, separators=(',', ':'))


def emit_progress(
    frame: int,
    total_frames: int,
    eta_sec=None,
    percent=None,
    stage: str = 'rendering',
):
    print(
        format_progress_line(
            frame=frame,
            total_frames=total_frames,
            eta_sec=eta_sec,
            percent=percent,
            stage=stage,
        ),
        flush=True,
    )


def build_ffmpeg_encode_cmd(fps: int, crf: str, preset: str, out_path: str, scale_even: bool = True):
    cmd = [
        'ffmpeg', '-v', 'error', '-y',
        '-f', 'image2pipe', '-vcodec', 'png',
        '-framerate', str(fps), '-i', '-',
    ]
    if scale_even:
        cmd += ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2']
    cmd += [
        '-c:v', 'libx264',
        '-preset', preset,
        '-crf', str(crf),
        '-pix_fmt', 'yuv420p',
        out_path,
    ]
    return cmd


async def launch_browser(playwright, executable_path=None):
    """Launch Chromium/Chrome, automatically falling back to system Chrome if bundled Chromium is missing."""
    attempts = []
    if executable_path:
        attempts.append({'args': BROWSER_LAUNCH_ARGS, 'executable_path': executable_path})
        attempts.append({'args': BROWSER_LAUNCH_ARGS, 'channel': 'chrome'})
        attempts.append({'args': BROWSER_LAUNCH_ARGS})
    else:
        attempts.append({'args': BROWSER_LAUNCH_ARGS})
        attempts.append({'args': BROWSER_LAUNCH_ARGS, 'channel': 'chrome'})
        if os.path.isfile(MACOS_CHROME_PATH):
            attempts.append({'args': BROWSER_LAUNCH_ARGS, 'executable_path': MACOS_CHROME_PATH})

    last_error = None
    for launch_kwargs in attempts:
        try:
            return await playwright.chromium.launch(**launch_kwargs)
        except Exception as exc:
            last_error = exc
    raise last_error


async def prepare_page(browser, html_path: str, device_scale_factor: float = 1.0, stage_override=None):
    viewport = {
        'width': int(stage_override['width']) if stage_override else 1080,
        'height': int(stage_override['height']) if stage_override else 1920,
    }
    context = await browser.new_context(
        viewport=viewport,
        device_scale_factor=device_scale_factor,
    )
    pg = await context.new_page()
    pg.on('console', lambda m: m.type == 'error' and print('[console]', m.text[:300], file=sys.stderr))
    pg.on('pageerror', lambda e: print('[pageerror]', str(e)[:300], file=sys.stderr))
    await pg.goto('file://' + html_path + '?render')
    await pg.wait_for_function(
        'window.__video && window.__video.__isReady===undefined ? !!window.__video : true',
        timeout=20000,
    )
    await pg.evaluate('window.__video.ready.then(()=>window.__rdy=1)')
    await pg.wait_for_function('window.__rdy===1', timeout=120000)
    stage = await pg.evaluate('window.__video.stage || {width:1080,height:1920}')
    w = int(stage.get('width', 1080))
    h = int(stage.get('height', 1920))
    if w != viewport['width'] or h != viewport['height']:
        await pg.set_viewport_size({'width': w, 'height': h})
        await pg.evaluate('window.Engine && window.Engine.fit && window.Engine.fit()')
    return context, pg, {'width': w, 'height': h}


class ProgressTracker:
    def __init__(self, total_frames: int):
        self.total_frames = max(1, int(total_frames))
        self.completed = 0
        self.start_time = time.monotonic()
        self.last_emit_time = 0.0
        self.step = max(1, min(15, self.total_frames // 50 or 1))

    def tick(self):
        self.completed += 1
        now = time.monotonic()
        should_emit = (
            self.completed == 1
            or self.completed >= self.total_frames
            or (self.completed % self.step == 0)
            or (now - self.last_emit_time >= 0.4)
        )
        if should_emit:
            elapsed = max(1e-6, now - self.start_time)
            rate = self.completed / elapsed
            remaining = max(0, self.total_frames - self.completed)
            eta = remaining / rate if rate > 0 else None
            # Cap rendering progress at 98% so muxing/finalization has room to finish cleanly
            pct = min(98, int((self.completed / self.total_frames) * 98))
            emit_progress(
                frame=self.completed,
                total_frames=self.total_frames,
                eta_sec=eta,
                percent=pct,
                stage='rendering',
            )
            self.last_emit_time = now


async def render_chunk(
    playwright,
    executable_path,
    html_path: str,
    stage: dict,
    dur: float,
    t0: float,
    fps: int,
    start_frame: int,
    end_frame: int,
    part_out: str,
    crf: str,
    preset: str,
    device_scale_factor: float,
    tracker: ProgressTracker,
):
    browser = await launch_browser(playwright, executable_path)
    ff = None
    try:
        context, pg, _ = await prepare_page(
            browser,
            html_path,
            device_scale_factor=device_scale_factor,
            stage_override=stage,
        )
        ff = subprocess.Popen(
            build_ffmpeg_encode_cmd(fps=fps, crf=crf, preset=preset, out_path=part_out),
            stdin=subprocess.PIPE,
        )
        try:
            for i in range(start_frame, end_frame):
                t = min(t0 + i / fps, max(0.0, dur - 1e-4))
                await pg.evaluate(f'window.__video.seek({t})')
                png_bytes = await pg.screenshot(type='png')
                ff.stdin.write(png_bytes)
                tracker.tick()
        finally:
            if ff.stdin and not ff.stdin.closed:
                ff.stdin.close()
            ff.wait()
            await context.close()
        if ff.returncode != 0:
            raise RuntimeError(f'ffmpeg chunk render failed for frames {start_frame}-{end_frame}')
    finally:
        if ff is not None and ff.poll() is None:
            ff.kill()
            ff.wait()
        await browser.close()


def concat_video_parts(part_paths, out_video_path: str):
    """Concatenate encoded chunk MP4 files without re-encoding."""
    if len(part_paths) == 1:
        os.replace(part_paths[0], out_video_path)
        return
    list_fd, list_path = tempfile.mkstemp(prefix='render_concat_', suffix='.txt', dir=os.path.dirname(out_video_path))
    try:
        with os.fdopen(list_fd, 'w', encoding='utf-8') as f:
            for p in part_paths:
                escaped = os.path.abspath(p).replace("'", "'\\''")
                f.write(f"file '{escaped}'\n")
        cmd = [
            'ffmpeg', '-v', 'error', '-y',
            '-f', 'concat', '-safe', '0',
            '-i', list_path,
            '-c', 'copy',
            out_video_path,
        ]
        subprocess.run(cmd, check=True)
    finally:
        if os.path.exists(list_path):
            os.remove(list_path)
        for p in part_paths:
            if os.path.exists(p):
                os.remove(p)


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description='Render built HTML video template to MP4.')
    ap.add_argument('html', help='Path to built HTML file (e.g. out/sample.html)')
    ap.add_argument('--from', dest='t0', type=float, default=0.0, help='Start time in seconds')
    ap.add_argument('--to', dest='t1', type=float, default=None, help='End time in seconds')
    ap.add_argument('--fps', type=int, default=30, help='Frames per second (default: 30)')
    ap.add_argument('--out', help='Output MP4 path')
    ap.add_argument('--crf', default=None, help='x264 CRF value (default: 18 full, 26 draft)')
    ap.add_argument(
        '--quality',
        choices=('full', 'draft'),
        default='full',
        help='Quality preset: full (full-res, crf 18) or draft (half-res, fast encode)',
    )
    ap.add_argument(
        '--workers',
        type=int,
        default=0,
        help='Parallel worker count (0 = auto, 1 = sequential, >1 = chunked parallel)',
    )
    return ap.parse_args(argv)


async def main():
    a = parse_args()
    html = os.path.abspath(a.html)
    out = os.path.abspath(a.out) if a.out else os.path.splitext(html)[0] + '.mp4'
    os.makedirs(os.path.dirname(out), exist_ok=True)

    is_draft = a.quality == 'draft'
    crf = a.crf if a.crf is not None else ('26' if is_draft else '18')
    preset = 'veryfast' if is_draft else 'medium'
    device_scale_factor = 0.5 if is_draft else 1.0
    executable_path = detect_chrome_executable()

    from playwright.async_api import async_playwright

    tmp = out + '.video.mp4'
    part_dir = None

    async with async_playwright() as p:
        # Inspect clip metadata (duration, stage size, audio) in a lightweight initial browser pass
        probe_browser = await launch_browser(p, executable_path)
        try:
            probe_ctx, probe_pg, stage = await prepare_page(
                probe_browser,
                html,
                device_scale_factor=device_scale_factor,
            )
            dur = float(await probe_pg.evaluate('window.__video.duration'))
            audio = await probe_pg.evaluate('window.__video.audio')

            t0 = max(0.0, float(a.t0))
            t1 = min(float(a.t1) if a.t1 is not None else dur, dur)
            if t1 <= t0:
                raise ValueError(f'Invalid time range: --from ({t0}) must be less than --to ({t1})')

            n = max(1, round((t1 - t0) * a.fps))
            workers = resolve_worker_count(a.workers, n)

            emit_progress(frame=0, total_frames=n, eta_sec=None, percent=0, stage='rendering')
            tracker = ProgressTracker(n)

            if workers <= 1:
                # Reuse the already-loaded probe page for zero startup overhead
                ff = subprocess.Popen(
                    build_ffmpeg_encode_cmd(fps=a.fps, crf=crf, preset=preset, out_path=tmp),
                    stdin=subprocess.PIPE,
                )
                try:
                    for i in range(n):
                        t = min(t0 + i / a.fps, max(0.0, dur - 1e-4))
                        await probe_pg.evaluate(f'window.__video.seek({t})')
                        ff.stdin.write(await probe_pg.screenshot(type='png'))
                        tracker.tick()
                        if i % 60 == 0:
                            print(f'  frame {i}/{n}  t={t:.2f}', flush=True)
                finally:
                    if ff.stdin and not ff.stdin.closed:
                        ff.stdin.close()
                    ff.wait()
                await probe_ctx.close()
                await probe_browser.close()
                if ff.returncode != 0:
                    sys.exit('ffmpeg video pass failed')
            else:
                await probe_ctx.close()
                await probe_browser.close()

                ranges = split_frame_ranges(n, workers)
                part_dir = tempfile.mkdtemp(prefix='.render_parts_', dir=os.path.dirname(out))
                part_paths = [os.path.join(part_dir, f'part_{idx:03d}.mp4') for idx in range(len(ranges))]

                tasks = [
                    render_chunk(
                        playwright=p,
                        executable_path=executable_path,
                        html_path=html,
                        stage=stage,
                        dur=dur,
                        t0=t0,
                        fps=a.fps,
                        start_frame=s_f,
                        end_frame=e_f,
                        part_out=part_paths[idx],
                        crf=crf,
                        preset=preset,
                        device_scale_factor=device_scale_factor,
                        tracker=tracker,
                    )
                    for idx, (s_f, e_f) in enumerate(ranges)
                ]
                await asyncio.gather(*tasks)

                emit_progress(frame=n, total_frames=n, eta_sec=1, percent=99, stage='muxing')
                concat_video_parts(part_paths, tmp)
        except Exception:
            try:
                await probe_browser.close()
            except Exception:
                pass
            raise
        finally:
            if part_dir and os.path.isdir(part_dir):
                shutil.rmtree(part_dir, ignore_errors=True)

    emit_progress(frame=n, total_frames=n, eta_sec=1, percent=99, stage='muxing')
    if audio:
        m = audio[0]
        src = m['url']
        src = src if os.path.isabs(src) else os.path.normpath(os.path.join(os.path.dirname(html), src))
        off = (m.get('offset') or 0) + t0
        cmd = [
            'ffmpeg', '-v', 'error', '-y',
            '-i', tmp,
            '-ss', f'{off:.3f}', '-i', src,
            '-map', '0:v', '-map', '1:a:0',
            '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
            '-shortest', out,
        ]
        subprocess.run(cmd, check=True)
        os.remove(tmp)
    else:
        os.replace(tmp, out)

    emit_progress(frame=n, total_frames=n, eta_sec=0, percent=100, stage='done')
    print(
        out,
        f'{os.path.getsize(out)/1e6:.1f} MB, {n} frames @ {a.fps}fps'
        + (f' ({a.quality}, workers={workers})')
        + ('' if audio else ' (no audio)'),
        flush=True,
    )


if __name__ == '__main__':
    asyncio.run(main())
