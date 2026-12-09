// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateContent, type ComponentType, type VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import { createDefaultItem, createUniqueItemId } from '../utils/itemFactory.js';
import {
  CLIPBOARD_FORMAT,
  FOOTAGE_CLIPBOARD_FORMAT,
  applyJsonPatch,
  applyLocalPatch,
  createEditorStore,
  createMoveItemsToSceneCommand,
  createPatchCommand,
  createSplitSceneCommand,
  getSceneBounds,
  handleEditorKeyDown,
  parseClipboardPayload,
  parseFootageClipboardPayload,
  serializeItemsForClipboard,
  useEditorStore,
  type EditorStore,
  type ItemRef,
} from './index.js';

const SAMPLE_PATH = path.resolve(__dirname, '../../../content/sample.json');

function loadSampleFixture(): VideoContent {
  const raw = fs.readFileSync(SAMPLE_PATH, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  const validated = validateContent(parsed);
  if (!validated.ok) {
    throw new Error(`Invalid sample.json fixture: ${validated.errors.map((e) => e.message).join('; ')}`);
  }
  return validated.data;
}

/** Deterministic seeded PRNG (Mulberry32) for reproducible 200-step Gate 2 stress test. */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

afterEach(() => {
  cleanup();
});

describe('patchEngine — deterministic RFC 6902 patch & inverse-patch', () => {
  it('never mutates input document and round-trips add, replace, remove, move, copy, and - append', () => {
    const original = loadSampleFixture();
    const snapshot = structuredClone(original);

    const ops: JsonPatchOp[] = [
      // Replace existing object property
      { op: 'replace', path: '/meta/title', value: 'عنوان معدّل' },
      // Replace previously absent optional property
      { op: 'replace', path: '/scenes/0/items/0/x', value: 420 },
      // Add new optional property
      { op: 'add', path: '/scenes/0/items/0/y', value: 980 },
      // Append to array with '-'
      {
        op: 'add',
        path: '/scenes/0/items/-',
        value: createDefaultItem('kineticPhrase', 1.5, 'kp_extra_1'),
      },
      // Copy an item to index 1
      { op: 'copy', from: '/scenes/0/items/0', path: '/scenes/0/items/1' },
      // Move an item within the same array (index shift forward & backward)
      { op: 'move', from: '/scenes/0/items/2', path: '/scenes/0/items/0' },
      // Remove an item from array
      { op: 'remove', path: '/scenes/0/items/3' },
      // Test op succeeds
      { op: 'test', path: '/meta/title', value: 'عنوان معدّل' },
    ];

    const { next, inverse } = applyJsonPatch(original, ops);

    // Original must be completely untouched
    expect(original).toEqual(snapshot);
    expect(next).not.toEqual(original);
    expect(applyLocalPatch(original, ops)).toEqual(next);

    // Applying inverse must restore exact deep-equal original document
    const { next: restored } = applyJsonPatch(next, inverse);
    expect(restored).toEqual(original);
  });

  it('throws when RFC 6902 test op fails', () => {
    const doc = loadSampleFixture();
    expect(() =>
      applyJsonPatch(doc, [{ op: 'test', path: '/meta/fps', value: 60 }]),
    ).toThrow(/test failed/i);
  });
});

describe('EditorStore — multi-select, copy/cut/paste, duplicate, move, split, external updates', () => {
  it('supports additive multi-select and syncs primary selection with last selected item', () => {
    const doc = loadSampleFixture();
    const store = createEditorStore({ content: doc });

    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 0 });
    expect(store.getState().selectedItems).toHaveLength(1);
    expect(store.getState().selection).toEqual({ kind: 'item', sceneIdx: 0, itemIdx: 0 });

    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 2 }, { additive: true });
    expect(store.getState().selectedItems).toHaveLength(2);
    expect(store.getState().selection).toEqual({ kind: 'item', sceneIdx: 0, itemIdx: 2 });

    // Toggling off the last item falls back primary selection to remaining item
    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 2 }, { additive: true });
    expect(store.getState().selectedItems).toHaveLength(1);
    expect(store.getState().selection).toEqual({ kind: 'item', sceneIdx: 0, itemIdx: 0 });
  });

  it('copies, cuts, and pastes multi-selected items with playhead time-shifting and unique IDs', () => {
    const doc = loadSampleFixture();
    const store = createEditorStore({ content: doc });

    // Select items 0 (at 0.067) and 2 (at 2.92, out 4.70) in scene 0
    store.selectItems([
      { sceneIdx: 0, itemIdx: 0 },
      { sceneIdx: 0, itemIdx: 2 },
    ]);

    const serialized = store.copySelected();
    expect(serialized).not.toBeNull();
    const payload = parseClipboardPayload(serialized);
    expect(payload).not.toBeNull();
    expect(payload!.format).toBe(CLIPBOARD_FORMAT);
    expect(payload!.baselineAt).toBe(0.067);
    expect(payload!.items).toHaveLength(2);

    // Invalid clipboard payloads return null
    expect(parseClipboardPayload('not-json')).toBeNull();
    expect(parseClipboardPayload(JSON.stringify({ format: 'wrong', baselineAt: 0, items: [] }))).toBeNull();

    // Paste into scene 1 at playhead 10.0s
    const beforeScene1Count = store.getState().content!.scenes[1]!.items!.length;
    const pasteRes = store.pasteAt(10.0);
    expect(pasteRes).not.toBeNull();

    const scene1Items = store.getState().content!.scenes[1]!.items!;
    expect(scene1Items).toHaveLength(beforeScene1Count + 2);

    const pastedA = scene1Items[beforeScene1Count]!;
    const pastedB = scene1Items[beforeScene1Count + 1]!;
    expect(pastedA.at).toBeCloseTo(10.0, 2);
    // Relative spacing preserved: 2.92 - 0.067 = 2.853 => 10.0 + 2.853 = 12.853
    expect(pastedB.at).toBeCloseTo(12.853, 2);
    expect(pastedB.out).toBeCloseTo(14.633, 2);
    expect(pastedA.id).toBeTruthy();
    expect(pastedB.id).toBeTruthy();
    expect(pastedA.id).not.toBe(pastedB.id);

    // Cut removes selected items and stores them on clipboard
    store.selectItems([
      { sceneIdx: 0, itemIdx: 1 },
      { sceneIdx: 0, itemIdx: 3 },
    ]);
    const beforeScene0Count = store.getState().content!.scenes[0]!.items!.length;
    const cutRes = store.cutSelected();
    expect(cutRes).not.toBeNull();
    expect(store.getState().content!.scenes[0]!.items!).toHaveLength(beforeScene0Count - 2);
    expect(parseClipboardPayload(store.getState().clipboard)?.items).toHaveLength(2);

    // Undo cut + undo paste restores exact original fixture
    store.undo();
    store.undo();
    expect(store.getState().content).toEqual(doc);
  });

  it('duplicates multi-selected items with +0.2s offset clamped to scene bounds', () => {
    const doc = loadSampleFixture();
    const store = createEditorStore({ content: doc });

    store.selectItems([
      { sceneIdx: 0, itemIdx: 0 },
      { sceneIdx: 0, itemIdx: 4 },
    ]);
    const origCount = doc.scenes[0]!.items!.length;
    const res = store.duplicateSelected();
    expect(res).not.toBeNull();

    const items = store.getState().content!.scenes[0]!.items!;
    expect(items).toHaveLength(origCount + 2);
    expect(items[origCount]!.at).toBeCloseTo(0.267, 3);
    expect(items[origCount + 1]!.at).toBeCloseTo(5.38, 3);
    expect(items[origCount]!.id).not.toBe(items[origCount + 1]!.id);
    expect(validateContent(store.getState().content).ok).toBe(true);
  });

  it('moves items between scenes and clamps at/out to destination bounds', () => {
    const doc = loadSampleFixture();
    const store = createEditorStore({ content: doc });

    // Move item 2 from scene 0 (at: 2.92, out: 4.70) into scene 1 (from: 6.533, to: 21.0)
    const cmd = createMoveItemsToSceneCommand(doc, [{ sceneIdx: 0, itemIdx: 2 }], 1);
    const res = store.execute(cmd);
    expect(res).not.toBeNull();

    const next = store.getState().content!;
    expect(next.scenes[0]!.items!).toHaveLength(doc.scenes[0]!.items!.length - 1);
    expect(next.scenes[1]!.items!).toHaveLength(doc.scenes[1]!.items!.length + 1);

    const moved = next.scenes[1]!.items![next.scenes[1]!.items!.length - 1]!;
    expect(moved.at).toBe(6.533);
    expect(moved.out).toBeCloseTo(6.533 + (4.7 - 2.92), 2);
    expect(validateContent(next).ok).toBe(true);

    store.undo();
    expect(store.getState().content).toEqual(doc);
  });

  it('splits a scene preserving total duration, unique scene ID, and clean item distribution', () => {
    const doc = loadSampleFixture();
    const store = createEditorStore({ content: doc });

    // Split scene 0 (0 .. 6.533) at t = 3.5
    // Items in scene 0: at 0.067, 0.66, (2.92..4.70 -> stays in scene 0 with out clamped to 3.5), 4.82 -> scene 1, 5.18 -> scene 1
    const res = store.splitSceneAt(0, 3.5);
    expect(res).not.toBeNull();

    const next = store.getState().content!;
    expect(next.scenes).toHaveLength(doc.scenes.length + 1);

    const s0 = next.scenes[0]!;
    const s1 = next.scenes[1]!;
    expect(s0.from).toBe(0);
    expect(s0.to).toBe(3.5);
    expect(s1.from).toBe(3.5);
    expect(s1.to).toBe(6.533);
    // Total duration preserved
    expect((s0.to! - s0.from) + (s1.to! - s1.from)).toBeCloseTo(6.533, 5);
    // Unique scene ID generated
    expect(s1.id).toBeTruthy();
    expect(s1.id).not.toBe(s0.id);

    // Items distributed cleanly
    expect(s0.items!).toHaveLength(3);
    expect(s0.items![2]!.out).toBe(3.5);
    expect(s1.items!).toHaveLength(2);
    expect(s1.items![0]!.at).toBe(4.82);
    expect(s1.items![1]!.at).toBe(5.18);

    expect(validateContent(next).ok).toBe(true);

    // Undo restores exact original document
    store.undo();
    expect(store.getState().content).toEqual(doc);
  });

  it('preserves selection by itemId across external updates without corrupting selection', () => {
    const doc = loadSampleFixture();
    doc.scenes[0]!.items![1]!.id = 'stable_tag_pair';
    const store = createEditorStore({ content: doc, revision: 1 });

    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 1 });

    // External update inserts a new item at index 0, shifting stable_tag_pair to index 2
    const externalDoc = structuredClone(doc);
    externalDoc.scenes[0]!.items!.unshift(createDefaultItem('hookPill', 0.01, 'ext_hook'));
    store.applyExternalUpdate(externalDoc, 2);

    expect(store.getState().revision).toBe(2);
    expect(store.getState().selection).toEqual({ kind: 'item', sceneIdx: 0, itemIdx: 2 });
    expect(store.getState().selectedItems).toEqual([
      { sceneIdx: 0, itemIdx: 2, itemId: 'stable_tag_pair' },
    ]);
  });

  it('integrates with React 19 via useEditorStore (useSyncExternalStore)', () => {
    const doc = loadSampleFixture();
    const store: EditorStore = createEditorStore({ content: doc });

    function UndoCounter() {
      const undoCount = useEditorStore(store, (s) => s.undoStack.length);
      const title = useEditorStore(store, (s) => s.content?.meta.title ?? '');
      return React.createElement('div', { 'data-testid': 'status' }, `${title}|${undoCount}`);
    }

    render(React.createElement(UndoCounter));
    expect(screen.getByTestId('status').textContent).toBe(`${doc.meta.title}|0`);

    act(() => {
      store.execute(
        createPatchCommand('تعديل العنوان', [{ op: 'replace', path: '/meta/title', value: 'عنوان جديد' }]),
      );
    });
    expect(screen.getByTestId('status').textContent).toBe('عنوان جديد|1');

    act(() => {
      store.undo();
    });
    expect(screen.getByTestId('status').textContent).toBe(`${doc.meta.title}|0`);
  });
});

describe('shortcuts — keyboard shortcut dispatcher', () => {
  function makeKeyEvent(
    overrides: Partial<{
      key: string;
      code: string;
      ctrlKey: boolean;
      metaKey: boolean;
      shiftKey: boolean;
      altKey: boolean;
      target: EventTarget | null;
    }>,
  ) {
    const preventDefault = vi.fn();
    return {
      key: overrides.key ?? '',
      code: overrides.code,
      ctrlKey: overrides.ctrlKey ?? false,
      metaKey: overrides.metaKey ?? false,
      shiftKey: overrides.shiftKey ?? false,
      altKey: overrides.altKey ?? false,
      target: overrides.target ?? document.body,
      preventDefault,
    };
  }

  it('dispatches all editor shortcuts and calls preventDefault', () => {
    const handlers = {
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onCopy: vi.fn(),
      onCut: vi.fn(),
      onPaste: vi.fn(),
      onDuplicate: vi.fn(),
      onDelete: vi.fn(),
      onSplitScene: vi.fn(),
      onTogglePlay: vi.fn(),
    };

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'z', metaKey: true }), handlers)).toBe(true);
    expect(handlers.onUndo).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'z', metaKey: true, shiftKey: true }), handlers)).toBe(true);
    expect(handleEditorKeyDown(makeKeyEvent({ key: 'y', ctrlKey: true }), handlers)).toBe(true);
    expect(handlers.onRedo).toHaveBeenCalledTimes(2);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'c', ctrlKey: true }), handlers)).toBe(true);
    expect(handlers.onCopy).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'x', ctrlKey: true }), handlers)).toBe(true);
    expect(handlers.onCut).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'v', ctrlKey: true }), handlers)).toBe(true);
    expect(handlers.onPaste).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'd', metaKey: true }), handlers)).toBe(true);
    expect(handlers.onDuplicate).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 'Delete' }), handlers)).toBe(true);
    expect(handleEditorKeyDown(makeKeyEvent({ key: 'Backspace' }), handlers)).toBe(true);
    expect(handlers.onDelete).toHaveBeenCalledTimes(2);

    expect(handleEditorKeyDown(makeKeyEvent({ key: 's' }), handlers)).toBe(true);
    expect(handleEditorKeyDown(makeKeyEvent({ key: 'b', ctrlKey: true }), handlers)).toBe(true);
    // Arabic layout fallback via event.code
    expect(handleEditorKeyDown(makeKeyEvent({ key: 'س', code: 'KeyS' }), handlers)).toBe(true);
    expect(handlers.onSplitScene).toHaveBeenCalledTimes(3);

    expect(handleEditorKeyDown(makeKeyEvent({ key: ' ', code: 'Space' }), handlers)).toBe(true);
    expect(handlers.onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it('ignores keyboard events when focus is inside INPUT, TEXTAREA, SELECT, or contentEditable', () => {
    const handlers = {
      onUndo: vi.fn(),
      onDelete: vi.fn(),
      onTogglePlay: vi.fn(),
      onSplitScene: vi.fn(),
    };

    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');

    for (const el of [input, textarea, select, editable]) {
      expect(handleEditorKeyDown(makeKeyEvent({ key: 'z', ctrlKey: true, target: el }), handlers)).toBe(false);
      expect(handleEditorKeyDown(makeKeyEvent({ key: 'Backspace', target: el }), handlers)).toBe(false);
      expect(handleEditorKeyDown(makeKeyEvent({ key: ' ', code: 'Space', target: el }), handlers)).toBe(false);
      expect(handleEditorKeyDown(makeKeyEvent({ key: 's', target: el }), handlers)).toBe(false);
    }

    expect(handlers.onUndo).not.toHaveBeenCalled();
    expect(handlers.onDelete).not.toHaveBeenCalled();
    expect(handlers.onTogglePlay).not.toHaveBeenCalled();
    expect(handlers.onSplitScene).not.toHaveBeenCalled();
  });
});

describe('Gate 2 Verification — 200 randomized commands + 200 undo + 200 redo', () => {
  it('executes 200 randomized commands, undoes all 200 to exact original, and redoes all 200 to exact final state', () => {
    const original = loadSampleFixture();
    const store = createEditorStore({ content: structuredClone(original), revision: 1 });
    const rng = createSeededRng(20261207);

    const addableTypes: readonly ComponentType[] = [
      'hookPill',
      'kineticPhrase',
      'labelBand',
      'wordFade',
      'risePhrase',
    ];

    const TARGET_COMMANDS = 200;
    let attempts = 0;

    while (store.getState().undoStack.length < TARGET_COMMANDS && attempts < 2000) {
      attempts += 1;
      const doc = store.getState().content!;
      const allRefs: ItemRef[] = [];
      doc.scenes.forEach((scene, sceneIdx) => {
        (scene.items ?? []).forEach((item, itemIdx) => {
          allRefs.push({ sceneIdx, itemIdx, itemId: item.id });
        });
      });

      const pick = rng();

      if (pick < 0.22 || allRefs.length < 3) {
        // 1. Add item
        const sceneIdx = Math.floor(rng() * doc.scenes.length);
        const { from, to } = getSceneBounds(doc, sceneIdx);
        const type = addableTypes[Math.floor(rng() * addableTypes.length)]!;
        const at = Number((from + rng() * Math.max(0.1, to - from - 0.15)).toFixed(2));
        const id = createUniqueItemId(doc, sceneIdx, type);
        const newItem = createDefaultItem(type, at, id);
        const ops: JsonPatchOp[] = [];
        if (!doc.scenes[sceneIdx]!.items) {
          ops.push({ op: 'add', path: `/scenes/${sceneIdx}/items`, value: [] });
        }
        ops.push({ op: 'add', path: `/scenes/${sceneIdx}/items/-`, value: newItem });
        store.execute(createPatchCommand('إضافة عنصر', ops));
      } else if (pick < 0.48) {
        // 2. Edit item fields (text / x / y / at / out)
        const ref = allRefs[Math.floor(rng() * allRefs.length)]!;
        const item = doc.scenes[ref.sceneIdx]!.items![ref.itemIdx]!;
        const { from, to } = getSceneBounds(doc, ref.sceneIdx);
        const basePath = `/scenes/${ref.sceneIdx}/items/${ref.itemIdx}`;
        const ops: JsonPatchOp[] = [];

        const editKind = Math.floor(rng() * 4);
        if (editKind === 0 && 'text' in item && typeof item.text === 'string') {
          ops.push({ op: 'replace', path: `${basePath}/text`, value: `نص_${attempts}` });
        } else if (editKind === 1) {
          ops.push({ op: 'replace', path: `${basePath}/x`, value: Math.round(100 + rng() * 880) });
          ops.push({ op: 'replace', path: `${basePath}/y`, value: Math.round(200 + rng() * 1400) });
        } else if (editKind === 2) {
          const nextAt = Number((from + rng() * Math.max(0.1, to - from - 0.25)).toFixed(2));
          ops.push({ op: 'replace', path: `${basePath}/at`, value: nextAt });
          if (item.out !== undefined) {
            const nextOut = Number(Math.min(to, nextAt + 0.2 + rng() * 1.5).toFixed(2));
            ops.push({ op: 'replace', path: `${basePath}/out`, value: nextOut });
          }
        } else {
          const nextOut = Number(Math.min(to, item.at + 0.25 + rng() * 1.2).toFixed(2));
          ops.push({ op: 'replace', path: `${basePath}/out`, value: nextOut });
        }
        store.execute(createPatchCommand('تعديل خصائص عنصر', ops));
      } else if (pick < 0.62) {
        // 3. Duplicate 1-2 items
        const refA = allRefs[Math.floor(rng() * allRefs.length)]!;
        const refB = allRefs[Math.floor(rng() * allRefs.length)]!;
        store.selectItems(rng() < 0.5 ? [refA] : [refA, refB]);
        store.duplicateSelected();
      } else if (pick < 0.74 && allRefs.length > 4) {
        // 4. Delete 1-2 items
        const refA = allRefs[Math.floor(rng() * allRefs.length)]!;
        const refB = allRefs[Math.floor(rng() * allRefs.length)]!;
        store.selectItems(rng() < 0.6 ? [refA] : [refA, refB]);
        store.deleteSelected();
      } else if (pick < 0.85 && doc.scenes.length >= 2) {
        // 5. Move 1-2 items to another scene
        const ref = allRefs[Math.floor(rng() * allRefs.length)]!;
        const destSceneIdx = (ref.sceneIdx + 1 + Math.floor(rng() * (doc.scenes.length - 1))) % doc.scenes.length;
        store.selectItems([ref]);
        store.moveSelectedToScene(destSceneIdx);
      } else if (pick < 0.94) {
        // 6. Copy & paste at random playhead time
        const refA = allRefs[Math.floor(rng() * allRefs.length)]!;
        const refB = allRefs[Math.floor(rng() * allRefs.length)]!;
        const clipJson = serializeItemsForClipboard(doc, rng() < 0.5 ? [refA] : [refA, refB]);
        if (clipJson) {
          const playhead = Number((rng() * Math.max(0.5, doc.meta.duration - 0.5)).toFixed(2));
          store.pasteAt(playhead, { clipboardText: clipJson });
        }
      } else if (doc.scenes.length < 8) {
        // 7. Split scene at interior midpoint
        const splittableIndices = doc.scenes
          .map((_, idx) => ({ idx, ...getSceneBounds(doc, idx) }))
          .filter((b) => b.to - b.from > 0.6);
        if (splittableIndices.length > 0) {
          const chosen = splittableIndices[Math.floor(rng() * splittableIndices.length)]!;
          const splitTime = Number((chosen.from + (chosen.to - chosen.from) * (0.3 + rng() * 0.4)).toFixed(2));
          const cmd = createSplitSceneCommand(doc, chosen.idx, splitTime);
          store.execute(cmd);
        }
      }
    }

    expect(store.getState().undoStack.length).toBe(TARGET_COMMANDS);
    expect(store.getState().redoStack.length).toBe(0);

    const finalSnapshot = structuredClone(store.getState().content!);
    const finalValidation = validateContent(finalSnapshot);
    expect(finalValidation.ok).toBe(true);

    // 200 consecutive undo() calls
    for (let i = 0; i < TARGET_COMMANDS; i++) {
      const undoRes = store.undo();
      expect(undoRes).not.toBeNull();
    }

    expect(store.getState().undoStack.length).toBe(0);
    expect(store.getState().redoStack.length).toBe(TARGET_COMMANDS);
    expect(store.undo()).toBeNull();
    expect(store.getState().content).toEqual(original);

    // 200 consecutive redo() calls
    for (let i = 0; i < TARGET_COMMANDS; i++) {
      const redoRes = store.redo();
      expect(redoRes).not.toBeNull();
    }

    expect(store.getState().undoStack.length).toBe(TARGET_COMMANDS);
    expect(store.getState().redoStack.length).toBe(0);
    expect(store.redo()).toBeNull();
    expect(store.getState().content).toEqual(finalSnapshot);
  });
});

describe('FB-006 — Timeline multi-select and cut/copy/paste for footage & items', () => {
  it('supports additive multi-select for footage cuts, cut/paste at playhead with relative offsets, and undo/redo', () => {
    const doc = loadSampleFixture();
    const mediaKeys = Object.keys(doc.media ?? {});
    const firstMedia = mediaKeys[0]!;
    const secondMedia = mediaKeys[1] ?? firstMedia;

    // Configure scene 0 with 3 distinct footage cuts and scene 1 with 1 cut
    doc.scenes[0]!.footage = [
      { media: firstMedia, at: 0, offset: 0 },
      { media: secondMedia, at: 2.0, offset: 1.0 },
      { media: firstMedia, at: 4.5, offset: 3.0 },
    ];
    doc.scenes[1]!.footage = { media: firstMedia, at: 6.533, offset: 6.533 };
    expect(validateContent(doc).ok).toBe(true);

    const snapshot = structuredClone(doc);
    const store = createEditorStore({ content: doc });

    // Single footage selection
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 0 });
    expect(store.getState().selectedFootage).toEqual([{ sceneIdx: 0, cutIdx: 0 }]);
    expect(store.getState().selectedItems).toEqual([]);
    expect(store.getState().selection).toEqual({ kind: 'scene', sceneIdx: 0 });

    // Additive Shift+Click selection adds second footage cut
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 2 }, { additive: true });
    expect(store.getState().selectedFootage).toEqual([
      { sceneIdx: 0, cutIdx: 0 },
      { sceneIdx: 0, cutIdx: 2 },
    ]);

    // Toggle off and re-add with additive: true
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 2 }, { additive: true });
    expect(store.getState().selectedFootage).toEqual([{ sceneIdx: 0, cutIdx: 0 }]);
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 2 }, { additive: true });
    expect(store.getState().selectedFootage).toHaveLength(2);

    // Selecting an item clears footage selection cleanly
    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 0 }, { additive: true });
    expect(store.getState().selectedFootage).toEqual([]);
    expect(store.getState().selectedItems).toHaveLength(1);

    // Re-select the two footage cuts (clears item selection)
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 0 });
    store.setFootageSelection({ sceneIdx: 0, cutIdx: 2 }, { additive: true });
    expect(store.getState().selectedItems).toEqual([]);

    // Copy stores footage payload with relative timing (0s and 4.5s)
    const copied = store.copySelected();
    expect(copied).not.toBeNull();
    const parsedClip = parseFootageClipboardPayload(copied);
    expect(parsedClip).not.toBeNull();
    expect(parsedClip!.kind).toBe('footage');
    expect(parsedClip!.format).toBe(FOOTAGE_CLIPBOARD_FORMAT);
    expect(parsedClip!.cuts).toHaveLength(2);
    expect(parsedClip!.cuts[0]!.relAt).toBe(0);
    expect(parsedClip!.cuts[1]!.relAt).toBe(4.5);

    // Cut removes both selected footage cuts in one undoable patch
    const cutRes = store.cutSelected();
    expect(cutRes).not.toBeNull();
    expect(store.getState().selectedFootage).toEqual([]);
    const afterCutScene0 = store.getState().content!.scenes[0]!.footage;
    expect(Array.isArray(afterCutScene0)).toBe(true);
    expect(afterCutScene0).toHaveLength(1);
    expect((afterCutScene0 as Array<{ at?: number }>)[0]!.at).toBe(2.0);
    expect(validateContent(store.getState().content).ok).toBe(true);

    // Paste at playhead 10.0s (inside scene 1: 6.533..21.0) preserving relative spacing & sorting
    const pasteRes = store.pasteAt(10.0);
    expect(pasteRes).not.toBeNull();
    const afterPasteScene1 = store.getState().content!.scenes[1]!.footage;
    expect(Array.isArray(afterPasteScene1)).toBe(true);
    expect(afterPasteScene1).toHaveLength(3);
    const cutsScene1 = afterPasteScene1 as Array<{ media: string; at?: number; offset?: number }>;
    expect(cutsScene1[0]!.at).toBeCloseTo(6.533, 3);
    expect(cutsScene1[1]!.at).toBeCloseTo(10.0, 3);
    expect(cutsScene1[2]!.at).toBeCloseTo(14.5, 3);
    expect(cutsScene1[2]!.offset).toBe(3.0);
    expect(store.getState().selectedFootage).toEqual([
      { sceneIdx: 1, cutIdx: 1 },
      { sceneIdx: 1, cutIdx: 2 },
    ]);
    expect(validateContent(store.getState().content).ok).toBe(true);

    const afterPasteSnapshot = structuredClone(store.getState().content!);

    // Undo paste + undo cut restores exact original document
    expect(store.undo()).not.toBeNull();
    expect(store.undo()).not.toBeNull();
    expect(store.getState().content).toEqual(snapshot);

    // Redo cut + redo paste restores exact pasted state
    expect(store.redo()).not.toBeNull();
    expect(store.redo()).not.toBeNull();
    expect(store.getState().content).toEqual(afterPasteSnapshot);
  });

  it('removes footage field completely when all cuts in a scene are deleted/cut and restores on undo', () => {
    const doc = loadSampleFixture();
    const firstMedia = Object.keys(doc.media ?? {})[0]!;
    doc.scenes[1]!.footage = { media: firstMedia, offset: 5 };
    const snapshot = structuredClone(doc);

    const store = createEditorStore({ content: doc });
    store.setFootageSelection({ sceneIdx: 1, cutIdx: 0 });
    const delRes = store.deleteSelected();
    expect(delRes).not.toBeNull();
    expect(store.getState().content!.scenes[1]!.footage).toBeUndefined();
    expect(validateContent(store.getState().content).ok).toBe(true);

    expect(store.undo()).not.toBeNull();
    expect(store.getState().content).toEqual(snapshot);

    expect(store.redo()).not.toBeNull();
    expect(store.getState().content!.scenes[1]!.footage).toBeUndefined();
  });

  it('cuts and pastes multi-selected items via additive Shift selection with undo/redo round-trip', () => {
    const doc = loadSampleFixture();
    const snapshot = structuredClone(doc);
    const store = createEditorStore({ content: doc });

    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 0 });
    store.setSelection({ kind: 'item', sceneIdx: 0, itemIdx: 2 }, { additive: true });
    expect(store.getState().selectedItems).toHaveLength(2);

    const origScene0Len = doc.scenes[0]!.items!.length;
    const origScene1Len = doc.scenes[1]!.items!.length;

    const cutRes = store.cutSelected();
    expect(cutRes).not.toBeNull();
    expect(store.getState().content!.scenes[0]!.items!).toHaveLength(origScene0Len - 2);

    const pasteRes = store.pasteAt(11.0);
    expect(pasteRes).not.toBeNull();
    const scene1Items = store.getState().content!.scenes[1]!.items!;
    expect(scene1Items).toHaveLength(origScene1Len + 2);
    expect(scene1Items[origScene1Len]!.at).toBeCloseTo(11.0, 2);
    expect(scene1Items[origScene1Len + 1]!.at).toBeCloseTo(11.0 + (2.92 - 0.067), 2);
    expect(validateContent(store.getState().content).ok).toBe(true);

    const finalSnapshot = structuredClone(store.getState().content!);

    // Undo paste & undo cut -> exact original
    store.undo();
    store.undo();
    expect(store.getState().content).toEqual(snapshot);

    // Redo cut & redo paste -> exact final
    store.redo();
    store.redo();
    expect(store.getState().content).toEqual(finalSnapshot);
  });
});
