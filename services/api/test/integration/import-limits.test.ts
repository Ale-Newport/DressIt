import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InlineJobQueue } from '../../src/jobs/queue.ts';
import { multipart, registerUser, setupApp, testImage, type TestApp } from './helpers.ts';

describe('photo import limits (every photo costs AI calls)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await setupApp({ IMPORT_PHOTOS_PER_DAY: '3' });
  });
  afterAll(async () => t.close());

  it('caps the photos one user imports per day, and parallel requests cannot pass the cap together', async () => {
    const u = await registerUser(t);
    const upload = async (r: number) => {
      const m = multipart(await testImage({ r, g: 90, b: 140 }), { kind: 'garment_photo' });
      return (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...m.headers }, payload: m.payload })).json().imageId as string;
    };
    const ids = [await upload(10), await upload(20), await upload(30), await upload(40)];
    const start = (imageIds: string[]) => t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: u.auth, payload: { imageIds, mode: 'single', source: 'camera' } });
    expect((await start(ids.slice(0, 2))).statusCode).toBe(202);
    // Two at once with one photo left: one passes, the other is refused.
    const both = await Promise.all([start([ids[2]!]), start([ids[3]!])]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([202, 429]);
    const refused = both.find((r) => r.statusCode === 429)!.json();
    expect(refused.error).toMatchObject({ code: 'daily_limit', details: { limit: 3 } });
    // Another user has their own allowance.
    const other = await registerUser(t);
    const m = multipart(await testImage({ r: 50, g: 50, b: 50 }), { kind: 'garment_photo' });
    const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...other.auth, ...m.headers }, payload: m.payload })).json().imageId;
    expect((await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: other.auth, payload: { imageIds: [img], mode: 'single', source: 'camera' } })).statusCode).toBe(202);
    await t.queue.drain();
  });
});

describe('inline queue', () => {
  it('runs photo analyses a few at a time', async () => {
    const q = new InlineJobQueue(0);
    let running = 0;
    let peak = 0;
    await q.startWorker(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
    }, 2);
    for (let i = 0; i < 8; i++) await q.enqueueImageAnalysis({ jobId: `j${i}`, userId: 'u' } as never);
    await q.drain();
    expect(peak).toBe(2);
  });
});
