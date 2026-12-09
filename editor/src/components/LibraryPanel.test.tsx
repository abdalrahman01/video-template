import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import type { MediaEntry } from '@video-editor/schema';
import { LibraryPanel } from './LibraryPanel.js';
import { MEDIA_DRAG_MIME } from './timeline/types.js';

afterEach(() => {
  cleanup();
});

const SAMPLE_MEDIA: Record<string, MediaEntry> = {
  speaker: { src: 'media/speaker.mp4', audio: true, label: 'المتحدث' },
  broll: { src: 'media/broll.mp4', label: 'لقطة إضافية' },
};

describe('LibraryPanel — Media tab drag & add-to-timeline (FB-003)', () => {
  it('renders "+ إضافة للخط الزمني" button and calls onAddMediaToTimeline with the media key', () => {
    const onAddMediaToTimeline = vi.fn();

    render(
      <LibraryPanel
        mediaMap={SAMPLE_MEDIA}
        offline
        onAddComponent={vi.fn()}
        onSelectTransition={vi.fn()}
        onAddMediaToTimeline={onAddMediaToTimeline}
      />,
    );

    // Switch to media tab
    fireEvent.click(screen.getByRole('tab', { name: /الوسائط/ }));

    const addButtons = screen.getAllByRole('button', { name: '+ إضافة للخط الزمني' });
    expect(addButtons).toHaveLength(2);
    expect(addButtons[0]!.className).toContain('ed-btn');
    expect(addButtons[0]!.className).toContain('ed-btn-subtle');

    fireEvent.click(addButtons[0]!);
    expect(onAddMediaToTimeline).toHaveBeenCalledWith('speaker');

    fireEvent.click(addButtons[1]!);
    expect(onAddMediaToTimeline).toHaveBeenCalledWith('broll');
  });

  it('makes each media card draggable and sets MEDIA_DRAG_MIME and text/plain on dragStart', () => {
    render(
      <LibraryPanel
        mediaMap={SAMPLE_MEDIA}
        offline
        onAddComponent={vi.fn()}
        onSelectTransition={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /الوسائط/ }));

    const brollTitle = screen.getByText('لقطة إضافية');
    const card = brollTitle.closest('.ed-media-card') as HTMLElement | null;
    expect(card).toBeTruthy();
    expect(card!.getAttribute('draggable')).toBe('true');

    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: '' };
    const dragStartEvent = createEvent.dragStart(card!);
    Object.defineProperty(dragStartEvent, 'dataTransfer', { value: dataTransfer });
    fireEvent(card!, dragStartEvent);

    expect(setData).toHaveBeenCalledWith(MEDIA_DRAG_MIME, 'broll');
    expect(setData).toHaveBeenCalledWith('text/plain', 'media:broll');
    expect(dataTransfer.effectAllowed).toBe('copy');
  });
});
