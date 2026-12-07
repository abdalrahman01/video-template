import type { ComponentType, LayerName } from '@video-editor/schema';

/** Bounding box of a rendered item in stage coordinates (0..stageW, 0..stageH). */
export interface EngineItemBounds {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
  readonly sceneId: string;
  readonly type: ComponentType;
  readonly layer: LayerName;
}

/** Hit-test entry returned by window.__video.itemsAt(x, y, t?). */
export interface EngineHitItem {
  readonly id: string;
  readonly sceneId: string;
  readonly type: ComponentType;
  readonly layer: LayerName;
  readonly bounds: EngineItemBounds;
}

/** Simple stage rectangle in stage coordinates. */
export interface StageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

export type SafeZoneKind = 'action' | 'title' | 'ui';

/** Safe-margin guide rectangle in stage pixel coordinates. */
export interface SafeZoneRect {
  readonly id: string;
  readonly labelAr: string;
  readonly kind: SafeZoneKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AlignmentGuide {
  readonly orientation: 'vertical' | 'horizontal';
  readonly position: number;
  readonly source: 'stage-center' | 'item-center' | 'item-edge';
}

export interface SnapPositionResult {
  readonly dx: number;
  readonly dy: number;
  readonly x: number;
  readonly y: number;
  readonly guides: readonly AlignmentGuide[];
}
