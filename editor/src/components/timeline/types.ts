import type { ComponentType } from '@video-editor/schema';

export const COMPONENT_DRAG_MIME = 'application/x-video-component';
export const MEDIA_DRAG_MIME = 'application/x-video-editor-media';

export interface WordTiming {
  readonly wordIndex: number;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface SnapPoint {
  readonly time: number;
  readonly kind: 'scene' | 'word' | 'playhead';
  readonly label?: string;
  readonly wordIndex?: number;
}

export interface TimelineItemBlock {
  readonly sceneIdx: number;
  readonly itemIdx: number;
  readonly id: string;
  readonly type: ComponentType;
  readonly labelAr: string;
  readonly start: number;
  readonly end: number;
  readonly hasExplicitOut: boolean;
  readonly sceneFrom: number;
  readonly sceneEnd: number;
  readonly wordRef?: {
    readonly wordIndex: number;
    readonly offset?: number;
  };
}

export interface PackedTimelineItem extends TimelineItemBlock {
  readonly lane: number;
}

export interface PackedLanesResult {
  readonly items: PackedTimelineItem[];
  readonly laneCount: number;
}

export interface FootageSegment {
  readonly sceneIdx: number;
  readonly cutIdx: number;
  readonly mediaId: string;
  readonly label: string;
  readonly src: string;
  readonly start: number;
  readonly end: number;
  readonly offset?: number;
}

export interface KeyframeMarker {
  readonly id: string;
  readonly sceneIdx: number;
  readonly keyIdx: number;
  readonly kind: 'mediaBox' | 'assembly';
  readonly at: number;
  readonly label: string;
}
