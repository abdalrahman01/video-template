// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { validateContent, type VideoContent } from '@video-editor/schema';
import { EditorApp } from './App.js';
import type { JsonPatchOp } from './api/syncClient.js';
import type { EngineIframeHandle } from './components/StagePreview.js';

function createFixtureContent(): VideoContent {
  return {
    version: 1,
    meta: {
      title: 'اختبار تكامل المرحلة الثانية',
      duration: 12,
      theme: 'sham-riyada',
      aspectRatio: '9:16',
    },
    media: {
      main: { src: 'media/sample.mp4' },
    },
    scenes: [
      {
        id: 'sc_0',
        from: 0,
        to: 12,
        layout: 'card',
        items: [
          {
            id: 'sc_0_it_0',
            type: 'hookPill',
            text: 'عنوان أولي',
            at: 1,
            out: 5,
            x: 540,
            y: 420,
          },
          {
            id: 'sc_0_it_1',
            type: 'labelBand',
            text: 'شارة',
            at: 2,
            out: 6,
            box: [240, 220, 600, 80],
          },
        ],
      },
    ],
  };
}

function createMockEngine(): EngineIframeHandle {
  return {
    load: vi.fn(),
    seek: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    time: () => 2,
    boundsOf: (id: string) => {
      if (id === 'sc_0_it_0') {
        return {
          id: 'sc_0_it_0',
          x: 240,
          y: 360,
          width: 600,
          height: 120,
          right: 840,
          bottom: 480,
          sceneId: 'sc_0',
          type: 'hookPill',
          layer: 'card',
        };
      }
      if (id === 'sc_0_it_1') {
        return {
          id: 'sc_0_it_1',
          x: 420,
          y: 220,
          width: 240,
          height: 80,
          right: 660,
          bottom: 300,
          sceneId: 'sc_0',
          type: 'labelBand',
          layer: 'card',
        };
      }
      return null;
    },
    itemsAt: (x: number, y: number) => {
      if (x >= 240 && x <= 840 && y >= 360 && y <= 480) {
        return [
          {
            id: 'sc_0_it_0',
            sceneId: 'sc_0',
            type: 'hookPill',
            layer: 'card',
            bounds: {
              id: 'sc_0_it_0',
              x: 240,
              y: 360,
              width: 600,
              height: 120,
              right: 840,
              bottom: 480,
              sceneId: 'sc_0',
              type: 'hookPill',
              layer: 'card',
            },
          },
        ];
      }
      return [];
    },
  };
}

describe('EditorApp — Phase 2 Gate 2 Integration (Stage + Commands + Undo/Redo)', () => {
  afterEach(() => {
    cleanup();
  });

  it('supports adding an item, duplicating, undoing, and redoing via toolbar & keyboard shortcuts', () => {
    const dispatched: JsonPatchOp[][] = [];
    const content = createFixtureContent();
    expect(validateContent(content).ok).toBe(true);

    const { container } = render(
      <EditorApp
        initialClip="sample"
        initialContent={content}
        offline
        engineApiOverride={createMockEngine()}
        onPatchDispatched={(ops) => dispatched.push(ops)}
      />,
    );

    const undoBtn = screen.getByRole('button', { name: 'تراجع' }) as HTMLButtonElement;
    const redoBtn = screen.getByRole('button', { name: 'إعادة' }) as HTMLButtonElement;
    const dupBtn = screen.getByRole('button', { name: 'تكرار' }) as HTMLButtonElement;
    const copyBtn = screen.getByRole('button', { name: 'نسخ' }) as HTMLButtonElement;
    const pasteBtn = screen.getByRole('button', { name: 'لصق' }) as HTMLButtonElement;

    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(true);
    expect(dupBtn.disabled).toBe(true);
    expect(pasteBtn.disabled).toBe(true);

    // Add first component from library -> enables Undo + Duplicate + Copy
    const firstLibBtn = container.querySelector('.ed-lib-card') as HTMLButtonElement | null;
    expect(firstLibBtn).not.toBeNull();
    fireEvent.click(firstLibBtn!);
    expect(dispatched.length).toBe(1);
    expect(undoBtn.disabled).toBe(false);
    expect(dupBtn.disabled).toBe(false);
    expect(copyBtn.disabled).toBe(false);

    // Copy & Paste via toolbar
    fireEvent.click(copyBtn);
    expect(pasteBtn.disabled).toBe(false);
    fireEvent.click(pasteBtn);
    expect(dispatched.length).toBe(2);

    // Duplicate via keyboard shortcut (Cmd+D)
    fireEvent.keyDown(window, { key: 'd', code: 'KeyD', metaKey: true });
    expect(dispatched.length).toBe(3);

    // Undo via keyboard shortcut (Cmd+Z) -> emits inverse remove patch & enables Redo
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    expect(dispatched.length).toBe(4);
    expect(dispatched[3]![0]?.op).toBe('remove');
    expect(redoBtn.disabled).toBe(false);

    // Redo via toolbar -> re-applies add patch
    fireEvent.click(redoBtn);
    expect(dispatched.length).toBe(5);
    expect(dispatched[4]![0]?.op).toBe('add');
    expect(redoBtn.disabled).toBe(true);

    // Undo all 3 edits -> returns to clean undo stack
    fireEvent.click(undoBtn);
    fireEvent.click(undoBtn);
    fireEvent.click(undoBtn);
    expect(undoBtn.disabled).toBe(true);
  });

  it('splits the active scene at playhead and cleanly undoes the split', () => {
    const dispatched: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={createFixtureContent()}
        offline
        engineApiOverride={createMockEngine()}
        onPatchDispatched={(ops) => dispatched.push(ops)}
      />,
    );

    // Move playhead to 5.0s via scrubber
    const scrubber = screen.getByLabelText('مؤشر الزمن');
    fireEvent.change(scrubber, { target: { value: '5' } });

    // Click Split Scene button
    const splitBtn = screen.getByRole('button', { name: 'قص المشهد' });
    fireEvent.click(splitBtn);
    expect(dispatched.length).toBe(1);

    // Undo split
    const undoBtn = screen.getByRole('button', { name: 'تراجع' });
    fireEvent.click(undoBtn);
    expect(dispatched.length).toBe(2);
  });
});
