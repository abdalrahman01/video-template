import React, { useCallback, useMemo, useState } from 'react';
import type { ValidationIssue } from '@video-editor/schema';

export interface ValidationPanelProps {
  clip: string;
  parseError?: string | null;
  issues: readonly ValidationIssue[];
  hasLastValidContent?: boolean;
  onDismiss?: () => void;
}

export interface JsonErrorLocation {
  readonly line?: number;
  readonly column?: number;
  readonly position?: number;
}

/**
 * Extract line, column, or character position from V8 / SpiderMonkey / JSON.parse errors.
 * Examples:
 * - "Unexpected token } in JSON at position 142 (line 12 column 5)"
 * - "JSON.parse: expected ',' or '}' at line 8 column 3 of the JSON data"
 * - "Unexpected end of JSON input at position 89"
 */
export function extractJsonErrorLocation(errorMessage: string): JsonErrorLocation | null {
  const lineColMatch = /line\s+(\d+)[\s,]+col(?:umn)?\s+(\d+)/i.exec(errorMessage);
  const lineOnlyMatch = !lineColMatch ? /line\s+(\d+)/i.exec(errorMessage) : null;
  const posMatch = /position\s+(\d+)/i.exec(errorMessage);

  const lineRaw = lineColMatch?.[1] ?? lineOnlyMatch?.[1];
  const colRaw = lineColMatch?.[2];
  const posRaw = posMatch?.[1];

  const line = lineRaw !== undefined ? Number.parseInt(lineRaw, 10) : undefined;
  const column = colRaw !== undefined ? Number.parseInt(colRaw, 10) : undefined;
  const position = posRaw !== undefined ? Number.parseInt(posRaw, 10) : undefined;

  if (line === undefined && column === undefined && position === undefined) {
    return null;
  }

  return { line, column, position };
}

/** Build a structured Markdown error report ready to paste into GitHub Copilot. */
export function buildCopilotErrorReport(
  clip: string,
  parseError: string | null | undefined,
  issues: readonly ValidationIssue[],
): string {
  const lines: string[] = [
    `## تقرير أخطاء التحقق — \`content/${clip}.json\``,
    '',
    'يرجى إصلاح الأخطاء التالية مع الالتزام بملف `.github/copilot-instructions.md` ومخطط `schema/content.schema.json`:',
    '',
  ];

  if (parseError) {
    const loc = extractJsonErrorLocation(parseError);
    lines.push('### خطأ صياغة JSON');
    if (loc) {
      const parts: string[] = [];
      if (loc.line !== undefined) parts.push(`السطر ${loc.line}`);
      if (loc.column !== undefined) parts.push(`العمود ${loc.column}`);
      if (loc.position !== undefined) parts.push(`الموضع ${loc.position}`);
      lines.push(`- **الموقع:** ${parts.join('، ')}`);
    }
    lines.push(`- **التفاصيل:** \`${parseError}\``);
    lines.push('');
  }

  if (issues.length > 0) {
    lines.push(`### أخطاء المخطط (${issues.length})`);
    issues.forEach((issue, idx) => {
      const displayPath = issue.path && issue.path !== '(root)' ? issue.path : 'الجذر';
      lines.push(`${idx + 1}. \`${displayPath}\` — ${issue.message} (\`${issue.code}\`)`);
    });
    lines.push('');
  }

  return lines.join('\n').trim();
}

export const ValidationPanel: React.FC<ValidationPanelProps> = ({
  clip,
  parseError = null,
  issues,
  hasLastValidContent = true,
  onDismiss,
}) => {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const errorLocation = useMemo(
    () => (parseError ? extractJsonErrorLocation(parseError) : null),
    [parseError],
  );

  const totalErrors = (parseError ? 1 : 0) + issues.length;

  const handleCopyReport = useCallback(async () => {
    const report = buildCopilotErrorReport(clip, parseError, issues);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
        setCopyStatus('copied');
      } else {
        setCopyStatus('failed');
      }
    } catch {
      setCopyStatus('failed');
    }
  }, [clip, parseError, issues]);

  if (!parseError && issues.length === 0) {
    return null;
  }

  return (
    <section
      dir="rtl"
      role="alert"
      aria-live="polite"
      aria-label="لوحة أخطاء التحقق من ملف المحتوى"
      className="ed-validation-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '12px 14px',
        background: 'var(--ed-surface)',
        borderBottom: '1px solid var(--ed-danger)',
        borderInlineStart: '4px solid var(--ed-danger)',
        color: 'var(--ed-text)',
        fontFamily: 'var(--ed-font)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ color: 'var(--ed-danger)', fontSize: '13px' }}>
              تعذّر التحقق من ملف المحتوى ({totalErrors})
            </strong>
            <code
              dir="ltr"
              style={{
                padding: '2px 6px',
                borderRadius: 'var(--ed-radius)',
                background: 'var(--ed-surface-2)',
                border: '1px solid var(--ed-border)',
                color: 'var(--ed-accent)',
                fontSize: '11px',
              }}
            >
              content/{clip}.json
            </code>
          </div>
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--ed-text-muted)' }}>
            {hasLastValidContent
              ? 'تبقى آخر نسخة صالحة معروضة على المسرح دون تعطل حتى يتم إصلاح الأخطاء وحفظ الملف.'
              : 'لا توجد نسخة صالحة سابقة لعرضها على المسرح؛ يرجى إصلاح الأخطاء التالية ثم حفظ الملف.'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={() => void handleCopyReport()}
            style={{
              appearance: 'none',
              padding: '6px 10px',
              borderRadius: 'var(--ed-radius)',
              border: '1px solid var(--ed-accent)',
              background: 'var(--ed-surface-2)',
              color: 'var(--ed-text)',
              fontFamily: 'var(--ed-font)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {copyStatus === 'copied'
              ? 'تم نسخ التقرير لـ Copilot'
              : copyStatus === 'failed'
                ? 'تعذّر النسخ — أعد المحاولة'
                : 'نسخ تقرير الأخطاء لـ Copilot'}
          </button>

          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="إغلاق لوحة الأخطاء"
              style={{
                appearance: 'none',
                padding: '6px 10px',
                borderRadius: 'var(--ed-radius)',
                border: '1px solid var(--ed-border)',
                background: 'transparent',
                color: 'var(--ed-text-muted)',
                fontFamily: 'var(--ed-font)',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              إغلاق
            </button>
          )}
        </div>
      </div>

      {parseError && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            padding: '8px 10px',
            borderRadius: 'var(--ed-radius)',
            background: 'var(--ed-surface-2)',
            border: '1px solid var(--ed-danger)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ color: 'var(--ed-danger)', fontSize: '12px' }}>
              خطأ صياغة JSON
            </strong>
            {errorLocation && (
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 'var(--ed-radius)',
                  background: 'var(--ed-surface)',
                  border: '1px solid var(--ed-border)',
                  color: 'var(--ed-accent)',
                  fontSize: '11px',
                }}
              >
                {[
                  errorLocation.line !== undefined ? `السطر ${errorLocation.line}` : null,
                  errorLocation.column !== undefined ? `العمود ${errorLocation.column}` : null,
                  errorLocation.position !== undefined ? `الموضع ${errorLocation.position}` : null,
                ]
                  .filter(Boolean)
                  .join('، ')}
              </span>
            )}
          </div>
          <code
            dir="ltr"
            style={{
              fontSize: '11px',
              color: 'var(--ed-text)',
              wordBreak: 'break-word',
            }}
          >
            {parseError}
          </code>
        </div>
      )}

      {issues.length > 0 && (
        <ul
          style={{
            margin: 0,
            padding: 0,
            listStyle: 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            maxHeight: '180px',
            overflowY: 'auto',
          }}
        >
          {issues.map((issue, idx) => {
            const displayPath = issue.path && issue.path !== '(root)' ? issue.path : 'الجذر';
            return (
              <li
                key={`${issue.path}-${issue.code}-${idx}`}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: '10px',
                  padding: '6px 10px',
                  borderRadius: 'var(--ed-radius)',
                  background: 'var(--ed-surface-2)',
                  border: '1px solid var(--ed-border)',
                  fontSize: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                  <code
                    dir="ltr"
                    style={{
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'var(--ed-surface)',
                      border: '1px solid var(--ed-border)',
                      color: 'var(--ed-accent)',
                      fontSize: '11px',
                    }}
                  >
                    {displayPath}
                  </code>
                  <span style={{ color: 'var(--ed-text)' }}>{issue.message}</span>
                </div>
                <span style={{ fontSize: '10px', color: 'var(--ed-text-muted)', whiteSpace: 'nowrap' }}>
                  {issue.code}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
