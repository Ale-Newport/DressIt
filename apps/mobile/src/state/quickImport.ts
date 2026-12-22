import type { ImportJobDto } from '@dressit/shared';
import { useSyncExternalStore } from 'react';

import { api } from '@/api/client';
import { qk } from '@/api/keys';
import { queryClient } from '@/api/queryClient';
import { intelligenceStatus, liftSubjectPreview } from '@/lib/intelligence';

import { uploadQueue } from './uploadQueue';

/**
 * Quick import, the Alta-style way to add clothes: photos taken or picked go straight into the
 * wardrobe. Each photo is uploaded at once, an import job (one garment per photo) is created, and as
 * soon as the server has recognised the garment it is added automatically; its studio photo keeps
 * being made on the server and replaces the photo when it is ready and checked. Nothing to review or
 * confirm (the garment can be edited or deleted like any other).
 *
 * The wardrobe shows one "processing" tile per photo meanwhile, with an instant on-device cutout
 * (Vision subject lifting, iOS 17+) so the garment is visible from the first second.
 */
export type QuickItemStage = 'uploading' | 'analysing' | 'adding' | 'done' | 'error';

export interface QuickItem {
  localId: string;
  uri: string;
  /** On-device cutout of the photo (transparent PNG), when available. */
  previewUri: string | null;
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
const POLL_MS = 750;
/** Give up waiting for the analysis after this long; the import stays in "Importaciones". */
const ANALYSIS_TIMEOUT_MS = 6 * 60_000;
/** A dropped connection while the garment is added is no failed photo: tried again, a few seconds apart. */
const ADD_ATTEMPTS = 5;

let items: QuickItem[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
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

function startOne(uri: string, opts: { multi?: boolean; source?: 'camera' | 'gallery' }): string {
  const sessionId = uploadQueue.createSession(opts.source ?? 'gallery', opts.multi ? 'multi' : 'single');
  const [localId] = uploadQueue.enqueue(sessionId, [uri], 'garment_photo') as [string];
  items = [{ localId, uri, previewUri: null, multi: !!opts.multi, stage: 'uploading', progress: 0, jobId: null, garmentIds: [], error: null, createdAt: Date.now() }, ...items];
  emit();
  if (intelligenceStatus().subjectLifting) {
    liftSubjectPreview(uri)
      .then((r) => r && patch(localId, { previewUri: r.uri }))
      .catch(() => {});
  }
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
      if (items.find((x) => x.localId === localId)?.stage === 'uploading') {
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

async function follow(jobId: string, localIds: string[]) {
  const started = Date.now();
  let adds = 0;
  for (;;) {
    let job: ImportJobDto;
    try {
      job = await api.get<ImportJobDto>(`/v1/imports/${jobId}`);
      queryClient.setQueryData(qk.imports.job(jobId), job);
    } catch {
      if (Date.now() - started > ANALYSIS_TIMEOUT_MS) break;
      await sleep(POLL_MS * 2);
      continue;
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
      localIds.forEach((id) => patch(id, { stage: 'error', error: job.error ?? 'No hemos podido analizar la foto.' }));
      return;
    }
    if (job.status === 'needs_review' || job.status === 'completed') {
      localIds.forEach((id) => patch(id, { stage: 'adding' }));
      try {
        const res = job.status === 'needs_review' ? await api.post<{ accepted: number; garmentIds: string[] }>(`/v1/imports/${jobId}/accept-all`) : { accepted: 0, garmentIds: [] };
        await queryClient.invalidateQueries({ queryKey: qk.garments.all });
        queryClient.invalidateQueries({ queryKey: qk.imports.all });
        queryClient.invalidateQueries({ queryKey: qk.home });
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
  items = items.filter((i) => !(localIds.includes(i.localId) && i.stage === 'done'));
  emit();
}

export function dismissQuickItem(localId: string) {
  items = items.filter((i) => i.localId !== localId);
  emit();
}

export function retryQuickItem(localId: string) {
  const it = items.find((i) => i.localId === localId);
  if (!it) return;
  dismissQuickItem(localId);
  startOne(it.uri, { multi: it.multi });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => items;

/** Photos being added right now (newest first), for the wardrobe's processing tiles. */
export function useQuickItems(): QuickItem[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
