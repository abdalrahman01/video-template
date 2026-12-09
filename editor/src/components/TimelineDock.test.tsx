import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import type { VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';
import { EditorApp } from '../App.js';
import { createEditorStore, useEditorStore } from '../store/index.js';
import { TimelineDock, type WordTiming } from './TimelineDock.js';
import {
  collectFootageSegments,
  collectTimelineItems,
  packFootageIntoLanes,
  packItemsIntoLanes,
} from './timeline/lanePacking.js';
import { COMPONENT_DRAG_MIME, MEDIA_DRAG_MIME } from './timeline/types.js';

afterEach(() => {
  cleanup();
});

const SAMPLE_WORDS: WordTiming[] = [
  { wordIndex: 0, text: 'بسم', start: 0.5, end: 1.0 },
  { wordIndex: 1, text: 'الله', start: 1.1, end: 1.6 },
  { wordIndex: 2, text: 'العلم', start: 5.0, end: 5.6 },
  { wordIndex: 3, text: 'نور', start: 11.2, end: 11.8 },
];

function makeMultiTrackContent(): VideoContent {
  return {
    version: 1,
    meta: {
      title: 'اختبار الخط الزمني متعدد المسارات',
      theme: 'sham-riyada',
      fps: 30,
      duration: 20,
      aspectRatio: '9:16',
    },
    media: {
      speaker: { src: 'media/speaker.mp4', audio: true, label: 'المتحدث' },
      broll: { src: 'media/broll.mp4', label: 'لقطة إضافية' },
      docImg: { src: 'media/doc.png', label: 'صورة وثيقة' },
    },
    scenes: [
      {
        id: 'sc_0',
        layout: 'card',
        from: 0,
        to: 10,
        transitionIn: 'cut',
        footage: [
          { media: 'speaker', at: 0, offset: 0 },
          { media: 'broll', at: 6, offset: 1.5 },
        ],
        mediaBox: [{ at: 2, box: 'wide' }],
        assembly: [{ at: 4, y: -40, scale: 0.95 }],
        items: [
          {
            id: 'it_hook',
            type: 'hookPill',
            at: 2.0,
            out: 5.0,
            text: 'عنوان خطاف',
          },
          {
            id: 'it_overlap_1',
            type: 'labelBand',
            at: 3.0,
            out: 7.0,
            text: 'شريط متزامن',
          },
          {
            id: 'it_overlap_2',
            type: 'wordFade',
            at: 3.5,
            out: 6.0,
            text: 'كلمة متلاشية',
          },
          {
            id: 'it_seq',
            type: 'pictureCard',
            at: 5.0,
            out: 8.0,
            image: 'docImg',
          },
        ],
      },
      {
        id: 'sc_1',
        layout: 'full',
        from: 10,
        to: 20,
        transitionIn: 'lightLeak',
        footage: { media: 'speaker', offset: 10 },
        items: [
          {
            id: 'it_no_out',
            type: 'hookPill',
            at: 12.0,
            text: 'عنصر بدون نهاية صريحة',
          },
        ],
      },
    ],
  };
}

describe('Phase 2 Step 5 — Multi-track Timeline (TimelineDock)', () => {
  it('renders all 5 tracks (scenes+transitions, footage, keyframes, items, words+waveform)', () => {
    const content = makeMultiTrackContent();
    render(
      <TimelineDock
        content={content}
        playheadTime={2}
        selection={{ kind: 'none' }}
        words={SAMPLE_WORDS}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
      />,
    );

    // Track 1: Scenes & transition marker on scene 1 (lightLeak)
    const scenesTrack = screen.getByTestId('timeline-scenes-track');
    expect(scenesTrack.querySelector('.ed-scene-block.is-card')).toBeTruthy();
    expect(scenesTrack.querySelector('.ed-scene-block.is-full')).toBeTruthy();
    expect(screen.getByTestId('transition-marker-1')).toBeTruthy();
    expect(screen.queryByTestId('transition-marker-0')).toBeNull();

    // Track 2: Footage cuts (2 in scene 0 + 1 in scene 1 = 3)
    const footageTrack = screen.getByTestId('timeline-footage-track');
    expect(footageTrack.querySelectorAll('.ed-footage-block').length).toBe(3);

    // Track 3: Keyframes (1 mediaBox + 1 assembly)
    const keyframesTrack = screen.getByTestId('timeline-keyframes-track');
    expect(keyframesTrack.querySelectorAll('.ed-keyframe-diamond.is-mediaBox').length).toBe(1);
    expect(keyframesTrack.querySelectorAll('.ed-keyframe-diamond.is-assembly').length).toBe(1);

    // Track 4: Items
    expect(screen.getByTestId('timeline-item-it_hook')).toBeTruthy();

    // Track 5: Words & Canvas Waveform
    const wordsTrack = screen.getByTestId('timeline-words-track');
    expect(wordsTrack.querySelector('canvas.ed-waveform-canvas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'العلم' })).toBeTruthy();
  });

  it('auto-packs overlapping items into non-overlapping lanes and reuses lanes for sequential items', () => {
    const content = makeMultiTrackContent();
    const packed = packItemsIntoLanes(collectTimelineItems(content));

    // it_hook (2..5), it_overlap_1 (3..7), it_overlap_2 (3.5..6) overlap simultaneously -> 3 lanes
    expect(packed.laneCount).toBe(3);

    const byId = new Map(packed.items.map((it) => [it.id, it]));
    const hookLane = byId.get('it_hook')!.lane;
    const ov1Lane = byId.get('it_overlap_1')!.lane;
    const ov2Lane = byId.get('it_overlap_2')!.lane;
    const seqLane = byId.get('it_seq')!.lane;

    // All three simultaneous items must have distinct lanes
    expect(new Set([hookLane, ov1Lane, ov2Lane]).size).toBe(3);

    // it_seq starts at 5.0 right when it_hook ends at 5.0 -> reuses hookLane (lane 0)
    expect(seqLane).toBe(hookLane);

    // Verify no two items in the same lane overlap
    for (let i = 0; i < packed.items.length; i++) {
      for (let j = i + 1; j < packed.items.length; j++) {
        const a = packed.items[i]!;
        const b = packed.items[j]!;
        if (a.lane === b.lane) {
          expect(a.end <= b.start + 1e-6 || b.end <= a.start + 1e-6).toBe(true);
        }
      }
    }
  });

  it('dragging an item block horizontally updates `at` (and shifts `out`) with exact JSON Patch values', () => {
    const content = makeMultiTrackContent();
    const onPatch = vi.fn<(ops: JsonPatchOp[]) => void>();

    render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        words={SAMPLE_WORDS}
        initialPxPerSecond={100}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
        onPatch={onPatch}
      />,
    );

    // Disable magnetic snapping to assert exact pixel-to-seconds drag math (100 px/s)
    fireEvent.click(screen.getByRole('button', { name: /التصاق/ }));

    const hookBlock = screen.getByTestId('timeline-item-it_hook');
    const bodyBtn = hookBlock.querySelector('.ed-item-chip')!;

    // In RTL, moving pointer LEFT (-150px) advances time forward by +1.5s (2.0 -> 3.5, out 5.0 -> 6.5)
    fireEvent.pointerDown(bodyBtn, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 350 });
    fireEvent.pointerUp(window, { clientX: 350 });

    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith([
      { op: 'replace', path: '/scenes/0/items/0/at', value: 3.5 },
      { op: 'replace', path: '/scenes/0/items/0/out', value: 6.5 },
    ]);
  });

  it('magnetically snaps dragged item `at` to nearby spoken word boundary when snapping is enabled', () => {
    const content = makeMultiTrackContent();
    const onPatch = vi.fn<(ops: JsonPatchOp[]) => void>();

    render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        words={SAMPLE_WORDS}
        initialPxPerSecond={100}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
        onPatch={onPatch}
      />,
    );

    // Snapping is enabled by default.
    // Drag it_hook from 2.0 by +2.95s (-295px in RTL) -> raw 4.95s, within 10px of word "العلم" at 5.0s
    const hookBlock = screen.getByTestId('timeline-item-it_hook');
    const bodyBtn = hookBlock.querySelector('.ed-item-chip')!;

    fireEvent.pointerDown(bodyBtn, { clientX: 600 });
    fireEvent.pointerMove(window, { clientX: 305 });
    fireEvent.pointerUp(window, { clientX: 305 });

    expect(onPatch).toHaveBeenCalledWith([
      { op: 'replace', path: '/scenes/0/items/0/at', value: 5 },
      { op: 'replace', path: '/scenes/0/items/0/out', value: 8 },
    ]);
  });

  it('resizing start and end handles updates `at` and `out` via RFC 6902 JSON Patch', () => {
    const content = makeMultiTrackContent();
    const onPatch = vi.fn<(ops: JsonPatchOp[]) => void>();

    render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        words={[]}
        initialPxPerSecond={100}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
        onPatch={onPatch}
      />,
    );

    // Disable snapping for exact pixel-delta check
    fireEvent.click(screen.getByRole('button', { name: /التصاق/ }));

    // 1. Resize end handle of it_hook (has explicit out: 5.0 -> drag left -125px => out: 6.25)
    const hookBlock = screen.getByTestId('timeline-item-it_hook');
    const endHandle = hookBlock.querySelector('.ed-item-handle.is-end')!;
    fireEvent.pointerDown(endHandle, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 375 });
    fireEvent.pointerUp(window, { clientX: 375 });

    expect(onPatch).toHaveBeenLastCalledWith([
      { op: 'replace', path: '/scenes/0/items/0/out', value: 6.25 },
    ]);

    // 2. Resize start handle of it_hook (at: 2.0 -> drag left -50px => at: 2.5)
    const startHandle = hookBlock.querySelector('.ed-item-handle.is-start')!;
    fireEvent.pointerDown(startHandle, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 450 });
    fireEvent.pointerUp(window, { clientX: 450 });

    expect(onPatch).toHaveBeenLastCalledWith([
      { op: 'replace', path: '/scenes/0/items/0/at', value: 2.5 },
    ]);

    // 3. Resize end handle of it_no_out (scene 1, item 0, no explicit out -> defaults to sceneEnd 20)
    // Drag right +200px in RTL => 20 - 2.0 = 18.0 with op: 'add'
    const noOutBlock = screen.getByTestId('timeline-item-it_no_out');
    const noOutEndHandle = noOutBlock.querySelector('.ed-item-handle.is-end')!;
    fireEvent.pointerDown(noOutEndHandle, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 300 });
    fireEvent.pointerUp(window, { clientX: 300 });

    expect(onPatch).toHaveBeenLastCalledWith([
      { op: 'add', path: '/scenes/1/items/0/out', value: 18 },
    ]);
  });

  it('drops a component from LibraryPanel onto the timeline at exact timestamp and onto a word with wordRef', () => {
    const patches: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={makeMultiTrackContent()}
        offline
        words={SAMPLE_WORDS}
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // 1. Drop onto a specific word ("نور" at 11.2s in scene 1)
    const wordBtn = screen.getByRole('button', { name: 'نور' });
    const wordDropData = {
      getData: (mime: string) => (mime === COMPONENT_DRAG_MIME ? 'verseBlock' : ''),
    };
    fireEvent.drop(wordBtn, { dataTransfer: wordDropData });

    const wordDropOp = patches[patches.length - 1]![0]!;
    expect(wordDropOp.op).toBe('add');
    expect(wordDropOp.path).toBe('/scenes/1/items/-');
    expect(wordDropOp.value).toMatchObject({
      type: 'verseBlock',
      at: 11.2,
      wordRef: { wordIndex: 3, offset: 0 },
    });

    // 2. Drop onto timeline canvas at an exact RTL coordinate
    // Default zoom is 64 px/s, duration 20s => width 1280px
    const canvas = screen.getByTestId('timeline-canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 1280,
      width: 1280,
      top: 0,
      bottom: 200,
      height: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Disable snapping so 1280 - 1024 = 256px / 64 px/s = exactly 4.0s (in scene 0)
    fireEvent.click(screen.getByRole('button', { name: /التصاق/ }));

    const canvasDropData = {
      getData: (mime: string) => (mime === COMPONENT_DRAG_MIME ? 'labelBand' : ''),
    };
    const dropEvent = createEvent.drop(canvas);
    Object.defineProperty(dropEvent, 'clientX', { value: 1024 });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: canvasDropData });
    fireEvent(canvas, dropEvent);

    const canvasDropOp = patches[patches.length - 1]![0]!;
    expect(canvasDropOp.op).toBe('add');
    expect(canvasDropOp.path).toBe('/scenes/0/items/-');
    expect(canvasDropOp.value).toMatchObject({
      type: 'labelBand',
      at: 4,
    });
  });

  it('selecting a word on the timeline enables "ربط: <كلمة>" in PropertiesPanel, and zoom/scrub work', () => {
    const patches: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={makeMultiTrackContent()}
        offline
        words={SAMPLE_WORDS}
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // Click word "العلم" (5.0s) in timeline -> becomes selectedWord for PropertiesPanel
    fireEvent.click(screen.getByRole('button', { name: 'العلم' }));

    // Select an item (hookPill) -> PropertiesPanel shows "ربط: العلم"
    const hookBlock = screen.getByTestId('timeline-item-it_hook');
    fireEvent.click(hookBlock.querySelector('.ed-item-chip')!);
    const linkBtns = screen.getAllByRole('button', { name: 'ربط: العلم' });
    fireEvent.click(linkBtns[0]!);

    expect(patches[patches.length - 1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/scenes/0/items/0/at', value: 5 }),
        expect.objectContaining({
          path: '/scenes/0/items/0/wordRef',
          value: { wordIndex: 2, offset: 0 },
        }),
      ]),
    );

    // Zoom in increases canvas width
    const canvas = screen.getByTestId('timeline-canvas');
    const initialWidth = parseInt(canvas.style.width, 10);
    fireEvent.click(screen.getByRole('button', { name: 'تكبير الخط الزمني' }));
    const zoomedWidth = parseInt(canvas.style.width, 10);
    expect(zoomedWidth).toBeGreaterThan(initialWidth);
  });

  it('FB-001: clicking an item, scene, footage, or keyframe calls onSelect without calling onSeek, while ruler still seeks', () => {
    const content = makeMultiTrackContent();
    const onSelect = vi.fn();
    const onSeek = vi.fn();

    render(
      <TimelineDock
        content={content}
        playheadTime={7.5}
        selection={{ kind: 'none' }}
        words={SAMPLE_WORDS}
        initialPxPerSecond={100}
        onSelect={onSelect}
        onSeek={onSeek}
      />,
    );

    // 1. Click an item block
    const hookBlock = screen.getByTestId('timeline-item-it_hook');
    fireEvent.click(hookBlock.querySelector('.ed-item-chip')!);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'item', sceneIdx: 0, itemIdx: 0 });
    expect(onSeek).not.toHaveBeenCalled();

    // 2. Click a scene block
    const scenesTrack = screen.getByTestId('timeline-scenes-track');
    const secondSceneBtn = scenesTrack.querySelectorAll('.ed-scene-block')[1]!;
    fireEvent.click(secondSceneBtn);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'scene', sceneIdx: 1 });
    expect(onSeek).not.toHaveBeenCalled();

    // 3. Click a footage block
    const footageTrack = screen.getByTestId('timeline-footage-track');
    const footageBtn = footageTrack.querySelectorAll('.ed-footage-block')[1]!;
    fireEvent.click(footageBtn);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'scene', sceneIdx: 0 });
    expect(onSeek).not.toHaveBeenCalled();

    // 4. Click a keyframe marker
    const keyframesTrack = screen.getByTestId('timeline-keyframes-track');
    const keyframeBtn = keyframesTrack.querySelector('.ed-keyframe-diamond')!;
    fireEvent.click(keyframeBtn);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'scene', sceneIdx: 0 });
    expect(onSeek).not.toHaveBeenCalled();

    // 5. Clicking on the time ruler STILL calls onSeek
    const canvas = screen.getByTestId('timeline-canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 2000,
      width: 2000,
      top: 0,
      bottom: 200,
      height: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const ruler = screen.getByTestId('timeline-ruler');
    // In RTL with 100 px/s and right=2000: clientX=1700 => 300px => 3.0s
    fireEvent.pointerDown(ruler, { clientX: 1700 });
    expect(onSeek).toHaveBeenCalledWith(3);
  });

  it('FB-003: dropping media with MEDIA_DRAG_MIME on footage track or canvas calls onDropMedia with exact time and sceneIdx', () => {
    const content = makeMultiTrackContent();
    const onDropMedia = vi.fn();

    render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        words={[]}
        initialPxPerSecond={100}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
        onDropMedia={onDropMedia}
      />,
    );

    // Disable snapping for exact coordinate verification
    fireEvent.click(screen.getByRole('button', { name: /التصاق/ }));

    const canvas = screen.getByTestId('timeline-canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 2000,
      width: 2000,
      top: 0,
      bottom: 200,
      height: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Drop on footage track at 12.5s (RTL: 2000 - 750 = 1250px / 100 px/s = 12.5s -> scene 1)
    const footageTrack = screen.getByTestId('timeline-footage-track');
    const dropEvent = createEvent.drop(footageTrack);
    Object.defineProperty(dropEvent, 'clientX', { value: 750 });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: {
        getData: (mime: string) =>
          mime === MEDIA_DRAG_MIME ? 'broll' : mime === 'text/plain' ? 'media:broll' : '',
      },
    });
    fireEvent(footageTrack, dropEvent);

    expect(onDropMedia).toHaveBeenCalledTimes(1);
    expect(onDropMedia).toHaveBeenCalledWith('broll', 12.5, 1);

    // Drop on timeline canvas using text/plain fallback at 4.0s (RTL: 2000 - 1600 = 400px -> scene 0)
    const fallbackDrop = createEvent.drop(canvas);
    Object.defineProperty(fallbackDrop, 'clientX', { value: 1600 });
    Object.defineProperty(fallbackDrop, 'dataTransfer', {
      value: {
        getData: (mime: string) => (mime === 'text/plain' ? 'media:speaker' : ''),
      },
    });
    fireEvent(canvas, fallbackDrop);

    expect(onDropMedia).toHaveBeenCalledTimes(2);
    expect(onDropMedia).toHaveBeenLastCalledWith('speaker', 4, 0);
  });

  it('FB-004: clicking a footage cut selects it visually without seeking, and dragging updates `at` with sorted JSON Patch', () => {
    const content = makeMultiTrackContent();
    const onSelect = vi.fn();
    const onSeek = vi.fn();
    const onPatch = vi.fn<(ops: JsonPatchOp[]) => void>();

    render(
      <TimelineDock
        content={content}
        playheadTime={3}
        selection={{ kind: 'none' }}
        words={[]}
        initialPxPerSecond={100}
        onSelect={onSelect}
        onSeek={onSeek}
        onPatch={onPatch}
      />,
    );

    // Disable snapping for exact pixel-to-seconds verification (100 px/s)
    fireEvent.click(screen.getByRole('button', { name: /التصاق/ }));

    // 1. Click second footage cut in scene 0 (broll @ 6s) -> highlights with is-selected, selects scene 0, does not seek
    const brollCut = screen.getByTestId('timeline-footage-0-1');
    fireEvent.click(brollCut);
    expect(brollCut.classList.contains('is-selected')).toBe(true);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'scene', sceneIdx: 0 });
    expect(onSeek).not.toHaveBeenCalled();

    // 2. Drag broll cut (at: 6) rightward (+250px in RTL => -2.5s => at: 3.5s)
    fireEvent.pointerDown(brollCut, { clientX: 400 });
    fireEvent.pointerMove(window, { clientX: 650 });
    fireEvent.pointerUp(window, { clientX: 650 });

    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith([
      {
        op: 'replace',
        path: '/scenes/0/footage',
        value: [
          { media: 'speaker', at: 0, offset: 0 },
          { media: 'broll', at: 3.5, offset: 1.5 },
        ],
      },
    ]);

    // 3. Drag single-object footage in scene 1 (from: 10, to: 20) leftward (-200px in RTL => +2.0s => at: 12.0s)
    const scene1Cut = screen.getByTestId('timeline-footage-1-0');
    fireEvent.pointerDown(scene1Cut, { clientX: 600 });
    fireEvent.pointerMove(window, { clientX: 400 });
    fireEvent.pointerUp(window, { clientX: 400 });

    expect(onPatch).toHaveBeenLastCalledWith([
      {
        op: 'replace',
        path: '/scenes/1/footage',
        value: { media: 'speaker', offset: 10, at: 12 },
      },
    ]);
  });

  it('FB-004: packs overlapping footage cuts with the same `at` into distinct clickable lanes', () => {
    const content = makeMultiTrackContent();
    content.scenes[0]!.footage = [
      { media: 'speaker', at: 0, offset: 0 },
      { media: 'broll', at: 0, offset: 0 },
    ];

    const packed = packFootageIntoLanes(collectFootageSegments(content));
    expect(packed.laneCount).toBe(2);

    render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        words={[]}
        initialPxPerSecond={100}
        onSelect={vi.fn()}
        onSeek={vi.fn()}
      />,
    );

    const cut0 = screen.getByTestId('timeline-footage-0-0');
    const cut1 = screen.getByTestId('timeline-footage-0-1');
    expect(cut0.getAttribute('data-lane')).toBe('0');
    expect(cut1.getAttribute('data-lane')).toBe('1');
    expect(parseFloat(cut0.style.width)).toBeGreaterThanOrEqual(50);
    expect(parseFloat(cut1.style.width)).toBeGreaterThanOrEqual(50);
  });

  it('FB-006: Shift+Click multi-selects items and footage cuts, highlights all selected, and shows selection count badge', () => {
    const content = makeMultiTrackContent();
    const store = createEditorStore({ content });

    const StatefulTimeline: React.FC = () => {
      const doc = useEditorStore(store, (s) => s.content);
      const selection = useEditorStore(store, (s) => s.selection);
      const selectedItems = useEditorStore(store, (s) => s.selectedItems);
      const selectedFootage = useEditorStore(store, (s) => s.selectedFootage);
      const hasClipboard = useEditorStore(store, (s) => s.clipboard !== null);

      return (
        <TimelineDock
          content={doc}
          playheadTime={12}
          selection={selection}
          selectedItems={selectedItems}
          selectedFootage={selectedFootage}
          hasClipboard={hasClipboard}
          words={SAMPLE_WORDS}
          onSelect={(target, opts) => store.setSelection(target, opts)}
          onSelectFootage={(ref, opts) => store.setFootageSelection(ref, opts)}
          onCopy={() => {
            store.copySelected();
          }}
          onCut={() => {
            store.cutSelected();
          }}
          onPaste={() => {
            store.pasteAt(12);
          }}
          onDelete={() => {
            store.deleteSelected();
          }}
          onSeek={vi.fn()}
        />
      );
    };

    render(<StatefulTimeline />);

    // 1. Click first item, then Shift+Click second item
    const item0 = screen.getByTestId('timeline-item-it_hook');
    const item1 = screen.getByTestId('timeline-item-it_overlap_1');

    fireEvent.click(item0.querySelector('.ed-item-chip')!);
    expect(item0.classList.contains('is-selected')).toBe(true);
    expect(item1.classList.contains('is-selected')).toBe(false);
    expect(screen.queryByTestId('timeline-selection-badge')).toBeNull();

    fireEvent.pointerDown(item1.querySelector('.ed-item-chip')!, { shiftKey: true });
    fireEvent.click(item1.querySelector('.ed-item-chip')!, { shiftKey: true });
    expect(item0.classList.contains('is-selected')).toBe(true);
    expect(item1.classList.contains('is-selected')).toBe(true);
    expect(screen.getByTestId('timeline-selection-badge').textContent).toBe('محدد: 2');

    // 2. Click first footage cut, then Shift+Click second footage cut
    const cut0 = screen.getByTestId('timeline-footage-0-0');
    const cut1 = screen.getByTestId('timeline-footage-0-1');

    fireEvent.click(cut0);
    expect(cut0.classList.contains('is-selected')).toBe(true);
    expect(cut1.classList.contains('is-selected')).toBe(false);
    expect(item0.classList.contains('is-selected')).toBe(false);
    expect(screen.queryByTestId('timeline-selection-badge')).toBeNull();

    fireEvent.pointerDown(cut1, { shiftKey: true });
    fireEvent.click(cut1, { shiftKey: true });
    expect(cut0.classList.contains('is-selected')).toBe(true);
    expect(cut1.classList.contains('is-selected')).toBe(true);
    expect(screen.getByTestId('timeline-selection-badge').textContent).toBe('محدد: 2');
  });

  it('FB-006: timeline clipboard buttons (قص، نسخ، لصق، حذف) toggle disabled state and invoke callbacks', () => {
    const content = makeMultiTrackContent();
    const onCut = vi.fn();
    const onCopy = vi.fn();
    const onPaste = vi.fn();
    const onDelete = vi.fn();

    const { rerender } = render(
      <TimelineDock
        content={content}
        playheadTime={0}
        selection={{ kind: 'none' }}
        selectedItems={[]}
        selectedFootage={[]}
        hasClipboard={false}
        onSelect={vi.fn()}
        onSelectFootage={vi.fn()}
        onCut={onCut}
        onCopy={onCopy}
        onPaste={onPaste}
        onDelete={onDelete}
        onSeek={vi.fn()}
      />,
    );

    const cutBtn = screen.getByTestId('timeline-btn-cut') as HTMLButtonElement;
    const copyBtn = screen.getByTestId('timeline-btn-copy') as HTMLButtonElement;
    const pasteBtn = screen.getByTestId('timeline-btn-paste') as HTMLButtonElement;
    const deleteBtn = screen.getByTestId('timeline-btn-delete') as HTMLButtonElement;

    expect(cutBtn.disabled).toBe(true);
    expect(copyBtn.disabled).toBe(true);
    expect(pasteBtn.disabled).toBe(true);
    expect(deleteBtn.disabled).toBe(true);

    // Rerender with multi-selected footage and clipboard ready
    rerender(
      <TimelineDock
        content={content}
        playheadTime={12}
        selection={{ kind: 'scene', sceneIdx: 0 }}
        selectedItems={[]}
        selectedFootage={[
          { sceneIdx: 0, cutIdx: 0 },
          { sceneIdx: 0, cutIdx: 1 },
        ]}
        hasClipboard={true}
        onSelect={vi.fn()}
        onSelectFootage={vi.fn()}
        onCut={onCut}
        onCopy={onCopy}
        onPaste={onPaste}
        onDelete={onDelete}
        onSeek={vi.fn()}
      />,
    );

    expect(cutBtn.disabled).toBe(false);
    expect(copyBtn.disabled).toBe(false);
    expect(pasteBtn.disabled).toBe(false);
    expect(deleteBtn.disabled).toBe(false);
    expect(screen.getByTestId('timeline-selection-badge').textContent).toBe('محدد: 2');

    fireEvent.click(cutBtn);
    fireEvent.click(copyBtn);
    fireEvent.click(pasteBtn);
    fireEvent.click(deleteBtn);

    expect(onCut).toHaveBeenCalledTimes(1);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
