import { z } from 'zod';
import {
  BoxSchema,
  ColorValueSchema,
  EaseSchema,
  FontRoleSchema,
  KineticColorValueSchema,
  LayerSchema,
  MediaIdSchema,
  PointSchema,
  SlotSchema,
  StableIdSchema,
  type LayerName,
} from './tokens.js';
import {
  COMMON_ITEM_FIELDS,
  EASE_SUGGESTIONS,
  KINETIC_COLOR_SUGGESTIONS,
  field,
  type ComponentCategory,
  type FieldMeta,
} from './widgets.js';

/** Word-link anchor tying an item's time to a word in <clip>.words.json. */
export const WordRefSchema = z
  .object({
    wordIndex: z.number().int().min(0).describe('فهرس الكلمة في ملف الكلمات'),
    offset: z.number().optional().describe('إزاحة زمنية بالثواني عن بداية الكلمة'),
  })
  .describe('ربط توقيت العنصر بكلمة محددة في التفريغ الصوتي');

/** Motion keyframe moving an item wrapper over time. */
export const MoveKeySchema = z
  .object({
    at: z.number().min(0, 'وقت مفتاح الحركة يجب أن يكون ≥ 0'),
    x: z.number().optional(),
    y: z.number().optional(),
    dur: z.number().min(0).max(60).optional(),
    ease: EaseSchema.optional(),
  })
  .describe('مفتاح حركة لنقل العنصر على المسرح');

/** Base properties shared by all registered items. */
const BaseItemShape = {
  id: StableIdSchema.optional(),
  at: z.number().min(0, 'وقت الظهور يجب أن يكون ≥ 0').describe('وقت ظهور العنصر بالثواني'),
  out: z
    .number()
    .min(0, 'وقت الاختفاء يجب أن يكون ≥ 0')
    .nullable()
    .optional()
    .describe('وقت اختفاء العنصر بالثواني (null للبقاء حتى نهاية المشهد)'),
  wordRef: WordRefSchema.optional(),
  layer: LayerSchema.optional(),
  slot: SlotSchema.optional(),
  move: z.array(MoveKeySchema).optional(),
  style: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
};

/* =====================================================================
 * 1. core_text.js (3 components)
 * ===================================================================== */

export const HookPillItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('hookPill'),
    text: z.string().min(1, 'نص الشريط لا يمكن أن يكون فارغاً'),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(400).optional(),
    color: ColorValueSchema.optional(),
    variant: z.enum(['pill', 'gold']).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    pad: z.number().min(0).max(300).optional(),
    swoosh: z.boolean().optional(),
  })
  .describe('شريط خطّاف ملون أو نص ذهبي ينكشف من اليمين لليسار');

const TagSideSchema = z.object({
  text: z.string().min(1, 'نص البطاقة لا يمكن أن يكون فارغاً'),
  image: MediaIdSchema.optional(),
});

export const TagPairItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('tagPair'),
    right: TagSideSchema.optional(),
    left: TagSideSchema.optional(),
    center: z
      .object({
        small: z.string().optional(),
        big: z.string().optional(),
      })
      .nullable()
      .optional(),
    y: z.number().optional(),
    hub: PointSchema.optional(),
    colorRight: ColorValueSchema.optional(),
    colorLeft: ColorValueSchema.optional(),
    size: z.number().min(12).max(300).optional(),
  })
  .describe('بطاقتان متقابلتان مع صور وروابط متقطعة ونص وسطي اختياري');

const CaptionLineEntrySchema = z.object({
  text: z.string().min(1, 'نص السطر لا يمكن أن يكون فارغاً'),
  at: z.number().min(0).optional(),
  size: z.number().min(12).max(300).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  gap: z.number().min(0).max(500).optional(),
  from: ColorValueSchema.optional(),
  to: ColorValueSchema.optional(),
  dir: z.string().min(1).optional(),
  role: FontRoleSchema.optional(),
  weight: z.number().int().min(100).max(900).optional(),
  scaleX: z.number().min(0.2).max(4).optional(),
  scaleY: z.number().min(0.2).max(4).optional(),
  maxWidth: z.number().min(50).max(2000).optional(),
  mode: z.enum(['softWipe', 'words', 'clip']).optional(),
  dur: z.number().min(0.01).max(30).optional(),
  times: z.array(z.number().min(0)).optional(),
  wordGap: z.number().min(0.01).max(10).optional(),
});

export const CaptionLinesItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('captionLines'),
    lines: z.array(CaptionLineEntrySchema).min(1, 'يجب إدخال سطر واحد على الأقل'),
    x: z.number().optional(),
    y: z.number().optional(),
    mode: z.enum(['softWipe', 'words', 'clip']).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    gap: z.number().min(0).max(500).optional(),
    stagger: z.number().min(0).max(30).optional(),
    lag: z.number().min(0).max(500).optional(),
    glow: z.boolean().optional(),
  })
  .describe('أسطر تعليق نصية تنكشف بالمسح الناعم أو كلمة بكلمة أو بالقص');

/* =====================================================================
 * 2. phrases.js (7 components)
 * ===================================================================== */

export const KineticPhraseItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('kineticPhrase'),
    text: z.string().min(1, 'نص العبارة لا يمكن أن يكون فارغاً'),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(400).optional(),
    color: KineticColorValueSchema.optional(),
    drift: z
      .object({
        x: z.number().optional(),
        y: z.number().optional(),
        scale: z.number().min(0.1).max(5).optional(),
      })
      .optional(),
    echoes: z.array(z.number().min(0.5).max(5)).optional(),
    maxWidth: z.number().min(50).max(2000).optional(),
    hold: z.number().min(0.1).max(120).optional(),
  })
  .describe('عبارة كبيرة متدرجة تصعد من التمويه مع انجراف بطيء ونسخ صدى');

export const RisePhraseItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('risePhrase'),
    text: z.string().min(1, 'نص العبارة لا يمكن أن يكون فارغاً'),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(400).optional(),
    color: ColorValueSchema.optional(),
    echo: z.number().min(0).max(5).optional(),
    echoDy: z.number().min(-500).max(500).optional(),
    scaleX: z.number().min(0.2).max(4).optional(),
    scaleY: z.number().min(0.2).max(4).optional(),
    maxWidth: z.number().min(50).max(2000).optional(),
  })
  .describe('عبارة تصعد من الأسفل مع صدى كبير خافت وخروج سريع');

export const CardWordsItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('cardWords'),
    words: z
      .array(
        z.object({
          text: z.string().min(1, 'نص الكلمة لا يمكن أن يكون فارغاً'),
          x: z.number().optional(),
          y: z.number().optional(),
          at: z.number().min(0).optional(),
          size: z.number().min(12).max(400).optional(),
        }),
      )
      .min(1, 'يجب إدخال كلمة واحدة على الأقل'),
    size: z.number().min(12).max(400).optional(),
    gap: z.number().min(0).max(30).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    rise: z.number().min(-200).max(200).optional(),
    color: ColorValueSchema.optional(),
  })
  .describe('كلمات بارزة تنبثق داخل البطاقة مع ارتفاع خفيف');

export const WordFadeItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('wordFade'),
    text: z.string().min(1).optional(),
    groups: z
      .array(
        z.object({
          text: z.string().min(1, 'نص المجموعة لا يمكن أن يكون فارغاً'),
          at: z.number().min(0),
        }),
      )
      .min(1)
      .optional(),
    stagger: z.number().min(0).max(30).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(400).optional(),
    color: ColorValueSchema.optional(),
    dur: z.number().min(0.01).max(30).optional(),
    dx: z.number().min(-500).max(500).optional(),
    shadow: z.string().optional(),
    scaleX: z.number().min(0.2).max(4).optional(),
    scaleY: z.number().min(0.2).max(4).optional(),
    maxWidth: z.number().min(50).max(2000).optional(),
  })
  .describe('كلمات أو مجموعات تظهر تدريجياً مع انزلاق جانبي');

export const LabelBandItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('labelBand'),
    text: z.string().min(1, 'نص الشريط لا يمكن أن يكون فارغاً'),
    box: BoxSchema.optional(),
    color: ColorValueSchema.optional(),
    variant: z.enum(['reveal', 'center']).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    size: z.number().min(12).max(400).optional(),
    role: FontRoleSchema.optional(),
    weight: z.number().int().min(100).max(900).optional(),
    textColor: ColorValueSchema.optional(),
  })
  .describe('شريط عنوان ملون ينكشف من اليمين أو يتوسع من المنتصف');

export const CaptionRowItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('captionRow'),
    text: z.string().min(1, 'نص السطر لا يمكن أن يكون فارغاً'),
    y: z.number().optional(),
    side: z.enum(['right', 'left']).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    size: z.number().min(12).max(300).optional(),
    dot: ColorValueSchema.optional(),
    rule: ColorValueSchema.optional(),
    petals: z.number().int().min(0).max(32).optional(),
    x0: z.number().optional(),
    x1: z.number().optional(),
    color: ColorValueSchema.nullable().optional(),
    scaleX: z.number().min(0.2).max(4).optional(),
    scaleY: z.number().min(0.2).max(4).optional(),
    fit: z.boolean().optional(),
  })
  .describe('نقطة وخط يمتد منها مع ظهور الكلمات تباعاً');

export const OpenBoxItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('openBox'),
    text: z.string().min(1, 'نص الصندوق لا يمكن أن يكون فارغاً'),
    x: z.number().optional(),
    y: z.number().optional(),
    h: z.number().min(20).max(1000).optional(),
    size: z.number().min(12).max(400).optional(),
    width: z.number().min(20).max(2000).nullable().optional(),
    dur: z.number().min(0.01).max(30).optional(),
    color: ColorValueSchema.optional(),
    textColor: ColorValueSchema.optional(),
    lead: z.number().min(0).max(10).optional(),
    scaleX: z.number().min(0.2).max(4).optional(),
  })
  .describe('صندوق يفتح من المنتصف بوميض أبيض ثم لون الهوية لكشف النص');

/* =====================================================================
 * 3. islamic.js (3 components)
 * ===================================================================== */

export const VerseBlockItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('verseBlock'),
    lines: z
      .array(
        z.object({
          text: z.string().min(1, 'نص الآية أو المرجع لا يمكن أن يكون فارغاً'),
          kind: z.enum(['ayah', 'ref']).optional(),
          at: z.number().min(0).optional(),
          wordGap: z.number().min(0.01).max(10).optional(),
          x: z.number().optional(),
          y: z.number().optional(),
        }),
      )
      .min(1, 'يجب إدخال سطر واحد على الأقل'),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(200).optional(),
    refSize: z.number().min(10).max(200).optional(),
    lineGap: z.number().min(10).max(300).optional(),
    wordGap: z.number().min(0.01).max(10).optional(),
    maxWidth: z.number().min(50).max(2000).optional(),
    highlights: z
      .array(
        z.object({
          line: z.number().int().min(0).optional(),
          at: z.number().min(0),
          dur: z.number().min(0.01).max(60).optional(),
          ease: EaseSchema.optional(),
        }),
      )
      .optional(),
  })
  .describe('كتلة آيات قرآنية تظهر كلمة بكلمة مع سطر مرجع وتظليل متتابع');

export const HadithPanelItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('hadithPanel'),
    lines: z
      .array(
        z.union([
          z.string().min(1, 'نص السطر لا يمكن أن يكون فارغاً'),
          z.object({
            text: z.string().min(1, 'نص السطر لا يمكن أن يكون فارغاً'),
            at: z.number().min(0).optional(),
            x: z.number().optional(),
          }),
        ]),
      )
      .min(1, 'يجب إدخال سطر واحد على الأقل'),
    medallion: MediaIdSchema.nullable().optional(),
    label: z.string().optional(),
    top: z.number().optional(),
    size: z.number().min(12).max(300).optional(),
    band: z
      .object({
        line: z.number().int().min(0).optional(),
        at: z.number().min(0),
        dur: z.number().min(0.01).max(60).optional(),
      })
      .nullable()
      .optional(),
    exit: z.enum(['slide', 'fade']).optional(),
    wordGap: z.number().min(0.01).max(10).optional(),
    lineGap: z.number().min(20).max(400).optional(),
  })
  .describe('لوحة حديث شريف بميدالية وإطار ذهبي ونجوم ثمانية وشريط تمييز');

export const DocumentCardItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('documentCard'),
    image: MediaIdSchema,
    box: BoxSchema.optional(),
    entry: z.enum(['fly', 'flip']).optional(),
    highlight: z
      .object({
        y: z.number().optional(),
        h: z.number().min(1).max(500).optional(),
        at: z.number().min(0),
        dur: z.number().min(0.01).max(60).optional(),
        ease: EaseSchema.optional(),
        from: z.number().min(0).max(1).optional(),
        to: z.number().min(0).max(1).optional(),
      })
      .nullable()
      .optional(),
    exit: z.enum(['left', 'fade']).optional(),
  })
  .describe('بطاقة وثيقة أو صفحة تدخل بالطيران أو الانقلاب مع قلم تظليل');

/* =====================================================================
 * 4. diagrams.js (9 components)
 * ===================================================================== */

export const ArcWordsItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('arcWords'),
    center: PointSchema.optional(),
    rx: z.number().min(10).max(2000).optional(),
    ry: z.number().min(10).max(2000).optional(),
    span: z.number().min(5).max(180).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    words: z
      .array(
        z.object({
          text: z.string().min(1, 'نص الكلمة لا يمكن أن يكون فارغاً'),
          x: z.number().optional(),
          y: z.number().optional(),
          size: z.number().min(12).max(300).optional(),
          at: z.number().min(0).optional(),
        }),
      )
      .optional(),
    dot: z.boolean().optional(),
  })
  .describe('قوس متقطع فوق الشارة مع نقطة متحركة وكلمات حول القوس');

export const DashedConnectorItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('dashedConnector'),
    points: z.array(PointSchema).min(2, 'يجب تحديد نقطتين على الأقل للمنحنى'),
    dur: z.number().min(0.01).max(30).optional(),
    dash: z.string().min(1).optional(),
    width: z.number().min(1).max(60).optional(),
    color: ColorValueSchema.optional(),
    ends: z.boolean().optional(),
    ease: EaseSchema.optional(),
  })
  .describe('رابط منحنٍ متقطع يُرسم تدريجياً عبر نقاط محددة');

export const NoteCardItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('noteCard'),
    heading: z.array(z.string()).optional(),
    bar: z.string().optional(),
    tiles: z.array(z.string()).max(3, 'بطاقة الملاحظة تدعم 3 مربعات كحد أقصى').optional(),
    box: BoxSchema.optional(),
  })
  .describe('بطاقة ملاحظة بأيقونة وعنوان وشريط مؤشر وثلاثة مربعات');

export const WindowOutlineItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('windowOutline'),
    dur: z.number().min(0.01).max(30).optional(),
    x0: z.number().optional(),
    x1: z.number().optional(),
    top: z.number().optional(),
    legEnd: z.number().optional(),
    radius: z.number().min(0).max(200).optional(),
    color: ColorValueSchema.optional(),
    width: z.number().min(1).max(60).optional(),
  })
  .describe('إطار نافذة دائري الزوايا يُرسم تدريجياً مع تلاشي الساقين');

export const GlassPanelItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('glassPanel'),
    box: BoxSchema.optional(),
    blur: z.number().min(0).max(100).optional(),
    drawDur: z.number().min(0.01).max(30).optional(),
    eraseDur: z.number().min(0.01).max(30).optional(),
    line: ColorValueSchema.optional(),
  })
  .describe('لوح زجاجي مصنفر مع حد أبيض يُرسم حوله ويُمسح عند الخروج');

export const SpinnerItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('spinner'),
    image: MediaIdSchema,
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(10).max(1500).optional(),
    speed: z.number().min(-720).max(720).optional(),
    angle: z.number().min(-360).max(360).optional(),
    fade: z.number().min(0).max(10).optional(),
    flicker: z.boolean().optional(),
    glow: z.boolean().optional(),
  })
  .describe('صورة دائرية تدور باستمرار مع توهج ووميض اختياري');

export const ShatterItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('shatter'),
    breakAt: z.number().min(0, 'وقت التحطّم يجب أن يكون ≥ 0'),
    text: z.string().min(1).optional(),
    image: MediaIdSchema.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    size: z.number().min(12).max(400).optional(),
    w: z.number().min(10).max(1920).optional(),
    h: z.number().min(10).max(1920).optional(),
    color: ColorValueSchema.optional(),
    slices: z.number().int().min(2).max(30).optional(),
    seed: z.number().int().min(1).optional(),
    fadeIn: z.number().min(0).max(10).optional(),
  })
  .describe('نص أو صورة تظهر ثم تتحطم إلى شرائح متساقطة');

export const CalloutPillItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('calloutPill'),
    text: z.string().min(1, 'نص النداء لا يمكن أن يكون فارغاً'),
    box: BoxSchema.optional(),
    size: z.number().min(12).max(300).optional(),
    color: ColorValueSchema.optional(),
    dur: z.number().min(0.01).max(30).optional(),
  })
  .describe('كبسولة نداء بارزة مع خط زاوية وحلقة ونجمة دوّارة');

export const PictureCardItemSchema = z
  .object({
    ...BaseItemShape,
    type: z.literal('pictureCard'),
    image: MediaIdSchema,
    box: BoxSchema.optional(),
    entry: z.enum(['slideDown', 'fade', 'zoom']).optional(),
    dur: z.number().min(0.01).max(30).optional(),
    radius: z.number().min(0).max(200).optional(),
  })
  .describe('صورة مؤطّرة بإطار الهوية تدخل بالانزلاق أو التلاشي أو التكبير');

/** Discriminated union of all 22 registered components. */
export const RawItemSchema = z.discriminatedUnion('type', [
  HookPillItemSchema,
  TagPairItemSchema,
  CaptionLinesItemSchema,
  KineticPhraseItemSchema,
  RisePhraseItemSchema,
  CardWordsItemSchema,
  WordFadeItemSchema,
  LabelBandItemSchema,
  CaptionRowItemSchema,
  OpenBoxItemSchema,
  VerseBlockItemSchema,
  HadithPanelItemSchema,
  DocumentCardItemSchema,
  ArcWordsItemSchema,
  DashedConnectorItemSchema,
  NoteCardItemSchema,
  WindowOutlineItemSchema,
  GlassPanelItemSchema,
  SpinnerItemSchema,
  ShatterItemSchema,
  CalloutPillItemSchema,
  PictureCardItemSchema,
]);

/** Full ItemSchema including cross-field validations. */
export const ItemSchema = RawItemSchema.superRefine((item, ctx) => {
  if (item.out != null && item.out < item.at) {
    ctx.addIssue({
      code: 'custom',
      path: ['out'],
      message: `وقت الاختفاء (${item.out}) يجب أن يكون أكبر من أو يساوي وقت الظهور (${item.at})`,
    });
  }
  if (item.type === 'wordFade' && !item.text && !item.groups) {
    ctx.addIssue({
      code: 'custom',
      path: ['text'],
      message: 'عنصر wordFade يتطلب تحديد "text" أو "groups"',
    });
  }
  if (item.type === 'shatter') {
    if (!item.text && !item.image) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'عنصر shatter يتطلب تحديد "text" أو "image"',
      });
    }
    if (item.breakAt < item.at) {
      ctx.addIssue({
        code: 'custom',
        path: ['breakAt'],
        message: `وقت التحطّم (${item.breakAt}) يجب أن يكون ≥ وقت الظهور (${item.at})`,
      });
    }
  }
  if (item.type === 'tagPair' && !item.right && !item.left && !item.center) {
    ctx.addIssue({
      code: 'custom',
      path: ['right'],
      message: 'عنصر tagPair يتطلب تحديد "right" أو "left" أو "center" على الأقل',
    });
  }
});

export type ContentItem = z.infer<typeof ItemSchema>;
export type ComponentType = ContentItem['type'];

export const COMPONENT_TYPES: readonly ComponentType[] = [
  'hookPill',
  'tagPair',
  'captionLines',
  'kineticPhrase',
  'risePhrase',
  'cardWords',
  'wordFade',
  'labelBand',
  'captionRow',
  'openBox',
  'verseBlock',
  'hadithPanel',
  'documentCard',
  'arcWords',
  'dashedConnector',
  'noteCard',
  'windowOutline',
  'glassPanel',
  'spinner',
  'shatter',
  'calloutPill',
  'pictureCard',
] as const;

export interface ComponentMeta {
  readonly type: ComponentType;
  readonly labelAr: string;
  readonly descriptionAr: string;
  readonly category: ComponentCategory;
  readonly defaultLayer: LayerName;
  readonly defaults: Record<string, unknown>;
  readonly fields: readonly FieldMeta[];
}

/** Complete Arabic UI + widget registry for all 22 components (drives Phase 2 properties panel). */
export const COMPONENT_REGISTRY: Record<ComponentType, ComponentMeta> = {
  hookPill: {
    type: 'hookPill',
    labelAr: 'شريط خطّاف',
    descriptionAr: 'شريط بارز ملون أو نص ذهبي ينكشف من اليمين لليسار مع قوس اختياري',
    category: 'core_text',
    defaultLayer: 'underCard',
    defaults: {
      x: 547,
      y: 1077,
      size: 106,
      color: 'danger',
      variant: 'pill',
      dur: 0.75,
      pad: 60,
      out: null,
      swoosh: false,
      layer: 'underCard',
    },
    fields: [
      field.textKashida('text', 'النص', { required: true }),
      field.select(
        'variant',
        'النمط',
        [
          { value: 'pill', labelAr: 'شريط ملون' },
          { value: 'gold', labelAr: 'نص ذهبي متدرج' },
        ],
        'pill',
      ),
      field.color('color', 'اللون', 'danger'),
      field.num('x', 'موضع X', 547, { unit: 'px' }),
      field.num('y', 'موضع Y', 1077, { unit: 'px' }),
      field.num('size', 'حجم الخط', 106, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('pad', 'الحشوة الأفقية', 60, { min: 0, max: 300, unit: 'px', group: 'layout' }),
      field.num('dur', 'مدة الظهور', 0.75, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.bool('swoosh', 'قوس زخرفي سفلي', false),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  tagPair: {
    type: 'tagPair',
    labelAr: 'بطاقتان متقابلتان',
    descriptionAr: 'نقطة ربط تتفرع لبطاقتين يميناً ويساراً مع صور اختيارية ونص وسطي',
    category: 'core_text',
    defaultLayer: 'underCard',
    defaults: {
      y: 1272,
      hub: [548, 1150],
      colorRight: 'tagA',
      colorLeft: 'tagB',
      size: 84,
      out: null,
      layer: 'underCard',
      center: null,
    },
    fields: [
      {
        name: 'right',
        labelAr: 'البطاقة اليمنى',
        widget: 'object',
        group: 'content',
        itemFields: [
          field.textKashida('text', 'النص', { required: true }),
          field.media('image', 'الصورة', 'image'),
        ],
      },
      {
        name: 'left',
        labelAr: 'البطاقة اليسرى',
        widget: 'object',
        group: 'content',
        itemFields: [
          field.textKashida('text', 'النص', { required: true }),
          field.media('image', 'الصورة', 'image'),
        ],
      },
      {
        name: 'center',
        labelAr: 'النص الوسطي',
        widget: 'object',
        group: 'content',
        itemFields: [
          field.textKashida('small', 'السطر الصغير'),
          field.textKashida('big', 'السطر الكبير'),
        ],
      },
      field.num('y', 'موضع Y للبطاقتين', 1272, { unit: 'px' }),
      field.point('hub', 'نقطة التفرع', [548, 1150]),
      field.color('colorRight', 'لون البطاقة اليمنى', 'tagA'),
      field.color('colorLeft', 'لون البطاقة اليسرى', 'tagB'),
      field.num('size', 'حجم الخط', 84, { min: 12, max: 300, unit: 'px', group: 'style' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  captionLines: {
    type: 'captionLines',
    labelAr: 'أسطر تعليق',
    descriptionAr: 'أسطر نصية متعددة تنكشف بالمسح الناعم أو كلمة بكلمة أو بالقص',
    category: 'core_text',
    defaultLayer: 'underCard',
    defaults: {
      mode: 'softWipe',
      dur: 0.7,
      gap: 110,
      stagger: 0.6,
      lag: 90,
      glow: true,
      out: null,
      slot: 'underCard',
    },
    fields: [
      {
        name: 'lines',
        labelAr: 'الأسطر',
        widget: 'array',
        group: 'content',
        required: true,
        itemFields: [
          field.textKashida('text', 'النص', { required: true }),
          field.time('at', 'وقت السطر'),
          field.num('size', 'حجم الخط', 72, { min: 12, max: 300, unit: 'px', group: 'style' }),
          field.color('from', 'لون بداية التدرج', 'capCream'),
          field.color('to', 'لون نهاية التدرج', 'capMint'),
          field.fontRole('role', 'دور الخط', 'display'),
          field.num('weight', 'سماكة الخط', 700, { min: 100, max: 900, step: 100, group: 'style' }),
          field.num('x', 'موضع X', undefined, { unit: 'px' }),
          field.num('y', 'موضع Y', undefined, { unit: 'px' }),
          field.num('wordGap', 'الفاصل بين الكلمات', 0.3, { min: 0.01, max: 10, step: 0.02, unit: 's', group: 'timing' }),
        ],
      },
      field.select(
        'mode',
        'طريقة الكشف',
        [
          { value: 'softWipe', labelAr: 'مسح ناعم' },
          { value: 'words', labelAr: 'كلمة بكلمة' },
          { value: 'clip', labelAr: 'قص مباشر' },
        ],
        'softWipe',
        { group: 'animation' },
      ),
      field.num('x', 'موضع X', undefined, { unit: 'px' }),
      field.num('y', 'موضع Y', undefined, { unit: 'px' }),
      field.num('dur', 'مدة الكشف', 0.7, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.num('gap', 'التباعد العمودي', 110, { min: 0, max: 500, unit: 'px' }),
      field.num('stagger', 'الفاصل بين الأسطر', 0.6, { min: 0, max: 30, step: 0.05, unit: 's', group: 'timing' }),
      field.num('lag', 'مسافة التمويه', 90, { min: 0, max: 500, unit: 'px', group: 'animation' }),
      field.bool('glow', 'توهج ناعم', true),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  kineticPhrase: {
    type: 'kineticPhrase',
    labelAr: 'عبارة حركية',
    descriptionAr: 'عبارة متدرجة كبيرة تصعد من التمويه مع انجراف بطيء ونسخ صدى',
    category: 'phrases',
    defaultLayer: 'underCard',
    defaults: {
      out: null,
      x: 540,
      y: 1200,
      size: 128,
      color: 'gold',
      drift: { x: 0, y: -20, scale: 1.04 },
      echoes: [1.3],
      maxWidth: 1000,
      layer: 'underCard',
      hold: 4,
    },
    fields: [
      field.textKashida('text', 'العبارة', { required: true }),
      field.color('color', 'نمط التدرج / اللون', 'gold', { suggestions: KINETIC_COLOR_SUGGESTIONS }),
      field.num('x', 'موضع X', 540, { unit: 'px' }),
      field.num('y', 'موضع Y', 1200, { unit: 'px' }),
      field.num('size', 'حجم الخط', 128, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('maxWidth', 'أقصى عرض', 1000, { min: 50, max: 2000, unit: 'px' }),
      field.num('hold', 'مدة البقاء الافتراضية', 4, { min: 0.1, max: 120, step: 0.1, unit: 's', group: 'timing' }),
      {
        name: 'drift',
        labelAr: 'الانجراف البطيء',
        widget: 'object',
        group: 'animation',
        itemFields: [
          field.num('x', 'انجراف X', 0, { unit: 'px' }),
          field.num('y', 'انجراف Y', -20, { unit: 'px' }),
          field.num('scale', 'التكبير', 1.04, { min: 0.1, max: 5, step: 0.01 }),
        ],
      },
      ...COMMON_ITEM_FIELDS,
    ],
  },

  risePhrase: {
    type: 'risePhrase',
    labelAr: 'عبارة صاعدة',
    descriptionAr: 'عبارة تستقر من الأسفل مع صعود مستمر وصدى كبير خافت',
    category: 'phrases',
    defaultLayer: 'stage',
    defaults: {
      x: 540,
      y: 1460,
      size: 112,
      color: 'phrasePink',
      echo: 1.6,
      echoDy: -34,
      scaleX: 1,
      scaleY: 1,
      maxWidth: 960,
      layer: 'stage',
    },
    fields: [
      field.textKashida('text', 'العبارة', { required: true }),
      field.color('color', 'اللون', 'phrasePink'),
      field.num('x', 'موضع X', 540, { unit: 'px' }),
      field.num('y', 'موضع Y', 1460, { unit: 'px' }),
      field.num('size', 'حجم الخط', 112, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('echo', 'مقياس الصدى', 1.6, { min: 0, max: 5, step: 0.05, group: 'style' }),
      field.num('echoDy', 'إزاحة الصدى Y', -34, { min: -500, max: 500, unit: 'px', group: 'style' }),
      field.num('scaleX', 'مقياس أفقي', 1, { min: 0.2, max: 4, step: 0.05, group: 'style' }),
      field.num('scaleY', 'مقياس عمودي', 1, { min: 0.2, max: 4, step: 0.05, group: 'style' }),
      field.num('maxWidth', 'أقصى عرض', 960, { min: 50, max: 2000, unit: 'px' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  cardWords: {
    type: 'cardWords',
    labelAr: 'كلمات البطاقة',
    descriptionAr: 'كلمات كبيرة تنبثق داخل البطاقة مع ارتفاع خفيف',
    category: 'phrases',
    defaultLayer: 'card',
    defaults: {
      size: 132,
      gap: 0.43,
      dur: 0.17,
      rise: 14,
      color: 'text',
      layer: 'card',
      out: null,
    },
    fields: [
      {
        name: 'words',
        labelAr: 'الكلمات',
        widget: 'array',
        group: 'content',
        required: true,
        itemFields: [
          field.textKashida('text', 'الكلمة', { required: true }),
          field.time('at', 'وقت الكلمة'),
          field.num('x', 'موضع X', 216, { unit: 'px' }),
          field.num('y', 'موضع Y', 221, { unit: 'px' }),
          field.num('size', 'حجم الخط', 132, { min: 12, max: 400, unit: 'px', group: 'style' }),
        ],
      },
      field.color('color', 'اللون', 'text'),
      field.num('size', 'الحجم الافتراضي', 132, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('gap', 'الفاصل بين الكلمات', 0.43, { min: 0, max: 30, step: 0.01, unit: 's', group: 'timing' }),
      field.num('dur', 'مدة الانبثاق', 0.17, { min: 0.01, max: 30, step: 0.01, unit: 's', group: 'animation' }),
      field.num('rise', 'مسافة الصعود', 14, { min: -200, max: 200, unit: 'px', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  wordFade: {
    type: 'wordFade',
    labelAr: 'تلاشي الكلمات',
    descriptionAr: 'كلمات أو مجموعات تتلاشى للداخل بالتتابع مع انزلاق جانبي',
    category: 'phrases',
    defaultLayer: 'stage',
    defaults: {
      stagger: 0.4,
      x: 540,
      y: 1030,
      size: 104,
      color: 'text',
      dur: 1,
      dx: 38,
      out: null,
      layer: 'stage',
      shadow: '0 4px 4px rgba(0,0,0,.35)',
    },
    fields: [
      field.textKashida('text', 'النص الكامل'),
      {
        name: 'groups',
        labelAr: 'مجموعات الكلمات الموقّتة',
        widget: 'array',
        group: 'content',
        itemFields: [
          field.textKashida('text', 'النص', { required: true }),
          field.time('at', 'وقت الظهور', { required: true }),
        ],
      },
      field.color('color', 'اللون', 'text'),
      field.num('x', 'موضع X', 540, { unit: 'px' }),
      field.num('y', 'موضع Y', 1030, { unit: 'px' }),
      field.num('size', 'حجم الخط', 104, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('stagger', 'الفاصل بين الكلمات', 0.4, { min: 0, max: 30, step: 0.05, unit: 's', group: 'timing' }),
      field.num('dur', 'مدة التلاشي', 1, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.num('dx', 'مسافة الانزلاق X', 38, { min: -500, max: 500, unit: 'px', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  labelBand: {
    type: 'labelBand',
    labelAr: 'شريط عنوان',
    descriptionAr: 'شريط ملون بعرض محدد ينكشف من اليمين أو يتوسع من المنتصف',
    category: 'phrases',
    defaultLayer: 'underCard',
    defaults: {
      box: [78, 999, 946, 138],
      color: 'danger',
      variant: 'reveal',
      dur: 1.9,
      size: 92,
      role: 'display',
      textColor: 'text',
      out: null,
      layer: 'underCard',
    },
    fields: [
      field.textKashida('text', 'النص', { required: true }),
      field.box('box', 'الإطار [x, y, w, h]', [78, 999, 946, 138]),
      field.select(
        'variant',
        'طريقة الظهور',
        [
          { value: 'reveal', labelAr: 'كشف من اليمين لليسار' },
          { value: 'center', labelAr: 'توسع من المنتصف مع حواف' },
        ],
        'reveal',
        { group: 'animation' },
      ),
      field.color('color', 'لون الخلفية', 'danger'),
      field.color('textColor', 'لون النص', 'text'),
      field.fontRole('role', 'دور الخط', 'display'),
      field.num('size', 'حجم الخط', 92, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('weight', 'سماكة الخط', 700, { min: 100, max: 900, step: 100, group: 'style' }),
      field.num('dur', 'مدة الحركة', 1.9, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  captionRow: {
    type: 'captionRow',
    labelAr: 'سطر بنقطة وخط',
    descriptionAr: 'نقطة (أو زهرة) يمتد منها خط أفقي وتظهر فوقه الكلمات تباعاً',
    category: 'phrases',
    defaultLayer: 'stage',
    defaults: {
      y: 1080,
      side: 'right',
      dur: 1.7,
      size: 66,
      dot: 'dot',
      rule: 'rule',
      petals: 0,
      out: null,
      layer: 'stage',
      x0: 113,
      x1: 994,
      color: null,
    },
    fields: [
      field.textKashida('text', 'النص', { required: true }),
      field.select(
        'side',
        'جهة النقطة',
        [
          { value: 'right', labelAr: 'يمين' },
          { value: 'left', labelAr: 'يسار' },
        ],
        'right',
        { group: 'layout' },
      ),
      field.num('y', 'موضع Y', 1080, { unit: 'px' }),
      field.num('x0', 'بداية الخط X0', 113, { unit: 'px' }),
      field.num('x1', 'نهاية الخط X1', 994, { unit: 'px' }),
      field.num('size', 'حجم الخط', 66, { min: 12, max: 300, unit: 'px', group: 'style' }),
      field.num('dur', 'مدة الامتداد', 1.7, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.color('dot', 'لون النقطة', 'dot'),
      field.color('rule', 'لون الخط', 'rule'),
      field.color('color', 'لون النص (اختياري)', null),
      field.num('petals', 'عدد البتلات (0 = دائرة)', 0, { min: 0, max: 32, step: 1, group: 'style' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  openBox: {
    type: 'openBox',
    labelAr: 'صندوق متفتح',
    descriptionAr: 'صندوق ينفتح من المنتصف بوميض أبيض ثم لون الهوية ليظهر النص',
    category: 'phrases',
    defaultLayer: 'stage',
    defaults: {
      x: 588,
      y: 1049,
      h: 216,
      size: 150,
      width: null,
      dur: 0.9,
      color: 'accent',
      textColor: 'ink',
      out: null,
      layer: 'stage',
      lead: 0.167,
    },
    fields: [
      field.textKashida('text', 'النص', { required: true }),
      field.color('color', 'لون الصندوق', 'accent'),
      field.color('textColor', 'لون النص', 'ink'),
      field.num('x', 'مركز X', 588, { unit: 'px' }),
      field.num('y', 'أعلى الصندوق Y', 1049, { unit: 'px' }),
      field.num('h', 'الارتفاع', 216, { min: 20, max: 1000, unit: 'px' }),
      field.num('width', 'العرض (تلقائي عند تركه فارغاً)', null, { min: 20, max: 2000, unit: 'px' }),
      field.num('size', 'حجم الخط', 150, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('dur', 'مدة الفتح', 0.9, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.num('lead', 'تقدم الوميض الأبيض', 0.167, { min: 0, max: 10, step: 0.01, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  verseBlock: {
    type: 'verseBlock',
    labelAr: 'آية قرآنية',
    descriptionAr: 'أسطر قرآنية تُكتب كلمة بكلمة مع سطر السورة وتظليل متتابع للتلاوة',
    category: 'islamic',
    defaultLayer: 'card',
    defaults: {
      x: 499,
      y: 372,
      size: 34,
      wordGap: 0.07,
      highlights: [],
      out: null,
      layer: 'card',
    },
    fields: [
      {
        name: 'lines',
        labelAr: 'أسطر الآيات والمراجع',
        widget: 'array',
        group: 'content',
        required: true,
        itemFields: [
          field.text('text', 'النص (يُفضّل جلبه من المصحف المعتمد)', { required: true }),
          field.select(
            'kind',
            'نوع السطر',
            [
              { value: 'ayah', labelAr: 'آية قرآنية' },
              { value: 'ref', labelAr: 'اسم السورة / المرجع' },
            ],
            'ayah',
          ),
          field.time('at', 'وقت بداية السطر'),
          field.num('wordGap', 'الفاصل بين الكلمات', 0.07, { min: 0.01, max: 10, step: 0.01, unit: 's', group: 'timing' }),
          field.num('x', 'موضع X', undefined, { unit: 'px' }),
          field.num('y', 'موضع Y', undefined, { unit: 'px' }),
        ],
      },
      field.num('x', 'مركز X', 499, { unit: 'px' }),
      field.num('y', 'أول سطر Y', 372, { unit: 'px' }),
      field.num('size', 'حجم خط الآية', 34, { min: 12, max: 200, unit: 'px', group: 'style' }),
      field.num('refSize', 'حجم خط المرجع', undefined, { min: 10, max: 200, unit: 'px', group: 'style' }),
      field.num('lineGap', 'التباعد بين الأسطر', undefined, { min: 10, max: 300, unit: 'px' }),
      field.num('wordGap', 'الفاصل الافتراضي بين الكلمات', 0.07, { min: 0.01, max: 10, step: 0.01, unit: 's', group: 'timing' }),
      {
        name: 'highlights',
        labelAr: 'أشرطة التظليل',
        widget: 'array',
        group: 'animation',
        itemFields: [
          field.num('line', 'رقم السطر (يبدأ من 0)', 0, { min: 0, step: 1 }),
          field.time('at', 'وقت البداية', { required: true }),
          field.num('dur', 'المدة', 3, { min: 0.01, max: 60, step: 0.1, unit: 's', group: 'timing' }),
          { name: 'ease', labelAr: 'التسارع', widget: 'ease', group: 'animation', suggestions: EASE_SUGGESTIONS, allowCustom: true, defaultValue: 'none' },
        ],
      },
      ...COMMON_ITEM_FIELDS,
    ],
  },

  hadithPanel: {
    type: 'hadithPanel',
    labelAr: 'لوحة حديث شريف',
    descriptionAr: 'لوحة اقتباس نبوي بميدالية وإطار ذهبي ونجوم ثمانية وشريط تمييز اختياري',
    category: 'islamic',
    defaultLayer: 'stage',
    defaults: {
      medallion: null,
      label: 'محمد ﷺ',
      top: 1115,
      size: 81,
      band: null,
      out: null,
      exit: 'slide',
      layer: 'stage',
      wordGap: 0.1,
      lineGap: 120,
    },
    fields: [
      {
        name: 'lines',
        labelAr: 'أسطر الحديث',
        widget: 'array',
        group: 'content',
        required: true,
        itemFields: [field.textKashida('text', 'السطر', { required: true }), field.time('at', 'وقت البداية')],
      },
      field.media('medallion', 'صورة الميدالية (اختياري)', 'image'),
      field.text('label', 'تسمية الميدالية الافتراضية', { defaultValue: 'محمد ﷺ' }),
      field.num('top', 'أعلى الإطار Y', 1115, { unit: 'px' }),
      field.num('size', 'حجم الخط', 81, { min: 12, max: 300, unit: 'px', group: 'style' }),
      field.num('wordGap', 'الفاصل بين الكلمات', 0.1, { min: 0.01, max: 10, step: 0.01, unit: 's', group: 'timing' }),
      field.num('lineGap', 'التباعد بين الأسطر', 120, { min: 20, max: 400, unit: 'px' }),
      {
        name: 'band',
        labelAr: 'شريط تمييز خلف سطر',
        widget: 'object',
        group: 'style',
        itemFields: [
          field.num('line', 'رقم السطر', 0, { min: 0, step: 1 }),
          field.time('at', 'وقت البداية', { required: true }),
          field.num('dur', 'المدة', 3, { min: 0.01, max: 60, step: 0.1, unit: 's', group: 'timing' }),
        ],
      },
      field.select(
        'exit',
        'حركة الخروج',
        [
          { value: 'slide', labelAr: 'انزلاق جانبي' },
          { value: 'fade', labelAr: 'تلاشي مع تمويه' },
        ],
        'slide',
        { group: 'animation' },
      ),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  documentCard: {
    type: 'documentCard',
    labelAr: 'بطاقة وثيقة',
    descriptionAr: 'صورة صفحة أو وثيقة تدخل بالطيران أو الانقلاب مع تظليل سطر محدد',
    category: 'islamic',
    defaultLayer: 'card',
    defaults: {
      box: [213, 271, 587, 222],
      entry: 'fly',
      highlight: null,
      out: null,
      exit: 'left',
      layer: 'card',
    },
    fields: [
      field.media('image', 'صورة الوثيقة', 'image', { required: true }),
      field.box('box', 'الإطار [x, y, w, h]', [213, 271, 587, 222]),
      field.select(
        'entry',
        'حركة الدخول',
        [
          { value: 'fly', labelAr: 'طيران للأعلى' },
          { value: 'flip', labelAr: 'انقلاب ثلاثي الأبعاد' },
        ],
        'fly',
        { group: 'animation' },
      ),
      field.select(
        'exit',
        'حركة الخروج',
        [
          { value: 'left', labelAr: 'انزلاق لليسار' },
          { value: 'fade', labelAr: 'تلاشي' },
        ],
        'left',
        { group: 'animation' },
      ),
      {
        name: 'highlight',
        labelAr: 'قلم التظليل',
        widget: 'object',
        group: 'animation',
        itemFields: [
          field.time('at', 'وقت البداية', { required: true }),
          field.num('dur', 'المدة', 4, { min: 0.01, max: 60, step: 0.1, unit: 's', group: 'timing' }),
          field.num('y', 'موضع Y', 13, { unit: 'px' }),
          field.num('h', 'الارتفاع', 28, { min: 1, max: 500, unit: 'px' }),
          field.num('from', 'بداية التظليل (0–1)', 1, { min: 0, max: 1, step: 0.05 }),
          field.num('to', 'نهاية التظليل (0–1)', 0.3, { min: 0, max: 1, step: 0.05 }),
        ],
      },
      ...COMMON_ITEM_FIELDS,
    ],
  },

  arcWords: {
    type: 'arcWords',
    labelAr: 'كلمات حول قوس',
    descriptionAr: 'قوس متقطع يُرسم فوق الشارة مع نقطة متحركة وكلمات موزعة حوله',
    category: 'diagrams',
    defaultLayer: 'underCard',
    defaults: {
      center: [540, 452],
      rx: 470,
      ry: 320,
      span: 75,
      dur: 1.4,
      dot: true,
      out: null,
      layer: 'underCard',
      words: [],
    },
    fields: [
      {
        name: 'words',
        labelAr: 'الكلمات حول القوس',
        widget: 'array',
        group: 'content',
        itemFields: [
          field.textKashida('text', 'الكلمة', { required: true }),
          field.num('x', 'موضع X', undefined, { unit: 'px' }),
          field.num('y', 'موضع Y', undefined, { unit: 'px' }),
          field.num('size', 'حجم الخط', 80, { min: 12, max: 300, unit: 'px', group: 'style' }),
          field.time('at', 'وقت الظهور'),
        ],
      },
      field.point('center', 'مركز القوس', [540, 452]),
      field.num('rx', 'نصف القطر الأفقي', 470, { min: 10, max: 2000, unit: 'px' }),
      field.num('ry', 'نصف القطر العمودي', 320, { min: 10, max: 2000, unit: 'px' }),
      field.num('span', 'زاوية القوس', 75, { min: 5, max: 180, unit: 'deg' }),
      field.num('dur', 'مدة الرسم', 1.4, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.bool('dot', 'إظهار النقطة المتحركة', true),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  dashedConnector: {
    type: 'dashedConnector',
    labelAr: 'رابط متقطع',
    descriptionAr: 'خط منحنٍ متقطع يُرسم تدريجياً عبر سلسلة نقاط مع دوائر طرفية اختيارية',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      dur: 1.2,
      dash: '30 24',
      width: 6,
      color: 'connector',
      ends: false,
      out: null,
      layer: 'stage',
      ease: 'power2.inOut',
    },
    fields: [
      {
        name: 'points',
        labelAr: 'نقاط المسار',
        widget: 'points',
        group: 'layout',
        required: true,
        unit: 'px',
      },
      field.color('color', 'لون الخط', 'connector'),
      field.num('width', 'سماكة الخط', 6, { min: 1, max: 60, unit: 'px', group: 'style' }),
      field.text('dash', 'نمط التقطيع (مثل 30 24)', { defaultValue: '30 24', group: 'style' }),
      field.num('dur', 'مدة الرسم', 1.2, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      {
        name: 'ease',
        labelAr: 'التسارع',
        widget: 'ease',
        group: 'animation',
        suggestions: EASE_SUGGESTIONS,
        allowCustom: true,
        defaultValue: 'power2.inOut',
      },
      field.bool('ends', 'حلقات عند الطرفين', false),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  noteCard: {
    type: 'noteCard',
    labelAr: 'بطاقة ملاحظة',
    descriptionAr: 'بطاقة تفصيلية بأيقونة علوية وعنوان وشريط مؤشر وثلاثة مربعات سفلية',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      box: [124, 910, 874, 538],
      heading: [],
      bar: '',
      tiles: [],
      out: null,
      layer: 'stage',
    },
    fields: [
      {
        name: 'heading',
        labelAr: 'مجموعات العنوان',
        widget: 'array',
        group: 'content',
        itemFields: [field.textKashida('value', 'مقطع العنوان')],
      },
      field.textKashida('bar', 'نص الشريط الداكن'),
      {
        name: 'tiles',
        labelAr: 'المربعات الثلاثة',
        widget: 'array',
        group: 'content',
        itemFields: [field.textKashida('value', 'نص المربع (استخدم / لسطرين)')],
      },
      field.box('box', 'الإطار [x, y, w, h]', [124, 910, 874, 538]),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  windowOutline: {
    type: 'windowOutline',
    labelAr: 'إطار نافذة',
    descriptionAr: 'خط محيطي دائري الزوايا يُرسم تدريجياً وتتلاشى ساقاه للأسفل',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      dur: 3,
      x0: 138,
      x1: 947,
      top: 236,
      legEnd: 560,
      radius: 27,
      color: 'accent',
      width: 5,
      out: null,
      layer: 'stage',
    },
    fields: [
      field.color('color', 'لون الإطار', 'accent'),
      field.num('x0', 'الحافة اليسرى X0', 138, { unit: 'px' }),
      field.num('x1', 'الحافة اليمنى X1', 947, { unit: 'px' }),
      field.num('top', 'الحافة العلوية Y', 236, { unit: 'px' }),
      field.num('legEnd', 'نهاية الساقين Y', 560, { unit: 'px' }),
      field.num('radius', 'استدارة الزوايا', 27, { min: 0, max: 200, unit: 'px', group: 'style' }),
      field.num('width', 'سماكة الخط', 5, { min: 1, max: 60, unit: 'px', group: 'style' }),
      field.num('dur', 'مدة الرسم', 3, { min: 0.01, max: 30, step: 0.1, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  glassPanel: {
    type: 'glassPanel',
    labelAr: 'لوح زجاجي',
    descriptionAr: 'لوح زجاجي مصنفر مع إطار يُرسم حوله بالتدريج ويُمسح عند الخروج',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      box: [153, 842, 753, 753],
      blur: 11,
      drawDur: 1.7,
      out: null,
      eraseDur: 3,
      layer: 'stage',
      line: 'line',
    },
    fields: [
      field.box('box', 'الإطار [x, y, w, h]', [153, 842, 753, 753]),
      field.num('blur', 'درجة التمويه', 11, { min: 0, max: 100, unit: 'px', group: 'style' }),
      field.color('line', 'لون الحد', 'line'),
      field.num('drawDur', 'مدة الرسم', 1.7, { min: 0.01, max: 30, step: 0.1, unit: 's', group: 'animation' }),
      field.num('eraseDur', 'مدة المسح عند الخروج', 3, { min: 0.01, max: 30, step: 0.1, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  spinner: {
    type: 'spinner',
    labelAr: 'عنصر دوّار',
    descriptionAr: 'صورة دائرية تظهر بتلاشي وتدور بسرعة ثابتة مع توهج ووميض اختياري',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      x: 540,
      y: 1480,
      size: 340,
      speed: 15,
      angle: 0,
      fade: 0.3,
      flicker: false,
      glow: true,
      out: null,
      layer: 'stage',
    },
    fields: [
      field.media('image', 'الصورة', 'image', { required: true }),
      field.num('x', 'مركز X', 540, { unit: 'px' }),
      field.num('y', 'مركز Y', 1480, { unit: 'px' }),
      field.num('size', 'القطر', 340, { min: 10, max: 1500, unit: 'px' }),
      field.num('speed', 'سرعة الدوران', 15, { min: -720, max: 720, step: 1, unit: 'deg/s', group: 'animation' }),
      field.num('angle', 'الزاوية الابتدائية', 0, { min: -360, max: 360, unit: 'deg', group: 'animation' }),
      field.num('fade', 'مدة الظهور', 0.3, { min: 0, max: 10, step: 0.05, unit: 's', group: 'animation' }),
      field.bool('flicker', 'وميض عند الدخول', false, { group: 'animation' }),
      field.bool('glow', 'توهج خارجي', true),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  shatter: {
    type: 'shatter',
    labelAr: 'تحطّم متساقط',
    descriptionAr: 'نص أو صورة تظهر ثم تتحطم عند وقت محدد إلى شرائح متساقطة',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      x: 540,
      y: 1300,
      size: 120,
      w: 600,
      h: 300,
      color: 'text',
      slices: 9,
      seed: 3,
      layer: 'stage',
      fadeIn: 0.3,
    },
    fields: [
      field.textKashida('text', 'النص (أو اختر صورة)'),
      field.media('image', 'الصورة (بدلاً من النص)', 'image'),
      field.time('breakAt', 'وقت التحطّم', { required: true }),
      field.color('color', 'لون النص', 'text'),
      field.num('x', 'مركز X', 540, { unit: 'px' }),
      field.num('y', 'مركز Y', 1300, { unit: 'px' }),
      field.num('size', 'حجم الخط', 120, { min: 12, max: 400, unit: 'px', group: 'style' }),
      field.num('w', 'عرض الصورة', 600, { min: 10, max: 1920, unit: 'px' }),
      field.num('h', 'ارتفاع الصورة', 300, { min: 10, max: 1920, unit: 'px' }),
      field.num('slices', 'عدد الشرائح', 9, { min: 2, max: 30, step: 1, group: 'animation' }),
      field.num('seed', 'بذرة العشوائية', 3, { min: 1, step: 1, group: 'advanced' }),
      field.num('fadeIn', 'مدة الظهور', 0.3, { min: 0, max: 10, step: 0.05, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  calloutPill: {
    type: 'calloutPill',
    labelAr: 'كبسولة نداء',
    descriptionAr: 'كبسولة ملونة ينكشف نصها مع خط زاوية وحلقة ونجمة دوّارة',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      box: [161, 1108, 737, 184],
      size: 117,
      color: 'tagA',
      dur: 1.4,
      out: null,
      layer: 'stage',
    },
    fields: [
      field.textKashida('text', 'النص', { required: true }),
      field.box('box', 'الإطار [x, y, w, h]', [161, 1108, 737, 184]),
      field.color('color', 'لون الكبسولة', 'tagA'),
      field.num('size', 'حجم الخط', 117, { min: 12, max: 300, unit: 'px', group: 'style' }),
      field.num('dur', 'مدة الظهور', 1.4, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },

  pictureCard: {
    type: 'pictureCard',
    labelAr: 'بطاقة صورة',
    descriptionAr: 'صورة مؤطّرة بإطار الهوية تدخل بالانزلاق أو التلاشي أو التكبير',
    category: 'diagrams',
    defaultLayer: 'stage',
    defaults: {
      box: [226, 1120, 628, 339],
      entry: 'slideDown',
      dur: 0.7,
      out: null,
      layer: 'stage',
      radius: 10,
    },
    fields: [
      field.media('image', 'الصورة', 'image', { required: true }),
      field.box('box', 'الإطار [x, y, w, h]', [226, 1120, 628, 339]),
      field.select(
        'entry',
        'حركة الدخول',
        [
          { value: 'slideDown', labelAr: 'انزلاق للأسفل' },
          { value: 'fade', labelAr: 'تلاشي مع تمويه' },
          { value: 'zoom', labelAr: 'تكبير تدريجي' },
        ],
        'slideDown',
        { group: 'animation' },
      ),
      field.num('dur', 'مدة الدخول', 0.7, { min: 0.01, max: 30, step: 0.05, unit: 's', group: 'animation' }),
      field.num('radius', 'استدارة الحواف', 10, { min: 0, max: 200, unit: 'px', group: 'style' }),
      ...COMMON_ITEM_FIELDS,
    ],
  },
};
