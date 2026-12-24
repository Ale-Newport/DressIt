import type { LiveOffer } from './liveCatalog';

export const shopBrands = ['Zara', 'Bershka', 'Pull&Bear', 'Mango', 'Nike', 'Adidas'] as const;
export type ShopBrand = typeof shopBrands[number];
export type OfferCondition = 'new' | 'tagged' | 'used' | 'unknown';
/** `retail`: a brand with no open shop of its own, sold new by the multi-brand shops below. */
export type BrandSource = { brand: ShopBrand; resale: boolean; retail?: undefined } | { brand: RetailBrand; retail: true };

export function isShopBrand(value?: string): value is ShopBrand {
  return shopBrands.some(brand => value === brand);
}

export function pattern(brand: ShopBrand) {
  return brand === 'Pull&Bear' ? /\bpull\s*(?:&(?:amp;)?|and|y)?\s*bear\b/i : new RegExp('\\b' + brand + '\\b', 'i');
}

export function brandIn(query: string) {
  return shopBrands.find(brand => pattern(brand).test(query));
}

// Public seller IDs from Shop. These are independent sellers, never the brands' own sites.
const vintage = '107304878419'; // Refurbish Kleidung
const usedSellers = new Set([vintage, '90133627257', '5736433', '9861890084']); // momox, Messina Hembry, Second Life Fashion
const sports = ['88153456987', '89390874958', '69925929207']; // Stateside, Base, WOW Concept
const tagged = ['93162373446', '25880985662', '69324996673', '76626854174'];
const gid = (id: string) => 'gid://shopify/Shop/' + id;

export function offerCondition(shopId: string, seller: string, title: string, raw: unknown): OfferCondition {
  const values = Array.isArray(raw) ? raw : [raw];
  const id = shopId.split('/').pop()!;
  if (usedSellers.has(id) || values.some(v => ['secondhand', 'used', 'refurbished', 'preowned'].includes(v)) ||
      /\b(second[ -]?hand|segunda mano|pre[ -]?(owned|loved)|gebraucht|usad[oa])\b/i.test(seller + ' ' + title)) return 'used';
  if (!values.includes('new')) return 'unknown';
  if (/\b(new with tags?|brand new with tags?|bnwt|nwt|nuev[oa] con etiquetas?|neu mit etikett)\b/i.test(title)) return 'tagged';
  // Several resale marketplaces default to "new" even without evidence of condition.
  return tagged.includes(id) ? 'unknown' : 'new';
}

// Established multi-brand shops that ship to Spain: Base, Stateside, WOW Concept, Ulanka, Zacaris, Foot District,
// Kaotiko, Noirfonce, Overkill, SNS and Urban Jungle. Their stock is new; they are not the brands' own sites.
const multibrand = ['89390874958', '88153456987', '69925929207', '66138308872', '70983254050', '92981166458', '63159959727', '9331060', '63155142847', '93990551893', '82476794203'];
/** Brands found new there on 2026-12-24, and how their products are titled. */
export const retailBrands = {
  "ASICS": /asics/i,
  "Birkenstock": /birkenstock/i,
  "Calvin Klein": /calvin klein|\bck\b/i,
  "Carhartt WIP": /carhartt/i,
  "Columbia": /columbia/i,
  "Converse": /converse|chuck (70|taylor)/i,
  "Crocs": /\bcrocs?\b/i,
  "Fila": /\bfila\b/i,
  "Fred Perry": /fred perry/i,
  "Gant": /\bgant\b/i,
  "Hoka": /\bhoka\b/i,
  "Hugo Boss": /\b(hugo|boss)\b/i,
  "Joma": /\bjoma\b/i,
  "Lacoste": /lacoste/i,
  "Lee": /\blee\b/i,
  "Levi's": /\blevi'?s\b/i,
  "Merrell": /merrell/i,
  "Munich": /\bmunich\b/i,
  "On": /\bon (running|cloud)|\bcloud(monster|surfer|nova|tilt|flow|\b)/i,
  "Patagonia": /patagonia/i,
  "Pepe Jeans": /pepe jeans/i,
  "Puma": /\bpuma\b/i,
  "Ralph Lauren": /ralph lauren/i,
  "Salomon": /salomon/i,
  "Superdry": /superdry/i,
  "The North Face": /north face|\btnf\b/i,
  "Timberland": /timberland/i,
  "Tommy Hilfiger": /\btommy\b/i,
  "Under Armour": /under armou?r|\bua\b/i,
  "Veja": /\bveja\b/i,
} as const;
export type RetailBrand = keyof typeof retailBrands;
export const isRetailBrand = (value?: string): value is RetailBrand => !!value && Object.hasOwn(retailBrands, value);

function retailSearch(query: string, brand: RetailBrand) {
  const name = retailBrands[brand];
  return {
    query: [brand, query.replace(name, '').replace(brand, '').trim()].filter(Boolean).join(' '),
    shops: multibrand.map(gid),
    matches: (offer: LiveOffer) => multibrand.some(id => gid(id) === offer.shopId) && name.test(offer.title) && offer.condition === 'new',
  };
}

export function brandSearch(query: string, source: BrandSource) {
  if (source.retail) return retailSearch(query, source.brand);
  const { brand, resale } = source;
  const needTags = !resale && brand !== 'Nike' && brand !== 'Adidas';
  const sellers = resale ? [vintage] : needTags ? tagged : sports;
  const terms = query.replace(pattern(brand), '').trim();
  return {
    query: [needTags ? 'New with tags' : '', brand, terms].filter(Boolean).join(' '),
    shops: sellers.map(gid),
    matches: (offer: LiveOffer) => sellers.some(id => gid(id) === offer.shopId) &&
      pattern(brand).test(offer.title) &&
      (resale ? offer.condition === 'used' : offer.condition === 'tagged' || (!needTags && offer.condition === 'new')),
  };
}

export function sortedOffers(offers: LiveOffer[], newOnly: boolean) {
  const rank = { new: 0, tagged: 0, used: 1, unknown: 2 };
  // Shop and Storefront can suggest different sizes of the same seller product.
  const seen = new Set<string>();
  return offers
    .filter(o => !newOnly || rank[o.condition] === 0)
    .sort((a, b) => rank[a.condition] - rank[b.condition])
    .filter(o => {
      const key = o.sellerProductId ? o.shopId + '/' + o.sellerProductId : o.variantId;
      if (seen.has(key) || seen.has(o.variantId)) return false;
      seen.add(key);
      seen.add(o.variantId);
      return true;
    });
}

// Some one-off listings put the size in their title and have no selectable variants.
// Preserve the seller's units and never generate a size selector from free text.
export function sizeInTitle(offer: LiveOffer) {
  if (offer.condition !== 'tagged') return undefined;
  const title = offer.title;
  return title.match(/\b(?:UK|EU|US) (?:\d{1,2}|X{0,3}[SL]|M)\b/i)?.[0]
    ?? title.match(/\b(?:size|talla) (\d{1,2}(?:-\d{1,2})?|small|medium|large|X{0,3}[SL]|M)\b/i)?.[1]
    ?? title.match(/\b(X{0,3}[SL]|M)$/)?.[1];
}
