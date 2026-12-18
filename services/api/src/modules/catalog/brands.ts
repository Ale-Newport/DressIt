import { readFileSync } from 'node:fs';

export const brandKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]/gu, '');
export const spain = readFileSync(new URL('../../../data/spain.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((line) => {
    const [name, domain, role] = line.split('\t');
    return { name: name!, domain: domain!, distributor: role === 'distributor' };
  });
const names = new Map(spain.filter((b) => !b.distributor).map((b) => [brandKey(b.name), b.name]));
export function canonicalBrand(value?: string | null) {
  const name = value?.trim().replace(/\s+/g, ' ');
  return name ? (names.get(brandKey(name)) ?? name) : null;
}
