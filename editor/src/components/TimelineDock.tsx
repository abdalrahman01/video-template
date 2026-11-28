import React from 'react';
import { COMPONENT_REGISTRY, type VideoContent } from '@video-editor/schema';
import type { SelectionTarget } from './PropertiesPanel.js';
import { formatTimecode } from '../utils/itemFactory.js';

export interface TimelineDockProps {
  content: VideoContent | null;
  playheadTime: number;
  selection: SelectionTarget;
  onSelect: (target: SelectionTarget) => void;
  onSeek: (time: number) => void;
}

export const TimelineDock: React.FC<TimelineDockProps> = ({
  content,
  playheadTime,
  selection,
  onSelect,
  onSeek,
}) => {
  if (!content) {
    return (
      <section className="ed-timeline-dock" aria-label="الخط الزمني">
        <div className="ed-empty">لا يوجد محتوى محمّل بعد.</div>
      </section>
    );
  }

  const duration = Math.max(0.1, content.meta.duration);
  const playheadPct = Math.min(100, Math.max(0, (playheadTime / duration) * 100));

  return (
    <section className="ed-timeline-dock" aria-label="الخط الزمني">
      <div className="ed-timeline-header">
        <div className="ed-timeline-title">
          <strong>الخط الزمني</strong>
          <span className="ed-subtitle">
            {content.scenes.length} مشاهد ·{' '}
            {content.scenes.reduce((acc, s) => acc + (s.items?.length ?? 0), 0)} عنصر
          </span>
        </div>
        <button
          type="button"
          className={`ed-btn ed-btn-subtle ${selection.kind === 'none' ? 'is-active' : ''}`}
          onClick={() => onSelect({ kind: 'none' })}
        >
          إعدادات المقطع
        </button>
      </div>

      <div className="ed-timeline-tracks">
        <div className="ed-playhead-line" style={{ insetInlineStart: `${playheadPct}%` }} />

        {/* Track 1: Scenes */}
        <div className="ed-track-row">
          <div className="ed-track-label">المشاهد</div>
          <div className="ed-track-lane">
            {content.scenes.map((scene, sIdx) => {
              const sceneStart = scene.from;
              const sceneEnd = scene.to ?? duration;
              const leftPct = (sceneStart / duration) * 100;
              const widthPct = Math.max(2, ((sceneEnd - sceneStart) / duration) * 100);
              const isSelected = selection.kind === 'scene' && selection.sceneIdx === sIdx;
              return (
                <button
                  key={scene.id ?? `sc_${sIdx}`}
                  type="button"
                  className={`ed-scene-block is-${scene.layout} ${isSelected ? 'is-selected' : ''}`}
                  style={{ insetInlineStart: `${leftPct}%`, width: `${widthPct}%` }}
                  title={`المشهد ${sIdx + 1} (${scene.layout}) ${formatTimecode(sceneStart)}–${formatTimecode(sceneEnd)}`}
                  onClick={() => {
                    onSelect({ kind: 'scene', sceneIdx: sIdx });
                    onSeek(sceneStart);
                  }}
                >
                  <span>
                    #{sIdx + 1} {scene.layout === 'card' ? 'بطاقة' : 'كامل'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Track 2: Items */}
        <div className="ed-track-row">
          <div className="ed-track-label">العناصر</div>
          <div className="ed-track-lane ed-items-lane">
            {content.scenes.flatMap((scene, sIdx) => {
              const sceneEnd = scene.to ?? duration;
              return (scene.items ?? []).map((item, iIdx) => {
                const start = item.at;
                const end = item.out ?? sceneEnd;
                const leftPct = (start / duration) * 100;
                const widthPct = Math.max(3, ((Math.max(start + 0.3, end) - start) / duration) * 100);
                const meta = COMPONENT_REGISTRY[item.type];
                const isSelected =
                  selection.kind === 'item' &&
                  selection.sceneIdx === sIdx &&
                  selection.itemIdx === iIdx;
                return (
                  <button
                    key={item.id ?? `${sIdx}_${iIdx}`}
                    type="button"
                    className={`ed-item-chip ${isSelected ? 'is-selected' : ''}`}
                    style={{ insetInlineStart: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${meta?.labelAr ?? item.type} (${item.at}ث)`}
                    onClick={() => {
                      onSelect({ kind: 'item', sceneIdx: sIdx, itemIdx: iIdx });
                      onSeek(item.at);
                    }}
                  >
                    {meta?.labelAr ?? item.type}
                  </button>
                );
              });
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
