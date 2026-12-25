/**
 * What the engine proposes for real days, against rules no outfit should break whatever its score:
 * every occasion and kind of weather, with three wardrobes (a varied one, a formal one and a small one).
 */
import { OCCASIONS } from '@dressit/shared';
import { emptyModel } from '../src/learning.ts';
import { generateOutfits } from '../src/generate.ts';
import { seasonFor } from './season.ts';
import type { DayConditions, EngineContext, EngineGarment, EngineProfile, ScoredOutfit } from '../src/types.ts';
import { garment } from './cases.ts';

const VARIED = [
  'camiseta blanco', 'camiseta negro', 'camiseta blanco rayas', 'camiseta rojo grafico', 'camisa blanco', 'camisa celeste', 'camisa_manga_corta crudo lino', 'polo azul_marino', 'camiseta_tecnica azul',
  'jersey azul_marino lana', 'jersey_grueso gris lana', 'sudadera gris', 'cardigan camel', 'vaquero denim denim', 'vaquero negro denim', 'chino beige', 'pantalon_vestir gris', 'bermuda beige', 'jogger negro',
  'pantalon_deportivo_corto negro', 'falda verde', 'vestido negro', 'vestido rosa floral', 'americana azul_marino', 'gabardina beige', 'abrigo camel', 'plumifero negro', 'cazadora_vaquera celeste', 'chaqueta marron ante',
  'impermeable azul_marino', 'zapatillas blanco', 'zapatillas_lona blanco', 'zapatillas_running gris', 'botas negro', 'zapatos negro', 'mocasines marron', 'sandalias marron', 'bailarinas negro ante',
  'paraguas negro', 'bufanda gris', 'gorro gris', 'gorra negro', 'guantes negro', 'gafas_sol negro', 'cinturon marron', 'corbata azul_marino', 'mochila negro', 'bolso negro', 'reloj plateado',
];
const FORMAL = [
  'camisa blanco', 'camisa celeste', 'camisa blanco rayas', 'blusa crudo seda', 'jersey gris', 'pantalon_vestir gris', 'pantalon_vestir azul_marino', 'pantalon negro', 'falda negro', 'vestido_fiesta verde', 'vestido azul_marino',
  'americana gris cuadros', 'americana azul_marino', 'abrigo negro', 'gabardina beige', 'zapatos negro', 'tacones negro', 'botines negro', 'corbata burdeos', 'joyeria dorado', 'bolso negro', 'paraguas negro', 'bufanda burdeos',
];
const SMALL = ['camiseta blanco', 'camiseta gris', 'sudadera azul_marino', 'camisa blanco', 'vaquero denim denim', 'chino beige', 'pantalon_corto azul_marino', 'plumifero negro', 'cazadora_vaquera denim denim', 'zapatillas blanco', 'botas marron', 'gorra azul'];
export const WARDROBES: Record<string, EngineGarment[]> = { variado: VARIED.map(garment), formal: FORMAL.map(garment), pequeno: SMALL.map(garment) };

const day = (p: Partial<DayConditions>): DayConditions => ({ apparentMin: 12, apparentMax: 19, tempAtStart: 12, tempAtEnd: 18, precipProbMax: 0, precipSum: 0, windMax: 10, humidityAvg: 60, uvMax: 3, rainFromHour: null, ...p });
export const DAYS: Record<string, DayConditions> = {
  helada: day({ apparentMin: -4, apparentMax: 3 }),
  frio: day({ apparentMin: 3, apparentMax: 9 }),
  'frio con lluvia': day({ apparentMin: 5, apparentMax: 10, precipProbMax: 90, precipSum: 12, humidityAvg: 88, rainFromHour: 8 }),
  fresco: day({ apparentMin: 9, apparentMax: 16 }),
  templado: day({ apparentMin: 14, apparentMax: 21, uvMax: 5 }),
  'templado con lluvia': day({ apparentMin: 15, apparentMax: 20, precipProbMax: 80, precipSum: 8, humidityAvg: 85, rainFromHour: 10 }),
  'mañana fria, tarde calida': day({ apparentMin: 8, apparentMax: 23, uvMax: 6 }),
  calor: day({ apparentMin: 20, apparentMax: 29, uvMax: 8 }),
  bochorno: day({ apparentMin: 26, apparentMax: 37, uvMax: 9, humidityAvg: 70 }),
};

export const PLAIN_PROFILE: EngineProfile = { preferredStyles: [], favoriteColors: [], avoidedColors: [], fitPreferences: {}, priorities: { comfort: 0.34, elegance: 0.33, practicality: 0.33 }, learned: emptyModel() };

const has = (o: ScoredOutfit, ...subs: string[]) => o.items.some((i) => subs.includes(i.garment.subcategory));
const slot = (o: ScoredOutfit, s: string) => o.items.find((i) => i.slot === s)?.garment;

/** Rule → whether the outfit breaks it, given what the wardrobe could have offered instead. */
const RULES: Record<string, (o: ScoredOutfit, ctx: EngineContext, w: DayConditions, all: EngineGarment[]) => boolean> = {
  'sin abrigo con frío': (o, _c, w, all) => w.apparentMax <= 10 && !slot(o, 'outer') && all.some((g) => g.layer === 'outer'),
  'pantalón corto o sandalias con fresco': (o, _c, w) => w.apparentMax < 17 && has(o, 'pantalon_corto', 'bermuda', 'sandalias', 'alpargatas'),
  'ropa de invierno con calor': (o, _c, w) => w.apparentMin >= 20 && has(o, 'abrigo', 'plumifero', 'parka', 'jersey_grueso', 'sudadera', 'bufanda', 'guantes', 'gorro', 'botas'),
  'bufanda, gorro o guantes sin frío': (o, _c, w) => w.apparentMin >= 14 && has(o, 'bufanda', 'guantes', 'gorro'),
  'calzado que se estropea con lluvia': (o, _c, w, all) => {
    const f = slot(o, 'footwear');
    return w.precipProbMax >= 70 && !!f && f.rainSensitivity >= 0.8 && all.some((g) => g.layer === 'footwear' && g.rainSensitivity <= 0.5 && Math.abs(g.formality - f.formality) < 30);
  },
  'ante o vaquera como abrigo con lluvia': (o, _c, w, all) => w.precipProbMax >= 70 && !!slot(o, 'outer') && slot(o, 'outer')!.rainSensitivity >= 0.8 && all.some((g) => g.layer === 'outer' && g.waterproof),
  'sin nada para la lluvia': (o, c, w, all) => w.precipProbMax >= 70 && c.indoorShare < 0.9 && !o.items.some((i) => i.slot === 'accessory:umbrella' || (i.slot === 'outer' && i.garment.waterproof)) && all.some((g) => g.accessorySlot === 'umbrella'),
  'paraguas sin lluvia': (o, _c, w) => w.precipProbMax < 20 && has(o, 'paraguas'),
  'gafas de sol con lluvia': (o, _c, w) => w.precipProbMax >= 70 && has(o, 'gafas_sol'),
  'deportivas de correr con ropa de vestir': (o, c) => !c.occasion.sport && has(o, 'zapatillas_running') && has(o, 'camisa', 'pantalon_vestir', 'americana', 'vestido', 'abrigo'),
  'ropa de deporte donde se pide vestir': (o, c) => c.occasion.formality[0] >= 35 && o.items.some((i) => i.garment.sport),
  'informal en una ocasión formal': (o, c, _w, all) => c.occasion.formality[0] >= 60 && has(o, 'camiseta', 'sudadera', 'vaquero', 'bermuda', 'zapatillas', 'zapatillas_lona', 'sandalias') && all.some((g) => g.subcategory === 'camisa') && all.some((g) => g.subcategory === 'pantalon_vestir') && all.some((g) => g.subcategory === 'zapatos'),
  'corbata sin camisa': (o) => has(o, 'corbata') && !has(o, 'camisa'),
  'corbata en un plan informal': (o, c) => has(o, 'corbata') && c.occasion.formality[1] <= 55,
  'gorra o mochila donde se pide vestir': (o, c) => c.occasion.formality[0] >= 55 && has(o, 'gorra', 'mochila', 'gorro'),
  'cinturón con vestido': (o) => has(o, 'cinturon') && !!slot(o, 'one_piece'),
  'complementos de vestir para hacer deporte': (o, c) => !!c.occasion.sport && has(o, 'bolso', 'cinturon', 'corbata', 'reloj', 'joyeria', 'bufanda', 'cazadora_vaquera', 'americana', 'abrigo', 'gabardina'),
  'dos estampados fuertes': (o) => o.items.filter((i) => ['base', 'mid', 'outer', 'bottom', 'one_piece'].includes(i.slot) && ['cuadros', 'floral', 'grafico', 'animal', 'lunares'].includes(i.garment.pattern ?? '')).length >= 2,
  'vaquero con vaquera del mismo tono': (o) => slot(o, 'bottom')?.name === 'vaquero denim denim' && slot(o, 'outer')?.name === 'cazadora_vaquera denim denim',
  'blanco a una boda': (o, c) => c.occasion.id === 'boda' && !!slot(o, 'one_piece') && slot(o, 'one_piece')!.colors[0]!.family === 'blanco',
};

export interface RuleReport {
  outfits: number;
  empty: number;
  broken: Record<string, number>;
  examples: Record<string, string>;
}

export function checkRules(count = 4, days = Object.keys(DAYS)): RuleReport {
  const report: RuleReport = { outfits: 0, empty: 0, broken: {}, examples: {} };
  for (const [wardrobe, all] of Object.entries(WARDROBES)) {
    for (const occasion of OCCASIONS) {
      for (const [name, weather] of Object.entries(DAYS).filter(([d]) => days.includes(d))) {
        const ctx: EngineContext = { date: '2026-11-24', occasion, weather, season: seasonFor(weather), indoorShare: occasion.indoorShare, adjustments: { formality: 0, warmth: 0, elegance: 0 }, mustInclude: [], exclude: new Set(), excludeSubcategories: new Set(), temperatureSensitivity: 0 };
        const { outfits } = generateOutfits(all, ctx, PLAIN_PROFILE, { recentWear: [], rejectedSignatures: new Set() }, { count, seed: 7, explorationRate: 0 });
        if (!outfits.length) report.empty++;
        for (const o of outfits) {
          report.outfits++;
          for (const [rule, breaks] of Object.entries(RULES)) {
            if (!breaks(o, ctx, weather, all)) continue;
            report.broken[rule] = (report.broken[rule] ?? 0) + 1;
            report.examples[rule] ??= `${wardrobe} · ${occasion.id} · ${name}: ${o.items.map((i) => i.garment.name).join(', ')}`;
          }
        }
      }
    }
  }
  return report;
}
