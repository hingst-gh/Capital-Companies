/**
 * How long a tick takes. Usage: node scripts/bench-tick.ts [ticks] [cities ...]
 * Runs a default realm for some weeks to settle it, then times each tick. Naming numbers of cities times a realm of each size
 * as well, with the same twelve or so computer-run companies in larger blocks.
 */
import { newGame } from '../src/engine/state.ts';
import { companiesOf } from '../src/engine/realm.ts';
import { advance, advanceTick } from '../src/engine/tick.ts';

const ticks = Number(process.argv[2] ?? 100), sizes = process.argv.slice(3).map(Number), WARM_UP = 20;
for (const cities of [undefined, ...sizes]) {
  const s = newGame(42, { cities });
  advance(s, WARM_UP);
  const ms: number[] = [];
  for (let i = 0; i < ticks; i++) { const t = performance.now(); advanceTick(s); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  const sites = companiesOf(s).reduce((a, c) => a + c.facilities.length, 0);
  console.log(`${cities === undefined ? 'default realm' : 'larger realm'}: ${s.cities!.length} cities, ${companiesOf(s).length} companies, ${sites} building blocks · ${ticks} ticks · mean ${(ms.reduce((a, b) => a + b, 0) / ticks).toFixed(2)} ms, median ${ms[ticks >> 1].toFixed(2)} ms, slowest ${ms[ticks - 1].toFixed(2)} ms`);
}
