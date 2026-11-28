import { z } from 'zod';
import { BaseContentSchema, SCHEMA_VERSION } from './content.js';

export const JSON_SCHEMA_ID =
  'https://sham-alriyada.local/schemas/video-content.v1.schema.json' as const;

/**
 * Generate a Draft 2020-12 JSON Schema object from the Zod content schema
 * for `$schema` autocomplete and validation in VS Code and GitHub Copilot.
 */
export function generateContentJsonSchema(): Record<string, unknown> {
  const generated = z.toJSONSchema(BaseContentSchema, {
    target: 'draft-2020-12',
    unrepresentable: 'any',
  }) as Record<string, unknown>;

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: JSON_SCHEMA_ID,
    title: `Sham Al-Riyada Video Content (v${SCHEMA_VERSION})`,
    description:
      'مخطط ملف محتوى فيديو قالب شام الريادة (content/<clip>.json) — مولّد تلقائياً من Zod',
    ...generated,
  };
}

/** Deterministic, formatted JSON string for writing/comparing `schema/content.schema.json`. */
export function serializeContentJsonSchema(): string {
  return `${JSON.stringify(generateContentJsonSchema(), null, 2)}\n`;
}
