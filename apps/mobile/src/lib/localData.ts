import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';

/** AsyncStorage keys that hold one account's data: unsent forms and onboarding progress. Device settings stay. */
const ACCOUNT_KEY_PREFIXES = ['dressit.search.v1.', 'dressit.draft.v1.', 'dressit.onboarding.v1.'];

/**
 * Files in the app's cache folder that hold the user's photos or data: picked and camera photos,
 * their re-encoded upload copies, cut-outs lifted from them, the data export, images saved for the
 * on-device description.
 */
const CACHE_DIRS = ['ImagePicker', 'ImageManipulator', 'Camera', 'dressit-picked', 'dressit-lift'];
const CACHE_FILE_PREFIXES = ['dressit-export-', 'describe-'];

/** Marks that this installation has started once (AsyncStorage is erased with the app; the Keychain is not). */
const INSTALLED_KEY = 'dressit.installed.v1';

/**
 * Removes what the signed-out account left on the phone: drafts, onboarding progress, cached images
 * (try-on renders, avatar bases, garment photos) and photo files in the cache folder. Never throws.
 */
export async function wipeLocalAccountData(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const mine = keys.filter((k) => ACCOUNT_KEY_PREFIXES.some((p) => k.startsWith(p)));
    if (mine.length) await AsyncStorage.multiRemove(mine);
  } catch {
    // storage unavailable: nothing to remove
  }
  try {
    Image.clearMemoryCache();
    await Image.clearDiskCache();
  } catch {
    // image cache unavailable
  }
  try {
    for (const entry of new Directory(Paths.cache).list()) {
      const name = entry.name;
      const ours = entry instanceof Directory ? CACHE_DIRS.includes(name) : entry instanceof File && CACHE_FILE_PREFIXES.some((p) => name.startsWith(p));
      if (!ours) continue;
      try {
        entry.delete();
      } catch {
        // in use or already gone
      }
    }
  } catch {
    // cache folder unreadable
  }
}

/**
 * iOS keeps the Keychain when the app is deleted, so a reinstalled app would come back signed in to the
 * previous account. On the first start of an installation (AsyncStorage empty) any stored session is
 * forgotten. An update keeps AsyncStorage, so it never signs anyone out.
 */
export async function forgetPreviousInstallSession(hasSession: () => Promise<boolean>, clear: () => Promise<void>): Promise<void> {
  try {
    if (await AsyncStorage.getItem(INSTALLED_KEY)) return;
    const keys = await AsyncStorage.getAllKeys();
    const freshInstall = keys.length === 0;
    if (freshInstall && (await hasSession())) await clear();
    await AsyncStorage.setItem(INSTALLED_KEY, '1');
  } catch {
    // storage unavailable: keep the session rather than guess
  }
}
