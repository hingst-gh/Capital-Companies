/**
 * How long a tick takes. Usage: node scripts/bench-tick.ts [ticks] [--people n] [cities ...]
 * Runs a default realm for some weeks to settle it, then times each tick. Naming numbers of cities times a realm of each size
 * as well, with the same twelve or so computer-run companies in larger blocks. With `--people`, that many people play in each realm:
 * a test bot runs each one's company all the while, outside the timing.
 */
import { parseArgs } from 'node:util';
import { strategies } from '../src/engine/bots.ts';
import { companiesOf, humansOf } from '../src/engine/realm.ts';
import { newGame } from '../src/engine/state.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { joinWorld } from '../src/engine/world.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { people: { type: 'string', default: '0' } } });
const ticks = Number(positionals[0] ?? 100), sizes = positionals.slice(1).map(Number), people = Number(values.people), WARM_UP = people ? 60 : 20;
for (const cities of [undefined, ...sizes]) {
  const s = newGame(42, { cities, stockBySales: true });
  for (let i = 2; i <= people; i++) joinWorld(s, { name: `Company ${i}` });
  for (const c of humansOf(s)) c.stockBySales = true; // bots do not set stock targets
  const bot = strategies.manager(true), ms: number[] = [];
  for (let i = 0; i < WARM_UP + ticks; i++) {
    if (people) for (const c of humansOf(s)) bot(c);
    const t = performance.now();
    advanceTick(s);
    if (i >= WARM_UP) ms.push(performance.now() - t);
  }
  ms.sort((a, b) => a - b);
  const sites = companiesOf(s).reduce((a, c) => a + c.facilities.length, 0);
  console.log(`${cities === undefined ? 'default realm' : 'larger realm'}: ${s.cities!.length} cities, ${companiesOf(s).length} companies (${humansOf(s).length} of people), ${sites} building blocks · ${ticks} ticks · mean ${(ms.reduce((a, b) => a + b, 0) / ticks).toFixed(2)} ms, median ${ms[ticks >> 1].toFixed(2)} ms, slowest ${ms[ticks - 1].toFixed(2)} ms`);
}
