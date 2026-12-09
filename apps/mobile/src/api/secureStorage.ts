import * as SecureStore from 'expo-secure-store';

/**
 * SecureStore refuses (Android) or warns about (iOS) values over 2048 bytes; a Supabase session is bigger.
 * 600 UTF-16 units stay under the limit even when every one takes 3 bytes in UTF-8.
 */
const CHUNK = 600;

function split(value: string): string[] {
  const parts: string[] = [];
  let i = 0;
  do {
    let end = Math.min(i + CHUNK, value.length);
    const last = value.charCodeAt(end - 1);
    // Never cut a surrogate pair (an emoji in a name) in two.
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    parts.push(value.slice(i, end));
    i = end;
  } while (i < value.length);
  return parts;
}

const count = async (key: string) => Number(await SecureStore.getItemAsync(key)) || 0;

/**
 * Keychain / Keystore storage for supabase-js: `<key>` holds the number of chunks and `<key>.<n>` each
 * chunk. Readable after the first unlock, never synced or restored to another device. Values are cached
 * in memory: supabase-js reads the session before every API request.
 */
export function createChunkedSecureStore() {
  const cache = new Map<string, string | null>();
  return {
    async getItem(key: string): Promise<string | null> {
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
      const n = await count(key);
      const parts = n ? await Promise.all(Array.from({ length: n }, (_, i) => SecureStore.getItemAsync(`${key}.${i}`))) : [null];
      const value = parts.every((p) => p !== null) ? parts.join('') : null;
      cache.set(key, value);
      return value;
    },
    async setItem(key: string, value: string): Promise<void> {
      cache.set(key, value);
      const parts = split(value);
      const before = await count(key);
      for (const [i, part] of parts.entries()) {
        await SecureStore.setItemAsync(`${key}.${i}`, part, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
      }
      await SecureStore.setItemAsync(key, String(parts.length), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
      for (let i = parts.length; i < before; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
    },
    async removeItem(key: string): Promise<void> {
      cache.set(key, null);
      const n = await count(key);
      for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
      await SecureStore.deleteItemAsync(key);
    },
  };
}
