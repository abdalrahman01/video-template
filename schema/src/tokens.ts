import { z } from 'zod';

/** Supported built-in themes (every token must exist in both themes). */
export const THEME_NAMES = ['sham-riyada', 'ababil'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** Supported aspect ratios for v1 (vertical 9:16 and horizontal 16:9). */
export const ASPECT_RATIOS = ['9:16', '16:9'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/** Canonical stage dimensions in pixels per aspect ratio. */
export const STAGE_SIZES: Record<AspectRatio, { readonly width: number; readonly height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
};

/** All color tokens defined across themes/sham-riyada/theme.json and themes/ababil/theme.json. */
export const THEME_COLOR_TOKENS = [
  'bg',
  'bgGlow1',
  'bgGlow2',
  'bgDark',
  'pattern',
  'starSmall',
  'starSmallGlow',
  'starBig',
  'starBigGlow',
  'primary',
  'primary2',
  'primaryBright',
  'primaryDeep',
  'frame',
  'frameGlow',
  'accent',
  'accent2',
  'danger',
  'danger2',
  'cream',
  'text',
  'textSoft',
  'ink',
  'titleBar',
  'titleBarText',
  'badgeBg',
  'badgeBg2',
  'badgeText',
  'tagA',
  'tagA2',
  'tagB',
  'tagB2',
  'capMint',
  'capCream',
  'phraseGold',
  'phraseGold2',
  'phraseGlow',
  'phrasePink',
  'phraseEcho',
  'phraseYellow',
  'highlight',
  'highlightMark',
  'verseText',
  'verseRef',
  'verseGlow',
  'verseBand',
  'glow',
  'glowCool',
  'line',
  'lineGlow',
  'panelDark',
  'ambient',
  'quoteText',
  'wash',
  'noteBox',
  'notePlate',
  'noteBar',
  'noteBarText',
  'noteTile',
  'noteText',
  'dot',
  'rule',
  'glass',
  'arc',
  'connector',
  'placeholderA',
  'placeholderB',
  'placeholderText',
] as const;
export type ThemeColorToken = (typeof THEME_COLOR_TOKENS)[number];

/** Named gradient presets supported by kineticPhrase. */
export const KINETIC_COLOR_PRESETS = ['gold', 'cream', 'pink', 'mint'] as const;
export type KineticColorPreset = (typeof KINETIC_COLOR_PRESETS)[number];

/** Built-in font roles exposed as CSS variables (--f-*). */
export const FONT_ROLES = ['display', 'body', 'verse', 'kufi'] as const;
export type FontRole = (typeof FONT_ROLES)[number];

/** Scene layout modes. */
export const SCENE_LAYOUTS = ['card', 'full'] as const;
export type SceneLayout = (typeof SCENE_LAYOUTS)[number];

/** Render layers available inside a scene. */
export const LAYERS = ['underCard', 'card', 'cardTop', 'stage', 'overlay', 'full'] as const;
export type LayerName = (typeof LAYERS)[number];

/** Named layout slots mapped to {layer, x, y} in engine/layouts.js. */
export const SLOTS = [
  'underCard',
  'underCard2',
  'underCard3',
  'bottom',
  'top',
  'center',
  'inCard',
  'inCardLow',
] as const;
export type SlotName = (typeof SLOTS)[number];

/** Named media box presets inside the card layout. */
export const MEDIA_BOX_PRESETS = [
  'full',
  'inset',
  'insetSmall',
  'insetTall',
  'wide',
  'top',
] as const;
export type MediaBoxPreset = (typeof MEDIA_BOX_PRESETS)[number];

/** Scene entry transitions supported by engine/layouts.js. */
export const TRANSITIONS = ['cut', 'flash', 'whiteFrame', 'lightLeak', 'blurLift'] as const;
export type TransitionType = (typeof TRANSITIONS)[number];

/** Video object-fit modes. */
export const VIDEO_FITS = ['cover', 'contain', 'fill'] as const;
export type VideoFit = (typeof VIDEO_FITS)[number];

/** Common GSAP easing strings for UI autocomplete. */
export const COMMON_EASES = [
  'none',
  'power1.in',
  'power1.out',
  'power1.inOut',
  'power2.in',
  'power2.out',
  'power2.inOut',
  'power3.in',
  'power3.out',
  'power3.inOut',
  'expo.out',
  'expo.inOut',
  'back.out(1.2)',
  'back.out(1.3)',
  'back.out(2.2)',
] as const;

const THEME_COLOR_TOKEN_SET: ReadonlySet<string> = new Set(THEME_COLOR_TOKENS);
const KINETIC_PRESET_SET: ReadonlySet<string> = new Set(KINETIC_COLOR_PRESETS);

/** Matches hex (#rgb, #rgba, #rrggbb, #rrggbbaa), rgb/rgba, hsl/hsla, var(--...), or transparent. */
export const CSS_COLOR_REGEX =
  /^(transparent|#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-zA-Z0-9_-]+\))$/;

export function isThemeColorToken(value: string): value is ThemeColorToken {
  return THEME_COLOR_TOKEN_SET.has(value);
}

export function isValidColorValue(value: string): boolean {
  return THEME_COLOR_TOKEN_SET.has(value) || CSS_COLOR_REGEX.test(value);
}

export function isValidKineticColorValue(value: string): boolean {
  return KINETIC_PRESET_SET.has(value) || isValidColorValue(value);
}

export const ThemeNameSchema = z.enum(THEME_NAMES).describe('هوية القالب (sham-riyada أو ababil)');

export const AspectRatioSchema = z
  .enum(ASPECT_RATIOS)
  .describe('نسبة أبعاد الفيديو (9:16 عمودي أو 16:9 أفقي)');

export const ThemeColorTokenSchema = z.enum(THEME_COLOR_TOKENS);

/** Accepts any theme color token OR a valid custom CSS color value. */
export const ColorValueSchema = z
  .string()
  .min(1, 'يجب تحديد لون أو رمز هوية صالح')
  .refine(isValidColorValue, {
    message: 'القيمة يجب أن تكون رمز لون من الهوية أو لون CSS صالح (مثل #f8b425 أو rgba(...))',
  })
  .describe('رمز لون من الهوية (مفضل) أو قيمة لون CSS مخصصة');

/** Accepts kineticPhrase presets (gold, cream, pink, mint), any theme token, or a custom CSS color. */
export const KineticColorValueSchema = z
  .string()
  .min(1, 'يجب تحديد لون أو نمط تدرج صالح')
  .refine(isValidKineticColorValue, {
    message:
      'القيمة يجب أن تكون نمط تدرج (gold/cream/pink/mint) أو رمز لون من الهوية أو لون CSS صالح',
  })
  .describe('نمط تدرج العبارة أو رمز لون من الهوية أو لون CSS مخصص');

/** Accepts built-in font roles (display, body, verse, kufi) OR a custom font family name. */
export const FontRoleSchema = z
  .string()
  .min(1, 'يجب تحديد دور خط أو اسم خط صالح')
  .describe('دور الخط من الهوية (display/body/verse/kufi) أو اسم خط مخصص');

export const SceneLayoutSchema = z.enum(SCENE_LAYOUTS).describe('تخطيط المشهد (card أو full)');
export const LayerSchema = z.enum(LAYERS).describe('طبقة العرض داخل المشهد');
export const SlotSchema = z.enum(SLOTS).describe('الموضع المسمّى الجاهز للعنصر');
export const MediaBoxPresetSchema = z
  .enum(MEDIA_BOX_PRESETS)
  .describe('قالب جاهز لمربع الفيديو داخل البطاقة');
export const TransitionSchema = z.enum(TRANSITIONS).describe('نوع الانتقال عند بداية المشهد');
export const VideoFitSchema = z.enum(VIDEO_FITS).describe('طريقة ملاءمة الفيديو داخل الإطار');
export const EaseSchema = z
  .string()
  .min(1, 'دالة التسارع لا يمكن أن تكون فارغة')
  .describe('دالة التسارع في GSAP مثل power2.out أو expo.out أو back.out(1.3)');

/** Media reference ID or relative media path. */
export const MediaIdSchema = z
  .string()
  .min(1, 'معرّف الوسيط لا يمكن أن يكون فارغاً')
  .describe('معرّف وسيط معرّف في media أو مسار ملف وسيط');

/** 2D point [x, y] in stage/card pixels. */
export const PointSchema = z
  .tuple([z.number(), z.number()])
  .describe('إحداثي ثنائي الأبعاد [x, y] بالبكسل');

/** Rectangle [x, y, width, height] in stage/card pixels. */
export const BoxSchema = z
  .tuple([
    z.number(),
    z.number(),
    z.number().positive('عرض الإطار يجب أن يكون أكبر من صفر'),
    z.number().positive('ارتفاع الإطار يجب أن يكون أكبر من صفر'),
  ])
  .describe('مستطيل [x, y, width, height] بالبكسل');

/** Stable identifier for scenes and items. */
export const StableIdSchema = z
  .string()
  .min(1, 'المعرّف لا يمكن أن يكون فارغاً')
  .max(128, 'المعرّف طويل جداً')
  .regex(/^[a-zA-Z0-9_-]+$/, 'المعرّف يجب أن يحتوي فقط على حروف إنجليزية وأرقام و - و _')
  .describe('معرّف ثابت وفريد للمشهد أو العنصر');
