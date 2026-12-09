import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StagePreview, type EngineIframeHandle } from './StagePreview.js';

afterEach(() => {
  cleanup();
});

function createMockApi(): EngineIframeHandle & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seek: ReturnType<typeof vi.fn>;
  setMuted: ReturnType<typeof vi.fn>;
  isMuted: ReturnType<typeof vi.fn>;
  time: ReturnType<typeof vi.fn>;
} {
  let muted = false;
  return {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(() => Promise.resolve()),
    setMuted: vi.fn((m: boolean) => {
      muted = m;
    }),
    isMuted: vi.fn(() => muted),
    time: vi.fn(() => 0),
    duration: 15,
  };
}

describe('StagePreview — audio playback, transport sync, and mute control', () => {
  it('calls api.play() synchronously on Play click and api.pause() on Pause click', () => {
    const api = createMockApi();

    const Wrapper: React.FC = () => {
      const [isPlaying, setIsPlaying] = useState(false);
      const [t, setT] = useState(0);
      return (
        <StagePreview
          clip="sample"
          theme="sham-riyada"
          aspectRatio="9:16"
          zoom="fit"
          duration={15}
          playheadTime={t}
          isPlaying={isPlaying}
          content={null}
          revision={1}
          onSeek={setT}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onTimeSync={setT}
          engineApiOverride={api}
        />
      );
    };

    render(<Wrapper />);
    api.play.mockClear();
    api.pause.mockClear();

    const playBtn = screen.getByRole('button', { name: 'تشغيل' });
    fireEvent.click(playBtn);

    expect(api.play).toHaveBeenCalledTimes(1);
    expect(api.setMuted).toHaveBeenCalledWith(false);

    const pauseBtn = screen.getByRole('button', { name: 'إيقاف مؤقت' });
    fireEvent.click(pauseBtn);

    expect(api.pause).toHaveBeenCalledTimes(1);
  });

  it('toggles mute button with Arabic aria-label and invokes api.setMuted', () => {
    const api = createMockApi();
    const onTogglePlay = vi.fn();

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom="fit"
        duration={15}
        playheadTime={0}
        isPlaying={false}
        content={null}
        revision={1}
        onSeek={vi.fn()}
        onTogglePlay={onTogglePlay}
        onTimeSync={vi.fn()}
        engineApiOverride={api}
      />,
    );

    const muteBtn = screen.getByRole('button', { name: 'كتم الصوت' });
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false');
    expect(muteBtn.textContent).toBe('🔊');

    fireEvent.click(muteBtn);

    const unmuteBtn = screen.getByRole('button', { name: 'إلغاء كتم الصوت' });
    expect(unmuteBtn.getAttribute('aria-pressed')).toBe('true');
    expect(unmuteBtn.textContent).toBe('🔇');
    expect(api.setMuted).toHaveBeenCalledWith(true);

    fireEvent.click(unmuteBtn);
    expect(api.setMuted).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'كتم الصوت' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('syncs seek(t) when scrubbing or stepping and sets allow="autoplay" on iframe', () => {
    const api = createMockApi();
    const onSeek = vi.fn();

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom="fit"
        duration={15}
        playheadTime={2}
        isPlaying={false}
        content={null}
        revision={1}
        onSeek={onSeek}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        engineApiOverride={api}
      />,
    );

    const iframe = screen.getByTitle('معاينة المقطع sample');
    expect(iframe.getAttribute('allow')).toBe('autoplay');

    api.seek.mockClear();
    const scrubber = screen.getByLabelText('مؤشر الزمن');
    fireEvent.change(scrubber, { target: { value: '4.5' } });

    expect(api.seek).toHaveBeenCalledWith(4.5);
    expect(onSeek).toHaveBeenCalledWith(4.5);

    api.seek.mockClear();
    fireEvent.click(screen.getByTitle('تقديم 0.1 ثانية'));
    expect(api.seek).toHaveBeenCalledWith(2.1);
    expect(onSeek).toHaveBeenCalledWith(2.1);
  });
});
