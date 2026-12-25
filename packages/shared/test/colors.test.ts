import { describe, expect, it } from 'vitest';
import { colorFamilyFromText, colorsWithNamed, deltaE2000, hexToLab, namedColours, nearestColorFamily } from '../src/colors.ts';
import { SUBCATEGORIES, getSubcategory, OCCASIONS } from '../src/vocabulary.ts';

describe('CIEDE2000', () => {
  // Reference pairs from Sharma, Wu & Dalal (2005), Table 1.
  const cases: Array<[[number, number, number], [number, number, number], number]> = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
    [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381],
  ];
  it.each(cases)('matches reference %#', (a, b, expected) => {
    expect(deltaE2000(a, b)).toBeCloseTo(expected, 3);
  });
});

describe('color families', () => {
  it('maps pure-ish colors to the expected family', () => {
    expect(nearestColorFamily('#000000').family).toBe('negro');
    expect(nearestColorFamily('#ffffff').family).toBe('blanco');
    expect(nearestColorFamily('#1c2541').family).toBe('azul_marino');
    expect(nearestColorFamily('#d2b48c').family).toBe('beige');
    expect(nearestColorFamily('#b22222').family).toBe('rojo');
  });
  it('parses Spanish retailer color names', () => {
    expect(colorFamilyFromText('Chaqueta azul marino')).toBe('azul_marino');
    expect(colorFamilyFromText('Vaquero azul claro')).toBe('celeste');
    expect(colorFamilyFromText('Jersey verde oliva')).toBe('verde_oliva');
    expect(colorFamilyFromText('Abrigo camel')).toBe('camel');
    expect(colorFamilyFromText('Camisa a rayas')).toBeNull();
  });
  it('Lab of white is ~ (100, 0, 0)', () => {
    const [L, a, b] = hexToLab('#ffffff');
    expect(L).toBeCloseTo(100, 1);
    expect(Math.abs(a)).toBeLessThan(0.5);
    expect(Math.abs(b)).toBeLessThan(0.5);
  });
});

describe('vocabulary integrity', () => {
  it('has unique subcategory ids with sane ranges', () => {
    const ids = new Set<string>();
    for (const sub of SUBCATEGORIES) {
      expect(ids.has(sub.id)).toBe(false);
      ids.add(sub.id);
      expect(sub.formality).toBeGreaterThanOrEqual(0);
      expect(sub.formality).toBeLessThanOrEqual(100);
      expect(sub.clo).toBeGreaterThanOrEqual(0);
      expect(sub.clo).toBeLessThan(1.5);
      expect(sub.tempRange[0]).toBeLessThan(sub.tempRange[1]);
    }
    expect(getSubcategory('abrigo')?.layer).toBe('outer');
  });
  it('occasions have valid formality windows', () => {
    for (const o of OCCASIONS) expect(o.formality[0]).toBeLessThan(o.formality[1]);
  });
});

describe('the colour a garment name says', () => {
  const first = (name: string) => namedColours(name)[0]?.[0];
  it.each([
    ['Black Leather Briefcase with Gold Hardware', 'negro'],
    ['Off-White Knit Jumper', 'crudo'],
    ['Light Blue T-Shirt', 'celeste'],
    ['Light Blue Jeans', 'denim'],
    ['Blue Denim Jacket', 'denim'],
    ['Dark Grey Wool Coat', 'antracita'],
    ['Olive Green Puffer Jacket', 'verde_oliva'],
    ['Plain Red T-Shirt', 'rojo'],
    ['Black Denim Skirt', 'negro'],
    ['Faded Denim Jeans', undefined],
    ['Plaid Baseball Cap', undefined],
    ['Tank Top', undefined],
    ['', undefined],
  ])('%s → %s', (name, family) => expect(first(name)).toBe(family));

  it('names every colour, in order', () => {
    expect(namedColours('Orange and Black Backpack').map((f) => f[0])).toEqual(['naranja', 'negro']);
  });
});

describe('colorsWithNamed', () => {
  const c = (family: string, hex: string, share: number) => ({ family, hex, share });
  const grey = c('gris', '#8a8a8a', 0.6);
  const charcoal = c('antracita', '#3a3b3e', 0.4);

  it('a black garment that a lamp turned grey is black, and the largest colour', () => {
    expect(colorsWithNamed([grey, charcoal], 'Black Polo Shirt')).toEqual([c('negro', '#1a1a1a', 0.6), c('gris', '#8a8a8a', 0.4)]);
  });
  it('puts first the measured colour the name means, with its own shade', () => {
    expect(colorsWithNamed([grey, c('burdeos', '#6f1c2c', 0.4)], 'Red Suede Sneakers')).toEqual([c('burdeos', '#6f1c2c', 0.6), c('gris', '#8a8a8a', 0.4)]);
  });
  it('in a garment of two named colours, the pixels tell which covers more', () => {
    const measured = [c('negro', '#111111', 0.9), c('terracota', '#b5563a', 0.1)];
    expect(colorsWithNamed(measured, 'Orange and Black Backpack')).toEqual(measured);
  });
  it('leaves the pixels alone when they fit the name, or it says no colour', () => {
    const measured = [c('azul_marino', '#1f2a44', 1)];
    for (const name of ['Blue Jumper', 'Striped Jumper', 'Mauve Jumper', null]) expect(colorsWithNamed(measured, name)).toBe(measured);
    expect(colorsWithNamed([], 'Black Jumper')).toEqual([]);
  });
});
