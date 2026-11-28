import React, { useEffect, useRef, useState } from 'react';
import {
  STAGE_SIZES,
  type AspectRatio,
  type ThemeName,
  type VideoContent,
} from '@video-editor/schema';
import { formatTimecode } from '../utils/itemFactory.js';

export type ZoomMode = 'fit' | 0.5 | 0.75 | 1;

export interface EngineIframeHandle {
  ready?: Promise<void>;
  load?: (content: VideoContent) => Promise<void> | void;
  seek?: (t: number) => Promise<void> | void;
  play?: () => void;
  pause?: () => void;
  time?: () => number;
  duration?: number;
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
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [fitScale, setFitScale] = useState(0.35);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  const stageSize = STAGE_SIZES[aspectRatio];
  const effectiveScale = zoom === 'fit' ? fitScale : zoom * 0.45;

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

  const getVideoApi = (): EngineIframeHandle | null => {
    try {
      const win = iframeRef.current?.contentWindow as (Window & { __video?: EngineIframeHandle }) | null;
      return win?.__video ?? null;
    } catch {
      return null;
    }
  };

  // Push updated content to iframe engine whenever revision changes
  useEffect(() => {
    if (!iframeLoaded || !content) return;
    const api = getVideoApi();
    if (api?.load) {
      void Promise.resolve(api.load(content)).then(() => {
        api.seek?.(playheadTime);
      });
    }
  }, [iframeLoaded, revision, content]);

  // Seek engine when playheadTime changes externally (while paused)
  useEffect(() => {
    if (!iframeLoaded || isPlaying) return;
    const api = getVideoApi();
    api?.seek?.(playheadTime);
  }, [iframeLoaded, playheadTime, isPlaying]);

  // Play/pause engine and poll time while playing
  useEffect(() => {
    if (!iframeLoaded) return;
    const api = getVideoApi();
    if (isPlaying) {
      api?.play?.();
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
    api?.pause?.();
    return undefined;
  }, [iframeLoaded, isPlaying, onTimeSync]);

  const embedSrc = `/embed/${encodeURIComponent(clip)}?theme=${encodeURIComponent(theme)}`;
  const scaledW = Math.round(stageSize.width * effectiveScale);
  const scaledH = Math.round(stageSize.height * effectiveScale);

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
            title={`معاينة المقطع ${clip}`}
            className="ed-stage-iframe"
            style={{
              width: `${stageSize.width}px`,
              height: `${stageSize.height}px`,
              transform: `scale(${effectiveScale})`,
              transformOrigin: 'top left',
            }}
            onLoad={() => setIframeLoaded(true)}
          />
        </div>
      </div>

      <div className="ed-transport" aria-label="أدوات التشغيل">
        <div className="ed-transport-btns">
          <button
            type="button"
            className="ed-btn ed-btn-primary"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
          >
            {isPlaying ? '⏸ إيقاف' : '▶ تشغيل'}
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            title="رجوع 0.1 ثانية"
            onClick={() => onSeek(Math.max(0, Number((playheadTime - 0.1).toFixed(2))))}
          >
            −0.1ث
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            title="تقديم 0.1 ثانية"
            onClick={() => onSeek(Math.min(duration, Number((playheadTime + 0.1).toFixed(2))))}
          >
            +0.1ث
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
          onChange={(e) => onSeek(Number(e.target.value))}
        />

        <span className="ed-timecode" dir="ltr">
          {formatTimecode(playheadTime)} / {formatTimecode(duration)}
        </span>
      </div>
    </section>
  );
};
