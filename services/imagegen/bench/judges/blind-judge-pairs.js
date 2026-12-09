export const meta = {
  name: 'blind-judge-pairs',
  description: 'Blind rubric judging of A/B studio photos against the original photo, 2 judges per case',
  phases: [{ title: 'Judge', detail: 'per case, independent judges score A and B on 8 dimensions' }],
}

// args: {root: absolute path of bench-data/alta29, dir: a pair folder from alta.py, ids, judges}
const ROOT = args.root
const dir = args.dir
const ids = args.ids
const judges = args.judges || 2

const DIM = { type: 'number', description: '0-10; -1 if not applicable (no text/logo, no pattern)' }
const IMG = {
  type: 'object',
  properties: {
    colour: DIM, text_logos: DIM, shape: DIM, details: DIM, texture: DIM, pattern: DIM, realism: DIM, presentation: DIM,
    overall: { type: 'number', description: '0-10: how acceptable as THE catalogue photo of this exact garment' },
    inventions: { type: 'array', items: { type: 'string' }, description: 'things drawn that the garment does not have' },
    losses: { type: 'array', items: { type: 'string' }, description: 'real features missing or wrong' },
  },
  required: ['colour', 'text_logos', 'shape', 'details', 'texture', 'pattern', 'realism', 'presentation', 'overall', 'inventions', 'losses'],
}
const SCHEMA = {
  type: 'object',
  properties: { A: IMG, B: IMG, winner: { type: 'string', enum: ['A', 'B', 'tie'] }, reason: { type: 'string' } },
  required: ['A', 'B', 'winner', 'reason'],
}

const LENSES = [
  'Judge like a demanding e-commerce photo editor who checks every detail against the original.',
  'Judge like the garment\'s owner: does this look exactly like MY garment (colour, print, logos, cut), shown professionally?',
  'Judge like a fashion merchandiser focused on presentation quality and realism, without forgetting fidelity.',
]

phase('Judge')
const results = await pipeline(ids, (id) => parallel(Array.from({ length: judges }, (_, j) => () => agent(
  `You compare two AI-made catalogue photos (A and B) of the SAME real garment against the owner's original home photo. Use the Read tool to view: the original ${ROOT}/orig/${id}.jpg, image A ${dir}/${id}-A.png and image B ${dir}/${id}-B.png. A and B are shown at the same size on the same grey; you do not know how either was made.

${LENSES[j % LENSES.length]}

Score each of A and B from 0 to 10 on: colour (the garment's true colour as a person would perceive it in the original, allowing for the room's warm or dim light: a white tee in a dim room is still white), text_logos (every letter and logo exactly as on the garment; -1 if it has none), shape (cut, proportions, length, silhouette of THIS garment), details (pockets, closures, collar, cuffs, seams, trims: present, correct, nothing invented), texture (fabric and finish), pattern (prints, stripes, graphics; -1 if none), realism (looks like a real photograph), presentation (professional catalogue shot: neat, symmetric, front-on, unwrinkled, fully visible). Then overall (0-10: how acceptable as the catalogue photo of this exact garment). List inventions and losses for each. Pick a winner or tie. Be strict and concrete; small images may limit what you can verify: say so in the reason rather than guessing.`,
  { label: `judge:${id}:${j + 1}`, phase: 'Judge', schema: SCHEMA },
).then((r) => (r ? { id, judge: j + 1, ...r } : null)))))

return { dir, verdicts: results.flat().filter(Boolean) }
