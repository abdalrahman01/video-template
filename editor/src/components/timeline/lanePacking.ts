import { COMPONENT_REGISTRY, type VideoContent } from '@video-editor/schema';
import { MIN_ITEM_DURATION } from './timelineMath.js';
import type {
  FootageSegment,
  KeyframeMarker,
  PackedLanesResult,
  PackedTimelineItem,
  TimelineItemBlock,
} from './types.js';

/** Extract all item blocks across scenes with normalized start/end bounds. */
export function collectTimelineItems(content: VideoContent): TimelineItemBlock[] {
  const duration = Math.max(0.1, content.meta.duration);
  const blocks: TimelineItemBlock[] = [];

  content.scenes.forEach((scene, sceneIdx) => {
    const sceneEnd = scene.to ?? duration;
    (scene.items ?? []).forEach((item, itemIdx) => {
      const meta = COMPONENT_REGISTRY[item.type];
      const start = item.at;
      const rawEnd = item.out ?? sceneEnd;
      const end = Math.max(start + MIN_ITEM_DURATION, rawEnd);
      const wordRef =
        'wordRef' in item && item.wordRef && typeof item.wordRef === 'object'
          ? (item.wordRef as { wordIndex: number; offset?: number })
          : undefined;

      blocks.push({
        sceneIdx,
        itemIdx,
        id: item.id ?? `sc_${sceneIdx}_it_${itemIdx}`,
        type: item.type,
        labelAr: meta?.labelAr ?? item.type,
        start,
        end,
        hasExplicitOut: item.out !== undefined,
        sceneFrom: scene.from,
        sceneEnd,
        wordRef,
      });
    });
  });

  return blocks;
}

/**
 * Greedy interval-graph lane packing so simultaneous items never visually overlap.
 * Touching intervals (a.end <= b.start) are allowed to share the same lane.
 */
export function packItemsIntoLanes(blocks: readonly TimelineItemBlock[]): PackedLanesResult {
  if (blocks.length === 0) {
    return { items: [], laneCount: 1 };
  }

  const sorted = [...blocks].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    if (a.sceneIdx !== b.sceneIdx) return a.sceneIdx - b.sceneIdx;
    return a.itemIdx - b.itemIdx;
  });

  const laneEnds: number[] = [];
  const packed: PackedTimelineItem[] = [];

  for (const item of sorted) {
    let assignedLane = -1;
    for (let i = 0; i < laneEnds.length; i++) {
      if (laneEnds[i]! <= item.start + 1e-6) {
        assignedLane = i;
        laneEnds[i] = item.end;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(item.end);
    }
    packed.push({ ...item, lane: assignedLane });
  }

  return {
    items: packed,
    laneCount: Math.max(1, laneEnds.length),
  };
}

export interface PackedFootageSegment extends FootageSegment {
  readonly lane: number;
}

export interface PackedFootageResult {
  readonly segments: PackedFootageSegment[];
  readonly laneCount: number;
}

/** Collect footage segments across all scenes (supports single cut or cut array). */
export function collectFootageSegments(content: VideoContent): FootageSegment[] {
  const duration = Math.max(0.1, content.meta.duration);
  const mediaMap = content.media ?? {};
  const segments: FootageSegment[] = [];

  content.scenes.forEach((scene, sceneIdx) => {
    if (!scene.footage) return;
    const sceneEnd = scene.to ?? duration;
    const cuts = Array.isArray(scene.footage) ? scene.footage : [scene.footage];

    cuts.forEach((cut, cutIdx) => {
      const start = cut.at ?? scene.from;
      const nextLater = cuts.slice(cutIdx + 1).find((c) => (c.at ?? scene.from) > start + 1e-6);
      const rawEnd = nextLater?.at ?? sceneEnd;
      const end = Math.max(start + 0.5, rawEnd);
      const entry = mediaMap[cut.media];
      segments.push({
        sceneIdx,
        cutIdx,
        mediaId: cut.media,
        label: entry?.label ?? cut.media,
        src: entry?.src ?? cut.media,
        start,
        end,
        offset: cut.offset,
      });
    });
  });

  return segments;
}

/**
 * Pack overlapping footage cuts (e.g. two cuts with the same `at`) into distinct visual lanes
 * so every cut stays visible, clickable, and draggable without hiding behind another cut.
 */
export function packFootageIntoLanes(segments: readonly FootageSegment[]): PackedFootageResult {
  if (segments.length === 0) {
    return { segments: [], laneCount: 1 };
  }

  const sorted = [...segments].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.sceneIdx !== b.sceneIdx) return a.sceneIdx - b.sceneIdx;
    return a.cutIdx - b.cutIdx;
  });

  const laneEnds: number[] = [];
  const packed: PackedFootageSegment[] = [];

  for (const seg of sorted) {
    let assignedLane = -1;
    for (let i = 0; i < laneEnds.length; i++) {
      if (laneEnds[i]! <= seg.start + 1e-6) {
        assignedLane = i;
        laneEnds[i] = seg.end;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(seg.end);
    }
    packed.push({ ...seg, lane: assignedLane });
  }

  return {
    segments: packed,
    laneCount: Math.max(1, laneEnds.length),
  };
}

/** Collect mediaBox and assembly keyframes across all scenes. */
export function collectKeyframeMarkers(content: VideoContent): KeyframeMarker[] {
  const markers: KeyframeMarker[] = [];

  content.scenes.forEach((scene, sceneIdx) => {
    (scene.mediaBox ?? []).forEach((kf, keyIdx) => {
      const boxDesc = typeof kf.box === 'string' ? kf.box : 'مخصص';
      markers.push({
        id: `mb_${sceneIdx}_${keyIdx}`,
        sceneIdx,
        keyIdx,
        kind: 'mediaBox',
        at: kf.at,
        label: `مربع الفيديو (${boxDesc})`,
      });
    });

    (scene.assembly ?? []).forEach((kf, keyIdx) => {
      const parts: string[] = [];
      if (kf.y !== undefined) parts.push(`y=${kf.y}`);
      if (kf.scale !== undefined) parts.push(`scale=${kf.scale}`);
      markers.push({
        id: `asm_${sceneIdx}_${keyIdx}`,
        sceneIdx,
        keyIdx,
        kind: 'assembly',
        at: kf.at,
        label: `حركة البطاقة${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`,
      });
    });
  });

  return markers;
}
