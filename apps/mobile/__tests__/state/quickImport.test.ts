import type { ImportJobDto } from '@dressit/shared';
import { act, renderHook } from '@testing-library/react-native';

import { api } from '@/api/client';
import { uploadImage } from '@/api/upload';
import { startPhotoDrafts, useQuickItems } from '@/state/quickImport';

jest.mock('@/api/upload', () => ({ uploadImage: jest.fn() }));
jest.mock('@/api/queryClient', () => ({ queryClient: { setQueryData: jest.fn(), invalidateQueries: jest.fn() } }));

/** A server whose imports are ready to be added when `ready` says so. */
function server() {
  const s = { ready: false, preview: false, seq: 0, posts: [] as string[], deleted: [] as string[] };
  jest.mocked(uploadImage).mockImplementation(async ({ uri }) => ({ imageId: `image ${uri}`, duplicateOfImageId: null }));
  const job = (id: string) =>
    ({ id, status: s.ready ? 'needs_review' : 'processing', total: 1, detections: s.ready ? [{ id: 'd', state: 'pending' }] : [], error: null, preview: s.preview && !s.ready ? { image: { url: 'large', thumbUrl: 'thumb' }, name: 'Camisa azul' } : null }) as unknown as ImportJobDto;
  jest.spyOn(api, 'post').mockImplementation((async (path: string) => {
    s.posts.push(path);
    return path === '/v1/imports/photos' ? job(`job${++s.seq}`) : { accepted: 1, garmentIds: ['g'] };
  }) as typeof api.post);
  jest.spyOn(api, 'get').mockImplementation((async (path: string) => job(path.split('/').pop()!)) as typeof api.get);
  jest.spyOn(api, 'del').mockImplementation((async (path: string) => void s.deleted.push(path)) as typeof api.del);
  return s;
}
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const accepted = (s: { posts: string[] }) => s.posts.filter((p) => p.endsWith('/accept-all'));

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(uploadImage).mockReset();
});
afterEach(async () => {
  await pass(10_000);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('transforms a photo as soon as it is tapped, and adds it only once the selection is confirmed', async () => {
  const s = server();
  const tiles = await renderHook(() => useQuickItems());
  const drafts = startPhotoDrafts();
  drafts.picked('a', 'file:///a.heic');
  await pass(1000);
  expect(s.posts).toEqual(['/v1/imports/photos']);
  s.ready = true;
  await pass(5000);
  expect(accepted(s)).toEqual([]);
  expect(tiles.result.current).toEqual([]); // nothing in the wardrobe yet

  await act(async () => drafts.confirm(['a']));
  expect(tiles.result.current).toHaveLength(1);
  await pass(1000);
  expect(accepted(s)).toEqual(['/v1/imports/job1/accept-all']);
  expect(s.deleted).toEqual([]);
});

it('shows the first studio photo and its name before the garment exists', async () => {
  const s = server();
  s.preview = true;
  const tiles = await renderHook(() => useQuickItems());
  const drafts = startPhotoDrafts();
  drafts.picked('a', 'file:///a.heic');
  drafts.confirm(['a']);
  await pass(1200);
  expect(tiles.result.current[0]).toMatchObject({ stage: 'analysing', studio: { uri: 'thumb', name: 'Camisa azul' } });
  s.ready = true;
});

it('a slip leaves the phone untouched; a photo untapped later is deleted from the server', async () => {
  const s = server();
  const drafts = startPhotoDrafts();
  drafts.picked('slip', 'file:///slip.heic');
  await pass(100);
  drafts.removed('slip');
  await pass(2000);
  expect(uploadImage).not.toHaveBeenCalled();

  drafts.picked('a', 'file:///a.heic');
  drafts.picked('b', 'file:///b.heic');
  await pass(1000);
  drafts.removed('a');
  await pass(100);
  expect(s.deleted).toEqual(['/v1/imports/job1']);
  drafts.cancel();
  await pass(100);
  expect(s.deleted).toEqual(['/v1/imports/job1', '/v1/imports/job2']);
  s.ready = true;
  await pass(3000);
  expect(accepted(s)).toEqual([]);
});

it('a photo untapped while it is being uploaded is deleted when the upload ends', async () => {
  const s = server();
  let uploaded!: () => void;
  jest.mocked(uploadImage).mockImplementationOnce(() => new Promise((r) => (uploaded = () => r({ imageId: 'i', duplicateOfImageId: null }))));
  const drafts = startPhotoDrafts();
  drafts.picked('a', 'file:///a.heic');
  await pass(1000);
  drafts.removed('a');
  uploaded();
  await pass(500);
  expect(s.deleted).toEqual(['/v1/imports/job1']);
});

it('a photo that arrives from iCloud after confirming is added; one that cannot be read is said', async () => {
  const s = server();
  s.ready = true;
  const onUnreadable = jest.fn();
  const onStart = jest.fn();
  const drafts = startPhotoDrafts({ onUnreadable, onStart });
  drafts.confirm(['late', 'broken']);
  drafts.picked('late', 'file:///late.heic');
  drafts.picked('broken', null);
  await pass(2000);
  expect(accepted(s)).toHaveLength(1);
  expect(onStart).toHaveBeenCalledTimes(1);
  expect(onUnreadable).toHaveBeenCalledTimes(1);
});
