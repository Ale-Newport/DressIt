/** At most `max` tasks of the same user at once; the rest wait in arrival order. Other users are not affected. */
export class UserTurns {
  private readonly max: number;
  private readonly users = new Map<string, { active: number; waiting: Array<() => void> }>();
  constructor(max: number) {
    this.max = max;
  }

  async run<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const u = this.users.get(userId) ?? { active: 0, waiting: [] };
    this.users.set(userId, u);
    if (u.active < this.max) u.active++;
    else await new Promise<void>((resolve) => u.waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = u.waiting.shift();
      // The turn passes straight to the next one waiting: `active` stays the same.
      if (next) next();
      else if (--u.active === 0) this.users.delete(userId);
    }
  }
}
