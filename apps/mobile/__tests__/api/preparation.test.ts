import { ImageManipulator } from 'expo-image-manipulator';
import { prepareImage } from '@/api/upload';

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('limits time spent preparing an image before upload even if the native renderer stalls', async () => {
  jest.useFakeTimers();
  jest.spyOn(ImageManipulator, 'manipulate').mockReturnValue({ renderAsync: () => new Promise(() => {}) } as ReturnType<typeof ImageManipulator.manipulate>);
  const result = expect(prepareImage('ph://example', 'garment_photo')).rejects.toMatchObject({ code: 'timeout' });
  jest.advanceTimersByTime(25_000);
  await result;
});

it('does not send an unprocessed original containing metadata when encoding fails', async () => {
  jest.spyOn(ImageManipulator, 'manipulate').mockImplementation(() => { throw new Error('invalid image'); });
  await expect(prepareImage('ph://example', 'garment_photo')).rejects.toMatchObject({ code: 'invalid_image' });
});
