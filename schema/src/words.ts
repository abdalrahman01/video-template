import { z } from 'zod';
import { formatValidationErrors, type ValidationIssue } from './content.js';

/**
 * Maximum tolerated overlap between consecutive words (in seconds)
 * before reporting a timing overlap error.
 */
export const MAX_WORD_OVERLAP_SECONDS = 0.05;

export const WordTimingEntrySchema = z
  .object({
    text: z.string().trim().min(1, 'نص الكلمة لا يمكن أن يكون فارغاً'),
    start: z.number().min(0, 'وقت بداية الكلمة يجب أن يكون ≥ 0'),
    end: z.number().min(0, 'وقت نهاية الكلمة يجب أن يكون ≥ 0'),
    confidence: z
      .number()
      .min(0, 'درجة الثقة يجب أن تكون بين 0 و 1')
      .max(1, 'درجة الثقة يجب أن تكون بين 0 و 1')
      .optional(),
  })
  .refine((entry) => entry.end >= entry.start, {
    message: 'وقت نهاية الكلمة يجب أن يكون أكبر من أو يساوي وقت بدايتها',
    path: ['end'],
  })
  .describe('كلمة مفردة مع توقيتها بالثواني داخل ملف التفريغ');

export const WordsTranscriptSchema = z
  .object({
    version: z.literal(1).optional(),
    language: z.string().optional(),
    text: z.string().optional(),
    words: z.array(WordTimingEntrySchema),
  })
  .superRefine((doc, ctx) => {
    for (let i = 1; i < doc.words.length; i++) {
      const prev = doc.words[i - 1]!;
      const curr = doc.words[i]!;

      if (curr.start < prev.start) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', i, 'start'],
          message: `ترتيب زمني غير صحيح عند الكلمة رقم ${i + 1} (index ${i}): البداية (${curr.start}) أصغر من بداية الكلمة السابقة (${prev.start})`,
        });
      } else if (curr.start < prev.end - MAX_WORD_OVERLAP_SECONDS) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', i, 'start'],
          message: `تداخل زمني كبير عند الكلمة رقم ${i + 1} (index ${i}): البداية (${curr.start}) تتداخل مع نهاية الكلمة السابقة (${prev.end}) بأكثر من ${MAX_WORD_OVERLAP_SECONDS} ثانية`,
        });
      }
    }
  })
  .describe('ملف تفريغ الكلمات الموقّتة (.words.json)');

export type WordTimingEntry = z.infer<typeof WordTimingEntrySchema>;
export type WordsTranscript = z.infer<typeof WordsTranscriptSchema>;

export interface WordsValidationResult {
  readonly valid: boolean;
  readonly data?: WordsTranscript;
  readonly issues: readonly ValidationIssue[];
}

export type ParseAiStudioTranscriptResult =
  | { readonly ok: true; readonly document: WordsTranscript }
  | { readonly ok: false; readonly error: string; readonly issues: readonly ValidationIssue[] };

/** Validate unknown input against WordsTranscriptSchema. */
export function validateWordsTranscript(input: unknown): WordsValidationResult {
  const parsed = WordsTranscriptSchema.safeParse(input);
  if (parsed.success) {
    return { valid: true, data: parsed.data, issues: [] };
  }
  return { valid: false, issues: formatValidationErrors(parsed.error) };
}

function extractJsonPayload(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}

/**
 * Parses raw text pasted from Google AI Studio or a `.words.json` file.
 * Supports:
 * - Full WordsTranscript JSON object
 * - Bare JSON array of word timing entries `[{ text, start, end }]`
 * - Markdown fenced ```json ... ``` blocks
 */
export function parseAiStudioTranscriptInput(rawText: string): ParseAiStudioTranscriptResult {
  const cleaned = extractJsonPayload(rawText);
  if (!cleaned) {
    const message = 'النص فارغ؛ الرجاء لصق مخرجات JSON من Google AI Studio.';
    return {
      ok: false,
      error: message,
      issues: [{ path: '(root)', message, code: 'empty_input' }],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const message = `خطأ في صيغة JSON: ${detail}`;
    return {
      ok: false,
      error: message,
      issues: [{ path: '(root)', message, code: 'json_parse' }],
    };
  }

  const candidate = Array.isArray(parsed)
    ? { version: 1 as const, words: parsed }
    : parsed;

  const validation = validateWordsTranscript(candidate);
  if (!validation.valid || !validation.data) {
    const firstMessage = validation.issues[0]?.message ?? 'بيانات ملف الكلمات غير صالحة.';
    return {
      ok: false,
      error: firstMessage,
      issues: validation.issues,
    };
  }

  return {
    ok: true,
    document: validation.data,
  };
}

/**
 * Ready-to-paste bilingual prompt instructing Google AI Studio to transcribe
 * uploaded audio/video into the exact `.words.json` format.
 */
export const AI_STUDIO_WORDS_PROMPT = `أنت خبير تفريغ صوتي عربي دقيق. استمع إلى ملف الصوت/الفيديو المرفق وفرّغ جميع الكلمات المنطوقة مع التوقيت الزمني الدقيق لكل كلمة بالثواني (أرقام عشرية).

You are an accurate Arabic speech transcription assistant. Transcribe every spoken word in the uploaded audio/video with exact word-level timestamps in seconds (floating-point numbers).

Return ONLY valid JSON (no commentary or extra text) matching this exact .words.json schema:
{
  "version": 1,
  "language": "ar",
  "text": "النص الكامل المفرّغ هنا",
  "words": [
    { "text": "بسم", "start": 0.0, "end": 0.35 },
    { "text": "الله", "start": 0.36, "end": 0.72 }
  ]
}

القواعد الإلزامية / Strict Rules:
1. أعد كائن JSON صالح فقط بدون أي شرح قبله أو بعده.
2. كل عنصر في "words" يجب أن يحتوي على "text" (نص غير فارغ) و"start" و"end" بالثواني (≥ 0)، مع ضمان end >= start.
3. يجب أن تكون أوقات البداية "start" مرتبة تصاعدياً بدون تداخل زمني كبير بين الكلمات المتتالية.
4. حافظ على الإملاء العربي الصحيح والتشكيل عند الحاجة، ولا تدمج عدة كلمات في عنصر واحد إلا عند الضرورة.`;
