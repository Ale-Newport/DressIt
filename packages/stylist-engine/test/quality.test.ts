import { describe, expect, it } from 'vitest';
import { accuracy, judge } from '../bench/judge.ts';
import { checkRules } from '../bench/wardrobe.ts';

// The floors are just under what the engine reaches today: a change that makes the recommendations worse
// fails here. `pnpm --filter @dressit/stylist-engine quality` lists every pair and rule that fails.
describe('quality of the recommendations', () => {
  it('prefers what a sensible person would wear', () => {
    const verdicts = judge();
    const wrong = verdicts.filter((v) => v.margin <= 0).map((v) => v.pair.why);
    expect(accuracy(verdicts), wrong.join('\n')).toBeGreaterThanOrEqual(0.95);
    expect(accuracy(verdicts.filter((v) => v.heldOut)), wrong.join('\n')).toBeGreaterThanOrEqual(0.93);
  });

  it('hardly ever proposes something no one would wear that day', () => {
    const { outfits, broken } = checkRules(1, ['frio con lluvia', 'templado', 'calor']);
    const total = Object.values(broken).reduce((a, b) => a + b, 0);
    expect(total / outfits, JSON.stringify(broken)).toBeLessThan(0.04);
    // Never, with any wardrobe: these are not a matter of taste.
    for (const rule of ['sin abrigo con frío', 'paraguas sin lluvia', 'bufanda, gorro o guantes sin frío', 'gafas de sol con lluvia', 'corbata sin camisa', 'blanco a una boda']) expect(broken[rule] ?? 0, rule).toBe(0);
  });
});
