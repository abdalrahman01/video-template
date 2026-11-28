import type { Scene } from '@video-editor/schema';

export const MIN_ITEM_DURATION = 0.2;
export const MIN_PX_PER_SECOND = 24;
export const MAX_PX_PER_SECOND = 240;
export const DEFAULT_PX_PER_SECOND = 64;

/** Round seconds to 2 decimal places for clean JSON Patch values. */
export function roundTime(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function timeToPx(time: number, pxPerSecond: number): number {
  return time * pxPerSecond;
}

export function pxToTime(px: number, pxPerSecond: number): number {
  if (pxPerSecond <= 0) return 0;
  return px / pxPerSecond;
}

/**
 * Convert a pointer clientX inside a timeline track rect to seconds.
 * In RTL mode, time 0 starts at rect.right and increases leftward toward rect.left.
 */
export function clientXToTime(
  clientX: number,
  rect: Pick<DOMRect, 'left' | 'right' | 'width'>,
  pxPerSecond: number,
  duration: number,
  isRtl = true,
): number {
  const safeX = Number.isFinite(clientX) ? clientX : isRtl ? rect.right : rect.left;
  const offsetPx = isRtl ? rect.right - safeX : safeX - rect.left;
  const clampedPx = clamp(offsetPx, 0, Math.max(0, rect.width || duration * pxPerSecond));
  return roundTime(clamp(pxToTime(clampedPx, pxPerSecond), 0, duration));
}

/**
 * Convert horizontal pointer movement delta (clientX - startClientX) into a time delta.
 * In RTL mode, moving left (negative clientX delta) advances forward in time (+deltaTime).
 */
export function deltaClientXToTime(
  deltaClientX: number,
  pxPerSecond: number,
  isRtl = true,
): number {
  const directedPx = isRtl ? -deltaClientX : deltaClientX;
  return pxToTime(directedPx, pxPerSecond);
}

/** Choose a clean ruler tick interval (in seconds) based on current zoom level. */
export function computeRulerStep(pxPerSecond: number): number {
  if (pxPerSecond >= 160) return 0.5;
  if (pxPerSecond >= 80) return 1;
  if (pxPerSecond >= 40) return 2;
  return 5;
}

/** Find the scene index covering `time`, falling back to the closest scene. */
export function findSceneIndexAtTime(
  scenes: readonly Scene[],
  time: number,
  duration: number,
): number {
  if (scenes.length === 0) return 0;
  const exact = scenes.findIndex((s) => {
    const end = s.to ?? duration;
    return time >= s.from && time <= end;
  });
  if (exact >= 0) return exact;

  // Fallback to closest scene boundary
  let bestIdx = 0;
  let bestDist = Infinity;
  scenes.forEach((s, idx) => {
    const end = s.to ?? duration;
    const dist = time < s.from ? s.from - time : time - end;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  });
  return bestIdx;
}
