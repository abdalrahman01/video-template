import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ASPECT_RATIOS,
  THEME_NAMES,
  type AspectRatio,
  type ComponentType,
  type ThemeName,
  type TransitionType,
  type ValidationIssue,
  type VideoContent,
} from '@video-editor/schema';
import {
  connectClipSync,
  fetchClipDocument,
  fetchClips,
  type JsonPatchOp,
  type ServerWsMessage,
  type SyncConnection,
} from './api/syncClient.js';
import { ExportModal } from './components/export/ExportModal.js';
import { LibraryPanel } from './components/LibraryPanel.js';
import { PropertiesPanel, type SelectionTarget } from './components/PropertiesPanel.js';
import {
  StagePreview,
  type EngineIframeHandle,
  type ZoomMode,
} from './components/StagePreview.js';
import { TimelineDock, type WordTiming } from './components/TimelineDock.js';
import type { ActiveWordAnchor } from './components/FieldEditor.js';
import { ValidationPanel } from './components/validation/ValidationPanel.js';
import {
  createEditorStore,
  createPatchCommand,
  handleEditorKeyDown,
  useEditorStore,
  type CommandExecutionResult,
  type FootageSelectionRef,
} from './store/index.js';
import { THEME_PALETTES } from './theme/palettes.js';
import { createDefaultItem, createUniqueItemId } from './utils/itemFactory.js';

export interface EditorAppProps {
  /** Optional initial clip name (defaults to query param ?clip=... or 'sample'). */
  initialClip?: string;
  /** Optional preloaded content (useful for standalone mode & tests). */
  initialContent?: VideoContent | null;
  /** Disable HTTP/WebSocket sync (useful for isolated UI tests). */
  offline?: boolean;
  /** Optional active word anchor (from .words.json in Step 10). */
  selectedWord?: ActiveWordAnchor | null;
  /** Optional spoken word timings (from content/<clip>.words.json). */
  words?: readonly WordTiming[];
  /** Optional normalized audio waveform peaks (0..1). */
  waveformPeaks?: readonly number[];
  /** Optional callback fired whenever JSON Patch ops are dispatched. */
  onPatchDispatched?: (ops: JsonPatchOp[]) => void;
  /** Optional engine handle override (useful for deterministic stage tests). */
  engineApiOverride?: EngineIframeHandle | null;
}

export const EditorApp: React.FC<EditorAppProps> = ({
  initialClip,
  initialContent = null,
  offline = false,
  selectedWord = null,
  words = [],
  waveformPeaks,
  onPatchDispatched,
  engineApiOverride,
}) => {
  const queryClip =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('clip') ?? undefined
      : undefined;

  const storeRef = useRef<ReturnType<typeof createEditorStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = createEditorStore({
      content: initialContent,
      revision: initialContent ? 1 : 0,
    });
  }
  const store = storeRef.current;

  const content = useEditorStore(store, (s) => s.content);
  const revision = useEditorStore(store, (s) => s.revision);
  const selection = useEditorStore(store, (s) => s.selection);
  const selectedItems = useEditorStore(store, (s) => s.selectedItems);
  const selectedFootage = useEditorStore(store, (s) => s.selectedFootage);
  const undoCount = useEditorStore(store, (s) => s.undoStack.length);
  const redoCount = useEditorStore(store, (s) => s.redoStack.length);
  const hasClipboard = useEditorStore(store, (s) => s.clipboard !== null);

  const [clips, setClips] = useState<string[]>(initialClip ? [initialClip] : ['sample']);
  const [clip, setClip] = useState<string>(initialClip ?? queryClip ?? 'sample');
  const [theme, setTheme] = useState<ThemeName>(initialContent?.meta.theme ?? 'sham-riyada');
  const [zoom, setZoom] = useState<ZoomMode>('fit');
  const [playheadTime, setPlayheadTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [activeSelectedWord, setActiveSelectedWord] = useState<ActiveWordAnchor | null>(
    selectedWord,
  );
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'connected' | 'disconnected'>(
    offline ? 'connected' : 'connecting',
  );

  useEffect(() => {
    setActiveSelectedWord(selectedWord);
  }, [selectedWord]);

  const [conflictAlert, setConflictAlert] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [loadedWaveformPeaks, setLoadedWaveformPeaks] = useState<number[] | undefined>(undefined);
  const effectiveWaveformPeaks = waveformPeaks ?? loadedWaveformPeaks;

  const connRef = useRef<SyncConnection | null>(null);

  const commitCommandResult = useCallback(
    (result: CommandExecutionResult | null, baseRevision: number) => {
      if (!result || result.ops.length === 0) return;
      onPatchDispatched?.(result.ops);
      setConflictAlert(null);
      if (!offline) {
        connRef.current?.sendPatch(result.ops, baseRevision);
      }
    },
    [offline, onPatchDispatched],
  );

  // Load clip list once
  useEffect(() => {
    if (offline) return;
    void fetchClips()
      .then((list) => {
        if (list.length > 0) {
          setClips(list);
          if (!list.includes(clip) && !initialClip && !queryClip) {
            setClip(list[0]!);
          }
        }
      })
      .catch(() => {
        // Keep default list if server is temporarily unavailable
      });
  }, [offline]);

  // Connect live WebSocket + fetch initial clip document
  useEffect(() => {
    if (offline) return;
    let active = true;

    void fetchClipDocument(clip)
      .then((doc) => {
        if (!active) return;
        const resolved = doc.valid ? doc.content : doc.lastValidContent;
        store.hydrate(resolved, doc.revision);
        setValidationIssues(doc.valid ? [] : doc.issues);
        setParseError(doc.valid ? null : (doc.parseError ?? null));
        if (resolved?.meta.theme) setTheme(resolved.meta.theme);
      })
      .catch(() => {
        // Handled by connection badge
      });

    const handleWsMessage = (msg: ServerWsMessage) => {
      if (!active) return;
      switch (msg.type) {
        case 'init': {
          const resolved = msg.valid ? msg.content : msg.lastValidContent;
          if (resolved) store.hydrate(resolved, msg.revision);
          setValidationIssues(msg.valid ? [] : msg.issues);
          setParseError(msg.valid ? null : (msg.parseError ?? null));
          break;
        }
        case 'patch':
        case 'external_update': {
          store.applyExternalUpdate(msg.content, msg.revision);
          setValidationIssues([]);
          setParseError(null);
          break;
        }
        case 'ack': {
          const current = store.getState().content;
          if (current) {
            store.applyExternalUpdate(current, msg.revision);
          }
          break;
        }
        case 'conflict': {
          if (msg.content) {
            store.applyExternalUpdate(msg.content, msg.currentRevision);
          }
          setConflictAlert(msg.message);
          break;
        }
        case 'validation_error': {
          if (msg.lastValidContent) {
            store.applyExternalUpdate(msg.lastValidContent, msg.revision);
          }
          setValidationIssues(msg.issues);
          setParseError(msg.parseError ?? null);
          break;
        }
        case 'invalid': {
          setValidationIssues(msg.issues);
          break;
        }
        default:
          break;
      }
    };

    const conn = connectClipSync(clip, {
      onStatusChange: (st) => {
        if (active) setSyncStatus(st);
      },
      onMessage: handleWsMessage,
    });
    connRef.current = conn;

    return () => {
      active = false;
      conn.close();
      connRef.current = null;
    };
  }, [clip, offline, store]);

  const dispatchPatch = useCallback(
    (ops: JsonPatchOp[], labelAr = 'تعديل') => {
      if (ops.length === 0) return;
      const baseRevision = store.getState().revision;
      const result = store.execute(createPatchCommand(labelAr, ops));
      commitCommandResult(result, baseRevision);
    },
    [commitCommandResult, store],
  );

  // Determine active scene index from selection or playheadTime
  const activeSceneIdx = (() => {
    if (!content || content.scenes.length === 0) return 0;
    if (selection.kind === 'scene' || selection.kind === 'item') {
      return Math.min(selection.sceneIdx, content.scenes.length - 1);
    }
    const idx = content.scenes.findIndex(
      (s) => playheadTime >= s.from && (s.to == null || playheadTime <= s.to),
    );
    return idx >= 0 ? idx : 0;
  })();

  const handleSelect = useCallback(
    (target: SelectionTarget, opts?: { additive?: boolean }) => {
      store.setSelection(target, opts);
    },
    [store],
  );

  const handleSelectFootage = useCallback(
    (ref: FootageSelectionRef, opts?: { additive?: boolean }) => {
      store.setFootageSelection(ref, opts);
    },
    [store],
  );

  const handleUndo = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.undo();
    commitCommandResult(result, baseRevision);
  }, [commitCommandResult, store]);

  const handleRedo = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.redo();
    commitCommandResult(result, baseRevision);
  }, [commitCommandResult, store]);

  const handleCopy = useCallback(() => {
    const text = store.copySelected();
    if (text && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {
        // Fallback to in-store clipboard silently
      });
    }
  }, [store]);

  const handleCut = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.cutSelected();
    const text = store.getState().clipboard;
    if (text && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {
        // Fallback to in-store clipboard silently
      });
    }
    commitCommandResult(result, baseRevision);
  }, [commitCommandResult, store]);

  const handlePaste = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.pasteAt(playheadTime, { preferredSceneIdx: activeSceneIdx });
    commitCommandResult(result, baseRevision);
  }, [activeSceneIdx, commitCommandResult, playheadTime, store]);

  const handleDuplicate = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.duplicateSelected();
    commitCommandResult(result, baseRevision);
  }, [commitCommandResult, store]);

  const handleDeleteSelected = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.deleteSelected();
    commitCommandResult(result, baseRevision);
  }, [commitCommandResult, store]);

  const handleSplitScene = useCallback(() => {
    const baseRevision = store.getState().revision;
    const result = store.splitSceneAt(activeSceneIdx, playheadTime);
    commitCommandResult(result, baseRevision);
  }, [activeSceneIdx, commitCommandResult, playheadTime, store]);

  // Global keyboard shortcuts (Undo/Redo, Copy/Cut/Paste, Duplicate, Delete, Split, Play/Pause)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      handleEditorKeyDown(event, {
        onUndo: handleUndo,
        onRedo: handleRedo,
        onCopy: handleCopy,
        onCut: handleCut,
        onPaste: handlePaste,
        onDuplicate: handleDuplicate,
        onDelete: handleDeleteSelected,
        onSplitScene: handleSplitScene,
        onTogglePlay: () => setIsPlaying((p) => !p),
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleCopy,
    handleCut,
    handleDeleteSelected,
    handleDuplicate,
    handlePaste,
    handleRedo,
    handleSplitScene,
    handleUndo,
  ]);

  const handleAddComponent = useCallback(
    (type: ComponentType) => {
      if (!content || content.scenes.length === 0) return;
      const scene = content.scenes[activeSceneIdx];
      if (!scene) return;
      const id = createUniqueItemId(content, activeSceneIdx, type);
      const firstMediaKey = Object.keys(content.media ?? {})[0];
      const itemAt = Math.max(scene.from, playheadTime);
      const newItem = createDefaultItem(type, itemAt, id, firstMediaKey);
      const existingItems = scene.items ?? [];

      const ops: JsonPatchOp[] = scene.items
        ? [{ op: 'add', path: `/scenes/${activeSceneIdx}/items/-`, value: newItem }]
        : [{ op: 'add', path: `/scenes/${activeSceneIdx}/items`, value: [newItem] }];

      dispatchPatch(ops, `إضافة ${type}`);
      store.setSelection({ kind: 'item', sceneIdx: activeSceneIdx, itemIdx: existingItems.length });
    },
    [activeSceneIdx, content, dispatchPatch, playheadTime, store],
  );

  const handleDropComponentOnTimeline = useCallback(
    (
      type: ComponentType,
      at: number,
      targetSceneIdx: number,
      wordAnchor?: ActiveWordAnchor,
    ) => {
      if (!content || content.scenes.length === 0) return;
      const clampedSceneIdx = Math.max(0, Math.min(targetSceneIdx, content.scenes.length - 1));
      const scene = content.scenes[clampedSceneIdx];
      if (!scene) return;
      const id = createUniqueItemId(content, clampedSceneIdx, type);
      const firstMediaKey = Object.keys(content.media ?? {})[0];
      const baseItem = createDefaultItem(type, at, id, firstMediaKey);
      const newItem = wordAnchor
        ? { ...baseItem, wordRef: { wordIndex: wordAnchor.wordIndex, offset: 0 } }
        : baseItem;
      const existingItems = scene.items ?? [];

      const ops: JsonPatchOp[] = scene.items
        ? [{ op: 'add', path: `/scenes/${clampedSceneIdx}/items/-`, value: newItem }]
        : [{ op: 'add', path: `/scenes/${clampedSceneIdx}/items`, value: [newItem] }];

      dispatchPatch(ops, `إسقاط ${type} على الخط الزمني`);
      if (wordAnchor) {
        setActiveSelectedWord(wordAnchor);
      }
      store.setSelection({
        kind: 'item',
        sceneIdx: clampedSceneIdx,
        itemIdx: existingItems.length,
      });
      setIsPlaying(false);
      setPlayheadTime(at);
    },
    [content, dispatchPatch, store],
  );

  const addMediaToScene = useCallback(
    (mediaKey: string, targetSceneIdx: number, at: number) => {
      if (!content || content.scenes.length === 0) return;
      const clampedSceneIdx = Math.max(0, Math.min(targetSceneIdx, content.scenes.length - 1));
      const scene = content.scenes[clampedSceneIdx];
      if (!scene) return;

      const sceneEnd = scene.to ?? content.meta.duration;
      const rawAt = Number.isFinite(at) ? at : scene.from;
      const clampedAt =
        Math.round(Math.max(scene.from, Math.min(rawAt, Math.max(scene.from, sceneEnd - 0.1))) * 100) /
        100;
      const newCut = { media: mediaKey, at: clampedAt };

      let ops: JsonPatchOp[];
      if (!scene.footage) {
        ops = [{ op: 'add', path: `/scenes/${clampedSceneIdx}/footage`, value: newCut }];
      } else {
        const existingCuts = Array.isArray(scene.footage) ? scene.footage : [scene.footage];
        const nextCuts = [
          ...existingCuts.map((c) => ({ ...c, at: c.at ?? scene.from })),
          newCut,
        ].sort((a, b) => (a.at ?? scene.from) - (b.at ?? scene.from));
        ops = [{ op: 'replace', path: `/scenes/${clampedSceneIdx}/footage`, value: nextCuts }];
      }

      dispatchPatch(ops, `إضافة الوسيط ${mediaKey} إلى الخط الزمني`);
      store.setSelection({ kind: 'scene', sceneIdx: clampedSceneIdx });
    },
    [content, dispatchPatch, store],
  );

  const handleAddMediaToTimeline = useCallback(
    (mediaKey: string) => {
      if (!content || content.scenes.length === 0) return;
      const scene = content.scenes[activeSceneIdx];
      if (!scene) return;
      const targetAt = Math.max(scene.from, playheadTime);
      addMediaToScene(mediaKey, activeSceneIdx, targetAt);
    },
    [activeSceneIdx, addMediaToScene, content, playheadTime],
  );

  const handleDropMediaOnTimeline = useCallback(
    (mediaKey: string, at: number, targetSceneIdx: number) => {
      addMediaToScene(mediaKey, targetSceneIdx, at);
    },
    [addMediaToScene],
  );

  const handleDeleteItem = useCallback(
    (sceneIdx: number, itemIdx: number) => {
      dispatchPatch([{ op: 'remove', path: `/scenes/${sceneIdx}/items/${itemIdx}` }], 'حذف عنصر');
      store.setSelection({ kind: 'scene', sceneIdx });
    },
    [dispatchPatch, store],
  );

  const handleSelectTransition = useCallback(
    (transition: TransitionType) => {
      if (!content || !content.scenes[activeSceneIdx]) return;
      const scene = content.scenes[activeSceneIdx]!;
      const op = scene.transitionIn !== undefined ? 'replace' : 'add';
      dispatchPatch(
        [{ op, path: `/scenes/${activeSceneIdx}/transitionIn`, value: transition }],
        'تغيير الانتقال',
      );
    },
    [activeSceneIdx, content, dispatchPatch],
  );

  const handleAspectChange = useCallback(
    (nextAspect: AspectRatio) => {
      if (!content) return;
      const op = content.meta.aspectRatio !== undefined ? 'replace' : 'add';
      dispatchPatch([{ op, path: '/meta/aspectRatio', value: nextAspect }], 'تغيير مقاس الشاشة');
    },
    [content, dispatchPatch],
  );

  const selectedItemIds = useMemo(() => {
    if (!content) return [];
    const ids: string[] = [];
    for (const ref of selectedItems) {
      const id = ref.itemId ?? content.scenes[ref.sceneIdx]?.items?.[ref.itemIdx]?.id;
      if (id) ids.push(id);
    }
    return ids;
  }, [content, selectedItems]);

  const hasSelectedItem = selectedItems.length > 0 || selection.kind === 'item';
  const hasAnySelection = hasSelectedItem || selectedFootage.length > 0;
  const aspectRatio: AspectRatio = content?.meta.aspectRatio ?? '9:16';
  const duration = content?.meta.duration ?? 20;
  const activeSceneTransition = content?.scenes[activeSceneIdx]?.transitionIn;

  const handleMediaUploaded = useCallback(() => {
    if (offline) return;
    void fetchClipDocument(clip)
      .then((doc) => {
        const resolved = doc.valid ? doc.content : doc.lastValidContent;
        if (resolved) store.applyExternalUpdate(resolved, doc.revision);
      })
      .catch(() => {
        // WS update will also synchronize
      });
  }, [clip, offline, store]);

  const handleWaveformReady = useCallback((_mediaKey: string, peaks: number[]) => {
    if (peaks.length > 0) {
      setLoadedWaveformPeaks(peaks);
    }
  }, []);

  const hasValidationError = Boolean(parseError) || validationIssues.length > 0;

  return (
    <div className="ed-shell" dir="rtl" lang="ar" data-editor-theme={theme}>
      {/* Top Header Toolbar */}
      <header className="ed-header">
        <div className="ed-header-group">
          <span className="ed-brand">محرر شام الريادة</span>
          <select
            aria-label="اختيار المقطع"
            className="ed-select"
            value={clip}
            onChange={(e) => {
              setClip(e.target.value);
              store.clearSelection();
              setPlayheadTime(0);
              setIsPlaying(false);
            }}
          >
            {clips.map((c) => (
              <option key={c} value={c}>
                content/{c}.json
              </option>
            ))}
          </select>
        </div>

        {/* Command History & Edit Actions */}
        <div className="ed-header-group" role="toolbar" aria-label="أوامر التحرير">
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={undoCount === 0}
            title="تراجع (⌘Z)"
            aria-label="تراجع"
            onClick={handleUndo}
          >
            ↶ تراجع
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={redoCount === 0}
            title="إعادة (⇧⌘Z)"
            aria-label="إعادة"
            onClick={handleRedo}
          >
            ↷ إعادة
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={!hasAnySelection}
            title="نسخ (⌘C)"
            aria-label="نسخ"
            onClick={handleCopy}
          >
            نسخ
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={!hasAnySelection}
            title="قص (⌘X)"
            aria-label="قص"
            onClick={handleCut}
          >
            قص
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={!hasClipboard}
            title="لصق عند المؤشر (⌘V)"
            aria-label="لصق"
            onClick={handlePaste}
          >
            لصق
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={!hasSelectedItem}
            title="تكرار (⌘D)"
            aria-label="تكرار"
            onClick={handleDuplicate}
          >
            تكرار
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            disabled={!content || content.scenes.length === 0}
            title="قص المشهد عند مؤشر التشغيل (S)"
            aria-label="قص المشهد"
            onClick={handleSplitScene}
          >
            قص المشهد
          </button>
        </div>

        <div className="ed-header-group">
          <label className="ed-subtitle" htmlFor="ed-aspect-select">
            المقاس:
          </label>
          <select
            id="ed-aspect-select"
            aria-label="مقاس الشاشة"
            className="ed-select"
            value={aspectRatio}
            onChange={(e) => handleAspectChange(e.target.value as AspectRatio)}
          >
            {ASPECT_RATIOS.map((ar) => (
              <option key={ar} value={ar}>
                {ar === '9:16' ? 'عمودي 9:16' : 'أفقي 16:9'}
              </option>
            ))}
          </select>

          <label className="ed-subtitle" htmlFor="ed-theme-select">
            الهوية:
          </label>
          <select
            id="ed-theme-select"
            aria-label="الهوية البصرية"
            className="ed-select"
            value={theme}
            onChange={(e) => setTheme(e.target.value as ThemeName)}
          >
            {THEME_NAMES.map((t) => (
              <option key={t} value={t}>
                {THEME_PALETTES[t].labelAr}
              </option>
            ))}
          </select>

          <label className="ed-subtitle" htmlFor="ed-zoom-select">
            التكبير:
          </label>
          <select
            id="ed-zoom-select"
            aria-label="تكبير المسرح"
            className="ed-select"
            value={String(zoom)}
            onChange={(e) => {
              const v = e.target.value;
              setZoom(v === 'fit' ? 'fit' : (Number(v) as ZoomMode));
            }}
          >
            <option value="fit">ملاءمة</option>
            <option value="0.5">50%</option>
            <option value="0.75">75%</option>
            <option value="1">100%</option>
          </select>
        </div>

        <div className="ed-header-group">
          <button
            type="button"
            className="ed-btn"
            aria-label="تصدير الفيديو"
            title="تصدير الفيديو بصيغة MP4"
            onClick={() => setExportModalOpen(true)}
          >
            ⬇ تصدير
          </button>
          <span
            className={`ed-status ${
              hasValidationError
                ? 'is-error'
                : syncStatus === 'connected'
                  ? 'is-connected'
                  : ''
            }`}
          >
            {hasValidationError
              ? `أخطاء مخطط (${validationIssues.length || 1})`
              : syncStatus === 'connected'
                ? `متصل · v${revision}`
                : syncStatus === 'connecting'
                  ? 'جاري الاتصال...'
                  : 'غير متصل'}
          </span>
        </div>
      </header>

      {/* Alerts (Conflict or Schema Validation Error) */}
      <div className="ed-banner-wrap">
        {conflictAlert && (
          <div className="ed-banner is-warn" role="alert">
            <span>⚠️ {conflictAlert}</span>
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              onClick={() => setConflictAlert(null)}
            >
              إغلاق
            </button>
          </div>
        )}
        <ValidationPanel
          clip={clip}
          parseError={parseError}
          issues={validationIssues}
          hasLastValidContent={content !== null}
        />
      </div>

      {/* Main 3-Column Workspace (RTL: Right = Library, Center = Stage, Left = Properties) */}
      <main className="ed-workspace">
        <LibraryPanel
          clip={clip}
          offline={offline}
          mediaMap={content?.media ?? {}}
          activeSceneTransition={activeSceneTransition}
          onAddComponent={handleAddComponent}
          onSelectTransition={handleSelectTransition}
          onMediaUploaded={handleMediaUploaded}
          onWaveformReady={handleWaveformReady}
          onAddMediaToTimeline={handleAddMediaToTimeline}
        />

        <StagePreview
          clip={clip}
          theme={theme}
          aspectRatio={aspectRatio}
          zoom={zoom}
          duration={duration}
          playheadTime={playheadTime}
          isPlaying={isPlaying}
          content={content}
          revision={revision}
          selection={selection}
          selectedItemIds={selectedItemIds}
          onSelect={handleSelect}
          onPatch={(ops) => dispatchPatch(ops, 'تعديل على المسرح')}
          engineApiOverride={engineApiOverride}
          onSeek={(t) => {
            setIsPlaying(false);
            setPlayheadTime(t);
          }}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onTimeSync={setPlayheadTime}
        />

        <PropertiesPanel
          content={content}
          selection={selection}
          theme={theme}
          playheadTime={playheadTime}
          selectedWord={activeSelectedWord}
          onPatch={(ops) => dispatchPatch(ops, 'تعديل خاصية')}
          onDeleteItem={handleDeleteItem}
        />
      </main>

      {/* Bottom Timeline Dock */}
      <TimelineDock
        content={content}
        playheadTime={playheadTime}
        selection={selection}
        selectedItems={selectedItems}
        selectedFootage={selectedFootage}
        hasClipboard={hasClipboard}
        words={words}
        waveformPeaks={effectiveWaveformPeaks}
        selectedWord={activeSelectedWord}
        onSelect={handleSelect}
        onSelectFootage={handleSelectFootage}
        onCopy={handleCopy}
        onCut={handleCut}
        onPaste={handlePaste}
        onDelete={handleDeleteSelected}
        onSeek={(t) => {
          setIsPlaying(false);
          setPlayheadTime(t);
        }}
        onPatch={(ops) => dispatchPatch(ops, 'تعديل على الخط الزمني')}
        onSelectWord={setActiveSelectedWord}
        onDropComponent={handleDropComponentOnTimeline}
        onDropMedia={handleDropMediaOnTimeline}
      />

      <ExportModal
        open={exportModalOpen}
        clip={clip}
        theme={theme}
        duration={duration}
        onClose={() => setExportModalOpen(false)}
        offline={offline}
      />
    </div>
  );
};
