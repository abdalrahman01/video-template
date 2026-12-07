import React, { useMemo, useRef, useState } from 'react';
import {
  AI_STUDIO_WORDS_PROMPT,
  parseAiStudioTranscriptInput,
  type ValidationIssue,
  type WordTimingEntry,
} from '@video-editor/schema';
import type { ActiveWordAnchor } from '../FieldEditor.js';

export interface TranscriptEditorProps {
  clip: string;
  words: readonly WordTimingEntry[];
  playheadTime: number;
  selectedWord?: ActiveWordAnchor | null;
  onSelectWord: (word: ActiveWordAnchor) => void;
  onSeek: (time: number) => void;
  onSaveWords: (nextWords: WordTimingEntry[]) => Promise<void> | void;
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(2)}ث`;
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('تعذّر قراءة الملف'));
    reader.readAsText(file, 'utf-8');
  });
}

export const TranscriptEditor: React.FC<TranscriptEditorProps> = ({
  clip,
  words,
  playheadTime,
  selectedWord,
  onSelectWord,
  onSeek,
  onSaveWords,
}) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftText, setDraftText] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  const [pasteInput, setPasteInput] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importIssues, setImportIssues] = useState<readonly ValidationIssue[]>([]);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activePlayheadIndex = useMemo(() => {
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!;
      if (playheadTime >= w.start && playheadTime <= w.end) {
        return i;
      }
    }
    return -1;
  }, [playheadTime, words]);

  const startEditing = (index: number) => {
    const target = words[index];
    if (!target) return;
    setEditingIndex(index);
    setDraftText(target.text);
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingIndex(null);
    setDraftText('');
    setEditError(null);
  };

  const commitEditing = async () => {
    if (editingIndex === null) return;
    const trimmed = draftText.trim();
    if (!trimmed) {
      setEditError('نص الكلمة لا يمكن أن يكون فارغاً');
      return;
    }

    const nextWords: WordTimingEntry[] = words.map((entry, idx) =>
      idx === editingIndex
        ? {
            ...entry,
            text: trimmed,
            start: entry.start,
            end: entry.end,
          }
        : { ...entry },
    );

    setSaving(true);
    setEditError(null);
    try {
      await onSaveWords(nextWords);
      setEditingIndex(null);
      setDraftText('');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'تعذّر حفظ تعديل الكلمة');
    } finally {
      setSaving(false);
    }
  };

  const handlePasteChange = (value: string) => {
    setPasteInput(value);
    setImportNotice(null);

    if (!value.trim()) {
      setImportError(null);
      setImportIssues([]);
      return;
    }

    const parsed = parseAiStudioTranscriptInput(value);
    if (!parsed.ok) {
      setImportError(parsed.error);
      setImportIssues(parsed.issues);
    } else {
      setImportError(null);
      setImportIssues([]);
    }
  };

  const handleImportPaste = async () => {
    const parsed = parseAiStudioTranscriptInput(pasteInput);
    if (!parsed.ok) {
      setImportError(parsed.error);
      setImportIssues(parsed.issues);
      setImportNotice(null);
      return;
    }

    setSaving(true);
    setImportError(null);
    setImportIssues([]);
    try {
      await onSaveWords(parsed.document.words);
      setPasteInput('');
      setImportNotice(`تم استيراد ${parsed.document.words.length} كلمة بنجاح.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'تعذّر حفظ ملف الكلمات');
    } finally {
      setSaving(false);
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportNotice(null);

    try {
      const text = await readFileAsText(file);
      const parsed = parseAiStudioTranscriptInput(text);
      if (!parsed.ok) {
        setImportError(parsed.error);
        setImportIssues(parsed.issues);
        return;
      }

      setSaving(true);
      setImportError(null);
      setImportIssues([]);
      await onSaveWords(parsed.document.words);
      setImportNotice(`تم استيراد ${parsed.document.words.length} كلمة من الملف ${file.name}.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'تعذّر قراءة ملف التفريغ');
    } finally {
      setSaving(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCopyPrompt = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(AI_STUDIO_WORDS_PROMPT);
      } else {
        throw new Error('الحافظة غير متاحة في هذا المتصفح');
      }
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
  };

  return (
    <section
      dir="rtl"
      aria-label={`محرر تفريغ الكلمات للمقطع ${clip}`}
      data-testid="transcript-editor"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '12px',
        background: 'var(--ed-surface)',
        color: 'var(--ed-text)',
        borderRadius: 'var(--ed-radius)',
        border: '1px solid var(--ed-border)',
        fontFamily: 'var(--ed-font)',
      }}
    >
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          borderBottom: '1px solid var(--ed-border)',
          paddingBottom: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700 }}>
            تفريغ الكلمات ({words.length})
          </h3>
          <span style={{ color: 'var(--ed-text-muted)', fontSize: '12px' }}>
            {clip}.words.json
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={() => void handleCopyPrompt()}
            style={{
              background: 'var(--ed-accent)',
              color: 'var(--ed-accent-ink)',
              border: 'none',
              borderRadius: 'var(--ed-radius)',
              padding: '6px 10px',
              fontWeight: 600,
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            نسخ قالب الطلب لـ Google AI Studio
          </button>

          <label
            style={{
              background: 'var(--ed-surface-2)',
              color: 'var(--ed-text)',
              border: '1px solid var(--ed-border)',
              borderRadius: 'var(--ed-radius)',
              padding: '6px 10px',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            استيراد ملف .words.json
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.words.json,application/json"
              aria-label="استيراد ملف .words.json"
              onChange={(e) => void handleFileImport(e)}
              style={{ display: 'none' }}
            />
          </label>
        </div>
      </header>

      {copyStatus === 'copied' && (
        <div
          role="status"
          style={{
            padding: '6px 10px',
            borderRadius: 'var(--ed-radius)',
            background: 'var(--ed-surface-2)',
            border: '1px solid var(--ed-primary)',
            color: 'var(--ed-text)',
            fontSize: '12px',
          }}
        >
          تم نسخ قالب الطلب بنجاح — الصقه في Google AI Studio مع ملف الصوت أو الفيديو.
        </div>
      )}

      {copyStatus === 'error' && (
        <div
          role="alert"
          style={{
            padding: '6px 10px',
            borderRadius: 'var(--ed-radius)',
            background: 'var(--ed-surface-2)',
            border: '1px solid var(--ed-danger)',
            color: 'var(--ed-danger)',
            fontSize: '12px',
          }}
        >
          تعذّر النسخ التلقائي إلى الحافظة.
        </div>
      )}

      {/* Words list */}
      <div
        data-testid="transcript-words-list"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '8px',
          maxHeight: '280px',
          overflowY: 'auto',
          padding: '8px',
          background: 'var(--ed-bg)',
          borderRadius: 'var(--ed-radius)',
          border: '1px solid var(--ed-border)',
        }}
      >
        {words.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--ed-text-muted)', fontSize: '12px' }}>
            لا توجد كلمات مفرّغة بعد. استورد ملف <code>.words.json</code> أو الصق مخرجات Google AI Studio أدناه.
          </p>
        ) : (
          words.map((word, index) => {
            const isPlayheadActive = index === activePlayheadIndex;
            const isSelected = selectedWord?.wordIndex === index;
            const isEditing = editingIndex === index;

            if (isEditing) {
              return (
                <div
                  key={`edit-${index}-${word.start}`}
                  data-testid={`transcript-word-edit-${index}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 8px',
                    borderRadius: 'var(--ed-radius)',
                    background: 'var(--ed-surface-2)',
                    border: '1px solid var(--ed-accent)',
                  }}
                >
                  <input
                    type="text"
                    value={draftText}
                    aria-label={`تعديل نص الكلمة رقم ${index + 1}`}
                    onChange={(e) => setDraftText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitEditing();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEditing();
                      }
                    }}
                    disabled={saving}
                    autoFocus
                    style={{
                      background: 'var(--ed-bg)',
                      color: 'var(--ed-text)',
                      border: '1px solid var(--ed-border)',
                      borderRadius: '4px',
                      padding: '4px 6px',
                      fontSize: '13px',
                      minWidth: '90px',
                    }}
                  />
                  <span style={{ color: 'var(--ed-text-muted)', fontSize: '11px' }}>
                    {formatSeconds(word.start)}–{formatSeconds(word.end)}
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void commitEditing()}
                    style={{
                      background: 'var(--ed-primary)',
                      color: 'var(--ed-text)',
                      border: 'none',
                      borderRadius: '4px',
                      padding: '4px 8px',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    حفظ
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={cancelEditing}
                    style={{
                      background: 'transparent',
                      color: 'var(--ed-text-muted)',
                      border: '1px solid var(--ed-border)',
                      borderRadius: '4px',
                      padding: '4px 8px',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    إلغاء
                  </button>
                </div>
              );
            }

            return (
              <div
                key={`word-${index}-${word.start}`}
                data-word-index={index}
                data-active={isPlayheadActive ? 'true' : 'false'}
                data-selected={isSelected ? 'true' : 'false'}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 8px',
                  borderRadius: 'var(--ed-radius)',
                  background: isPlayheadActive
                    ? 'var(--ed-track-word-active)'
                    : 'var(--ed-track-word-bg)',
                  border: isSelected
                    ? '1px solid var(--ed-accent)'
                    : isPlayheadActive
                      ? '1px solid var(--ed-primary)'
                      : '1px solid var(--ed-track-word-border)',
                }}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    onSeek(word.start);
                    onSelectWord({
                      wordIndex: index,
                      text: word.text,
                      start: word.start,
                    });
                  }}
                  onDoubleClick={() => startEditing(index)}
                  style={{
                    background: 'transparent',
                    color: 'var(--ed-text)',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'baseline',
                    gap: '6px',
                    fontFamily: 'inherit',
                  }}
                >
                  <span style={{ fontWeight: isSelected || isPlayheadActive ? 700 : 500 }}>
                    {word.text}
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--ed-text-muted)' }}>
                    {formatSeconds(word.start)}–{formatSeconds(word.end)}
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`تعديل الكلمة ${word.text}`}
                  title="تعديل نص الكلمة مع الحفاظ على التوقيت"
                  onClick={() => startEditing(index)}
                  style={{
                    background: 'transparent',
                    color: 'var(--ed-text-muted)',
                    border: 'none',
                    padding: '2px 4px',
                    fontSize: '11px',
                    cursor: 'pointer',
                  }}
                >
                  تعديل
                </button>
              </div>
            );
          })
        )}
      </div>

      {editError && (
        <div
          role="alert"
          style={{
            padding: '6px 10px',
            borderRadius: 'var(--ed-radius)',
            background: 'var(--ed-surface-2)',
            border: '1px solid var(--ed-danger)',
            color: 'var(--ed-danger)',
            fontSize: '12px',
          }}
        >
          {editError}
        </div>
      )}

      {/* Paste AI Studio output */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          paddingTop: '8px',
          borderTop: '1px solid var(--ed-border)',
        }}
      >
        <label
          htmlFor={`ai-studio-paste-${clip}`}
          style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ed-text)' }}
        >
          لصق مخرجات Google AI Studio (JSON أو كتلة ```json)
        </label>
        <textarea
          id={`ai-studio-paste-${clip}`}
          value={pasteInput}
          onChange={(e) => handlePasteChange(e.target.value)}
          rows={4}
          placeholder='الصق مخرجات Google AI Studio هنا (مثل: {"version": 1, "words": [...]})'
          style={{
            width: '100%',
            resize: 'vertical',
            background: 'var(--ed-bg)',
            color: 'var(--ed-text)',
            border: importError
              ? '1px solid var(--ed-danger)'
              : '1px solid var(--ed-border)',
            borderRadius: 'var(--ed-radius)',
            padding: '8px',
            fontFamily: 'monospace',
            fontSize: '12px',
            direction: 'ltr',
          }}
        />

        {importError && (
          <div
            role="alert"
            data-testid="transcript-import-error"
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--ed-radius)',
              background: 'var(--ed-surface-2)',
              border: '1px solid var(--ed-danger)',
              color: 'var(--ed-danger)',
              fontSize: '12px',
            }}
          >
            <div>{importError}</div>
            {importIssues.length > 1 && (
              <ul style={{ margin: '4px 0 0', paddingInlineStart: '18px' }}>
                {importIssues.slice(0, 5).map((issue, idx) => (
                  <li key={`${issue.path}-${idx}`}>
                    {issue.path}: {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {importNotice && (
          <div
            role="status"
            style={{
              padding: '6px 10px',
              borderRadius: 'var(--ed-radius)',
              background: 'var(--ed-surface-2)',
              border: '1px solid var(--ed-primary)',
              color: 'var(--ed-text)',
              fontSize: '12px',
            }}
          >
            {importNotice}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            disabled={saving || !pasteInput.trim()}
            onClick={() => void handleImportPaste()}
            style={{
              background: 'var(--ed-primary)',
              color: 'var(--ed-text)',
              border: 'none',
              borderRadius: 'var(--ed-radius)',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: saving || !pasteInput.trim() ? 'not-allowed' : 'pointer',
              opacity: saving || !pasteInput.trim() ? 0.6 : 1,
            }}
          >
            استيراد التفريغ
          </button>
        </div>
      </div>
    </section>
  );
};
