import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExportModal } from './ExportModal.js';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ExportModal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    cleanup();
  });

  it('renders nothing when open is false', () => {
    const { container } = render(
      <ExportModal open={false} clip="sample" theme="sham-riyada" duration={30} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('disables export start in offline mode and displays notice', () => {
    render(
      <ExportModal
        open
        clip="sample"
        theme="sham-riyada"
        duration={30}
        onClose={vi.fn()}
        offline
      />,
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('غير المتصل');
    const startBtn = screen.getByRole('button', { name: 'بدء التصدير' }) as HTMLButtonElement;
    expect(startBtn.disabled).toBe(true);
  });

  it('submits export options, polls progress, completes, and reveals output folder', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    // 1. POST /api/export/sample
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          jobId: 'exp_abc123',
          status: 'queued',
          job: {
            jobId: 'exp_abc123',
            clip: 'sample',
            status: 'queued',
            quality: 'draft',
            percent: 0,
            frame: 0,
            totalFrames: 0,
            etaSec: null,
            outputPath: null,
            outputRelativePath: 'out/sample_ababil_draft_2-8s.mp4',
            error: null,
          },
        },
        202,
      ),
    );

    // 2. First poll -> rendering at 45%
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        jobId: 'exp_abc123',
        clip: 'sample',
        status: 'rendering',
        quality: 'draft',
        percent: 45,
        frame: 90,
        totalFrames: 200,
        etaSec: 12,
        outputPath: null,
        outputRelativePath: 'out/sample_ababil_draft_2-8s.mp4',
        error: null,
      }),
    );

    // 3. Second poll -> done at 100%
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        jobId: 'exp_abc123',
        clip: 'sample',
        status: 'done',
        quality: 'draft',
        percent: 100,
        frame: 200,
        totalFrames: 200,
        etaSec: 0,
        outputPath: '/project/out/sample_ababil_draft_2-8s.mp4',
        outputRelativePath: 'out/sample_ababil_draft_2-8s.mp4',
        error: null,
      }),
    );

    // 4. Reveal call
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        jobId: 'exp_abc123',
        outputPath: '/project/out/sample_ababil_draft_2-8s.mp4',
        outputRelativePath: 'out/sample_ababil_draft_2-8s.mp4',
        revealed: true,
      }),
    );

    render(
      <ExportModal open clip="sample" theme="ababil" duration={20} onClose={vi.fn()} />,
    );

    // Pick draft quality, custom range 2..8, and 4 workers
    fireEvent.change(screen.getByLabelText('جودة التصدير'), { target: { value: 'draft' } });
    fireEvent.click(screen.getByLabelText('نطاق زمني محدد'));
    fireEvent.change(screen.getByLabelText('من'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('إلى'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('عدد العمال المتوازيين'), { target: { value: '4' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'بدء التصدير' }));
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/export/sample',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          quality: 'draft',
          theme: 'ababil',
          workers: 4,
          from: 2,
          to: 8,
        }),
      }),
    );

    // Advance first poll -> 45% + ETA
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    const progressbar = screen.getByRole('progressbar');
    expect(progressbar.getAttribute('aria-valuenow')).toBe('45');
    expect(screen.getByText('45%')).toBeTruthy();
    expect(screen.getByText(/12 ثانية/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeTruthy();

    // Advance second poll -> done
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByText('اكتمل التصدير بنجاح')).toBeTruthy();
    const revealBtn = screen.getByRole('button', { name: 'فتح مجلد الفيديو' });

    await act(async () => {
      fireEvent.click(revealBtn);
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/export/jobs/exp_abc123/reveal', {
      method: 'POST',
    });
    expect(screen.getByText(/تم تحديد الملف/)).toBeTruthy();
  });

  it('cancels an active export job when clicking إلغاء', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          jobId: 'exp_cancel1',
          status: 'rendering',
          job: {
            jobId: 'exp_cancel1',
            clip: 'sample',
            status: 'rendering',
            quality: 'full',
            percent: 20,
            frame: 40,
            totalFrames: 200,
            etaSec: 18,
            outputPath: null,
            outputRelativePath: 'out/sample_sham-riyada.mp4',
            error: null,
          },
        },
        202,
      ),
    );

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        jobId: 'exp_cancel1',
        clip: 'sample',
        status: 'cancelled',
        quality: 'full',
        percent: 20,
        frame: 40,
        totalFrames: 200,
        etaSec: null,
        outputPath: null,
        outputRelativePath: 'out/sample_sham-riyada.mp4',
        error: null,
      }),
    );

    render(
      <ExportModal open clip="sample" theme="sham-riyada" duration={15} onClose={vi.fn()} />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'بدء التصدير' }));
    });

    const cancelBtn = screen.getByRole('button', { name: 'إلغاء' });
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/export/jobs/exp_cancel1/cancel', {
      method: 'POST',
    });
    expect(screen.getByText('تم إلغاء التصدير')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'بدء التصدير' })).toBeTruthy();
  });
});
