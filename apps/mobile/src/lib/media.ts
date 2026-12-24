import * as ImagePicker from 'expo-image-picker';
import { type NativeModule, requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type PickResult = { status: 'ok'; uris: string[] } | { status: 'cancelled' } | { status: 'denied'; canAskAgain: boolean };

/**
 * System photo picker (PHPicker on iOS, Android Photo Picker on 13+): the app only
 * receives the photos the user selects, so no library permission is needed.
 */
export async function pickFromLibrary(opts: { multiple?: boolean; limit?: number } = {}): Promise<PickResult> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: !!opts.multiple,
    selectionLimit: opts.multiple ? (opts.limit ?? 50) : 1,
    quality: 1,
    exif: false,
    orderedSelection: true,
  });
  if (res.canceled || !res.assets?.length) return { status: 'cancelled' };
  return { status: 'ok', uris: res.assets.map((a) => a.uri) };
}

type LivePickerEvents = {
  /** `uri` null: the photo could not be read (deleted, or in iCloud without a connection). */
  onPhotoPicked: (e: { id: string; uri: string | null }) => void;
  onPhotoRemoved: (e: { id: string }) => void;
};
declare class LivePicker extends NativeModule<LivePickerEvents> {
  livePicker?: boolean;
  pickPhotos(limit: number, cancelLabel: string, doneLabel: string): Promise<{ confirmed: boolean; ids: string[] }>;
}
const live = Platform.OS === 'ios' ? requireOptionalNativeModule<LivePicker>('DressItIntelligence') : null;

/** Receives the photos while they are being chosen. `confirm` gets the final selection; `cancel`, that there is none. */
export interface PhotoDrafts {
  picked(id: string, uri: string | null): void;
  removed(id: string): void;
  confirm(ids: string[]): void;
  cancel(): void;
}

/** A photo still coming from iCloud when the user confirms is waited for this long. */
const LATE_PHOTO_MS = 3 * 60_000;

/**
 * The system photo picker, reporting each photo as it is tapped (iOS 17+) so work on it starts before the
 * user confirms. Resolves with how many photos were confirmed, or null where the picker cannot do that.
 */
export async function pickLive(drafts: PhotoDrafts, opts: { limit?: number; cancelLabel: string; doneLabel: string }): Promise<number | null> {
  if (!live?.livePicker) return null;
  const waiting = new Set<string>();
  const arrived = new Set<string>();
  let confirmed = false;
  const subs = [
    live.addListener('onPhotoPicked', ({ id, uri }) => {
      arrived.add(id);
      waiting.delete(id);
      drafts.picked(id, uri);
      if (confirmed && !waiting.size) stop();
    }),
    live.addListener('onPhotoRemoved', ({ id }) => {
      arrived.delete(id);
      drafts.removed(id);
    }),
  ];
  const stop = () => subs.splice(0).forEach((s) => s.remove());
  try {
    const res = await live.pickPhotos(opts.limit ?? 50, opts.cancelLabel, opts.doneLabel);
    if (!res.confirmed) {
      stop();
      drafts.cancel();
      return 0;
    }
    confirmed = true;
    res.ids.filter((id) => !arrived.has(id)).forEach((id) => waiting.add(id));
    drafts.confirm(res.ids);
    if (waiting.size) setTimeout(stop, LATE_PHOTO_MS);
    else stop();
    return res.ids.length;
  } catch (e) {
    stop();
    drafts.cancel();
    throw e;
  }
}

/** System camera for a single shot (asks camera permission first). */
export async function takePhoto(): Promise<PickResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { status: 'denied', canAskAgain: perm.canAskAgain };
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false });
  if (res.canceled || !res.assets?.length) return { status: 'cancelled' };
  return { status: 'ok', uris: res.assets.map((a) => a.uri) };
}
