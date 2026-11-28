import { describe, expect, it } from 'vitest';
import sampleContent from '../../content/sample.json';
import demoCoreText from '../../content/demo_core_text.json';
import demoPhrases from '../../content/demo_phrases.json';
import demoIslamic from '../../content/demo_islamic.json';
import demoDiagrams from '../../content/demo_diagrams.json';
import tajrubaContent from '../../content/tajruba.json';
import generatedSchemaFile from '../content.schema.json';
import {
  COMPONENT_REGISTRY,
  COMPONENT_TYPES,
  FONT_ROLES,
  JSON_SCHEMA_ID,
  SCHEMA_VERSION,
  STAGE_SIZES,
  THEME_COLOR_TOKENS,
  generateContentJsonSchema,
  migrateContent,
  validateContent,
} from './index.js';

const ALL_CONTENT_FIXTURES = [
  ['content/sample.json', sampleContent],
  ['content/demo_core_text.json', demoCoreText],
  ['content/demo_phrases.json', demoPhrases],
  ['content/demo_islamic.json', demoIslamic],
  ['content/demo_diagrams.json', demoDiagrams],
  ['content/tajruba.json', tajrubaContent],
] as const;

describe('@video-editor/schema — existing content validation', () => {
  it.each(ALL_CONTENT_FIXTURES)('validates %s cleanly', (_name, fixture) => {
    const result = validateContent(fixture);
    expect(result.ok).toBe(true);
  });

  it('supports version, stable IDs, 16:9 aspect ratio, custom colors/fonts, and wordRef', () => {
    const modernDoc = {
      $schema: '../schema/content.schema.json',
      version: SCHEMA_VERSION,
      meta: {
        title: 'اختبار المقاس الأفقي',
        theme: 'ababil',
        fps: 30,
        duration: 12,
        aspectRatio: '16:9',
        width: STAGE_SIZES['16:9'].width,
        height: STAGE_SIZES['16:9'].height,
      },
      media: {
        speaker: { src: 'media/speaker.mp4', audio: true },
      },
      scenes: [
        {
          id: 'intro_scene',
          layout: 'card',
          from: 0,
          to: 12,
          footage: { media: 'speaker', offset: 0 },
          items: [
            {
              id: 'hook_1',
              type: 'hookPill',
              at: 0.5,
              out: 3.5,
              text: 'عنوان مخصّص',
              color: '#ff6600',
              wordRef: { wordIndex: 2, offset: 0.05 },
            },
            {
              id: 'cap_1',
              type: 'captionLines',
              at: 4,
              lines: [
                {
                  text: 'سطر بخط مخصص ولون RGBA',
                  role: 'Cairo Custom',
                  from: 'rgba(255, 220, 120, 0.95)',
                  to: 'capMint',
                },
              ],
            },
          ],
        },
      ],
    };

    const result = validateContent(modernDoc);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.meta.aspectRatio).toBe('16:9');
      expect(result.data.scenes[0]?.id).toBe('intro_scene');
      expect(result.data.scenes[0]?.items?.[0]?.id).toBe('hook_1');
    }
  });
});

describe('@video-editor/schema — malformed content rejection', () => {
  const baseValid = {
    version: 1,
    meta: { title: 'اختبار', theme: 'sham-riyada', fps: 30, duration: 10 },
    media: { speaker: { src: 'media/speaker.mp4' } },
    scenes: [
      {
        id: 'scene_1',
        layout: 'card',
        from: 0,
        to: 10,
        footage: { media: 'speaker', offset: 0 },
        items: [{ id: 'item_1', type: 'hookPill', at: 1, text: 'مرحباً' }],
      },
    ],
  };

  it('rejects missing meta.title and empty scenes with structured paths', () => {
    const result = validateContent({ meta: { duration: 10 }, scenes: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('meta.title');
      expect(paths).toContain('scenes');
    }
  });

  it('rejects invalid theme and unsupported aspectRatio', () => {
    const result = validateContent({
      ...baseValid,
      meta: { ...baseValid.meta, theme: 'invalid-theme', aspectRatio: '4:3' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('meta.theme');
      expect(paths).toContain('meta.aspectRatio');
    }
  });

  it('rejects scene where to <= from', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [{ ...baseValid.scenes[0], from: 5, to: 5 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path === 'scenes.0.to')).toBe(true);
    }
  });

  it('rejects duplicate scene IDs and duplicate item IDs', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [
        {
          ...baseValid.scenes[0],
          id: 'dup_scene',
          items: [
            { id: 'dup_item', type: 'hookPill', at: 1, text: 'أول' },
            { id: 'dup_item', type: 'hookPill', at: 2, text: 'ثانٍ' },
          ],
        },
        {
          ...baseValid.scenes[0],
          id: 'dup_scene',
          from: 10,
          to: 15,
          items: [],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('scenes.1.id');
      expect(paths).toContain('scenes.0.items.1.id');
    }
  });

  it('rejects unknown component type', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [
        {
          ...baseValid.scenes[0],
          items: [{ type: 'nonExistentWidget', at: 1, text: 'اختبار' }],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path.startsWith('scenes.0.items.0'))).toBe(true);
    }
  });

  it('rejects invalid color strings and out-of-range numbers', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [
        {
          ...baseValid.scenes[0],
          items: [
            { type: 'hookPill', at: 1, text: 'اختبار', color: 'not-a-color', size: 2 },
          ],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('scenes.0.items.0.color');
      expect(paths).toContain('scenes.0.items.0.size');
    }
  });

  it('rejects cross-field item violations (out < at, shatter breakAt < at, wordFade empty)', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [
        {
          ...baseValid.scenes[0],
          items: [
            { type: 'hookPill', at: 5, out: 2, text: 'خطأ وقت' },
            { type: 'shatter', at: 4, breakAt: 3, text: 'تحطم' },
            { type: 'wordFade', at: 2 },
          ],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('scenes.0.items.0.out');
      expect(paths).toContain('scenes.0.items.1.breakAt');
      expect(paths).toContain('scenes.0.items.2.text');
    }
  });

  it('rejects undefined media references in footage and items', () => {
    const result = validateContent({
      ...baseValid,
      scenes: [
        {
          ...baseValid.scenes[0],
          footage: { media: 'missing_video', offset: 0 },
          items: [{ type: 'pictureCard', at: 1, image: 'missing_image' }],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain('scenes.0.footage.media');
      expect(paths).toContain('scenes.0.items.0.image');
    }
  });
});

describe('@video-editor/schema — component registry & editor widget metadata', () => {
  it('registers all 22 components with Arabic labels, defaults, and fields', () => {
    expect(COMPONENT_TYPES).toHaveLength(22);
    expect(Object.keys(COMPONENT_REGISTRY)).toHaveLength(22);

    for (const type of COMPONENT_TYPES) {
      const meta = COMPONENT_REGISTRY[type];
      expect(meta.type).toBe(type);
      expect(meta.labelAr.length).toBeGreaterThan(0);
      expect(meta.descriptionAr.length).toBeGreaterThan(0);
      expect(meta.fields.length).toBeGreaterThan(0);
      expect(meta.fields.some((f) => f.name === 'at' && f.widget === 'time' && f.supportsWordLink)).toBe(true);
    }
  });

  it('exposes kashida, color suggestions + custom, font-role + custom, and media picker widgets', () => {
    const hookText = COMPONENT_REGISTRY.hookPill.fields.find((f) => f.name === 'text');
    expect(hookText?.widget).toBe('text-kashida');
    expect(hookText?.supportsKashida).toBe(true);

    const hookColor = COMPONENT_REGISTRY.hookPill.fields.find((f) => f.name === 'color');
    expect(hookColor?.widget).toBe('color');
    expect(hookColor?.allowCustom).toBe(true);
    expect(hookColor?.suggestions).toEqual(THEME_COLOR_TOKENS);

    const labelRole = COMPONENT_REGISTRY.labelBand.fields.find((f) => f.name === 'role');
    expect(labelRole?.widget).toBe('font-role');
    expect(labelRole?.allowCustom).toBe(true);
    expect(labelRole?.suggestions).toEqual(FONT_ROLES);

    const docImage = COMPONENT_REGISTRY.documentCard.fields.find((f) => f.name === 'image');
    expect(docImage?.widget).toBe('media');
    expect(docImage?.mediaKind).toBe('image');
  });
});

describe('@video-editor/schema — migration runner', () => {
  it.each(ALL_CONTENT_FIXTURES)('migrates legacy %s from v0 to v1 with stable IDs', (_name, fixture) => {
    const snapshot = JSON.stringify(fixture);
    const result = migrateContent(fixture);

    // Input must never be mutated
    expect(JSON.stringify(fixture)).toBe(snapshot);

    expect(result.fromVersion).toBe(0);
    expect(result.toVersion).toBe(SCHEMA_VERSION);
    expect(result.migrated).toBe(true);
    expect(result.appliedSteps).toEqual(['0->1']);
    expect(result.content.version).toBe(SCHEMA_VERSION);
    expect(result.content.meta.aspectRatio).toBe('9:16');
    expect(result.content.meta.width).toBe(1080);
    expect(result.content.meta.height).toBe(1920);
    expect(result.content.meta.theme).toBe('sham-riyada');

    for (const scene of result.content.scenes) {
      expect(scene.id).toMatch(/^scene_\d+$/);
      for (const item of scene.items ?? []) {
        expect(item.id).toMatch(/^scene_\d+_item_\d+$/);
      }
    }

    // Re-running migration on the upgraded document is a clean no-op
    const secondRun = migrateContent(result.content);
    expect(secondRun.migrated).toBe(false);
    expect(secondRun.appliedSteps).toEqual([]);
    expect(secondRun.content).toEqual(result.content);
  });

  it('preserves existing IDs and 16:9 aspect ratio during migration', () => {
    const legacy16x9 = {
      meta: { title: 'حلقة أفقية', duration: 15, aspectRatio: '16:9' },
      scenes: [
        {
          id: 'custom_opening',
          layout: 'full',
          from: 0,
          to: 15,
          items: [{ id: 'my_title', type: 'hookPill', at: 0.5, text: 'أهلاً' }],
        },
      ],
    };

    const result = migrateContent(legacy16x9);
    expect(result.content.meta.aspectRatio).toBe('16:9');
    expect(result.content.meta.width).toBe(1920);
    expect(result.content.meta.height).toBe(1080);
    expect(result.content.scenes[0]?.id).toBe('custom_opening');
    expect(result.content.scenes[0]?.items?.[0]?.id).toBe('my_title');
  });

  it('throws clear errors on unsupported future versions or invalid root types', () => {
    expect(() => migrateContent(null)).toThrow();
    expect(() => migrateContent({ version: 99, meta: { title: 'x', duration: 1 }, scenes: [] })).toThrow(
      /أحدث من الإصدار المدعوم/,
    );
  });
});

describe('@video-editor/schema — JSON Schema generation sync', () => {
  it('matches schema/content.schema.json on disk', () => {
    const fresh = generateContentJsonSchema();
    expect(fresh.$id).toBe(JSON_SCHEMA_ID);
    expect(fresh.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(generatedSchemaFile).toEqual(fresh);
  });

  it('includes all 22 component types in the generated JSON Schema', () => {
    const serialized = JSON.stringify(generatedSchemaFile);
    for (const type of COMPONENT_TYPES) {
      expect(serialized).toContain(`"const":"${type}"`);
    }
  });
});
