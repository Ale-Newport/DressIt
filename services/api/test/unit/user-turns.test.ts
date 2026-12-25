import { describe, expect, it } from 'vitest';
import { UserTurns } from '../../src/lib/user-turns.ts';

describe('UserTurns', () => {
  it('runs at most two tasks of a user at once, in order, without holding up anyone else', async () => {
    const turns = new UserTurns(2);
    const started: string[] = [];
    const finish: Record<string, (fail?: boolean) => void> = {};
    const task = (user: string, name: string) =>
      turns.run(user, () => {
        started.push(name);
        return new Promise<string>((resolve, reject) => (finish[name] = (fail) => (fail ? reject(new Error(name)) : resolve(name))));
      });
    const settle = () => new Promise((r) => setImmediate(r));
    const [a1, a2, a3, a4, b1] = [task('a', 'a1'), task('a', 'a2'), task('a', 'a3'), task('a', 'a4'), task('b', 'b1')];
    await settle();
    expect(started).toEqual(['a1', 'a2', 'b1']);
    finish.a2!(true); // a failed one gives its turn too
    await expect(a2).rejects.toThrow('a2');
    await settle();
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3']);
    finish.a1!();
    await settle();
    finish.a3!(), finish.a4!(), finish.b1!();
    expect(await Promise.all([a1, a3, a4, b1])).toEqual(['a1', 'a3', 'a4', 'b1']);
  });
});
