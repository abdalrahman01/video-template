import React, { useRef, useState } from 'react';
import {
  COMMON_EASES,
  FONT_ROLES,
  THEME_COLOR_TOKENS,
  type FieldMeta,
  type MediaEntry,
  type ThemeName,
} from '@video-editor/schema';
import {
  FONT_ROLE_LABELS_AR,
  QUICK_COLOR_TOKENS,
  resolveSwatchColor,
} from '../theme/palettes.js';
import { createDefaultFromFields, insertKashida } from '../utils/itemFactory.js';

export interface ActiveWordAnchor {
  readonly wordIndex: number;
  readonly text: string;
  readonly start: number;
}

export interface FieldEditorProps {
  field: FieldMeta;
  value: unknown;
  theme: ThemeName;
  mediaMap: Record<string, MediaEntry>;
  playheadTime: number;
  selectedWord?: ActiveWordAnchor | null;
  onChange: (nextValue: unknown) => void;
  onLinkWord?: (word: ActiveWordAnchor) => void;
}

export const FieldEditor: React.FC<FieldEditorProps> = ({
  field,
  value,
  theme,
  mediaMap,
  playheadTime,
  selectedWord,
  onChange,
  onLinkWord,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [showAllColors, setShowAllColors] = useState(false);

  const effectiveValue = value !== undefined ? value : field.defaultValue;
  const fieldId = `prop-${field.name}`;

  const renderControl = () => {
    switch (field.widget) {
      case 'text-kashida': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const handleInsertKashida = () => {
          const cursor = inputRef.current?.selectionStart ?? undefined;
          const { value: next, nextCursor } = insertKashida(strVal, cursor);
          onChange(next);
          window.requestAnimationFrame(() => {
            inputRef.current?.focus();
            inputRef.current?.setSelectionRange(nextCursor, nextCursor);
          });
        };
        return (
          <div className="ed-kashida-row">
            <input
              ref={inputRef}
              id={fieldId}
              type="text"
              className="ed-input"
              value={strVal}
              placeholder={field.labelAr}
              onChange={(e) => onChange(e.target.value)}
            />
            <button
              type="button"
              className="ed-btn ed-btn-kashida"
              title="إضافة كشيدة (تطويل الحرف ـ)"
              aria-label={`إضافة كشيدة لـ ${field.labelAr}`}
              onClick={handleInsertKashida}
            >
              ـ كشيدة
            </button>
          </div>
        );
      }

      case 'text': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        return (
          <input
            id={fieldId}
            type="text"
            className="ed-input"
            value={strVal}
            placeholder={field.labelAr}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      }

      case 'textarea': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        return (
          <textarea
            id={fieldId}
            className="ed-textarea"
            rows={3}
            value={strVal}
            placeholder={field.labelAr}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      }

      case 'number':
      case 'slider': {
        const numVal = typeof effectiveValue === 'number' ? effectiveValue : '';
        return (
          <div className="ed-number-row">
            <input
              id={fieldId}
              type="number"
              className="ed-input ed-input-num"
              value={numVal}
              min={field.min}
              max={field.max}
              step={field.step ?? 1}
              onChange={(e) => {
                if (e.target.value === '') {
                  onChange(undefined);
                } else {
                  const parsed = Number(e.target.value);
                  if (!Number.isNaN(parsed)) onChange(parsed);
                }
              }}
            />
            {field.unit && <span className="ed-unit">{field.unit}</span>}
          </div>
        );
      }

      case 'time': {
        const numVal = typeof effectiveValue === 'number' ? effectiveValue : '';
        const handleLinkWord = () => {
          if (selectedWord) {
            onChange(Number(selectedWord.start.toFixed(2)));
            onLinkWord?.(selectedWord);
          } else {
            onChange(Number(Math.max(0, playheadTime).toFixed(2)));
          }
        };
        return (
          <div className="ed-time-row">
            <div className="ed-number-row">
              <input
                id={fieldId}
                type="number"
                className="ed-input ed-input-num"
                value={numVal}
                min={field.min ?? 0}
                max={field.max}
                step={field.step ?? 0.05}
                placeholder={field.defaultValue === null ? 'نهاية المشهد' : '0.00'}
                onChange={(e) => {
                  if (e.target.value === '') {
                    onChange(field.defaultValue === null ? null : undefined);
                  } else {
                    const parsed = Number(e.target.value);
                    if (!Number.isNaN(parsed)) onChange(parsed);
                  }
                }}
              />
              <span className="ed-unit">ث</span>
            </div>
            {field.supportsWordLink && (
              <button
                type="button"
                className="ed-btn ed-btn-subtle"
                title={
                  selectedWord
                    ? `ربط بالكلمة "${selectedWord.text}" (${selectedWord.start.toFixed(2)}ث)`
                    : `تعيين عند مؤشر التشغيل (${playheadTime.toFixed(2)}ث)`
                }
                onClick={handleLinkWord}
              >
                {selectedWord ? `ربط: ${selectedWord.text}` : 'اربط بالكلمة المحددة'}
              </button>
            )}
          </div>
        );
      }

      case 'boolean': {
        const boolVal = Boolean(effectiveValue);
        return (
          <label className="ed-checkbox-row" htmlFor={fieldId}>
            <input
              id={fieldId}
              type="checkbox"
              checked={boolVal}
              onChange={(e) => onChange(e.target.checked)}
            />
            <span>{boolVal ? 'مفعّل' : 'معطّل'}</span>
          </label>
        );
      }

      case 'select': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const options = field.options ?? [];
        return (
          <select
            id={fieldId}
            className="ed-select"
            value={strVal}
            onChange={(e) => onChange(e.target.value || undefined)}
          >
            {!field.required && <option value="">— افتراضي —</option>}
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.labelAr}
              </option>
            ))}
          </select>
        );
      }

      case 'color': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const suggestions = Array.from(new Set(field.suggestions ?? THEME_COLOR_TOKENS));
        const quickList = showAllColors
          ? suggestions
          : suggestions.filter(
              (tok) =>
                (QUICK_COLOR_TOKENS as readonly string[]).includes(tok) ||
                tok === 'gold' ||
                tok === 'pink' ||
                tok === 'mint',
            );
        const swatchHex = resolveSwatchColor(strVal || undefined, theme);

        return (
          <div className="ed-color-widget">
            <div className="ed-color-top">
              <span
                className="ed-color-preview"
                style={{ background: swatchHex }}
                title={strVal || 'بدون لون'}
              />
              <select
                id={fieldId}
                aria-label={field.labelAr}
                className="ed-select"
                value={suggestions.includes(strVal) ? strVal : ''}
                onChange={(e) => onChange(e.target.value || undefined)}
              >
                <option value="">— اختر رمز لون من الهوية —</option>
                {suggestions.map((tok) => (
                  <option key={tok} value={tok}>
                    {tok}
                  </option>
                ))}
              </select>
            </div>

            <div className="ed-swatches" role="list" aria-label={`ألوان الهوية لـ ${field.labelAr}`}>
              {quickList.map((tok) => {
                const bg = resolveSwatchColor(tok, theme);
                const active = strVal === tok;
                return (
                  <button
                    key={tok}
                    type="button"
                    className={`ed-swatch ${active ? 'is-active' : ''}`}
                    style={{ background: bg }}
                    title={tok}
                    aria-label={tok}
                    onClick={() => onChange(tok)}
                  />
                );
              })}
              <button
                type="button"
                className="ed-btn-link"
                onClick={() => setShowAllColors((prev) => !prev)}
              >
                {showAllColors ? 'أقل' : `+${suggestions.length}`}
              </button>
            </div>

            {field.allowCustom && (
              <input
                type="text"
                className="ed-input ed-input-sm"
                dir="ltr"
                placeholder="رمز هوية أو لون CSS (مثل #f8b425)"
                value={strVal}
                onChange={(e) => onChange(e.target.value || undefined)}
              />
            )}
          </div>
        );
      }

      case 'font-role': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const roles = field.suggestions ?? FONT_ROLES;
        return (
          <div className="ed-stack-xs">
            <select
              id={fieldId}
              className="ed-select"
              value={roles.includes(strVal) ? strVal : ''}
              onChange={(e) => onChange(e.target.value || undefined)}
            >
              <option value="">— افتراضي —</option>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {FONT_ROLE_LABELS_AR[r] ?? r}
                </option>
              ))}
            </select>
            {field.allowCustom && (
              <input
                type="text"
                className="ed-input ed-input-sm"
                dir="ltr"
                placeholder="أو اسم خط مخصص"
                value={strVal}
                onChange={(e) => onChange(e.target.value || undefined)}
              />
            )}
          </div>
        );
      }

      case 'media': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const mediaKeys = Object.keys(mediaMap);
        return (
          <div className="ed-stack-xs">
            <select
              id={fieldId}
              className="ed-select"
              value={mediaKeys.includes(strVal) ? strVal : ''}
              onChange={(e) => onChange(e.target.value || undefined)}
            >
              <option value="">— اختر من مكتبة الوسائط —</option>
              {mediaKeys.map((key) => {
                const entry = mediaMap[key];
                return (
                  <option key={key} value={key}>
                    {entry?.label ? `${key} — ${entry.label}` : `${key} (${entry?.src ?? ''})`}
                  </option>
                );
              })}
            </select>
            <input
              type="text"
              className="ed-input ed-input-sm"
              dir="ltr"
              placeholder="معرّف وسيط أو مسار ملف"
              value={strVal}
              onChange={(e) => onChange(e.target.value || undefined)}
            />
          </div>
        );
      }

      case 'ease': {
        const strVal = typeof effectiveValue === 'string' ? effectiveValue : '';
        const eases = field.suggestions ?? COMMON_EASES;
        return (
          <select
            id={fieldId}
            className="ed-select"
            dir="ltr"
            value={eases.includes(strVal) ? strVal : ''}
            onChange={(e) => onChange(e.target.value || undefined)}
          >
            <option value="">— افتراضي —</option>
            {eases.map((ease) => (
              <option key={ease} value={ease}>
                {ease}
              </option>
            ))}
          </select>
        );
      }

      case 'box': {
        const box = Array.isArray(effectiveValue) && effectiveValue.length === 4
          ? (effectiveValue as [number, number, number, number])
          : [0, 0, 400, 200];
        const labels = ['X', 'Y', 'W', 'H'] as const;
        return (
          <div className="ed-grid-4">
            {labels.map((lbl, idx) => (
              <label key={lbl} className="ed-mini-field">
                <span>{lbl}</span>
                <input
                  type="number"
                  className="ed-input ed-input-sm"
                  value={box[idx]}
                  onChange={(e) => {
                    const next = [...box] as [number, number, number, number];
                    next[idx] = Number(e.target.value) || 0;
                    onChange(next);
                  }}
                />
              </label>
            ))}
          </div>
        );
      }

      case 'point': {
        const pt = Array.isArray(effectiveValue) && effectiveValue.length === 2
          ? (effectiveValue as [number, number])
          : [0, 0];
        return (
          <div className="ed-grid-2">
            {(['X', 'Y'] as const).map((lbl, idx) => (
              <label key={lbl} className="ed-mini-field">
                <span>{lbl}</span>
                <input
                  type="number"
                  className="ed-input ed-input-sm"
                  value={pt[idx]}
                  onChange={(e) => {
                    const next = [...pt] as [number, number];
                    next[idx] = Number(e.target.value) || 0;
                    onChange(next);
                  }}
                />
              </label>
            ))}
          </div>
        );
      }

      case 'points': {
        const pts = Array.isArray(effectiveValue) ? (effectiveValue as [number, number][]) : [];
        return (
          <div className="ed-collection">
            {pts.map((pt, idx) => (
              <div key={idx} className="ed-collection-row">
                <span className="ed-badge-idx">#{idx + 1}</span>
                <input
                  type="number"
                  className="ed-input ed-input-sm"
                  aria-label={`نقطة ${idx + 1} X`}
                  value={pt[0] ?? 0}
                  onChange={(e) => {
                    const next = pts.map((p, i) =>
                      i === idx ? [Number(e.target.value) || 0, p[1] ?? 0] : p,
                    );
                    onChange(next);
                  }}
                />
                <input
                  type="number"
                  className="ed-input ed-input-sm"
                  aria-label={`نقطة ${idx + 1} Y`}
                  value={pt[1] ?? 0}
                  onChange={(e) => {
                    const next = pts.map((p, i) =>
                      i === idx ? [p[0] ?? 0, Number(e.target.value) || 0] : p,
                    );
                    onChange(next);
                  }}
                />
                <button
                  type="button"
                  className="ed-btn-icon"
                  title="حذف النقطة"
                  onClick={() => onChange(pts.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              onClick={() => onChange([...pts, [540, 1200]])}
            >
              + إضافة نقطة
            </button>
          </div>
        );
      }

      case 'object': {
        const objVal =
          effectiveValue && typeof effectiveValue === 'object' && !Array.isArray(effectiveValue)
            ? (effectiveValue as Record<string, unknown>)
            : {};
        const subFields = field.itemFields ?? [];
        return (
          <div className="ed-nested-box">
            {subFields.map((sub) => (
              <FieldEditor
                key={sub.name}
                field={sub}
                value={objVal[sub.name]}
                theme={theme}
                mediaMap={mediaMap}
                playheadTime={playheadTime}
                selectedWord={selectedWord}
                onChange={(nextSubVal) => {
                  const nextObj = { ...objVal };
                  if (nextSubVal === undefined) {
                    delete nextObj[sub.name];
                  } else {
                    nextObj[sub.name] = nextSubVal;
                  }
                  onChange(nextObj);
                }}
              />
            ))}
          </div>
        );
      }

      case 'array': {
        const arrVal = Array.isArray(effectiveValue) ? effectiveValue : [];
        const subFields = field.itemFields;
        return (
          <div className="ed-collection">
            {arrVal.map((entry, idx) => (
              <div key={idx} className="ed-array-item">
                <div className="ed-array-item-head">
                  <span className="ed-badge-idx">#{idx + 1}</span>
                  <button
                    type="button"
                    className="ed-btn-icon"
                    title="حذف"
                    onClick={() => onChange(arrVal.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
                {subFields && subFields.length > 0 ? (
                  <div className="ed-nested-fields">
                    {subFields.map((sub) => {
                      const entryObj =
                        entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
                      return (
                        <FieldEditor
                          key={sub.name}
                          field={sub}
                          value={entryObj[sub.name]}
                          theme={theme}
                          mediaMap={mediaMap}
                          playheadTime={playheadTime}
                          selectedWord={selectedWord}
                          onChange={(nextSubVal) => {
                            const updatedEntry = { ...entryObj };
                            if (nextSubVal === undefined) {
                              delete updatedEntry[sub.name];
                            } else {
                              updatedEntry[sub.name] = nextSubVal;
                            }
                            const nextArr = arrVal.map((it, i) => (i === idx ? updatedEntry : it));
                            onChange(nextArr);
                          }}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type="text"
                    className="ed-input ed-input-sm"
                    value={String(entry ?? '')}
                    onChange={(e) => {
                      const nextArr = arrVal.map((it, i) => (i === idx ? e.target.value : it));
                      onChange(nextArr);
                    }}
                  />
                )}
              </div>
            ))}
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              onClick={() => {
                const newEntry = subFields
                  ? createDefaultFromFields(subFields, playheadTime)
                  : 'عنصر جديد';
                onChange([...arrVal, newEntry]);
              }}
            >
              + إضافة إلى {field.labelAr}
            </button>
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="ed-field" data-field={field.name} data-widget={field.widget}>
      <label className="ed-field-label" htmlFor={fieldId}>
        <span>{field.labelAr}</span>
        {field.required && <span className="ed-req">*</span>}
      </label>
      {renderControl()}
      {field.descriptionAr && <p className="ed-field-hint">{field.descriptionAr}</p>}
    </div>
  );
};
