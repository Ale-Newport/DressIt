import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

/**
 * The photos being added, kept on the phone until they are in the wardrobe: iOS closes a suspended app
 * without warning, and the picker's and camera's files are temporary. Each photo is copied to the app's
 * documents (a clone on APFS: no time, no space) and a small list says how far each one got.
 */
export interface PendingPhoto {
  /** File name inside the folder: the app's own path changes with every update. '' when it could not be copied. */
  file: string;
  /** Tapped in the picker, never confirmed. */
  draft: boolean;
  multi: boolean;
  source: 'camera' | 'gallery';
  /** The server already has the photo. */
  jobId: string | null;
  createdAt: number;
}

const KEY = 'dressit.imports.v1';
const folder = () => new Directory(Paths.document, 'pending-photos');

/** Copies a photo to the folder; '' if it cannot be read (it is still uploaded from where it is). */
export function keepPhoto(id: string, uri: string): string {
  try {
    const dir = folder();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const name = `${id}${/\.\w{2,5}$/.exec(uri)?.[0] ?? '.jpg'}`;
    new File(uri).copySync(new File(dir, name));
    return name;
  } catch {
    return '';
  }
}

/** Where a kept photo is now, or null if it is gone. */
export function keptUri(name: string): string | null {
  if (!name) return null;
  try {
    const file = new File(folder(), name);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

export function dropPhoto(name: string) {
  if (!name) return;
  try {
    new File(folder(), name).delete();
  } catch {
    // already gone
  }
}

/** Removes the photos no longer on the list (the app was closed between copying one and writing it down). */
export function dropOthers(names: string[]) {
  try {
    const dir = folder();
    if (dir.exists) for (const f of dir.list()) if (!names.includes(f.name)) f.delete();
  } catch {
    // folder unreadable
  }
}

let written = '';
/** One write after another: a later list never loses to an earlier one. */
let writing: Promise<unknown> = Promise.resolve();

export function savePending(list: PendingPhoto[]) {
  const json = JSON.stringify(list);
  if (json === written) return;
  written = json;
  writing = writing.then(() => (list.length ? AsyncStorage.setItem(KEY, json) : AsyncStorage.removeItem(KEY))).catch(() => {});
}

export async function loadPending(): Promise<PendingPhoto[]> {
  try {
    await writing;
    const list: unknown = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    return Array.isArray(list) ? (list as PendingPhoto[]) : [];
  } catch {
    return [];
  }
}
