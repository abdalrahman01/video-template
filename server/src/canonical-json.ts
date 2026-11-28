/**
 * Canonical JSON serialization for `content/<clip>.json`.
 * Keeps key ordering deterministic and human-readable so Git diffs
 * remain minimal and Copilot can read/edit files cleanly.
 */

const ROOT_KEY_ORDER = ['$schema', 'version', 'meta', 'brand', 'media', 'scenes'] as const;
const META_KEY_ORDER = [
  'title',
  'theme',
  'fps',
  'duration',
  'aspectRatio',
  'aspect',
  'width',
  'height',
  'gallery',
] as const;
const BRAND_KEY_ORDER = ['cardTitle', 'cardSubtitle', 'badgeTitle', 'badgeSub', 'cardLogo'] as const;
const MEDIA_ENTRY_KEY_ORDER = ['src', 'audio', 'audioOffset', 'label'] as const;
const SCENE_KEY_ORDER = [
  'id',
  'layout',
  'from',
  'to',
  'intro',
  'badge',
  'transitionIn',
  'footage',
  'mediaBox',
  'assembly',
  'items',
] as const;
const ITEM_KEY_ORDER = ['id', 'type', 'at', 'out', 'dur', 'layer', 'wordRef'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function orderObjectKeys(
  obj: Record<string, unknown>,
  preferredOrder: readonly string[],
  transformChild?: (key: string, value: unknown) => unknown,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const keys = Object.keys(obj);
  const preferredSet = new Set(preferredOrder);

  for (const key of preferredOrder) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      result[key] = transformChild ? transformChild(key, obj[key]) : canonicalizeGeneric(obj[key]);
    }
  }

  const remaining = keys.filter((k) => !preferredSet.has(k)).sort();
  for (const key of remaining) {
    if (obj[key] !== undefined) {
      result[key] = transformChild ? transformChild(key, obj[key]) : canonicalizeGeneric(obj[key]);
    }
  }

  return result;
}

function canonicalizeGeneric(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeGeneric(item));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  return orderObjectKeys(value, []);
}

function canonicalizeItem(value: unknown): unknown {
  if (!isPlainObject(value)) return canonicalizeGeneric(value);
  return orderObjectKeys(value, ITEM_KEY_ORDER);
}

function canonicalizeScene(value: unknown): unknown {
  if (!isPlainObject(value)) return canonicalizeGeneric(value);
  return orderObjectKeys(value, SCENE_KEY_ORDER, (key, child) => {
    if (key === 'items' && Array.isArray(child)) {
      return child.map((item) => canonicalizeItem(item));
    }
    return canonicalizeGeneric(child);
  });
}

function canonicalizeMediaMap(value: unknown): unknown {
  if (!isPlainObject(value)) return canonicalizeGeneric(value);
  return orderObjectKeys(value, [], (_key, child) => {
    if (isPlainObject(child)) {
      return orderObjectKeys(child, MEDIA_ENTRY_KEY_ORDER);
    }
    return canonicalizeGeneric(child);
  });
}

export function canonicalizeContent<T>(doc: T): T {
  if (!isPlainObject(doc)) {
    return canonicalizeGeneric(doc) as T;
  }
  return orderObjectKeys(doc, ROOT_KEY_ORDER, (key, child) => {
    if (key === 'meta' && isPlainObject(child)) {
      return orderObjectKeys(child, META_KEY_ORDER);
    }
    if (key === 'brand' && isPlainObject(child)) {
      return orderObjectKeys(child, BRAND_KEY_ORDER);
    }
    if (key === 'media') {
      return canonicalizeMediaMap(child);
    }
    if (key === 'scenes' && Array.isArray(child)) {
      return child.map((scene) => canonicalizeScene(scene));
    }
    return canonicalizeGeneric(child);
  }) as T;
}

export function serializeCanonicalJson(doc: unknown): string {
  return JSON.stringify(canonicalizeContent(doc), null, 2) + '\n';
}
