import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  STAGE_SIZES,
  type AspectRatio,
  type ContentItem,
  type VideoContent,
} from '@video-editor/schema';
import type { JsonPatchOp } from '../../api/syncClient.js';
import type { SelectionTarget } from '../PropertiesPanel.js';
import type { EngineIframeHandle } from '../StagePreview.js';
import { DEFAULT_SNAP_THRESHOLD_PX, snapBoundsPosition } from './alignment.js';
import {
  buildInlineTextPatch,
  buildMovePatch,
  buildResizePatch,
  canMoveItem,
  canResizeItem,
  getPrimaryTextField,
  getSelectedItemInfo,
  getVisibleItemIdsAtTime,
  resolveItemById,
} from './itemGeometry.js';
import { getSafeZones } from './safeZones.js';
import type { AlignmentGuide, EngineItemBounds, ResizeCorner, StageRect } from './types.js';

export interface StageOverlayProps {
  aspectRatio: AspectRatio;
  effectiveScale: number;
  playheadTime: number;
  revision: number;
  content: VideoContent | null;
  selection?: SelectionTarget;
  selectedItemIds?: readonly string[];
  showSafeZones: boolean;
  engineApi: EngineIframeHandle | null;
  boundsVersion?: number;
  onSelect?: (target: SelectionTarget, opts?: { additive?: boolean }) => void;
  onPatch?: (ops: JsonPatchOp[]) => void;
}

interface InlineEditState {
  readonly sceneIdx: number;
  readonly itemIdx: number;
  readonly item: ContentItem;
  readonly fieldName: string;
  readonly value: string;
  readonly multiline: boolean;
  readonly bounds: EngineItemBounds;
}

const RESIZE_CORNERS: readonly { readonly corner: ResizeCorner; readonly labelAr: string }[] = [
  { corner: 'nw', labelAr: 'تغيير الحجم من الزاوية العلوية اليسرى' },
  { corner: 'ne', labelAr: 'تغيير الحجم من الزاوية العلوية اليمنى' },
  { corner: 'sw', labelAr: 'تغيير الحجم من الزاوية السفلية اليسرى' },
  { corner: 'se', labelAr: 'تغيير الحجم من الزاوية السفلية اليمنى' },
];

function toPercentRect(
  rect: StageRect,
  stageSize: { readonly width: number; readonly height: number },
): React.CSSProperties {
  return {
    left: `${(rect.x / stageSize.width) * 100}%`,
    top: `${(rect.y / stageSize.height) * 100}%`,
    width: `${(rect.width / stageSize.width) * 100}%`,
    height: `${(rect.height / stageSize.height) * 100}%`,
  };
}

export const StageOverlay: React.FC<StageOverlayProps> = ({
  aspectRatio,
  effectiveScale,
  playheadTime,
  revision,
  content,
  selection,
  selectedItemIds,
  showSafeZones,
  engineApi,
  boundsVersion = 0,
  onSelect,
  onPatch,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const suppressNextClickRef = useRef(false);
  const inlineFinalizedRef = useRef(false);

  const [dragPreview, setDragPreview] = useState<StageRect | null>(null);
  const [activeGuides, setActiveGuides] = useState<readonly AlignmentGuide[]>([]);
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);

  const stageSize = STAGE_SIZES[aspectRatio];

  const selectedInfo = useMemo(
    () => getSelectedItemInfo(content, selection),
    [content, selection],
  );

  // Close inline edit if selection or revision changes externally
  useEffect(() => {
    setInlineEdit(null);
  }, [selectedInfo?.itemId, revision]);

  // Query current bounds for primary selection
  const selectedBounds = useMemo<EngineItemBounds | null>(() => {
    if (!selectedInfo || !engineApi?.boundsOf) return null;
    // Reference reactive props so bounds refresh when time, revision, aspect ratio, or engine load updates
    void playheadTime;
    void revision;
    void aspectRatio;
    void boundsVersion;
    return engineApi.boundsOf(selectedInfo.itemId);
  }, [selectedInfo, engineApi, playheadTime, revision, aspectRatio, boundsVersion]);

  // Query bounds for any additional multi-selected items
  const extraSelectedBounds = useMemo<EngineItemBounds[]>(() => {
    if (!selectedItemIds || selectedItemIds.length === 0 || !engineApi?.boundsOf) return [];
    void playheadTime;
    void revision;
    void aspectRatio;
    void boundsVersion;
    const out: EngineItemBounds[] = [];
    for (const id of selectedItemIds) {
      if (id === selectedInfo?.itemId) continue;
      const b = engineApi.boundsOf(id);
      if (b) out.push(b);
    }
    return out;
  }, [selectedItemIds, selectedInfo?.itemId, engineApi, playheadTime, revision, aspectRatio, boundsVersion]);

  const safeZones = useMemo(
    () => (showSafeZones ? getSafeZones(aspectRatio) : []),
    [showSafeZones, aspectRatio],
  );

  const getScaleFromOverlay = useCallback((): {
    readonly left: number;
    readonly top: number;
    readonly scaleX: number;
    readonly scaleY: number;
  } => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return {
        left: rect.left,
        top: rect.top,
        scaleX: rect.width / stageSize.width,
        scaleY: rect.height / stageSize.height,
      };
    }
    const fallback = effectiveScale > 0 ? effectiveScale : 1;
    return {
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
      scaleX: fallback,
      scaleY: fallback,
    };
  }, [stageSize.width, stageSize.height, effectiveScale]);

  const clientToStage = useCallback(
    (clientX: number, clientY: number): { readonly x: number; readonly y: number } => {
      const { left, top, scaleX, scaleY } = getScaleFromOverlay();
      return {
        x: Math.round(((clientX - left) / scaleX) * 100) / 100,
        y: Math.round(((clientY - top) / scaleY) * 100) / 100,
      };
    },
    [getScaleFromOverlay],
  );

  const handleOverlayClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      if (inlineEdit) return;
      if (!onSelect || !engineApi?.itemsAt) return;

      const { x, y } = clientToStage(e.clientX, e.clientY);
      const hits = engineApi.itemsAt(x, y, playheadTime);
      const topHit = hits[0];
      if (!topHit) {
        onSelect({ kind: 'none' });
        return;
      }

      const resolved = resolveItemById(content, topHit.id);
      if (!resolved) {
        onSelect({ kind: 'none' });
        return;
      }

      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      onSelect(
        { kind: 'item', sceneIdx: resolved.sceneIdx, itemIdx: resolved.itemIdx },
        additive ? { additive: true } : undefined,
      );
    },
    [inlineEdit, onSelect, engineApi, clientToStage, playheadTime, content],
  );

  const handleMovePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (!selectedInfo || !selectedBounds || inlineEdit) return;
      if (!canMoveItem(selectedInfo.item)) return;

      e.stopPropagation();

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const { scaleX, scaleY } = getScaleFromOverlay();

      // Gather other visible items' bounds once at drag start for magnetic alignment
      const otherIds = getVisibleItemIdsAtTime(content, playheadTime, selectedInfo.itemId);
      const otherBounds: EngineItemBounds[] = [];
      if (engineApi?.boundsOf) {
        for (const id of otherIds) {
          const b = engineApi.boundsOf(id);
          if (b) otherBounds.push(b);
        }
      }

      let lastDx = 0;
      let lastDy = 0;
      let moved = false;

      const onPointerMove = (ev: PointerEvent) => {
        const rawDx = (ev.clientX - startClientX) / scaleX;
        const rawDy = (ev.clientY - startClientY) / scaleY;
        if (Math.abs(rawDx) > 0.5 || Math.abs(rawDy) > 0.5) {
          moved = true;
        }
        const snapped = snapBoundsPosition(
          selectedBounds,
          rawDx,
          rawDy,
          stageSize,
          otherBounds,
          DEFAULT_SNAP_THRESHOLD_PX,
        );
        lastDx = snapped.dx;
        lastDy = snapped.dy;
        setDragPreview({
          x: snapped.x,
          y: snapped.y,
          width: selectedBounds.width,
          height: selectedBounds.height,
        });
        setActiveGuides(snapped.guides);
      };

      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        setDragPreview(null);
        setActiveGuides([]);

        if (moved) {
          suppressNextClickRef.current = true;
        }
        if (commit && moved && (Math.abs(lastDx) > 0.5 || Math.abs(lastDy) > 0.5)) {
          const ops = buildMovePatch(
            selectedInfo.sceneIdx,
            selectedInfo.itemIdx,
            selectedInfo.item,
            selectedBounds,
            lastDx,
            lastDy,
          );
          if (ops.length > 0) {
            onPatch?.(ops);
          }
        }
      };

      const onPointerUp = () => finish(true);
      const onPointerCancel = () => finish(false);

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    },
    [selectedInfo, selectedBounds, inlineEdit, getScaleFromOverlay, content, playheadTime, engineApi, stageSize, onPatch],
  );

  const handleResizePointerDown = useCallback(
    (corner: ResizeCorner, e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      if (!selectedInfo || !selectedBounds || inlineEdit) return;
      if (!canResizeItem(selectedInfo.item)) return;

      e.stopPropagation();

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const { scaleX, scaleY } = getScaleFromOverlay();

      let latestOps: JsonPatchOp[] = [];
      let resized = false;

      const onPointerMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startClientX) / scaleX;
        const dy = (ev.clientY - startClientY) / scaleY;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          resized = true;
        }
        const res = buildResizePatch(
          selectedInfo.sceneIdx,
          selectedInfo.itemIdx,
          selectedInfo.item,
          selectedBounds,
          corner,
          dx,
          dy,
        );
        latestOps = res.ops;
        setDragPreview(res.previewBounds);
      };

      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        setDragPreview(null);

        if (resized) {
          suppressNextClickRef.current = true;
        }
        if (commit && resized && latestOps.length > 0) {
          onPatch?.(latestOps);
        }
      };

      const onPointerUp = () => finish(true);
      const onPointerCancel = () => finish(false);

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    },
    [selectedInfo, selectedBounds, inlineEdit, getScaleFromOverlay, onPatch],
  );

  const openInlineEditor = useCallback(() => {
    if (!selectedInfo || !selectedBounds) return;
    const textField = getPrimaryTextField(selectedInfo.item);
    if (!textField) return;
    inlineFinalizedRef.current = false;
    setInlineEdit({
      sceneIdx: selectedInfo.sceneIdx,
      itemIdx: selectedInfo.itemIdx,
      item: selectedInfo.item,
      fieldName: textField.fieldName,
      value: textField.value,
      multiline: textField.multiline,
      bounds: selectedBounds,
    });
  }, [selectedInfo, selectedBounds]);

  const commitInlineEdit = useCallback(
    (state: InlineEditState) => {
      if (inlineFinalizedRef.current) return;
      inlineFinalizedRef.current = true;
      const ops = buildInlineTextPatch(
        state.sceneIdx,
        state.itemIdx,
        state.item,
        state.fieldName,
        state.value,
      );
      setInlineEdit(null);
      if (ops.length > 0) {
        onPatch?.(ops);
      }
    },
    [onPatch],
  );

  const cancelInlineEdit = useCallback(() => {
    inlineFinalizedRef.current = true;
    setInlineEdit(null);
  }, []);

  const displayedBox: StageRect | null = dragPreview ?? selectedBounds;
  const isMovable = selectedInfo ? canMoveItem(selectedInfo.item) : false;
  const isResizable = selectedInfo ? canResizeItem(selectedInfo.item) : false;

  return (
    <div
      ref={overlayRef}
      className="ed-stage-overlay"
      data-testid="stage-overlay"
      data-aspect={aspectRatio}
      onClick={handleOverlayClick}
    >
      {/* Safe-zone guides */}
      {showSafeZones && (
        <div
          className="ed-safe-zones"
          data-testid="stage-safe-zones"
          data-aspect={aspectRatio}
          aria-label={`مناطق الأمان (${aspectRatio})`}
        >
          {safeZones.map((zone) => (
            <div
              key={zone.id}
              className={`ed-safe-zone is-${zone.kind}`}
              data-testid={`stage-safe-zone-${zone.id}`}
              data-zone-id={zone.id}
              data-stage-x={zone.x}
              data-stage-y={zone.y}
              data-stage-w={zone.width}
              data-stage-h={zone.height}
              style={toPercentRect(zone, stageSize)}
            >
              <span className="ed-safe-zone-label">{zone.labelAr}</span>
            </div>
          ))}
        </div>
      )}

      {/* Alignment snap guides */}
      {activeGuides.map((guide, idx) =>
        guide.orientation === 'vertical' ? (
          <div
            key={`v-${guide.position}-${idx}`}
            className={`ed-stage-guide is-vertical is-${guide.source}`}
            data-testid="stage-alignment-guide"
            data-orientation="vertical"
            data-position={guide.position}
            style={{ left: `${(guide.position / stageSize.width) * 100}%` }}
          />
        ) : (
          <div
            key={`h-${guide.position}-${idx}`}
            className={`ed-stage-guide is-horizontal is-${guide.source}`}
            data-testid="stage-alignment-guide"
            data-orientation="horizontal"
            data-position={guide.position}
            style={{ top: `${(guide.position / stageSize.height) * 100}%` }}
          />
        ),
      )}

      {/* Multi-select secondary highlight boxes */}
      {extraSelectedBounds.map((b) => (
        <div
          key={b.id}
          className="ed-stage-multibox"
          data-testid="stage-multibox"
          data-item-id={b.id}
          style={toPercentRect(b, stageSize)}
        />
      ))}

      {/* Primary selection box + 4 corner resize handles */}
      {selectedInfo && displayedBox && !inlineEdit && (
        <div
          className={`ed-stage-selection-box${isMovable ? ' is-movable' : ''}${dragPreview ? ' is-dragging' : ''}`}
          data-testid="stage-selection-box"
          data-item-id={selectedInfo.itemId}
          data-stage-x={displayedBox.x}
          data-stage-y={displayedBox.y}
          data-stage-w={displayedBox.width}
          data-stage-h={displayedBox.height}
          style={toPercentRect(displayedBox, stageSize)}
          onPointerDown={handleMovePointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation();
            openInlineEditor();
          }}
        >
          {isResizable &&
            RESIZE_CORNERS.map(({ corner, labelAr }) => (
              <button
                key={corner}
                type="button"
                className={`ed-stage-handle is-${corner}`}
                data-testid={`stage-handle-${corner}`}
                aria-label={labelAr}
                onPointerDown={(e) => handleResizePointerDown(corner, e)}
                onClick={(e) => e.stopPropagation()}
              />
            ))}
        </div>
      )}

      {/* RTL Inline text editor on double-click */}
      {inlineEdit && (
        <div
          className="ed-stage-inline-wrap"
          style={toPercentRect(inlineEdit.bounds, stageSize)}
          onClick={(e) => e.stopPropagation()}
        >
          {inlineEdit.multiline ? (
            <textarea
              dir="rtl"
              lang="ar"
              autoFocus
              className="ed-stage-inline-input is-multiline"
              data-testid="stage-inline-editor"
              aria-label="تحرير النص مباشرة على المسرح"
              value={inlineEdit.value}
              onChange={(e) =>
                setInlineEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelInlineEdit();
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  commitInlineEdit(inlineEdit);
                }
              }}
              onBlur={() => commitInlineEdit(inlineEdit)}
            />
          ) : (
            <input
              type="text"
              dir="rtl"
              lang="ar"
              autoFocus
              className="ed-stage-inline-input"
              data-testid="stage-inline-editor"
              aria-label="تحرير النص مباشرة على المسرح"
              value={inlineEdit.value}
              onChange={(e) =>
                setInlineEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelInlineEdit();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  commitInlineEdit(inlineEdit);
                }
              }}
              onBlur={() => commitInlineEdit(inlineEdit)}
            />
          )}
        </div>
      )}
    </div>
  );
};
