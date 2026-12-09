/** The Supabase session (> 2 KB) is kept in the keychain in chunks that each stay under SecureStore's 2048-byte limit. */
const mockItems = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockItems.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => {
    const bytes = new TextEncoder().encode(v);
    if (bytes.length > 2048) throw new Error(`value of ${k} over 2048 bytes`);
    // The keychain stores UTF-8: a lone surrogate (half an emoji) would come back as U+FFFD.
    mockItems.set(k, new TextDecoder().decode(bytes));
  }),
  deleteItemAsync: jest.fn(async (k: string) => {
    mockItems.delete(k);
  }),
}));

import { createChunkedSecureStore } from '@/api/secureStorage';

let store: ReturnType<typeof createChunkedSecureStore>;
/** A new instance reads the keychain again, like the app after a restart. */
const reopened = () => createChunkedSecureStore();

beforeEach(() => {
  mockItems.clear();
  store = createChunkedSecureStore();
});

const session = JSON.stringify({ access_token: 'x'.repeat(1500), refresh_token: 'r'.repeat(40), user: { user_metadata: { full_name: 'Lucía Núñez 👗' } } }).repeat(3);

describe('chunked secure store', () => {
  it('round-trips a session larger than 2 KB, every stored value under 2048 bytes', async () => {
    await store.setItem('sb.session', session);
    expect(mockItems.size).toBeGreaterThan(2);
    await expect(store.getItem('sb.session')).resolves.toBe(session);
    await expect(reopened().getItem('sb.session')).resolves.toBe(session);
  });

  it('keeps emoji and accents intact across chunk boundaries', async () => {
    const text = `ñ${'👗'.repeat(1000)}`;
    await store.setItem('k', text);
    await expect(reopened().getItem('k')).resolves.toBe(text);
  });

  it('round-trips short and empty values', async () => {
    await store.setItem('k', 'abc');
    await expect(reopened().getItem('k')).resolves.toBe('abc');
    await store.setItem('k', '');
    await expect(reopened().getItem('k')).resolves.toBe('');
  });

  it('returns null for a missing key', async () => {
    await expect(store.getItem('nope')).resolves.toBeNull();
  });

  it('leaves no stale chunks when a long value is replaced by a short one', async () => {
    await store.setItem('k', session);
    await store.setItem('k', 'short');
    expect([...mockItems.keys()].sort()).toEqual(['k', 'k.0']);
    await expect(reopened().getItem('k')).resolves.toBe('short');
  });

  it('removes every chunk', async () => {
    await store.setItem('k', session);
    await store.removeItem('k');
    expect(mockItems.size).toBe(0);
    await expect(store.getItem('k')).resolves.toBeNull();
    await expect(reopened().getItem('k')).resolves.toBeNull();
  });

  it('treats a value with a lost chunk as missing', async () => {
    await store.setItem('k', session);
    mockItems.delete('k.1');
    await expect(reopened().getItem('k')).resolves.toBeNull();
  });
});
