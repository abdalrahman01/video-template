import { STAGE_SIZES, type AspectRatio } from '@video-editor/schema';
import type { SafeZoneRect } from './types.js';

/**
 * Computes accurate broadcast/social safe-zone rectangles in stage pixel coordinates.
 *
 * - `9:16` (1080×1920):
 *   1. Action-safe (5% margin on each edge: 54px horizontal, 96px vertical)
 *   2. Reels / Shorts UI-safe area (top 250px, bottom 420px, left 60px, right 140px
 *      to clear platform status bars, action icons, and captions)
 * - `16:9` (1920×1080):
 *   1. Action-safe (90% frame — 5% margin: 96px horizontal, 54px vertical)
 *   2. Title-safe (80% frame — 10% margin: 192px horizontal, 108px vertical)
 */
export function getSafeZones(aspectRatio: AspectRatio): readonly SafeZoneRect[] {
  const { width, height } = STAGE_SIZES[aspectRatio];

  if (aspectRatio === '9:16') {
    const actionMarginX = Math.round(width * 0.05); // 54
    const actionMarginY = Math.round(height * 0.05); // 96

    const uiLeft = 60;
    const uiRight = 140;
    const uiTop = 250;
    const uiBottom = 420;

    return [
      {
        id: '9x16-action-safe',
        labelAr: 'هامش الأمان العام (90%)',
        kind: 'action',
        x: actionMarginX,
        y: actionMarginY,
        width: width - actionMarginX * 2,
        height: height - actionMarginY * 2,
      },
      {
        id: '9x16-social-safe',
        labelAr: 'منطقة أمان Reels / Shorts',
        kind: 'ui',
        x: uiLeft,
        y: uiTop,
        width: width - uiLeft - uiRight,
        height: height - uiTop - uiBottom,
      },
    ];
  }

  // 16:9 broadcast action-safe (90%) and title-safe (80%)
  const actionMarginX = Math.round(width * 0.05); // 96
  const actionMarginY = Math.round(height * 0.05); // 54
  const titleMarginX = Math.round(width * 0.1); // 192
  const titleMarginY = Math.round(height * 0.1); // 108

  return [
    {
      id: '16x9-action-safe',
      labelAr: 'هامش الحركة الآمن (90%)',
      kind: 'action',
      x: actionMarginX,
      y: actionMarginY,
      width: width - actionMarginX * 2,
      height: height - actionMarginY * 2,
    },
    {
      id: '16x9-title-safe',
      labelAr: 'هامش العناوين الآمن (80%)',
      kind: 'title',
      x: titleMarginX,
      y: titleMarginY,
      width: width - titleMarginX * 2,
      height: height - titleMarginY * 2,
    },
  ];
}
