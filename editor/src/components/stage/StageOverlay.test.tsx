import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { STAGE_SIZES, validateContent, type AspectRatio, type VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../../api/syncClient.js';
import { StagePreview, type EngineIframeHandle } from '../StagePreview.js';
import { getSafeZones } from './safeZones.js';
import type { EngineHitItem, EngineItemBounds } from './types.js';

afterEach(() => {
  cleanup();
});

function applyTestPatch(doc: VideoContent, ops: JsonPatchOp[]): VideoContent {
  const clone = structuredClone(doc) as unknown as Record<string, unknown>;
  for (const op of ops) {
    const parts = op.path.split('/').slice(1);
    let parent: unknown = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      parent = Array.isArray(parent) ? parent[Number(seg)] : (parent as Record<string, unknown>)[seg];
    }
    const last = parts[parts.length - 1]!;
    if (Array.isArray(parent)) {
      const idx = Number(last);
      if (op.op === 'add') parent.splice(idx, 0, structuredClone(op.value));
      else if (op.op === 'replace') parent[idx] = structuredClone(op.value);
      else if (op.op === 'remove') parent.splice(idx, 1);
    } else if (parent && typeof parent === 'object') {
      const rec = parent as Record<string, unknown>;
      if (op.op === 'add' || op.op === 'replace') rec[last] = structuredClone(op.value);
      else if (op.op === 'remove') delete rec[last];
    }
  }
  return clone as unknown as VideoContent;
}

function makeStageContent(aspectRatio: AspectRatio = '9:16'): VideoContent {
  return {
    version: 1,
    meta: {
      title: 'اختبار التحرير المباشر على المسرح',
      theme: 'sham-riyada',
      fps: 30,
      duration: 15,
      aspectRatio,
    },
    media: {
      docImg: { src: 'media/doc.png', label: 'صورة وثيقة' },
    },
    scenes: [
      {
        id: 'sc_0',
        layout: 'card',
        from: 0,
        to: 15,
        transitionIn: 'cut',
        items: [
          {
            id: 'sc_0_it_0',
            type: 'hookPill',
            at: 1.0,
            text: 'عنوان تجريبي',
            x: 400,
            y: 900,
            size: 100,
            color: 'danger',
            variant: 'pill',
          },
          {
            id: 'sc_0_it_1',
            type: 'pictureCard',
            at: 1.0,
            image: 'docImg',
            box: [120, 300, 400, 300],
          },
        ],
      },
    ],
  };
}

function createMockEngine(boundsMap: Record<string, EngineItemBounds>): EngineIframeHandle {
  return {
    boundsOf: vi.fn((id: string) => boundsMap[id] ?? null),
    itemsAt: vi.fn((x: number, y: number) => {
      const hits: EngineHitItem[] = [];
      for (const b of Object.values(boundsMap)) {
        if (x >= b.x && x <= b.right && y >= b.y && y <= b.bottom) {
          hits.push({
            id: b.id,
            sceneId: b.sceneId,
            type: b.type,
            layer: b.layer,
            bounds: b,
          });
        }
      }
      return hits;
    }),
  };
}

function mockOverlayRect(el: HTMLElement, stageW: number, stageH: number, scale: number, left = 40, top = 20) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: top,
    left,
    top,
    width: stageW * scale,
    height: stageH * scale,
    right: left + stageW * scale,
    bottom: top + stageH * scale,
    toJSON: () => ({}),
  });
}

describe('Stage Direct Edit (Phase 2 — Step 6)', () => {
  it('hits the exact right item in both 9:16 (1080×1920) and 16:9 (1920×1080) under different scales', () => {
    const cases: ReadonlyArray<{
      readonly aspect: AspectRatio;
      readonly zoom: 0.5 | 0.75 | 1;
      readonly scale: number;
      readonly bounds: Record<string, EngineItemBounds>;
      readonly clickStage: { readonly x: number; readonly y: number };
      readonly expectedItemIdx: number;
    }> = [
      {
        aspect: '9:16',
        zoom: 0.5,
        scale: 0.225,
        bounds: {
          sc_0_it_0: {
            id: 'sc_0_it_0',
            x: 300,
            y: 840,
            width: 300,
            height: 120,
            right: 600,
            bottom: 960,
            sceneId: 'sc_0',
            type: 'hookPill',
            layer: 'underCard',
          },
          sc_0_it_1: {
            id: 'sc_0_it_1',
            x: 120,
            y: 300,
            width: 400,
            height: 300,
            right: 520,
            bottom: 600,
            sceneId: 'sc_0',
            type: 'pictureCard',
            layer: 'card',
          },
        },
        clickStage: { x: 450, y: 900 },
        expectedItemIdx: 0,
      },
      {
        aspect: '16:9',
        zoom: 1,
        scale: 0.45,
        bounds: {
          sc_0_it_0: {
            id: 'sc_0_it_0',
            x: 760,
            y: 480,
            width: 400,
            height: 120,
            right: 1160,
            bottom: 600,
            sceneId: 'sc_0',
            type: 'hookPill',
            layer: 'underCard',
          },
          sc_0_it_1: {
            id: 'sc_0_it_1',
            x: 1300,
            y: 200,
            width: 420,
            height: 300,
            right: 1720,
            bottom: 500,
            sceneId: 'sc_0',
            type: 'pictureCard',
            layer: 'card',
          },
        },
        clickStage: { x: 1500, y: 350 },
        expectedItemIdx: 1,
      },
    ];

    for (const tc of cases) {
      const content = makeStageContent(tc.aspect);
      const engine = createMockEngine(tc.bounds);
      const onSelect = vi.fn();

      const { unmount } = render(
        <StagePreview
          clip="sample"
          theme="sham-riyada"
          aspectRatio={tc.aspect}
          zoom={tc.zoom}
          duration={15}
          playheadTime={2.0}
          isPlaying={false}
          content={content}
          revision={1}
          onSeek={vi.fn()}
          onTogglePlay={vi.fn()}
          onTimeSync={vi.fn()}
          onSelect={onSelect}
          engineApiOverride={engine}
        />,
      );

      const overlay = screen.getByTestId('stage-overlay');
      const stageSize = STAGE_SIZES[tc.aspect];
      const offsetX = 50;
      const offsetY = 30;
      mockOverlayRect(overlay, stageSize.width, stageSize.height, tc.scale, offsetX, offsetY);

      // Click inside target item
      fireEvent.click(overlay, {
        clientX: offsetX + tc.clickStage.x * tc.scale,
        clientY: offsetY + tc.clickStage.y * tc.scale,
      });

      expect(engine.itemsAt).toHaveBeenCalledWith(tc.clickStage.x, tc.clickStage.y, 2.0);
      expect(onSelect).toHaveBeenLastCalledWith(
        { kind: 'item', sceneIdx: 0, itemIdx: tc.expectedItemIdx },
        undefined,
      );

      // Click empty corner -> clears selection
      fireEvent.click(overlay, {
        clientX: offsetX + 10 * tc.scale,
        clientY: offsetY + 10 * tc.scale,
      });
      expect(onSelect).toHaveBeenLastCalledWith({ kind: 'none' });

      unmount();
    }
  });

  it('drags a selected item with magnetic center snapping, shows alignment guides, and emits valid JSON Patch ops', () => {
    const content = makeStageContent('9:16');
    // Stage center X = 540, center Y = 960.
    // Item starts with center at (440, 900): x=290..590 (width 300), y=840..960 (height 120).
    // Dragging by rawDx = +94 (centerX -> 534, within 12px of 540) and rawDy = +56 (centerY -> 956, within 12px of 960)
    // should snap dx to +100 and dy to +60!
    const bounds: Record<string, EngineItemBounds> = {
      sc_0_it_0: {
        id: 'sc_0_it_0',
        x: 290,
        y: 840,
        width: 300,
        height: 120,
        right: 590,
        bottom: 960,
        sceneId: 'sc_0',
        type: 'hookPill',
        layer: 'underCard',
      },
    };
    const engine = createMockEngine(bounds);
    const onPatch = vi.fn();
    const scale = 0.25;

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={0.5}
        duration={15}
        playheadTime={2.0}
        isPlaying={false}
        content={content}
        revision={1}
        selection={{ kind: 'item', sceneIdx: 0, itemIdx: 0 }}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        onPatch={onPatch}
        engineApiOverride={engine}
      />,
    );

    const overlay = screen.getByTestId('stage-overlay');
    mockOverlayRect(overlay, 1080, 1920, scale, 0, 0);

    const selBox = screen.getByTestId('stage-selection-box');
    fireEvent.pointerDown(selBox, { button: 0, clientX: 100, clientY: 200 });
    fireEvent.pointerMove(window, {
      clientX: 100 + 94 * scale,
      clientY: 200 + 56 * scale,
    });

    // Alignment guides should be visible for both vertical (540) and horizontal (960) stage centers
    const guides = screen.getAllByTestId('stage-alignment-guide');
    expect(guides.length).toBe(2);
    expect(guides.some((g) => g.getAttribute('data-orientation') === 'vertical' && g.getAttribute('data-position') === '540')).toBe(true);
    expect(guides.some((g) => g.getAttribute('data-orientation') === 'horizontal' && g.getAttribute('data-position') === '960')).toBe(true);

    fireEvent.pointerUp(window);

    expect(onPatch).toHaveBeenCalledTimes(1);
    const ops = onPatch.mock.calls[0]![0] as JsonPatchOp[];
    expect(ops).toEqual([
      { op: 'replace', path: '/scenes/0/items/0/x', value: 500 },
      { op: 'replace', path: '/scenes/0/items/0/y', value: 960 },
    ]);

    // Verify patched document passes full Zod schema validation
    const patched = applyTestPatch(content, ops);
    expect(validateContent(patched).ok).toBe(true);
  });

  it('resizes from corner handles and emits schema-compliant size and box patches', () => {
    const content = makeStageContent('9:16');
    const bounds: Record<string, EngineItemBounds> = {
      sc_0_it_0: {
        id: 'sc_0_it_0',
        x: 300,
        y: 840,
        width: 200,
        height: 100,
        right: 500,
        bottom: 940,
        sceneId: 'sc_0',
        type: 'hookPill',
        layer: 'underCard',
      },
      sc_0_it_1: {
        id: 'sc_0_it_1',
        x: 120,
        y: 300,
        width: 400,
        height: 300,
        right: 520,
        bottom: 600,
        sceneId: 'sc_0',
        type: 'pictureCard',
        layer: 'card',
      },
    };
    const engine = createMockEngine(bounds);
    const onPatch = vi.fn();
    const scale = 0.5;

    // 1. Resize hookPill (size field: 100 -> 150 when dragging SE by +100px on 200px width)
    const { rerender } = render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={1}
        duration={15}
        playheadTime={2.0}
        isPlaying={false}
        content={content}
        revision={1}
        selection={{ kind: 'item', sceneIdx: 0, itemIdx: 0 }}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        onPatch={onPatch}
        engineApiOverride={engine}
      />,
    );

    const overlay = screen.getByTestId('stage-overlay');
    mockOverlayRect(overlay, 1080, 1920, scale, 0, 0);

    const seHandle = screen.getByTestId('stage-handle-se');
    fireEvent.pointerDown(seHandle, { button: 0, clientX: 250, clientY: 470 });
    fireEvent.pointerMove(window, { clientX: 250 + 100 * scale, clientY: 470 + 50 * scale });
    fireEvent.pointerUp(window);

    expect(onPatch).toHaveBeenCalledTimes(1);
    const sizeOps = onPatch.mock.calls[0]![0] as JsonPatchOp[];
    expect(sizeOps).toEqual([{ op: 'replace', path: '/scenes/0/items/0/size', value: 150 }]);
    expect(validateContent(applyTestPatch(content, sizeOps)).ok).toBe(true);

    // 2. Resize pictureCard (box field: [120, 300, 400, 300] -> [120, 300, 500, 375] on +25% SE drag)
    onPatch.mockClear();
    rerender(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={1}
        duration={15}
        playheadTime={2.0}
        isPlaying={false}
        content={content}
        revision={1}
        selection={{ kind: 'item', sceneIdx: 0, itemIdx: 1 }}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        onPatch={onPatch}
        engineApiOverride={engine}
      />,
    );

    const boxSeHandle = screen.getByTestId('stage-handle-se');
    fireEvent.pointerDown(boxSeHandle, { button: 0, clientX: 260, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 260 + 100 * scale, clientY: 300 + 75 * scale });
    fireEvent.pointerUp(window);

    expect(onPatch).toHaveBeenCalledTimes(1);
    const boxOps = onPatch.mock.calls[0]![0] as JsonPatchOp[];
    expect(boxOps).toEqual([
      { op: 'replace', path: '/scenes/0/items/1/box', value: [120, 300, 500, 375] },
    ]);
    expect(validateContent(applyTestPatch(content, boxOps)).ok).toBe(true);
  });

  it('opens RTL inline text editor on double-click and commits on Enter/blur or cancels on Escape', () => {
    const content = makeStageContent('9:16');
    const bounds: Record<string, EngineItemBounds> = {
      sc_0_it_0: {
        id: 'sc_0_it_0',
        x: 300,
        y: 840,
        width: 320,
        height: 110,
        right: 620,
        bottom: 950,
        sceneId: 'sc_0',
        type: 'hookPill',
        layer: 'underCard',
      },
    };
    const engine = createMockEngine(bounds);
    const onPatch = vi.fn();

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={0.5}
        duration={15}
        playheadTime={2.0}
        isPlaying={false}
        content={content}
        revision={1}
        selection={{ kind: 'item', sceneIdx: 0, itemIdx: 0 }}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        onPatch={onPatch}
        engineApiOverride={engine}
      />,
    );

    // Double-click to open inline editor & commit with Enter
    fireEvent.doubleClick(screen.getByTestId('stage-selection-box'));
    const input = screen.getByTestId('stage-inline-editor') as HTMLInputElement;
    expect(input.getAttribute('dir')).toBe('rtl');
    expect(input.value).toBe('عنوان تجريبي');

    fireEvent.change(input, { target: { value: 'نص محدث مباشرة' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onPatch).toHaveBeenCalledTimes(1);
    const ops = onPatch.mock.calls[0]![0] as JsonPatchOp[];
    expect(ops).toEqual([
      { op: 'replace', path: '/scenes/0/items/0/text', value: 'نص محدث مباشرة' },
    ]);
    expect(validateContent(applyTestPatch(content, ops)).ok).toBe(true);

    // Double-click again & cancel with Escape -> no patch emitted
    onPatch.mockClear();
    fireEvent.doubleClick(screen.getByTestId('stage-selection-box'));
    const input2 = screen.getByTestId('stage-inline-editor') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: 'ملغى' } });
    fireEvent.keyDown(input2, { key: 'Escape' });
    expect(onPatch).not.toHaveBeenCalled();

    // Double-click again & commit on blur
    fireEvent.doubleClick(screen.getByTestId('stage-selection-box'));
    const input3 = screen.getByTestId('stage-inline-editor') as HTMLInputElement;
    fireEvent.change(input3, { target: { value: 'حفظ عند الخروج' } });
    fireEvent.blur(input3);
    expect(onPatch).toHaveBeenCalledWith([
      { op: 'replace', path: '/scenes/0/items/0/text', value: 'حفظ عند الخروج' },
    ]);
  });

  it('toggles safe-zone overlay and renders distinct safe-zone bounds for 9:16 vs 16:9', () => {
    const content916 = makeStageContent('9:16');
    const content169 = makeStageContent('16:9');

    const { rerender } = render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={0.5}
        duration={15}
        playheadTime={1.0}
        isPlaying={false}
        content={content916}
        revision={1}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('stage-safe-zones')).toBeNull();

    const toggleBtn = screen.getByRole('button', { name: 'مناطق الأمان' });
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');

    const zones916 = getSafeZones('9:16');
    const safeWrap916 = screen.getByTestId('stage-safe-zones');
    expect(safeWrap916.getAttribute('data-aspect')).toBe('9:16');
    const socialZone = screen.getByTestId(`stage-safe-zone-${zones916[1]!.id}`);
    expect(Number(socialZone.getAttribute('data-stage-w'))).toBe(zones916[1]!.width);
    expect(Number(socialZone.getAttribute('data-stage-h'))).toBe(zones916[1]!.height);

    // Switch to 16:9 and verify distinct broadcast action/title safe zones
    rerender(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="16:9"
        zoom={0.5}
        duration={15}
        playheadTime={1.0}
        isPlaying={false}
        content={content169}
        revision={2}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
      />,
    );

    const zones169 = getSafeZones('16:9');
    const safeWrap169 = screen.getByTestId('stage-safe-zones');
    expect(safeWrap169.getAttribute('data-aspect')).toBe('16:9');
    const titleZone = screen.getByTestId(`stage-safe-zone-${zones169[1]!.id}`);
    expect(Number(titleZone.getAttribute('data-stage-w'))).toBe(zones169[1]!.width);
    expect(Number(titleZone.getAttribute('data-stage-h'))).toBe(zones169[1]!.height);
    expect(zones916[1]!.width).not.toBe(zones169[1]!.width);
    expect(zones916[1]!.height).not.toBe(zones169[1]!.height);
  });

  it('renders secondary highlight boxes for multi-selected items', () => {
    const content = makeStageContent('9:16');
    const bounds: Record<string, EngineItemBounds> = {
      sc_0_it_0: {
        id: 'sc_0_it_0',
        x: 300,
        y: 840,
        width: 300,
        height: 120,
        right: 600,
        bottom: 960,
        sceneId: 'sc_0',
        type: 'hookPill',
        layer: 'underCard',
      },
      sc_0_it_1: {
        id: 'sc_0_it_1',
        x: 120,
        y: 300,
        width: 400,
        height: 300,
        right: 520,
        bottom: 600,
        sceneId: 'sc_0',
        type: 'pictureCard',
        layer: 'card',
      },
    };
    const engine = createMockEngine(bounds);

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom={0.5}
        duration={15}
        playheadTime={2.0}
        isPlaying={false}
        content={content}
        revision={1}
        selection={{ kind: 'item', sceneIdx: 0, itemIdx: 0 }}
        selectedItemIds={['sc_0_it_0', 'sc_0_it_1']}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        engineApiOverride={engine}
      />,
    );

    expect(screen.getByTestId('stage-selection-box').getAttribute('data-item-id')).toBe('sc_0_it_0');
    const multiBoxes = screen.getAllByTestId('stage-multibox');
    expect(multiBoxes).toHaveLength(1);
    expect(multiBoxes[0]!.getAttribute('data-item-id')).toBe('sc_0_it_1');
  });

  it('anchors the scaled stage iframe at top-left so RTL layout never clips it out of frame', () => {
    const content = makeStageContent('9:16');
    const { container } = render(
      <div dir="rtl">
        <StagePreview
          clip="sample"
          theme="sham-riyada"
          aspectRatio="9:16"
          zoom={0.5}
          duration={15}
          playheadTime={0}
          isPlaying={false}
          content={content}
          revision={1}
          onSeek={vi.fn()}
          onTogglePlay={vi.fn()}
          onTimeSync={vi.fn()}
          engineApiOverride={createMockEngine({})}
        />
      </div>,
    );

    const iframe = container.querySelector('.ed-stage-iframe') as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    expect(iframe!.style.position).toBe('absolute');
    expect(iframe!.style.top).toBe('0px');
    expect(iframe!.style.left).toBe('0px');
    expect(['top left', 'left top']).toContain(iframe!.style.transformOrigin);
  });
});
