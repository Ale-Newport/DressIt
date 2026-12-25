import { getOccasion } from '@dressit/shared';
import { evaluateOutfit } from '../src/generate.ts';
import type { EngineContext } from '../src/types.ts';
import { PAIRS, garment, outfit, type Pair } from './cases.ts';
import { PLAIN_PROFILE } from './wardrobe.ts';
import { seasonFor } from './season.ts';

export interface Verdict {
  pair: Pair;
  /** Score of the better outfit minus the worse one: positive = the engine agrees. */
  margin: number;
  /** Every other pair is kept out of the tuning, to see whether a change generalises. */
  heldOut: boolean;
}

export function judge(pairs: Pair[] = PAIRS): Verdict[] {
  return pairs.map((pair, i) => {
    const occasion = getOccasion(pair.occasion);
    if (!occasion) throw new Error(`Ocasión desconocida: ${pair.occasion}`);
    const w = pair.weather;
    const weather = w ? { apparentMin: 12, apparentMax: 19, tempAtStart: w.apparentMin ?? 12, tempAtEnd: w.apparentMax ?? 19, precipProbMax: 0, precipSum: 0, windMax: 10, humidityAvg: 60, uvMax: 3, rainFromHour: null, ...w } : null;
    const ctx: EngineContext = { date: '2026-11-24', occasion, weather, season: weather ? seasonFor(weather) : 'otono', indoorShare: occasion.indoorShare, adjustments: { formality: 0, warmth: 0, elegance: 0 }, mustInclude: [], exclude: new Set(), excludeSubcategories: new Set(), temperatureSensitivity: 0 };
    const profile = { ...PLAIN_PROFILE, preferredStyles: pair.likes?.styles ?? [], favoriteColors: pair.likes?.colors ?? [], avoidedColors: pair.likes?.avoid ?? [] };
    const history = { recentWear: pair.wornYesterday ? [{ date: '2026-11-23', garmentIds: pair.wornYesterday.map((t) => garment(t).id) }] : [], rejectedSignatures: new Set<string>() };
    const score = (own: string[]) => evaluateOutfit(outfit([...(pair.both ?? []), ...own]), ctx, profile, history).score;
    return { pair, margin: score(pair.better) - score(pair.worse), heldOut: i % 2 === 1 };
  });
}

export const accuracy = (v: Verdict[]): number => v.filter((x) => x.margin > 0).length / Math.max(1, v.length);
