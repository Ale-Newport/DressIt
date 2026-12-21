import { api } from '@/api/client';
import { uploadImage } from '@/api/upload';
import { uploadQueue } from '@/state/uploadQueue';

jest.mock('@/api/upload', () => ({ uploadImage: jest.fn() }));
jest.mock('@/api/queryClient', () => ({ queryClient: { setQueryData: jest.fn(), invalidateQueries: jest.fn() } }));

afterEach(() => {
  for (const session of uploadQueue.getState().sessions) uploadQueue.clearSession(session.id);
  jest.restoreAllMocks();
});

it('rejects all waiting callers if the import cannot start and reuses the upload on retry', async () => {
  const post = jest.spyOn(api, 'post').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ id: 'job' });
  jest.mocked(uploadImage).mockResolvedValueOnce({ imageId: 'image', duplicateOfImageId: null });
  const session = uploadQueue.createSession('gallery', 'single');
  uploadQueue.enqueue(session, ['file:///shirt.jpg']);
  const first = uploadQueue.submit(session);
  const second = uploadQueue.submit(session);
  await Promise.all([expect(first).rejects.toThrow(), expect(second).rejects.toThrow()]);
  expect(uploadQueue.getState().sessions[0]?.status).toBe('error');
  await expect(uploadQueue.submit(session)).resolves.toEqual(['job']);
  expect(uploadImage).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(2);
});

it('settles an entire failed session even when no image was uploaded', async () => {
  jest.mocked(uploadImage).mockRejectedValueOnce(new Error('offline'));
  const session = uploadQueue.createSession('gallery', 'single');
  uploadQueue.enqueue(session, ['file:///shirt.jpg']);
  await expect(uploadQueue.submit(session)).rejects.toThrow('Ninguna foto');
});
