import { describe, expect, it } from 'vitest';
import {
  AI_STUDIO_WORDS_PROMPT,
  parseAiStudioTranscriptInput,
  validateWordsTranscript,
} from './words.js';

describe('WordsTranscriptSchema & validateWordsTranscript', () => {
  it('accepts a valid full words transcript with confidence and small tolerance overlap', () => {
    const result = validateWordsTranscript({
      version: 1,
      language: 'ar',
      text: 'بسم الله الرحمن',
      words: [
        { text: 'بسم', start: 0.0, end: 0.4, confidence: 0.98 },
        { text: 'الله', start: 0.37, end: 0.85, confidence: 0.95 }, // 0.03s overlap <= 0.05s tolerance
        { text: 'الرحمن', start: 0.9, end: 1.45 },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.data?.words).toHaveLength(3);
    expect(result.data?.words[0]?.text).toBe('بسم');
  });

  it('rejects negative timestamps', () => {
    const result = validateWordsTranscript({
      version: 1,
      words: [{ text: 'سلام', start: -0.2, end: 0.5 }],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === 'words.0.start')).toBe(true);
  });

  it('rejects entries where end < start', () => {
    const result = validateWordsTranscript({
      version: 1,
      words: [{ text: 'العلم', start: 1.5, end: 1.2 }],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === 'words.0.end')).toBe(true);
  });

  it('rejects out-of-order words with an Arabic message referencing the word index', () => {
    const result = validateWordsTranscript({
      version: 1,
      words: [
        { text: 'أولاً', start: 1.0, end: 1.5 },
        { text: 'ثانياً', start: 0.8, end: 1.2 },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.path).toBe('words.1.start');
    expect(result.issues[0]?.message).toContain('2');
  });

  it('rejects excessive backward overlap (> 0.05s) with an Arabic message', () => {
    const result = validateWordsTranscript({
      version: 1,
      words: [
        { text: 'مرحباً', start: 0.0, end: 1.0 },
        { text: 'بكم', start: 0.8, end: 1.5 }, // 0.2s overlap > 0.05s
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.path).toBe('words.1.start');
    expect(result.issues[0]?.message).toContain('تداخل');
  });
});

describe('parseAiStudioTranscriptInput', () => {
  it('parses a raw full WordsTranscript JSON string', () => {
    const raw = JSON.stringify({
      version: 1,
      language: 'ar',
      words: [
        { text: 'الحمد', start: 0.1, end: 0.45 },
        { text: 'لله', start: 0.5, end: 0.9 },
      ],
    });

    const res = parseAiStudioTranscriptInput(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.document.words).toHaveLength(2);
      expect(res.document.language).toBe('ar');
    }
  });

  it('parses a bare JSON array of word entries', () => {
    const raw = JSON.stringify([
      { text: 'كلمة', start: 0.0, end: 0.3 },
      { text: 'أخرى', start: 0.35, end: 0.7 },
    ]);

    const res = parseAiStudioTranscriptInput(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.document.version).toBe(1);
      expect(res.document.words).toHaveLength(2);
    }
  });

  it('parses markdown fenced ```json ... ``` output from Google AI Studio', () => {
    const raw = `إليك التفريغ المطلوب:
\`\`\`json
{
  "version": 1,
  "language": "ar",
  "words": [
    { "text": "شام", "start": 0.2, "end": 0.6 },
    { "text": "الريادة", "start": 0.65, "end": 1.25 }
  ]
}
\`\`\`
`;

    const res = parseAiStudioTranscriptInput(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.document.words.map((w) => w.text)).toEqual(['شام', 'الريادة']);
    }
  });

  it('returns an Arabic error for invalid JSON syntax', () => {
    const res = parseAiStudioTranscriptInput('{ "words": [invalid }');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('JSON');
      expect(res.issues.length).toBeGreaterThan(0);
    }
  });

  it('returns an Arabic error for empty input', () => {
    const res = parseAiStudioTranscriptInput('   ');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('فارغ');
    }
  });

  it('exports a bilingual Google AI Studio prompt template', () => {
    expect(AI_STUDIO_WORDS_PROMPT).toContain('.words.json');
    expect(AI_STUDIO_WORDS_PROMPT).toContain('"words"');
    expect(AI_STUDIO_WORDS_PROMPT).toContain('"start"');
    expect(AI_STUDIO_WORDS_PROMPT).toContain('"end"');
  });
});
