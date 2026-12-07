import {
  COMPONENT_REGISTRY,
  type ContentItem,
  type FieldMeta,
  type VideoContent,
} from '@video-editor/schema';
import type { JsonPatchOp } from '../../api/syncClient.js';
import type { SelectionTarget } from '../PropertiesPanel.js';
import type { EngineItemBounds, ResizeCorner, StageRect } from './types.js';

export interface ResolvedItemRef {
  readonly sceneIdx: number;
  readonly itemIdx: number;
  readonly item: ContentItem;
  readonly itemId: string;
}

export interface PrimaryTextFieldInfo {
  readonly fieldName: string;
  readonly value: string;
  readonly required: boolean;
  readonly multiline: boolean;
}

const PRIMARY_TEXT_FIELD_NAMES = new Set(['text', 'title', 'quote', 'label', 'bar']);

function getComponentFields(item: ContentItem): readonly FieldMeta[] {
  return COMPONENT_REGISTRY[item.type].fields;
}

function getFieldMeta(item: ContentItem, name: string): FieldMeta | undefined {
  return getComponentFields(item).find((f) => f.name === name);
}

function hasField(item: ContentItem, name: string): boolean {
  return getFieldMeta(item, name) !== undefined;
}

function getRecord(item: ContentItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

function getDefaults(item: ContentItem): Record<string, unknown> {
  return COMPONENT_REGISTRY[item.type].defaults;
}

function roundPx(v: number): number {
  return Math.round(v);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function patchOp(
  rec: Record<string, unknown>,
  basePath: string,
  field: string,
  value: unknown,
): JsonPatchOp {
  return {
    op: rec[field] !== undefined ? 'replace' : 'add',
    path: `${basePath}/${field}`,
    value,
  };
}

/** Computes the canonical item ID matching engine/core.js fallback convention (`${sceneId}_it_${idx}`). */
export function getCanonicalItemId(
  sceneId: string | undefined,
  sceneIdx: number,
  item: ContentItem,
  itemIdx: number,
): string {
  if (item.id) return item.id;
  const resolvedSceneId = sceneId ?? `sc_${sceneIdx}`;
  return `${resolvedSceneId}_it_${itemIdx}`;
}

/** Resolves an engine itemId back to `(sceneIdx, itemIdx, item)` in `content`. */
export function resolveItemById(
  content: VideoContent | null,
  itemId: string,
): ResolvedItemRef | null {
  if (!content) return null;
  for (let sceneIdx = 0; sceneIdx < content.scenes.length; sceneIdx++) {
    const scene = content.scenes[sceneIdx]!;
    const items = scene.items ?? [];
    for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
      const item = items[itemIdx]!;
      const canonicalId = getCanonicalItemId(scene.id, sceneIdx, item, itemIdx);
      if (canonicalId === itemId || item.id === itemId) {
        return { sceneIdx, itemIdx, item, itemId: canonicalId };
      }
    }
  }
  return null;
}

/** Resolves the currently selected item from `SelectionTarget`. */
export function getSelectedItemInfo(
  content: VideoContent | null,
  selection: SelectionTarget | undefined,
): ResolvedItemRef | null {
  if (!content || !selection || selection.kind !== 'item') return null;
  const scene = content.scenes[selection.sceneIdx];
  const item = scene?.items?.[selection.itemIdx];
  if (!scene || !item) return null;
  return {
    sceneIdx: selection.sceneIdx,
    itemIdx: selection.itemIdx,
    item,
    itemId: getCanonicalItemId(scene.id, selection.sceneIdx, item, selection.itemIdx),
  };
}

/** Collects IDs of items active in scenes spanning `playheadTime` (for alignment snapping). */
export function getVisibleItemIdsAtTime(
  content: VideoContent | null,
  playheadTime: number,
  excludeId?: string,
): string[] {
  if (!content) return [];
  const ids: string[] = [];
  for (let sceneIdx = 0; sceneIdx < content.scenes.length; sceneIdx++) {
    const scene = content.scenes[sceneIdx]!;
    if (playheadTime < scene.from || (scene.to != null && playheadTime > scene.to)) continue;
    const items = scene.items ?? [];
    for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
      const item = items[itemIdx]!;
      if (playheadTime < item.at) continue;
      if (item.out != null && playheadTime > item.out) continue;
      const id = getCanonicalItemId(scene.id, sceneIdx, item, itemIdx);
      if (id !== excludeId) ids.push(id);
    }
  }
  return ids;
}

/** Returns true if the component schema has editable position fields. */
export function canMoveItem(item: ContentItem): boolean {
  return (
    hasField(item, 'x') ||
    hasField(item, 'y') ||
    hasField(item, 'box') ||
    hasField(item, 'center') ||
    hasField(item, 'top') ||
    hasField(item, 'points')
  );
}

/** Returns true if the component schema has editable size/box/scale fields. */
export function canResizeItem(item: ContentItem): boolean {
  return (
    hasField(item, 'box') ||
    (hasField(item, 'w') && hasField(item, 'h')) ||
    (hasField(item, 'rx') && hasField(item, 'ry')) ||
    hasField(item, 'size') ||
    hasField(item, 'scale')
  );
}

/** Returns metadata for the component's primary inline-editable text field, if any. */
export function getPrimaryTextField(item: ContentItem): PrimaryTextFieldInfo | null {
  const fields = getComponentFields(item);
  const rec = getRecord(item);

  for (const f of fields) {
    if (!PRIMARY_TEXT_FIELD_NAMES.has(f.name)) continue;
    if (f.widget !== 'text' && f.widget !== 'text-kashida' && f.widget !== 'textarea') {
      continue;
    }
    const raw = rec[f.name];
    // For optional text fields (e.g. wordFade in groups mode, shatter in image mode),
    // only allow inline text editing if a string value is already present or field is required.
    if (typeof raw !== 'string' && !f.required) continue;
    return {
      fieldName: f.name,
      value: typeof raw === 'string' ? raw : '',
      required: Boolean(f.required),
      multiline: f.widget === 'textarea',
    };
  }
  return null;
}

/**
 * Builds schema-valid RFC 6902 JSON Patch operations to move an item by `(dx, dy)` in stage pixels.
 */
export function buildMovePatch(
  sceneIdx: number,
  itemIdx: number,
  item: ContentItem,
  bounds: EngineItemBounds,
  dx: number,
  dy: number,
): JsonPatchOp[] {
  const basePath = `/scenes/${sceneIdx}/items/${itemIdx}`;
  const rec = getRecord(item);
  const defaults = getDefaults(item);

  // 1. Box tuple [x, y, w, h]
  if (hasField(item, 'box')) {
    const curBox = Array.isArray(rec.box)
      ? (rec.box as number[])
      : Array.isArray(defaults.box)
        ? (defaults.box as number[])
        : [bounds.x, bounds.y, Math.max(10, bounds.width), Math.max(10, bounds.height)];
    const nextBox = [
      roundPx((curBox[0] ?? bounds.x) + dx),
      roundPx((curBox[1] ?? bounds.y) + dy),
      Math.max(1, roundPx(curBox[2] ?? bounds.width)),
      Math.max(1, roundPx(curBox[3] ?? bounds.height)),
    ];
    return [patchOp(rec, basePath, 'box', nextBox)];
  }

  // 2. Center point [x, y] (e.g. arcWords)
  if (hasField(item, 'center')) {
    const curCenter = Array.isArray(rec.center)
      ? (rec.center as number[])
      : Array.isArray(defaults.center)
        ? (defaults.center as number[])
        : [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
    const nextCenter = [
      roundPx((curCenter[0] ?? bounds.x) + dx),
      roundPx((curCenter[1] ?? bounds.y) + dy),
    ];
    return [patchOp(rec, basePath, 'center', nextCenter)];
  }

  // 3. Explicit x and/or y coordinates
  if (hasField(item, 'x') || hasField(item, 'y')) {
    const ops: JsonPatchOp[] = [];
    if (hasField(item, 'x')) {
      const curX =
        typeof rec.x === 'number'
          ? rec.x
          : typeof defaults.x === 'number'
            ? defaults.x
            : bounds.x + bounds.width / 2;
      ops.push(patchOp(rec, basePath, 'x', roundPx(curX + dx)));
    }
    if (hasField(item, 'y')) {
      const curY =
        typeof rec.y === 'number'
          ? rec.y
          : typeof defaults.y === 'number'
            ? defaults.y
            : bounds.y + bounds.height / 2;
      ops.push(patchOp(rec, basePath, 'y', roundPx(curY + dy)));
    }
    return ops;
  }

  // 4. windowOutline (x0, x1, top, legEnd)
  if (hasField(item, 'top') && hasField(item, 'x0') && hasField(item, 'x1')) {
    const curX0 = typeof rec.x0 === 'number' ? rec.x0 : typeof defaults.x0 === 'number' ? defaults.x0 : bounds.x;
    const curX1 = typeof rec.x1 === 'number' ? rec.x1 : typeof defaults.x1 === 'number' ? defaults.x1 : bounds.right;
    const curTop = typeof rec.top === 'number' ? rec.top : typeof defaults.top === 'number' ? defaults.top : bounds.y;
    const ops: JsonPatchOp[] = [
      patchOp(rec, basePath, 'x0', roundPx(curX0 + dx)),
      patchOp(rec, basePath, 'x1', roundPx(curX1 + dx)),
      patchOp(rec, basePath, 'top', roundPx(curTop + dy)),
    ];
    if (hasField(item, 'legEnd')) {
      const curLeg =
        typeof rec.legEnd === 'number'
          ? rec.legEnd
          : typeof defaults.legEnd === 'number'
            ? defaults.legEnd
            : bounds.bottom;
      ops.push(patchOp(rec, basePath, 'legEnd', roundPx(curLeg + dy)));
    }
    return ops;
  }

  // 5. Vertical-only `top` (e.g. hadithPanel)
  if (hasField(item, 'top')) {
    const curTop =
      typeof rec.top === 'number'
        ? rec.top
        : typeof defaults.top === 'number'
          ? defaults.top
          : bounds.y;
    return [patchOp(rec, basePath, 'top', roundPx(curTop + dy))];
  }

  // 6. Polyline points (e.g. dashedConnector)
  if (hasField(item, 'points') && Array.isArray(rec.points)) {
    const nextPoints = (rec.points as Array<[number, number]>).map(([px, py]) => [
      roundPx(px + dx),
      roundPx(py + dy),
    ]);
    return [patchOp(rec, basePath, 'points', nextPoints)];
  }

  return [];
}

/**
 * Computes aspect-ratio-preserving preview bounds & schema-valid resize JSON Patch ops
 * when dragging one of the four corner handles.
 */
export function buildResizePatch(
  sceneIdx: number,
  itemIdx: number,
  item: ContentItem,
  startBounds: EngineItemBounds,
  corner: ResizeCorner,
  dx: number,
  dy: number,
): { readonly ops: JsonPatchOp[]; readonly previewBounds: StageRect } {
  const basePath = `/scenes/${sceneIdx}/items/${itemIdx}`;
  const rec = getRecord(item);
  const defaults = getDefaults(item);

  const safeStartW = Math.max(10, startBounds.width);
  const safeStartH = Math.max(10, startBounds.height);

  // Direction sign along width/height for the dragged corner
  const signX = corner === 'ne' || corner === 'se' ? 1 : -1;
  const signY = corner === 'sw' || corner === 'se' ? 1 : -1;

  const rawScaleX = (safeStartW + signX * dx) / safeStartW;
  const rawScaleY = (safeStartH + signY * dy) / safeStartH;

  // Aspect-ratio-preserving uniform scale factor based on the dominant drag axis
  const dominantScale =
    Math.abs(dx / safeStartW) >= Math.abs(dy / safeStartH) ? rawScaleX : rawScaleY;
  const clampedScale = clamp(dominantScale, 0.2, 5);

  const nextW = Math.max(16, Math.round(safeStartW * clampedScale));
  const nextH = Math.max(16, Math.round(safeStartH * clampedScale));

  const nextX = signX < 0 ? startBounds.right - nextW : startBounds.x;
  const nextY = signY < 0 ? startBounds.bottom - nextH : startBounds.y;

  const previewBounds: StageRect = {
    x: Math.round(nextX),
    y: Math.round(nextY),
    width: nextW,
    height: nextH,
  };

  // 1. Box tuple [x, y, w, h]
  if (hasField(item, 'box')) {
    const curBox = Array.isArray(rec.box)
      ? (rec.box as number[])
      : Array.isArray(defaults.box)
        ? (defaults.box as number[])
        : [startBounds.x, startBounds.y, safeStartW, safeStartH];
    const baseW = Math.max(10, curBox[2] ?? safeStartW);
    const baseH = Math.max(10, curBox[3] ?? safeStartH);
    const scaledW = Math.max(20, roundPx(baseW * clampedScale));
    const scaledH = Math.max(20, roundPx(baseH * clampedScale));
    const baseX = curBox[0] ?? startBounds.x;
    const baseY = curBox[1] ?? startBounds.y;
    const boxX = signX < 0 ? roundPx(baseX + (baseW - scaledW)) : roundPx(baseX);
    const boxY = signY < 0 ? roundPx(baseY + (baseH - scaledH)) : roundPx(baseY);

    return {
      ops: [patchOp(rec, basePath, 'box', [boxX, boxY, scaledW, scaledH])],
      previewBounds,
    };
  }

  // 2. Explicit w / h (e.g. shatter image mode)
  if (hasField(item, 'w') && hasField(item, 'h') && (rec.w !== undefined || rec.h !== undefined || rec.image !== undefined)) {
    const wMeta = getFieldMeta(item, 'w');
    const hMeta = getFieldMeta(item, 'h');
    const curW = typeof rec.w === 'number' ? rec.w : typeof defaults.w === 'number' ? defaults.w : safeStartW;
    const curH = typeof rec.h === 'number' ? rec.h : typeof defaults.h === 'number' ? defaults.h : safeStartH;
    const nextFieldW = clamp(roundPx(curW * clampedScale), wMeta?.min ?? 10, wMeta?.max ?? 1920);
    const nextFieldH = clamp(roundPx(curH * clampedScale), hMeta?.min ?? 10, hMeta?.max ?? 1920);
    return {
      ops: [
        patchOp(rec, basePath, 'w', nextFieldW),
        patchOp(rec, basePath, 'h', nextFieldH),
      ],
      previewBounds,
    };
  }

  // 3. Radii rx / ry (e.g. arcWords)
  if (hasField(item, 'rx') && hasField(item, 'ry')) {
    const rxMeta = getFieldMeta(item, 'rx');
    const ryMeta = getFieldMeta(item, 'ry');
    const curRx = typeof rec.rx === 'number' ? rec.rx : typeof defaults.rx === 'number' ? defaults.rx : safeStartW / 2;
    const curRy = typeof rec.ry === 'number' ? rec.ry : typeof defaults.ry === 'number' ? defaults.ry : safeStartH / 2;
    const nextRx = clamp(roundPx(curRx * clampedScale), rxMeta?.min ?? 10, rxMeta?.max ?? 2000);
    const nextRy = clamp(roundPx(curRy * clampedScale), ryMeta?.min ?? 10, ryMeta?.max ?? 2000);
    return {
      ops: [
        patchOp(rec, basePath, 'rx', nextRx),
        patchOp(rec, basePath, 'ry', nextRy),
      ],
      previewBounds,
    };
  }

  // 4. Scalar `size` field (text & spinner components)
  if (hasField(item, 'size')) {
    const sizeMeta = getFieldMeta(item, 'size');
    const minSize = sizeMeta?.min ?? 12;
    const maxSize = sizeMeta?.max ?? 400;
    const curSize =
      typeof rec.size === 'number'
        ? rec.size
        : typeof defaults.size === 'number'
          ? defaults.size
          : 64;
    const nextSize = clamp(roundPx(curSize * clampedScale), minSize, maxSize);
    return {
      ops: [patchOp(rec, basePath, 'size', nextSize)],
      previewBounds,
    };
  }

  // 5. Generic `scale` field (future-proof)
  if (hasField(item, 'scale')) {
    const scaleMeta = getFieldMeta(item, 'scale');
    const minScale = scaleMeta?.min ?? 0.1;
    const maxScale = scaleMeta?.max ?? 5;
    const curScale =
      typeof rec.scale === 'number'
        ? rec.scale
        : typeof defaults.scale === 'number'
          ? defaults.scale
          : 1;
    const nextScale = Number(clamp(curScale * clampedScale, minScale, maxScale).toFixed(2));
    return {
      ops: [patchOp(rec, basePath, 'scale', nextScale)],
      previewBounds,
    };
  }

  return { ops: [], previewBounds: startBounds };
}

/**
 * Builds a schema-valid RFC 6902 JSON Patch operation for inline text editing.
 */
export function buildInlineTextPatch(
  sceneIdx: number,
  itemIdx: number,
  item: ContentItem,
  fieldName: string,
  nextValue: string,
): JsonPatchOp[] {
  const fieldMeta = getFieldMeta(item, fieldName);
  if (fieldMeta?.required && nextValue.trim().length === 0) {
    return [];
  }
  const basePath = `/scenes/${sceneIdx}/items/${itemIdx}`;
  const rec = getRecord(item);
  if (rec[fieldName] === nextValue) return [];
  return [patchOp(rec, basePath, fieldName, nextValue)];
}
