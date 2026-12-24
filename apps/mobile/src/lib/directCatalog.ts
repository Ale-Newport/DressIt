import { object, publicPost, rows, text, type RecordValue } from './catalogTransport';
import type { LiveOffer, Selection } from './liveCatalog';
import { pattern, type ShopBrand } from './shopBrands';

// Tokenless Shopify Storefront API. Neither the destination nor seller identity comes from user input.
// `own`: the brand's shop itself (everything in it is the brand's, and new).
const stores = {
  beyond: { host: 'beyondbrands.shop', api: 'beyondbrands.shop', id: '94792384812' },
  orarua: { host: 'orarua.com', api: 'orarua.com', id: '55613030728' },
  secondLife: { host: 'secondlifefashion.de', api: 'second-life-fashion.myshopify.com', id: '9861890084' },
  refurbish: { host: 'refurbish-kleidung.de', api: '92pwnr-de.myshopify.com', id: '107304878419' },
  rewear: { host: 'rewearsh.com', api: 'rewearsh.com', id: '88043585873' },
  base: { host: 'base.net', api: 'deportes-base.myshopify.com', id: '89390874958' },
  stateside: { host: 'stateside.es', api: 'stateside-es.myshopify.com', id: '88153456987' },
  wow: { host: 'wowconcept.com', api: 'wowconcept.myshopify.com', id: '69925929207' },
  bimani: { host: 'bimani.com', api: 'bimani.com', id: '63922798831', own: true },
  eastpak: { host: 'eu.eastpak.com', api: 'eu.eastpak.com', id: '75999117531', own: true },
  kelme: { host: 'kelme.com', api: 'kelme.com', id: '93625909512', own: true },
  kipling: { host: 'eu.kipling.com', api: 'eu.kipling.com', id: '93036871982', own: true },
  levante: { host: 'tienda.levanteud.com', api: 'tienda.levanteud.com', id: '91424325907', own: true },
  merkal: { host: 'merkal.com', api: 'merkal.com', id: '93817274691', own: true },
  motel: { host: 'www.motelrocks.com', api: 'www.motelrocks.com', id: '14443082', own: true },
  napapijri: { host: 'www.napapijri.com', api: 'www.napapijri.com', id: '75062706427', own: true },
  twinset: { host: 'www.twinset.com', api: 'www.twinset.com', id: '95379980572', own: true },
};
export type Merchant = keyof typeof stores;
/** `brand`: which brand to read from a shop that sells several; none for the brand's own shop. */
export type DirectSource = { store: Merchant; brand?: ShopBrand; resale: boolean };
const isOwn = (store: Merchant) => 'own' in stores[store];
/** Own shops are read in Spanish, where they have it: titles, sizes and search follow the language. */
const spoken = (store: Merchant, query: string) => isOwn(store) ? query.replace('country:ES', 'country:ES, language:ES') : query;

const shop = 'shop { id name primaryDomain { host } }';
const fields = 'id vendor title description onlineStoreUrl availableForSale options { name values }';
const variant = 'id availableForSale selectedOptions { name value } price { currencyCode amount }';
// The two-column list only needs thumbnails. Fetch the original for the selected item.
const thumbnail = 'url(transform:{maxWidth:540,maxHeight:810})';
const listing = `${fields} featuredImage { ${thumbnail} }
  variant:selectedOrFirstAvailableVariant { ${variant} image { ${thumbnail} } }`;
const page = 'pageInfo { hasNextPage endCursor }';
const products = `query Browse($query:String!, $after:String) @inContext(country:ES) {
  ${shop}
  products(first:24, after:$after, query:$query, sortKey:CREATED_AT, reverse:true) {
    ${page} nodes { ${listing} }
  }
}`;
// Rewear's product index can return whole pages of sold-out items even for available_for_sale:true.
const search = `query Stock($query:String!, $after:String) @inContext(country:ES) {
  ${shop}
  products:search(first:24, after:$after, query:$query, types:[PRODUCT], productFilters:[{available:true}]) {
    ${page} nodes { ... on Product { ${listing} } }
  }
}`;
const detail = `query Detail($id:ID!, $selected:[SelectedOptionInput!]!) @inContext(country:ES) {
  ${shop}
  product(id:$id) { ${fields} featuredImage { url }
    variant:variantBySelectedOptions(selectedOptions:$selected) { ${variant} image { url } }
  }
}`;

async function request(store: Merchant, query: string, variables: RecordValue, signal: AbortSignal) {
  const { api, id, host } = stores[store];
  const result = await publicPost('https://' + api + '/api/2026-07/graphql.json', signal, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: spoken(store, query), variables }),
  });
  const data = object(result.data);
  const seller = object(data.shop);
  if (result.errors || seller.id !== 'gid://shopify/Shop/' + id || object(seller.primaryDomain).host !== host || !text(seller.name)) {
    throw new Error('Unconfirmed storefront');
  }
  return { data, seller };
}

const categories: Record<string, [string, string]> = {
  camisetas: ['camiseta', 'shirt'], vestidos: ['vestido', 'kleid'], pantalones: ['pantalón', 'hose'],
  zapatillas: ['zapatilla', 'sneaker'], sudaderas: ['sudadera', 'sweatshirt'], abrigos: ['abrigo', 'mantel'],
  camisas: ['camisa', 'hemd'], vaqueros: ['vaquero', 'jeans'], bolsos: ['bolso', 'tasche'],
  'ropa deportiva': ['deportiv', 'sport'],
};

function terms(query: string, { brand, store, resale }: DirectSource) {
  if (!brand) return query.trim();
  const extra = query.replace(pattern(brand), '').trim().toLowerCase();
  const words = extra.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (store === 'rewear') return [brand, ...words].join(' ');
  const german = store === 'secondLife' || store === 'refurbish';
  const field = german ? 'title' : 'vendor';
  const names = brand === 'Pull&Bear' ? [brand, 'Pull & Bear', 'Pull and Bear']
    : !german && brand === 'Adidas' ? [brand, 'Adidas Originals', 'Adidas Performance'] : [brand];
  const alternatives = names.map(name => field + ':"' + name + '"');
  const filter = names.length > 1 ? '(' + alternatives.join(' OR ') + ')' : alternatives[0];
  const category = Object.hasOwn(categories, extra) && categories[extra][german ? 1 : 0];
  return ['available_for_sale:true', filter, ...(german && !resale ? ['"neu mit Etikett"'] : []),
    ...(store === 'orarua' ? ['"Nuevo con etiqueta"'] : []),
    ...(category ? [category + '*'] : words.map(word => '"' + word + '"'))].join(' AND ');
}

function matches(value: string, brand: ShopBrand) {
  return pattern(brand).test(value) && !value.replace(pattern(brand), '').trim();
}

function conditionFor(p: RecordValue, { store, brand, resale }: DirectSource) {
  if (!brand) return isOwn(store) && !resale ? 'new' : undefined;
  const description = text(p.description);
  const vendor = text(p.vendor);
  if (store === 'secondLife') {
    // Match the item's own condition, never a phrase somewhere in an outfit's description.
    const item = /^Marke:\s*(.*?)\s+Zustand:\s*(.+)/i.exec(description);
    if (!item || !matches(item[1], brand) || !pattern(brand).test(text(p.title))) return;
    if (/^neu mit Etikett\s*-\s*Dieser Artikel ist neu, ungetragen und noch mit Original Etikett\b/i.test(item[2])) {
      return resale ? undefined : 'tagged';
    }
    return resale && /^(?:sehr gut|gut|neuwertig|akzeptabel)\b/i.test(item[2]) ? 'used' : undefined;
  }
  if (store === 'beyond') {
    // Retail overstock, priced in USD. Shipping to Spain is not promised.
    return matches(vendor, brand) && !/\b(?:used|pre-owned|second hand)\b/i.test(text(p.title)) ? 'new' : undefined;
  }
  if (store === 'orarua') {
    if (!matches(vendor, brand) || !/Condición:\s*nuev[oa] con etiquetas?\b/i.test(description)) return;
    // Some single-item listings have conflicting measurements and variant labels.
    const size = /Talla:\s*(X{0,3}[SL]|M|\d{1,2})(?=\s|[A-Z][a-z]|$)/.exec(description)?.[1];
    const option = rows(object(p.variant).selectedOptions).find(o => /^(?:Talla|Tamaño)$/i.test(text(o.name)));
    return size && size === text(option?.value) ? 'tagged' : undefined;
  }
  if (store === 'refurbish') return resale && matches(vendor, brand) ? 'used' : undefined;
  if (store === 'rewear') {
    const label = rows(object(p.variant).selectedOptions).find(o => /^brand$/i.test(text(o.name)));
    return matches(text(label?.value), brand) && /\bcondition:\s*new with original tags\b/i.test(description) ? 'tagged' : undefined;
  }
  if (brand === 'Nike' && /^nike$/i.test(vendor) || brand === 'Adidas' && /^adidas(?: originals| performance)?$/i.test(vendor)) return 'new';
}

/** A product page of the shop, in any of its languages (/es-es/products/…). */
const onSite = (url: string, host: string) => url.startsWith(`https://${host}/`) &&
  /^(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/./.test(url.slice(`https://${host}/`.length));

function parse(p: RecordValue, seller: RecordValue, source: DirectSource): LiveOffer | undefined {
  const v = object(p.variant);
  const price = object(v.price);
  const currency = source.store === 'beyond' ? 'USD' : 'EUR';
  const amount = text(price.amount);
  const cents = Math.round(Number(amount) * 100);
  const condition = conditionFor(p, source);
  const url = text(p.onlineStoreUrl);
  const image = text(object(v.image).url) || text(object(p.featuredImage).url);
  const productId = text(p.id);
  const variantId = text(v.id);
  if (!condition || !text(p.title) || !/^gid:\/\/shopify\/Product\/\d+$/.test(productId) ||
      !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId) || typeof v.availableForSale !== 'boolean' ||
      typeof p.availableForSale !== 'boolean' || !onSite(url, stores[source.store].host) ||
      /[\s\\?#]/.test(url) || !/^https:\/\/cdn\.shopify\.com\/[^\s\\]+$/.test(image) ||
      price.currencyCode !== currency || !/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(cents) || cents <= 0) return;
  const selected = rows(v.selectedOptions).map(o => ({ name: text(o.name), label: text(o.value) }));
  if (!selected.length || selected.some(o => !o.name || !o.label)) return;
  const options = rows(p.options).map(o => ({
    name: text(o.name),
    values: Array.isArray(o.values) ? o.values.map(text).filter(Boolean).map(label => ({ label, disabled: false })) : [],
  })).filter(o => o.name && o.values.length && !/^(?:brand$|_)/i.test(o.name) &&
    !(o.name === 'Title' && o.values.length === 1 && o.values[0].label === 'Default Title'));
  const declaredSize = source.store === 'secondLife'
    ? text(p.description).match(/Angegebene Größe:\s*((?:(?:UK|EU|US) )?(?:\d{1,2}|X{0,3}[SL]|M)(?:\/\d{1,2})?)(?=\s|$)/i)?.[1] : undefined;
  return {
    productId, sellerProductId: productId, variantId, shopId: text(seller.id), seller: text(seller.name),
    direct: source, condition, declaredSize, title: text(p.title), cents, currency, image, selected, options,
    url: url + '?variant=' + variantId.split('/').pop(), available: p.availableForSale && v.availableForSale,
  };
}

export async function searchDirect(query: string, source: DirectSource, after: string | undefined, signal: AbortSignal) {
  const { data, seller } = await request(source.store, source.store === 'rewear' || isOwn(source.store) ? search : products,
    { query: terms(query, source), after }, signal);
  const result = object(data.products);
  const info = object(result.pageInfo);
  if (!Array.isArray(result.nodes) || typeof info.hasNextPage !== 'boolean') throw new Error('Invalid storefront page');
  const offers = rows(result.nodes).map(p => parse(p, seller, source)).filter((o): o is LiveOffer => !!o?.available);
  const next = info.hasNextPage ? text(info.endCursor) : undefined;
  return { offers, next: next && next !== after ? next : undefined, warning: info.hasNextPage && (!next || next === after) };
}

export async function checkDirect(seed: LiveOffer, source: DirectSource, selected: Selection[], signal: AbortSignal) {
  const { data, seller } = await request(source.store, detail, {
    id: seed.productId, selected: selected.map(o => ({ name: o.name, value: o.label })),
  }, signal);
  const offer = parse(object(data.product), seller, source);
  if (!offer || offer.productId !== seed.productId || offer.shopId !== seed.shopId || selected.length !== offer.selected.length ||
      !selected.every(s => offer.selected.some(v => v.name === s.name && v.label === s.label))) throw new Error('Variant not confirmed');
  return offer;
}
