import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ThemeName } from '@video-editor/schema';

export type ExportQualityOption = 'full' | 'draft';
export type ExportWorkersOption = 0 | 2 | 4;

export interface ExportJobSnapshot {
  jobId: string;
  clip: string;
  status: 'queued' | 'building' | 'rendering' | 'done' | 'error' | 'cancelled';
  quality: ExportQualityOption;
  percent: number;
  frame: number;
  totalFrames: number;
  etaSec: number | null;
  outputPath: string | null;
  outputRelativePath: string | null;
  error: string | null;
}

export interface ExportModalProps {
  open: boolean;
  clip: string;
  theme: ThemeName;
  duration: number;
  onClose: () => void;
  offline?: boolean;
}

const POLL_INTERVAL_MS = 500;

function formatEtaArabic(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec)) {
    return 'جارٍ الحساب...';
  }
  const secs = Math.max(0, Math.round(etaSec));
  if (secs < 60) {
    return `${secs} ثانية`;
  }
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins} دقيقة و ${rem} ثانية` : `${mins} دقيقة`;
}

function statusLabelArabic(status: ExportJobSnapshot['status']): string {
  switch (status) {
    case 'queued':
      return 'في قائمة الانتظار...';
    case 'building':
      return 'جارٍ تجهيز ملف العرض...';
    case 'rendering':
      return 'جارٍ تصدير الفيديو...';
    case 'done':
      return 'اكتمل التصدير بنجاح';
    case 'cancelled':
      return 'تم إلغاء التصدير';
    case 'error':
      return 'حدث خطأ أثناء التصدير';
  }
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  clip,
  theme,
  duration,
  onClose,
  offline = false,
}) => {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(1)) : 10;

  const [quality, setQuality] = useState<ExportQualityOption>('full');
  const [rangeMode, setRangeMode] = useState<'full' | 'custom'>('full');
  const [fromSec, setFromSec] = useState<string>('0');
  const [toSec, setToSec] = useState<string>(String(safeDuration));
  const [workers, setWorkers] = useState<ExportWorkersOption>(0);

  const [job, setJob] = useState<ExportJobSnapshot | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [revealing, setRevealing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [revealNotice, setRevealNotice] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef<boolean>(true);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPollTimer();
    };
  }, [clearPollTimer]);

  useEffect(() => {
    if (open) {
      setToSec(String(safeDuration));
      setErrorMessage(null);
      setRevealNotice(null);
    } else {
      clearPollTimer();
    }
  }, [open, safeDuration, clearPollTimer]);

  const isRunning =
    submitting ||
    (job !== null &&
      (job.status === 'queued' || job.status === 'building' || job.status === 'rendering'));

  const pollJob = useCallback(
    async (jobId: string) => {
      try {
        const res = await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}`, {
          cache: 'no-store',
        });
        if (!mountedRef.current) return;
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setErrorMessage(data.error ?? 'تعذر متابعة حالة التصدير');
          return;
        }
        const nextJob = (await res.json()) as ExportJobSnapshot;
        if (!mountedRef.current) return;
        setJob(nextJob);
        if (nextJob.status === 'error') {
          setErrorMessage(nextJob.error ?? 'فشل التصدير');
          return;
        }
        if (
          nextJob.status === 'queued' ||
          nextJob.status === 'building' ||
          nextJob.status === 'rendering'
        ) {
          pollTimerRef.current = setTimeout(() => {
            void pollJob(jobId);
          }, POLL_INTERVAL_MS);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setErrorMessage(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم المحلي');
      }
    },
    [],
  );

  const handleStartExport = useCallback(async () => {
    if (offline || isRunning) return;
    setErrorMessage(null);
    setRevealNotice(null);

    const payload: Record<string, unknown> = {
      quality,
      theme,
      workers,
    };

    if (rangeMode === 'custom') {
      const parsedFrom = Number(fromSec);
      const parsedTo = Number(toSec);
      if (!Number.isFinite(parsedFrom) || parsedFrom < 0) {
        setErrorMessage('يرجى إدخال وقت بداية صحيح (0 أو أكثر)');
        return;
      }
      if (!Number.isFinite(parsedTo) || parsedTo <= parsedFrom) {
        setErrorMessage('وقت النهاية يجب أن يكون أكبر من وقت البداية');
        return;
      }
      payload.from = parsedFrom;
      payload.to = parsedTo;
    }

    setSubmitting(true);
    clearPollTimer();
    try {
      const res = await fetch(`/api/export/${encodeURIComponent(clip)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        jobId?: string;
        status?: ExportJobSnapshot['status'];
        job?: ExportJobSnapshot;
        error?: string;
      };
      if (!mountedRef.current) return;
      if (!res.ok || !data.jobId) {
        setErrorMessage(data.error ?? 'تعذر بدء عملية التصدير');
        return;
      }
      const initialJob: ExportJobSnapshot = data.job ?? {
        jobId: data.jobId,
        clip,
        status: data.status ?? 'queued',
        quality,
        percent: 0,
        frame: 0,
        totalFrames: 0,
        etaSec: null,
        outputPath: null,
        outputRelativePath: null,
        error: null,
      };
      setJob(initialJob);
      pollTimerRef.current = setTimeout(() => {
        void pollJob(initialJob.jobId);
      }, POLL_INTERVAL_MS);
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم المحلي');
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  }, [offline, isRunning, quality, theme, workers, rangeMode, fromSec, toSec, clip, clearPollTimer, pollJob]);

  const handleCancelExport = useCallback(async () => {
    if (!job || cancelling) return;
    setCancelling(true);
    clearPollTimer();
    try {
      const res = await fetch(`/api/export/jobs/${encodeURIComponent(job.jobId)}/cancel`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as ExportJobSnapshot & { error?: string };
      if (!mountedRef.current) return;
      if (!res.ok) {
        setErrorMessage(data.error ?? 'تعذر إلغاء التصدير');
        return;
      }
      setJob(data);
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'تعذر إلغاء التصدير');
    } finally {
      if (mountedRef.current) {
        setCancelling(false);
      }
    }
  }, [job, cancelling, clearPollTimer]);

  const handleRevealOutput = useCallback(async () => {
    if (!job || revealing) return;
    setRevealing(true);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/export/jobs/${encodeURIComponent(job.jobId)}/reveal`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        outputRelativePath?: string;
        outputPath?: string;
        error?: string;
      };
      if (!mountedRef.current) return;
      if (!res.ok) {
        setErrorMessage(data.error ?? 'تعذر فتح مجلد الفيديو');
        return;
      }
      setRevealNotice(`تم تحديد الملف: ${data.outputRelativePath ?? data.outputPath ?? ''}`);
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'تعذر فتح مجلد الفيديو');
    } finally {
      if (mountedRef.current) {
        setRevealing(false);
      }
    }
  }, [job, revealing]);

  if (!open) {
    return null;
  }

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ed-export-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'rgba(0, 0, 0, 0.68)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRunning) {
          onClose();
        }
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 480,
          background: 'var(--ed-surface)',
          color: 'var(--ed-text)',
          border: '1px solid var(--ed-border)',
          borderRadius: 'var(--ed-radius)',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.45)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            borderBottom: '1px solid var(--ed-border)',
            background: 'var(--ed-surface-2)',
          }}
        >
          <div>
            <h2 id="ed-export-modal-title" style={{ margin: 0, fontSize: 15 }}>
              تصدير الفيديو (MP4)
            </h2>
            <div style={{ fontSize: 11, color: 'var(--ed-text-muted)', marginTop: 2 }}>
              المقطع: {clip} · الهوية: {theme}
            </div>
          </div>
          <button
            type="button"
            className="ed-btn ed-btn-subtle"
            onClick={onClose}
            disabled={isRunning}
            aria-label="إغلاق نافذة التصدير"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {offline && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 'var(--ed-radius)',
                background: 'var(--ed-surface-2)',
                border: '1px solid var(--ed-border)',
                color: 'var(--ed-accent)',
                fontSize: 12,
              }}
            >
              التصدير غير متاح في الوضع غير المتصل. يرجى تشغيل الخادم المحلي أولاً.
            </div>
          )}

          {/* Quality selector */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>جودة التصدير</span>
            <select
              className="ed-select"
              aria-label="جودة التصدير"
              value={quality}
              disabled={isRunning}
              onChange={(e) => setQuality(e.target.value as ExportQualityOption)}
            >
              <option value="full">تصدير كامل (عالي الدقة)</option>
              <option value="draft">تصدير سريع للمراجعة</option>
            </select>
          </label>

          {/* Range selector */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>نطاق التصدير</span>
            <div style={{ display: 'flex', gap: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="export-range-mode"
                  value="full"
                  checked={rangeMode === 'full'}
                  disabled={isRunning}
                  onChange={() => setRangeMode('full')}
                />
                <span>المقطع كاملاً ({safeDuration} ث)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="export-range-mode"
                  value="custom"
                  checked={rangeMode === 'custom'}
                  disabled={isRunning}
                  onChange={() => setRangeMode('custom')}
                />
                <span>نطاق زمني محدد</span>
              </label>
            </div>

            {rangeMode === 'custom' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ed-text-muted)' }}>من (ثانية)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    aria-label="من"
                    value={fromSec}
                    disabled={isRunning}
                    onChange={(e) => setFromSec(e.target.value)}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 'var(--ed-radius)',
                      border: '1px solid var(--ed-border)',
                      background: 'var(--ed-surface-2)',
                      color: 'var(--ed-text)',
                    }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ed-text-muted)' }}>إلى (ثانية)</span>
                  <input
                    type="number"
                    min={0.1}
                    step="0.1"
                    aria-label="إلى"
                    value={toSec}
                    disabled={isRunning}
                    onChange={(e) => setToSec(e.target.value)}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 'var(--ed-radius)',
                      border: '1px solid var(--ed-border)',
                      background: 'var(--ed-surface-2)',
                      color: 'var(--ed-text)',
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {/* Parallel workers */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>عدد العمال المتوازيين</span>
            <select
              className="ed-select"
              aria-label="عدد العمال المتوازيين"
              value={String(workers)}
              disabled={isRunning}
              onChange={(e) => setWorkers(Number(e.target.value) as ExportWorkersOption)}
            >
              <option value="0">تلقائي</option>
              <option value="2">2</option>
              <option value="4">4</option>
            </select>
          </label>

          {/* Progress section */}
          {job && (
            <div
              style={{
                padding: 12,
                borderRadius: 'var(--ed-radius)',
                background: 'var(--ed-surface-2)',
                border: '1px solid var(--ed-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 12,
                }}
              >
                <span style={{ fontWeight: 600 }}>{statusLabelArabic(job.status)}</span>
                <span style={{ fontWeight: 700, color: 'var(--ed-accent)' }}>{job.percent}%</span>
              </div>

              <div
                role="progressbar"
                aria-label="تقدم التصدير"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={job.percent}
                style={{
                  width: '100%',
                  height: 8,
                  borderRadius: 999,
                  background: 'var(--ed-bg)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${job.percent}%`,
                    height: '100%',
                    background:
                      job.status === 'error'
                        ? 'var(--ed-danger)'
                        : job.status === 'done'
                          ? 'var(--ed-primary)'
                          : 'var(--ed-accent)',
                    transition: 'width 180ms ease',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  color: 'var(--ed-text-muted)',
                }}
              >
                <span>
                  {job.totalFrames > 0 ? `الإطار ${job.frame} من ${job.totalFrames}` : 'جارٍ التحضير...'}
                </span>
                {(job.status === 'queued' ||
                  job.status === 'building' ||
                  job.status === 'rendering') && (
                  <span>الوقت المتبقي: {formatEtaArabic(job.etaSec)}</span>
                )}
              </div>

              {job.status === 'done' && (job.outputRelativePath || job.outputPath) && (
                <div
                  style={{
                    fontSize: 11,
                    color: 'var(--ed-text)',
                    direction: 'ltr',
                    textAlign: 'right',
                    wordBreak: 'break-all',
                  }}
                >
                  {job.outputRelativePath ?? job.outputPath}
                </div>
              )}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 'var(--ed-radius)',
                border: '1px solid var(--ed-danger)',
                color: 'var(--ed-danger)',
                fontSize: 12,
              }}
            >
              {errorMessage}
            </div>
          )}

          {revealNotice && (
            <div style={{ fontSize: 12, color: 'var(--ed-text-muted)' }}>{revealNotice}</div>
          )}
        </div>

        {/* Footer actions */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 16px',
            borderTop: '1px solid var(--ed-border)',
            background: 'var(--ed-surface-2)',
          }}
        >
          {isRunning ? (
            <button
              type="button"
              className="ed-btn ed-btn-subtle"
              onClick={() => void handleCancelExport()}
              disabled={cancelling}
            >
              {cancelling ? 'جارٍ الإلغاء...' : 'إلغاء'}
            </button>
          ) : (
            <>
              {job?.status === 'done' && (
                <button
                  type="button"
                  className="ed-btn ed-btn-primary"
                  onClick={() => void handleRevealOutput()}
                  disabled={revealing}
                >
                  {revealing ? 'جارٍ الفتح...' : 'فتح مجلد الفيديو'}
                </button>
              )}
              <button
                type="button"
                className="ed-btn ed-btn-primary"
                onClick={() => void handleStartExport()}
                disabled={offline || submitting}
              >
                {job?.status === 'done' ? 'تصدير مرة أخرى' : 'بدء التصدير'}
              </button>
              <button type="button" className="ed-btn ed-btn-subtle" onClick={onClose}>
                إغلاق
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
