import { useSyncExternalStore } from 'react';
import type { VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import type { SelectionTarget } from '../components/PropertiesPanel.js';
import {
  createDeleteFootageCommand,
  createDeleteItemsCommand,
  createDuplicateItemsCommand,
  createMoveItemsToSceneCommand,
  createPasteFootageCommandWithSelection,
  createPasteItemsCommand,
  createSplitSceneCommand,
  dedupeValidFootageRefs,
  dedupeValidItemRefs,
  parseClipboardPayload,
  parseFootageClipboardPayload,
  serializeFootageForClipboard,
  serializeItemsForClipboard,
  type EditorCommand,
  type FootageSelectionRef,
  type ItemRef,
} from './commands.js';
import { applyJsonPatch } from './patchEngine.js';

export interface HistoryEntry {
  readonly id: string;
  readonly labelAr: string;
  readonly ops: JsonPatchOp[];
  readonly inverse: JsonPatchOp[];
  readonly timestamp: number;
}

export interface CommandExecutionResult {
  readonly ops: JsonPatchOp[];
  readonly nextContent: VideoContent;
}

export interface EditorStoreState {
  readonly content: VideoContent | null;
  readonly revision: number;
  readonly undoStack: readonly HistoryEntry[];
  readonly redoStack: readonly HistoryEntry[];
  readonly selection: SelectionTarget;
  readonly selectedItems: readonly ItemRef[];
  readonly selectedFootage: readonly FootageSelectionRef[];
  readonly clipboard: string | null;
}

export interface CreateEditorStoreOptions {
  content?: VideoContent | null;
  revision?: number;
}

export interface PasteOptions {
  clipboardText?: string | null;
  preferredSceneIdx?: number;
}

export interface EditorStore {
  getState(): EditorStoreState;
  subscribe(listener: () => void): () => void;
  hydrate(content: VideoContent | null, revision?: number): void;
  applyExternalUpdate(content: VideoContent, revision: number): void;
  execute(command: EditorCommand): CommandExecutionResult | null;
  undo(): CommandExecutionResult | null;
  redo(): CommandExecutionResult | null;
  canUndo(): boolean;
  canRedo(): boolean;
  setSelection(target: SelectionTarget, opts?: { additive?: boolean }): void;
  selectItems(refs: readonly ItemRef[]): void;
  setFootageSelection(ref: FootageSelectionRef, opts?: { additive?: boolean }): void;
  selectFootage(refs: readonly FootageSelectionRef[]): void;
  clearSelection(): void;
  copySelected(): string | null;
  cutSelected(): CommandExecutionResult | null;
  pasteAt(playheadTime: number, opts?: PasteOptions): CommandExecutionResult | null;
  duplicateSelected(): CommandExecutionResult | null;
  deleteSelected(): CommandExecutionResult | null;
  moveSelectedToScene(destSceneIdx: number): CommandExecutionResult | null;
  splitSceneAt(sceneIdx: number, playheadTime: number): CommandExecutionResult | null;
}

function findItemById(content: VideoContent, itemId: string): ItemRef | null {
  for (let s = 0; s < content.scenes.length; s++) {
    const items = content.scenes[s]?.items ?? [];
    for (let i = 0; i < items.length; i++) {
      if (items[i]?.id === itemId) {
        return { sceneIdx: s, itemIdx: i, itemId };
      }
    }
  }
  return null;
}

function reconcileSelection(
  content: VideoContent | null,
  selection: SelectionTarget,
  selectedItems: readonly ItemRef[],
  selectedFootage: readonly FootageSelectionRef[],
): {
  selection: SelectionTarget;
  selectedItems: ItemRef[];
  selectedFootage: FootageSelectionRef[];
} {
  if (!content) {
    return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
  }

  if (selectedFootage.length > 0) {
    const validFootage = dedupeValidFootageRefs(content, selectedFootage);
    if (validFootage.length > 0) {
      const last = validFootage[validFootage.length - 1]!;
      return {
        selection: { kind: 'scene', sceneIdx: last.sceneIdx },
        selectedItems: [],
        selectedFootage: validFootage,
      };
    }
    return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
  }

  if (selectedItems.length > 0) {
    const resolved: ItemRef[] = [];
    const seen = new Set<string>();

    for (const ref of selectedItems) {
      let nextRef: ItemRef | null = null;
      const direct = content.scenes[ref.sceneIdx]?.items?.[ref.itemIdx];

      if (ref.itemId) {
        if (direct?.id === ref.itemId) {
          nextRef = { sceneIdx: ref.sceneIdx, itemIdx: ref.itemIdx, itemId: ref.itemId };
        } else {
          nextRef = findItemById(content, ref.itemId);
        }
      } else if (direct) {
        nextRef = { sceneIdx: ref.sceneIdx, itemIdx: ref.itemIdx, itemId: direct.id };
      }

      if (nextRef) {
        const key = `${nextRef.sceneIdx}:${nextRef.itemIdx}`;
        if (!seen.has(key)) {
          seen.add(key);
          resolved.push(nextRef);
        }
      }
    }

    if (resolved.length > 0) {
      const last = resolved[resolved.length - 1]!;
      return {
        selection: { kind: 'item', sceneIdx: last.sceneIdx, itemIdx: last.itemIdx },
        selectedItems: resolved,
        selectedFootage: [],
      };
    }
    return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
  }

  if (selection.kind === 'scene') {
    if (content.scenes[selection.sceneIdx]) {
      return { selection, selectedItems: [], selectedFootage: [] };
    }
    return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
  }

  if (selection.kind === 'item') {
    const direct = content.scenes[selection.sceneIdx]?.items?.[selection.itemIdx];
    if (direct) {
      return {
        selection,
        selectedItems: [{ sceneIdx: selection.sceneIdx, itemIdx: selection.itemIdx, itemId: direct.id }],
        selectedFootage: [],
      };
    }
    return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
  }

  return { selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] };
}

function extractAddedItemIds(ops: readonly JsonPatchOp[]): string[] {
  const ids: string[] = [];
  for (const op of ops) {
    if (
      op.op === 'add' &&
      /^\/scenes\/\d+\/items\/(\d+|-)$/.test(op.path) &&
      op.value &&
      typeof op.value === 'object'
    ) {
      const id = (op.value as Record<string, unknown>).id;
      if (typeof id === 'string' && id.length > 0) {
        ids.push(id);
      }
    }
  }
  return ids;
}

/**
 * Create a zero-dependency, deterministic Editor Command Store supporting unlimited Undo/Redo,
 * multi-select, clipboard operations, and React 19 `useSyncExternalStore`.
 */
export function createEditorStore(initial: CreateEditorStoreOptions = {}): EditorStore {
  let historySeq = 1;
  let state: EditorStoreState = {
    content: initial.content ?? null,
    revision: initial.revision ?? (initial.content ? 1 : 0),
    undoStack: [],
    redoStack: [],
    selection: { kind: 'none' },
    selectedItems: [],
    selectedFootage: [],
    clipboard: null,
  };

  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(next: EditorStoreState): void {
    state = next;
    emit();
  }

  function getActiveItemTargets(): ItemRef[] {
    if (!state.content) return [];
    if (state.selectedItems.length > 0) {
      return dedupeValidItemRefs(state.content, state.selectedItems);
    }
    if (state.selection.kind === 'item') {
      return dedupeValidItemRefs(state.content, [
        { sceneIdx: state.selection.sceneIdx, itemIdx: state.selection.itemIdx },
      ]);
    }
    return [];
  }

  function selectByIdsIfFound(nextContent: VideoContent, ids: readonly string[]): void {
    if (ids.length === 0) return;
    const refs: ItemRef[] = [];
    for (const id of ids) {
      const found = findItemById(nextContent, id);
      if (found) refs.push(found);
    }
    if (refs.length > 0) {
      const last = refs[refs.length - 1]!;
      setState({
        ...state,
        selection: { kind: 'item', sceneIdx: last.sceneIdx, itemIdx: last.itemIdx },
        selectedItems: refs,
        selectedFootage: [],
      });
    }
  }

  return {
    getState() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    hydrate(content, revision) {
      setState({
        ...state,
        content,
        revision: revision ?? (content ? 1 : 0),
        undoStack: [],
        redoStack: [],
        selection: { kind: 'none' },
        selectedItems: [],
        selectedFootage: [],
      });
    },

    applyExternalUpdate(content, revision) {
      const reconciled = reconcileSelection(
        content,
        state.selection,
        state.selectedItems,
        state.selectedFootage,
      );
      setState({
        ...state,
        content,
        revision,
        selection: reconciled.selection,
        selectedItems: reconciled.selectedItems,
        selectedFootage: reconciled.selectedFootage,
      });
    },

    execute(command) {
      if (!state.content || command.ops.length === 0) {
        return null;
      }

      const { next, inverse } = applyJsonPatch(state.content, command.ops);
      const entry: HistoryEntry = {
        id: `cmd_${historySeq++}`,
        labelAr: command.labelAr,
        ops: command.ops.map((op) => structuredClone(op)),
        inverse,
        timestamp: Date.now(),
      };

      const reconciled = reconcileSelection(
        next,
        state.selection,
        state.selectedItems,
        state.selectedFootage,
      );
      setState({
        ...state,
        content: next,
        undoStack: [...state.undoStack, entry],
        redoStack: [],
        selection: reconciled.selection,
        selectedItems: reconciled.selectedItems,
        selectedFootage: reconciled.selectedFootage,
      });

      return { ops: entry.ops, nextContent: next };
    },

    undo() {
      if (!state.content || state.undoStack.length === 0) {
        return null;
      }

      const entry = state.undoStack[state.undoStack.length - 1]!;
      const { next } = applyJsonPatch(state.content, entry.inverse);
      const reconciled = reconcileSelection(
        next,
        state.selection,
        state.selectedItems,
        state.selectedFootage,
      );

      setState({
        ...state,
        content: next,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [...state.redoStack, entry],
        selection: reconciled.selection,
        selectedItems: reconciled.selectedItems,
        selectedFootage: reconciled.selectedFootage,
      });

      return { ops: entry.inverse, nextContent: next };
    },

    redo() {
      if (!state.content || state.redoStack.length === 0) {
        return null;
      }

      const entry = state.redoStack[state.redoStack.length - 1]!;
      const { next } = applyJsonPatch(state.content, entry.ops);
      const reconciled = reconcileSelection(
        next,
        state.selection,
        state.selectedItems,
        state.selectedFootage,
      );

      setState({
        ...state,
        content: next,
        undoStack: [...state.undoStack, entry],
        redoStack: state.redoStack.slice(0, -1),
        selection: reconciled.selection,
        selectedItems: reconciled.selectedItems,
        selectedFootage: reconciled.selectedFootage,
      });

      return { ops: entry.ops, nextContent: next };
    },

    canUndo() {
      return state.undoStack.length > 0;
    },

    canRedo() {
      return state.redoStack.length > 0;
    },

    setSelection(target, opts) {
      if (target.kind === 'none') {
        setState({
          ...state,
          selection: { kind: 'none' },
          selectedItems: [],
          selectedFootage: [],
        });
        return;
      }

      if (target.kind === 'scene') {
        setState({
          ...state,
          selection: target,
          selectedItems: [],
          selectedFootage: [],
        });
        return;
      }

      const item = state.content?.scenes[target.sceneIdx]?.items?.[target.itemIdx];
      const itemRef: ItemRef = {
        sceneIdx: target.sceneIdx,
        itemIdx: target.itemIdx,
        itemId: item?.id,
      };

      if (opts?.additive) {
        const existingIdx = state.selectedItems.findIndex(
          (ref) => ref.sceneIdx === target.sceneIdx && ref.itemIdx === target.itemIdx,
        );
        if (existingIdx >= 0) {
          const remaining = state.selectedItems.filter((_, idx) => idx !== existingIdx);
          const last = remaining[remaining.length - 1];
          setState({
            ...state,
            selectedItems: remaining,
            selectedFootage: [],
            selection: last
              ? { kind: 'item', sceneIdx: last.sceneIdx, itemIdx: last.itemIdx }
              : { kind: 'none' },
          });
        } else {
          const nextSelected = [...state.selectedItems, itemRef];
          setState({
            ...state,
            selectedItems: nextSelected,
            selectedFootage: [],
            selection: { kind: 'item', sceneIdx: target.sceneIdx, itemIdx: target.itemIdx },
          });
        }
        return;
      }

      setState({
        ...state,
        selection: { kind: 'item', sceneIdx: target.sceneIdx, itemIdx: target.itemIdx },
        selectedItems: [itemRef],
        selectedFootage: [],
      });
    },

    selectItems(refs) {
      if (!state.content) {
        setState({ ...state, selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] });
        return;
      }
      const valid = dedupeValidItemRefs(state.content, refs);
      if (valid.length === 0) {
        setState({ ...state, selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] });
        return;
      }
      const last = valid[valid.length - 1]!;
      setState({
        ...state,
        selectedItems: valid,
        selectedFootage: [],
        selection: { kind: 'item', sceneIdx: last.sceneIdx, itemIdx: last.itemIdx },
      });
    },

    setFootageSelection(ref, opts) {
      const normalized: FootageSelectionRef = {
        sceneIdx: ref.sceneIdx,
        cutIdx: ref.cutIdx,
      };

      if (opts?.additive) {
        const existingIdx = state.selectedFootage.findIndex(
          (entry) => entry.sceneIdx === normalized.sceneIdx && entry.cutIdx === normalized.cutIdx,
        );
        if (existingIdx >= 0) {
          const remaining = state.selectedFootage.filter((_, idx) => idx !== existingIdx);
          const last = remaining[remaining.length - 1];
          setState({
            ...state,
            selectedItems: [],
            selectedFootage: remaining,
            selection: last ? { kind: 'scene', sceneIdx: last.sceneIdx } : { kind: 'none' },
          });
        } else {
          const nextFootage = [...state.selectedFootage, normalized];
          setState({
            ...state,
            selectedItems: [],
            selectedFootage: nextFootage,
            selection: { kind: 'scene', sceneIdx: normalized.sceneIdx },
          });
        }
        return;
      }

      setState({
        ...state,
        selectedItems: [],
        selectedFootage: [normalized],
        selection: { kind: 'scene', sceneIdx: normalized.sceneIdx },
      });
    },

    selectFootage(refs) {
      if (!state.content) {
        setState({ ...state, selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] });
        return;
      }
      const valid = dedupeValidFootageRefs(state.content, refs);
      if (valid.length === 0) {
        setState({ ...state, selection: { kind: 'none' }, selectedItems: [], selectedFootage: [] });
        return;
      }
      const last = valid[valid.length - 1]!;
      setState({
        ...state,
        selectedItems: [],
        selectedFootage: valid,
        selection: { kind: 'scene', sceneIdx: last.sceneIdx },
      });
    },

    clearSelection() {
      setState({
        ...state,
        selection: { kind: 'none' },
        selectedItems: [],
        selectedFootage: [],
      });
    },

    copySelected() {
      if (!state.content) return null;
      if (state.selectedFootage.length > 0) {
        const serialized = serializeFootageForClipboard(state.content, state.selectedFootage);
        if (!serialized) return null;
        setState({
          ...state,
          clipboard: serialized,
        });
        return serialized;
      }
      const targets = getActiveItemTargets();
      if (targets.length === 0) return null;
      const serialized = serializeItemsForClipboard(state.content, targets);
      if (!serialized) return null;
      setState({
        ...state,
        clipboard: serialized,
      });
      return serialized;
    },

    cutSelected() {
      if (!state.content) return null;
      if (state.selectedFootage.length > 0) {
        const valid = dedupeValidFootageRefs(state.content, state.selectedFootage);
        if (valid.length === 0) return null;
        const serialized = serializeFootageForClipboard(state.content, valid);
        if (!serialized) return null;
        setState({
          ...state,
          clipboard: serialized,
        });
        const labelAr = valid.length > 1 ? `قص ${valid.length} لقطات` : 'قص لقطة';
        const cmd = createDeleteFootageCommand(state.content, valid, labelAr);
        const res = this.execute(cmd);
        if (res) {
          this.clearSelection();
        }
        return res;
      }
      const targets = getActiveItemTargets();
      if (targets.length === 0) return null;
      const serialized = serializeItemsForClipboard(state.content, targets);
      if (!serialized) return null;
      setState({
        ...state,
        clipboard: serialized,
      });
      const labelAr = targets.length > 1 ? `قص ${targets.length} عناصر` : 'قص عنصر';
      const cmd = createDeleteItemsCommand(state.content, targets, labelAr);
      const res = this.execute(cmd);
      if (res) {
        this.clearSelection();
      }
      return res;
    },

    pasteAt(playheadTime, opts) {
      if (!state.content) return null;
      const raw = opts?.clipboardText ?? state.clipboard;

      const footagePayload = parseFootageClipboardPayload(raw);
      if (footagePayload) {
        const { command, destSceneIdx, pastedRefs } = createPasteFootageCommandWithSelection(
          state.content,
          footagePayload,
          playheadTime,
          opts?.preferredSceneIdx,
        );
        const res = this.execute(command);
        if (res && pastedRefs.length > 0) {
          setState({
            ...state,
            selectedItems: [],
            selectedFootage: pastedRefs,
            selection: { kind: 'scene', sceneIdx: destSceneIdx },
          });
        }
        return res;
      }

      const payload = parseClipboardPayload(raw);
      if (!payload) return null;

      const cmd = createPasteItemsCommand(
        state.content,
        payload,
        playheadTime,
        opts?.preferredSceneIdx,
      );
      const addedIds = extractAddedItemIds(cmd.ops);
      const res = this.execute(cmd);
      if (res) {
        selectByIdsIfFound(res.nextContent, addedIds);
      }
      return res;
    },

    duplicateSelected() {
      if (!state.content) return null;
      const targets = getActiveItemTargets();
      if (targets.length === 0) return null;
      const cmd = createDuplicateItemsCommand(state.content, targets);
      const addedIds = extractAddedItemIds(cmd.ops);
      const res = this.execute(cmd);
      if (res) {
        selectByIdsIfFound(res.nextContent, addedIds);
      }
      return res;
    },

    deleteSelected() {
      if (!state.content) return null;
      if (state.selectedFootage.length > 0) {
        const valid = dedupeValidFootageRefs(state.content, state.selectedFootage);
        if (valid.length === 0) return null;
        const cmd = createDeleteFootageCommand(state.content, valid);
        const res = this.execute(cmd);
        if (res) {
          this.clearSelection();
        }
        return res;
      }
      const targets = getActiveItemTargets();
      if (targets.length === 0) return null;
      const cmd = createDeleteItemsCommand(state.content, targets);
      const res = this.execute(cmd);
      if (res) {
        this.clearSelection();
      }
      return res;
    },

    moveSelectedToScene(destSceneIdx) {
      if (!state.content) return null;
      const targets = getActiveItemTargets();
      if (targets.length === 0) return null;
      const beforeCount = state.content.scenes[destSceneIdx]?.items?.length ?? 0;
      const cmd = createMoveItemsToSceneCommand(state.content, targets, destSceneIdx);
      const res = this.execute(cmd);
      if (res) {
        const destItems = res.nextContent.scenes[destSceneIdx]?.items ?? [];
        const movedRefs: ItemRef[] = [];
        for (let i = beforeCount; i < destItems.length; i++) {
          movedRefs.push({
            sceneIdx: destSceneIdx,
            itemIdx: i,
            itemId: destItems[i]?.id,
          });
        }
        if (movedRefs.length > 0) {
          this.selectItems(movedRefs);
        }
      }
      return res;
    },

    splitSceneAt(sceneIdx, playheadTime) {
      if (!state.content) return null;
      const cmd = createSplitSceneCommand(state.content, sceneIdx, playheadTime);
      return this.execute(cmd);
    },
  };
}

/** React 19 hook to subscribe to a slice of `EditorStoreState` via `useSyncExternalStore`. */
export function useEditorStore<T>(
  store: EditorStore,
  selector: (state: EditorStoreState) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
