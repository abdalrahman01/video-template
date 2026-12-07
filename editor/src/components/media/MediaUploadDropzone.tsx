import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface MediaUploadDropzoneProps {
  clip: string;
  onMediaUploaded?: (mediaKey: string, src: string) => void;
  onWaveformReady?: (mediaKey: string, peaks: number[]) => void;
  disabled?: boolean;
}

type UploadJobStatus = 'uploading' | 'queued' | 'processing' | 'ready' | 'error';

interface MediaJobResponse {
  mediaKey: string;
  src: string;
  status: 'queued' | 'processing' | 'ready' | 'error';
  progress: number;
  metadata?: {
    kind: 'video' | 'image' | 'audio';
    duration: number;
    width?: number;
    height?: number;
    hasAudio: boolean;
  };
  waveformPath?: string;
  thumbFiles?: string[];
  proxyPath?: string;
  error?: string;
}

interface UploadItemState {
  id: string;
  fileName: string;
  mediaKey?: string;
  src?: string;
  status: UploadJobStatus;
  progress: number;
  hasProxy: boolean;
  thumbCount: number;
  error?: string;
}

const POLL_INTERVAL_MS = 450;

export const MediaUploadDropzone: React.FC<MediaUploadDropzoneProps> = ({
  clip,
  onMediaUploaded,
  onWaveformReady,
  disabled = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pollTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const mountedRef = useRef(true);

  const [isDragging, setIsDragging] = useState(false);
  const [uploads, setUploads] = useState<UploadItemState[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    const timers = pollTimersRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const updateItem = useCallback((id: string, patch: Partial<UploadItemState>) => {
    if (!mountedRef.current) return;
    setUploads((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const fetchWaveformIfReady = useCallback(
    async (mediaKey: string) => {
      if (!onWaveformReady) return;
      try {
        const res = await fetch(`/api/media/${encodeURIComponent(mediaKey)}/waveform`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { peaks?: number[] };
        if (mountedRef.current && Array.isArray(data.peaks)) {
          onWaveformReady(mediaKey, data.peaks);
        }
      } catch {
        // Ignore transient waveform fetch errors; job status is already ready.
      }
    },
    [onWaveformReady],
  );

  const pollJobStatus = useCallback(
    (itemId: string, mediaKey: string) => {
      const poll = async () => {
        if (!mountedRef.current) return;
        try {
          const res = await fetch(
            `/api/media/status?key=${encodeURIComponent(mediaKey)}`,
            { cache: 'no-store' },
          );
          if (!res.ok) {
            throw new Error(`تعذر قراءة حالة المعالجة (${res.status})`);
          }
          const payload = (await res.json()) as { job?: MediaJobResponse };
          const job = payload.job;
          if (!job) {
            throw new Error('لم يتم العثور على مهمة المعالجة');
          }

          if (!mountedRef.current) return;

          const hasProxy = Boolean(job.proxyPath);
          const thumbCount = job.thumbFiles?.length ?? 0;

          if (job.status === 'ready') {
            pollTimersRef.current.delete(itemId);
            updateItem(itemId, {
              status: 'ready',
              progress: 100,
              hasProxy,
              thumbCount,
            });
            if (job.waveformPath || job.metadata?.hasAudio) {
              void fetchWaveformIfReady(mediaKey);
            }
            return;
          }

          if (job.status === 'error') {
            pollTimersRef.current.delete(itemId);
            updateItem(itemId, {
              status: 'error',
              error: job.error ?? 'فشلت معالجة الوسيط',
            });
            return;
          }

          updateItem(itemId, {
            status: job.status,
            progress: Math.max(15, Math.min(98, Math.round(job.progress))),
            hasProxy,
            thumbCount,
          });

          const timer = setTimeout(() => {
            void poll();
          }, POLL_INTERVAL_MS);
          pollTimersRef.current.set(itemId, timer);
        } catch (err) {
          pollTimersRef.current.delete(itemId);
          updateItem(itemId, {
            status: 'error',
            error: err instanceof Error ? err.message : 'فشل الاتصال بالخادم المحلي',
          });
        }
      };

      void poll();
    },
    [fetchWaveformIfReady, updateItem],
  );

  const uploadSingleFile = useCallback(
    async (file: File) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const initial: UploadItemState = {
        id,
        fileName: file.name,
        status: 'uploading',
        progress: 10,
        hasProxy: false,
        thumbCount: 0,
      };
      setUploads((prev) => [initial, ...prev].slice(0, 8));

      try {
        const headers: Record<string, string> = {
          'x-file-name': encodeURIComponent(file.name),
          'content-type': file.type || 'application/octet-stream',
        };
        if (clip.trim()) {
          headers['x-clip'] = encodeURIComponent(clip.trim());
        }

        const res = await fetch('/api/media/upload', {
          method: 'POST',
          headers,
          body: file,
        });

        const data = (await res.json()) as {
          mediaKey?: string;
          src?: string;
          job?: MediaJobResponse;
          error?: string;
        };

        if (!res.ok || !data.mediaKey || !data.src) {
          throw new Error(data.error ?? `فشل رفع الملف (${res.status})`);
        }

        updateItem(id, {
          mediaKey: data.mediaKey,
          src: data.src,
          status: data.job?.status ?? 'queued',
          progress: Math.max(20, data.job?.progress ?? 20),
        });

        onMediaUploaded?.(data.mediaKey, data.src);
        pollJobStatus(id, data.mediaKey);
      } catch (err) {
        updateItem(id, {
          status: 'error',
          error: err instanceof Error ? err.message : 'حدث خطأ أثناء رفع الملف',
        });
      }
    },
    [clip, onMediaUploaded, pollJobStatus, updateItem],
  );

  const handleFiles = useCallback(
    (files: FileList | null) => {
      if (disabled || !files || files.length === 0) return;
      for (const file of Array.from(files)) {
        void uploadSingleFile(file);
      }
    },
    [disabled, uploadSingleFile],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      if (disabled) return;
      handleFiles(e.dataTransfer.files);
    },
    [disabled, handleFiles],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (!disabled) {
        e.dataTransfer.dropEffect = 'copy';
        setIsDragging(true);
      }
    },
    [disabled],
  );

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const triggerFilePicker = useCallback(() => {
    if (disabled) return;
    inputRef.current?.click();
  }, [disabled]);

  const statusLabel = (status: UploadJobStatus): string => {
    switch (status) {
      case 'uploading':
        return 'جارٍ رفع الملف...';
      case 'queued':
      case 'processing':
        return 'معالجة الموجة والصور المصغرة';
      case 'ready':
        return 'جاهز';
      case 'error':
        return 'خطأ في المعالجة';
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label="استيراد ملفات وسائط محلية بالسحب والإفلات أو الاختيار"
        aria-disabled={disabled}
        onClick={triggerFilePicker}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerFilePicker();
          }
        }}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        style={{
          border: `1.5px dashed ${isDragging ? 'var(--ed-accent)' : 'var(--ed-border)'}`,
          borderRadius: 'var(--ed-radius)',
          background: isDragging ? 'var(--ed-surface-2)' : 'var(--ed-surface)',
          padding: '14px 10px',
          textAlign: 'center',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          transition: 'border-color 140ms ease, background-color 140ms ease',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '4px',
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*"
          disabled={disabled}
          style={{ display: 'none' }}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <span
          style={{
            fontWeight: 600,
            fontSize: '12px',
            color: isDragging ? 'var(--ed-accent)' : 'var(--ed-text)',
          }}
        >
          اسحب الفيديو أو الصوت أو الصورة هنا
        </span>
        <span
          style={{
            fontSize: '11px',
            color: 'var(--ed-text-muted)',
          }}
        >
          أو انقر لاختيار ملف من جهازك (يُحفظ الأصل دون تعديل)
        </span>
      </div>

      {uploads.length > 0 && (
        <div
          className="ed-card-list"
          aria-live="polite"
          aria-label="حالة استيراد ومعالجة الوسائط"
        >
          {uploads.map((item) => {
            const isError = item.status === 'error';
            const isReady = item.status === 'ready';
            const barColor = isError
              ? 'var(--ed-danger)'
              : isReady
                ? 'var(--ed-primary)'
                : 'var(--ed-accent)';

            return (
              <div
                key={item.id}
                className="ed-media-card"
                style={{ cursor: 'default', gap: '6px' }}
              >
                <div className="ed-lib-card-head">
                  <span
                    className="ed-lib-card-title"
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={item.fileName}
                  >
                    {item.fileName}
                  </span>
                  <span
                    className="ed-pill-badge"
                    style={{
                      border: `1px solid ${barColor}`,
                      color: isError ? 'var(--ed-danger)' : 'var(--ed-text)',
                      background: 'var(--ed-surface)',
                      padding: '1px 7px',
                      borderRadius: '999px',
                      fontSize: '10px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {statusLabel(item.status)}
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={item.progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`تقدم معالجة ${item.fileName}`}
                  style={{
                    width: '100%',
                    height: '5px',
                    borderRadius: '999px',
                    background: 'var(--ed-bg)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.max(4, Math.min(100, item.progress))}%`,
                      height: '100%',
                      background: barColor,
                      transition: 'width 180ms ease',
                    }}
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    flexWrap: 'wrap',
                  }}
                >
                  {item.mediaKey && (
                    <span className="ed-lib-card-code" dir="ltr">
                      {item.mediaKey}
                    </span>
                  )}
                  {item.hasProxy && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 6px',
                        borderRadius: '999px',
                        background: 'var(--ed-surface)',
                        border: '1px solid var(--ed-accent)',
                        color: 'var(--ed-accent)',
                      }}
                    >
                      نسخة معاينة خفيفة H.264
                    </span>
                  )}
                </div>

                {item.error && (
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--ed-danger)',
                    }}
                  >
                    {item.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
