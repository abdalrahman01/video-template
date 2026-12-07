export const EDITOR_DIRECTION = 'rtl' as const;

export { EditorApp, type EditorAppProps } from './App.js';
export { FieldEditor, type ActiveWordAnchor, type FieldEditorProps } from './components/FieldEditor.js';
export { LibraryPanel, type LibraryPanelProps } from './components/LibraryPanel.js';
export {
  PropertiesPanel,
  type PropertiesPanelProps,
  type SelectionTarget,
} from './components/PropertiesPanel.js';
export {
  StagePreview,
  type EngineIframeHandle,
  type StagePreviewProps,
  type ZoomMode,
} from './components/StagePreview.js';
export { StageOverlay, type StageOverlayProps } from './components/stage/StageOverlay.js';
export { getSafeZones } from './components/stage/safeZones.js';
export { collectAlignmentCandidates, snapBoundsPosition } from './components/stage/alignment.js';
export * from './store/index.js';
export { TimelineDock, type TimelineDockProps, type WordTiming } from './components/TimelineDock.js';
export {
  collectFootageSegments,
  collectKeyframeMarkers,
  collectTimelineItems,
  packItemsIntoLanes,
} from './components/timeline/lanePacking.js';
export { collectSnapPoints, snapTime } from './components/timeline/snapping.js';
export {
  COMPONENT_DRAG_MIME,
  type FootageSegment,
  type KeyframeMarker,
  type PackedLanesResult,
  type PackedTimelineItem,
  type SnapPoint,
  type TimelineItemBlock,
} from './components/timeline/types.js';
export { THEME_PALETTES, resolveSwatchColor } from './theme/palettes.js';
export {
  KASHIDA_CHAR,
  createDefaultItem,
  createUniqueItemId,
  formatTimecode,
  insertKashida,
} from './utils/itemFactory.js';
