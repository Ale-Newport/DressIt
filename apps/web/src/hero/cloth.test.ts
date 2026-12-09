import { describe, expect, it } from 'vitest';
import { Cloth } from './cloth.ts';
import { GARMENTS } from './garments.ts';

describe('Cloth', () => {
  for (const g of GARMENTS) {
    it(`${g.id}: hangs from its pins without tearing or blowing up`, () => {
      const cloth = new Cloth(g.spec);
      expect(cloth.pinned.length).toBeGreaterThan(1);
      expect(cloth.index.length % 3).toBe(0);
      const pinsBefore = [...cloth.pinned].map((v) => [...cloth.pos.subarray(v * 3, v * 3 + 3)]);
      // Two seconds of hanging, with a gust, as the hero runs it.
      for (let i = 0; i < 240; i++) cloth.step(1 / 120, 6, 0.993, (_v, a) => { a[2] = a[2]! + (i < 60 ? 1.5 : 0); });
      expect(cloth.pos.every(Number.isFinite)).toBe(true);
      // No edge stretches more than half a grid cell (1 cm): the fabric neither tears nor sags like rubber.
      expect(cloth.maxOverstretch()).toBeLessThan(g.spec.spacing / 2);
      [...cloth.pinned].forEach((v, k) => expect([...cloth.pos.subarray(v * 3, v * 3 + 3)]).toEqual(pinsBefore[k]));
      // Gravity pulls the hem down but the garment stays roughly its length.
      const ys = cloth.pos.filter((_, i) => i % 3 === 1);
      expect(Math.min(...ys)).toBeGreaterThan(cloth.bbox.minY - 0.15);
    });
  }
});
