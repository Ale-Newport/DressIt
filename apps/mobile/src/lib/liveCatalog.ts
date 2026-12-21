import { brandSearch, type BrandSource, offerCondition, type OfferCondition } from './shopBrands';

// Stateless, public Shop MCP. Never use DressIt's authenticated API client here.
const version = '2026-07-28';
const context = { address_country: 'ES', currency: 'EUR' };
type RecordValue = Record<string, unknown>;
const object = (v: unknown): RecordValue =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as RecordValue : {};
const rows = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';

export interface Selection { name: string; label: string }
export interface LiveOffer {
  productId: string;
  variantId: string;
  shopId: string;
  seller: string;
  condition: OfferCondition;
  title: string;
  image: string;
  url: string;
  cents: number;
  available: boolean;
  selected: Selection[];
  options: { name: string; values: { label: string; disabled: boolean }[] }[];
}

export const sizeOption = (name: string) => /\b(size|talla|tamaño|taille|taglia|größe|tamanho)\b/i.test(name);

async function call(name: 'search_catalog' | 'get_product', args: RecordValue, signal: AbortSignal) {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort', cancel);
  const timeout = setTimeout(cancel, 12000);
  try {
    const response = await fetch('https://mcp.shop.com/', {
      method: 'POST', credentials: 'omit', signal: request.signal,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: {
          name, arguments: { catalog: { context, ...args } },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientInfo': { name: 'DressIt', version: '0.2.0' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    });
    if (!response.ok) throw new Error('Shop HTTP ' + response.status);
    const rpc = object(await response.json());
    const result = object(rpc.result);
    if (rpc.error || result.isError || !result.structuredContent) throw new Error('Shop unavailable');
    return object(result.structuredContent);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

function merchantHost(url: string) {
  const host = /^https:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/[^\s\\]*)?$/i.exec(url)?.[1]?.toLowerCase();
  return host && !/\.(local|internal|localhost)$/.test(host) ? host : null;
}

function parseOffer(product: RecordValue, variant: RecordValue): LiveOffer | null {
  const seller = object(variant.seller);
  const price = object(variant.price);
  const url = text(variant.url);
  const title = text(variant.title) || text(product.title);
  const image = [...rows(variant.media), ...rows(product.media)]
    .find(m => m.type === 'image' && /^https:\/\/cdn\.shopify\.com\/[^\s\\]+$/.test(text(m.url)));
  if (!title || !image || !merchantHost(url) || merchantHost(url) !== merchantHost(text(seller.url)) ||
      !text(seller.name) || !/^gid:\/\/shopify\/Shop\/\d+$/.test(text(seller.id)) ||
      !text(product.id) || !text(variant.id) || price.currency !== 'EUR' ||
      typeof price.amount !== 'number' || !Number.isSafeInteger(price.amount) || price.amount < 0 ||
      typeof object(variant.availability).available !== 'boolean') return null;

  const selected = rows(variant.options).map(o => ({ name: text(o.name), label: text(o.label) }));
  if (selected.some(o => !o.name || !o.label)) return null;
  const options = rows(product.options).map(o => ({
    name: text(o.name),
    values: rows(o.values).map(v => ({
      label: text(v.label), disabled: v.exists === false || v.available === false,
    })).filter(v => v.label),
  })).filter(o => o.name && o.values.length);
  return {
    productId: text(product.id), variantId: text(variant.id), shopId: text(seller.id),
    condition: offerCondition(text(seller.id), text(seller.name), title, variant.condition),
    seller: text(seller.name), title, image: text(image.url), url, cents: price.amount,
    available: object(variant.availability).available === true, selected, options,
  };
}

export async function searchShop(query: string, shopId: string | undefined, cursor: string | undefined, signal: AbortSignal, source?: BrandSource) {
  const brand = source && brandSearch(query, source);
  const shops = brand?.shops ?? (shopId ? [shopId] : undefined);
  const data = await call('search_catalog', {
    query: brand?.query ?? query, pagination: { limit: 10, cursor }, ...(shops && { filters: { shops } }),
  }, signal);
  if (!Array.isArray(data.products)) throw new Error('Invalid Shop page');
  const offers = rows(data.products).flatMap(p => rows(p.variants).map(v => parseOffer(p, v)))
    .filter((o): o is LiveOffer => !!o?.available && (!shopId || o.shopId === shopId) && (!brand || brand.matches(o)));
  const pagination = object(data.pagination);
  const next = text(pagination.cursor);
  return {
    offers,
    next: pagination.has_next_page && next && next !== cursor ? next : undefined,
    warning: rows(data.messages).some(m => m.type === 'warning'),
  };
}

// A search result only confirms one variant. Never silently accept a substituted
// seller, colour or size if Shop relaxes a filter or suggests another offer.
export async function checkVariant(seed: LiveOffer, selected: Selection[], signal: AbortSignal) {
  const data = await call('get_product', {
    id: seed.productId, selected, filters: { shops: [seed.shopId] },
  }, signal);
  const p = object(data.product);
  const offer = rows(p.variants).map(v => parseOffer(p, v)).find(o =>
    o && o.productId === seed.productId && o.shopId === seed.shopId &&
    merchantHost(seed.url) === merchantHost(o.url) &&
    selected.every(s => o.selected.some(v => v.name === s.name && v.label === s.label)) &&
    (selected.length > 0 || o.variantId === seed.variantId));
  if (!offer) throw new Error('Variant not confirmed');
  return offer;
}
