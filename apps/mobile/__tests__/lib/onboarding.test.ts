import type { ConsentDto } from '@dressit/shared';

import { consentUpdates, declineUpdates, DEFAULT_AI_CHOICE, initialAiChoice, normalizeAiChoice, RECOMMENDED_AI_CHOICE } from '@/components/onboarding/aiConsents';
import { brandInitials, brandKey, BRANDS, brandLogoUrl, findBrand, searchBrands, toggleBrand } from '@/components/onboarding/brands';
import { luminance, toggleColor } from '@/components/onboarding/ColorPicker';
import { BUDGET_STOPS, budgetToRange, displayLevels, rangeToBudget } from '@/components/onboarding/PreferenceSteps';
import { emptyProgress, markDirty, parseProgress, pickDirty } from '@/components/onboarding/progress';
import { rulerItems } from '@/components/onboarding/SizeRuler';
import { clampRange } from '@/components/onboarding/StepSlider';
import { nextIndex, prevIndex, QUESTION_COUNT, STEP_FIELDS, stepIndex, STEPS } from '@/components/onboarding/steps';

// The sliders use gesture-handler hooks; their native side isn't available under Jest.
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: ({ children }: { children: unknown }) => children, usePanGesture: () => ({}) }));

const consent = (kind: ConsentDto['kind'], granted: boolean, decided = true): ConsentDto => ({
  kind,
  granted,
  version: '1',
  updatedAt: decided ? '2026-11-01T10:00:00.000Z' : null,
});

describe('onboarding steps', () => {
  it('ends with the finish screen and counts the questions before it', () => {
    expect(STEPS[STEPS.length - 1]).toBe('done');
    expect(QUESTION_COUNT).toBe(STEPS.length - 1);
    expect(STEPS.indexOf('ai')).toBeLessThan(STEPS.indexOf('avatar'));
  });

  it('navigates within bounds and restarts on unknown saved steps', () => {
    expect(nextIndex(0)).toBe(1);
    expect(nextIndex(STEPS.length - 1)).toBe(STEPS.length - 1);
    expect(prevIndex(0)).toBe(0);
    expect(stepIndex('budget')).toBe(STEPS.indexOf('budget'));
    expect(stepIndex('inspiration')).toBe(0);
    expect(stepIndex(undefined)).toBe(0);
  });

  it('maps every preference step to the fields it edits', () => {
    const fields = Object.values(STEP_FIELDS).flat();
    expect(fields).toEqual(
      expect.arrayContaining(['preferredStyles', 'favoriteColors', 'avoidedColors', 'fitPreferences', 'sizes', 'favoriteBrands', 'budget', 'usualContexts', 'temperatureSensitivity', 'priorities']),
    );
  });
});

describe('onboarding progress (local resume)', () => {
  it('parses saved progress and ignores malformed data', () => {
    const saved = JSON.stringify({ v: 1, step: 'sizes', draft: { preferredStyles: ['casual'] }, dirty: ['preferredStyles'], ai: null, savedAt: 'x' });
    expect(parseProgress(saved)).toMatchObject({ step: 'sizes', draft: { preferredStyles: ['casual'] }, dirty: ['preferredStyles'] });
    expect(parseProgress('{not json')).toBeNull();
    expect(parseProgress(JSON.stringify({ v: 2, step: 'sizes' }))).toBeNull();
    expect(parseProgress(JSON.stringify({ v: 1, step: 'nope' }))).toBeNull();
    expect(parseProgress(null)).toBeNull();
    expect(emptyProgress().step).toBe('styles');
  });

  it('builds the partial patch from the fields not yet saved', () => {
    const draft = { preferredStyles: ['casual' as const], favoriteBrands: ['Zara'], sizes: { top: 'M' } };
    expect(pickDirty(draft, ['favoriteBrands', 'budget'])).toEqual({ favoriteBrands: ['Zara'] });
    expect(markDirty(['sizes'], ['sizes', 'budget'])).toEqual(['sizes', 'budget']);
  });
});

describe('AI consent mapping', () => {
  it('defaults: nothing pre-selected (consent needs the user\'s own act)', () => {
    expect(DEFAULT_AI_CHOICE).toEqual({ photo_processing: false, ai_image_generation: false, avatar: false, visual_search_external: false });
    expect(RECOMMENDED_AI_CHOICE).toEqual({ photo_processing: true, ai_image_generation: true, avatar: true, visual_search_external: false });
    expect(initialAiChoice(undefined)).toEqual(DEFAULT_AI_CHOICE);
  });

  it('respects decisions already made on the server, then the saved choice', () => {
    const consents = [consent('photo_processing', false), consent('visual_search_external', true), consent('avatar', false, false)];
    expect(initialAiChoice(consents)).toEqual({ photo_processing: false, ai_image_generation: false, avatar: false, visual_search_external: true });
    expect(initialAiChoice(consents, { photo_processing: true })).toMatchObject({ photo_processing: true });
  });

  it('the try-on (avatar) needs image generation', () => {
    expect(normalizeAiChoice({ ...RECOMMENDED_AI_CHOICE, ai_image_generation: false }).avatar).toBe(false);
  });

  it('"Sí, activar" only sends the consents whose state changes', () => {
    expect(consentUpdates(DEFAULT_AI_CHOICE, [])).toEqual([]);
    expect(consentUpdates(RECOMMENDED_AI_CHOICE, [])).toEqual([
      { kind: 'photo_processing', granted: true },
      { kind: 'ai_image_generation', granted: true },
      { kind: 'avatar', granted: true },
    ]);
    const current = [consent('photo_processing', true), consent('visual_search_external', true)];
    expect(consentUpdates({ ...RECOMMENDED_AI_CHOICE, ai_image_generation: false }, current)).toEqual([{ kind: 'visual_search_external', granted: false }]);
  });

  it('"Ahora no" grants nothing and withdraws what was granted before', () => {
    expect(declineUpdates([])).toEqual([]);
    expect(declineUpdates([consent('photo_processing', true), consent('avatar', false), consent('location', true)])).toEqual([{ kind: 'photo_processing', granted: false }]);
  });
});

describe('brands', () => {
  it('has a curated list of popular brands in Spain with logo domains', () => {
    for (const name of ['Zara', 'Mango', 'Massimo Dutti', 'H&M', 'Pull&Bear', 'Bershka', 'Stradivarius', 'Uniqlo', 'COS', '& Other Stories', 'Nike', 'Adidas', "Levi's", 'Desigual', 'Springfield', 'Cortefiel', 'El Corte Inglés', 'Primark', 'Lefties', 'Oysho', 'Arket', 'Sézane', 'Ralph Lauren', 'Tommy Hilfiger', 'New Balance', 'Converse', 'Vans']) {
      expect(findBrand(name)?.domain).toBeTruthy();
    }
    expect(new Set(BRANDS.map((b) => brandKey(b.name))).size).toBe(BRANDS.length);
    expect(brandLogoUrl('zara.com')).toBe('https://www.google.com/s2/favicons?domain=zara.com&sz=128');
  });

  it('matches loosely, toggles and keeps free-text brands', () => {
    expect(findBrand('sezane')?.name).toBe('Sézane');
    expect(findBrand('h & m')?.name).toBe('H&M');
    expect(toggleBrand([], 'zara')).toEqual(['Zara']);
    expect(toggleBrand(['Zara'], 'ZARA')).toEqual([]);
    expect(toggleBrand(['Zara'], ' Mi Marca ')).toEqual(['Zara', 'Mi Marca']);
    expect(searchBrands('mass').map((b) => b.name)).toEqual(['Massimo Dutti']);
    expect(brandInitials('Massimo Dutti')).toBe('MD');
    expect(brandInitials('& Other Stories')).toBe('OS');
    expect(brandInitials('Zara')).toBe('Z');
  });
});

describe('preference controls', () => {
  it('budget slider ↔ euros (first stop = no minimum, last = no limit)', () => {
    expect(budgetToRange(undefined)).toEqual([0, BUDGET_STOPS.length - 1]);
    expect(rangeToBudget([0, BUDGET_STOPS.length - 1])).toEqual({ minEur: null, maxEur: null });
    const r = budgetToRange({ minEur: 22, maxEur: 140 });
    expect(rangeToBudget(r)).toEqual({ minEur: 20, maxEur: 150 });
    expect(budgetToRange({ minEur: 500, maxEur: 10 })[0]).toBeLessThan(budgetToRange({ minEur: 500, maxEur: 10 })[1]);
  });

  it('range values stay ordered', () => {
    expect(clampRange([5, 5], 10)).toEqual([4, 5]);
    expect(clampRange([-3, 40], 10)).toEqual([0, 9]);
  });

  it('size rulers start with "no size" and keep unknown saved values', () => {
    expect(rulerItems(['S', 'M'], undefined)).toEqual(['', 'S', 'M']);
    expect(rulerItems(['S', 'M'], '40/42')).toEqual(['', '40/42', 'S', 'M']);
  });

  it('colour can be liked or avoided, not both', () => {
    expect(toggleColor('favorite', 'negro', [], ['negro'])).toEqual({ favoriteColors: ['negro'], avoidedColors: [] });
    expect(toggleColor('avoided', 'negro', ['negro'], [])).toEqual({ favoriteColors: [], avoidedColors: ['negro'] });
    expect(toggleColor('favorite', 'negro', ['negro'], [])).toEqual({ favoriteColors: [], avoidedColors: [] });
    expect(luminance('#ffffff')).toBeCloseTo(1);
    expect(luminance('#000000')).toBeCloseTo(0);
  });

  it('default (equal) priorities show the middle level', () => {
    expect(displayLevels(undefined)).toEqual({ comfort: 2, elegance: 2, practicality: 2 });
    expect(displayLevels({ comfort: 0.6, elegance: 0.2, practicality: 0.2 }).comfort).toBe(3);
  });
});
