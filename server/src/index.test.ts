import { describe, expect, it } from 'vitest';
import { DEFAULT_HOST } from './index.js';

describe('@video-editor/server workspace', () => {
  it('defaults to loopback host only', () => {
    expect(DEFAULT_HOST).toBe('127.0.0.1');
  });
});
