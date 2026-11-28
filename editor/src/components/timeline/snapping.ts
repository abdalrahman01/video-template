import type { VideoContent } from '@video-editor/schema';
import { clamp, roundTime } from './timelineMath.js';
import type { SnapPoint, WordTiming } from './types.js';

export interface SnapResult {
  readonly time: number;
  readonly snappedTo: SnapPoint | null;
}

/** Collect magnetic snap targets from scene boundaries and spoken word boundaries. */
export function collectSnapPoints(
  content: VideoContent,
  words: readonly WordTiming[] = [],
): SnapPoint[] {
  const duration = Math.max(0.1, content.meta.duration);
  const points: SnapPoint[] = [];

  content.scenes.forEach((scene, idx) => {
    points.push({
      time: roundTime(scene.from),
      kind: 'scene',
      label: `بداية المشهد #${idx + 1}`,
    });
    const sceneEnd = scene.to ?? duration;
    points.push({
      time: roundTime(sceneEnd),
      kind: 'scene',
      label: `نهاية المشهد #${idx + 1}`,
    });
  });

  words.forEach((w) => {
    points.push({
      time: roundTime(w.start),
      kind: 'word',
      label: w.text,
      wordIndex: w.wordIndex,
    });
    points.push({
      time: roundTime(w.end),
      kind: 'word',
      label: `نهاية: ${w.text}`,
      wordIndex: w.wordIndex,
    });
  });

  return points;
}

/** Snap a raw timestamp to the nearest target within `thresholdSeconds`. */
export function snapTime(
  rawTime: number,
  snapPoints: readonly SnapPoint[],
  pxPerSecond: number,
  enabled: boolean,
  snapPixelRadius = 10,
): SnapResult {
  const rounded = roundTime(rawTime);
  if (!enabled || snapPoints.length === 0) {
    return { time: rounded, snappedTo: null };
  }

  const thresholdSeconds = clamp(snapPixelRadius / Math.max(1, pxPerSecond), 0.08, 0.35);
  let best: SnapPoint | null = null;
  let bestDist = Infinity;

  for (const pt of snapPoints) {
    const dist = Math.abs(pt.time - rawTime);
    if (dist <= thresholdSeconds && dist < bestDist) {
      bestDist = dist;
      best = pt;
    }
  }

  if (best) {
    return { time: roundTime(best.time), snappedTo: best };
  }
  return { time: rounded, snappedTo: null };
}
