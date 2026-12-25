import type { DayConditions, EngineContext } from '../src/types.ts';

/** The season a day like this belongs to. */
export function seasonFor(w: Pick<DayConditions, 'apparentMin' | 'apparentMax'>): EngineContext['season'] {
  const mean = (w.apparentMin + w.apparentMax) / 2;
  return mean < 10 ? 'invierno' : mean < 16 ? 'otono' : mean < 22 ? 'primavera' : 'verano';
}
