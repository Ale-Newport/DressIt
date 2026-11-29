import type { PreferencesDto } from '@dressit/shared';

/**
 * Onboarding steps, in order. Each one is a short, single-topic screen; every question can be
 * skipped and changed later in Perfil → Estilo y preferencias. `done` is the finish screen.
 */
export type StepKey = 'styles' | 'colors' | 'fit' | 'sizes' | 'brands' | 'budget' | 'occasions' | 'comfort' | 'city' | 'ai' | 'avatar' | 'done';

export const STEPS: readonly StepKey[] = ['styles', 'colors', 'fit', 'sizes', 'brands', 'budget', 'occasions', 'comfort', 'city', 'ai', 'avatar', 'done'];

/** Number of question steps (everything but the finish screen), shown in the progress indicator. */
export const QUESTION_COUNT = STEPS.length - 1;

/** Preference fields each step edits. They are saved (partial PUT) when the user leaves the step. */
export const STEP_FIELDS: Partial<Record<StepKey, ReadonlyArray<keyof PreferencesDto>>> = {
  styles: ['preferredStyles'],
  colors: ['favoriteColors', 'avoidedColors'],
  fit: ['fitPreferences'],
  sizes: ['sizes'],
  brands: ['favoriteBrands'],
  budget: ['budget', 'sustainability'],
  occasions: ['usualContexts'],
  comfort: ['temperatureSensitivity', 'priorities'],
};

export function isStepKey(v: unknown): v is StepKey {
  return typeof v === 'string' && (STEPS as readonly string[]).includes(v);
}

/** Index of a (saved) step; unknown keys restart at the first step. */
export function stepIndex(key: unknown): number {
  return isStepKey(key) ? STEPS.indexOf(key) : 0;
}

export function nextIndex(i: number): number {
  return Math.min(i + 1, STEPS.length - 1);
}

export function prevIndex(i: number): number {
  return Math.max(i - 1, 0);
}
