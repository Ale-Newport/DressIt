import { describe, expect, it } from 'vitest';
import { trimTrailingPunctuation } from '../../src/modules/imports/service.ts';

describe('URLs found in pasted text', () => {
  it('lose the sentence punctuation after them', () => {
    expect(trimTrailingPunctuation('https://www.zara.com/es/p1.html.')).toBe('https://www.zara.com/es/p1.html');
    expect(trimTrailingPunctuation('https://shop.example/a;,.')).toBe('https://shop.example/a');
    expect(trimTrailingPunctuation('https://shop.example/a')).toBe('https://shop.example/a');
  });
  it('in linear time on a run of dots', () => {
    const t0 = performance.now();
    expect(trimTrailingPunctuation(`http://a${'.'.repeat(49_000)}x`)).toHaveLength(49_009);
    expect(trimTrailingPunctuation(`http://a${'.'.repeat(49_000)}`)).toBe('http://a');
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
