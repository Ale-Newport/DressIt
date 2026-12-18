import type { CatalogSearchQuery } from '@dressit/shared';

export function parseFashionQuery(input: CatalogSearchQuery, year = new Date().getUTCFullYear()) {
  const q = { ...input };
  const raw = q.q?.trim().slice(0, 100) ?? '';
  let text = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  text = text.replace(/(?:por )?(menos de|hasta|maximo)\s*(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:€|euros?)?/g, (_, mode, amount: string) => {
    q.maxPrice = Math.min(q.maxPrice ?? Infinity, Number(amount.replace(',', '.')) - (mode === 'menos de' ? 0.01 : 0));
    return ' ';
  });
  text = text.replace(/(?:de )?hace (un|dos|tres|\d{1,2}) anos?\b/g, (_, n: string) => 'de ' + String(year - ({ un: 1, dos: 2, tres: 3 }[n] ?? Number(n))));
  if (/\b(descatalogad[ao]s?|antigu[ao]s?|ya no venden)\b/.test(text)) {
    q.scope = 'archive';
    text = text.replace(/\b(descatalogad[ao]s?|antigu[ao]s?|ya no venden)\b/g, ' ');
  }
  text = text.replace(/\b(?:en|de|del|temporada) ((?:19|20)\d{2})\b/g, (_, date: string) => {
    q.season ??= date;
    return ' ';
  });
  text = text
    .replace(/\b(?:jeans?|tejanos?)\b/g, 'vaqueros')
    .replace(/\b(?:sneakers?|deportivas)\b/g, 'zapatillas')
    .replace(/\b(?:hoodie|sudadera con capucha)\b/g, 'sudadera')
    .replace(/\b(?:sueter|pulover)\b/g, 'jersey')
    .replace(/\blevis\b/g, "levi's")
    .replace(/\bpull\s*(?:and|y|&)\s*bear\b/g, 'pull&bear')
    .replace(/\b(?:busca|buscame|quiero|ropa|estilo|parecid[ao]|que tengo en mi armario)\b/g, ' ')
    .trim();
  return { q, text, raw };
}
