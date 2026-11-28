import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { LibraryPanel } from './components/LibraryPanel.js';
import { PropertiesPanel, type SelectionTarget } from './components/PropertiesPanel.js';
import { StagePreview, type ZoomMode } from './components/StagePreview.js';
import { TimelineDock, type WordTiming } from './components/TimelineDock.js';
import type { ActiveWordAnchor } from './components/FieldEditor.js';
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
}

/** Minimal local RFC 6902 patch applier so UI responds instantaneously before server ack. */
function applyLocalPatch(doc: VideoContent, ops: JsonPatchOp[]): VideoContent {
  const clone = structuredClone(doc) as unknown as Record<string, unknown>;
  for (const op of ops) {
    const parts = op.path
      .split('/')
      .slice(1)
      .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (parts.length === 0) continue;

    let parent: unknown = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      if (Array.isArray(parent)) {
        parent = parent[Number(seg)];
      } else if (parent && typeof parent === 'object') {
        parent = (parent as Record<string, unknown>)[seg];
      }
    }
    const last = parts[parts.length - 1]!;
    if (Array.isArray(parent)) {
      const idx = last === '-' ? parent.length : Number(last);
      if (op.op === 'add') {
        parent.splice(idx, 0, structuredClone(op.value));
      } else if (op.op === 'replace') {
        parent[idx] = structuredClone(op.value);
      } else if (op.op === 'remove') {
        parent.splice(idx, 1);
      }
    } else if (parent && typeof parent === 'object') {
      const rec = parent as Record<string, unknown>;
      if (op.op === 'add' || op.op === 'replace') {
        rec[last] = structuredClone(op.value);
      } else if (op.op === 'remove') {
        delete rec[last];
      }
    }
  }
  return clone as unknown as VideoContent;
}

export const EditorApp: React.FC<EditorAppProps> = ({
  initialClip,
  initialContent = null,
  offline = false,
  selectedWord = null,
  words = [],
  waveformPeaks,
  onPatchDispatched,
}) => {
  const queryClip =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('clip') ?? undefined
      : undefined;

  const [clips, setClips] = useState<string[]>(initialClip ? [initialClip] : ['sample']);
  const [clip, setClip] = useState<string>(initialClip ?? queryClip ?? 'sample');
  const [content, setContent] = useState<VideoContent | null>(initialContent);
  const [revision, setRevision] = useState<number>(initialContent ? 1 : 0);
  const [theme, setTheme] = useState<ThemeName>(initialContent?.meta.theme ?? 'sham-riyada');
  const [zoom, setZoom] = useState<ZoomMode>('fit');
  const [playheadTime, setPlayheadTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selection, setSelection] = useState<SelectionTarget>({ kind: 'none' });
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
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);

  const connRef = useRef<SyncConnection | null>(null);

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
        setContent(resolved);
        setRevision(doc.revision);
        setValidationIssues(doc.valid ? [] : doc.issues);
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
          if (resolved) setContent(resolved);
          setRevision(msg.revision);
          setValidationIssues(msg.valid ? [] : msg.issues);
          break;
        }
        case 'patch':
        case 'external_update': {
          setContent(msg.content);
          setRevision(msg.revision);
          setValidationIssues([]);
          break;
        }
        case 'ack': {
          setRevision(msg.revision);
          break;
        }
        case 'conflict': {
          if (msg.content) setContent(msg.content);
          setRevision(msg.currentRevision);
          setConflictAlert(msg.message);
          break;
        }
        case 'validation_error': {
          if (msg.lastValidContent) setContent(msg.lastValidContent);
          setRevision(msg.revision);
          setValidationIssues(msg.issues);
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
  }, [clip, offline]);

  const dispatchPatch = useCallback(
    (ops: JsonPatchOp[]) => {
      if (!content || ops.length === 0) return;
      onPatchDispatched?.(ops);
      setConflictAlert(null);
      setContent((prev) => (prev ? applyLocalPatch(prev, ops) : prev));
      setRevision((r) => r + 1);
      if (!offline) {
        connRef.current?.sendPatch(ops, revision);
      }
    },
    [content, offline, onPatchDispatched, revision],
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

      dispatchPatch(ops);
      setSelection({ kind: 'item', sceneIdx: activeSceneIdx, itemIdx: existingItems.length });
    },
    [activeSceneIdx, content, dispatchPatch, playheadTime],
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

      dispatchPatch(ops);
      if (wordAnchor) {
        setActiveSelectedWord(wordAnchor);
      }
      setSelection({ kind: 'item', sceneIdx: clampedSceneIdx, itemIdx: existingItems.length });
      setIsPlaying(false);
      setPlayheadTime(at);
    },
    [content, dispatchPatch],
  );

  const handleDeleteItem = useCallback(
    (sceneIdx: number, itemIdx: number) => {
      dispatchPatch([{ op: 'remove', path: `/scenes/${sceneIdx}/items/${itemIdx}` }]);
      setSelection({ kind: 'scene', sceneIdx });
    },
    [dispatchPatch],
  );

  const handleSelectTransition = useCallback(
    (transition: TransitionType) => {
      if (!content || !content.scenes[activeSceneIdx]) return;
      const scene = content.scenes[activeSceneIdx]!;
      const op = scene.transitionIn !== undefined ? 'replace' : 'add';
      dispatchPatch([{ op, path: `/scenes/${activeSceneIdx}/transitionIn`, value: transition }]);
    },
    [activeSceneIdx, content, dispatchPatch],
  );

  const handleAspectChange = useCallback(
    (nextAspect: AspectRatio) => {
      if (!content) return;
      const op = content.meta.aspectRatio !== undefined ? 'replace' : 'add';
      dispatchPatch([{ op, path: '/meta/aspectRatio', value: nextAspect }]);
    },
    [content, dispatchPatch],
  );

  const aspectRatio: AspectRatio = content?.meta.aspectRatio ?? '9:16';
  const duration = content?.meta.duration ?? 20;
  const activeSceneTransition = content?.scenes[activeSceneIdx]?.transitionIn;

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
              setSelection({ kind: 'none' });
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
          <span
            className={`ed-status ${
              validationIssues.length > 0
                ? 'is-error'
                : syncStatus === 'connected'
                  ? 'is-connected'
                  : ''
            }`}
          >
            {validationIssues.length > 0
              ? `أخطاء مخطط (${validationIssues.length})`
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
            <button type="button" className="ed-btn ed-btn-subtle" onClick={() => setConflictAlert(null)}>
              إغلاق
            </button>
          </div>
        )}
        {validationIssues.length > 0 && (
          <div className="ed-banner" role="alert">
            <span>
              ❌ خطأ في ملف المحتوى (يُعرض آخر إصدار صالح): {validationIssues[0]?.path} —{' '}
              {validationIssues[0]?.message}
            </span>
          </div>
        )}
      </div>

      {/* Main 3-Column Workspace (RTL: Right = Library, Center = Stage, Left = Properties) */}
      <main className="ed-workspace">
        <LibraryPanel
          mediaMap={content?.media ?? {}}
          activeSceneTransition={activeSceneTransition}
          onAddComponent={handleAddComponent}
          onSelectTransition={handleSelectTransition}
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
          onPatch={dispatchPatch}
          onDeleteItem={handleDeleteItem}
        />
      </main>

      {/* Bottom Timeline Dock */}
      <TimelineDock
        content={content}
        playheadTime={playheadTime}
        selection={selection}
        words={words}
        waveformPeaks={waveformPeaks}
        selectedWord={activeSelectedWord}
        onSelect={setSelection}
        onSeek={(t) => {
          setIsPlaying(false);
          setPlayheadTime(t);
        }}
        onPatch={dispatchPatch}
        onSelectWord={setActiveSelectedWord}
        onDropComponent={handleDropComponentOnTimeline}
      />
    </div>
  );
};
