/** How good the recommendations are: `pnpm --filter @dressit/stylist-engine quality` (docs/recomendaciones.md). */
import { accuracy, judge } from '../bench/judge.ts';
import { checkRules } from '../bench/wardrobe.ts';

const verdicts = judge();
const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
console.log(`Parejas: ${pct(accuracy(verdicts))} de ${verdicts.length} (ajuste ${pct(accuracy(verdicts.filter((v) => !v.heldOut)))}, reservadas ${pct(accuracy(verdicts.filter((v) => v.heldOut)))})`);
for (const group of new Set(verdicts.map((v) => v.pair.group))) {
  const own = verdicts.filter((v) => v.pair.group === group);
  console.log(`  ${group.padEnd(13)} ${own.filter((v) => v.margin > 0).length}/${own.length}`);
}
for (const v of verdicts.filter((x) => x.margin <= 0).sort((a, b) => a.margin - b.margin)) {
  console.log(`  ✗ ${v.heldOut ? 'R' : 'A'} ${v.margin.toFixed(3)} [${v.pair.group}] ${v.pair.occasion}: ${v.pair.better.join(' + ') || '(nada)'} > ${v.pair.worse.join(' + ') || '(nada)'} — ${v.pair.why}`);
}
const rules = checkRules();
const broken = Object.values(rules.broken).reduce((a, b) => a + b, 0);
console.log(`\nReglas: ${broken} faltas en ${rules.outfits} conjuntos (${rules.empty} días sin ninguno)`);
for (const [rule, n] of Object.entries(rules.broken).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)} ${rule} — ${rules.examples[rule]}`);
