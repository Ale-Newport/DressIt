/**
 * Minimal client for a ComfyUI server's HTTP API (https://github.com/Comfy-Org/ComfyUI), used as an
 * external process: images are uploaded to its input folder, an API-format workflow is queued, the
 * history is polled until the prompt finishes and the output image is downloaded.
 *
 *   POST /upload/image  (multipart: image, type=temp, overwrite)   → { name, subfolder, type }
 *   POST /prompt        { prompt, client_id }                       → { prompt_id, node_errors }
 *   GET  /history/:id   → { [id]: { status: { completed, status_str, messages }, outputs: { node: { images: [...] } } } }
 *   GET  /view?filename&subfolder&type=output → bytes
 *   GET  /system_stats  → health
 *   GET  /queue · POST /queue {delete} · POST /interrupt {prompt_id} → giving up on a prompt (only ours)
 *   POST /free {unload_models, free_memory} → unloading every model
 *
 * Every image it is given or makes is a user's photo or comes from one: inputs go to ComfyUI's temp
 * folder (emptied when it starts) and both inputs and results are blanked once the API has the result,
 * since its HTTP API cannot delete files.
 *
 * ComfyUI is GPL-3.0; DressIt only talks to it over HTTP as a separate program.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export class ComfyError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

type Json = Record<string, unknown>;
export type Workflow = Record<string, { class_type: string; inputs: Json; _meta?: Json }>;

const WORKFLOW_DIR = join(dirname(fileURLToPath(import.meta.url)), 'workflows');

/** Loads `workflows/<name>.json` (ComfyUI "Save (API)" format). */
export function loadWorkflow(name: string): Workflow {
  if (!/^[a-z0-9_-]{1,60}$/i.test(name)) throw new Error(`Nombre de workflow no válido: ${name}`);
  return JSON.parse(readFileSync(join(WORKFLOW_DIR, `${name}.json`), 'utf8')) as Workflow;
}

/**
 * Replaces `{{PLACEHOLDER}}` strings anywhere in the workflow. A value that is exactly a
 * placeholder takes the replacement's type (so `"{{SEED}}"` becomes a number).
 */
export function fillWorkflow(workflow: Workflow, values: Record<string, string | number>): Workflow {
  const missing = new Set<string>();
  const visit = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const whole = /^\{\{([A-Z0-9_]+)\}\}$/.exec(v);
      if (whole) {
        if (!(whole[1]! in values)) missing.add(whole[1]!);
        return values[whole[1]!] ?? v;
      }
      return v.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k: string) => {
        if (!(k in values)) missing.add(k);
        return k in values ? String(values[k]) : m;
      });
    }
    if (Array.isArray(v)) return v.map(visit);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)]));
    return v;
  };
  const out = visit(workflow) as Workflow;
  if (missing.size) throw new Error(`Faltan valores para el workflow: ${[...missing].join(', ')}`);
  return out;
}

/** A prompt that does nothing on the GPU (an 8×8 black image, previewed), used to wait for ComfyUI's worker. */
const BARRIER: Workflow = {
  '1': { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } },
  '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
};

/** A 1×1 transparent PNG, written over a file to blank it. */
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

type ComfyFile = { filename: string; subfolder: string; type: string };

export class ComfyClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  /** Starts the `client_id` of every prompt this client queues, so it can find its own prompts in ComfyUI's queue. */
  private readonly tag: string;
  constructor(baseUrl: string, fetcher: typeof fetch = fetch, tag = 'dressit') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetcher = fetcher;
    this.tag = tag;
  }

  private async call(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetcher(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ComfyError('El generador de imágenes no responde.', true);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new ComfyError(`El generador de imágenes respondió ${res.status}${body ? `: ${body.slice(0, 300)}` : ''}`, res.status >= 500);
    }
    return res;
  }

  async health(): Promise<boolean> {
    try {
      await this.call('/system_stats', undefined, 3000);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Uploads an input image to ComfyUI's temp folder; returns the name to reference from LoadImage nodes
   * (`name [temp]`). Blank it with `discard` once the prompt has run.
   */
  async uploadImage(data: Buffer, filename: string): Promise<string> {
    const json = await this.upload(data, { filename, subfolder: '', type: 'temp' });
    return `${json.subfolder ? `${json.subfolder}/` : ''}${json.name} [temp]`;
  }

  /** Blanks uploaded images, by the names `uploadImage` returned. Best effort. */
  async discard(names: string[]): Promise<void> {
    await Promise.all(
      names.map((n) => {
        const m = /^(?:(.*)\/)?([^/]+) \[temp\]$/.exec(n);
        return m ? this.blank({ filename: m[2]!, subfolder: m[1] ?? '', type: 'temp' }) : undefined;
      }),
    );
  }

  private async upload(data: Buffer, to: ComfyFile): Promise<{ name: string; subfolder?: string }> {
    const fd = new FormData();
    fd.append('image', new Blob([new Uint8Array(data)]), to.filename);
    fd.append('type', to.type);
    if (to.subfolder) fd.append('subfolder', to.subfolder);
    fd.append('overwrite', 'true');
    return (await (await this.call('/upload/image', { method: 'POST', body: fd })).json()) as { name: string; subfolder?: string };
  }

  /** Writes a blank image over a file ComfyUI keeps (its HTTP API cannot delete files). Best effort. */
  private async blank(file: ComfyFile): Promise<void> {
    await this.upload(BLANK_PNG, file).catch(() => undefined);
  }

  /** Queues a workflow, waits for it and returns the first output image (blanked on ComfyUI's disk once downloaded). */
  async run(workflow: Workflow, timeoutMs: number, pollMs = 1000): Promise<Buffer> {
    const clientId = `${this.tag}:${randomUUID()}`;
    const queued = (await (await this.call('/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: clientId }) })).json()) as {
      prompt_id?: string;
      node_errors?: Json;
      error?: unknown;
    };
    if (!queued.prompt_id || (queued.node_errors && Object.keys(queued.node_errors).length)) {
      throw new ComfyError(`Workflow rechazado por el generador: ${JSON.stringify(queued.node_errors ?? queued.error ?? {}).slice(0, 300)}`, false);
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hist = (await (await this.call(`/history/${queued.prompt_id}`)).json()) as Record<string, { status?: { completed?: boolean; status_str?: string; messages?: unknown[] }; outputs?: Record<string, { images?: Array<{ filename: string; subfolder: string; type: string }> }> }>;
      const entry = hist[queued.prompt_id];
      if (entry?.status?.status_str === 'error') throw new ComfyError('El generador de imágenes falló al procesar el workflow.', true);
      if (entry?.status?.completed) {
        const image = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []).find((i) => i.type === 'output') ?? Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? [])[0];
        if (!image) throw new ComfyError('El generador no devolvió ninguna imagen.', false);
        const q = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type });
        const bytes = Buffer.from(await (await this.call(`/view?${q}`, undefined, 60_000)).arrayBuffer());
        await this.blank(image);
        return bytes;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    await this.cancel(queued.prompt_id);
    throw new ComfyError('La generación ha tardado demasiado.', true);
  }

  /**
   * Unloads every model and empties ComfyUI's caches (POST /free), so their memory goes back to the
   * system: on a Mac the GPU shares it with the MLX server. Returns once the memory has really been
   * freed, which takes a while (Qwen-Image-Edit: ~20 s with the MLX server loading at the same time).
   *
   * /free only raises a flag: the worker thread frees memory between prompts, after answering. So two
   * prompts that do nothing on the GPU are run after it, one after the other: the first may already have
   * been taken by the worker before it saw the flag, but the second is queued once the first has ended,
   * so it runs after the memory is freed.
   *
   * It is called when none of this client's prompts is still awaited, so any of them still in ComfyUI's
   * queue was left behind (by a timeout, or by an API restart while ComfyUI worked): those are dropped
   * first, or the memory would only be freed after them.
   */
  async free(timeoutMs = 180_000): Promise<void> {
    await this.dropOwn();
    await this.call('/free', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
    for (let i = 0; i < 2; i++) await this.run(BARRIER, timeoutMs, 250);
  }

  /**
   * Gives up on a prompt: interrupts it only if it is the one executing (`/interrupt` stops whatever
   * runs, possibly someone else's prompt), otherwise removes it from the queue so it does not run
   * later for nothing.
   */
  async cancel(promptId: string): Promise<void> {
    try {
      const q = await this.queue();
      if (q.queue_running?.some((e) => e[1] === promptId)) await this.interrupt(promptId);
      else await this.deleteQueued([promptId]);
    } catch {
      /* best effort */
    }
  }

  /** Drops this client's prompts still queued or running in ComfyUI. */
  private async dropOwn(): Promise<void> {
    const q = await this.queue();
    const mine = (e: unknown[]) => String((e[3] as { client_id?: unknown } | null)?.client_id ?? '').startsWith(`${this.tag}:`);
    const pending = (q.queue_pending ?? []).filter(mine).map((e) => String(e[1]));
    if (pending.length) await this.deleteQueued(pending);
    for (const e of (q.queue_running ?? []).filter(mine)) await this.interrupt(String(e[1]));
  }

  private async queue(): Promise<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }> {
    return (await (await this.call('/queue')).json()) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
  }

  /** Interrupts the prompt only if it is the one running (a bare /interrupt stops whatever runs). */
  private async interrupt(promptId: string): Promise<void> {
    await this.call('/interrupt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt_id: promptId }) });
  }

  private async deleteQueued(promptIds: string[]): Promise<void> {
    await this.call('/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delete: promptIds }) });
  }
}
