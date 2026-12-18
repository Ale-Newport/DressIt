import { load } from 'cheerio';
import { z } from 'zod';
import { safeFetch } from '../../../lib/safe-fetch.ts';
import { parseCsv, mapAwinEnhanced } from './awin.ts';
import { groupVariants, type CatalogSource } from './types.ts';

const feeds = z
  .array(
    z.object({
      retailer: z.string().regex(/^[a-z0-9_]{1,40}$/),
      name: z.string().trim().min(1).max(80),
      website: z.url({ protocol: /^https$/ }),
      url: z.url({ protocol: /^https$/ }),
      images: z.boolean().default(false),
      archiveDays: z.number().int().min(0).max(3650).default(0),
      mode: z.enum(['snapshot', 'delta']).default('delta'),
      grant: z.string().trim().min(1),
    }),
  )
  .refine((rows) => new Set(rows.map((r) => r.retailer)).size === rows.length);
export function merchantFeeds(value?: string) {
  if (!value) return [];
  try {
    return feeds.parse(JSON.parse(value));
  } catch {
    throw new Error('Configuración CATALOG_FEEDS inválida');
  }
}

export function parseMerchant(text: string, images = false) {
  const body = text.trim();
  let records: Record<string, unknown>[];
  if (body.startsWith('<')) {
    if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error('XML no admitido');
    const $ = load(body, { xml: true });
    records = $('item,entry,product')
      .toArray()
      .map((node) => {
        const fields: Record<string, unknown> = {};
        $(node)
          .children()
          .each((_, child) => {
            const key = child.name.replace(/^g:/, '');
            const value = $(child).attr('href') ?? $(child).text().trim();
            if (key === 'additional_image_link') ((fields[key] as string[]) ?? (fields[key] = [] as string[])).push(value);
            else fields[key] = value;
          });
        return fields;
      });
  } else if (/^[\[{]/.test(body)) {
    const data = JSON.parse(body);
    records = Array.isArray(data) ? data : (data.products ?? data.items ?? [data]);
  } else {
    const first = body.split('\n', 1)[0]!;
    const [header, ...rows] = parseCsv(body, first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',');
    records = rows.map((row) => Object.fromEntries(header!.map((k, i) => [k.trim().replace(/^g:/, ''), row[i]])));
  }
  const products = records.map((r) => {
    const p = mapAwinEnhanced({ ...r, id: r.id ?? r.sku, title: r.title ?? r.name, link: r.link ?? r.url, image_link: r.image_link ?? r.image });
    if (!p) throw new Error('Fila incompleta en el catálogo');
    if (!images) p.imageUrls = [];
    return p;
  });
  return groupVariants(products);
}

export function merchantSource(value: string, userAgent: string): CatalogSource {
  const list = merchantFeeds(value);
  return {
    id: 'merchant',
    provider: 'merchant',
    name: 'Feed autorizado',
    docs: ['https://support.google.com/merchants/answer/7052112'],
    env: ['CATALOG_FEEDS'],
    provenance: 'feed',
    missing: () => (list.length ? [] : ['CATALOG_FEEDS']),
    statusFor: (id) =>
      list.some((r) => r.retailer === id) ? { status: 'configured', detail: 'Feed declarado por el comercio' } : { status: 'pending_credentials', detail: 'Requiere acuerdo' },
    jobs: async () =>
      list.map((r) => ({
        sourceId: 'merchant',
        provider: 'merchant',
        network: 'merchant',
        retailerId: r.retailer,
        provenance: 'feed',
        label: 'merchant:' + r.retailer,
        archiveDays: r.archiveDays,
        partial: r.mode === 'delta',
        fetch: async () => {
          const file = await safeFetch(r.url, {
            userAgent,
            timeoutMs: 60000,
            maxBytes: 25_000_000,
            respectRobots: false,
            accept: 'application/json,application/xml,text/csv,text/plain',
            allowedContentTypes: /^(application\/(json|xml|rss\+xml|atom\+xml|octet-stream)|text\/(csv|plain|xml|tab-separated-values))/i,
          });
          return { products: parseMerchant(file.body, r.images), warnings: [] };
        },
      })),
  };
}
