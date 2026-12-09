import { describe, expect, it } from 'vitest';
import { introHidden, introOpacity } from './intro.ts';

describe('hero intro fade', () => {
  it('is fully visible at the top and gone once scrolled past p = 0.16', () => {
    expect(introOpacity(0)).toBe(1);
    expect(introOpacity(0.02)).toBe(1);
    expect(introOpacity(0.16)).toBe(0);
    expect(introOpacity(0.9)).toBe(0);
  });
  it('makes the link inert only once it is (almost) invisible, and live again when it comes back', () => {
    expect(introHidden(0)).toBe(false);
    expect(introHidden(0.1)).toBe(false);
    expect(introHidden(0.15)).toBe(true);
    expect(introHidden(0.5)).toBe(true);
    expect(introHidden(0.05)).toBe(false);
  });
});
