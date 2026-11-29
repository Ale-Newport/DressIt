/**
 * Popular fashion brands in Spain for the "favourite brands" picker, with the domain used to load
 * their logo at runtime (favicon service). The value stored in `favoriteBrands` is the brand name.
 */
export interface BrandDef {
  name: string;
  domain: string;
}

export const BRANDS: readonly BrandDef[] = [
  { name: 'Zara', domain: 'zara.com' },
  { name: 'Mango', domain: 'mango.com' },
  { name: 'Massimo Dutti', domain: 'massimodutti.com' },
  { name: 'H&M', domain: 'hm.com' },
  { name: 'Pull&Bear', domain: 'pullandbear.com' },
  { name: 'Bershka', domain: 'bershka.com' },
  { name: 'Stradivarius', domain: 'stradivarius.com' },
  { name: 'Uniqlo', domain: 'uniqlo.com' },
  { name: 'Primark', domain: 'primark.com' },
  { name: 'Lefties', domain: 'lefties.com' },
  { name: 'Oysho', domain: 'oysho.com' },
  { name: 'COS', domain: 'cos.com' },
  { name: '& Other Stories', domain: 'www.stories.com' },
  { name: 'Arket', domain: 'www.arket.com' },
  { name: 'El Corte Inglés', domain: 'elcorteingles.es' },
  { name: 'Springfield', domain: 'myspringfield.com' },
  { name: 'Cortefiel', domain: 'cortefiel.com' },
  { name: 'Pedro del Hierro', domain: 'pedrodelhierro.com' },
  { name: 'Desigual', domain: 'www.desigual.com' },
  { name: 'Bimba y Lola', domain: 'bimbaylola.com' },
  { name: 'Scalpers', domain: 'scalperscompany.com' },
  { name: 'Sézane', domain: 'sezane.com' },
  { name: "Women'secret", domain: 'womensecret.com' },
  { name: 'Parfois', domain: 'parfois.com' },
  { name: 'Ecoalf', domain: 'ecoalf.com' },
  { name: 'Camper', domain: 'camper.com' },
  { name: 'Nike', domain: 'nike.com' },
  { name: 'Adidas', domain: 'adidas.com' },
  { name: 'New Balance', domain: 'newbalance.com' },
  { name: 'Converse', domain: 'converse.com' },
  { name: 'Vans', domain: 'vans.com' },
  { name: "Levi's", domain: 'levi.com' },
  { name: 'The North Face', domain: 'thenorthface.com' },
  { name: 'Tommy Hilfiger', domain: 'tommy.com' },
  { name: 'Ralph Lauren', domain: 'ralphlauren.com' },
  { name: 'Lacoste', domain: 'lacoste.com' },
  { name: 'Calvin Klein', domain: 'calvinklein.com' },
];

/** Logo URL (128 px favicon). Fetched by expo-image and cached in memory and on disk. */
export function brandLogoUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

/** Case- and accent-insensitive key ("Sézane" = "sezane", "H & M" = "h&m"). */
export function brandKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9&]/g, '');
}

export function findBrand(name: string): BrandDef | undefined {
  const key = brandKey(name);
  return key ? BRANDS.find((b) => brandKey(b.name) === key) : undefined;
}

/** Brands matching a search text (by name, ignoring case and accents). */
export function searchBrands(query: string): readonly BrandDef[] {
  const key = brandKey(query);
  if (!key) return BRANDS;
  return BRANDS.filter((b) => brandKey(b.name).includes(key));
}

/** Toggles a brand in the list, matching names loosely; returns the new list. */
export function toggleBrand(list: readonly string[], name: string): string[] {
  const key = brandKey(name);
  if (!key) return [...list];
  const has = list.some((b) => brandKey(b) === key);
  return has ? list.filter((b) => brandKey(b) !== key) : [...list, findBrand(name)?.name ?? name.trim()];
}

/** Initials for the typographic fallback tile ("Massimo Dutti" → "MD", "Zara" → "Z"). */
export function brandInitials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}& ]/gu, ' ').split(/\s+/).filter((w) => w && w !== '&');
  if (!words.length) return name.slice(0, 2).toUpperCase();
  if (words.length === 1) return words[0]!.slice(0, 1).toUpperCase();
  return (words[0]!.slice(0, 1) + words[1]!.slice(0, 1)).toUpperCase();
}
