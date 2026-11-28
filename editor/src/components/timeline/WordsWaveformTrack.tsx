import React, { useEffect, useMemo, useRef } from 'react';
import type { ComponentType } from '@video-editor/schema';
import type { ActiveWordAnchor } from '../FieldEditor.js';
import { clientXToTime, timeToPx } from './timelineMath.js';
import { COMPONENT_DRAG_MIME, type WordTiming } from './types.js';

export interface WordsWaveformTrackProps {
  duration: number;
  pxPerSecond: number;
  totalWidthPx: number;
  words: readonly WordTiming[];
  waveformPeaks?: readonly number[];
  selectedWord?: ActiveWordAnchor | null;
  onSelectWord?: (word: ActiveWordAnchor) => void;
  onSeek: (time: number) => void;
  onDropComponentOnWord?: (type: ComponentType, word: WordTiming) => void;
}

/**
 * Generate a deterministic speech-envelope waveform when real ffmpeg peaks
 * are not yet provided (Step 9 will supply real peaks).
 */
export function buildWaveformPeaks(
  duration: number,
  words: readonly WordTiming[],
  barCount: number,
): number[] {
  const count = Math.max(16, Math.min(800, Math.floor(barCount)));
  const peaks: number[] = [];

  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) / count) * duration;
    let energy = 0.14 + 0.06 * Math.abs(Math.sin(i * 0.7));

    if (words.length > 0) {
      const activeWord = words.find((w) => t >= w.start && t <= w.end);
      if (activeWord) {
        const span = Math.max(0.05, activeWord.end - activeWord.start);
        const local = (t - activeWord.start) / span;
        const envelope = Math.sin(local * Math.PI);
        const modulation = 0.65 + 0.35 * Math.abs(Math.sin(i * 1.9 + activeWord.wordIndex));
        energy = Math.min(0.98, 0.25 + envelope * modulation * 0.72);
      }
    } else {
      // Subtle deterministic speech cadence fallback when no words.json is loaded
      const cadence = Math.abs(Math.sin(t * 2.1)) * Math.abs(Math.cos(t * 0.65));
      energy = 0.18 + cadence * 0.68;
    }

    peaks.push(energy);
  }
  return peaks;
}

export const WordsWaveformTrack: React.FC<WordsWaveformTrackProps> = ({
  duration,
  pxPerSecond,
  totalWidthPx,
  words,
  waveformPeaks,
  selectedWord,
  onSelectWord,
  onSeek,
  onDropComponentOnWord,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);

  const peaks = useMemo(() => {
    if (waveformPeaks && waveformPeaks.length > 0) {
      return waveformPeaks;
    }
    const barCount = Math.max(32, Math.floor(totalWidthPx / 4));
    return buildWaveformPeaks(duration, words, barCount);
  }, [duration, totalWidthPx, waveformPeaks, words]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = Math.max(100, Math.round(totalWidthPx));
    const height = 46;
    canvas.width = width;
    canvas.height = height;

    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(canvas);
    const waveColor = styles.getPropertyValue('--ed-track-wave').trim() || 'rgba(20, 128, 81, 0.55)';
    const activeWaveColor = styles.getPropertyValue('--ed-accent').trim() || '#f8b425';
    const midLineColor = styles.getPropertyValue('--ed-border').trim() || 'rgba(255, 255, 255, 0.12)';

    ctx.clearRect(0, 0, width, height);

    // Center baseline
    ctx.fillStyle = midLineColor;
    ctx.fillRect(0, Math.floor(height / 2), width, 1);

    // Draw waveform bars in RTL (t=0 at right edge, t=duration at left edge)
    const count = peaks.length;
    const barWidth = Math.max(1.5, width / count - 1);
    const centerY = height / 2;

    for (let i = 0; i < count; i++) {
      const amp = Math.max(0.05, Math.min(1, peaks[i] ?? 0.15));
      const barH = Math.max(3, amp * (height - 8));
      const t = ((i + 0.5) / count) * duration;
      const xFromRight = (t / duration) * width;
      const x = width - xFromRight - barWidth / 2;

      const isSelectedSpan =
        selectedWord != null &&
        words.some(
          (w) =>
            w.wordIndex === selectedWord.wordIndex && t >= w.start && t <= w.end,
        );

      ctx.fillStyle = isSelectedSpan ? activeWaveColor : waveColor;
      ctx.fillRect(x, centerY - barH / 2, barWidth, barH);
    }
  }, [duration, peaks, selectedWord, totalWidthPx, words]);

  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button[data-word-index]')) return;
    const lane = laneRef.current;
    if (!lane) return;
    const t = clientXToTime(e.clientX, lane.getBoundingClientRect(), pxPerSecond, duration, true);
    onSeek(t);
  };

  return (
    <div
      ref={laneRef}
      className="ed-track-lane ed-words-lane"
      style={{ width: `${totalWidthPx}px` }}
      onClick={handleLaneClick}
      data-testid="timeline-words-track"
    >
      <canvas
        ref={canvasRef}
        className="ed-waveform-canvas"
        aria-label="الموجة الصوتية"
      />
      <div className="ed-words-overlay" aria-label="كلمات الصوت">
        {words.map((word) => {
          const leftPx = timeToPx(word.start, pxPerSecond);
          const widthPx = Math.max(24, timeToPx(Math.max(0.15, word.end - word.start), pxPerSecond));
          const isSelected = selectedWord?.wordIndex === word.wordIndex;
          return (
            <button
              key={`${word.wordIndex}_${word.start}`}
              type="button"
              data-word-index={word.wordIndex}
              className={`ed-word-marker ${isSelected ? 'is-selected' : ''}`}
              style={{ insetInlineStart: `${leftPx}px`, width: `${widthPx}px` }}
              title={`${word.text} (${word.start.toFixed(2)}ث – ${word.end.toFixed(2)}ث)`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectWord?.({
                  wordIndex: word.wordIndex,
                  text: word.text,
                  start: word.start,
                });
                onSeek(word.start);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const compType = (e.dataTransfer.getData(COMPONENT_DRAG_MIME) ||
                  e.dataTransfer.getData('text/plain')) as ComponentType;
                if (compType) {
                  onDropComponentOnWord?.(compType, word);
                }
              }}
            >
              <span className="ed-word-text">{word.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
