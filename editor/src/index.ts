export const EDITOR_DIRECTION = 'rtl' as const;

export { EditorApp, type EditorAppProps } from './App.js';
export { FieldEditor, type ActiveWordAnchor, type FieldEditorProps } from './components/FieldEditor.js';
export { LibraryPanel, type LibraryPanelProps } from './components/LibraryPanel.js';
export {
  PropertiesPanel,
  type PropertiesPanelProps,
  type SelectionTarget,
} from './components/PropertiesPanel.js';
export { StagePreview, type StagePreviewProps, type ZoomMode } from './components/StagePreview.js';
export { TimelineDock, type TimelineDockProps } from './components/TimelineDock.js';
export { THEME_PALETTES, resolveSwatchColor } from './theme/palettes.js';
export {
  KASHIDA_CHAR,
  createDefaultItem,
  createUniqueItemId,
  formatTimecode,
  insertKashida,
} from './utils/itemFactory.js';
