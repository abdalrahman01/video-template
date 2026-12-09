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
  FOOTAGE_CLIPBOARD_FORMAT,
  createDeleteFootageCommand,
  createDeleteItemsCommand,
  createDuplicateItemsCommand,
  createMoveItemsToSceneCommand,
  createPasteFootageCommand,
  createPasteFootageCommandWithSelection,
  createPasteItemsCommand,
  createPatchCommand,
  createSplitSceneCommand,
  createUniqueSceneId,
  dedupeValidFootageRefs,
  dedupeValidItemRefs,
  findSceneIndexAtTime,
  getSceneBounds,
  parseClipboardPayload,
  parseFootageClipboardPayload,
  serializeFootageForClipboard,
  serializeItemsForClipboard,
  type ClipboardPayload,
  type EditorCommand,
  type FootageClipboardEntry,
  type FootageClipboardPayload,
  type FootageSelectionRef,
  type ItemRef,
  type ItemSelectionRef,
  type PasteFootageResult,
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
