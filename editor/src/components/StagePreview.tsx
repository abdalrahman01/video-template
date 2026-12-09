import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  STAGE_SIZES,
  type AspectRatio,
  type ThemeName,
  type VideoContent,
} from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import { formatTimecode } from '../utils/itemFactory.js';
import type { SelectionTarget } from './PropertiesPanel.js';
import { StageOverlay } from './stage/StageOverlay.js';
import type { EngineHitItem, EngineItemBounds } from './stage/types.js';

export type { EngineHitItem, EngineItemBounds } from './stage/types.js';

export type ZoomMode = 'fit' | 0.5 | 0.75 | 1;

export interface EngineIframeHandle {
  ready?: Promise<void>;
  load?: (content: VideoContent) => Promise<void> | void;
  applyPatch?: (ops: JsonPatchOp[]) => Promise<void> | void;
  seek?: (t: number) => Promise<void> | void;
  play?: () => void;
  pause?: () => void;
  setMuted?: (muted: boolean) => void;
  isMuted?: () => boolean;
  time?: () => number;
  duration?: number;
  boundsOf?: (itemId: string) => EngineItemBounds | null;
  itemsAt?: (x: number, y: number, t?: number) => EngineHitItem[];
}

export interface StagePreviewProps {
  clip: string;
  theme: ThemeName;
  aspectRatio: AspectRatio;
  zoom: ZoomMode;
  duration: number;
  playheadTime: number;
  isPlaying: boolean;
  content: VideoContent | null;
  revision: number;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onTimeSync: (time: number) => void;
  /** Optional active selection for direct-edit bounding box & handles. */
  selection?: SelectionTarget;
  /** Optional multi-selected item IDs for secondary highlight boxes. */
  selectedItemIds?: readonly string[];
  /** Optional callback invoked when clicking items or empty stage on the overlay. */
  onSelect?: (target: SelectionTarget, opts?: { additive?: boolean }) => void;
  /** Optional callback invoked when direct stage edits emit RFC 6902 JSON Patch ops. */
  onPatch?: (ops: JsonPatchOp[]) => void;
  /** Optional engine API override (used in unit/component tests without a live iframe). */
  engineApiOverride?: EngineIframeHandle | null;
}

export const StagePreview: React.FC<StagePreviewProps> = ({
  clip,
  theme,
  aspectRatio,
  zoom,
  duration,
  playheadTime,
  isPlaying,
  content,
  revision,
  onSeek,
  onTogglePlay,
  onTimeSync,
  selection,
  selectedItemIds,
  onSelect,
  onPatch,
  engineApiOverride,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [fitScale, setFitScale] = useState(0.35);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [boundsVersion, setBoundsVersion] = useState(0);
  const gestureActionRef = useRef<'play' | 'pause' | null>(null);
  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;

  const stageSize = STAGE_SIZES[aspectRatio];
  const effectiveScale = zoom === 'fit' ? fitScale : zoom * 0.45;

  // Reset loaded flag when iframe remounts for a new clip or theme
  useEffect(() => {
    setIframeLoaded(false);
  }, [clip, theme]);

  // Recompute fit scale when viewport resizes or aspect ratio changes
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const padX = 32;
      const padY = 32;
      const availW = Math.max(120, rect.width - padX);
      const availH = Math.max(120, rect.height - padY);
      const scale = Math.min(availW / stageSize.width, availH / stageSize.height, 1);
      setFitScale(Number(scale.toFixed(4)));
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [stageSize.width, stageSize.height]);

  const getVideoApi = useCallback((): EngineIframeHandle | null => {
    if (engineApiOverride !== undefined) {
      return engineApiOverride;
    }
    try {
      const win = iframeRef.current?.contentWindow as (Window & { __video?: EngineIframeHandle }) | null;
      return win?.__video ?? null;
    } catch {
      return null;
    }
  }, [engineApiOverride]);

  // Push updated content to iframe engine whenever revision changes
  useEffect(() => {
    if (!iframeLoaded || !content) return;
    const api = getVideoApi();
    if (api?.load) {
      void Promise.resolve(api.load(content)).then(() => {
        api.setMuted?.(isMutedRef.current);
        return Promise.resolve(api.seek?.(playheadTime)).then(() => {
          setBoundsVersion((v) => v + 1);
        });
      });
    }
  }, [iframeLoaded, revision, content, getVideoApi]);

  // Sync mute state to iframe engine whenever iframe loads or mute toggles
  useEffect(() => {
    if (!iframeLoaded && engineApiOverride === undefined) return;
    const api = getVideoApi();
    api?.setMuted?.(isMuted);
  }, [iframeLoaded, isMuted, engineApiOverride, getVideoApi]);

  // Seek engine when playheadTime changes externally (while paused)
  useEffect(() => {
    if ((!iframeLoaded && engineApiOverride === undefined) || isPlaying) return;
    const api = getVideoApi();
    if (api?.seek) {
      void Promise.resolve(api.seek(playheadTime)).then(() => {
        setBoundsVersion((v) => v + 1);
      });
    }
  }, [iframeLoaded, engineApiOverride, playheadTime, isPlaying, getVideoApi]);

  // Play/pause engine and poll time while playing
  useEffect(() => {
    if (!iframeLoaded && engineApiOverride === undefined) return;
    const api = getVideoApi();
    if (isPlaying) {
      if (gestureActionRef.current === 'play') {
        gestureActionRef.current = null;
      } else {
        api?.setMuted?.(isMutedRef.current);
        api?.play?.();
      }
      let rafId = 0;
      const tick = () => {
        const t = api?.time?.();
        if (typeof t === 'number' && Number.isFinite(t)) {
          onTimeSync(t);
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }
    if (gestureActionRef.current === 'pause') {
      gestureActionRef.current = null;
    } else {
      api?.pause?.();
    }
    return undefined;
  }, [iframeLoaded, engineApiOverride, isPlaying, onTimeSync, getVideoApi]);

  const handleTogglePlay = useCallback(() => {
    const api = getVideoApi();
    if (!isPlaying) {
      gestureActionRef.current = 'play';
      api?.setMuted?.(isMuted);
      api?.play?.();
    } else {
      gestureActionRef.current = 'pause';
      api?.pause?.();
    }
    onTogglePlay();
  }, [getVideoApi, isPlaying, isMuted, onTogglePlay]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      const api = getVideoApi();
      api?.setMuted?.(next);
      return next;
    });
  }, [getVideoApi]);

  const handleSeek = useCallback(
    (nextTime: number) => {
      const api = getVideoApi();
      void Promise.resolve(api?.seek?.(nextTime));
      onSeek(nextTime);
    },
    [getVideoApi, onSeek],
  );

  const embedSrc = `/embed/${encodeURIComponent(clip)}?theme=${encodeURIComponent(theme)}`;
  const scaledW = Math.round(stageSize.width * effectiveScale);
  const scaledH = Math.round(stageSize.height * effectiveScale);
  const activeEngineApi = getVideoApi();

  return (
    <section className="ed-stage-col" aria-label="المسرح والمعاينة">
      <div className="ed-stage-viewport" ref={viewportRef}>
        <div
          className="ed-stage-frame"
          style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
          data-aspect={aspectRatio}
        >
          <iframe
            key={`${clip}:${theme}`}
            ref={iframeRef}
            src={embedSrc}
            allow="autoplay"
            title={`معاينة المقطع ${clip}`}
            className="ed-stage-iframe"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${stageSize.width}px`,
              height: `${stageSize.height}px`,
              transform: `scale(${effectiveScale})`,
              transformOrigin: 'top left',
            }}
            onLoad={() => {
              setIframeLoaded(true);
              setBoundsVersion((v) => v + 1);
            }}
          />
          <StageOverlay
            aspectRatio={aspectRatio}
            effectiveScale={effectiveScale}
            playheadTime={playheadTime}
            revision={revision}
            content={content}
            selection={selection}
            selectedItemIds={selectedItemIds}
            showSafeZones={showSafeZones}
            engineApi={activeEngineApi}
            boundsVersion={boundsVersion}
            onSelect={onSelect}
            onPatch={onPatch}
          />
        </div>
      </div>

      <div className="ed-transport" aria-label="أدوات التشغيل">
        <div className="ed-transport-btns">
          <button
            type="button"
            className="ed-btn ed-btn-primary"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
          >
            {isPlaying ? '⏸ إيقاف' : '▶ تشغيل'}
          </button>
          <button
            type="button"
            className={`ed-btn ed-btn-subtle${isMuted ? ' is-active' : ''}`}
            aria-pressed={isMuted}
            aria-label={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
            title={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
            onClick={handleToggleMute}
          >
            {isMuted ? '🔇' : '🔊'}
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            title="رجوع 0.1 ثانية"
            onClick={() => handleSeek(Math.max(0, Number((playheadTime - 0.1).toFixed(2))))}
          >
            −0.1ث
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            title="تقديم 0.1 ثانية"
            onClick={() => handleSeek(Math.min(duration, Number((playheadTime + 0.1).toFixed(2))))}
          >
            +0.1ث
          </button>
          <button
            type="button"
            className={`ed-btn ed-btn-subtle${showSafeZones ? ' is-active' : ''}`}
            aria-pressed={showSafeZones}
            title="إظهار أو إخفاء مناطق الأمان"
            onClick={() => setShowSafeZones((prev) => !prev)}
          >
            مناطق الأمان
          </button>
        </div>

        <input
          type="range"
          className="ed-scrubber"
          aria-label="مؤشر الزمن"
          min={0}
          max={Math.max(0.1, duration)}
          step={0.05}
          value={Math.min(playheadTime, duration)}
          onChange={(e) => handleSeek(Number(e.target.value))}
        />

        <span className="ed-timecode" dir="ltr">
          {formatTimecode(playheadTime)} / {formatTimecode(duration)}
        </span>
      </div>
    </section>
  );
};
