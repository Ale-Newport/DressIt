import { describe, expect, it } from 'vitest';
import { FairLane, InlineJobQueue } from '../../src/jobs/queue.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Runs jobs through a lane, finishing them one by one, and returns the order in which they started. */
async function order(limit: number, jobs: Array<{ id: string; userId: string; background?: boolean }>): Promise<string[]> {
  const lane = new FairLane(limit);
  const started: string[] = [];
  const finish: Array<() => void> = [];
  const all = jobs.map((j) =>
    lane.run(j, async () => {
      started.push(j.id);
      await new Promise<void>((r) => finish.push(r));
    }),
  );
  for (let i = 0; i < jobs.length; i++) {
    await tick();
    finish.shift()!();
  }
  await Promise.all(all);
  return started;
}

describe('jobs of several users at once', () => {
  it('one photo does not wait for the many another user has just imported', async () => {
    const many = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({ id, userId: 'ana' }));
    expect(await order(2, [...many, { id: 'b1', userId: 'bea' }])).toEqual(['a1', 'a2', 'b1', 'a3', 'a4', 'a5']);
    expect(await order(1, [...many.slice(0, 3), { id: 'b1', userId: 'bea' }, { id: 'b2', userId: 'bea' }, { id: 'c1', userId: 'cris' }])).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
  });

  it('what someone is waiting for goes before what is made ahead of time', async () => {
    expect(await order(1, [{ id: 'look 1', userId: 'ana', background: true }, { id: 'look 2', userId: 'bea', background: true }, { id: 'try-on', userId: 'ana' }])).toEqual(['look 1', 'try-on', 'look 2']);
  });

  it('a job that fails gives its place back', async () => {
    const lane = new FairLane(1);
    await expect(lane.run({ userId: 'ana' }, async () => { throw new Error('down'); })).rejects.toThrow('down');
    let ran = false;
    await lane.run({ userId: 'ana' }, async () => { ran = true; });
    expect(ran).toBe(true);
  });

  it('never runs more than the limit, however the jobs arrive', async () => {
    const q = new InlineJobQueue(0);
    let running = 0;
    let most = 0;
    await q.startWorker(async () => {
      most = Math.max(most, ++running);
      await tick();
      running--;
    }, 2);
    for (let i = 0; i < 9; i++) {
      await q.enqueueImageAnalysis({ importJobId: String(i), userId: `u${i % 3}` });
      if (i % 2) await tick();
    }
    await q.drain();
    expect(most).toBe(2);
  });
});
