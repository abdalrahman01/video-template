import React, { useMemo } from 'react';
import {
  ASPECT_RATIOS,
  COMPONENT_REGISTRY,
  SCENE_LAYOUTS,
  TRANSITIONS,
  type AspectRatio,
  type FieldGroup,
  type FieldMeta,
  type SceneLayout,
  type ThemeName,
  type TransitionType,
  type VideoContent,
} from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import { FIELD_GROUP_LABELS_AR, TRANSITION_LABELS_AR } from '../theme/palettes.js';
import { FieldEditor, type ActiveWordAnchor } from './FieldEditor.js';

export type SelectionTarget =
  | { kind: 'none' }
  | { kind: 'scene'; sceneIdx: number }
  | { kind: 'item'; sceneIdx: number; itemIdx: number };

export interface PropertiesPanelProps {
  content: VideoContent | null;
  selection: SelectionTarget;
  theme: ThemeName;
  playheadTime: number;
  selectedWord?: ActiveWordAnchor | null;
  onPatch: (ops: JsonPatchOp[]) => void;
  onDeleteItem: (sceneIdx: number, itemIdx: number) => void;
}

const GROUP_ORDER: readonly FieldGroup[] = [
  'content',
  'timing',
  'layout',
  'style',
  'animation',
  'advanced',
];

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  content,
  selection,
  theme,
  playheadTime,
  selectedWord,
  onPatch,
  onDeleteItem,
}) => {
  const selectedItem =
    content && selection.kind === 'item'
      ? content.scenes[selection.sceneIdx]?.items?.[selection.itemIdx] ?? null
      : null;

  const selectedScene =
    content && (selection.kind === 'scene' || selection.kind === 'item')
      ? content.scenes[selection.sceneIdx] ?? null
      : null;

  const groupedItemFields = useMemo(() => {
    if (!selectedItem) return [];
    const meta = COMPONENT_REGISTRY[selectedItem.type];
    if (!meta) return [];
    const map = new Map<FieldGroup, FieldMeta[]>();
    for (const f of meta.fields) {
      const list = map.get(f.group) ?? [];
      list.push(f);
      map.set(f.group, list);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({
      group: g,
      labelAr: FIELD_GROUP_LABELS_AR[g] ?? g,
      fields: map.get(g)!,
    }));
  }, [selectedItem]);

  if (!content) {
    return (
      <aside className="ed-panel ed-panel-left" aria-label="لوحة الخصائص">
        <div className="ed-panel-header">
          <h2>الخصائص</h2>
        </div>
        <div className="ed-empty">جاري تحميل ملف المحتوى...</div>
      </aside>
    );
  }

  // 1. Item Properties (auto-generated from Zod schema registry)
  if (selection.kind === 'item' && selectedItem) {
    const meta = COMPONENT_REGISTRY[selectedItem.type];
    const itemRecord = selectedItem as Record<string, unknown>;
    const basePath = `/scenes/${selection.sceneIdx}/items/${selection.itemIdx}`;
    const mediaMap = content.media ?? {};

    return (
      <aside className="ed-panel ed-panel-left" aria-label="لوحة الخصائص">
        <div className="ed-panel-header">
          <div>
            <h2>{meta?.labelAr ?? selectedItem.type}</h2>
            <p className="ed-subtitle">
              <code>{selectedItem.type}</code>
              {selectedItem.id ? ` · ${selectedItem.id}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="ed-btn ed-btn-danger"
            onClick={() => onDeleteItem(selection.sceneIdx, selection.itemIdx)}
          >
            حذف
          </button>
        </div>

        <div className="ed-panel-body">
          {meta?.descriptionAr && <p className="ed-desc">{meta.descriptionAr}</p>}

          {groupedItemFields.map(({ group, labelAr, fields }) => (
            <details key={group} className="ed-group" open={group !== 'advanced'}>
              <summary className="ed-group-title">{labelAr}</summary>
              <div className="ed-group-fields">
                {fields.map((field) => (
                  <FieldEditor
                    key={field.name}
                    field={field}
                    value={itemRecord[field.name]}
                    theme={theme}
                    mediaMap={mediaMap}
                    playheadTime={playheadTime}
                    selectedWord={selectedWord}
                    onChange={(nextVal) => {
                      const path = `${basePath}/${field.name}`;
                      if (nextVal === undefined) {
                        if (field.name in itemRecord) {
                          onPatch([{ op: 'remove', path }]);
                        }
                      } else if (field.name in itemRecord) {
                        onPatch([{ op: 'replace', path, value: nextVal }]);
                      } else {
                        onPatch([{ op: 'add', path, value: nextVal }]);
                      }
                    }}
                    onLinkWord={(word) => {
                      if (field.name === 'at') {
                        const wordRefPath = `${basePath}/wordRef`;
                        const op = 'wordRef' in itemRecord ? 'replace' : 'add';
                        onPatch([
                          {
                            op: 'at' in itemRecord ? 'replace' : 'add',
                            path: `${basePath}/at`,
                            value: Number(word.start.toFixed(2)),
                          },
                          {
                            op,
                            path: wordRefPath,
                            value: { wordIndex: word.wordIndex, offset: 0 },
                          },
                        ]);
                      }
                    }}
                  />
                ))}
              </div>
            </details>
          ))}
        </div>
      </aside>
    );
  }

  // 2. Scene Properties
  if (selection.kind === 'scene' && selectedScene) {
    const scenePath = `/scenes/${selection.sceneIdx}`;
    const patchSceneField = (key: string, val: unknown) => {
      const record = selectedScene as Record<string, unknown>;
      if (val === undefined) {
        if (key in record) onPatch([{ op: 'remove', path: `${scenePath}/${key}` }]);
      } else {
        onPatch([{ op: key in record ? 'replace' : 'add', path: `${scenePath}/${key}`, value: val }]);
      }
    };

    return (
      <aside className="ed-panel ed-panel-left" aria-label="لوحة الخصائص">
        <div className="ed-panel-header">
          <div>
            <h2>المشهد #{selection.sceneIdx + 1}</h2>
            <p className="ed-subtitle">{selectedScene.id ?? `sc_${selection.sceneIdx}`}</p>
          </div>
        </div>
        <div className="ed-panel-body">
          <div className="ed-group-fields">
            <div className="ed-field">
              <label className="ed-field-label" htmlFor="scene-layout">
                تخطيط المشهد
              </label>
              <select
                id="scene-layout"
                className="ed-select"
                value={selectedScene.layout}
                onChange={(e) => patchSceneField('layout', e.target.value as SceneLayout)}
              >
                {SCENE_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {l === 'card' ? 'بطاقة (Card)' : 'ملء الشاشة (Full)'}
                  </option>
                ))}
              </select>
            </div>

            <div className="ed-grid-2">
              <div className="ed-field">
                <label className="ed-field-label" htmlFor="scene-from">
                  البداية (ث)
                </label>
                <input
                  id="scene-from"
                  type="number"
                  step={0.1}
                  min={0}
                  className="ed-input"
                  value={selectedScene.from}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isNaN(n) && n >= 0) patchSceneField('from', n);
                  }}
                />
              </div>
              <div className="ed-field">
                <label className="ed-field-label" htmlFor="scene-to">
                  النهاية (ث)
                </label>
                <input
                  id="scene-to"
                  type="number"
                  step={0.1}
                  min={0}
                  className="ed-input"
                  value={selectedScene.to ?? ''}
                  onChange={(e) => {
                    if (e.target.value === '') {
                      patchSceneField('to', undefined);
                    } else {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n) && n > selectedScene.from) patchSceneField('to', n);
                    }
                  }}
                />
              </div>
            </div>

            <div className="ed-field">
              <label className="ed-field-label" htmlFor="scene-transition">
                انتقال الدخول
              </label>
              <select
                id="scene-transition"
                className="ed-select"
                value={selectedScene.transitionIn ?? 'cut'}
                onChange={(e) => patchSceneField('transitionIn', e.target.value as TransitionType)}
              >
                {TRANSITIONS.map((tr) => (
                  <option key={tr} value={tr}>
                    {TRANSITION_LABELS_AR[tr].labelAr} ({tr})
                  </option>
                ))}
              </select>
            </div>

            <label className="ed-checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(selectedScene.intro)}
                onChange={(e) => patchSceneField('intro', e.target.checked)}
              />
              <span>حركة دخول البطاقة (Intro)</span>
            </label>

            <label className="ed-checkbox-row">
              <input
                type="checkbox"
                checked={selectedScene.badge !== false}
                onChange={(e) => patchSceneField('badge', e.target.checked)}
              />
              <span>إظهار شارة المدرسة (Badge)</span>
            </label>
          </div>
        </div>
      </aside>
    );
  }

  // 3. Clip Meta & Brand Properties
  const patchMeta = (key: string, value: unknown) => {
    const metaRec = content.meta as Record<string, unknown>;
    onPatch([{ op: key in metaRec ? 'replace' : 'add', path: `/meta/${key}`, value }]);
  };

  const patchBrand = (key: string, value: string) => {
    if (!content.brand) {
      onPatch([{ op: 'add', path: '/brand', value: { [key]: value } }]);
    } else {
      const brandRec = content.brand as Record<string, unknown>;
      onPatch([{ op: key in brandRec ? 'replace' : 'add', path: `/brand/${key}`, value }]);
    }
  };

  return (
    <aside className="ed-panel ed-panel-left" aria-label="لوحة الخصائص">
      <div className="ed-panel-header">
        <div>
          <h2>إعدادات المقطع</h2>
          <p className="ed-subtitle">اختر مشهداً أو عنصراً لتعديل خصائصه</p>
        </div>
      </div>
      <div className="ed-panel-body">
        <details className="ed-group" open>
          <summary className="ed-group-title">البيانات الأساسية</summary>
          <div className="ed-group-fields">
            <div className="ed-field">
              <label className="ed-field-label" htmlFor="meta-title">
                عنوان الفيديو
              </label>
              <input
                id="meta-title"
                type="text"
                className="ed-input"
                value={content.meta.title}
                onChange={(e) => {
                  if (e.target.value.trim()) patchMeta('title', e.target.value);
                }}
              />
            </div>

            <div className="ed-field">
              <label className="ed-field-label" htmlFor="meta-aspect">
                مقاس الشاشة
              </label>
              <select
                id="meta-aspect"
                className="ed-select"
                value={content.meta.aspectRatio ?? '9:16'}
                onChange={(e) => patchMeta('aspectRatio', e.target.value as AspectRatio)}
              >
                {ASPECT_RATIOS.map((ar) => (
                  <option key={ar} value={ar}>
                    {ar === '9:16' ? 'عمودي 9:16 (1080×1920)' : 'أفقي 16:9 (1920×1080)'}
                  </option>
                ))}
              </select>
            </div>

            <div className="ed-field">
              <label className="ed-field-label" htmlFor="meta-duration">
                المدة الكلية (ث)
              </label>
              <input
                id="meta-duration"
                type="number"
                step={0.5}
                min={1}
                className="ed-input"
                value={content.meta.duration}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n) && n > 0) patchMeta('duration', n);
                }}
              />
            </div>
          </div>
        </details>

        <details className="ed-group" open>
          <summary className="ed-group-title">هوية البطاقة</summary>
          <div className="ed-group-fields">
            <div className="ed-field">
              <label className="ed-field-label" htmlFor="brand-cardTitle">
                عنوان البطاقة
              </label>
              <input
                id="brand-cardTitle"
                type="text"
                className="ed-input"
                value={content.brand?.cardTitle ?? ''}
                onChange={(e) => patchBrand('cardTitle', e.target.value)}
              />
            </div>
            <div className="ed-field">
              <label className="ed-field-label" htmlFor="brand-cardSubtitle">
                العنوان الفرعي للبطاقة
              </label>
              <input
                id="brand-cardSubtitle"
                type="text"
                className="ed-input"
                value={content.brand?.cardSubtitle ?? ''}
                onChange={(e) => patchBrand('cardSubtitle', e.target.value)}
              />
            </div>
          </div>
        </details>
      </div>
    </aside>
  );
};
