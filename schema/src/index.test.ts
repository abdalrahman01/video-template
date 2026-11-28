import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from './index.js';

describe('@video-editor/schema workspace', () => {
  it('exports the initial schema version', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});
