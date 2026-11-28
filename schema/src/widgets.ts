import {
  COMMON_EASES,
  FONT_ROLES,
  KINETIC_COLOR_PRESETS,
  LAYERS,
  SLOTS,
  THEME_COLOR_TOKENS,
  type LayerName,
} from './tokens.js';

/** Editor UI widget types used to auto-generate the properties panel. */
export type WidgetType =
  | 'text'
  | 'text-kashida'
  | 'textarea'
  | 'number'
  | 'slider'
  | 'boolean'
  | 'select'
  | 'color'
  | 'font-role'
  | 'time'
  | 'media'
  | 'box'
  | 'point'
  | 'points'
  | 'ease'
  | 'array'
  | 'object';

export type FieldGroup = 'content' | 'timing' | 'layout' | 'style' | 'animation' | 'advanced';

export interface SelectOption {
  readonly value: string;
  readonly labelAr: string;
}

export interface FieldMeta {
  readonly name: string;
  readonly labelAr: string;
  readonly descriptionAr?: string;
  readonly widget: WidgetType;
  readonly group: FieldGroup;
  readonly required?: boolean;
  readonly defaultValue?: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: 's' | 'px' | 'deg' | 'deg/s' | '%';
  readonly options?: readonly SelectOption[];
  readonly suggestions?: readonly string[];
  readonly allowCustom?: boolean;
  readonly supportsKashida?: boolean;
  readonly supportsWordLink?: boolean;
  readonly mediaKind?: 'image' | 'video' | 'audio' | 'any';
  readonly itemFields?: readonly FieldMeta[];
}

export type ComponentCategory = 'core_text' | 'phrases' | 'islamic' | 'diagrams';

export const COMPONENT_CATEGORY_LABELS_AR: Record<ComponentCategory, string> = {
  core_text: 'نصوص أساسية',
  phrases: 'عبارات وشرائط',
  islamic: 'محتوى شرعي ووثائق',
  diagrams: 'أشكال ورسوم وبطاقات',
};

export const LAYER_OPTIONS: readonly SelectOption[] = LAYERS.map((value) => {
  const labels: Record<LayerName, string> = {
    underCard: 'أسفل البطاقة (يتحرك معها)',
    card: 'داخل البطاقة',
    cardTop: 'أعلى شريط البطاقة',
    stage: 'المسرح الثابت',
    overlay: 'الطبقة العلوية',
    full: 'كامل الشاشة',
  };
  return { value, labelAr: labels[value] };
});

export const SLOT_OPTIONS: readonly SelectOption[] = SLOTS.map((value) => {
  const labels: Record<(typeof SLOTS)[number], string> = {
    underCard: 'أسفل البطاقة 1',
    underCard2: 'أسفل البطاقة 2',
    underCard3: 'أسفل البطاقة 3',
    bottom: 'أسفل المسرح',
    top: 'أعلى المسرح',
    center: 'منتصف المسرح',
    inCard: 'داخل البطاقة (وسط)',
    inCardLow: 'داخل البطاقة (أسفل)',
  };
  return { value, labelAr: labels[value] };
});

export const FONT_ROLE_SUGGESTIONS: readonly string[] = [...FONT_ROLES];
export const COLOR_SUGGESTIONS: readonly string[] = [...THEME_COLOR_TOKENS];
export const KINETIC_COLOR_SUGGESTIONS: readonly string[] = [
  ...KINETIC_COLOR_PRESETS,
  ...THEME_COLOR_TOKENS,
];
export const EASE_SUGGESTIONS: readonly string[] = [...COMMON_EASES];

/** Shared base timing & placement fields available on every registered component. */
export const COMMON_ITEM_FIELDS: readonly FieldMeta[] = [
  {
    name: 'at',
    labelAr: 'وقت الظهور',
    descriptionAr: 'الزمن بالثواني على الخط الزمني للفيديو مع إمكانية الربط بكلمة',
    widget: 'time',
    group: 'timing',
    required: true,
    min: 0,
    step: 0.05,
    unit: 's',
    supportsWordLink: true,
  },
  {
    name: 'out',
    labelAr: 'وقت الاختفاء',
    descriptionAr: 'الزمن بالثواني لاختفاء العنصر (اتركه فارغاً للبقاء حتى نهاية المشهد)',
    widget: 'time',
    group: 'timing',
    min: 0,
    step: 0.05,
    unit: 's',
    defaultValue: null,
    supportsWordLink: true,
  },
  {
    name: 'layer',
    labelAr: 'الطبقة',
    widget: 'select',
    group: 'layout',
    options: LAYER_OPTIONS,
  },
  {
    name: 'slot',
    labelAr: 'الموضع الجاهز',
    widget: 'select',
    group: 'layout',
    options: SLOT_OPTIONS,
  },
  {
    name: 'move',
    labelAr: 'مفاتيح الحركة',
    descriptionAr: 'نقل العنصر تدريجياً عبر الزمن إلى إزاحات (x, y)',
    widget: 'array',
    group: 'animation',
    itemFields: [
      {
        name: 'at',
        labelAr: 'الوقت',
        widget: 'time',
        group: 'timing',
        required: true,
        min: 0,
        step: 0.05,
        unit: 's',
        supportsWordLink: true,
      },
      { name: 'x', labelAr: 'إزاحة X', widget: 'number', group: 'layout', unit: 'px', defaultValue: 0 },
      { name: 'y', labelAr: 'إزاحة Y', widget: 'number', group: 'layout', unit: 'px', defaultValue: 0 },
      { name: 'dur', labelAr: 'المدة', widget: 'number', group: 'timing', min: 0, max: 30, step: 0.05, unit: 's', defaultValue: 0.6 },
      { name: 'ease', labelAr: 'التسارع', widget: 'ease', group: 'animation', suggestions: EASE_SUGGESTIONS, allowCustom: true, defaultValue: 'power2.inOut' },
    ],
  },
];

/** Helper constructors for concise, consistent field definitions. */
export const field = {
  textKashida: (
    name: string,
    labelAr: string,
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'text-kashida',
    group: 'content',
    supportsKashida: true,
    ...extra,
  }),
  text: (name: string, labelAr: string, extra: Partial<FieldMeta> = {}): FieldMeta => ({
    name,
    labelAr,
    widget: 'text',
    group: 'content',
    ...extra,
  }),
  color: (
    name: string,
    labelAr: string,
    defaultValue: string | null = 'text',
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'color',
    group: 'style',
    defaultValue,
    suggestions: COLOR_SUGGESTIONS,
    allowCustom: true,
    ...extra,
  }),
  fontRole: (
    name: string,
    labelAr: string,
    defaultValue = 'display',
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'font-role',
    group: 'style',
    defaultValue,
    suggestions: FONT_ROLE_SUGGESTIONS,
    allowCustom: true,
    ...extra,
  }),
  time: (name: string, labelAr: string, extra: Partial<FieldMeta> = {}): FieldMeta => ({
    name,
    labelAr,
    widget: 'time',
    group: 'timing',
    min: 0,
    step: 0.05,
    unit: 's',
    supportsWordLink: true,
    ...extra,
  }),
  media: (
    name: string,
    labelAr: string,
    mediaKind: 'image' | 'video' | 'audio' | 'any' = 'image',
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'media',
    group: 'content',
    mediaKind,
    ...extra,
  }),
  num: (
    name: string,
    labelAr: string,
    defaultValue: number | null | undefined,
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'number',
    group: 'layout',
    defaultValue,
    ...extra,
  }),
  bool: (
    name: string,
    labelAr: string,
    defaultValue: boolean,
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'boolean',
    group: 'style',
    defaultValue,
    ...extra,
  }),
  select: (
    name: string,
    labelAr: string,
    options: readonly SelectOption[],
    defaultValue: string,
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'select',
    group: 'style',
    options,
    defaultValue,
    ...extra,
  }),
  box: (
    name: string,
    labelAr: string,
    defaultValue: readonly [number, number, number, number],
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'box',
    group: 'layout',
    defaultValue,
    unit: 'px',
    ...extra,
  }),
  point: (
    name: string,
    labelAr: string,
    defaultValue: readonly [number, number],
    extra: Partial<FieldMeta> = {},
  ): FieldMeta => ({
    name,
    labelAr,
    widget: 'point',
    group: 'layout',
    defaultValue,
    unit: 'px',
    ...extra,
  }),
};
