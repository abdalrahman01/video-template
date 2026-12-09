import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  setExternalAudio?: (enabled: boolean) => void;
  isExternalAudio?: () => boolean;
  setMixVideoAudio?: (enabled: boolean) => void;
  isMixVideoAudio?: () => boolean;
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

export interface HostAudioTrack {
  readonly id: string;
  readonly url: string;
  readonly offset: number;
  readonly label: string;
}

function encodePathSegment(seg: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(seg));
  } catch {
    return encodeURIComponent(seg);
  }
}

export function toAssetUrl(src: string): string {
  const trimmed = src.trim();
  if (!trimmed) return '';
  if (/^(?:\/|https?:\/\/|data:|blob:)/i.test(trimmed)) return trimmed;
  const clean = trimmed.replace(/^\.\/+/, '').replace(/\\/g, '/');
  return `/assets/${clean.split('/').filter(Boolean).map(encodePathSegment).join('/')}`;
}

export function resolvePrimaryAudioTrack(content: VideoContent | null): HostAudioTrack | null {
  if (!content) return null;
  const mediaMap = content.media ?? {};
  for (const [id, entry] of Object.entries(mediaMap)) {
    if (!entry || !entry.audio) continue;
    const src = typeof entry.src === 'string' ? entry.src.trim() : '';
    if (!src) continue;
    const rawOffset = (entry as { audioOffset?: unknown }).audioOffset;
    const offset = typeof rawOffset === 'number' && Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
    return {
      id,
      url: toAssetUrl(src),
      offset,
      label: entry.label || id,
    };
  }

  const meta = content.meta as Record<string, unknown> | undefined;
  const metaAudio = meta?.audio;
  if (metaAudio) {
    const rawId =
      typeof metaAudio === 'string'
        ? metaAudio.trim()
        : typeof metaAudio === 'object' && metaAudio !== null
          ? String((metaAudio as { id?: unknown; src?: unknown }).id ?? (metaAudio as { src?: unknown }).src ?? '').trim()
          : '';
    const rawMetaOffset =
      typeof metaAudio === 'object' && metaAudio !== null && 'offset' in metaAudio
        ? (metaAudio as { offset?: unknown }).offset
        : meta?.audioOffset;
    const offset =
      typeof rawMetaOffset === 'number' && Number.isFinite(rawMetaOffset) ? Math.max(0, rawMetaOffset) : 0;
    if (rawId) {
      const matched = mediaMap[rawId];
      const src = matched?.src?.trim() || rawId;
      return {
        id: rawId,
        url: toAssetUrl(src),
        offset,
        label: matched?.label || rawId,
      };
    }
  }

  return null;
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
  const hostAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingHostSeekRef = useRef<number | null>(null);
  const prevAudioUrlRef = useRef<string>('');
  const loadReqSeqRef = useRef(0);
  const [fitScale, setFitScale] = useState(0.35);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [mixVideoAudio, setMixVideoAudio] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [boundsVersion, setBoundsVersion] = useState(0);
  const gestureActionRef = useRef<'play' | 'pause' | null>(null);

  const hostAudioTrack = useMemo(() => resolvePrimaryAudioTrack(content), [content]);
  const hostAudioUrl = hostAudioTrack?.url ?? '';
  const hostAudioOffset = hostAudioTrack?.offset ?? 0;
  const hostAudioLabel = hostAudioTrack?.label ?? '';
  const hasHostAudio = hostAudioUrl.length > 0;

  const hasVideoFootage = useMemo(() => {
    if (!content?.scenes) return false;
    return content.scenes.some((sc) => {
      const footage = (sc as { footage?: unknown }).footage;
      if (!footage) return false;
      return Array.isArray(footage) ? footage.length > 0 : true;
    });
  }, [content]);

  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;
  const mixVideoAudioRef = useRef(false);
  mixVideoAudioRef.current = mixVideoAudio;
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const playheadTimeRef = useRef(0);
  playheadTimeRef.current = playheadTime;
  const durationRef = useRef(0);
  durationRef.current = duration;
  const hasHostAudioRef = useRef(false);
  hasHostAudioRef.current = hasHostAudio;

  const stageSize = STAGE_SIZES[aspectRatio];
  const effectiveScale = zoom === 'fit' ? fitScale : zoom * 0.45;

  // Reset loaded flag when iframe remounts for a new clip or theme
  useEffect(() => {
    setIframeLoaded(false);
  }, [clip, theme]);

  // Clear previous audio notice and stop audio only when the actual URL changes
  useEffect(() => {
    const prevUrl = prevAudioUrlRef.current;
    prevAudioUrlRef.current = hostAudioUrl;
    setAudioNotice(null);
    pendingHostSeekRef.current = null;
    if (!hostAudioUrl && prevUrl && hostAudioRef.current) {
      try {
        hostAudioRef.current.pause();
      } catch {
        // ignore pause errors
      }
    }
  }, [hostAudioUrl]);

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

  const seekHostAudio = useCallback(
    (t: number, opts?: { onlyIfDrifted?: boolean }) => {
      const audio = hostAudioRef.current;
      if (!audio || !hostAudioUrl) return;
      const target = Math.max(0, hostAudioOffset + Math.max(0, t));
      const threshold = opts?.onlyIfDrifted ? 0.35 : 0.02;
      if (audio.readyState >= 1) {
        const hasDur = Number.isFinite(audio.duration) && audio.duration > 0;
        const clamped = hasDur ? Math.min(target, Math.max(0, audio.duration - 0.02)) : target;
        try {
          if (Math.abs((audio.currentTime || 0) - clamped) > threshold) {
            audio.currentTime = clamped;
          }
        } catch {
          // ignore seek errors before metadata is ready
        }
        pendingHostSeekRef.current = null;
      } else {
        pendingHostSeekRef.current = target;
      }
    },
    [hostAudioUrl, hostAudioOffset],
  );

  const playHostAudio = useCallback(
    (atTime: number) => {
      const audio = hostAudioRef.current;
      if (!audio || !hostAudioUrl) return;
      audio.volume = 1;
      audio.muted = isMutedRef.current;
      const curDuration = durationRef.current;
      const startAt = atTime >= curDuration - 0.01 ? 0 : atTime;
      const target = Math.max(0, hostAudioOffset + startAt);
      const hasDur = Number.isFinite(audio.duration) && audio.duration > 0;
      if (hasDur && target >= audio.duration - 0.03) return;
      if (!audio.paused) {
        seekHostAudio(startAt, { onlyIfDrifted: true });
        return;
      }
      seekHostAudio(startAt);
      try {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err: unknown) => {
            const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
            if (name === 'AbortError') return;
            if (name === 'NotAllowedError') {
              setAudioNotice('تعذّر تشغيل الصوت تلقائياً — اضغط على زر التشغيل مجدداً لتفعيل الصوت.');
            } else {
              setAudioNotice('تعذّر تشغيل ملف الصوت — تأكد من وجود الملف وصلاحيته.');
            }
          });
        }
      } catch {
        setAudioNotice('تعذّر تشغيل ملف الصوت.');
      }
    },
    [hostAudioUrl, hostAudioOffset, seekHostAudio],
  );

  // Push updated content to iframe engine whenever revision changes
  useEffect(() => {
    if (!iframeLoaded || !content) return;
    const api = getVideoApi();
    if (api?.load) {
      const seq = ++loadReqSeqRef.current;
      void Promise.resolve(api.load(content)).then(() => {
        if (loadReqSeqRef.current !== seq) return;
        api.setExternalAudio?.(hasHostAudioRef.current);
        api.setMuted?.(isMutedRef.current);
        api.setMixVideoAudio?.(mixVideoAudioRef.current);
        return Promise.resolve(api.seek?.(playheadTimeRef.current)).then(() => {
          if (loadReqSeqRef.current !== seq) return;
          if (isPlayingRef.current) {
            api.play?.();
          }
          setBoundsVersion((v) => v + 1);
        });
      });
    }
  }, [iframeLoaded, revision, content, getVideoApi]);

  // Sync mute state, external-audio flag, and video-audio mixing to iframe engine and host <audio>
  useEffect(() => {
    if (hostAudioRef.current) {
      hostAudioRef.current.muted = isMuted;
      hostAudioRef.current.volume = 1;
    }
    if (!iframeLoaded && engineApiOverride === undefined) return;
    const api = getVideoApi();
    api?.setExternalAudio?.(hasHostAudio);
    api?.setMuted?.(isMuted);
    api?.setMixVideoAudio?.(mixVideoAudio);
  }, [iframeLoaded, isMuted, hasHostAudio, mixVideoAudio, engineApiOverride, getVideoApi]);

  // Seek engine & host audio when playheadTime changes externally (while paused)
  useEffect(() => {
    if ((!iframeLoaded && engineApiOverride === undefined) || isPlaying) return;
    seekHostAudio(playheadTime);
    const api = getVideoApi();
    if (api?.seek) {
      void Promise.resolve(api.seek(playheadTime)).then(() => {
        setBoundsVersion((v) => v + 1);
      });
    }
  }, [iframeLoaded, engineApiOverride, playheadTime, isPlaying, getVideoApi, seekHostAudio]);

  // Play/pause engine & host audio and poll time while playing
  useEffect(() => {
    if (!iframeLoaded && engineApiOverride === undefined) return;
    const api = getVideoApi();
    if (isPlaying) {
      if (gestureActionRef.current === 'play') {
        gestureActionRef.current = null;
      } else {
        api?.setExternalAudio?.(hasHostAudio);
        api?.setMuted?.(isMutedRef.current);
        api?.setMixVideoAudio?.(mixVideoAudioRef.current);
        playHostAudio(playheadTimeRef.current);
        api?.play?.();
      }
      let rafId = 0;
      const tick = () => {
        const t = api?.time?.();
        if (typeof t === 'number' && Number.isFinite(t)) {
          onTimeSync(t);
          const audio = hostAudioRef.current;
          if (audio && hostAudioUrl) {
            const target = Math.max(0, hostAudioOffset + t);
            const hasDur = Number.isFinite(audio.duration) && audio.duration > 0;
            if (hasDur && target >= audio.duration - 0.03) {
              if (!audio.paused) audio.pause();
            } else if (audio.readyState >= 2 && !audio.seeking && Math.abs((audio.currentTime || 0) - target) > 0.35) {
              try {
                audio.currentTime = target;
              } catch {
                // ignore transient seek errors
              }
            }
          }
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }
    if (gestureActionRef.current === 'pause') {
      gestureActionRef.current = null;
    } else {
      if (hasHostAudio) {
        hostAudioRef.current?.pause();
      }
      api?.pause?.();
    }
    return undefined;
  }, [iframeLoaded, engineApiOverride, isPlaying, hasHostAudio, hostAudioUrl, hostAudioOffset, onTimeSync, getVideoApi, playHostAudio]);

  const handleTogglePlay = useCallback(() => {
    const api = getVideoApi();
    if (!isPlaying) {
      gestureActionRef.current = 'play';
      setAudioNotice(null);
      api?.setExternalAudio?.(hasHostAudio);
      api?.setMuted?.(isMutedRef.current);
      api?.setMixVideoAudio?.(mixVideoAudioRef.current);
      playHostAudio(playheadTimeRef.current);
      api?.play?.();
    } else {
      gestureActionRef.current = 'pause';
      if (hasHostAudio) {
        hostAudioRef.current?.pause();
      }
      api?.pause?.();
    }
    onTogglePlay();
  }, [getVideoApi, isPlaying, hasHostAudio, playHostAudio, onTogglePlay]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (hostAudioRef.current) {
        hostAudioRef.current.muted = next;
      }
      const api = getVideoApi();
      api?.setMuted?.(next);
      if (!next && isPlayingRef.current && hasHostAudioRef.current && hostAudioRef.current?.paused) {
        playHostAudio(playheadTimeRef.current);
      }
      return next;
    });
  }, [getVideoApi, playHostAudio]);

  const handleToggleMixVideoAudio = useCallback(() => {
    setMixVideoAudio((prev) => {
      const next = !prev;
      mixVideoAudioRef.current = next;
      const api = getVideoApi();
      api?.setMixVideoAudio?.(next);
      return next;
    });
  }, [getVideoApi]);

  const handleSeek = useCallback(
    (nextTime: number) => {
      seekHostAudio(nextTime);
      const api = getVideoApi();
      void Promise.resolve(api?.seek?.(nextTime));
      onSeek(nextTime);
    },
    [getVideoApi, onSeek, seekHostAudio],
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

      <audio
        ref={hostAudioRef}
        src={hostAudioUrl || undefined}
        preload="auto"
        aria-hidden="true"
        data-testid="stage-host-audio"
        onLoadedMetadata={() => {
          const audio = hostAudioRef.current;
          if (!audio || pendingHostSeekRef.current === null) return;
          const hasDur = Number.isFinite(audio.duration) && audio.duration > 0;
          const clamped = hasDur
            ? Math.min(pendingHostSeekRef.current, Math.max(0, audio.duration - 0.02))
            : pendingHostSeekRef.current;
          try {
            audio.currentTime = clamped;
          } catch {
            // ignore seek errors before full buffer
          }
          pendingHostSeekRef.current = null;
        }}
        onCanPlay={() => {
          setAudioNotice(null);
          if (isPlayingRef.current && hostAudioUrl && hostAudioRef.current?.paused) {
            playHostAudio(playheadTimeRef.current);
          }
        }}
        onError={() => {
          if (hostAudioUrl) {
            setAudioNotice('تعذّر تحميل ملف الصوت — تحقق من وجود الملف في مجلد media.');
          }
        }}
      />

      {audioNotice && (
        <div
          className="ed-audio-notice"
          role="status"
          aria-live="polite"
          data-testid="stage-audio-notice"
        >
          <span>{audioNotice}</span>
          <button
            type="button"
            className="ed-btn-link"
            aria-label="إغلاق تنبيه الصوت"
            onClick={() => setAudioNotice(null)}
          >
            ✕
          </button>
        </div>
      )}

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
          {hasHostAudio && hasVideoFootage && (
            <button
              type="button"
              className={`ed-btn ed-btn-subtle${mixVideoAudio ? ' is-active' : ''}`}
              aria-pressed={mixVideoAudio}
              aria-label="صوت الفيديو"
              title="دمج صوت مقاطع الفيديو مع الصوت الرئيسي"
              onClick={handleToggleMixVideoAudio}
            >
              🎬 صوت الفيديو
            </button>
          )}
          <span
            className="ed-unit"
            data-testid="stage-audio-status"
            title={
              isMuted
                ? 'الصوت مكتوم'
                : hasHostAudio
                  ? `مسار الصوت: ${hostAudioLabel}`
                  : hasVideoFootage
                    ? 'صوت مقاطع الفيديو مفعّل'
                    : 'لا يوجد مسار صوتي في هذا المقطع'
            }
            style={{
              maxWidth: '150px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {isMuted
              ? 'مكتوم'
              : hasHostAudio
                ? `🎵 ${hostAudioLabel}${mixVideoAudio && hasVideoFootage ? ' + فيديو' : ''}`
                : hasVideoFootage
                  ? '🎵 صوت الفيديو'
                  : 'بدون مسار صوتي'}
          </span>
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
