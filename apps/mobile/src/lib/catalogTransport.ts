export type RecordValue = Record<string, unknown>;
export const object = (v: unknown): RecordValue =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as RecordValue : {};
export const rows = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
export const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';

// Catalog requests are anonymous. Never use the authenticated DressIt client.
export async function publicPost(url: string, signal: AbortSignal, init: Pick<RequestInit, 'headers' | 'body'>) {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort', cancel);
  const timeout = setTimeout(cancel, 12000);
  try {
    const response = await fetch(url, { method: 'POST', credentials: 'omit', signal: request.signal, ...init });
    if (!response.ok) throw new Error('Shop HTTP ' + response.status);
    return object(await response.json());
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}
