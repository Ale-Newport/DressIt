/**
 * The wardrobe and capture screens against the answers of the real API: what each main action sends and
 * what the user sees when it works, when it fails and when it is used with VoiceOver.
 */
import type { DetectionDto, GarmentDetailDto, GarmentDto, ImportJobDto, SpaceDto, WardrobeStatsDto } from '@dressit/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';

import { uploadImage } from '@/api/upload';
import { toISODate, today } from '@/lib/dates';
import { formatShortDate } from '@/lib/format';
import { pickFromLibrary, pickLive, takePhoto } from '@/lib/media';
import { type QuickItem, retryQuickItem, startPhotoImport, useQuickItems } from '@/state/quickImport';
import { uploadQueue } from '@/state/uploadQueue';

import { Failure, ids, mockRouter, recorded, renderScreen, requests, sent, settled, voiceOverProblems } from '../screenHarness';

const mockClearSearch = jest.fn();
/** Parameters that arrive with the screen already open. */
let mockLateParams: Record<string, string> | undefined;
let mockScan: ((r: { data: string; type: string }) => void) | undefined;

// The native header's buttons and search field are drawn here: they start the selection's edit and the search.
jest.mock('expo-router', () => {
  const { Pressable, Text, TextInput } = require('react-native');
  const base = require('../screenHarness').mockExpoRouter();
  const Button = ({ children, accessibilityLabel, onPress, disabled }: { children?: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean }) => (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} onPress={onPress} disabled={disabled}>
      <Text>{children}</Text>
    </Pressable>
  );
  const SearchBar = ({ ref, onChangeText }: { ref?: { current: unknown }; onChangeText: (e: unknown) => void }) => {
    if (ref) ref.current = { clearText: mockClearSearch };
    return <TextInput testID="search" accessibilityLabel="Buscar" onChangeText={(text: string) => onChangeText({ nativeEvent: { text } })} />;
  };
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children, base.Stack.Toolbar, { Button });
  return { ...base, useLocalSearchParams: () => mockLateParams ?? base.useLocalSearchParams(), Stack: Object.assign(() => null, base.Stack, { SearchBar, Toolbar }) };
});
jest.mock('expo-camera', () => {
  const { useImperativeHandle } = require('react');
  const CameraView = ({ ref, onCameraReady, onBarcodeScanned }: { ref?: unknown; onCameraReady?: () => void; onBarcodeScanned?: typeof mockScan }) => {
    useImperativeHandle(ref, () => ({ takePictureAsync: async () => ({ uri: 'file:///shot.jpg' }) }));
    require('react').useEffect(() => onCameraReady?.(), []);
    mockScan = onBarcodeScanned;
    return null;
  };
  return { CameraView, useCameraPermissions: () => [{ granted: true, status: 'granted', canAskAgain: true }, jest.fn()] };
});
jest.mock('@/lib/media', () => ({ pickFromLibrary: jest.fn(), takePhoto: jest.fn(), pickLive: jest.fn() }));
jest.mock('@/api/upload', () => ({ uploadImage: jest.fn() }));
jest.mock('@/state/quickImport', () => ({ startPhotoImport: jest.fn(() => ['local']), startPhotoDrafts: jest.fn(), retryQuickItem: jest.fn(), dismissQuickItem: jest.fn(), useQuickItems: jest.fn(() => []) }));

jest.setTimeout(15_000);

const down = new Failure(500, 'internal', 'Algo ha ido mal.');
const get = <T,>(path: string) => structuredClone((recorded as Record<string, unknown>)[path]) as T;
const garment = (over: Partial<GarmentDetailDto> = {}): GarmentDetailDto => ({ ...get<GarmentDetailDto>(`/v1/garments/${ids.garment}`), ...over });
const list = get<{ items: GarmentDto[] }>('/v1/garments?limit=12').items;
const job = (over: Partial<ImportJobDto> = {}): ImportJobDto => ({ ...get<ImportJobDto>(`/v1/imports/${ids.job}`), ...over });
const GARMENT = `/v1/garments/${ids.garment}`;
const JOB = `/v1/imports/${ids.job}`;

async function open(route: string, opts?: Parameters<typeof renderScreen>[1]) {
  const Screen = require(`../../src/app/(app)/${route}`).default;
  await renderScreen(<Screen />, opts);
  await settled();
  // The last answer has arrived; let the screen draw it.
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const says = (text: string | RegExp) => waitFor(() => expect(screen.queryAllByText(text)).not.toHaveLength(0));
/** Whether the pull-to-refresh spinner is showing. */
const spinning = () => screen.root!.queryAll((n) => !!n.props.refreshControl).map((n) => (n.props.refreshControl as ReactElement<{ refreshing: boolean }>).props.refreshing);

beforeEach(async () => {
  jest.clearAllMocks();
  mockLateParams = undefined;
  jest.mocked(useQuickItems).mockReturnValue([]);
  jest.mocked(uploadImage).mockResolvedValue({ imageId: 'image' } as never);
  // The system alert, always accepted.
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons?: AlertButton[]) => void buttons?.at(-1)?.onPress?.());
  await AsyncStorage.clear();
});

describe('Armario', () => {
  const ARMARIO = '(tabs)/armario/index';
  const select = async () => {
    await fireEvent(screen.getByTestId(`garment-tile-${list[0]!.id}`), 'accessibilityAction', { nativeEvent: { actionName: 'select' } });
    await press(`garment-tile-${list[1]!.id}`);
    await pressLabel('Editar');
  };

  it('edits several garments at once, with a tag typed but not added yet', async () => {
    await open(ARMARIO, { answers: { 'POST /v1/garments/bulk': { updated: 2 } } });
    await select();
    expect(voiceOverProblems()).toEqual([]);
    await press('bulk-status-laundry');
    await fireEvent.changeText(screen.getByLabelText('Nueva etiqueta'), 'verano');
    await press('bulk-apply');
    await says('2 prendas actualizadas');
    expect(sent('POST /v1/garments/bulk')[0]!.body).toEqual({ ids: [list[0]!.id, list[1]!.id], patch: { status: 'laundry', addTags: ['verano'] } });
  });

  it('keeps the selection and says why when the edit fails', async () => {
    await open(ARMARIO, { answers: { 'POST /v1/garments/bulk': down } });
    await select();
    await press('bulk-status-laundry');
    await press('bulk-apply');
    await says('Algo ha ido mal.');
    expect(screen.getByTestId('bulk-sheet')).toBeOnTheScreen();
  });

  it('shows the garments of a space even if the looks were open', async () => {
    const spaces: Array<string | null> = [];
    await open(ARMARIO, { answers: { 'GET /v1/garments': (_b: unknown, url: URL) => (spaces.push(url.searchParams.get('spaceId')), { items: list, nextCursor: null }) } });
    await press('armario-segment-looks');
    expect(screen.queryByTestId(`garment-tile-${list[0]!.id}`)).toBeNull();
    mockLateParams = { spaceId: 'space' };
    await fireEvent.changeText(screen.getByTestId('search'), ' '); // draws the screen again
    await waitFor(() => expect(screen.getByTestId(`garment-tile-${list[0]!.id}`)).toBeOnTheScreen());
    expect(spaces.at(-1)).toBe('space');
  });

  it('empties the search field too when the filters are removed', async () => {
    await open(ARMARIO, { answers: { 'GET /v1/garments': (_b: unknown, url: URL) => ({ items: url.searchParams.get('q') ? [] : list, nextCursor: null }) } });
    await fireEvent.changeText(screen.getByTestId('search'), 'nada');
    await waitFor(() => expect(screen.getByTestId('armario-filtered-empty')).toBeOnTheScreen());
    await press('armario-filtered-empty-action');
    await waitFor(() => expect(screen.getByTestId(`garment-tile-${list[0]!.id}`)).toBeOnTheScreen());
    expect(mockClearSearch).toHaveBeenCalled();
  });

  it('a photo that failed can be retried with VoiceOver', async () => {
    jest.mocked(useQuickItems).mockReturnValue([{ localId: 'q', uri: 'file:///a.jpg', previewUri: null, studio: null, stage: 'error', error: 'Sin conexión.' } as QuickItem]);
    await open(ARMARIO);
    expect(screen.getByText('Sin conexión.')).toBeOnTheScreen();
    expect(voiceOverProblems()).toEqual([]);
    await pressLabel('Reintentar');
    expect(retryQuickItem).toHaveBeenCalledWith('q');
  });
});

describe('Garment', () => {
  const params = { id: ids.garment };

  it('marks it as favourite and as worn today, and says when it could not', async () => {
    await open('garment/[id]', { params, answers: { [`PATCH ${GARMENT}`]: down, [`POST ${GARMENT}/wear`]: garment({ wearCount: 2 }) } });
    await press('garment-favorite');
    await says('Algo ha ido mal.');
    expect(sent(`PATCH ${GARMENT}`)[0]!.body).toEqual({ favorite: true });
    await press('garment-wear');
    await says('Uso registrado');
    expect(sent(`POST ${GARMENT}/wear`)[0]!.body).toEqual({ date: today() });
  });

  it('corrects one field; an earlier error is not shown on the next one', async () => {
    await open('garment/[id]', { params, answers: { [`PATCH ${GARMENT}`]: down } });
    await press('garment-attr-name');
    await fireEvent.changeText(screen.getByTestId('attr-edit-name'), 'Mi vaquero');
    await press('attribute-edit-save');
    await says('Algo ha ido mal.');
    expect(sent(`PATCH ${GARMENT}`)[0]!.body).toEqual({ name: 'Mi vaquero' });
    expect(voiceOverProblems()).toEqual([]);
    await press('attribute-edit-sheet-close');
    await press('garment-attr-brand');
    expect(within(screen.getByTestId('attribute-edit-sheet')).queryByText('Algo ha ido mal.')).toBeNull();
  });

  it('steps the warmth in clo, also above 1', async () => {
    await open('garment/[id]', { params, answers: { [`GET ${GARMENT}`]: garment({ warmth: 1.2 }), [`PATCH ${GARMENT}`]: garment() } });
    expect(screen.getByText('120 %')).toBeOnTheScreen();
    await press('garment-attr-warmth');
    await fireEvent(screen.getByTestId('attr-edit-warmth'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    await press('attribute-edit-save');
    await waitFor(() => expect(sent(`PATCH ${GARMENT}`)[0]?.body).toEqual({ warmth: 1.25 }));
  });

  it('raises a formality of 0 by one step', async () => {
    await open('garment/[id]', { params, answers: { [`GET ${GARMENT}`]: garment({ formality: 0 }), [`PATCH ${GARMENT}`]: garment() } });
    await press('garment-attr-formality');
    await fireEvent(screen.getByTestId('attr-edit-formality'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    await press('attribute-edit-save');
    await waitFor(() => expect(sent(`PATCH ${GARMENT}`)[0]?.body).toEqual({ formality: 5 }));
  });

  it('changes the status with a note', async () => {
    await open('garment/[id]', { params, answers: { [`POST ${GARMENT}/status`]: garment({ status: 'laundry' }) } });
    await press('garment-status');
    await press('status-laundry');
    await fireEvent.changeText(screen.getByLabelText('Nota (opcional)'), 'Lavar a mano');
    expect(voiceOverProblems()).toEqual([]);
    await press('status-save');
    await says('Estado actualizado');
    expect(sent(`POST ${GARMENT}/status`)[0]!.body).toEqual({ status: 'laundry', note: 'Lavar a mano' });
  });

  it('deletes it and goes back; stays when it could not', async () => {
    let answer: unknown = down;
    await open('garment/[id]', { params, answers: { [`DELETE ${GARMENT}`]: () => answer } });
    await press('garment-delete');
    await says('Algo ha ido mal.');
    expect(mockRouter.back).not.toHaveBeenCalled();
    answer = {};
    await press('garment-delete');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
  });

  it('shows the finished studio photo by itself', async () => {
    let reads = 0;
    const image = { id: 'photo', url: 'https://api.dressit.test/p.jpg', thumbUrl: null, width: 8, height: 10, isCutout: true, license: 'user_owned', attribution: null } as unknown as GarmentDto['image'];
    await open('garment/[id]', { params, answers: { [`GET ${GARMENT}`]: () => garment({ image, studio: reads++ ? null : 'preview' }) } });
    expect(screen.getByTestId('garment-studio-state')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByTestId('garment-studio-state')).toBeNull(), { timeout: 4500 });
  });

  it('dates its history by the day on the phone, not by UTC', async () => {
    // Half past midnight here: still the day before in UTC, wherever the clock is ahead of it (Spain).
    const startedAt = new Date(2026, 5, 10, 0, 30).toISOString();
    await open('garment/[id]', { params, answers: { [`GET ${GARMENT}`]: garment({ createdAt: startedAt, availabilityHistory: [{ status: 'laundry', startedAt, endedAt: null, note: null }] }) } });
    const day = formatShortDate(toISODate(new Date(startedAt)));
    expect(screen.getByText(`desde ${day}`)).toBeOnTheScreen();
    expect(screen.getByText(`Añadida el ${day}`)).toBeOnTheScreen();
  });

  it('says so when a permission of the catalogue photo could not be saved', async () => {
    await open('garment/[id]', { params, answers: { 'PUT /v1/me/consents/ai_image_generation': down } });
    await press('catalog-consent-ai');
    await says('Algo ha ido mal.');
  });
});

describe('New garment', () => {
  it('asks for the type, then saves what was filled in with its photo', async () => {
    jest.mocked(pickFromLibrary).mockResolvedValue({ status: 'ok', uris: ['file:///a.jpg'] });
    await open('garment/new', { answers: { 'POST /v1/garments': garment() } });
    await press('garment-new-save');
    await says('Categoría y tipo de prenda son obligatorios.');
    await press('garment-new-category-top');
    await press('garment-new-subcategory-camisa');
    await fireEvent.changeText(screen.getByTestId('garment-new-price'), '39,95');
    await press('garment-new-pick-photo');
    await says('Foto lista');
    await press('garment-new-save');
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/garment/[id]', params: { id: ids.garment } }));
    expect(sent('POST /v1/garments')).toHaveLength(1);
    expect(sent('POST /v1/garments')[0]!.body).toMatchObject({ category: 'top', subcategory: 'camisa', purchasePriceCents: 3995, imageId: 'image' });
  });

  it('keeps a tag typed but not added, stops at the limits of the API and does not save without its failed photo', async () => {
    jest.mocked(pickFromLibrary).mockResolvedValue({ status: 'ok', uris: ['file:///a.jpg'] });
    jest.mocked(uploadImage).mockRejectedValueOnce(new Error('sin red'));
    await open('garment/new', { answers: { 'POST /v1/garments': garment() } });
    await press('garment-new-category-top');
    await press('garment-new-subcategory-camisa');
    for (const m of ['algodon', 'lino', 'lana', 'seda', 'viscosa', 'poliester']) await press(`garment-new-material-${m}`);
    await fireEvent.changeText(screen.getByTestId('garment-new-tag-input'), 'casa');
    await fireEvent(screen.getByTestId('garment-new-tag-input'), 'submitEditing');
    for (const text of ['casa', 'casa ', 'casa de campo']) await fireEvent.changeText(screen.getByTestId('garment-new-tag-input'), text);
    await press('garment-new-pick-photo');
    await waitFor(() => expect(screen.getByTestId('garment-new-save')).toBeDisabled());
    await pressLabel('Reintentar');
    await says('Foto lista');
    await press('garment-new-save');
    await waitFor(() => expect(sent('POST /v1/garments')).toHaveLength(1));
    const body = sent('POST /v1/garments')[0]!.body as { materials: string[]; tags: string[] };
    expect(body.materials).toHaveLength(5);
    expect(body.tags).toEqual(['casa', 'casa de campo']);
  });

  it('shows the price of a form that was left half done', async () => {
    await AsyncStorage.setItem('dressit.draft.v1.garment/new', JSON.stringify({ savedAt: Date.now(), data: { draft: { name: 'Abrigo', purchasePriceCents: 3995 } } }));
    await open('garment/new');
    await waitFor(() => expect(screen.getByTestId('garment-new-name').props.value).toBe('Abrigo'));
    expect(screen.getByTestId('garment-new-price').props.value).toBe('39,95');
  });

  it('says when the camera or the photos could not be opened', async () => {
    jest.mocked(takePhoto).mockRejectedValue(new Error('no camera'));
    jest.mocked(pickFromLibrary).mockRejectedValue(new Error('no photos'));
    await open('garment/new');
    await press('garment-new-take-photo');
    await says('No se ha podido hacer la foto. Inténtalo de nuevo.');
    await press('garment-new-pick-photo');
    await says('No se ha podido abrir la galería.');
  });
});

describe('Recut', () => {
  const RECUT = `${GARMENT}/recut`;
  const photo = { id: 'photo', url: 'https://api.dressit.test/photo.jpg', thumbUrl: null, width: 800, height: 1000 };

  it('sends the marked points, and keeps the photo when a later refresh fails', async () => {
    let source: unknown = photo;
    await open('garment/recut', { params: { garmentId: ids.garment }, answers: { [`GET ${RECUT}`]: () => source, [`POST ${RECUT}`]: { ...photo, isCutout: true } } });
    await fireEvent(screen.getByTestId('recut-photo'), 'layout', { nativeEvent: { layout: { width: 200, height: 250 } } });
    await fireEvent.press(screen.getByTestId('recut-photo'), { nativeEvent: { locationX: 100, locationY: 50 } });
    source = down;
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(sent(`GET ${RECUT}`)).toHaveLength(2));
    await settled();
    expect(screen.getByTestId('recut-point-0')).toBeOnTheScreen();
    await press('recut-submit');
    await waitFor(() => expect(screen.getByTestId('recut-done')).toBeOnTheScreen());
    expect(sent(`POST ${RECUT}`)[0]!.body).toEqual({ points: [[0.5, 0.2, 1]] });
    focusManager.setFocused(undefined);
  });
});

describe('Spaces', () => {
  const space = (id: string, position: number): SpaceDto => ({ id, name: id, kind: 'armario', position, garmentCount: 0 });

  it('creates one; its error is not shown on the next one', async () => {
    let answer: unknown = down;
    await open('wardrobe/spaces', { answers: { 'POST /v1/spaces': () => answer } });
    await press('spaces-new');
    await fireEvent.changeText(screen.getByTestId('space-name'), ' Maleta ');
    await press('space-save');
    await says('Algo ha ido mal.');
    expect(voiceOverProblems()).toEqual([]);
    await press('space-sheet-close');
    await press('spaces-new');
    expect(screen.queryByText('Algo ha ido mal.')).toBeNull();
    answer = space('new', 1);
    await fireEvent.changeText(screen.getByTestId('space-name'), ' Maleta ');
    await press('space-save');
    await says('Espacio creado');
    expect(sent('POST /v1/spaces')[1]!.body).toEqual({ name: 'Maleta', kind: 'armario' });
  });

  it('moves one up, also when two share a position (one was deleted before)', async () => {
    await open('wardrobe/spaces', { answers: { 'GET /v1/spaces': [space('a', 1), space('b', 2), space('c', 2)], 'PATCH /v1/spaces/a': {}, 'PATCH /v1/spaces/b': {}, 'PATCH /v1/spaces/c': {} } });
    await pressLabel('Subir c');
    await waitFor(() => expect(requests.filter((r) => r.call.startsWith('PATCH')).length).toBeGreaterThan(1));
    const position: Record<string, number> = { a: 1, b: 2, c: 2 };
    for (const r of requests) if (r.call.startsWith('PATCH')) position[r.call.split('/').pop()!] = (r.body as { position: number }).position;
    expect(position).toEqual({ a: 0, c: 1, b: 2 });
  });

  it('says so when only the first half of a move fails', async () => {
    await open('wardrobe/spaces', { answers: { 'GET /v1/spaces': [space('a', 0), space('b', 1)], 'PATCH /v1/spaces/a': {}, 'PATCH /v1/spaces/b': down } });
    await pressLabel('Subir b');
    await says('Algo ha ido mal.');
  });
});

describe('Stats', () => {
  it('leaves out a duplicate that could not be loaded instead of loading for ever', async () => {
    const stats: WardrobeStatsDto = { ...get<WardrobeStatsDto>('/v1/wardrobe/stats'), duplicateGroups: [{ garmentIds: [ids.garment, 'gone'], reason: 'Casi iguales', score: 0.9 }] };
    await open('wardrobe/stats', { answers: { 'GET /v1/wardrobe/stats': stats, 'GET /v1/garments/gone': new Failure(404, 'not_found', 'No existe.') } });
    const tiles = () => screen.getByText(/^Casi iguales/).parent!.queryAll((n) => (n.props.style as { width?: number } | undefined)?.width === 120);
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(within(tiles()[0] as never).getByTestId(`garment-tile-${ids.garment}`)).toBeOnTheScreen();
  });
});

describe('Camera', () => {
  it('adds each shot at once, with several garments when asked', async () => {
    await open('capture/camera');
    await fireEvent(screen.getByTestId('camera-multi'), 'valueChange', true);
    await press('camera-shutter');
    await waitFor(() => expect(startPhotoImport).toHaveBeenCalledWith(['file:///shot.jpg'], { multi: true, source: 'camera' }));
    expect(screen.getByLabelText('Foto 1')).toBeOnTheScreen();
    expect(voiceOverProblems()).toEqual([]);
  });

  it('says when the photos could not be opened', async () => {
    jest.mocked(pickLive).mockRejectedValue(new Error('no photos'));
    await open('capture/camera');
    await press('camera-gallery');
    await says('No se ha podido abrir la galería.');
  });
});

describe('Import review', () => {
  const REVIEW = 'capture/review/[jobId]';
  const params = { jobId: ids.job };
  const [first, second] = job().detections as [DetectionDto, DetectionDto];
  const accept = (d: DetectionDto) => `POST ${JOB}/detections/${d.id}/accept`;

  it('adds one, discards another', async () => {
    await open(REVIEW, { params, answers: { [accept(first)]: garment(), [`POST ${JOB}/detections/${second.id}/reject`]: { ...second, state: 'rejected' } } });
    await press(`detection-${first.id}-accept`);
    await says('Añadida al armario');
    await press(`detection-${second.id}-reject`);
    await says('Descartada');
    expect(sent(accept(first))).toHaveLength(1);
  });

  it('says that the first one failed when the second was added right after', async () => {
    let fail!: () => void;
    const slow = new Promise<void>((resolve) => (fail = resolve));
    const real = globalThis.fetch;
    await open(REVIEW, { params, answers: { [accept(first)]: down, [accept(second)]: garment() } });
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).includes(`${first.id}/accept`)) await slow;
      return real(...args);
    }) as typeof fetch;
    await press(`detection-${first.id}-accept`);
    await press(`detection-${second.id}-accept`);
    await says('Añadida al armario');
    expect(screen.getByTestId(`detection-${first.id}-accept`)).toBeDisabled();
    await act(async () => fail());
    await says('Algo ha ido mal.');
  });

  it('adds all with the corrections made, and asks for the type of one whose category was changed', async () => {
    const other = { ...first, predicted: { ...first.predicted, category: { value: 'outerwear' as const, confidence: 0.5, alternatives: [{ value: 'top' as const, confidence: 0.4 }] } } };
    await open(REVIEW, { params, answers: { [`GET ${JOB}`]: job({ detections: [other, second] }), [accept(first)]: garment(), [`POST ${JOB}/accept-all`]: { accepted: 1, garmentIds: ['g'] } } });
    await pressLabel(/ · 40 %$/);
    await press('review-accept-all');
    await waitFor(() => expect(screen.getByTestId('review-edit-sheet')).toBeOnTheScreen());
    expect(sent(`POST ${JOB}/accept-all`)).toEqual([]);
    expect(voiceOverProblems()).toEqual([]);
    await press('review-edit-subcategory-camisa');
    await press('review-edit-apply');
    await press('review-accept-all');
    await says('2 prendas añadidas');
    expect(sent(accept(first))[0]!.body).toMatchObject({ overrides: { category: 'top', subcategory: 'camisa' } });
  });

  it('reads the colours by their name and a cleared field as empty', async () => {
    const patterned = { ...first, predicted: { ...first.predicted, pattern: { value: 'rayas', confidence: 0.8 } } };
    await open(REVIEW, { params, answers: { [`GET ${JOB}`]: job({ detections: [patterned] }) } });
    expect(screen.getByLabelText('Colores: Gris antracita, Marrón, Terracota')).toBeOnTheScreen();
    await press(`detection-${first.id}-edit`);
    await press('review-edit-pattern-rayas');
    await press('review-edit-apply');
    expect(screen.queryByText(/null/i)).toBeNull();
  });

  it.each([
    [REVIEW, `GET ${JOB}`, () => job({ status: 'processing' })],
    ['capture/imports', 'GET /v1/imports', () => [job({ status: 'processing' })]],
  ] as const)('%s refreshes by itself without the pull-to-refresh spinner', async (route, call, answer) => {
    await open(route, { params, answers: { [call]: answer } });
    const real = globalThis.fetch;
    let answered!: (r: Response) => void;
    const pending = new Promise<Response>((resolve) => (answered = resolve));
    globalThis.fetch = (() => pending) as typeof fetch;
    const polled = jest.spyOn(globalThis, 'fetch');
    await waitFor(() => expect(polled).toHaveBeenCalled(), { timeout: 4500 });
    await act(async () => {});
    expect(spinning()).toEqual([false]);
    globalThis.fetch = real;
    await act(async () => answered({ ok: false, status: 503, headers: new Headers(), json: async () => ({}), text: async () => '{}' } as Response));
  });
});

describe('Scanner', () => {
  it('looks a 12-digit UPC up as the EAN-13 it is, and lets the user retry', async () => {
    let answer: unknown = down;
    await open('capture/scan', { answers: { 'POST /v1/imports/text': () => answer } });
    await act(async () => mockScan!({ data: '036000291452', type: 'upc_a' }));
    await says('Algo ha ido mal.');
    expect(sent('POST /v1/imports/text')[0]!.body).toEqual({ text: 'EAN 0036000291452', source: 'label' });
    expect(voiceOverProblems()).toEqual([]);
    answer = get('POST /v1/imports/text');
    await pressLabel('Reintentar');
    await waitFor(() => expect(screen.getByTestId('scan-result')).toBeOnTheScreen());
  });

  it('opens a shop link read from a QR code once', async () => {
    await open('capture/scan');
    const scan = mockScan!;
    await act(async () => {
      scan({ data: 'https://www.zara.com/p1', type: 'qr' });
      scan({ data: 'https://www.zara.com/p1', type: 'qr' });
    });
    expect(mockRouter.replace.mock.calls).toEqual([[{ pathname: '/import/link', params: { url: 'https://www.zara.com/p1' } }]]);
  });
});

describe('Receipt', () => {
  it('sends the text and prepares a garment from a line', async () => {
    await open('capture/text');
    await press('text-import-analyze');
    await says('Pega un texto o elige una imagen.');
    await fireEvent.changeText(screen.getByTestId('text-import-input'), ' 1 Camisa lino blanca 29,99 € ');
    await press('text-import-analyze');
    await waitFor(() => expect(screen.getByTestId('receipt-result')).toBeOnTheScreen());
    expect(sent('POST /v1/imports/text')[0]!.body).toEqual({ text: '1 Camisa lino blanca 29,99 €', source: 'receipt' });
    await press('receipt-result-line-0-create');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/garment/new', params: { name: '1 Camisa lino blanca 29,99 €', priceCents: '2999' } });
  });

  it('says when the photos could not be opened', async () => {
    jest.mocked(pickFromLibrary).mockRejectedValue(new Error('no photos'));
    await open('capture/text');
    await press('text-mode-image');
    await press('text-import-pick');
    await says('No se ha podido abrir la galería.');
  });
});

describe('Uploads', () => {
  it('VoiceOver reaches retry and remove on a photo that failed', async () => {
    jest.mocked(uploadImage).mockRejectedValue(new Error('offline'));
    const sessionId = uploadQueue.createSession('gallery');
    uploadQueue.enqueue(sessionId, ['file:///a.jpg']);
    await open('capture/session', { params: { sessionId } });
    await waitFor(() => expect(screen.getByLabelText('Reintentar foto 1')).toBeOnTheScreen());
    expect(voiceOverProblems()).toEqual([]);
    await act(async () => uploadQueue.clearSession(sessionId));
  });
});
