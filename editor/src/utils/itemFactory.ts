import {
  COMPONENT_REGISTRY,
  type ComponentType,
  type ContentItem,
  type FieldMeta,
  type VideoContent,
} from '@video-editor/schema';

/** Arabic Tatweel (Kashida) character U+0640. */
export const KASHIDA_CHAR = '\u0640';

/**
 * Inserts a Kashida character into Arabic text at the given cursor index (or near the end of the text).
 */
export function insertKashida(text: string, cursorPos?: number): { value: string; nextCursor: number } {
  if (!text) {
    return { value: KASHIDA_CHAR, nextCursor: 1 };
  }
  const pos =
    typeof cursorPos === 'number' && cursorPos >= 0 && cursorPos <= text.length
      ? cursorPos
      : Math.max(1, text.length - 1);
  const value = text.slice(0, pos) + KASHIDA_CHAR + text.slice(pos);
  return { value, nextCursor: pos + 1 };
}

/** Generate a unique stable item ID not currently used anywhere in the document. */
export function createUniqueItemId(content: VideoContent, sceneIdx: number, type: ComponentType): string {
  const existing = new Set<string>();
  for (const scene of content.scenes) {
    for (const item of scene.items ?? []) {
      if (item.id) existing.add(item.id);
    }
  }
  let counter = (content.scenes[sceneIdx]?.items?.length ?? 0) + 1;
  let candidate = `${type}_${sceneIdx}_${counter}`;
  while (existing.has(candidate)) {
    counter += 1;
    candidate = `${type}_${sceneIdx}_${counter}`;
  }
  return candidate;
}

/** Build a valid default object for a nested array/object entry from its FieldMeta definitions. */
export function createDefaultFromFields(fields: readonly FieldMeta[], fallbackAt = 0): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.defaultValue !== undefined) {
      obj[f.name] = Array.isArray(f.defaultValue) ? [...f.defaultValue] : f.defaultValue;
    } else if (f.required) {
      if (f.widget === 'text' || f.widget === 'text-kashida' || f.widget === 'textarea') {
        obj[f.name] = 'نص جديد';
      } else if (f.widget === 'time') {
        obj[f.name] = Number(fallbackAt.toFixed(2));
      } else if (f.widget === 'number' || f.widget === 'slider') {
        obj[f.name] = f.min ?? 0;
      } else if (f.widget === 'boolean') {
        obj[f.name] = false;
      } else if (f.widget === 'media') {
        obj[f.name] = 'sample.png';
      } else if (f.widget === 'select' && f.options?.[0]) {
        obj[f.name] = f.options[0].value;
      }
    }
  }
  return obj;
}

/**
 * Creates a schema-valid new item for any of the 22 registered components,
 * ready to be inserted via JSON Patch at the given timestamp.
 */
export function createDefaultItem(
  type: ComponentType,
  at: number,
  id: string,
  firstMediaKey?: string,
): ContentItem {
  const meta = COMPONENT_REGISTRY[type];
  const roundedAt = Number(Math.max(0, at).toFixed(2));
  const base: Record<string, unknown> = {
    id,
    type,
    at: roundedAt,
    ...structuredClone(meta.defaults),
  };

  // Fill required content fields so the new item immediately passes Zod validation
  for (const f of meta.fields) {
    if (f.name === 'at' || f.name === 'out' || base[f.name] !== undefined) continue;
    if (!f.required) continue;

    switch (f.widget) {
      case 'text':
      case 'text-kashida':
      case 'textarea':
        base[f.name] = meta.labelAr;
        break;
      case 'media':
        base[f.name] = firstMediaKey ?? 'placeholder.png';
        break;
      case 'time':
        base[f.name] = Number((roundedAt + 1.5).toFixed(2));
        break;
      case 'array':
        if (f.itemFields) {
          base[f.name] = [createDefaultFromFields(f.itemFields, roundedAt)];
        } else {
          base[f.name] = ['عنصر جديد'];
        }
        break;
      case 'points':
        base[f.name] = [
          [240, 1200],
          [840, 1200],
        ];
        break;
      case 'box':
        base[f.name] = [140, 1100, 800, 260];
        break;
      case 'point':
        base[f.name] = [540, 1200];
        break;
      case 'number':
      case 'slider':
        base[f.name] = f.defaultValue ?? f.min ?? 0;
        break;
      default:
        break;
    }
  }

  // Component-specific valid defaults for complex shapes
  if (type === 'tagPair') {
    base.right = { text: 'اليمين' };
    base.left = { text: 'اليسار' };
  } else if (type === 'wordFade') {
    base.text = 'كلمات متتالية';
  } else if (type === 'shatter') {
    base.text = 'نص متشظٍّ';
    base.breakAt = Number((roundedAt + 1.2).toFixed(2));
  }

  return base as ContentItem;
}

/** Format seconds into mm:ss.cc */
export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}
