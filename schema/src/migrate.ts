import { ContentSchema, SCHEMA_VERSION, type VideoContent } from './content.js';
import { STAGE_SIZES, type AspectRatio } from './tokens.js';

export interface MigrationOptions {
  /** Generate deterministic stable IDs for scenes and items that do not have one yet. Default: true. */
  readonly ensureStableIds?: boolean;
  /** Default aspect ratio when missing from legacy files. Default: '9:16'. */
  readonly defaultAspectRatio?: AspectRatio;
}

export interface MigrationResult {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly migrated: boolean;
  readonly appliedSteps: readonly string[];
  readonly content: VideoContent;
}

type RawRecord = Record<string, unknown>;

function isPlainObject(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep-clone plain JSON data so migration never mutates the caller's input. */
function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeUniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base}_${suffix}`;
  used.add(unique);
  return unique;
}

/**
 * Migration step v0 (legacy unversioned content JSON) -> v1:
 * - Sets `version: 1`
 * - Ensures `meta.theme` ('sham-riyada'), `meta.fps` (30), `meta.aspectRatio` ('9:16'),
 *   and matching `meta.width`/`meta.height` if omitted
 * - Assigns deterministic stable `id`s to scenes (`scene_1`, ...) and items (`scene_1_item_1`, ...)
 */
function migrateV0ToV1(doc: RawRecord, options: Required<MigrationOptions>): RawRecord {
  const next = cloneJson(doc);
  next.version = 1;

  if (isPlainObject(next.meta)) {
    const meta = next.meta;
    if (meta.theme === undefined) meta.theme = 'sham-riyada';
    if (meta.fps === undefined) meta.fps = 30;
    const ratio: AspectRatio =
      meta.aspectRatio === '16:9' || meta.aspectRatio === '9:16'
        ? meta.aspectRatio
        : options.defaultAspectRatio;
    meta.aspectRatio = ratio;
    if (meta.width === undefined) meta.width = STAGE_SIZES[ratio].width;
    if (meta.height === undefined) meta.height = STAGE_SIZES[ratio].height;
  }

  if (options.ensureStableIds && Array.isArray(next.scenes)) {
    const usedSceneIds = new Set<string>();
    const usedItemIds = new Set<string>();

    for (const scene of next.scenes) {
      if (isPlainObject(scene) && typeof scene.id === 'string' && scene.id.length > 0) {
        usedSceneIds.add(scene.id);
      }
      if (isPlainObject(scene) && Array.isArray(scene.items)) {
        for (const item of scene.items) {
          if (isPlainObject(item) && typeof item.id === 'string' && item.id.length > 0) {
            usedItemIds.add(item.id);
          }
        }
      }
    }

    next.scenes = next.scenes.map((scene, sceneIdx) => {
      if (!isPlainObject(scene)) return scene;
      const sceneId =
        typeof scene.id === 'string' && scene.id.length > 0
          ? scene.id
          : makeUniqueId(`scene_${sceneIdx + 1}`, usedSceneIds);

      const updatedScene: RawRecord = { id: sceneId, ...scene };
      if (Array.isArray(scene.items)) {
        updatedScene.items = scene.items.map((item, itemIdx) => {
          if (!isPlainObject(item)) return item;
          const itemId =
            typeof item.id === 'string' && item.id.length > 0
              ? item.id
              : makeUniqueId(`${sceneId}_item_${itemIdx + 1}`, usedItemIds);
          return { id: itemId, ...item };
        });
      }
      return updatedScene;
    });
  }

  return next;
}

/**
 * Upgrade any legacy or older-version content JSON cleanly to SCHEMA_VERSION,
 * then validate it against ContentSchema.
 */
export function migrateContent(input: unknown, options: MigrationOptions = {}): MigrationResult {
  if (!isPlainObject(input)) {
    throw new Error('ملف المحتوى يجب أن يكون كائن JSON صالحاً');
  }

  const resolvedOptions: Required<MigrationOptions> = {
    ensureStableIds: options.ensureStableIds ?? true,
    defaultAspectRatio: options.defaultAspectRatio ?? '9:16',
  };

  const rawVersion = input.version;
  let fromVersion = 0;
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
      throw new Error(`قيمة حقل version غير صالحة: ${String(rawVersion)}`);
    }
    if (rawVersion > SCHEMA_VERSION) {
      throw new Error(
        `إصدار الملف (${rawVersion}) أحدث من الإصدار المدعوم حالياً (${SCHEMA_VERSION})`,
      );
    }
    fromVersion = rawVersion;
  }

  let current: RawRecord = cloneJson(input);
  let version = fromVersion;
  const appliedSteps: string[] = [];

  while (version < SCHEMA_VERSION) {
    if (version === 0) {
      current = migrateV0ToV1(current, resolvedOptions);
      appliedSteps.push('0->1');
      version = 1;
    } else {
      throw new Error(`لا يوجد مسار ترحيل من الإصدار ${version}`);
    }
  }

  const parsed = ContentSchema.parse(current);

  return {
    fromVersion,
    toVersion: SCHEMA_VERSION,
    migrated: appliedSteps.length > 0,
    appliedSteps,
    content: parsed,
  };
}
