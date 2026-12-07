import { z } from 'zod';
import { ItemSchema } from './components.js';
import {
  AspectRatioSchema,
  BoxSchema,
  EaseSchema,
  MediaBoxPresetSchema,
  MediaIdSchema,
  SceneLayoutSchema,
  StableIdSchema,
  ThemeNameSchema,
  TransitionSchema,
  VideoFitSchema,
} from './tokens.js';

/** Current content schema version. */
export const SCHEMA_VERSION = 1 as const;

/** Relative `$schema` reference for `content/<clip>.json` files in VS Code / Copilot. */
export const CONTENT_SCHEMA_REF = '../schema/content.schema.json' as const;

export const GalleryStampSchema = z
  .tuple([z.number().min(0), z.string().min(1)])
  .describe('لقطة معاينة في المعرض [الزمن بالثواني، التسمية]');

export const MetaSchema = z
  .object({
    title: z.string().min(1, 'عنوان الفيديو لا يمكن أن يكون فارغاً'),
    theme: ThemeNameSchema.optional(),
    fps: z.number().int().min(1).max(120).optional(),
    duration: z.number().positive('مدة الفيديو يجب أن تكون أكبر من صفر'),
    aspectRatio: AspectRatioSchema.optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    gallery: z.array(GalleryStampSchema).optional(),
  })
  .describe('البيانات الأساسية للفيديو (العنوان، الهوية، الإطارات، المدة، المقاس)');

export const BrandSchema = z
  .object({
    cardTitle: z.string().optional(),
    cardSubtitle: z.string().optional(),
    badgeTitle: z.string().optional(),
    badgeSub: z.string().optional(),
    cardLogo: z.string().optional(),
  })
  .describe('نصوص الهوية المعروضة على البطاقة والشارة');

export const MediaEntrySchema = z
  .object({
    src: z.string().min(1, 'مسار ملف الوسيط لا يمكن أن يكون فارغاً'),
    audio: z.boolean().optional(),
    audioOffset: z.number().min(0).optional(),
    label: z.string().optional(),
  })
  .describe('تعريف ملف وسيط (فيديو أو صورة أو صوت) داخل مجلد المشروع');

export const FootageCutSchema = z
  .object({
    media: MediaIdSchema,
    at: z.number().min(0).optional(),
    offset: z.number().min(0).optional(),
    fit: VideoFitSchema.optional(),
    focus: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100)]).optional(),
  })
  .describe('مقطع فيديو مربوط بالمشهد');

export const MediaBoxKeySchema = z
  .object({
    at: z.number().min(0, 'وقت مفتاح مربع الفيديو يجب أن يكون ≥ 0'),
    box: z.union([MediaBoxPresetSchema, BoxSchema]),
    dur: z.number().min(0).max(30).optional(),
    ease: EaseSchema.optional(),
    radius: z.number().min(0).max(200).optional(),
  })
  .describe('مفتاح حركة لمربع الفيديو داخل البطاقة');

export const AssemblyKeySchema = z
  .object({
    at: z.number().min(0, 'وقت مفتاح حركة البطاقة يجب أن يكون ≥ 0'),
    y: z.number().optional(),
    scale: z.number().min(0.1).max(5).optional(),
    dur: z.number().min(0).max(30).optional(),
    ease: EaseSchema.optional(),
  })
  .describe('مفتاح حركة لمجموعة الشارة والبطاقة');

export const SceneSchema = z
  .object({
    id: StableIdSchema.optional(),
    layout: SceneLayoutSchema,
    from: z.number().min(0, 'بداية المشهد يجب أن تكون ≥ 0'),
    to: z.number().positive('نهاية المشهد يجب أن تكون أكبر من صفر').optional(),
    intro: z.boolean().optional(),
    badge: z.boolean().optional(),
    transitionIn: TransitionSchema.optional(),
    footage: z.union([FootageCutSchema, z.array(FootageCutSchema).min(1)]).optional(),
    mediaBox: z.array(MediaBoxKeySchema).optional(),
    assembly: z.array(AssemblyKeySchema).optional(),
    items: z.array(ItemSchema).optional(),
  })
  .describe('مشهد زمني يحتوي على لقطات وعناصر رسومية');

/** Base object schema (also used for clean JSON Schema generation). */
export const BaseContentSchema = z
  .object({
    $schema: z.string().min(1).optional().describe('مرجع مخطط JSON Schema للإكمال التلقائي'),
    version: z
      .number()
      .int()
      .min(1)
      .max(SCHEMA_VERSION)
      .optional()
      .describe(`إصدار مخطط المحتوى (الحالي: ${SCHEMA_VERSION})`),
    meta: MetaSchema,
    brand: BrandSchema.optional(),
    media: z.record(z.string().min(1), MediaEntrySchema).optional(),
    scenes: z.array(SceneSchema).min(1, 'يجب أن يحتوي الملف على مشهد واحد على الأقل'),
  })
  .describe('ملف محتوى فيديو قالب شام الريادة (مصدر الحقيقة الوحيد)');

const DIRECT_FILE_PATH_REGEX = /\.(png|jpe?g|svg|webp|mp4|webm|m4a|mp3|wav)$/i;

function isKnownMedia(mediaId: string, definedMedia: ReadonlySet<string>): boolean {
  return definedMedia.has(mediaId) || DIRECT_FILE_PATH_REGEX.test(mediaId);
}

/** Complete ContentSchema with cross-field integrity checks. */
export const ContentSchema = BaseContentSchema.superRefine((doc, ctx) => {
  const mediaKeys = new Set(Object.keys(doc.media ?? {}));
  const seenSceneIds = new Set<string>();
  const seenItemIds = new Set<string>();

  doc.scenes.forEach((scene, sceneIdx) => {
    if (scene.id) {
      if (seenSceneIds.has(scene.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['scenes', sceneIdx, 'id'],
          message: `معرّف المشهد "${scene.id}" مكرر`,
        });
      }
      seenSceneIds.add(scene.id);
    }

    if (scene.to != null && scene.to <= scene.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['scenes', sceneIdx, 'to'],
        message: `نهاية المشهد (${scene.to}) يجب أن تكون أكبر من بدايته (${scene.from})`,
      });
    }

    if (scene.footage) {
      const cuts = Array.isArray(scene.footage) ? scene.footage : [scene.footage];
      cuts.forEach((cut, cutIdx) => {
        if (!isKnownMedia(cut.media, mediaKeys)) {
          ctx.addIssue({
            code: 'custom',
            path: Array.isArray(scene.footage)
              ? ['scenes', sceneIdx, 'footage', cutIdx, 'media']
              : ['scenes', sceneIdx, 'footage', 'media'],
            message: `الوسيط "${cut.media}" غير معرّف في قسم media`,
          });
        }
      });
    }

    (scene.items ?? []).forEach((item, itemIdx) => {
      if (item.id) {
        if (seenItemIds.has(item.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['scenes', sceneIdx, 'items', itemIdx, 'id'],
            message: `معرّف العنصر "${item.id}" مكرر`,
          });
        }
        seenItemIds.add(item.id);
      }

      const checkMediaRef = (mediaId: string | null | undefined, subPath: (string | number)[]) => {
        if (mediaId && !isKnownMedia(mediaId, mediaKeys)) {
          ctx.addIssue({
            code: 'custom',
            path: ['scenes', sceneIdx, 'items', itemIdx, ...subPath],
            message: `الوسيط "${mediaId}" غير معرّف في قسم media`,
          });
        }
      };

      switch (item.type) {
        case 'tagPair':
          checkMediaRef(item.right?.image, ['right', 'image']);
          checkMediaRef(item.left?.image, ['left', 'image']);
          break;
        case 'hadithPanel':
          checkMediaRef(item.medallion, ['medallion']);
          break;
        case 'documentCard':
        case 'spinner':
        case 'pictureCard':
          checkMediaRef(item.image, ['image']);
          break;
        case 'shatter':
          checkMediaRef(item.image, ['image']);
          break;
        default:
          break;
      }
    });
  });
});

export type VideoContent = z.infer<typeof ContentSchema>;
export type VideoMeta = z.infer<typeof MetaSchema>;
export type VideoBrand = z.infer<typeof BrandSchema>;
export type MediaEntry = z.infer<typeof MediaEntrySchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type FootageCut = z.infer<typeof FootageCutSchema>;
export type MediaBoxKey = z.infer<typeof MediaBoxKeySchema>;
export type AssemblyKey = z.infer<typeof AssemblyKeySchema>;

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
  readonly code: string;
}

export type ValidationResult =
  | { readonly ok: true; readonly data: VideoContent }
  | { readonly ok: false; readonly errors: readonly ValidationIssue[] };

/** Format Zod issues into a clean, structured list suitable for CLI, tests, and the editor error panel. */
export function formatValidationErrors(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    message: issue.message,
    code: issue.code,
  }));
}

/** Validate unknown JSON input against ContentSchema and return a structured result. */
export function validateContent(input: unknown): ValidationResult {
  const parsed = ContentSchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  return { ok: false, errors: formatValidationErrors(parsed.error) };
}
