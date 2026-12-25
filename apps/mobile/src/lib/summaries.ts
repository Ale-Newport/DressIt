import type { WardrobeStatsDto } from '@dressit/shared';

import { formatMoney } from './format';
import { categoryLabel, colorLabel, styleLabel, subcategoryLabel } from './vocab';

const top = (rows: Array<{ key: string; count: number }>, label: (k: string) => string, n = 3) =>
  [...rows]
    .sort((a, b) => b.count - a.count)
    .slice(0, n)
    .map((r) => `${label(r.key).toLowerCase()} (${r.count})`)
    .join(', ');

/**
 * Plain facts from the wardrobe statistics, in Spanish. They are the ONLY input the on-device
 * model gets for the summary, so it can't mention anything that isn't here.
 */
export function wardrobeFacts(d: WardrobeStatsDto): string {
  const lines = [`Prendas en el armario: ${d.totalGarments}.`];
  if (d.byCategory.length) lines.push(`Por tipo: ${top(d.byCategory, categoryLabel, 4)}.`);
  if (d.byColor.length) lines.push(`Colores más frecuentes: ${top(d.byColor, colorLabel)}.`);
  if (d.byStyle.length) lines.push(`Estilos más frecuentes: ${top(d.byStyle, styleLabel)}.`);
  lines.push(`Conjuntos usados en los últimos 30 días: ${d.outfitsWornLast30Days}.`);
  if (d.neverWorn.length) lines.push(`Prendas sin estrenar: ${d.neverWorn.length} (por ejemplo: ${d.neverWorn.slice(0, 2).map((g) => g.name || subcategoryLabel(g.subcategory)).join(', ')}).`);
  if (d.mostWorn[0]) lines.push(`La prenda más usada: ${d.mostWorn[0].name || subcategoryLabel(d.mostWorn[0].subcategory)} (${d.mostWorn[0].wearCount} usos).`);
  for (const o of d.overRepresented.slice(0, 2)) lines.push(`Repetición: ${o.message}`);
  if (d.duplicateGroups.length) lines.push(`Posibles duplicados: ${d.duplicateGroups.length} grupos.`);
  if (d.avgCostPerWear) lines.push(`Coste medio por uso: ${formatMoney(d.avgCostPerWear)}.`);
  return lines.join('\n');
}

// "Como estilista" made the model open with "Soy estilista." (4 of 5 tries, 2026-12-25); this wording, 0 of 5.
export const WARDROBE_SUMMARY_STYLE =
  'Háblale de tú a la persona, sin presentarte ni saludar. Escribe dos frases: la primera dice qué color y qué estilo dominan en su armario; la segunda le propone estrenar o combinar una prenda concreta de los datos. No uses listas ni cifras que no aparezcan en los datos.';
