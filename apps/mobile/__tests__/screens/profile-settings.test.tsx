/**
 * Perfil and its settings screens: what each action sends to the API and what the user sees, also when it
 * fails. Rendering, VoiceOver and "the API is down" are covered for every screen in everyScreen.tsx.
 */
import type { AvatarProfileDto, ConsentDto } from '@dressit/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Calendar from 'expo-calendar';
import * as Location from 'expo-location';
import type { ComponentType } from 'react';
import { Alert, AppState, Dimensions } from 'react-native';

import { OutfitMetrics } from '@/components/OutfitCard';
import { OutfitThumb } from '@/components/outfits/OutfitThumb';
import { ConfirmDialog, GarmentTile, ListRow } from '@/components/ui';

import { garment, outfit } from '../fixtures';
import { Failure, mockRouter, recorded, renderScreen, requests, sent, settled, voiceOverProblems } from '../screenHarness';

jest.mock('expo-router', () => require('../screenHarness').mockExpoRouter());
jest.mock('expo-calendar', () => ({
  EntityTypes: { EVENT: 'event' },
  getCalendarPermissions: jest.fn(async () => ({ granted: true, status: 'granted', canAskAgain: true })),
  requestCalendarPermissions: jest.fn(),
  getCalendars: jest.fn(async () => [{ id: 'cal' }]),
  listEvents: jest.fn(async () => []),
}));
jest.mock('expo-location', () => ({
  Accuracy: { Lowest: 1 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
}));
jest.mock('@/lib/media', () => ({ pickFromLibrary: jest.fn(async () => ({ status: 'ok', uris: ['file:///body.jpg'] })), takePhoto: jest.fn(async () => ({ status: 'denied', canAskAgain: false })) }));
jest.mock('@/api/upload', () => ({ uploadImage: jest.fn(async ({ kind }: { kind: string }) => ({ imageId: `img-${kind}` })) }));

const open = (route: string, answers?: Record<string, unknown>) => {
  const Screen = require(`@/app/(app)/profile/${route}`).default as ComponentType;
  return renderScreen(<Screen />, { answers });
};
const down = (message: string) => new Failure(500, 'internal', message);
const toast = (message: string | RegExp) => waitFor(() => expect(within(screen.getByTestId('toast')).getByText(message)).toBeOnTheScreen());
const bodies = (call: string) => sent(call).map((r) => r.body);

/** Holds the answer to one request until the returned function is called. */
function hold(call: string) {
  const answer = globalThis.fetch;
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await answer(input, init);
    if (`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}` === call) await gate;
    return res;
  }) as typeof fetch;
  return () => act(async () => release());
}

/** Taps a button of the last system alert. */
async function answerAlert(spy: jest.SpyInstance, label: string, text?: string) {
  const buttons = spy.mock.calls.at(-1)![2] as Array<{ text: string; onPress?: (v?: string) => void }>;
  await act(async () => buttons.find((b) => b.text === label)!.onPress?.(text));
}

afterEach(() => jest.restoreAllMocks());

describe('Perfil', () => {
  it('says so when the introduction cannot be started again', async () => {
    await open('index', { 'POST /v1/me/onboarding/restart': down('No se ha podido repetir.') });
    await fireEvent.press(screen.getByTestId('perfil-replay-onboarding'));
    await toast('No se ha podido repetir.');
  });

  it('takes back the photo quality while the first choice is still being saved', async () => {
    const status = recorded['/v1/catalog-photos/status'] as { maxQuality: object };
    let saved = recorded['/v1/me/preferences'] as object;
    await open('index', {
      'GET /v1/catalog-photos/status': { ...status, maxQuality: { ...status.maxQuality, configured: true, available: true } },
      'PUT /v1/me/preferences': (body: object) => (saved = { ...saved, ...body }),
    });
    const release = hold('PUT /v1/me/preferences');
    await fireEvent.press(await screen.findByTestId('perfil-photo-quality-max'));
    await waitFor(() => expect(screen.getByTestId('perfil-photo-quality-max')).toBeSelected());
    await fireEvent.press(screen.getByTestId('perfil-photo-quality-standard'));
    await release();
    await waitFor(() => expect(bodies('PUT /v1/me/preferences')).toEqual([{ studioPhotoQuality: 'max' }, { studioPhotoQuality: 'standard' }]));
    await waitFor(() => expect(screen.getByTestId('perfil-photo-quality-standard')).toBeSelected());
  });
});

describe('Consentimientos', () => {
  const put = (kind: string) => `PUT /v1/me/consents/${kind}`;
  const granted = (kind: string) => (body: unknown): ConsentDto => ({ kind: kind as ConsentDto['kind'], version: '2026-12', updatedAt: '2026-12-25T10:00:00.000Z', ...(body as { granted: boolean }) });

  it('keeps each switch and its error apart when two are changed at once', async () => {
    await open('consents', { [put('marketing')]: down('No se ha guardado.'), [put('email_import')]: granted('email_import') });
    const release = hold(put('marketing'));
    await fireEvent(await screen.findByTestId('consent-marketing-switch'), 'valueChange', true);
    await fireEvent(screen.getByTestId('consent-email_import-switch'), 'valueChange', true);
    await waitFor(() => expect(screen.getByTestId('consent-email_import-switch')).toHaveProp('value', true));
    expect(bodies(put('email_import'))).toEqual([{ granted: true }]);
    // Still being saved: not back to "off".
    expect(screen.getByTestId('consent-marketing-switch')).toHaveProp('value', true);
    await release();
    await toast('No se ha guardado.');
    await waitFor(() => expect(screen.getByTestId('consent-marketing-switch')).toHaveProp('value', false));
  });
});

describe('Calendario', () => {
  it('sends every occurrence of a repeating event, and only the fields it promises', async () => {
    const event = { title: 'Yoga', location: null, allDay: false, notes: 'privado', recurrenceRule: null, isDetached: false };
    const weekly = { ...event, id: 'yoga', recurrenceRule: { frequency: 'weekly' } };
    jest.mocked(Calendar.listEvents).mockResolvedValueOnce([
      { ...weekly, startDate: '2026-12-28T18:00:00.000Z', endDate: '2026-12-28T19:00:00.000Z' },
      { ...weekly, startDate: '2027-01-04T18:00:00.000Z', endDate: '2027-01-04T19:00:00.000Z' },
      { ...event, id: 'call', title: undefined, location: `https://meet.test/${'x'.repeat(400)}`, startDate: '2026-12-29T09:00:00.000Z', endDate: null },
    ] as never);
    await open('calendar', { 'POST /v1/events/sync-device': { upserted: 3, removed: 0 } });
    await fireEvent.press(await screen.findByTestId('calendar-sync'));
    await toast('3 eventos actualizados, 0 eliminados');
    const { events } = bodies('POST /v1/events/sync-device')[0] as { events: Array<Record<string, unknown>> };
    expect(events.slice(0, 2)).toEqual([
      { externalId: 'yoga:2026-12-28T18:00:00.000Z', title: 'Yoga', startsAt: '2026-12-28T18:00:00.000Z', endsAt: '2026-12-28T19:00:00.000Z', allDay: false, locationName: null },
      { externalId: 'yoga:2027-01-04T18:00:00.000Z', title: 'Yoga', startsAt: '2027-01-04T18:00:00.000Z', endsAt: '2027-01-04T19:00:00.000Z', allDay: false, locationName: null },
    ]);
    // Longer or missing texts would make the API reject the whole calendar.
    expect(events[2]).toMatchObject({ externalId: 'call', title: '' });
    expect(events[2]!.locationName).toHaveLength(300);
  });

  it('does not ask for a consent it could not read', async () => {
    await open('calendar', { 'GET /v1/me/consents': down('Sin permisos.') });
    expect(await screen.findByText('Sin permisos.')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-consent')).toBeNull();
  });
});

describe('Tu avatar', () => {
  const consents = (recorded['/v1/me/consents'] as ConsentDto[]).map((c) => (c.kind === 'avatar' ? { ...c, granted: true } : c));
  const image = { id: 'i', url: 'https://api.dressit.test/i.jpg', thumbUrl: 'https://api.dressit.test/t.jpg', width: 3, height: 4, isCutout: false, license: 'user_owned' as const, attribution: null };
  const empty = recorded['/v1/me/avatar'] as AvatarProfileDto;
  const complete: AvatarProfileDto = { ...empty, body: image, attestedSelf: true, attestedAdult: true };

  it('says so when it cannot be turned on', async () => {
    await open('avatar', { 'PUT /v1/me/consents/avatar': down('No se ha activado.') });
    await fireEvent.press(await screen.findByTestId('avatar-enable'));
    await toast('No se ha activado.');
  });

  it('does not show empty photo slots when the saved photos could not be read', async () => {
    await open('avatar', { 'GET /v1/me/consents': consents, 'GET /v1/me/avatar': down('Sin fotos ahora.') });
    expect(await screen.findByText('Sin fotos ahora.')).toBeOnTheScreen();
    expect(screen.queryByTestId('avatar-setup')).toBeNull();
  });

  it('uploads the photo only when saving, with both confirmations', async () => {
    await open('avatar', { 'GET /v1/me/consents': consents, 'PUT /v1/me/avatar': complete });
    await fireEvent.press(await screen.findByTestId('avatar-body-library'));
    expect(screen.getByTestId('avatar-save')).toBeDisabled();
    await fireEvent(screen.getByTestId('avatar-attest-self-switch'), 'valueChange', true);
    await fireEvent(screen.getByTestId('avatar-attest-adult-switch'), 'valueChange', true);
    expect(requests.some((r) => r.call.startsWith('PUT'))).toBe(false);
    await fireEvent.press(screen.getByTestId('avatar-save'));
    await toast('Tu avatar está listo.');
    expect(bodies('PUT /v1/me/avatar')).toEqual([{ bodyImageId: 'img-self_body', attestedSelf: true, attestedAdult: true }]);
  });

  it('can be used with VoiceOver with one image ready and another failed, and deletes after confirming', async () => {
    const base = { id: 'a', view: 'frontal' as const, background: 'beige' as const, status: 'ready' as const, image, generated: false, error: null };
    const bases: AvatarProfileDto['bases'] = [base, { ...base, id: 'c', view: 'tres_cuartos', status: 'failed', image: null, error: 'No se ve la cara.' }];
    await open('avatar', { 'GET /v1/me/consents': consents, 'GET /v1/me/avatar': { ...complete, bases }, 'DELETE /v1/me/avatar': {} });
    expect(await screen.findByText('No se ve la cara.')).toBeOnTheScreen();
    expect(voiceOverProblems()).toEqual([]);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await fireEvent.press(screen.getByTestId('avatar-delete'));
    expect(sent('DELETE /v1/me/avatar')).toHaveLength(0);
    await answerAlert(alert, 'Borrar');
    await toast('Fotos borradas.');
  });
});

describe('Preferencias', () => {
  const PUT = 'PUT /v1/me/preferences';
  const prefs = recorded['/v1/me/preferences'] as object;

  it('sends only what changed and keeps a change made while saving', async () => {
    await open('preferences', { [PUT]: (body: object) => ({ ...prefs, ...body }) });
    await fireEvent.press(await screen.findByTestId('pref-style-casual'));
    const release = hold(PUT);
    await fireEvent.press(screen.getByTestId('preferences-save'));
    await fireEvent(screen.getByTestId('pref-second-hand-switch'), 'valueChange', true);
    await release();
    await toast('Preferencias guardadas');
    expect(bodies(PUT)).toEqual([{ preferredStyles: ['minimalista', 'clasico', 'casual'] }]);
    expect(screen.getByTestId('pref-second-hand-switch')).toHaveProp('value', true);
    await fireEvent.press(screen.getByTestId('preferences-save'));
    await waitFor(() => expect(bodies(PUT)[1]).toEqual({ sustainability: { secondHand: true, prioritizeSustainable: false } }));
  });

  it('keeps the changes when saving fails', async () => {
    await open('preferences', { [PUT]: down('No se ha guardado.') });
    await fireEvent.press(await screen.findByTestId('pref-style-casual'));
    await fireEvent.press(screen.getByTestId('preferences-save'));
    await toast('No se ha guardado.');
    expect(screen.getByTestId('pref-style-casual')).toBeChecked();
    expect(screen.getByTestId('preferences-save')).toBeEnabled();
  });

  it('saves the name even when the account could not be read', async () => {
    await open('preferences', { 'GET /v1/me': down('x'), 'PATCH /v1/me': { ...(recorded['/v1/me'] as object), displayName: 'Ana' } });
    await fireEvent.changeText(await screen.findByLabelText('Nombre'), ' Ana ');
    await fireEvent.press(screen.getByTestId('preferences-save'));
    await waitFor(() => expect(bodies('PATCH /v1/me')).toEqual([{ displayName: 'Ana' }]));
  });

  it('leaves the priorities where the user put them', async () => {
    await open('preferences');
    for (const p of ['comfort', 'elegance', 'practicality']) await fireEvent.press(await screen.findByTestId(`pref-priority-${p}-1`));
    for (const p of ['comfort', 'elegance', 'practicality']) expect(screen.getByTestId(`pref-priority-${p}-1`)).toBeSelected();
  });

  it('stops at the number of styles the API accepts', async () => {
    await open('preferences', { [PUT]: prefs });
    for (const s of ['casual', 'formal', 'deportivo', 'streetwear', 'elegante', 'bohemio', 'romantico']) await fireEvent.press(await screen.findByTestId(`pref-style-${s}`));
    await fireEvent.press(screen.getByTestId('preferences-save'));
    await waitFor(() => expect((bodies(PUT)[0] as { preferredStyles: string[] }).preferredStyles).toHaveLength(8));
  });
});

describe('Ciudad', () => {
  const PUT = 'PUT /v1/me/location';

  it('saves the chosen city once and goes back; VoiceOver tells the results apart', async () => {
    await open('location', { [PUT]: recorded['/v1/me'] });
    await fireEvent.changeText(screen.getByTestId('city-search'), 'Lisboa');
    const first = await screen.findByTestId('city-result-0');
    expect(first).toHaveAccessibilityValue({ text: 'Distrito de Lisboa, Portugal' });
    const release = hold(PUT);
    await fireEvent.press(first);
    await waitFor(() => expect(screen.getByTestId('city-use-approx')).toBeBusy());
    await fireEvent.press(screen.getByTestId('city-result-1'));
    await release();
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(bodies(PUT)).toEqual([{ name: 'Lisboa', lat: 38.73, lon: -9.15, countryCode: 'PT' }]);
  });

  it('stays on the screen and says why when the city is not saved', async () => {
    await open('location', { [PUT]: down('No se ha guardado.') });
    await fireEvent.changeText(screen.getByTestId('city-search'), 'Lisboa');
    await fireEvent.press(await screen.findByTestId('city-result-0'));
    await toast('No se ha guardado.');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('offers the location again after allowing it in Settings', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    const permission = jest.mocked(Location.getForegroundPermissionsAsync);
    permission.mockResolvedValue({ granted: false, canAskAgain: false, status: 'denied' } as never);
    await open('location');
    await fireEvent.press(screen.getByTestId('city-use-approx'));
    expect(await screen.findByTestId('permission-location-settings')).toBeOnTheScreen();
    permission.mockResolvedValue({ granted: true, canAskAgain: true, status: 'granted' } as never);
    await act(async () => listen.mock.calls.filter(([type]) => type === 'change').forEach(([, back]) => (back as (s: string) => void)('active')));
    expect(await screen.findByTestId('city-use-approx')).toBeOnTheScreen();
  });
});

describe('Tu perfil de estilo', () => {
  it('shows each criterion as its share, in Spanish, and leaves out what the user dislikes', async () => {
    const profile = recorded['/v1/me/style-profile'] as object;
    await open('style-profile', {
      'GET /v1/me/style-profile': { ...profile, topStyles: [{ style: 'casual', weight: 0.2 }, { style: 'formal', weight: -0.3 }], rankingWeights: { occasionStyle: 1, weather: 3 } },
    });
    const weights = within(await screen.findByTestId('style-profile-weights'));
    expect(weights.getByLabelText('Tiempo: 75 %')).toBeOnTheScreen();
    expect(weights.getByLabelText('Estilo para la ocasión: 25 %')).toBeOnTheScreen();
    expect(within(screen.getByTestId('style-profile-styles')).queryByText('Formal')).toBeNull();
  });
});

describe('Privacidad', () => {
  it('deletes the account with the password, and explains a wrong one', async () => {
    let answer: unknown = new Failure(403, 'forbidden', 'La contraseña no es correcta.');
    await open('privacy', { 'DELETE /v1/me': () => answer });
    await settled();
    const prompt = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
    await fireEvent.press(screen.getByTestId('privacy-delete'));
    await answerAlert(prompt, 'Borrar definitivamente', 'mal');
    await toast('La contraseña no es correcta.');
    answer = {};
    await fireEvent.press(screen.getByTestId('privacy-delete'));
    await answerAlert(prompt, 'Borrar definitivamente', 'buena');
    await toast('Tu cuenta se ha borrado.');
    expect(bodies('DELETE /v1/me')).toEqual([{ password: 'mal' }, { password: 'buena' }]);
  });

  it('says so when the export fails', async () => {
    await open('privacy', { 'GET /v1/me/export': down('No se ha podido exportar.') });
    await fireEvent.press(screen.getByTestId('privacy-export'));
    await toast('No se ha podido exportar.');
  });

  it('does not let a confirmed deletion look cancelled', async () => {
    const onCancel = jest.fn();
    await renderScreen(<ConfirmDialog visible loading title="¿Borrar?" onConfirm={() => {}} onCancel={onCancel} testID="dlg" />);
    await fireEvent.press(screen.getByTestId('dlg-cancel'));
    await fireEvent(screen.getByTestId('dlg'), 'accessibilityEscape');
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('very large text', () => {
  const { window, screen: device } = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
  afterEach(() => act(() => Dimensions.set({ window, screen: device })));

  it('does not cut the value of a row', async () => {
    Dimensions.set({ window: { ...window, fontScale: 3.1 }, screen: device });
    await renderScreen(<ListRow title="Ciudad" value="Las Palmas de Gran Canaria" onPress={() => {}} />);
    expect(screen.getByText('Las Palmas de Gran Canaria').props.numberOfLines).toBeUndefined();
  });

  it('stacks what does not fit side by side, and keeps the labels over photos small', async () => {
    Dimensions.set({ window: { ...window, fontScale: 2.35 }, screen: device });
    await renderScreen(
      <>
        <OutfitMetrics outfit={outfit()} />
        <OutfitThumb outfit={outfit({ name: 'Cena de empresa en la terraza' })} />
        <GarmentTile garment={garment({ isDemo: true })} />
      </>,
    );
    expect(screen.getByLabelText(/^Tiempo:/).parent).toHaveStyle({ flexDirection: 'column' });
    expect(screen.getByText('Cena de empresa en la terraza').props.numberOfLines).toBeUndefined();
    expect(screen.getByText('Demo').props.maxFontSizeMultiplier).toBe(1.6);
  });
});
