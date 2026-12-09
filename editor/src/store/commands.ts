import type { ComponentType, ContentItem, FootageCut, Scene, VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import { createUniqueItemId } from '../utils/itemFactory.js';

export const CLIPBOARD_FORMAT = 'sham-riyada-items-v1' as const;
export const FOOTAGE_CLIPBOARD_FORMAT = 'sham-riyada-footage-v1' as const;

export interface ItemRef {
  readonly sceneIdx: number;
  readonly itemIdx: number;
  readonly itemId?: string;
}

export type ItemSelectionRef = ItemRef;

export interface FootageSelectionRef {
  readonly sceneIdx: number;
  readonly cutIdx: number;
}

export interface EditorCommand {
  readonly labelAr: string;
  readonly ops: JsonPatchOp[];
}

export interface ClipboardPayload {
  readonly format: typeof CLIPBOARD_FORMAT;
  readonly baselineAt: number;
  readonly items: ContentItem[];
}

export interface FootageClipboardEntry {
  readonly cut: FootageCut;
  readonly relAt: number;
}

export interface FootageClipboardPayload {
  readonly kind: 'footage';
  readonly format: typeof FOOTAGE_CLIPBOARD_FORMAT;
  readonly cuts: FootageClipboardEntry[];
}

const MIN_SCENE_SPLIT_MARGIN = 0.05;
const MIN_ITEM_DURATION = 0.1;
const DUPLICATE_TIME_OFFSET = 0.2;

function roundTime(value: number): number {
  return Number(Math.max(0, value).toFixed(3));
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** Return the global [from, to] bounds of a scene. */
export function getSceneBounds(doc: VideoContent, sceneIdx: number): { from: number; to: number } {
  const scene = doc.scenes[sceneIdx];
  if (!scene) {
    return { from: 0, to: doc.meta.duration };
  }
  const from = scene.from;
  const to = scene.to ?? doc.meta.duration;
  return { from, to: Math.max(from + MIN_ITEM_DURATION, to) };
}

/** Find the scene index containing a given global playhead timestamp. */
export function findSceneIndexAtTime(doc: VideoContent, time: number): number {
  if (doc.scenes.length === 0) return 0;
  for (let i = 0; i < doc.scenes.length; i++) {
    const { from, to } = getSceneBounds(doc, i);
    const isLast = i === doc.scenes.length - 1;
    if (time >= from && (isLast ? time <= to : time < to)) {
      return i;
    }
  }
  if (time < doc.scenes[0]!.from) return 0;
  return doc.scenes.length - 1;
}

/** Filter valid in-bounds item references and remove duplicates. */
export function dedupeValidItemRefs(doc: VideoContent, targets: readonly ItemRef[]): ItemRef[] {
  const seen = new Set<string>();
  const valid: ItemRef[] = [];

  for (const ref of targets) {
    const scene = doc.scenes[ref.sceneIdx];
    const item = scene?.items?.[ref.itemIdx];
    if (!item) continue;
    const key = `${ref.sceneIdx}:${ref.itemIdx}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({
      sceneIdx: ref.sceneIdx,
      itemIdx: ref.itemIdx,
      itemId: item.id ?? ref.itemId,
    });
  }

  return valid;
}

function collectExistingItemIds(doc: VideoContent): Set<string> {
  const ids = new Set<string>();
  for (const scene of doc.scenes) {
    for (const item of scene.items ?? []) {
      if (item.id) ids.add(item.id);
    }
  }
  return ids;
}

function allocateUniqueItemId(
  doc: VideoContent,
  usedIds: Set<string>,
  sceneIdx: number,
  type: ComponentType,
): string {
  let candidate = createUniqueItemId(doc, sceneIdx, type);
  if (!usedIds.has(candidate)) {
    usedIds.add(candidate);
    return candidate;
  }
  let suffix = 2;
  while (usedIds.has(`${candidate}_${suffix}`)) {
    suffix += 1;
  }
  candidate = `${candidate}_${suffix}`;
  usedIds.add(candidate);
  return candidate;
}

/** Generate a unique StableId-compliant scene ID not currently used anywhere in `doc`. */
export function createUniqueSceneId(doc: VideoContent, sceneIdx: number): string {
  const existing = new Set<string>();
  for (const scene of doc.scenes) {
    if (scene.id) existing.add(scene.id);
  }
  const baseId = doc.scenes[sceneIdx]?.id ?? `scene_${sceneIdx + 1}`;
  let counter = 2;
  let candidate = `${baseId}_split_${counter}`;
  while (existing.has(candidate)) {
    counter += 1;
    candidate = `${baseId}_split_${counter}`;
  }
  return candidate;
}

/** Wrap arbitrary RFC 6902 patch operations into a named EditorCommand. */
export function createPatchCommand(labelAr: string, ops: readonly JsonPatchOp[]): EditorCommand {
  return {
    labelAr,
    ops: ops.map((op) => structuredClone(op)),
  };
}

/**
 * Duplicate one or more items in-place within their scenes, assigning fresh unique IDs
 * and applying a slight time offset (+0.2s clamped to scene bounds).
 */
export function createDuplicateItemsCommand(
  doc: VideoContent,
  targets: readonly ItemRef[],
): EditorCommand {
  const valid = dedupeValidItemRefs(doc, targets).sort((a, b) =>
    a.sceneIdx !== b.sceneIdx ? a.sceneIdx - b.sceneIdx : a.itemIdx - b.itemIdx,
  );
  const labelAr = valid.length > 1 ? `تكرار ${valid.length} عناصر` : 'تكرار عنصر';
  if (valid.length === 0) {
    return { labelAr, ops: [] };
  }

  const ops: JsonPatchOp[] = [];
  const usedIds = collectExistingItemIds(doc);
  const initializedScenes = new Set<number>();

  for (const ref of valid) {
    const scene = doc.scenes[ref.sceneIdx]!;
    const item = scene.items![ref.itemIdx]!;
    const { from, to } = getSceneBounds(doc, ref.sceneIdx);

    if (!scene.items && !initializedScenes.has(ref.sceneIdx)) {
      ops.push({ op: 'add', path: `/scenes/${ref.sceneIdx}/items`, value: [] });
      initializedScenes.add(ref.sceneIdx);
    }

    const cloned = structuredClone(item) as ContentItem;
    cloned.id = allocateUniqueItemId(doc, usedIds, ref.sceneIdx, item.type);

    const maxStart = Math.max(from, to - MIN_ITEM_DURATION);
    const nextAt = roundTime(clamp(item.at + DUPLICATE_TIME_OFFSET, from, maxStart));
    cloned.at = nextAt;

    if (typeof item.out === 'number') {
      const origDur = Math.max(MIN_ITEM_DURATION, item.out - item.at);
      cloned.out = roundTime(Math.min(to, nextAt + origDur));
    }

    ops.push({
      op: 'add',
      path: `/scenes/${ref.sceneIdx}/items/-`,
      value: cloned,
    });
  }

  return { labelAr, ops };
}

/**
 * Delete one or more items cleanly, removing in descending index order
 * so earlier array removals never shift subsequent indices.
 */
export function createDeleteItemsCommand(
  doc: VideoContent,
  targets: readonly ItemRef[],
  customLabelAr?: string,
): EditorCommand {
  const valid = dedupeValidItemRefs(doc, targets).sort((a, b) =>
    a.sceneIdx !== b.sceneIdx ? b.sceneIdx - a.sceneIdx : b.itemIdx - a.itemIdx,
  );
  const labelAr =
    customLabelAr ?? (valid.length > 1 ? `حذف ${valid.length} عناصر` : 'حذف عنصر');

  const ops: JsonPatchOp[] = valid.map((ref) => ({
    op: 'remove',
    path: `/scenes/${ref.sceneIdx}/items/${ref.itemIdx}`,
  }));

  return { labelAr, ops };
}

/**
 * Move one or more items from their current scene(s) into `destSceneIdx`,
 * clamping `at`/`out` to the destination scene bounds.
 */
export function createMoveItemsToSceneCommand(
  doc: VideoContent,
  targets: readonly ItemRef[],
  destSceneIdx: number,
): EditorCommand {
  const destScene = doc.scenes[destSceneIdx];
  const valid = dedupeValidItemRefs(doc, targets).filter((ref) => ref.sceneIdx !== destSceneIdx);
  const labelAr =
    valid.length > 1 ? `نقل ${valid.length} عناصر إلى مشهد` : 'نقل عنصر إلى مشهد';

  if (!destScene || valid.length === 0) {
    return { labelAr, ops: [] };
  }

  const { from: destFrom, to: destTo } = getSceneBounds(doc, destSceneIdx);

  // Preserve original visual order when adding to destination
  const ascending = [...valid].sort((a, b) =>
    a.sceneIdx !== b.sceneIdx ? a.sceneIdx - b.sceneIdx : a.itemIdx - b.itemIdx,
  );
  const itemsToMove: ContentItem[] = ascending.map((ref) => {
    const srcItem = doc.scenes[ref.sceneIdx]!.items![ref.itemIdx]!;
    const cloned = structuredClone(srcItem) as ContentItem;
    const maxStart = Math.max(destFrom, destTo - MIN_ITEM_DURATION);
    const nextAt = roundTime(clamp(srcItem.at, destFrom, maxStart));
    cloned.at = nextAt;
    if (typeof srcItem.out === 'number') {
      const origDur = Math.max(MIN_ITEM_DURATION, srcItem.out - srcItem.at);
      cloned.out = roundTime(Math.min(destTo, nextAt + origDur));
    }
    return cloned;
  });

  const ops: JsonPatchOp[] = [];

  // Remove from source scenes in descending index order
  const descending = [...valid].sort((a, b) =>
    a.sceneIdx !== b.sceneIdx ? b.sceneIdx - a.sceneIdx : b.itemIdx - a.itemIdx,
  );
  for (const ref of descending) {
    ops.push({
      op: 'remove',
      path: `/scenes/${ref.sceneIdx}/items/${ref.itemIdx}`,
    });
  }

  // Ensure destination items array exists
  if (!destScene.items) {
    ops.push({
      op: 'add',
      path: `/scenes/${destSceneIdx}/items`,
      value: [],
    });
  }

  // Append moved items into destination scene
  for (const moved of itemsToMove) {
    ops.push({
      op: 'add',
      path: `/scenes/${destSceneIdx}/items/-`,
      value: moved,
    });
  }

  return { labelAr, ops };
}

/**
 * Split a scene at global `splitTime` into two contiguous scenes, preserving total duration,
 * generating a unique scene ID for the new second scene, and distributing items cleanly.
 */
export function createSplitSceneCommand(
  doc: VideoContent,
  sceneIdx: number,
  splitTime: number,
): EditorCommand {
  const labelAr = 'تقسيم مشهد';
  const scene = doc.scenes[sceneIdx];
  if (!scene) {
    return { labelAr, ops: [] };
  }

  const { from: sceneFrom, to: sceneTo } = getSceneBounds(doc, sceneIdx);
  const roundedSplit = roundTime(splitTime);

  if (
    !Number.isFinite(splitTime) ||
    roundedSplit <= sceneFrom + MIN_SCENE_SPLIT_MARGIN ||
    roundedSplit >= sceneTo - MIN_SCENE_SPLIT_MARGIN
  ) {
    return { labelAr, ops: [] };
  }

  const firstScene = structuredClone(scene) as Scene;
  const secondScene = structuredClone(scene) as Scene;

  firstScene.from = sceneFrom;
  firstScene.to = roundedSplit;

  secondScene.id = createUniqueSceneId(doc, sceneIdx);
  secondScene.from = roundedSplit;
  if (scene.to !== undefined) {
    secondScene.to = scene.to;
  } else {
    delete secondScene.to;
  }
  // Only the first part keeps intro if it had one
  if (secondScene.intro !== undefined) {
    delete secondScene.intro;
  }

  // Distribute items cleanly across the two scenes
  const firstItems: ContentItem[] = [];
  const secondItems: ContentItem[] = [];
  for (const rawItem of scene.items ?? []) {
    const item = structuredClone(rawItem) as ContentItem;
    if (item.at < roundedSplit) {
      if (typeof item.out === 'number' && item.out > roundedSplit) {
        item.out = roundedSplit;
      }
      firstItems.push(item);
    } else {
      const clampedAt = roundTime(clamp(item.at, roundedSplit, Math.max(roundedSplit, sceneTo - MIN_ITEM_DURATION)));
      item.at = clampedAt;
      if (typeof item.out === 'number') {
        item.out = roundTime(clamp(item.out, clampedAt + MIN_ITEM_DURATION, sceneTo));
      }
      secondItems.push(item);
    }
  }
  firstScene.items = firstItems;
  secondScene.items = secondItems;

  // Partition mediaBox keyframes if present
  if (scene.mediaBox) {
    const firstBox = scene.mediaBox.filter((k) => k.at < roundedSplit);
    const secondBox = scene.mediaBox.filter((k) => k.at >= roundedSplit);
    if (firstBox.length > 0) {
      firstScene.mediaBox = structuredClone(firstBox);
    } else {
      delete firstScene.mediaBox;
    }
    if (secondBox.length > 0) {
      secondScene.mediaBox = structuredClone(secondBox);
    } else {
      delete secondScene.mediaBox;
    }
  }

  // Partition assembly keyframes if present
  if (scene.assembly) {
    const firstAsm = scene.assembly.filter((k) => k.at < roundedSplit);
    const secondAsm = scene.assembly.filter((k) => k.at >= roundedSplit);
    if (firstAsm.length > 0) {
      firstScene.assembly = structuredClone(firstAsm);
    } else {
      delete firstScene.assembly;
    }
    if (secondAsm.length > 0) {
      secondScene.assembly = structuredClone(secondAsm);
    } else {
      delete secondScene.assembly;
    }
  }

  // Partition footage cuts if array
  if (Array.isArray(scene.footage)) {
    const firstCuts = scene.footage.filter((c) => (c.at ?? sceneFrom) < roundedSplit);
    const secondCuts = scene.footage.filter((c) => (c.at ?? sceneFrom) >= roundedSplit);
    if (firstCuts.length > 0) {
      firstScene.footage = structuredClone(firstCuts);
    } else {
      delete firstScene.footage;
    }
    if (secondCuts.length > 0) {
      secondScene.footage = structuredClone(secondCuts);
    } else if (firstCuts.length > 0) {
      const carryCut = structuredClone(firstCuts[firstCuts.length - 1]!);
      carryCut.at = roundedSplit;
      secondScene.footage = [carryCut];
    } else {
      delete secondScene.footage;
    }
  }

  return {
    labelAr,
    ops: [
      { op: 'replace', path: `/scenes/${sceneIdx}`, value: firstScene },
      { op: 'add', path: `/scenes/${sceneIdx + 1}`, value: secondScene },
    ],
  };
}

/**
 * Serialize one or more items into a structured JSON clipboard payload
 * containing cloned items, baseline `minAt`, and format marker `sham-riyada-items-v1`.
 */
export function serializeItemsForClipboard(
  doc: VideoContent,
  targets: readonly ItemRef[],
): string | null {
  const valid = dedupeValidItemRefs(doc, targets).sort((a, b) =>
    a.sceneIdx !== b.sceneIdx ? a.sceneIdx - b.sceneIdx : a.itemIdx - b.itemIdx,
  );
  if (valid.length === 0) return null;

  const items: ContentItem[] = valid.map((ref) =>
    structuredClone(doc.scenes[ref.sceneIdx]!.items![ref.itemIdx]!),
  );
  const baselineAt = Math.min(...items.map((item) => item.at));

  const payload: ClipboardPayload = {
    format: CLIPBOARD_FORMAT,
    baselineAt,
    items,
  };

  return JSON.stringify(payload);
}

/** Parse and validate a clipboard JSON string produced by `serializeItemsForClipboard`. */
export function parseClipboardPayload(jsonText: string | null | undefined): ClipboardPayload | null {
  if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (record.format !== CLIPBOARD_FORMAT) {
    return null;
  }
  if (typeof record.baselineAt !== 'number' || !Number.isFinite(record.baselineAt)) {
    return null;
  }
  if (!Array.isArray(record.items) || record.items.length === 0) {
    return null;
  }

  for (const item of record.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const itemRec = item as Record<string, unknown>;
    if (typeof itemRec.type !== 'string' || itemRec.type.length === 0) return null;
    if (typeof itemRec.at !== 'number' || !Number.isFinite(itemRec.at)) return null;
  }

  return {
    format: CLIPBOARD_FORMAT,
    baselineAt: record.baselineAt,
    items: structuredClone(record.items) as ContentItem[],
  };
}

/**
 * Paste items from a validated `ClipboardPayload` into the scene containing `playheadTime`
 * (or `preferredSceneIdx`), shifting every item's `at`/`out` relative to `playheadTime`
 * while preserving relative spacing and assigning fresh unique IDs.
 */
export function createPasteItemsCommand(
  doc: VideoContent,
  payload: ClipboardPayload,
  playheadTime: number,
  preferredSceneIdx?: number,
): EditorCommand {
  const labelAr = payload.items.length > 1 ? `لصق ${payload.items.length} عناصر` : 'لصق عنصر';
  if (doc.scenes.length === 0 || payload.items.length === 0) {
    return { labelAr, ops: [] };
  }

  const destSceneIdx =
    preferredSceneIdx !== undefined && doc.scenes[preferredSceneIdx]
      ? preferredSceneIdx
      : findSceneIndexAtTime(doc, playheadTime);

  const destScene = doc.scenes[destSceneIdx]!;
  const { from, to } = getSceneBounds(doc, destSceneIdx);
  const delta = playheadTime - payload.baselineAt;
  const usedIds = collectExistingItemIds(doc);
  const ops: JsonPatchOp[] = [];

  if (!destScene.items) {
    ops.push({ op: 'add', path: `/scenes/${destSceneIdx}/items`, value: [] });
  }

  for (const srcItem of payload.items) {
    const cloned = structuredClone(srcItem) as ContentItem;
    cloned.id = allocateUniqueItemId(doc, usedIds, destSceneIdx, srcItem.type);

    const maxStart = Math.max(from, to - MIN_ITEM_DURATION);
    const nextAt = roundTime(clamp(srcItem.at + delta, from, maxStart));
    cloned.at = nextAt;

    if (typeof srcItem.out === 'number') {
      const origDur = Math.max(MIN_ITEM_DURATION, srcItem.out - srcItem.at);
      cloned.out = roundTime(Math.min(to, nextAt + origDur));
    }

    ops.push({
      op: 'add',
      path: `/scenes/${destSceneIdx}/items/-`,
      value: cloned,
    });
  }

  return { labelAr, ops };
}

/** Return the list of FootageCut entries for a scene (normalizing single object vs array). */
function getSceneFootageList(scene: Scene | undefined): FootageCut[] {
  if (!scene?.footage) return [];
  return Array.isArray(scene.footage) ? scene.footage : [scene.footage];
}

/** Filter valid in-bounds footage references and remove duplicates. */
export function dedupeValidFootageRefs(
  doc: VideoContent,
  targets: readonly FootageSelectionRef[],
): FootageSelectionRef[] {
  const seen = new Set<string>();
  const valid: FootageSelectionRef[] = [];

  for (const ref of targets) {
    const scene = doc.scenes[ref.sceneIdx];
    const cuts = getSceneFootageList(scene);
    if (ref.cutIdx < 0 || ref.cutIdx >= cuts.length) continue;
    const key = `${ref.sceneIdx}:${ref.cutIdx}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({ sceneIdx: ref.sceneIdx, cutIdx: ref.cutIdx });
  }

  return valid;
}

/**
 * Serialize one or more footage cuts into a structured JSON clipboard payload
 * preserving relative time offsets (`relAt`) between cuts.
 */
export function serializeFootageForClipboard(
  doc: VideoContent,
  targets: readonly FootageSelectionRef[],
): string | null {
  const valid = dedupeValidFootageRefs(doc, targets);
  if (valid.length === 0) return null;

  const entries = valid.map((ref) => {
    const scene = doc.scenes[ref.sceneIdx]!;
    const cuts = getSceneFootageList(scene);
    const cut = cuts[ref.cutIdx]!;
    const effectiveAt = cut.at ?? scene.from;
    return {
      sceneIdx: ref.sceneIdx,
      cutIdx: ref.cutIdx,
      effectiveAt,
      cut,
    };
  });

  entries.sort((a, b) => {
    if (a.effectiveAt !== b.effectiveAt) return a.effectiveAt - b.effectiveAt;
    if (a.sceneIdx !== b.sceneIdx) return a.sceneIdx - b.sceneIdx;
    return a.cutIdx - b.cutIdx;
  });

  const baselineAt = entries[0]!.effectiveAt;
  const cuts: FootageClipboardEntry[] = entries.map((entry) => ({
    cut: structuredClone(entry.cut),
    relAt: roundTime(entry.effectiveAt - baselineAt),
  }));

  const payload: FootageClipboardPayload = {
    kind: 'footage',
    format: FOOTAGE_CLIPBOARD_FORMAT,
    cuts,
  };

  return JSON.stringify(payload);
}

/** Parse and validate a footage clipboard JSON string. */
export function parseFootageClipboardPayload(
  jsonText: string | null | undefined,
): FootageClipboardPayload | null {
  if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (record.kind !== 'footage') {
    return null;
  }
  if (record.format !== undefined && record.format !== FOOTAGE_CLIPBOARD_FORMAT) {
    return null;
  }
  if (!Array.isArray(record.cuts) || record.cuts.length === 0) {
    return null;
  }

  const normalized: FootageClipboardEntry[] = [];
  for (const rawEntry of record.cuts) {
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) return null;
    const entryRec = rawEntry as Record<string, unknown>;
    if (typeof entryRec.relAt !== 'number' || !Number.isFinite(entryRec.relAt) || entryRec.relAt < 0) {
      return null;
    }
    const rawCut = entryRec.cut;
    if (!rawCut || typeof rawCut !== 'object' || Array.isArray(rawCut)) return null;
    const cutRec = rawCut as Record<string, unknown>;
    if (typeof cutRec.media !== 'string' || cutRec.media.length === 0) return null;
    normalized.push({
      cut: structuredClone(rawCut) as FootageCut,
      relAt: entryRec.relAt,
    });
  }

  return {
    kind: 'footage',
    format: FOOTAGE_CLIPBOARD_FORMAT,
    cuts: normalized,
  };
}

/**
 * Delete one or more footage cuts across scenes as a single undoable JSON Patch command.
 * Preserves schema validity: removes `footage` entirely when all cuts in a scene are deleted.
 */
export function createDeleteFootageCommand(
  doc: VideoContent,
  targets: readonly FootageSelectionRef[],
  customLabelAr?: string,
): EditorCommand {
  const valid = dedupeValidFootageRefs(doc, targets);
  const labelAr =
    customLabelAr ?? (valid.length > 1 ? `حذف ${valid.length} لقطات` : 'حذف لقطة');
  if (valid.length === 0) {
    return { labelAr, ops: [] };
  }

  const removedByScene = new Map<number, Set<number>>();
  for (const ref of valid) {
    let set = removedByScene.get(ref.sceneIdx);
    if (!set) {
      set = new Set<number>();
      removedByScene.set(ref.sceneIdx, set);
    }
    set.add(ref.cutIdx);
  }

  const ops: JsonPatchOp[] = [];
  const sceneIndices = [...removedByScene.keys()].sort((a, b) => a - b);

  for (const sceneIdx of sceneIndices) {
    const scene = doc.scenes[sceneIdx];
    if (!scene?.footage) continue;
    const removedSet = removedByScene.get(sceneIdx)!;

    if (Array.isArray(scene.footage)) {
      const remaining = scene.footage
        .filter((_, idx) => !removedSet.has(idx))
        .map((cut) => structuredClone(cut));

      if (remaining.length === 0) {
        ops.push({ op: 'remove', path: `/scenes/${sceneIdx}/footage` });
      } else {
        ops.push({ op: 'replace', path: `/scenes/${sceneIdx}/footage`, value: remaining });
      }
    } else if (removedSet.has(0)) {
      ops.push({ op: 'remove', path: `/scenes/${sceneIdx}/footage` });
    }
  }

  return { labelAr, ops };
}

export interface PasteFootageResult {
  readonly command: EditorCommand;
  readonly destSceneIdx: number;
  readonly pastedRefs: FootageSelectionRef[];
}

/**
 * Paste footage cuts at `playheadTime` inside the target scene, preserving relative `relAt`
 * spacing and sorting the resulting `footage` array by `at` in a single undoable JSON Patch.
 */
export function createPasteFootageCommandWithSelection(
  doc: VideoContent,
  payload: FootageClipboardPayload,
  playheadTime: number,
  preferredSceneIdx?: number,
): PasteFootageResult {
  const labelAr = payload.cuts.length > 1 ? `لصق ${payload.cuts.length} لقطات` : 'لصق لقطة';
  if (doc.scenes.length === 0 || payload.cuts.length === 0) {
    return { command: { labelAr, ops: [] }, destSceneIdx: 0, pastedRefs: [] };
  }

  const destSceneIdx =
    preferredSceneIdx !== undefined && doc.scenes[preferredSceneIdx]
      ? preferredSceneIdx
      : findSceneIndexAtTime(doc, playheadTime);

  const destScene = doc.scenes[destSceneIdx]!;
  const { from, to } = getSceneBounds(doc, destSceneIdx);
  const maxStart = Math.max(from, to - MIN_ITEM_DURATION);

  const existingCuts = getSceneFootageList(destScene).map((cut, idx) => ({
    cut: structuredClone(cut),
    order: idx,
    isPasted: false,
  }));

  const pastedEntries = payload.cuts.map((entry, idx) => {
    const cloned = structuredClone(entry.cut);
    cloned.at = roundTime(clamp(playheadTime + entry.relAt, from, maxStart));
    return {
      cut: cloned,
      order: existingCuts.length + idx,
      isPasted: true,
    };
  });

  const combined = [...existingCuts, ...pastedEntries].sort((a, b) => {
    const atA = a.cut.at ?? from;
    const atB = b.cut.at ?? from;
    if (atA !== atB) return atA - atB;
    return a.order - b.order;
  });

  const pastedRefs: FootageSelectionRef[] = [];
  combined.forEach((entry, idx) => {
    if (entry.isPasted) {
      pastedRefs.push({ sceneIdx: destSceneIdx, cutIdx: idx });
    }
  });

  const mergedCuts = combined.map((entry) => entry.cut);
  const op: JsonPatchOp =
    destScene.footage === undefined
      ? { op: 'add', path: `/scenes/${destSceneIdx}/footage`, value: mergedCuts }
      : { op: 'replace', path: `/scenes/${destSceneIdx}/footage`, value: mergedCuts };

  return {
    command: { labelAr, ops: [op] },
    destSceneIdx,
    pastedRefs,
  };
}

/** Convenience wrapper returning just the `EditorCommand` for pasting footage cuts. */
export function createPasteFootageCommand(
  doc: VideoContent,
  payload: FootageClipboardPayload,
  playheadTime: number,
  preferredSceneIdx?: number,
): EditorCommand {
  return createPasteFootageCommandWithSelection(doc, payload, playheadTime, preferredSceneIdx).command;
}
