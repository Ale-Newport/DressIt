import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef } from 'react';

const PREFIX = 'dressit.draft.v1.';
/** A draft older than this is a different intention, not an interrupted one. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 400;

interface Stored<T> {
  savedAt: number;
  data: T;
}

/**
 * Keeps a form's unsent values on the device, so leaving the app (or the sheet) mid-form and coming
 * back restores them. `values` is what to save (JSON-safe; never passwords); `restore` gets the saved
 * values once, on mount. Call `clear()` after a successful submit. Nothing is saved until the
 * stored draft (if any) has been read, so the empty form never overwrites it.
 */
export function useFormDraft<T extends Record<string, unknown>>(key: string | null, values: T, restore: (saved: Partial<T>) => void) {
  const ready = useRef(false);
  const cleared = useRef(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const json = JSON.stringify(values);

  useEffect(() => {
    ready.current = false;
    cleared.current = false;
    if (!key) return;
    let alive = true;
    AsyncStorage.getItem(PREFIX + key)
      .then((raw) => {
        if (!alive || !raw) return;
        const stored = JSON.parse(raw) as Stored<Partial<T>>;
        if (stored && typeof stored.data === 'object' && Date.now() - stored.savedAt < MAX_AGE_MS) restoreRef.current(stored.data);
        else void AsyncStorage.removeItem(PREFIX + key);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) ready.current = true;
      });
    return () => {
      alive = false;
    };
  }, [key]);

  useEffect(() => {
    if (!key) return;
    const id = setTimeout(() => {
      if (!ready.current || cleared.current) return;
      const stored: Stored<unknown> = { savedAt: Date.now(), data: JSON.parse(json) };
      void AsyncStorage.setItem(PREFIX + key, JSON.stringify(stored)).catch(() => {});
    }, SAVE_DELAY_MS);
    return () => clearTimeout(id);
  }, [key, json]);

  const clear = useCallback(() => {
    cleared.current = true;
    if (key) void AsyncStorage.removeItem(PREFIX + key).catch(() => {});
  }, [key]);

  return { clear };
}
