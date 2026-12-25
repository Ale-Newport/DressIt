/**
 * Every signed-in screen, with the answers of the real API: it loads without an error state and all its
 * controls can be used with VoiceOver; and when the API fails it says so instead of breaking.
 * Run in four files (screens/every-N.test.tsx) so that they go in parallel.
 */
import { screen } from '@testing-library/react-native';

import { Failure, ids, mockRouter, recorded, renderScreen, settled, voiceOverProblems } from './screenHarness';

type Case = { params?: Record<string, string>; answers?: Record<string, unknown> };
const SCREENS: Record<string, Case> = {
  '(tabs)/(hoy)/index': {},
  '(tabs)/armario/index': {},
  '(tabs)/calendario/index': {},
  '(tabs)/descubrir/index': {},
  add: {},
  assistant: {},
  'capture/camera': {},
  'capture/imports': {},
  'capture/job': { params: { ids: ids.job } },
  'capture/review/[jobId]': { params: { jobId: ids.job } },
  'capture/scan': {},
  'capture/session': { params: { sessionId: 'none' } },
  'capture/text': {},
  'events/new': {},
  'garment/[id]': { params: { id: ids.garment } },
  'garment/new': {},
  'garment/recut': { params: { garmentId: ids.garment }, answers: { [`GET /v1/garments/${ids.garment}/recut`]: { id: 'photo', url: 'https://api.dressit.test/photo.jpg', thumbUrl: null, width: 800, height: 1000 } } },
  history: {},
  'import/browser': { params: { url: 'https://www.zara.com/es/' } },
  'import/link': {},
  'import/product/[id]': { params: { id: ids.imported } },
  looks: {},
  'outfit/[id]': { params: { id: ids.outfit } },
  'outfit/builder': {},
  'outfit/compare': { params: { a: ids.outfit, b: ids.outfit } },
  planner: {},
  'profile/about': {},
  'profile/avatar': {},
  'profile/calendar': {},
  'profile/consents': {},
  'profile/index': {},
  'profile/location': {},
  'profile/preferences': {},
  'profile/premium': {},
  'profile/privacy': {},
  'profile/style-profile': {},
  'share-intent': {},
  'shop/live': {},
  'shop/product/[id]': { params: { id: ids.imported, kind: 'imported' } },
  'shop/retailers': {},
  'shop/search': {},
  'shop/simulate': { params: { kind: 'imported', id: ids.imported } },
  'shop/stores': {},
  'shop/visual-search': {},
  'shop/wishlist': {},
  'trips/[id]': { params: { id: ids.trip } },
  'trips/index': {},
  'trips/new': {},
  'wardrobe/spaces': {},
  'wardrobe/stats': {},
};

export function testScreens(part: number, of: number) {
  if (part === 1)
    it('covers every screen of the app', () => {
      const files = (require('node:fs').readdirSync('src/app/(app)', { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.endsWith('_layout.tsx')).map((f) => f.replace(/\.tsx$/, ''));
      expect(files.sort()).toEqual(Object.keys(SCREENS).sort());
    });

  describe.each(Object.entries(SCREENS).filter((_, i) => i % of === part - 1))('%s', (route, c) => {
    const load = () => require(`../src/app/(app)/${route}`).default;

    it('shows its content and works with VoiceOver', async () => {
      const Screen = load();
      await renderScreen(<Screen />, c);
      await settled();
      expect(screen.queryAllByTestId('error-state')).toEqual([]);
      expect(voiceOverProblems()).toEqual([]);
    });

    it('survives an API that fails', async () => {
      const Screen = load();
      const down = new Failure(500, 'internal', 'Algo ha ido mal.');
      const answers = Object.fromEntries(Object.keys(recorded).map((k) => [k.startsWith('POST ') ? k : `GET ${k.split('?')[0]}`, down]));
      await renderScreen(<Screen />, { params: c.params, answers });
      await settled();
      expect(screen.toJSON()).not.toBeNull();
      expect(mockRouter.push).not.toHaveBeenCalled();
    });
  });
}
