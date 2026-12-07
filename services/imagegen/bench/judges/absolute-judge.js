export const meta = {
  name: 'absolute-judge',
  description: 'Absolute rubric judging of studio photos against the original photo, 2 judges per image',
  phases: [{ title: 'Judge', detail: 'per image, independent judges score it on 8 dimensions and say if it is acceptable' }],
}
const DIM = { type: 'number', description: '0-10; -1 if not applicable' }
const SCHEMA = {
  type: 'object',
  properties: {
    colour: DIM, text_logos: DIM, shape: DIM, details: DIM, texture: DIM, pattern: DIM, realism: DIM, presentation: DIM,
    overall: { type: 'number' },
    acceptable: { type: 'boolean', description: 'would the owner accept it as the catalogue photo of this exact garment' },
    inventions: { type: 'array', items: { type: 'string' } },
    losses: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string' },
  },
  required: ['colour', 'text_logos', 'shape', 'details', 'texture', 'pattern', 'realism', 'presentation', 'overall', 'acceptable', 'inventions', 'losses', 'reason'],
}
// args: {items: [{id, original, image}] with absolute paths, judges}
if (!args || !args.items) return { error: 'args.items required: [{id, original, image}]' }
phase('Judge')
const out = await pipeline(args.items, (it) => parallel(Array.from({ length: args.judges || 2 }, (_, j) => () => agent(
  `You judge an AI-made catalogue photo of a real garment against the owner's original home photo. Use the Read tool to view the original ${it.original} and the catalogue photo ${it.image}. ${j === 0 ? 'Judge like a demanding e-commerce photo editor.' : 'Judge like the garment\'s owner: is this exactly MY garment, shown professionally?'}

Score from 0 to 10: colour (the garment's true colour as a person would perceive it in the original, allowing for the room's light), text_logos (-1 if none), shape, details (present, correct, nothing invented), texture, pattern (-1 if none), realism, presentation (professional catalogue shot). Then overall (0-10), acceptable (true/false), inventions, losses and a short reason. Be strict and concrete.`,
  { label: `abs:${it.id}:${j + 1}`, phase: 'Judge', schema: SCHEMA },
).then((r) => (r ? { id: it.id, judge: j + 1, ...r } : null)))))
return { verdicts: out.flat().filter(Boolean) }
