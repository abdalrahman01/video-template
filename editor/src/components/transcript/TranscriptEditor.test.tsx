// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AI_STUDIO_WORDS_PROMPT, type WordTimingEntry } from '@video-editor/schema';
import { TranscriptEditor } from './TranscriptEditor.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_WORDS: WordTimingEntry[] = [
  { text: 'بسم', start: 0.125, end: 0.475, confidence: 0.99 },
  { text: 'الله', start: 0.5, end: 0.925, confidence: 0.97 },
  { text: 'الرحمن', start: 1.0, end: 1.65 },
];

describe('TranscriptEditor', () => {
  it('renders words in RTL and triggers onSeek and onSelectWord when a word is clicked', () => {
    const onSelectWord = vi.fn();
    const onSeek = vi.fn();
    const onSaveWords = vi.fn();

    render(
      <TranscriptEditor
        clip="sample"
        words={SAMPLE_WORDS}
        playheadTime={0.6}
        selectedWord={{ wordIndex: 0, text: 'بسم', start: 0.125 }}
        onSelectWord={onSelectWord}
        onSeek={onSeek}
        onSaveWords={onSaveWords}
      />,
    );

    const container = screen.getByTestId('transcript-editor');
    expect(container.getAttribute('dir')).toBe('rtl');

    // Word 1 ("الله") should be active at playheadTime=0.6
    const word1Row = container.querySelector('[data-word-index="1"]');
    expect(word1Row?.getAttribute('data-active')).toBe('true');

    // Click word 2 ("الرحمن")
    fireEvent.click(screen.getByText('الرحمن'));

    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(1.0);
    expect(onSelectWord).toHaveBeenCalledTimes(1);
    expect(onSelectWord).toHaveBeenCalledWith({
      wordIndex: 2,
      text: 'الرحمن',
      start: 1.0,
    });
  });

  it('editing a word text and saving strictly preserves exact start and end timestamps', async () => {
    const onSaveWords = vi.fn().mockResolvedValue(undefined);

    render(
      <TranscriptEditor
        clip="sample"
        words={SAMPLE_WORDS}
        playheadTime={0}
        onSelectWord={vi.fn()}
        onSeek={vi.fn()}
        onSaveWords={onSaveWords}
      />,
    );

    // Open inline edit mode for word 0 ("بسم")
    fireEvent.click(screen.getByRole('button', { name: 'تعديل الكلمة بسم' }));

    const input = screen.getByLabelText('تعديل نص الكلمة رقم 1');
    fireEvent.change(input, { target: { value: 'بِسْمِ' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => {
      expect(onSaveWords).toHaveBeenCalledTimes(1);
    });

    const savedWords = onSaveWords.mock.calls[0]?.[0] as WordTimingEntry[];
    expect(savedWords).toHaveLength(3);
    expect(savedWords[0]).toEqual({
      text: 'بِسْمِ',
      start: 0.125,
      end: 0.475,
      confidence: 0.99,
    });
    expect(savedWords[1]).toEqual(SAMPLE_WORDS[1]);
    expect(savedWords[2]).toEqual(SAMPLE_WORDS[2]);
  });

  it('imports words from pasted Google AI Studio fenced JSON and shows Arabic errors for invalid paste', async () => {
    const onSaveWords = vi.fn().mockResolvedValue(undefined);

    render(
      <TranscriptEditor
        clip="sample"
        words={[]}
        playheadTime={0}
        onSelectWord={vi.fn()}
        onSeek={vi.fn()}
        onSaveWords={onSaveWords}
      />,
    );

    const textarea = screen.getByLabelText(/لصق مخرجات Google AI Studio/i);

    // Invalid paste -> instant Arabic error
    fireEvent.change(textarea, { target: { value: '{ invalid json' } });
    const errorBanner = screen.getByTestId('transcript-import-error');
    expect(errorBanner.textContent).toContain('خطأ');

    // Valid fenced JSON paste -> import
    const fencedOutput = `\`\`\`json
{
  "version": 1,
  "language": "ar",
  "words": [
    { "text": "أهلاً", "start": 0.0, "end": 0.4 },
    { "text": "وسهلاً", "start": 0.45, "end": 0.95 }
  ]
}
\`\`\``;

    fireEvent.change(textarea, { target: { value: fencedOutput } });
    expect(screen.queryByTestId('transcript-import-error')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'استيراد التفريغ' }));

    await waitFor(() => {
      expect(onSaveWords).toHaveBeenCalledTimes(1);
    });

    expect(onSaveWords).toHaveBeenCalledWith([
      { text: 'أهلاً', start: 0.0, end: 0.4 },
      { text: 'وسهلاً', start: 0.45, end: 0.95 },
    ]);
  });

  it('copies AI_STUDIO_WORDS_PROMPT to clipboard when clicking the prompt helper button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <TranscriptEditor
        clip="sample"
        words={SAMPLE_WORDS}
        playheadTime={0}
        onSelectWord={vi.fn()}
        onSeek={vi.fn()}
        onSaveWords={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'نسخ قالب الطلب لـ Google AI Studio' }),
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText).toHaveBeenCalledWith(AI_STUDIO_WORDS_PROMPT);
    expect(screen.getByRole('status').textContent).toContain('تم نسخ قالب الطلب');
  });
});
