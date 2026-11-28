import { describe, expect, it } from 'vitest';
import { EDITOR_DIRECTION } from './index.js';

describe('@video-editor/editor workspace', () => {
  it('uses Arabic RTL direction', () => {
    expect(EDITOR_DIRECTION).toBe('rtl');
  });
});
