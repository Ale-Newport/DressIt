/**
 * The instruction for the one-pass try-on with FLUX.2 klein (multi-reference editing): image 1 is the
 * person, images 2… the garments. Same text as services/imagegen/mlx/bench_tryon.py (keep both in step:
 * the bench measures this exact prompt).
 */
export const TRYON_PROMPT_VERSION = '2026-11-28.1';

// Where a bottom, dress or coat ends, from the length the detection read: named in the label, because
// klein put full-length jeans on a person in leggings as knee shorts over blue leggings.
const LENGTH_WORDS: Record<string, string> = {
  full: 'full length, down to the ankles',
  ankle: 'ankle length',
  midi: 'midi length, below the knee',
  knee: 'knee length',
  'mid-thigh': 'mid-thigh length',
  'upper-thigh': 'very short, upper-thigh length',
};

/** "light blue denim jeans" + full → "light blue denim jeans (full length, down to the ankles)". */
export function tryonLabel(name: string, length: string | null | undefined, category: string | null | undefined): string {
  const words = length && ['bottom', 'one_piece', 'outerwear', 'swimwear'].includes(category ?? '') ? LENGTH_WORDS[length] : undefined;
  return words ? `${name} (${words})` : name;
}

const FULL_LENGTH_TROUSERS = new Set(['pantalon', 'pantalon_vestir', 'vaquero', 'chino', 'jogger']);
const LONG_COATS = new Set(['abrigo', 'gabardina', 'parka']);

/** Trousers that reach the ankles: by the length the detection read or, without one (quick imports), by their type and name. */
export function reachesAnkles(g: { subcategory: string; name: string; length?: string | null }): boolean {
  if (!FULL_LENGTH_TROUSERS.has(g.subcategory)) return false;
  return g.length && g.length !== 'n/a' ? g.length === 'full' || g.length === 'ankle' : !/\b(shorts?|bermudas?|capris?|cropped|culottes?|three-quarter)\b/i.test(g.name);
}

/**
 * klein sometimes draws long trousers as shorts, or as shorts over trousers, and "is the person wearing the
 * trousers?" is answered yes to both. What to ask instead about a crop of the legs, and the answers of a good
 * render; null when there is nothing to ask (no long trousers, or a coat hides them). On 45 labelled renders
 * it caught 21 of the 22 bad ones (the plain question, 10) and refused none of the 23 good ones. Only for long
 * trousers: about real shorts the second question is often answered wrong.
 */
export function legsCheck(pieces: Array<{ subcategory: string; name: string; length?: string | null }>): { labels: string[]; expected: boolean[] } | null {
  const trousers = pieces.find(reachesAnkles);
  if (!trousers || pieces.some((p) => LONG_COATS.has(p.subcategory))) return null;
  // The server keeps 80 characters of each label.
  return { labels: [`${trousers.name.slice(0, 36).trim()} in one piece from the waist to the ankles`, 'shorts, or a skirt, over other trousers'], expected: [true, false] };
}

export function buildTryonPrompt(labels: string[]): string {
  const pieces = labels.map((label, i) => `the ${label} shown in image ${i + 2}`).join('; ');
  // Each body zone named: klein sometimes kept the person's own leggings instead of the skirt.
  return (
    `The person from image 1 wearing this outfit: ${pieces}. Take off every piece of clothing image 1 shows ` +
    'where a new garment goes (a top replaces their top, a skirt, shorts or trousers replace their trousers, ' +
    'leggings or skirt, shoes replace their shoes) and dress them in exactly these garments; each garment ' +
    'keeps the colours, print, fabric, length, fit and details of its image, worn naturally with realistic ' +
    'folds. Keep the person exactly as in ' +
    'image 1: the same face and facial features, hairstyle and hair colour, skin tone, body shape and ' +
    'proportions, height, pose, expression, camera angle, framing, lighting and background; anyone or ' +
    'anything else in image 1 stays unchanged. No other clothes or accessories than these and those image 1 ' +
    'already shows that the outfit does not replace.'
  );
}
