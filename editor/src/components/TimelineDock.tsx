import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  COMPONENT_REGISTRY,
  type ComponentType,
  type VideoContent,
} from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import type { FootageSelectionRef, ItemSelectionRef } from '../store/index.js';
import { TRANSITION_LABELS_AR } from '../theme/palettes.js';
import { formatTimecode } from '../utils/itemFactory.js';
import type { ActiveWordAnchor } from './FieldEditor.js';
import type { SelectionTarget } from './PropertiesPanel.js';
import {
  collectFootageSegments,
  collectKeyframeMarkers,
  collectTimelineItems,
  packFootageIntoLanes,
  packItemsIntoLanes,
  type PackedFootageSegment,
} from './timeline/lanePacking.js';
import { collectSnapPoints, snapTime } from './timeline/snapping.js';
import {
  DEFAULT_PX_PER_SECOND,
  MAX_PX_PER_SECOND,
  MIN_ITEM_DURATION,
  MIN_PX_PER_SECOND,
  clamp,
  clientXToTime,
  computeRulerStep,
  deltaClientXToTime,
  findSceneIndexAtTime,
  roundTime,
  timeToPx,
} from './timeline/timelineMath.js';
import {
  COMPONENT_DRAG_MIME,
  MEDIA_DRAG_MIME,
  type PackedTimelineItem,
  type WordTiming,
} from './timeline/types.js';
import { WordsWaveformTrack } from './timeline/WordsWaveformTrack.js';

export type { WordTiming } from './timeline/types.js';

export interface TimelineDockProps {
  content: VideoContent | null;
  playheadTime: number;
  selection: SelectionTarget;
  selectedItems?: readonly ItemSelectionRef[];
  selectedFootage?: readonly FootageSelectionRef[];
  hasClipboard?: boolean;
  words?: readonly WordTiming[];
  waveformPeaks?: readonly number[];
  selectedWord?: ActiveWordAnchor | null;
  initialPxPerSecond?: number;
  onSelect: (target: SelectionTarget, opts?: { additive?: boolean }) => void;
  onSelectFootage?: (ref: FootageSelectionRef, opts?: { additive?: boolean }) => void;
  onCopy?: () => void;
  onCut?: () => void;
  onPaste?: () => void;
  onDelete?: () => void;
  onSeek: (time: number) => void;
  onPatch?: (ops: JsonPatchOp[]) => void;
  onSelectWord?: (word: ActiveWordAnchor) => void;
  onDropComponent?: (
    type: ComponentType,
    at: number,
    sceneIdx: number,
    wordAnchor?: ActiveWordAnchor,
  ) => void;
  onDropMedia?: (mediaKey: string, at: number, sceneIdx: number) => void;
}

interface DragPreviewState {
  readonly id: string;
  readonly start: number;
  readonly end: number;
}

interface FootageDragPreviewState {
  readonly key: string;
  readonly start: number;
}

const ITEM_LANE_HEIGHT = 28;
const ITEM_LANE_GAP = 4;
const ITEM_LANE_PAD = 4;

const FOOTAGE_LANE_HEIGHT = 24;
const FOOTAGE_LANE_GAP = 4;
const FOOTAGE_LANE_PAD = 2;

export const TimelineDock: React.FC<TimelineDockProps> = ({
  content,
  playheadTime,
  selection,
  selectedItems,
  selectedFootage,
  hasClipboard = false,
  words = [],
  waveformPeaks,
  selectedWord = null,
  initialPxPerSecond = DEFAULT_PX_PER_SECOND,
  onSelect,
  onSelectFootage,
  onCopy,
  onCut,
  onPaste,
  onDelete,
  onSeek,
  onPatch,
  onSelectWord,
  onDropComponent,
  onDropMedia,
}) => {
  const [pxPerSecond, setPxPerSecond] = useState<number>(initialPxPerSecond);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const [footageDragPreview, setFootageDragPreview] = useState<FootageDragPreviewState | null>(null);
  const [selectedFootageKey, setSelectedFootageKey] = useState<string | null>(null);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [isDropActive, setIsDropActive] = useState<boolean>(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);

  const duration = Math.max(0.1, content?.meta.duration ?? 20);
  const totalWidthPx = Math.max(320, Math.round(duration * pxPerSecond));

  const packedItems = useMemo(() => {
    if (!content) return { items: [], laneCount: 1 };
    return packItemsIntoLanes(collectTimelineItems(content));
  }, [content]);

  const packedFootage = useMemo(() => {
    if (!content) return { segments: [], laneCount: 1 };
    return packFootageIntoLanes(collectFootageSegments(content));
  }, [content]);

  const keyframeMarkers = useMemo(
    () => (content ? collectKeyframeMarkers(content) : []),
    [content],
  );

  const snapPoints = useMemo(
    () => (content ? collectSnapPoints(content, words) : []),
    [content, words],
  );

  const selectedItemKeys = useMemo(() => {
    const set = new Set<string>();
    if (selectedItems && selectedItems.length > 0) {
      for (const ref of selectedItems) {
        set.add(`${ref.sceneIdx}:${ref.itemIdx}`);
      }
    } else if (selection.kind === 'item') {
      set.add(`${selection.sceneIdx}:${selection.itemIdx}`);
    }
    return set;
  }, [selectedItems, selection]);

  const selectedFootageKeys = useMemo(() => {
    const set = new Set<string>();
    if (selectedFootage !== undefined) {
      for (const ref of selectedFootage) {
        set.add(`${ref.sceneIdx}:${ref.cutIdx}`);
      }
    } else if (selectedFootageKey !== null) {
      set.add(selectedFootageKey);
    }
    return set;
  }, [selectedFootage, selectedFootageKey]);

  const selectedCount =
    selectedFootageKeys.size > 0 ? selectedFootageKeys.size : selectedItemKeys.size;
  const hasSelection = selectedCount > 0;
  const showClipboardControls = Boolean(onCut || onCopy || onPaste || onDelete);

  const rulerTicks = useMemo(() => {
    const step = computeRulerStep(pxPerSecond);
    const ticks: number[] = [];
    for (let t = 0; t <= duration + 1e-6; t += step) {
      ticks.push(roundTime(Math.min(t, duration)));
    }
    return ticks;
  }, [duration, pxPerSecond]);

  const handleZoomIn = () =>
    setPxPerSecond((prev) => clamp(Math.round(prev * 1.25), MIN_PX_PER_SECOND, MAX_PX_PER_SECOND));

  const handleZoomOut = () =>
    setPxPerSecond((prev) => clamp(Math.round(prev / 1.25), MIN_PX_PER_SECOND, MAX_PX_PER_SECOND));

  const handleZoomReset = () => setPxPerSecond(DEFAULT_PX_PER_SECOND);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const container = canvasRef.current;
      if (!container) return;
      const rawTime = clientXToTime(
        clientX,
        container.getBoundingClientRect(),
        pxPerSecond,
        duration,
        true,
      );
      onSeek(rawTime);
    },
    [duration, onSeek, pxPerSecond],
  );

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    seekFromClientX(e.clientX);

    const onMove = (ev: PointerEvent) => {
      seekFromClientX(ev.clientX);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startItemDrag = (
    e: React.PointerEvent,
    item: PackedTimelineItem,
    mode: 'move' | 'resize-start' | 'resize-end',
  ) => {
    e.stopPropagation();
    if (mode === 'move' && e.shiftKey) {
      return;
    }
    setSelectedFootageKey(null);
    onSelect({ kind: 'item', sceneIdx: item.sceneIdx, itemIdx: item.itemIdx });

    const startClientX = e.clientX;
    const origStart = item.start;
    const origEnd = item.end;
    let currentStart = origStart;
    let currentEnd = origEnd;
    let didMove = false;

    const onMove = (ev: PointerEvent) => {
      const deltaClientX = ev.clientX - startClientX;
      if (Math.abs(deltaClientX) >= 2) didMove = true;
      const dt = deltaClientXToTime(deltaClientX, pxPerSecond, true);

      if (mode === 'move') {
        const maxStart = Math.max(0, duration - MIN_ITEM_DURATION);
        const rawStart = clamp(origStart + dt, 0, maxStart);
        const snapped = snapTime(rawStart, snapPoints, pxPerSecond, snapEnabled);
        currentStart = roundTime(clamp(snapped.time, 0, maxStart));
        const appliedDelta = currentStart - origStart;
        currentEnd = item.hasExplicitOut
          ? roundTime(clamp(origEnd + appliedDelta, currentStart + MIN_ITEM_DURATION, duration))
          : Math.max(currentStart + MIN_ITEM_DURATION, origEnd);
        setSnapGuideTime(snapped.snappedTo ? snapped.snappedTo.time : null);
      } else if (mode === 'resize-start') {
        const maxStart = Math.max(0, origEnd - MIN_ITEM_DURATION);
        const rawStart = clamp(origStart + dt, 0, maxStart);
        const snapped = snapTime(rawStart, snapPoints, pxPerSecond, snapEnabled);
        currentStart = roundTime(clamp(snapped.time, 0, maxStart));
        currentEnd = origEnd;
        setSnapGuideTime(snapped.snappedTo ? snapped.snappedTo.time : null);
      } else {
        const minEnd = Math.min(duration, origStart + MIN_ITEM_DURATION);
        const rawEnd = clamp(origEnd + dt, minEnd, duration);
        const snapped = snapTime(rawEnd, snapPoints, pxPerSecond, snapEnabled);
        currentStart = origStart;
        currentEnd = roundTime(clamp(snapped.time, minEnd, duration));
        setSnapGuideTime(snapped.snappedTo ? snapped.snappedTo.time : null);
      }

      setDragPreview({ id: item.id, start: currentStart, end: currentEnd });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragPreview(null);
      setSnapGuideTime(null);

      if (!didMove || !onPatch) return;

      const basePath = `/scenes/${item.sceneIdx}/items/${item.itemIdx}`;
      const ops: JsonPatchOp[] = [];

      if (mode === 'move') {
        if (currentStart !== origStart) {
          ops.push({ op: 'replace', path: `${basePath}/at`, value: roundTime(currentStart) });
        }
        if (item.hasExplicitOut && currentEnd !== origEnd) {
          ops.push({ op: 'replace', path: `${basePath}/out`, value: roundTime(currentEnd) });
        }
      } else if (mode === 'resize-start') {
        if (currentStart !== origStart) {
          ops.push({ op: 'replace', path: `${basePath}/at`, value: roundTime(currentStart) });
        }
      } else if (mode === 'resize-end') {
        if (currentEnd !== origEnd || !item.hasExplicitOut) {
          ops.push({
            op: item.hasExplicitOut ? 'replace' : 'add',
            path: `${basePath}/out`,
            value: roundTime(currentEnd),
          });
        }
      }

      if (ops.length > 0) {
        onPatch(ops);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startFootageDrag = (e: React.PointerEvent, seg: PackedFootageSegment) => {
    e.stopPropagation();
    if (e.shiftKey) {
      return;
    }
    const key = `${seg.sceneIdx}:${seg.cutIdx}`;
    if (onSelectFootage) {
      onSelectFootage({ sceneIdx: seg.sceneIdx, cutIdx: seg.cutIdx }, { additive: false });
    } else {
      setSelectedFootageKey(key);
      onSelect({ kind: 'scene', sceneIdx: seg.sceneIdx });
    }

    const scene = content?.scenes[seg.sceneIdx];
    if (!scene || !scene.footage) return;

    const sceneFrom = scene.from;
    const sceneEnd = scene.to ?? duration;
    const maxStart = Math.max(sceneFrom, sceneEnd - MIN_ITEM_DURATION);
    const startClientX = e.clientX;
    const origStart = seg.start;
    let currentStart = origStart;
    let didMove = false;

    const onMove = (ev: PointerEvent) => {
      const deltaClientX = ev.clientX - startClientX;
      if (Math.abs(deltaClientX) >= 2) didMove = true;
      const dt = deltaClientXToTime(deltaClientX, pxPerSecond, true);
      const rawStart = clamp(origStart + dt, sceneFrom, maxStart);
      const snapped = snapTime(rawStart, snapPoints, pxPerSecond, snapEnabled);
      currentStart = roundTime(clamp(snapped.time, sceneFrom, maxStart));
      setSnapGuideTime(snapped.snappedTo ? snapped.snappedTo.time : null);
      setFootageDragPreview({ key, start: currentStart });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setFootageDragPreview(null);
      setSnapGuideTime(null);

      if (!didMove || !onPatch || currentStart === origStart) return;

      if (Array.isArray(scene.footage)) {
        const indexed = scene.footage.map((cut, idx) => ({
          cut: idx === seg.cutIdx ? { ...cut, at: roundTime(currentStart) } : cut,
          origIdx: idx,
        }));
        indexed.sort((a, b) => {
          const atA = a.cut.at ?? sceneFrom;
          const atB = b.cut.at ?? sceneFrom;
          if (atA !== atB) return atA - atB;
          return a.origIdx - b.origIdx;
        });
        const newIdx = indexed.findIndex((entry) => entry.origIdx === seg.cutIdx);
        if (newIdx >= 0) {
          if (onSelectFootage) {
            onSelectFootage({ sceneIdx: seg.sceneIdx, cutIdx: newIdx }, { additive: false });
          } else {
            setSelectedFootageKey(`${seg.sceneIdx}:${newIdx}`);
          }
        }
        onPatch([
          {
            op: 'replace',
            path: `/scenes/${seg.sceneIdx}/footage`,
            value: indexed.map((entry) => entry.cut),
          },
        ]);
      } else {
        onPatch([
          {
            op: 'replace',
            path: `/scenes/${seg.sceneIdx}/footage`,
            value: { ...scene.footage, at: roundTime(currentStart) },
          },
        ]);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTrackDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDropActive) setIsDropActive(true);
  };

  const handleTrackDragLeave = () => {
    setIsDropActive(false);
  };

  const handleTrackDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDropActive(false);
    if (!content) return;

    const mediaKeyFromMime = e.dataTransfer.getData(MEDIA_DRAG_MIME);
    const plainText = e.dataTransfer.getData('text/plain');
    const mediaKey =
      mediaKeyFromMime ||
      (plainText.startsWith('media:') ? plainText.slice('media:'.length) : '');

    const container = canvasRef.current;
    const rect = container?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
    const rawTime = clientXToTime(e.clientX, rect, pxPerSecond, duration, true);
    const snapped = snapTime(rawTime, snapPoints, pxPerSecond, snapEnabled);
    const targetSceneIdx = findSceneIndexAtTime(content.scenes, snapped.time, duration);

    if (mediaKey) {
      onDropMedia?.(mediaKey, snapped.time, targetSceneIdx);
      return;
    }

    if (!onDropComponent) return;

    const rawType = (e.dataTransfer.getData(COMPONENT_DRAG_MIME) || plainText) as ComponentType;
    if (!rawType || !(rawType in COMPONENT_REGISTRY)) return;

    let wordAnchor: ActiveWordAnchor | undefined;
    if (snapped.snappedTo?.kind === 'word' && snapped.snappedTo.wordIndex !== undefined) {
      const matched = words.find((w) => w.wordIndex === snapped.snappedTo?.wordIndex);
      if (matched) {
        wordAnchor = {
          wordIndex: matched.wordIndex,
          text: matched.text,
          start: matched.start,
        };
      }
    }

    onDropComponent(rawType, snapped.time, targetSceneIdx, wordAnchor);
  };

  const handleDropOnWord = (type: ComponentType, word: WordTiming) => {
    if (!content || !onDropComponent) return;
    if (!(type in COMPONENT_REGISTRY)) return;
    const targetSceneIdx = findSceneIndexAtTime(content.scenes, word.start, duration);
    onDropComponent(type, roundTime(word.start), targetSceneIdx, {
      wordIndex: word.wordIndex,
      text: word.text,
      start: word.start,
    });
  };

  if (!content) {
    return (
      <section className="ed-timeline-dock" aria-label="الخط الزمني">
        <div className="ed-empty">لا يوجد محتوى محمّل بعد.</div>
      </section>
    );
  }

  const totalItemsCount = content.scenes.reduce((acc, s) => acc + (s.items?.length ?? 0), 0);
  const playheadPx = timeToPx(clamp(playheadTime, 0, duration), pxPerSecond);
  const itemsLaneHeightPx =
    packedItems.laneCount * ITEM_LANE_HEIGHT +
    Math.max(0, packedItems.laneCount - 1) * ITEM_LANE_GAP +
    ITEM_LANE_PAD * 2;
  const footageLaneHeightPx =
    packedFootage.laneCount * FOOTAGE_LANE_HEIGHT +
    Math.max(0, packedFootage.laneCount - 1) * FOOTAGE_LANE_GAP +
    FOOTAGE_LANE_PAD * 2;

  return (
    <section
      className={`ed-timeline-dock ${isDropActive ? 'is-drop-active' : ''}`}
      aria-label="الخط الزمني"
    >
      {/* Header Toolbar */}
      <div className="ed-timeline-header">
        <div className="ed-timeline-title">
          <strong>الخط الزمني</strong>
          <span className="ed-subtitle">
            {content.scenes.length} مشاهد · {totalItemsCount} عنصر · {formatTimecode(playheadTime)} /{' '}
            {formatTimecode(duration)}
          </span>
        </div>

        <div className="ed-timeline-controls">
          {selectedCount > 1 && (
            <span className="ed-selection-badge" data-testid="timeline-selection-badge">
              محدد: {selectedCount}
            </span>
          )}

          {showClipboardControls && (
            <div className="ed-clipboard-group" role="group" aria-label="أدوات الحافظة على الخط الزمني">
              <button
                type="button"
                className="ed-btn ed-btn-subtle"
                data-testid="timeline-btn-cut"
                aria-label="قص المحدد على الخط الزمني"
                title="قص المحدد (Ctrl+X)"
                disabled={!hasSelection || !onCut}
                onClick={onCut}
              >
                قص
              </button>
              <button
                type="button"
                className="ed-btn ed-btn-subtle"
                data-testid="timeline-btn-copy"
                aria-label="نسخ المحدد على الخط الزمني"
                title="نسخ المحدد (Ctrl+C)"
                disabled={!hasSelection || !onCopy}
                onClick={onCopy}
              >
                نسخ
              </button>
              <button
                type="button"
                className="ed-btn ed-btn-subtle"
                data-testid="timeline-btn-paste"
                aria-label="لصق على الخط الزمني"
                title="لصق عند مؤشر التشغيل (Ctrl+V)"
                disabled={!hasClipboard || !onPaste}
                onClick={onPaste}
              >
                لصق
              </button>
              <button
                type="button"
                className="ed-btn ed-btn-subtle is-danger"
                data-testid="timeline-btn-delete"
                aria-label="حذف المحدد على الخط الزمني"
                title="حذف المحدد (Delete)"
                disabled={!hasSelection || !onDelete}
                onClick={onDelete}
              >
                حذف
              </button>
            </div>
          )}

          <button
            type="button"
            className={`ed-btn ed-btn-subtle ${snapEnabled ? 'is-active' : ''}`}
            aria-pressed={snapEnabled}
            title="التصاق مغناطيسي بحدود الكلمات والمشاهد"
            onClick={() => setSnapEnabled((s) => !s)}
          >
            التصاق: {snapEnabled ? 'مفعّل' : 'معطّل'}
          </button>

          <div className="ed-zoom-group" role="group" aria-label="تكبير الخط الزمني">
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              aria-label="تصغير الخط الزمني"
              onClick={handleZoomOut}
            >
              −
            </button>
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              aria-label="إعادة ضبط تكبير الخط الزمني"
              onClick={handleZoomReset}
            >
              {Math.round((pxPerSecond / DEFAULT_PX_PER_SECOND) * 100)}%
            </button>
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              aria-label="تكبير الخط الزمني"
              onClick={handleZoomIn}
            >
              +
            </button>
          </div>

          <button
            type="button"
            className={`ed-btn ed-btn-subtle ${selection.kind === 'none' ? 'is-active' : ''}`}
            onClick={() => {
              setSelectedFootageKey(null);
              onSelect({ kind: 'none' });
            }}
          >
            إعدادات المقطع
          </button>
        </div>
      </div>

      {/* Multi-track Scrollable Body */}
      <div className="ed-timeline-body">
        {/* Fixed RTL Track Labels Column */}
        <div className="ed-track-labels-col" aria-hidden="true">
          <div className="ed-track-label-cell is-ruler">الزمن</div>
          <div className="ed-track-label-cell is-scenes">المشاهد</div>
          <div
            className="ed-track-label-cell is-footage"
            style={{ height: `${footageLaneHeightPx}px` }}
          >
            اللقطات
          </div>
          <div className="ed-track-label-cell is-keyframes">المفاتيح</div>
          <div
            className="ed-track-label-cell is-items"
            style={{ height: `${itemsLaneHeightPx}px` }}
          >
            العناصر ({packedItems.laneCount})
          </div>
          <div className="ed-track-label-cell is-words">الكلمات والموجة</div>
        </div>

        {/* Horizontally Scrollable Zoomed Track Canvas */}
        <div className="ed-timeline-scroll">
          <div
            ref={canvasRef}
            className="ed-timeline-canvas"
            style={{ width: `${totalWidthPx}px` }}
            onDragOver={handleTrackDragOver}
            onDragLeave={handleTrackDragLeave}
            onDrop={handleTrackDrop}
            data-testid="timeline-canvas"
          >
            {/* Playhead Line */}
            <div
              className="ed-playhead-line"
              style={{ insetInlineStart: `${playheadPx}px` }}
              data-testid="timeline-playhead"
            />

            {/* Active Magnetic Snap Guide */}
            {snapGuideTime !== null && (
              <div
                className="ed-snap-guide"
                style={{ insetInlineStart: `${timeToPx(snapGuideTime, pxPerSecond)}px` }}
                data-testid="timeline-snap-guide"
              />
            )}

            {/* Track 0: Time Ruler */}
            <div
              className="ed-ruler-lane"
              role="slider"
              aria-label="مسطرة الزمن"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={roundTime(playheadTime)}
              tabIndex={0}
              onPointerDown={handleRulerPointerDown}
              data-testid="timeline-ruler"
            >
              {rulerTicks.map((t) => (
                <div
                  key={t}
                  className="ed-ruler-tick"
                  style={{ insetInlineStart: `${timeToPx(t, pxPerSecond)}px` }}
                >
                  <span className="ed-ruler-label">{formatTimecode(t)}</span>
                </div>
              ))}
            </div>

            {/* Track 1: Scenes & Transitions */}
            <div className="ed-track-lane ed-scenes-lane" data-testid="timeline-scenes-track">
              {content.scenes.map((scene, sIdx) => {
                const sceneStart = scene.from;
                const sceneEnd = scene.to ?? duration;
                const leftPx = timeToPx(sceneStart, pxPerSecond);
                const widthPx = Math.max(18, timeToPx(sceneEnd - sceneStart, pxPerSecond));
                const isSelected = selection.kind === 'scene' && selection.sceneIdx === sIdx;
                const transition = scene.transitionIn;
                const showTransition = Boolean(transition && transition !== 'cut');
                const transitionLabel = transition
                  ? TRANSITION_LABELS_AR[transition]?.labelAr ?? transition
                  : '';

                return (
                  <React.Fragment key={scene.id ?? `sc_${sIdx}`}>
                    <button
                      type="button"
                      className={`ed-scene-block is-${scene.layout} ${isSelected ? 'is-selected' : ''}`}
                      style={{ insetInlineStart: `${leftPx}px`, width: `${widthPx}px` }}
                      title={`المشهد ${sIdx + 1} (${scene.layout}) ${formatTimecode(sceneStart)}–${formatTimecode(sceneEnd)}`}
                      onClick={() => {
                        setSelectedFootageKey(null);
                        onSelect({ kind: 'scene', sceneIdx: sIdx });
                      }}
                    >
                      <span>
                        #{sIdx + 1} {scene.layout === 'card' ? 'بطاقة' : 'كامل'}
                      </span>
                    </button>
                    {showTransition && (
                      <span
                        className="ed-transition-marker"
                        style={{ insetInlineStart: `${leftPx}px` }}
                        title={`انتقال دخول: ${transitionLabel} (${transition})`}
                        data-testid={`transition-marker-${sIdx}`}
                      >
                        ✦
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Track 2: Footage Cuts */}
            <div
              className="ed-track-lane ed-footage-lane"
              style={{ height: `${footageLaneHeightPx}px` }}
              data-testid="timeline-footage-track"
            >
              {packedFootage.segments.map((seg) => {
                const key = `${seg.sceneIdx}:${seg.cutIdx}`;
                const activePreview = footageDragPreview?.key === key ? footageDragPreview : null;
                const displayStart = activePreview ? activePreview.start : seg.start;
                const leftPx = timeToPx(displayStart, pxPerSecond);
                const widthPx = Math.max(24, timeToPx(Math.max(0.1, seg.end - seg.start), pxPerSecond));
                const topPx = FOOTAGE_LANE_PAD + seg.lane * (FOOTAGE_LANE_HEIGHT + FOOTAGE_LANE_GAP);
                const isSelected = selectedFootageKeys.has(key);

                return (
                  <button
                    key={`ft_${seg.sceneIdx}_${seg.cutIdx}`}
                    type="button"
                    className={`ed-footage-block ${isSelected ? 'is-selected' : ''} ${
                      activePreview ? 'is-dragging' : ''
                    }`}
                    style={{
                      insetInlineStart: `${leftPx}px`,
                      width: `${widthPx}px`,
                      top: `${topPx}px`,
                      height: `${FOOTAGE_LANE_HEIGHT}px`,
                    }}
                    data-testid={`timeline-footage-${seg.sceneIdx}-${seg.cutIdx}`}
                    data-lane={seg.lane}
                    aria-pressed={isSelected}
                    title={`لقطة: ${seg.label} (${seg.src}) @ ${formatTimecode(displayStart)}${seg.offset ? ` · إزاحة ${seg.offset}ث` : ''} — اسحب لتحريك البداية أو Shift+نقر للتحديد المتعدد`}
                    onPointerDown={(e) => startFootageDrag(e, seg)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onSelectFootage) {
                        onSelectFootage(
                          { sceneIdx: seg.sceneIdx, cutIdx: seg.cutIdx },
                          { additive: e.shiftKey },
                        );
                      } else {
                        setSelectedFootageKey(key);
                        onSelect({ kind: 'scene', sceneIdx: seg.sceneIdx });
                      }
                    }}
                  >
                    <span className="ed-footage-thumb" aria-hidden="true">
                      🎞
                    </span>
                    <span className="ed-footage-label">{seg.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Track 3: Keyframes (mediaBox & assembly) */}
            <div className="ed-track-lane ed-keyframes-lane" data-testid="timeline-keyframes-track">
              {keyframeMarkers.map((kf) => (
                <button
                  key={kf.id}
                  type="button"
                  className={`ed-keyframe-diamond is-${kf.kind}`}
                  style={{ insetInlineStart: `${timeToPx(kf.at, pxPerSecond)}px` }}
                  title={`${kf.label} عند ${formatTimecode(kf.at)}`}
                  aria-label={`${kf.label} عند ${kf.at}ث`}
                  onClick={() => {
                    onSelect({ kind: 'scene', sceneIdx: kf.sceneIdx });
                  }}
                />
              ))}
            </div>

            {/* Track 4: Items (DOM with auto non-overlapping lane packing) */}
            <div
              className="ed-track-lane ed-items-lane"
              style={{ height: `${itemsLaneHeightPx}px` }}
              data-testid="timeline-items-track"
            >
              {packedItems.items.map((item) => {
                const activePreview = dragPreview?.id === item.id ? dragPreview : null;
                const displayStart = activePreview ? activePreview.start : item.start;
                const displayEnd = activePreview ? activePreview.end : item.end;
                const leftPx = timeToPx(displayStart, pxPerSecond);
                const widthPx = Math.max(
                  26,
                  timeToPx(Math.max(MIN_ITEM_DURATION, displayEnd - displayStart), pxPerSecond),
                );
                const topPx = ITEM_LANE_PAD + item.lane * (ITEM_LANE_HEIGHT + ITEM_LANE_GAP);
                const isSelected = selectedItemKeys.has(`${item.sceneIdx}:${item.itemIdx}`);

                return (
                  <div
                    key={item.id}
                    className={`ed-item-block ${isSelected ? 'is-selected' : ''} ${
                      activePreview ? 'is-dragging' : ''
                    }`}
                    style={{
                      insetInlineStart: `${leftPx}px`,
                      width: `${widthPx}px`,
                      top: `${topPx}px`,
                      height: `${ITEM_LANE_HEIGHT}px`,
                    }}
                    data-testid={`timeline-item-${item.id}`}
                    data-lane={item.lane}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFootageKey(null);
                      const target: SelectionTarget = {
                        kind: 'item',
                        sceneIdx: item.sceneIdx,
                        itemIdx: item.itemIdx,
                      };
                      if (e.shiftKey) {
                        onSelect(target, { additive: true });
                      } else {
                        onSelect(target);
                      }
                    }}
                  >
                    <button
                      type="button"
                      className="ed-item-handle is-start"
                      aria-label={`تغيير بداية ${item.labelAr}`}
                      title="اسحب لتغيير وقت البداية (at)"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => startItemDrag(e, item, 'resize-start')}
                    />
                    <button
                      type="button"
                      className="ed-item-chip"
                      title={`${item.labelAr} (${displayStart.toFixed(2)}ث – ${displayEnd.toFixed(2)}ث)`}
                      onPointerDown={(e) => startItemDrag(e, item, 'move')}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedFootageKey(null);
                        const target: SelectionTarget = {
                          kind: 'item',
                          sceneIdx: item.sceneIdx,
                          itemIdx: item.itemIdx,
                        };
                        if (e.shiftKey) {
                          onSelect(target, { additive: true });
                        } else {
                          onSelect(target);
                        }
                      }}
                    >
                      {item.labelAr}
                    </button>
                    <button
                      type="button"
                      className="ed-item-handle is-end"
                      aria-label={`تغيير نهاية ${item.labelAr}`}
                      title="اسحب لتغيير وقت النهاية (out)"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => startItemDrag(e, item, 'resize-end')}
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 5: Spoken Words & Audio Waveform (<canvas>) */}
            <WordsWaveformTrack
              duration={duration}
              pxPerSecond={pxPerSecond}
              totalWidthPx={totalWidthPx}
              words={words}
              waveformPeaks={waveformPeaks}
              selectedWord={selectedWord}
              onSelectWord={onSelectWord}
              onSeek={onSeek}
              onDropComponentOnWord={handleDropOnWord}
            />
          </div>
        </div>
      </div>
    </section>
  );
};
