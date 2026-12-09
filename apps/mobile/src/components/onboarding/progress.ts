import type { PreferencesDto } from '@dressit/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { PrefsDraft } from '@/components/profile/PreferenceSections';

import type { AiChoice } from './aiConsents';
import { isStepKey, type StepKey } from './steps';

/**
 * Onboarding progress kept on the device so an interrupted onboarding (app closed, crash, no
 * network) resumes on the same step with the same answers. Answers are also saved to the server
 * step by step; `dirty` lists the fields not yet confirmed by the server (retried later).
 */
export interface OnboardingProgress {
  v: 1;
  step: StepKey;
  draft: PrefsDraft;
  dirty: Array<keyof PreferencesDto>;
  ai: AiChoice | null;
  savedAt: string;
}

export const progressKey = (userId: string) => `dressit.onboarding.v1.${userId}`;

export function emptyProgress(): OnboardingProgress {
  return { v: 1, step: 'styles', draft: {}, dirty: [], ai: null, savedAt: new Date(0).toISOString() };
}

/** Parses stored progress; anything malformed is ignored (fresh start) rather than crashing. */
export function parseProgress(raw: string | null): OnboardingProgress | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<OnboardingProgress>;
    if (!p || p.v !== 1 || !isStepKey(p.step)) return null;
    return {
      v: 1,
      step: p.step,
      draft: p.draft && typeof p.draft === 'object' ? p.draft : {},
      dirty: Array.isArray(p.dirty) ? p.dirty.filter((k): k is keyof PreferencesDto => typeof k === 'string') : [],
      ai: p.ai && typeof p.ai === 'object' ? (p.ai as AiChoice) : null,
      savedAt: typeof p.savedAt === 'string' ? p.savedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export async function loadProgress(userId: string): Promise<OnboardingProgress | null> {
  try {
    return parseProgress(await AsyncStorage.getItem(progressKey(userId)));
  } catch {
    return null;
  }
}

export async function saveProgress(userId: string, progress: Omit<OnboardingProgress, 'v' | 'savedAt'>): Promise<void> {
  const value: OnboardingProgress = { v: 1, ...progress, savedAt: new Date().toISOString() };
  await AsyncStorage.setItem(progressKey(userId), JSON.stringify(value)).catch(() => {});
}

export async function clearProgress(userId: string): Promise<void> {
  await AsyncStorage.removeItem(progressKey(userId)).catch(() => {});
}

/** The partial preferences patch for the fields still to be saved. */
export function pickDirty(draft: PrefsDraft, dirty: ReadonlyArray<keyof PreferencesDto>): PrefsDraft {
  const out: Record<string, unknown> = {};
  for (const k of dirty) if (k in draft) out[k] = draft[k];
  return out as PrefsDraft;
}

/** Adds fields to the dirty list without duplicates. */
export function markDirty(dirty: ReadonlyArray<keyof PreferencesDto>, keys: ReadonlyArray<keyof PreferencesDto>): Array<keyof PreferencesDto> {
  return [...new Set([...dirty, ...keys])];
}
