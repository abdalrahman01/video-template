import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VideoContent } from '@video-editor/schema';
import {
  StagePreview,
  resolvePrimaryAudioTrack,
  toAssetUrl,
  type EngineIframeHandle,
} from './StagePreview.js';

afterEach(() => {
  cleanup();
});

function createMockApi(): EngineIframeHandle & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seek: ReturnType<typeof vi.fn>;
  setMuted: ReturnType<typeof vi.fn>;
  isMuted: ReturnType<typeof vi.fn>;
  setExternalAudio: ReturnType<typeof vi.fn>;
  isExternalAudio: ReturnType<typeof vi.fn>;
  time: ReturnType<typeof vi.fn>;
} {
  let muted = false;
  let externalAudio = false;
  return {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(() => Promise.resolve()),
    setMuted: vi.fn((m: boolean) => {
      muted = m;
    }),
    isMuted: vi.fn(() => muted),
    setExternalAudio: vi.fn((enabled: boolean) => {
      externalAudio = enabled;
    }),
    isExternalAudio: vi.fn(() => externalAudio),
    time: vi.fn(() => 0),
    duration: 15,
  };
}

function makeAudioContent(src = 'media/تجربة.m4a'): VideoContent {
  return {
    version: 1,
    meta: {
      title: 'مقطع بصوت',
      theme: 'sham-riyada',
      fps: 30,
      duration: 15,
      aspectRatio: '9:16',
    },
    media: {
      voice: { src, audio: true, label: 'الصوت الرئيسي' },
    },
    scenes: [{ id: 'sc_0', layout: 'card', from: 0, to: 15, items: [] }],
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

  it('FB-002: plays host <audio> directly with encoded Arabic path, suppresses iframe audio echo, and syncs mute/seek', () => {
    expect(toAssetUrl('media/تجربة.m4a')).toBe(`/assets/media/${encodeURIComponent('تجربة.m4a')}`);
    const content = makeAudioContent('media/تجربة.m4a');
    expect(resolvePrimaryAudioTrack(content)).toMatchObject({
      id: 'voice',
      url: `/assets/media/${encodeURIComponent('تجربة.m4a')}`,
      offset: 0,
    });

    const api = createMockApi();
    const Wrapper: React.FC = () => {
      const [isPlaying, setIsPlaying] = useState(false);
      const [t, setT] = useState(1.5);
      return (
        <StagePreview
          clip="tajruba"
          theme="sham-riyada"
          aspectRatio="9:16"
          zoom="fit"
          duration={15}
          playheadTime={t}
          isPlaying={isPlaying}
          content={content}
          revision={1}
          onSeek={setT}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onTimeSync={setT}
          engineApiOverride={api}
        />
      );
    };

    render(<Wrapper />);

    const audioEl = screen.getByTestId('stage-host-audio') as HTMLAudioElement;
    expect(audioEl.getAttribute('src')).toBe(`/assets/media/${encodeURIComponent('تجربة.m4a')}`);
    expect(api.setExternalAudio).toHaveBeenCalledWith(true);

    Object.defineProperty(audioEl, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(audioEl, 'duration', { value: 15, configurable: true });
    const playSpy = vi.spyOn(audioEl, 'play').mockImplementation(() => Promise.resolve());
    const pauseSpy = vi.spyOn(audioEl, 'pause').mockImplementation(() => undefined);

    // Click Play -> host <audio>.play() invoked synchronously
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(audioEl.currentTime).toBeCloseTo(1.5, 2);
    expect(api.play).toHaveBeenCalledTimes(1);

    // Toggle mute -> updates host <audio>.muted and api.setMuted
    fireEvent.click(screen.getByRole('button', { name: 'كتم الصوت' }));
    expect(audioEl.muted).toBe(true);
    expect(api.setMuted).toHaveBeenCalledWith(true);

    // Scrub -> updates host <audio>.currentTime
    fireEvent.change(screen.getByLabelText('مؤشر الزمن'), { target: { value: '4.2' } });
    expect(audioEl.currentTime).toBeCloseTo(4.2, 2);

    // Click Pause -> pauses host <audio> and iframe engine
    fireEvent.click(screen.getByRole('button', { name: 'إيقاف مؤقت' }));
    expect(pauseSpy).toHaveBeenCalled();
    expect(api.pause).toHaveBeenCalled();
  });

  it('FB-002: shows a clear Arabic notice when host audio autoplay is blocked or fails to load', async () => {
    const content = makeAudioContent('media/sample/audio_000_001.m4a');
    const api = createMockApi();

    render(
      <StagePreview
        clip="sample"
        theme="sham-riyada"
        aspectRatio="9:16"
        zoom="fit"
        duration={15}
        playheadTime={0}
        isPlaying={false}
        content={content}
        revision={1}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onTimeSync={vi.fn()}
        engineApiOverride={api}
      />,
    );

    const audioEl = screen.getByTestId('stage-host-audio') as HTMLAudioElement;
    const blockedErr = new Error('Autoplay blocked');
    blockedErr.name = 'NotAllowedError';
    vi.spyOn(audioEl, 'play').mockRejectedValueOnce(blockedErr);

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));

    const notice = await screen.findByTestId('stage-audio-notice');
    expect(notice.textContent).toContain('تعذّر تشغيل الصوت تلقائياً');

    // Dismissing notice hides it; audio error event shows load error notice
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق تنبيه الصوت' }));
    expect(screen.queryByTestId('stage-audio-notice')).toBeNull();

    fireEvent.error(audioEl);
    expect(screen.getByTestId('stage-audio-notice').textContent).toContain('تعذّر تحميل ملف الصوت');
  });
});
