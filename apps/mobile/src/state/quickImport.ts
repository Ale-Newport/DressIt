import type { ImportJobDto } from '@dressit/shared';
import { useSyncExternalStore } from 'react';

import { api, ApiError } from '@/api/client';
import { qk } from '@/api/keys';
import { queryClient } from '@/api/queryClient';
import { intelligenceStatus, liftSubjectPreview } from '@/lib/intelligence';
import type { PhotoDrafts } from '@/lib/media';

import { dropOthers, dropPhoto, keepPhoto, keptUri, loadPending, savePending } from './pendingPhotos';
import { uploadQueue } from './uploadQueue';

/**
 * Quick import, the Alta-style way to add clothes: photos taken or picked go straight into the
 * wardrobe. Each photo is uploaded at once, an import job (one garment per photo) is created, and as
 * soon as the server has recognised the garment it is added automatically; its studio photo keeps
 * being made on the server and replaces the photo when it is ready and checked. Nothing to review or
 * confirm (the garment can be edited or deleted like any other).
 *
 * The wardrobe shows one "processing" tile per photo meanwhile, with an instant on-device cutout
 * (Vision subject lifting, iOS 17+) so the garment is visible from the first second, then its first
 * studio photo as soon as the server has drawn it.
 *
 * Photos start as soon as they exist: at the shutter with the camera, and when they are tapped in the
 * picker (startPhotoDrafts), before the user confirms the selection.
 *
 * Photos survive the app being closed (pendingPhotos): restoreQuickImports picks each one up where it was.
 */
export type QuickItemStage = 'uploading' | 'analysing' | 'adding' | 'done' | 'error';

export interface QuickItem {
  localId: string;
  uri: string;
  /** Its copy in pendingPhotos, there until the garment is in the wardrobe. */
  file: string;
  source: 'camera' | 'gallery';
  /** On-device cutout of the photo (transparent PNG), when available. */
  previewUri: string | null;
  /** The first studio photo and the garment's name, once the server has them. */
  studio: { uri: string; name: string } | null;
  /** Tapped in the picker, not confirmed yet: being transformed, but not shown nor added. */
  draft: boolean;
  /** The photo shows several garments: kept for a retry. */
  multi: boolean;
  stage: QuickItemStage;
  progress: number;
  jobId: string | null;
  garmentIds: string[];
  error: string | null;
  createdAt: number;
}

/** Short while the garment is being recognised (~6-8 s): the request is tiny and the photo shows sooner. */
const POLL_MS = 500;
/** A photo tapped and untapped at once was a slip: nothing of it leaves the phone. */
const SLIP_MS = 400;
/** Give up waiting for the analysis after this long; the import stays in "Importaciones". */
const ANALYSIS_TIMEOUT_MS = 6 * 60_000;
/** A dropped connection while the garment is added is no failed photo: tried again, a few seconds apart. */
const ADD_ATTEMPTS = 5;

let items: QuickItem[] = [];
/** What the app shows: everything but drafts. */
let shown: QuickItem[] = [];
const listeners = new Set<() => void>();
/** The list on disk has been read: until then it is not written, or photos still to be restored would be lost. */
let restored = false;
const emit = () => {
  shown = items.filter((i) => !i.draft);
  if (restored) savePending(items.filter((i) => i.stage !== 'done').map(({ file, draft, multi, source, jobId, createdAt }) => ({ file, draft, multi, source, jobId, createdAt })));
  listeners.forEach((l) => l());
};
const patch = (localId: string, p: Partial<QuickItem>) => {
  items = items.map((i) => (i.localId === localId ? { ...i, ...p } : i));
  emit();
};

/**
 * Starts uploading `uris` and adding each as a garment (one import job per photo, so every photo shows
 * up as soon as it is ready instead of after the whole batch). `multi`: the photos show several garments
 * (one outfit, a pile on the bed), each added on its own. Returns the local ids of the new tiles.
 */
export function startPhotoImport(uris: string[], opts: { multi?: boolean; source?: 'camera' | 'gallery' } = {}): string[] {
  return uris.map((uri) => startOne(uri, opts));
}

/**
 * The photos of a picker that is still open: each one starts being uploaded and transformed when it is
 * tapped, and waits for the user's confirmation before it is added. One that is untapped, or all of them if
 * the user cancels, are deleted from the server with everything made from them. `onStart` receives the
 * tiles once confirmed; `onUnreadable`, that a confirmed photo could not be read.
 */
export function startPhotoDrafts(opts: { multi?: boolean; onStart?: (tiles: Array<{ localId: string; uri: string }>) => void; onUnreadable?: () => void } = {}): PhotoDrafts {
  type Draft = { uri: string | null; timer?: ReturnType<typeof setTimeout>; localId?: string };
  const drafts = new Map<string, Draft>();
  let final: Set<string> | null = null;
  const begin = (d: Draft, draft: boolean) => {
    clearTimeout(d.timer);
    if (!d.uri) return null;
    if (!d.localId) d.localId = startOne(d.uri, { multi: opts.multi, source: 'gallery', draft });
    else if (!draft) patch(d.localId, { draft: false });
    return { localId: d.localId, uri: d.uri };
  };
  const drop = (id: string) => {
    const d = drafts.get(id);
    clearTimeout(d?.timer);
    if (d?.localId) cancelQuickItem(d.localId);
    drafts.delete(id);
  };
  const start = (d: Draft) => {
    const tile = begin(d, false);
    if (tile) opts.onStart?.([tile]);
    else opts.onUnreadable?.();
  };
  return {
    picked(id, uri) {
      if (drafts.get(id)?.uri) return; // tapped, untapped and tapped again while it was being read
      const d: Draft = { uri };
      drafts.set(id, d);
      if (final) {
        if (final.has(id)) start(d); // it was still coming from iCloud when the user confirmed
      } else if (uri) d.timer = setTimeout(() => begin(d, true), SLIP_MS);
    },
    removed: drop,
    confirm(ids) {
      final = new Set(ids);
      for (const id of [...drafts.keys()]) if (!final.has(id)) drop(id);
      for (const id of ids) {
        const d = drafts.get(id);
        if (d) start(d);
      }
    },
    cancel() {
      final = new Set();
      for (const id of [...drafts.keys()]) drop(id);
    },
  };
}

/** Takes a photo back before it is added: its tile goes, and the server deletes the photo and what it made from it. */
export function cancelQuickItem(localId: string) {
  const it = items.find((i) => i.localId === localId);
  if (!it) return;
  dismissQuickItem(localId);
  // Without a job yet, startOne discards it as soon as the upload under way gives it one.
  if (it.jobId) void discard(it.jobId);
}

async function discard(jobId: string) {
  for (let n = 1; n <= ADD_ATTEMPTS; n++) {
    try {
      await api.del(`/v1/imports/${jobId}`);
      queryClient.invalidateQueries({ queryKey: qk.imports.all });
      return;
    } catch {
      await sleep(POLL_MS * 4 * n);
    }
  }
}

const isThere = (localId: string) => items.some((i) => i.localId === localId);

type StartOptions = { multi?: boolean; source?: 'camera' | 'gallery'; draft?: boolean; file?: string; createdAt?: number };

function startOne(original: string, opts: StartOptions): string {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const file = opts.file ?? keepPhoto(id, original);
  const uri = keptUri(file) ?? original;
  const sessionId = uploadQueue.createSession(opts.source ?? 'gallery', opts.multi ? 'multi' : 'single');
  const [localId] = uploadQueue.enqueue(sessionId, [uri], 'garment_photo') as [string];
  items = [newItem(localId, uri, file, opts), ...items];
  emit();
  cutOut(localId, uri);
  // Upload progress → tile; the job is created as soon as the upload settles.
  const unsubscribe = uploadQueue.subscribe(() => {
    const it = uploadQueue.getState().items.find((x) => x.localId === localId);
    const mine = items.find((x) => x.localId === localId);
    if (!it || !mine || mine.stage !== 'uploading') return;
    if (it.status === 'error') patch(localId, { stage: 'error', error: it.error });
    else if (it.progress !== mine.progress) patch(localId, { progress: it.progress });
  });
  uploadQueue
    .submit(sessionId)
    .then((jobIds) => {
      unsubscribe();
      if (!isThere(localId)) jobIds.forEach((jobId) => void discard(jobId)); // taken back during the upload
      else if (items.find((x) => x.localId === localId)?.stage === 'uploading') {
        patch(localId, { stage: 'analysing', progress: 1, jobId: jobIds[0] ?? null });
        jobIds.forEach((jobId) => follow(jobId, [localId]));
      }
      setTimeout(() => uploadQueue.clearSession(sessionId), 500);
    })
    .catch((err: Error) => {
      unsubscribe();
      if (items.find((x) => x.localId === localId)?.stage === 'uploading') {
        patch(localId, { stage: 'error', error: err.message });
      }
      uploadQueue.clearSession(sessionId);
    });
  return localId;
}

function newItem(localId: string, uri: string, file: string, opts: StartOptions): QuickItem {
  return { localId, uri, file, source: opts.source ?? 'gallery', previewUri: null, studio: null, draft: !!opts.draft, multi: !!opts.multi, stage: 'uploading', progress: 0, jobId: null, garmentIds: [], error: null, createdAt: opts.createdAt ?? Date.now() };
}

function cutOut(localId: string, uri: string) {
  if (!uri || !intelligenceStatus().subjectLifting) return;
  liftSubjectPreview(uri)
    .then((r) => r && patch(localId, { previewUri: r.uri }))
    .catch(() => {});
}

/**
 * Continues the photos the app was adding when it was closed: one the server has is followed to the
 * wardrobe, one that had not left the phone is uploaded, and one the user never confirmed is taken back.
 * Called once the user is signed in.
 */
export async function restoreQuickImports(): Promise<void> {
  if (restored) return;
  const pending = await loadPending();
  if (restored) return;
  restored = true;
  // Oldest first: each one goes on top, as when they were added.
  for (const p of [...pending].sort((a, b) => a.createdAt - b.createdAt)) {
    const uri = keptUri(p.file);
    if (p.draft) {
      if (p.jobId) void discard(p.jobId);
    } else if (p.jobId) {
      const localId = `job_${p.jobId}`;
      items = [{ ...newItem(localId, uri ?? '', p.file, p), stage: 'analysing', progress: 1, jobId: p.jobId }, ...items];
      if (uri) cutOut(localId, uri);
      void follow(p.jobId, [localId]);
    } else if (uri) startOne(uri, p);
  }
  emit();
  dropOthers(items.map((i) => i.file));
}

/** The session ended: nothing of this account's photos stays, in memory or on the phone. */
export function forgetQuickImports() {
  items = [];
  for (const s of uploadQueue.getState().sessions) uploadQueue.clearSession(s.id);
  restored = true;
  emit();
  dropOthers([]);
  restored = false;
}

async function follow(jobId: string, localIds: string[]) {
  const started = Date.now();
  let adds = 0;
  for (;;) {
    if (!localIds.some(isThere)) return; // taken back or dismissed
    let job: ImportJobDto;
    try {
      job = await api.get<ImportJobDto>(`/v1/imports/${jobId}`);
      queryClient.setQueryData(qk.imports.job(jobId), job);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return localIds.forEach(dismissQuickItem); // deleted elsewhere
      if (Date.now() - started > ANALYSIS_TIMEOUT_MS) break;
      await sleep(POLL_MS * 2);
      continue;
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
      localIds.forEach((id) => patch(id, { stage: 'error', error: job.error ?? 'No hemos podido analizar la foto.' }));
      return;
    }
    // The first studio photo, seconds before the garment itself: on the import, then on its garment.
    const drawn = job.preview?.image ?? job.detections[0]?.catalogPhoto?.preview;
    const name = job.preview?.name ?? items.find((i) => i.localId === localIds[0])?.studio?.name;
    if (job.total === 1 && drawn) localIds.forEach((id) => !items.find((i) => i.localId === id)?.studio && patch(id, { studio: { uri: drawn.thumbUrl || drawn.url, name: name ?? '' } }));
    if ((job.status === 'needs_review' || job.status === 'completed') && localIds.some((id) => items.find((i) => i.localId === id)?.draft)) {
      // Everything is ready but the user's confirmation.
      while (localIds.some((id) => items.find((i) => i.localId === id)?.draft)) await sleep(SLIP_MS / 2);
      continue;
    }
    if (job.status === 'needs_review' || job.status === 'completed') {
      localIds.forEach((id) => patch(id, { stage: 'adding' }));
      try {
        const res = job.status === 'needs_review' ? await api.post<{ accepted: number; garmentIds: string[] }>(`/v1/imports/${jobId}/accept-all`) : { accepted: 0, garmentIds: [] };
        await queryClient.invalidateQueries({ queryKey: qk.garments.all });
        queryClient.invalidateQueries({ queryKey: qk.imports.all });
        queryClient.invalidateQueries({ queryKey: qk.home });
        // «Hoy» kept saying there was nothing to wear for ten minutes after the first clothes were added.
        queryClient.invalidateQueries({ queryKey: ['recommendations'] });
        queryClient.invalidateQueries({ queryKey: qk.stats });
        const left = job.detections.filter((d) => d.state === 'pending').length - res.accepted;
        localIds.forEach((id) =>
          patch(id, {
            stage: res.accepted || job.status === 'completed' ? 'done' : 'error',
            garmentIds: res.garmentIds,
            error: res.accepted ? null : left > 0 ? 'Revisa esta foto en Importaciones.' : 'No hemos encontrado ninguna prenda en la foto.',
          }),
        );
      } catch {
        // The job is read again first: if the server did add it, it says so (completed).
        if (++adds < ADD_ATTEMPTS) {
          await sleep(POLL_MS * 2 * adds);
          continue;
        }
        localIds.forEach((id) => patch(id, { stage: 'error', error: 'No se ha podido añadir. Revísala en Importaciones.' }));
      }
      // Finished tiles disappear shortly after: the garment is already in the grid.
      setTimeout(() => dismissDone(localIds), 1200);
      return;
    }
    if (Date.now() - started > ANALYSIS_TIMEOUT_MS) break;
    await sleep(POLL_MS);
  }
  localIds.forEach((id) => patch(id, { stage: 'error', error: 'Está tardando más de lo normal. La verás en Importaciones.' }));
}

function dismissDone(localIds: string[]) {
  items.filter((i) => localIds.includes(i.localId) && i.stage === 'done').forEach((i) => dismissQuickItem(i.localId));
}

export function dismissQuickItem(localId: string) {
  const file = items.find((i) => i.localId === localId)?.file;
  items = items.filter((i) => i.localId !== localId);
  emit();
  if (file) dropPhoto(file);
}

export function retryQuickItem(localId: string) {
  const it = items.find((i) => i.localId === localId);
  if (!it) return;
  items = items.filter((i) => i.localId !== localId);
  startOne(it.uri, { multi: it.multi, source: it.source, file: it.file });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => shown;

/** Photos being added right now (newest first), for the wardrobe's processing tiles. */
export function useQuickItems(): QuickItem[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
