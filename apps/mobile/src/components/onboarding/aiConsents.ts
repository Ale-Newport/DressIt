import type { ConsentDto } from '@dressit/shared';

/**
 * The AI step of onboarding maps four toggles to server-side consents (PUT /v1/me/consents/:kind):
 * - `photo_processing`: garment photos go to the DressIt server to detect garments, colours and materials.
 * - `ai_image_generation`: studio photos of garments (and, with `avatar`, images of the user wearing a look).
 * - `avatar`: keep the user's own face/full-body photos for the try-on (only if they upload them).
 * - `visual_search_external`: send a garment photo to external reverse image search. Off by default.
 */
export const AI_CONSENTS = ['photo_processing', 'ai_image_generation', 'avatar', 'visual_search_external'] as const;
export type AiConsentKind = (typeof AI_CONSENTS)[number];
export type AiChoice = Record<AiConsentKind, boolean>;

/** Nothing pre-selected: consent needs the user's own act (GDPR art. 4(11); CJEU C-673/17 Planet49). */
export const DEFAULT_AI_CHOICE: AiChoice = {
  photo_processing: false,
  ai_image_generation: false,
  avatar: false,
  visual_search_external: false,
};

/** What the main button grants when no switch is on; its label names these three. External search stays off. */
export const RECOMMENDED_AI_CHOICE: AiChoice = {
  photo_processing: true,
  ai_image_generation: true,
  avatar: true,
  visual_search_external: false,
};

export type ConsentUpdate = { kind: AiConsentKind; granted: boolean };

function granted(consents: ConsentDto[] | undefined, kind: AiConsentKind): boolean {
  return !!consents?.find((c) => c.kind === kind)?.granted;
}

/** The try-on (avatar) renders images with the image model, so it needs `ai_image_generation`. */
export function normalizeAiChoice(choice: AiChoice): AiChoice {
  return { ...choice, avatar: choice.avatar && choice.ai_image_generation };
}

/**
 * Toggles shown when the step opens: what the user picked before (saved progress) or, for consents
 * already decided on the server, that decision; otherwise the defaults.
 */
export function initialAiChoice(consents: ConsentDto[] | undefined, saved?: Partial<AiChoice> | null): AiChoice {
  const out: AiChoice = { ...DEFAULT_AI_CHOICE };
  for (const kind of AI_CONSENTS) {
    const c = consents?.find((x) => x.kind === kind);
    if (c?.updatedAt) out[kind] = c.granted;
    if (typeof saved?.[kind] === 'boolean') out[kind] = saved[kind]!;
  }
  return normalizeAiChoice(out);
}

/** "Sí, activar": only the consents whose state changes are sent. */
export function consentUpdates(choice: AiChoice, consents: ConsentDto[] | undefined): ConsentUpdate[] {
  const c = normalizeAiChoice(choice);
  return AI_CONSENTS.filter((kind) => c[kind] !== granted(consents, kind)).map((kind) => ({ kind, granted: c[kind] }));
}

/** "Ahora no": nothing is granted; any of these consents granted earlier is withdrawn. */
export function declineUpdates(consents: ConsentDto[] | undefined): ConsentUpdate[] {
  return AI_CONSENTS.filter((kind) => granted(consents, kind)).map((kind) => ({ kind, granted: false }));
}
