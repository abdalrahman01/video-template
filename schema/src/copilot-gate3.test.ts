import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TYPES,
  SCHEMA_VERSION,
  STAGE_SIZES,
  migrateContent,
  validateContent,
  type ComponentType,
  type ValidationResult,
} from './index.js';

interface CopilotTestCase {
  readonly id: string;
  readonly description: string;
  readonly doc: Record<string, unknown>;
}

const SCHEMA_REF = '../schema/content.schema.json';

/**
 * 20 distinct, realistic Copilot authoring test cases covering:
 * - All 4 component categories & all 22 registered visual components
 * - Both themes (sham-riyada, ababil)
 * - Supported aspect ratios (9:16, 16:9)
 * - $schema reference, transitions, footage cuts, mediaBox, assembly, wordRef, move, legacy v0 migration
 */
const COPILOT_AUTHORING_CASES: readonly CopilotTestCase[] = [
  {
    id: 'case-01-hook-pill-intro',
    description: 'Vertical 9:16 sham-riyada intro with pill and gold hookPill variants',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'مقدمة تعريفية — شام الريادة',
        theme: 'sham-riyada',
        fps: 30,
        duration: 12,
        aspectRatio: '9:16',
      },
      brand: {
        cardTitle: 'مدارس شام الريادة',
        cardSubtitle: 'سلسلة الوعي الرقمي',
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
          intro: true,
          badge: true,
          footage: { media: 'speaker', offset: 0, fit: 'cover' },
          mediaBox: [{ at: 0, box: 'inset' }],
          items: [
            {
              id: 'hook_main',
              type: 'hookPill',
              at: 0.2,
              out: 5.5,
              text: 'هل سألت نفسك يوماً؟',
              variant: 'pill',
              color: 'danger',
              swoosh: true,
            },
            {
              id: 'hook_gold',
              type: 'hookPill',
              at: 6,
              out: 11.5,
              text: 'الإجابة أوضح مما تظن',
              variant: 'gold',
              color: 'accent',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-02-tag-pair-connector',
    description: 'Comparison scene with tagPair (images + center) and dashedConnector',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'مقارنة المنهجين',
        theme: 'sham-riyada',
        fps: 30,
        duration: 14,
        aspectRatio: '9:16',
      },
      media: {
        imgA: { src: 'media/a.jpg' },
        imgB: { src: 'media/b.jpg' },
      },
      scenes: [
        {
          id: 'compare_scene',
          layout: 'card',
          from: 0,
          to: 14,
          items: [
            {
              id: 'pair_1',
              type: 'tagPair',
              at: 0.8,
              out: 13,
              right: { text: 'العلم النافع', image: 'imgA' },
              left: { text: 'الوهم الشائع', image: 'imgB' },
              center: { small: 'الفرق بين', big: 'الحقيقة والوهم' },
              colorRight: 'tagA',
              colorLeft: 'tagB',
              hub: [540, 1140],
            },
            {
              id: 'conn_1',
              type: 'dashedConnector',
              at: 2.2,
              out: 13,
              points: [
                [300, 1280],
                [540, 1360],
                [780, 1280],
              ],
              color: 'connector',
              ends: true,
              ease: 'power2.inOut',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-03-caption-lines-wordref',
    description: 'captionLines with words & softWipe modes, wordRef, and move keyframes',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'تعليقات متزامنة مع الكلام',
        theme: 'sham-riyada',
        fps: 30,
        duration: 15,
      },
      scenes: [
        {
          id: 'captions_scene',
          layout: 'card',
          from: 0,
          to: 15,
          items: [
            {
              id: 'cap_words',
              type: 'captionLines',
              at: 1,
              out: 8,
              mode: 'words',
              glow: true,
              wordRef: { wordIndex: 4, offset: 0.05 },
              lines: [
                {
                  text: 'الصدق منجاة في الدنيا والآخرة',
                  from: 'capMint',
                  to: 'capCream',
                  role: 'display',
                  weight: 700,
                  times: [1, 1.4, 1.8, 2.2, 2.6],
                },
              ],
              move: [{ at: 4.5, y: -40, dur: 0.6, ease: 'power2.out' }],
            },
            {
              id: 'cap_wipe',
              type: 'captionLines',
              at: 8.5,
              mode: 'softWipe',
              lines: [
                { text: 'ابدأ بخطوة ثابتة كل يوم', from: 'capCream', to: 'text', role: 'body' },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-04-kinetic-phrases',
    description: 'kineticPhrase presets (gold, cream, pink, mint) with drift and echoes',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'عبارات حركية متدرجة',
        theme: 'ababil',
        fps: 30,
        duration: 16,
      },
      scenes: [
        {
          id: 'kinetic_scene',
          layout: 'full',
          from: 0,
          to: 16,
          items: [
            {
              id: 'kp_1',
              type: 'kineticPhrase',
              at: 0.5,
              out: 4,
              text: 'نور الفكرة',
              color: 'gold',
              drift: { x: 0, y: -15, scale: 1.05 },
              echoes: [1.25],
            },
            {
              id: 'kp_2',
              type: 'kineticPhrase',
              at: 4.2,
              out: 8,
              text: 'وضوح الرؤية',
              color: 'cream',
              hold: 3.5,
            },
            {
              id: 'kp_3',
              type: 'kineticPhrase',
              at: 8.2,
              out: 12,
              text: 'قوة الأثر',
              color: 'pink',
            },
            {
              id: 'kp_4',
              type: 'kineticPhrase',
              at: 12.2,
              text: 'ثبات المبدأ',
              color: 'mint',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-05-rise-and-word-fade',
    description: 'risePhrase and wordFade (both text and groups forms) in full layout',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'صعود وتلاشي الكلمات',
        theme: 'sham-riyada',
        fps: 30,
        duration: 14,
      },
      scenes: [
        {
          id: 'phrases_scene',
          layout: 'full',
          from: 0,
          to: 14,
          items: [
            {
              id: 'rise_1',
              type: 'risePhrase',
              at: 0.5,
              out: 5,
              text: 'التفكير النقدي مهارة تُكتسب',
              color: 'phrasePink',
              echo: 1.5,
              echoDy: -30,
            },
            {
              id: 'wf_text',
              type: 'wordFade',
              at: 5.5,
              out: 9.5,
              text: 'اقرأ وتدبّر قبل أن تحكم',
              color: 'text',
              stagger: 0.35,
            },
            {
              id: 'wf_groups',
              type: 'wordFade',
              at: 10,
              groups: [
                { text: 'الفهم أولاً', at: 10 },
                { text: 'ثم القرار', at: 11.5 },
              ],
              color: 'capMint',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-06-card-words-label-band',
    description: 'cardWords and labelBand (reveal + center) inside card layout',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'بطاقة الكلمات والشرائط',
        theme: 'sham-riyada',
        fps: 30,
        duration: 12,
      },
      scenes: [
        {
          id: 'card_words_scene',
          layout: 'card',
          from: 0,
          to: 12,
          items: [
            {
              id: 'cw_1',
              type: 'cardWords',
              at: 0.5,
              out: 6,
              color: 'text',
              words: [
                { text: 'المعرفة', at: 0.5, x: 250, y: 200 },
                { text: 'العمل', at: 1.5, x: 520, y: 200 },
                { text: 'الإتقان', at: 2.5, x: 760, y: 200 },
              ],
            },
            {
              id: 'lb_reveal',
              type: 'labelBand',
              at: 6.2,
              out: 9,
              text: 'الخلاصة العملية',
              variant: 'reveal',
              color: 'tagA',
              textColor: 'text',
              role: 'display',
              box: [100, 1020, 880, 120],
            },
            {
              id: 'lb_center',
              type: 'labelBand',
              at: 9.2,
              text: 'طبّق اليوم',
              variant: 'center',
              color: 'accent',
              textColor: 'ink',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-07-caption-row-open-box',
    description: 'captionRow (right/left with petals) and openBox on ababil theme',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'نقاط وخطوط وصندوق متفتح',
        theme: 'ababil',
        fps: 30,
        duration: 14,
      },
      scenes: [
        {
          id: 'rows_scene',
          layout: 'card',
          from: 0,
          to: 14,
          items: [
            {
              id: 'row_right',
              type: 'captionRow',
              at: 0.8,
              out: 7,
              text: 'النقطة الأولى: تحديد الهدف بوضوح',
              side: 'right',
              dot: 'dot',
              rule: 'rule',
              petals: 6,
            },
            {
              id: 'row_left',
              type: 'captionRow',
              at: 3,
              out: 9,
              text: 'النقطة الثانية: قياس الأثر',
              side: 'left',
              y: 1220,
              color: 'capCream',
            },
            {
              id: 'box_open',
              type: 'openBox',
              at: 9.5,
              text: 'النتيجة',
              color: 'accent',
              textColor: 'ink',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-08-verse-block-fatihah',
    description: 'Verified Quranic verseBlock (Al-Fatihah 1:1-2) with highlights',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'آيات من سورة الفاتحة',
        theme: 'sham-riyada',
        fps: 30,
        duration: 14,
      },
      scenes: [
        {
          id: 'quran_scene',
          layout: 'card',
          from: 0,
          to: 14,
          items: [
            {
              id: 'verse_fatihah',
              type: 'verseBlock',
              at: 0.6,
              layer: 'card',
              lines: [
                { text: '﴿بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ﴾', kind: 'ayah', at: 0.6 },
                { text: '﴿الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ﴾', kind: 'ayah', at: 3.8 },
                { text: '(١–٢) سورة الفاتحة', kind: 'ref', at: 7.2 },
              ],
              highlights: [
                { line: 0, at: 0.8, dur: 2.8, ease: 'none' },
                { line: 1, at: 4.0, dur: 3.0, ease: 'none' },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-09-verse-block-sample-refs',
    description: 'Quranic verseBlock with Aal-Imran 3:179 & An-Naml 27:65 + mediaBox transitions',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'علم الغيب لله وحده',
        theme: 'sham-riyada',
        fps: 30,
        duration: 18,
      },
      media: {
        bgClip: { src: 'media/bg.mp4' },
      },
      scenes: [
        {
          id: 'ghayb_scene',
          layout: 'card',
          from: 0,
          to: 18,
          footage: { media: 'bgClip', offset: 0 },
          mediaBox: [
            { at: 0, box: 'full' },
            { at: 4, box: 'insetSmall', dur: 1.2, ease: 'expo.out' },
            { at: 10, box: 'top', dur: 0.9, ease: 'power2.inOut' },
          ],
          items: [
            {
              id: 'verse_ghayb',
              type: 'verseBlock',
              at: 4.5,
              lines: [
                { text: '﴿وَمَا كَانَ اللَّهُ لِيُطْلِعَكُمْ عَلَى الْغَيْبِ﴾', kind: 'ayah', at: 4.5 },
                { text: '(١٧٩) سورة آل عمران', kind: 'ref', at: 7.5 },
                {
                  text: '﴿قُل لَّا يَعْلَمُ مَن فِي السَّمَاوَاتِ وَالْأَرْضِ الْغَيْبَ إِلَّا اللَّهُ﴾',
                  kind: 'ayah',
                  at: 10.2,
                },
                { text: '(٦٥) سورة النمل', kind: 'ref', at: 14.5 },
              ],
              move: [{ at: 10, y: -36, dur: 0.5, ease: 'power2.out' }],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-10-hadith-panel',
    description: 'hadithPanel with mixed string/object lines, medallion, band, and fade exit',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'حديث شريف — طلب العلم',
        theme: 'ababil',
        fps: 30,
        duration: 15,
      },
      media: {
        seal: { src: 'media/seal.png' },
      },
      scenes: [
        {
          id: 'hadith_scene',
          layout: 'card',
          from: 0,
          to: 15,
          items: [
            {
              id: 'hadith_1',
              type: 'hadithPanel',
              at: 1,
              out: 14,
              medallion: 'seal',
              label: 'محمد ﷺ',
              lines: [
                'من سلك طريقاً يلتمس فيه علماً',
                { text: 'سهّل الله له به طريقاً إلى الجنة', at: 4.5 },
              ],
              band: { line: 1, at: 5, dur: 3.5 },
              exit: 'fade',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-11-document-card',
    description: 'documentCard with fly & flip entries, highlight pen, and lightLeak transition',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'توثيق المصادر العلمية',
        theme: 'sham-riyada',
        fps: 30,
        duration: 16,
      },
      media: {
        page1: { src: 'media/doc1.png' },
        page2: { src: 'media/doc2.png' },
      },
      scenes: [
        {
          id: 'docs_scene',
          layout: 'card',
          from: 0,
          to: 16,
          transitionIn: 'lightLeak',
          items: [
            {
              id: 'doc_1',
              type: 'documentCard',
              at: 1,
              out: 8,
              image: 'page1',
              entry: 'fly',
              exit: 'left',
              highlight: { at: 2.5, dur: 3.5, y: 20, h: 30, from: 1, to: 0.2 },
            },
            {
              id: 'doc_2',
              type: 'documentCard',
              at: 8.5,
              out: 15.5,
              image: 'page2',
              entry: 'flip',
              exit: 'fade',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-12-arc-words-window-outline',
    description: 'arcWords and windowOutline with assembly motion and whiteFrame transition',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'مخطط المفاهيم المترابطة',
        theme: 'sham-riyada',
        fps: 30,
        duration: 14,
      },
      scenes: [
        {
          id: 'arc_scene',
          layout: 'card',
          from: 0,
          to: 14,
          transitionIn: 'whiteFrame',
          assembly: [
            { at: 0, y: 0, scale: 1, dur: 0 },
            { at: 5, y: 120, scale: 0.94, dur: 0.8, ease: 'power2.inOut' },
          ],
          items: [
            {
              id: 'arc_1',
              type: 'arcWords',
              at: 0.8,
              out: 12,
              center: [540, 460],
              rx: 460,
              ry: 310,
              span: 75,
              dot: true,
              words: [
                { text: 'الفكرة', x: 260, y: 260, at: 1.2 },
                { text: 'الدليل', x: 540, y: 180, at: 2.0 },
                { text: 'التطبيق', x: 820, y: 260, at: 2.8 },
              ],
            },
            {
              id: 'win_1',
              type: 'windowOutline',
              at: 1.5,
              color: 'accent',
              width: 6,
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-13-note-card-callout-pill',
    description: 'noteCard (3 tiles) and calloutPill on sham-riyada theme',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'بطاقة تلخيص النقاط الثلاث',
        theme: 'sham-riyada',
        fps: 30,
        duration: 15,
      },
      scenes: [
        {
          id: 'note_scene',
          layout: 'card',
          from: 0,
          to: 15,
          items: [
            {
              id: 'note_1',
              type: 'noteCard',
              at: 0.5,
              out: 9.5,
              heading: ['قواعد', 'التحقق السريع'],
              bar: 'ثلاث خطوات عملية',
              tiles: ['تأكّد من/المصدر', 'راجع/السياق', 'استشر/المختص'],
              box: [110, 920, 860, 520],
            },
            {
              id: 'callout_1',
              type: 'calloutPill',
              at: 10,
              text: 'شارك الفائدة',
              color: 'tagA',
              box: [160, 1120, 740, 180],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-14-glass-panel-picture-card',
    description: 'glassPanel and pictureCard (slideDown, fade, zoom) on ababil theme',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'معرض الصور الزجاجي',
        theme: 'ababil',
        fps: 30,
        duration: 18,
      },
      media: {
        p1: { src: 'media/p1.webp' },
        p2: { src: 'media/p2.jpg' },
        p3: { src: 'media/p3.png' },
      },
      scenes: [
        {
          id: 'glass_scene',
          layout: 'full',
          from: 0,
          to: 18,
          items: [
            {
              id: 'glass_1',
              type: 'glassPanel',
              at: 0.4,
              out: 17,
              blur: 12,
              line: 'line',
              box: [150, 840, 780, 720],
            },
            {
              id: 'pic_1',
              type: 'pictureCard',
              at: 1,
              out: 6,
              image: 'p1',
              entry: 'slideDown',
            },
            {
              id: 'pic_2',
              type: 'pictureCard',
              at: 6.5,
              out: 12,
              image: 'p2',
              entry: 'fade',
            },
            {
              id: 'pic_3',
              type: 'pictureCard',
              at: 12.5,
              image: 'p3',
              entry: 'zoom',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-15-spinner-shatter',
    description: 'spinner and shatter (both text and image variants with breakAt >= at)',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'تحطيم الخرافة',
        theme: 'sham-riyada',
        fps: 30,
        duration: 14,
      },
      media: {
        wheel: { src: 'media/wheel.svg' },
        myth: { src: 'media/myth.png' },
      },
      scenes: [
        {
          id: 'shatter_scene',
          layout: 'card',
          from: 0,
          to: 14,
          items: [
            {
              id: 'spin_1',
              type: 'spinner',
              at: 0.4,
              out: 5.5,
              image: 'wheel',
              speed: 24,
              glow: true,
              flicker: true,
            },
            {
              id: 'shatter_text',
              type: 'shatter',
              at: 2,
              breakAt: 5.5,
              out: 8,
              text: 'خرافة قديمة',
              color: 'danger',
              slices: 10,
              seed: 7,
            },
            {
              id: 'shatter_img',
              type: 'shatter',
              at: 8.5,
              breakAt: 11,
              image: 'myth',
              w: 520,
              h: 280,
              slices: 8,
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-16-widescreen-16-9-sham',
    description: 'Widescreen 16:9 (1920x1080) sham-riyada lecture with gallery stamps',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'محاضرة أفقية — منهجية البحث',
        theme: 'sham-riyada',
        fps: 30,
        duration: 20,
        aspectRatio: '16:9',
        width: STAGE_SIZES['16:9'].width,
        height: STAGE_SIZES['16:9'].height,
        gallery: [
          [1.5, 'المقدمة'],
          [10.0, 'الشرح'],
          [18.0, 'الخاتمة'],
        ],
      },
      media: {
        lecture: { src: 'media/lecture.mp4', audio: true },
      },
      scenes: [
        {
          id: 'wide_scene',
          layout: 'card',
          from: 0,
          to: 20,
          footage: { media: 'lecture', offset: 0, focus: [50, 35] },
          mediaBox: [{ at: 0, box: 'wide' }],
          items: [
            {
              id: 'wide_hook',
              type: 'hookPill',
              at: 0.5,
              out: 8,
              text: 'أساسيات البحث العلمي الرصين',
              x: 960,
              y: 890,
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-17-widescreen-16-9-ababil-multicut',
    description: 'Widescreen 16:9 ababil documentary with multi-cut footage array and custom mediaBox',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'وثائقي قصير — أبابيل',
        theme: 'ababil',
        fps: 60,
        duration: 24,
        aspectRatio: '16:9',
        width: 1920,
        height: 1080,
      },
      media: {
        cut1: { src: 'media/c1.mp4' },
        cut2: { src: 'media/c2.mp4' },
        cut3: { src: 'media/c3.mp4' },
        narration: { src: 'media/voice.m4a', audio: true, audioOffset: 0.5 },
      },
      scenes: [
        {
          id: 'doc_wide',
          layout: 'card',
          from: 0,
          to: 24,
          footage: [
            { media: 'cut1', at: 0, offset: 0, fit: 'cover' },
            { media: 'cut2', at: 8, offset: 2, fit: 'contain' },
            { media: 'cut3', at: 16, offset: 0, fit: 'cover' },
          ],
          mediaBox: [
            { at: 0, box: 'insetTall' },
            { at: 12, box: [180, 70, 880, 420], dur: 0.8, ease: 'power3.out', radius: 14 },
          ],
          items: [
            {
              id: 'doc_cap',
              type: 'captionLines',
              at: 1,
              mode: 'clip',
              lines: [{ text: 'رحلة بين التاريخ والعلم', from: 'capCream', to: 'capMint' }],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-18-all-transitions-flow',
    description: 'Multi-scene episode exercising all 5 scene transitions (cut, flash, whiteFrame, lightLeak, blurLift)',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'سلسلة الانتقالات الخمسة',
        theme: 'sham-riyada',
        fps: 30,
        duration: 25,
      },
      scenes: [
        {
          id: 'sc_cut',
          layout: 'card',
          from: 0,
          to: 5,
          transitionIn: 'cut',
          items: [{ id: 'it_1', type: 'hookPill', at: 0.3, text: 'المشهد الأول' }],
        },
        {
          id: 'sc_flash',
          layout: 'card',
          from: 5,
          to: 10,
          transitionIn: 'flash',
          items: [{ id: 'it_2', type: 'kineticPhrase', at: 5.3, text: 'المشهد الثاني' }],
        },
        {
          id: 'sc_white',
          layout: 'full',
          from: 10,
          to: 15,
          transitionIn: 'whiteFrame',
          items: [{ id: 'it_3', type: 'risePhrase', at: 10.3, text: 'المشهد الثالث' }],
        },
        {
          id: 'sc_leak',
          layout: 'card',
          from: 15,
          to: 20,
          transitionIn: 'lightLeak',
          items: [{ id: 'it_4', type: 'openBox', at: 15.3, text: 'المشهد الرابع' }],
        },
        {
          id: 'sc_blur',
          layout: 'full',
          from: 20,
          to: 25,
          transitionIn: 'blurLift',
          items: [{ id: 'it_5', type: 'calloutPill', at: 20.3, text: 'الخاتمة' }],
        },
      ],
    },
  },
  {
    id: 'case-19-legacy-v0-migration',
    description: 'Legacy v0 unversioned Copilot JSON upgraded cleanly via migrateContent',
    doc: {
      meta: {
        title: 'مسودة أولية بدون رقم إصدار',
        duration: 10,
      },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [
            {
              type: 'hookPill',
              at: 0.5,
              text: 'يُضاف المعرّف والإصدار تلقائياً',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'case-20-complete-islamic-short',
    description: 'Complete Ramadan/Quranic short combining Surah Al-Ikhlas 112:1-4, brand, audio, and summary card',
    doc: {
      $schema: SCHEMA_REF,
      version: SCHEMA_VERSION,
      meta: {
        title: 'تأملات في سورة الإخلاص',
        theme: 'sham-riyada',
        fps: 30,
        duration: 22,
        aspectRatio: '9:16',
      },
      brand: {
        cardTitle: 'تأملات قرآنية',
        cardSubtitle: 'مدارس شام الريادة',
        badgeTitle: 'شام الريادة',
        badgeSub: 'تربية وعلم',
      },
      media: {
        recitation: { src: 'media/ikhlas.m4a', audio: true },
      },
      scenes: [
        {
          id: 'ikhlas_intro',
          layout: 'card',
          from: 0,
          to: 13,
          intro: true,
          items: [
            {
              id: 'ikhlas_hook',
              type: 'hookPill',
              at: 0.2,
              out: 3,
              text: 'سورة تعدل ثلث القرآن',
              color: 'primaryBright',
            },
            {
              id: 'ikhlas_verses',
              type: 'verseBlock',
              at: 3.2,
              lines: [
                { text: '﴿قُلْ هُوَ اللَّهُ أَحَدٌ﴾', kind: 'ayah', at: 3.2 },
                { text: '﴿اللَّهُ الصَّمَدُ﴾', kind: 'ayah', at: 5.5 },
                { text: '﴿لَمْ يَلِدْ وَلَمْ يُولَدْ﴾', kind: 'ayah', at: 7.4 },
                { text: '﴿وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ﴾', kind: 'ayah', at: 9.5 },
                { text: '(١–٤) سورة الإخلاص', kind: 'ref', at: 11.4 },
              ],
            },
          ],
        },
        {
          id: 'ikhlas_summary',
          layout: 'card',
          from: 13,
          to: 22,
          transitionIn: 'blurLift',
          items: [
            {
              id: 'ikhlas_note',
              type: 'noteCard',
              at: 13.4,
              heading: ['معاني التوحيد', 'في سورة الإخلاص'],
              bar: 'أصول العقيدة الصافية',
              tiles: ['الأحدية/والوحدانية', 'الصمدية/والكمال', 'التنزيه/المطلق'],
            },
          ],
        },
      ],
    },
  },
];

interface MalformedInputCase {
  readonly id: string;
  readonly description: string;
  readonly rawJson?: string;
  readonly value?: unknown;
}

const MALFORMED_INPUT_CASES: readonly MalformedInputCase[] = [
  {
    id: 'err-01-broken-json-syntax',
    description: 'Broken JSON string with missing closing brace',
    rawJson: '{"meta": {"title": "اختبار", "duration": 10}, "scenes": [',
  },
  {
    id: 'err-02-trailing-comma-json',
    description: 'Invalid JSON string with trailing comma',
    rawJson: '{"meta": {"title": "اختبار", "duration": 10,}, "scenes": []}',
  },
  {
    id: 'err-03-unknown-component-type',
    description: 'Unknown component type hallucinated by Copilot',
    value: {
      version: 1,
      meta: { title: 'مكون غير موجود', duration: 10 },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [{ type: 'magicConfetti3D', at: 1, text: 'مرحباً' }],
        },
      ],
    },
  },
  {
    id: 'err-04-invalid-color-token',
    description: 'Invalid color token not in THEME_COLOR_TOKENS or valid CSS color',
    value: {
      version: 1,
      meta: { title: 'لون غير صالح', duration: 10 },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [{ type: 'hookPill', at: 1, text: 'عنوان', color: 'neon-rainbow-magic' }],
        },
      ],
    },
  },
  {
    id: 'err-05-missing-required-title',
    description: 'Missing required meta.title field',
    value: {
      version: 1,
      meta: { duration: 10 },
      scenes: [{ layout: 'card', from: 0, to: 10, items: [] }],
    },
  },
  {
    id: 'err-06-missing-required-item-text',
    description: 'Missing required text field on hookPill',
    value: {
      version: 1,
      meta: { title: 'نص مفقود', duration: 10 },
      scenes: [{ layout: 'card', from: 0, to: 10, items: [{ type: 'hookPill', at: 1 }] }],
    },
  },
  {
    id: 'err-07-negative-timestamp',
    description: 'Negative item.at timestamp',
    value: {
      version: 1,
      meta: { title: 'زمن سالب', duration: 10 },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [{ type: 'hookPill', at: -2.5, text: 'زمن خاطئ' }],
        },
      ],
    },
  },
  {
    id: 'err-08-unsupported-aspect-ratio-1-1',
    description: 'Unsupported 1:1 aspect ratio rejected cleanly',
    value: {
      version: 1,
      meta: { title: 'مربع غير مدعوم', duration: 10, aspectRatio: '1:1' },
      scenes: [{ layout: 'card', from: 0, to: 10, items: [] }],
    },
  },
  {
    id: 'err-09-out-before-at',
    description: 'Item out timestamp earlier than at timestamp',
    value: {
      version: 1,
      meta: { title: 'اختفاء قبل الظهور', duration: 10 },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [{ type: 'hookPill', at: 5, out: 2, text: 'ترتيب خاطئ' }],
        },
      ],
    },
  },
  {
    id: 'err-10-undefined-media-ref',
    description: 'Scene footage references undefined media key',
    value: {
      version: 1,
      meta: { title: 'وسيط مفقود', duration: 10 },
      media: {},
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          footage: { media: 'missingClip' },
        },
      ],
    },
  },
  {
    id: 'err-11-null-input',
    description: 'Null root value',
    value: null,
  },
  {
    id: 'err-12-primitive-string-input',
    description: 'Primitive string instead of object',
    value: 'not a content document',
  },
  {
    id: 'err-13-primitive-number-input',
    description: 'Primitive number instead of object',
    value: 42,
  },
  {
    id: 'err-14-array-root-input',
    description: 'Array at root instead of object',
    value: [{ type: 'hookPill', at: 0, text: 'x' }],
  },
  {
    id: 'err-15-shatter-break-before-at',
    description: 'shatter breakAt earlier than at',
    value: {
      version: 1,
      meta: { title: 'تحطّم خاطئ', duration: 10 },
      scenes: [
        {
          layout: 'card',
          from: 0,
          to: 10,
          items: [{ type: 'shatter', at: 5, breakAt: 2, text: 'نص' }],
        },
      ],
    },
  },
];

/** Mirrors the editor's safe ingestion boundary: parse raw JSON string (if provided) and validate without throwing. */
function safeParseAndValidate(
  badCase: MalformedInputCase,
): { parseError: string | null; result: ValidationResult | null } {
  if (badCase.rawJson !== undefined) {
    try {
      const parsed = JSON.parse(badCase.rawJson) as unknown;
      return { parseError: null, result: validateContent(parsed) };
    } catch (err) {
      return {
        parseError: err instanceof Error ? err.message : String(err),
        result: null,
      };
    }
  }
  return {
    parseError: null,
    result: validateContent(badCase.value),
  };
}

describe('Gate 3 — Copilot Authoring Validation Suite (20 cases)', () => {
  it('contains exactly 20 distinct realistic Copilot authoring cases covering all 22 components', () => {
    expect(COPILOT_AUTHORING_CASES).toHaveLength(20);

    const uniqueIds = new Set(COPILOT_AUTHORING_CASES.map((c) => c.id));
    expect(uniqueIds.size).toBe(20);

    const coveredTypes = new Set<ComponentType>();
    for (const tc of COPILOT_AUTHORING_CASES) {
      const scenes = (tc.doc.scenes as Array<{ items?: Array<{ type: ComponentType }> }>) ?? [];
      for (const scene of scenes) {
        for (const item of scene.items ?? []) {
          coveredTypes.add(item.type);
        }
      }
    }

    for (const componentType of COMPONENT_TYPES) {
      expect(coveredTypes.has(componentType), `Missing component type: ${componentType}`).toBe(true);
    }
  });

  it('achieves >= 95% pass rate across the 20 Copilot authoring cases via migrateContent + validateContent', () => {
    let passed = 0;
    const failures: string[] = [];

    for (const tc of COPILOT_AUTHORING_CASES) {
      try {
        const migrated = migrateContent(tc.doc);
        const validated = validateContent(migrated.content);
        if (validated.ok) {
          passed += 1;
        } else {
          failures.push(`${tc.id}: ${validated.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
        }
      } catch (err) {
        failures.push(`${tc.id}: threw ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const passRate = passed / COPILOT_AUTHORING_CASES.length;
    expect(failures).toEqual([]);
    expect(passRate).toBeGreaterThanOrEqual(0.95);
  });

  it('handles 100% of malformed/invalid Copilot outputs safely without throwing unhandled exceptions', () => {
    let safelyHandled = 0;

    for (const badCase of MALFORMED_INPUT_CASES) {
      const outcome = safeParseAndValidate(badCase);

      if (badCase.rawJson !== undefined) {
        expect(outcome.parseError, `Expected JSON parseError for ${badCase.id}`).toBeTruthy();
        expect(outcome.result).toBeNull();
      } else {
        expect(outcome.parseError).toBeNull();
        expect(outcome.result).not.toBeNull();
        expect(outcome.result?.ok, `Expected validation failure for ${badCase.id}`).toBe(false);
        if (outcome.result && !outcome.result.ok) {
          expect(outcome.result.errors.length).toBeGreaterThan(0);
        }
      }
      safelyHandled += 1;
    }

    expect(safelyHandled).toBe(MALFORMED_INPUT_CASES.length);
  });
});
