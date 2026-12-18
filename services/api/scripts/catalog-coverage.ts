import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'kysely';
import { createDb } from '../src/db/index.ts';
import { spain, brandKey } from '../src/modules/catalog/brands.ts';
import { RETAILERS } from '../src/modules/retail/registry.ts';
const evidence = new Map(
  (await readFile(new URL('../data/evidence-es.tsv', import.meta.url), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => {
      const [brand, sources] = line.split('\t');
      return [brand!, sources!] as const;
    }),
);
const { db } = createDb(process.env.DATABASE_URL!, 1);
const { rows } = await sql<{ brand: string; source: string; active: number; archived: number; photos: number; dates: string[]; sync: Date }>`
 select coalesce(p.brand,'Sin atribución') brand,p.retailer_id source,count(*) filter(where is_active)::int active,
 count(*) filter(where not is_active)::int archived,
 count(*) filter(where exists(select 1 from product_images i where i.product_id=p.id and i.license='licensed'))::int photos,
 array_agg(distinct p.season order by p.season) filter(where p.season is not null) dates,max(last_seen_at) sync
 from catalog_products p where is_active or archive_until>now() group by 1,2 order by 1,2`.execute(db);
await db.destroy();
const headers = [
  'Nombre',
  'Rol',
  'Dominio candidato',
  'Vía comercial por confirmar',
  'Fuente indexada',
  'Activos',
  'Archivo',
  'Con foto',
  'Fechas documentadas (discontinuas)',
  'Permiso',
  'Última carga UTC',
  'Estado',
  'Evidencia de selección (ver catalogo-universal.md)',
];
const lines: string[][] = [];
function add(name: string, role: string, domain: string, r?: (typeof rows)[number]) {
  const store = RETAILERS.find((s) => brandKey(s.name) === brandKey(name) || s.domains.includes(domain));
  const providers = store?.integrations
    .filter((i) => ['affiliate_feed', 'official_api', 'data_provider'].includes(i.kind))
    .map((i) => i.provider + (i.programId ? ' ' + i.programId : ''));
  const active = r?.active ?? 0;
  lines.push([
    name,
    role,
    domain,
    providers?.join(', ') || 'Acuerdo directo por verificar',
    r?.source ?? '—',
    String(active),
    String(r?.archived ?? 0),
    String(r?.photos ?? 0),
    r?.dates?.join(' | ') || '—',
    r?.source === 'met_archive' ? 'CC0 Met · solo ficha y foto indicada' : r ? 'Según acuerdo de fuente' : 'Pendiente de autorización',
    r?.sync.toISOString() ?? '—',
    r ? (active ? 'Parcial' : 'Parcial · solo archivo') : 'Pendiente',
    evidence.get(name) ?? (r ? 'Atribución de la fuente' : 'Distribuidor candidato'),
  ]);
}
const used = new Set<(typeof rows)[number]>();
for (const b of spain) {
  const hits = rows.filter((r) => !b.distributor && brandKey(r.brand) === brandKey(b.name));
  const role = b.distributor ? 'Distribuidor' : 'Marca prioritaria';
  if (!hits.length) add(b.name, role, b.domain);
  for (const r of hits) {
    used.add(r);
    add(b.name, role, b.domain, r);
  }
}
for (const r of rows) if (!used.has(r)) add(r.brand, 'Otra atribución', '', r);
const escape = (s: string) => '"' + (/^[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
await writeFile(new URL('../../../docs/coverage-es.csv', import.meta.url), '\uFEFF' + [headers, ...lines].map((row) => row.map(escape).join(';')).join('\n') + '\n');
console.log({
  priorities: spain.filter((r) => !r.distributor).length,
  prioritiesWithData: new Set([...used].map((r) => brandKey(r.brand))).size,
  records: rows.reduce((n, r) => n + r.active + r.archived, 0),
  groups: rows.length,
});

const template = await readFile(new URL('./catalog-dashboard.html', import.meta.url), 'utf8');
const html = template.replace('__ROWS__', () => JSON.stringify(lines).replaceAll('<', '\\u003c'));
await writeFile(new URL('../../../docs/catalogo.html', import.meta.url), html);
