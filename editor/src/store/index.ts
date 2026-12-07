export {
  applyJsonPatch,
  applyLocalPatch,
  buildPointer,
  decodePointerSegment,
  deepEqual,
  escapePointerSegment,
  parsePointer,
  type PatchApplyResult,
} from './patchEngine.js';

export {
  CLIPBOARD_FORMAT,
  createDeleteItemsCommand,
  createDuplicateItemsCommand,
  createMoveItemsToSceneCommand,
  createPasteItemsCommand,
  createPatchCommand,
  createSplitSceneCommand,
  createUniqueSceneId,
  dedupeValidItemRefs,
  findSceneIndexAtTime,
  getSceneBounds,
  parseClipboardPayload,
  serializeItemsForClipboard,
  type ClipboardPayload,
  type EditorCommand,
  type ItemRef,
} from './commands.js';

export {
  createEditorStore,
  useEditorStore,
  type CommandExecutionResult,
  type CreateEditorStoreOptions,
  type EditorStore,
  type EditorStoreState,
  type HistoryEntry,
  type PasteOptions,
} from './editorStore.js';

export {
  handleEditorKeyDown,
  isEditableEventTarget,
  type EditorShortcutHandlers,
  type KeyboardEventLike,
} from './shortcuts.js';
