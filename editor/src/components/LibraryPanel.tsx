import React, { useMemo, useState } from 'react';
import {
  COMPONENT_CATEGORY_LABELS_AR,
  COMPONENT_REGISTRY,
  COMPONENT_TYPES,
  TRANSITIONS,
  type ComponentCategory,
  type ComponentType,
  type MediaEntry,
  type TransitionType,
} from '@video-editor/schema';
import { TRANSITION_LABELS_AR } from '../theme/palettes.js';
import { MediaUploadDropzone } from './media/MediaUploadDropzone.js';
import { COMPONENT_DRAG_MIME, MEDIA_DRAG_MIME } from './timeline/types.js';

type LibraryTab = 'components' | 'transitions' | 'media';

export interface LibraryPanelProps {
  clip?: string;
  offline?: boolean;
  mediaMap: Record<string, MediaEntry>;
  activeSceneTransition?: TransitionType;
  onAddComponent: (type: ComponentType) => void;
  onSelectTransition: (transition: TransitionType) => void;
  onMediaUploaded?: (mediaKey: string, src: string) => void;
  onWaveformReady?: (mediaKey: string, peaks: number[]) => void;
  onAddMediaToTimeline?: (mediaKey: string) => void;
}

const CATEGORY_ORDER: readonly ComponentCategory[] = [
  'core_text',
  'phrases',
  'islamic',
  'diagrams',
];

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  clip = 'sample',
  offline = false,
  mediaMap,
  activeSceneTransition,
  onAddComponent,
  onSelectTransition,
  onMediaUploaded,
  onWaveformReady,
  onAddMediaToTimeline,
}) => {
  const [tab, setTab] = useState<LibraryTab>('components');
  const [query, setQuery] = useState('');

  const groupedComponents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CATEGORY_ORDER.map((cat) => {
      const items = COMPONENT_TYPES.map((t) => COMPONENT_REGISTRY[t]).filter((meta) => {
        if (meta.category !== cat) return false;
        if (!q) return true;
        return (
          meta.labelAr.toLowerCase().includes(q) ||
          meta.type.toLowerCase().includes(q) ||
          meta.descriptionAr.toLowerCase().includes(q)
        );
      });
      return {
        category: cat,
        labelAr: COMPONENT_CATEGORY_LABELS_AR[cat],
        items,
      };
    }).filter((g) => g.items.length > 0);
  }, [query]);

  const mediaEntries = Object.entries(mediaMap);

  return (
    <aside className="ed-panel ed-panel-right" aria-label="مكتبة العناصر والانتقالات والوسائط">
      <div className="ed-tabs" role="tablist" aria-label="أقسام المكتبة">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'components'}
          className={`ed-tab ${tab === 'components' ? 'is-active' : ''}`}
          onClick={() => setTab('components')}
        >
          العناصر ({COMPONENT_TYPES.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'transitions'}
          className={`ed-tab ${tab === 'transitions' ? 'is-active' : ''}`}
          onClick={() => setTab('transitions')}
        >
          الانتقالات
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'media'}
          className={`ed-tab ${tab === 'media' ? 'is-active' : ''}`}
          onClick={() => setTab('media')}
        >
          الوسائط ({mediaEntries.length})
        </button>
      </div>

      {tab === 'components' && (
        <div className="ed-panel-body">
          <input
            type="search"
            className="ed-input ed-search"
            placeholder="ابحث عن عنصر..."
            aria-label="بحث في مكتبة العناصر"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          {groupedComponents.length === 0 ? (
            <div className="ed-empty">لا توجد عناصر مطابقة للبحث.</div>
          ) : (
            groupedComponents.map((group) => (
              <details key={group.category} className="ed-group" open>
                <summary className="ed-group-title">
                  {group.labelAr} ({group.items.length})
                </summary>
                <div className="ed-card-list">
                  {group.items.map((meta) => (
                    <button
                      key={meta.type}
                      type="button"
                      draggable
                      className="ed-lib-card"
                      title={`${meta.descriptionAr} — انقر للإضافة أو اسحب إلى الخط الزمني`}
                      onClick={() => onAddComponent(meta.type)}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(COMPONENT_DRAG_MIME, meta.type);
                        e.dataTransfer.setData('text/plain', meta.type);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                    >
                      <div className="ed-lib-card-head">
                        <span className="ed-lib-card-title">{meta.labelAr}</span>
                        <span className="ed-lib-card-add">+ إضافة</span>
                      </div>
                      <span className="ed-lib-card-code">{meta.type}</span>
                    </button>
                  ))}
                </div>
              </details>
            ))
          )}
        </div>
      )}

      {tab === 'transitions' && (
        <div className="ed-panel-body">
          <p className="ed-desc">اختر انتقالاً لتطبيقه على دخول المشهد المحدد حالياً:</p>
          <div className="ed-card-list">
            {TRANSITIONS.map((tr) => {
              const info = TRANSITION_LABELS_AR[tr];
              const active = activeSceneTransition === tr;
              return (
                <button
                  key={tr}
                  type="button"
                  className={`ed-lib-card ${active ? 'is-active' : ''}`}
                  onClick={() => onSelectTransition(tr)}
                >
                  <div className="ed-lib-card-head">
                    <span className="ed-lib-card-title">{info.labelAr}</span>
                    <span className="ed-lib-card-code">{tr}</span>
                  </div>
                  <span className="ed-lib-card-desc">{info.descriptionAr}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'media' && (
        <div className="ed-panel-body">
          <MediaUploadDropzone
            clip={clip}
            disabled={offline}
            onMediaUploaded={onMediaUploaded}
            onWaveformReady={onWaveformReady}
          />
          {mediaEntries.length === 0 ? (
            <div className="ed-empty">لا توجد وسائط معرّفة في قسم media لهذا الملف.</div>
          ) : (
            <div className="ed-card-list">
              {mediaEntries.map(([key, entry]) => (
                <div
                  key={key}
                  className="ed-media-card"
                  draggable={true}
                  title="اسحب إلى الخط الزمني أو انقر لإضافة الوسيط"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(MEDIA_DRAG_MIME, key);
                    e.dataTransfer.setData('text/plain', `media:${key}`);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <div className="ed-lib-card-head">
                    <span className="ed-lib-card-title">{entry.label ?? key}</span>
                    {entry.audio && <span className="ed-pill-badge">صوت</span>}
                  </div>
                  <div className="ed-lib-card-code" dir="ltr">
                    {key} → {entry.src}
                  </div>
                  <button
                    type="button"
                    className="ed-btn ed-btn-subtle"
                    onClick={() => onAddMediaToTimeline?.(key)}
                  >
                    + إضافة للخط الزمني
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
