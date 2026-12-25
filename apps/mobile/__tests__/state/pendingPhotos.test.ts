import type { ImportJobDto } from '@dressit/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';
import { Directory, File, Paths } from 'expo-file-system';

import { api, ApiError } from '@/api/client';
import { uploadImage } from '@/api/upload';

jest.mock('@/api/upload', () => ({ uploadImage: jest.fn() }));
jest.mock('@/api/queryClient', () => ({ queryClient: { setQueryData: jest.fn(), invalidateQueries: jest.fn() } }));

type Quick = typeof import('@/state/quickImport');

/** The app started again: fresh modules (empty memory) over the same storage, files and server. */
function open(): Quick {
  let quick!: Quick;
  jest.isolateModules(() => {
    jest.doMock('@react-native-async-storage/async-storage', () => AsyncStorage);
    jest.doMock('expo-file-system', () => ({ Directory, File, Paths }));
    jest.doMock('@/api/client', () => ({ api, ApiError, errorMessage: (e: Error) => e.message }));
    jest.doMock('@/api/upload', () => ({ uploadImage }));
    quick = require('@/state/quickImport');
  });
  return quick;
}

const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const stored = async () => JSON.parse((await AsyncStorage.getItem('dressit.imports.v1')) ?? '[]') as Array<{ jobId: string | null; draft: boolean }>;
const kept = () => {
  const dir = new Directory(Paths.document, 'pending-photos');
  return dir.exists ? dir.list().map((f) => f.name) : [];
};
const never = () => new Promise<never>(() => {});

let posts: string[];
let deleted: string[];
let status: ImportJobDto['status'];

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  for (const name of kept()) new File(Paths.document, 'pending-photos', name).delete();
  new File(Paths.cache, 'shirt.heic').write('a shirt');
  posts = [];
  deleted = [];
  status = 'processing';
  const job = (id: string) => ({ id, status, total: 1, detections: [], error: null, preview: null }) as unknown as ImportJobDto;
  jest.mocked(uploadImage).mockReset().mockResolvedValue({ imageId: 'image', duplicateOfImageId: null });
  jest.spyOn(api, 'post').mockImplementation((async (path: string) => {
    posts.push(path);
    return path === '/v1/imports/photos' ? job('job1') : { accepted: 1, garmentIds: ['g'] };
  }) as typeof api.post);
  jest.spyOn(api, 'get').mockImplementation((async () => job('job1')) as typeof api.get);
  jest.spyOn(api, 'del').mockImplementation((async (path: string) => void deleted.push(path)) as typeof api.del);
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const photo = () => new File(Paths.cache, 'shirt.heic').uri;

it('uploads again, from its own copy, a photo whose upload was cut when the app closed', async () => {
  jest.mocked(uploadImage).mockImplementationOnce(never);
  const before = open();
  await before.restoreQuickImports();
  before.startPhotoImport([photo()], { source: 'camera' });
  await pass(100);
  expect(posts).toEqual([]);
  jest.clearAllTimers();
  new File(Paths.cache, 'shirt.heic').delete(); // iOS empties the cache folder

  const after = open();
  await after.restoreQuickImports();
  status = 'needs_review';
  await pass(3000);
  expect(jest.mocked(uploadImage).mock.lastCall![0].uri).toContain('pending-photos/');
  expect(posts).toEqual(['/v1/imports/photos', '/v1/imports/job1/accept-all']);
  expect(await stored()).toEqual([]);
  expect(kept()).toEqual([]);
});

it('does not send a photo twice: one the server already has is only followed to the wardrobe', async () => {
  const before = open();
  await before.restoreQuickImports();
  before.startPhotoImport([photo()]);
  await pass(1000);
  expect((await stored())[0]).toMatchObject({ jobId: 'job1', draft: false });
  jest.clearAllTimers();

  const after = open();
  await after.restoreQuickImports();
  status = 'needs_review';
  await pass(3000);
  expect(uploadImage).toHaveBeenCalledTimes(1);
  expect(posts.filter((p) => p.endsWith('accept-all'))).toHaveLength(1);
  expect(kept()).toEqual([]);
});

it('takes back a photo the user had tapped but never confirmed', async () => {
  const before = open();
  await before.restoreQuickImports();
  before.startPhotoDrafts().picked('a', photo());
  await pass(1500);
  expect((await stored())[0]).toMatchObject({ jobId: 'job1', draft: true });
  jest.clearAllTimers();

  await open().restoreQuickImports();
  await pass(500);
  expect(deleted).toEqual(['/v1/imports/job1']);
  expect(posts.filter((p) => p.endsWith('accept-all'))).toEqual([]);
  expect(await stored()).toEqual([]);
  expect(kept()).toEqual([]);
});

it('forgets an import that no longer exists on the server', async () => {
  const before = open();
  await before.restoreQuickImports();
  before.startPhotoImport([photo()]);
  await pass(1000);
  jest.clearAllTimers();
  jest.mocked(api.get).mockRejectedValue(new ApiError(404, 'not_found', 'No existe'));
  await open().restoreQuickImports();
  await pass(1000);
  expect(await stored()).toEqual([]);
  expect(kept()).toEqual([]);
});

it('keeps photos added before the stored ones were read', async () => {
  const before = open();
  await before.restoreQuickImports();
  before.startPhotoImport([photo()]);
  await pass(1000);
  jest.clearAllTimers();
  jest.mocked(uploadImage).mockImplementation(never);
  const after = open();
  after.startPhotoImport([photo()]);
  await after.restoreQuickImports();
  await pass(100);
  expect((await stored()).map((p) => p.jobId).sort()).toEqual(['job1', null].sort());
  expect(kept()).toHaveLength(2);
});

it('signing out leaves nothing for the next account', async () => {
  const quick = open();
  await quick.restoreQuickImports();
  quick.startPhotoImport([photo()]);
  await pass(1000);
  quick.forgetQuickImports();
  await pass(5000);
  expect(await stored()).toEqual([]);
  expect(kept()).toEqual([]);
  expect(posts).toEqual(['/v1/imports/photos']);
});
