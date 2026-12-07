import type { AlignmentGuide, EngineItemBounds, SnapPositionResult, StageRect } from './types.js';

/** Default magnetic snapping threshold in stage pixels. */
export const DEFAULT_SNAP_THRESHOLD_PX = 12;

interface AxisCandidate {
  readonly position: number;
  readonly source: AlignmentGuide['source'];
}

export interface AlignmentCandidates {
  readonly vertical: readonly AxisCandidate[];
  readonly horizontal: readonly AxisCandidate[];
}

/** Collects vertical (X) and horizontal (Y) alignment snap lines from stage center and sibling items. */
export function collectAlignmentCandidates(
  stageSize: { readonly width: number; readonly height: number },
  otherBounds: readonly EngineItemBounds[],
): AlignmentCandidates {
  const vertical: AxisCandidate[] = [
    { position: stageSize.width / 2, source: 'stage-center' },
  ];
  const horizontal: AxisCandidate[] = [
    { position: stageSize.height / 2, source: 'stage-center' },
  ];

  for (const b of otherBounds) {
    vertical.push(
      { position: b.x, source: 'item-edge' },
      { position: b.x + b.width / 2, source: 'item-center' },
      { position: b.right, source: 'item-edge' },
    );
    horizontal.push(
      { position: b.y, source: 'item-edge' },
      { position: b.y + b.height / 2, source: 'item-center' },
      { position: b.bottom, source: 'item-edge' },
    );
  }

  return { vertical, horizontal };
}

function findBestAxisSnap(
  anchors: readonly number[],
  candidates: readonly AxisCandidate[],
  threshold: number,
): { readonly delta: number; readonly guide: AlignmentGuide } | null {
  let bestDelta = 0;
  let bestDist = threshold + 1;
  let bestCandidate: AxisCandidate | null = null;

  for (const anchor of anchors) {
    for (const cand of candidates) {
      const dist = Math.abs(cand.position - anchor);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestDelta = cand.position - anchor;
        bestCandidate = cand;
      }
    }
  }

  if (!bestCandidate) return null;
  return {
    delta: bestDelta,
    guide: {
      orientation: 'vertical',
      position: bestCandidate.position,
      source: bestCandidate.source,
    },
  };
}

/**
 * Snaps a moving bounding rectangle against stage center and other visible items.
 * Returns adjusted `(dx, dy)`, snapped top-left `(x, y)`, and active alignment guides.
 */
export function snapBoundsPosition(
  startBounds: StageRect,
  rawDx: number,
  rawDy: number,
  stageSize: { readonly width: number; readonly height: number },
  otherBounds: readonly EngineItemBounds[],
  threshold: number = DEFAULT_SNAP_THRESHOLD_PX,
): SnapPositionResult {
  const candidates = collectAlignmentCandidates(stageSize, otherBounds);

  const rawX = startBounds.x + rawDx;
  const rawY = startBounds.y + rawDy;

  const xAnchors = [rawX, rawX + startBounds.width / 2, rawX + startBounds.width];
  const yAnchors = [rawY, rawY + startBounds.height / 2, rawY + startBounds.height];

  const vSnap = findBestAxisSnap(xAnchors, candidates.vertical, threshold);
  const hSnap = findBestAxisSnap(yAnchors, candidates.horizontal, threshold);

  const dx = rawDx + (vSnap ? vSnap.delta : 0);
  const dy = rawDy + (hSnap ? hSnap.delta : 0);

  const guides: AlignmentGuide[] = [];
  if (vSnap) {
    guides.push({
      orientation: 'vertical',
      position: vSnap.guide.position,
      source: vSnap.guide.source,
    });
  }
  if (hSnap) {
    guides.push({
      orientation: 'horizontal',
      position: hSnap.guide.position,
      source: hSnap.guide.source,
    });
  }

  return {
    dx: Math.round(dx * 100) / 100,
    dy: Math.round(dy * 100) / 100,
    x: Math.round((startBounds.x + dx) * 100) / 100,
    y: Math.round((startBounds.y + dy) * 100) / 100,
    guides,
  };
}
