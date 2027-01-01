/**
 * What the economy goes through when every player leaves at once (`npm run operator -- reset players`).
 * Usage: node scripts/reset-jolt.ts [players] [weeks before] [weeks after] [seed] [millions]
 * With `millions`, each player starts with so many more dollars in the company and the skills to run a large one, for a realm in which people weigh more.
 * Test bots play a realm until it is mature. Then one copy of it goes on with its players and another without them, side by side.
 */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import { strategies } from '../src/engine/bots.ts';
import { buyShares, shareBoard } from '../src/engine/brokerage.ts';
import { capacityOf, headcount, normalMachines } from '../src/engine/company.ts';
import { assertSound } from '../src/engine/guard.ts';
import { post } from '../src/engine/ledger.ts';
import { cloneWorld, companiesOf, computersOf, humansOf } from '../src/engine/realm.ts';
import { SPANS } from '../src/engine/skills.ts';
import type { GameState } from '../src/engine/state.ts';
import { advanceTick, packState } from '../src/engine/tick.ts';
import { joinWorld, newWorld } from '../src/engine/world.ts';
import { playersHold, removePlayers } from '../src/server/operator/players.ts';

const [players = 50, before = 150, after = 12, seed = 1, millions = 0] = process.argv.slice(2).map(Number);
const bots = [strategies.manager(true), strategies.manager(false), strategies.greedy(true), strategies.greedy(false)];
/** The bots come from before machines were bought apart from the building, so their buildings are told to fill up. */
const play = (w: GameState): void => humansOf(w).forEach((c, i) => {
  bots[i % bots.length](c);
  for (const f of c.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
});
const w = newWorld(seed);
function enrich(c: GameState): void {
  if (!millions) return;
  const cash = millions * 1_000_000_00;
  post(c.ledger, { cash, paidIn: -cash }, c.cf, 'financing');
  c.personal.cash += cash / 10;
  for (const k of SPANS) c.founder!.skills[k] = c.founder!.run.startSkills[k] = 800;
}
enrich(w);
// People come in over the first year.
for (let t = 0; t < before; t++) {
  const due = Math.min(players, 1 + Math.ceil(((t + 1) * players) / 48));
  while (humansOf(w).length < due) joinWorld(w, { name: `Player ${humansOf(w).length + 1}` }), enrich(humansOf(w).at(-1)!);
  play(w);
  // Some of their own money goes into shares of computer-run companies.
  if (millions && t % 8 === 7) humansOf(w).forEach((c, i) => { const v = shareBoard(c).filter((x) => x.capRoom !== null)[i % 12]; if (v) buyShares(c, v.key, Math.min(v.roomToBuy, Math.floor((c.personal.cash / 4 / v.ask) * 1000))); });
  advanceTick(w);
}
assertSound(w);
const text = JSON.stringify(packState(w));
if (process.env.SAVE_TO) writeFileSync(process.env.SAVE_TO, text); // to try other things on the same world
console.log(`World: ${w.cities!.length} cities, ${companiesOf(w).length} companies, ${humansOf(w).length} of players, week ${w.tick}. Save ${text.length} bytes, packed ${gzipSync(text).length}.`);
console.log(JSON.stringify(playersHold(w), null, 1));

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`, total = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
/** Weekly capacity of computer-run companies, at reference prices. */
const capacity = (s: GameState, of = computersOf(s)): number => total(of.flatMap((c) => c.facilities.map((f) => (capacityOf(f, s.tick + 1) / 1000) * RECIPES[f.recipe].referenceUnitPriceCents)));
const jobs = (of: GameState[]): number => total(of.flatMap((c) => c.facilities.map((f) => headcount(f))));
const ids = ALL_PRODUCT_IDS.filter((id) => w.market.price[id] !== undefined), middle = (xs: number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const at = (s: GameState) => ({
  prices: ids.map((id) => s.market.price[id]!), wages: s.econ!.flatMap((e) => e.wage), capacity: capacity(s), people: total(s.cities!.flatMap((c) => c.people)),
  idle: total(s.econ!.flatMap((e) => e.unemployed)) / total(s.cities!.flatMap((c) => c.people)), pool: s.capital!.pool.cash, failed: Object.keys(s.gone ?? {}).length, land: total(s.cities!.flatMap((c) => Object.values(c.districts!).map((d) => d.price))),
});
console.log(`Players have ${pct(capacity(w, humansOf(w)) / capacity(w, companiesOf(w)))} of all capacity and ${pct(jobs(humansOf(w)) / jobs(companiesOf(w)))} of all jobs at companies.`);
const stays = cloneWorld(w), goes = cloneWorld(w), gone = removePlayers(goes), start = at(w), failedAt = Object.keys(goes.gone ?? {}).length;
assertSound(goes);
console.log(JSON.stringify({ ...gone, companies: gone.companies.length, founders: gone.founders.length }, null, 1));
for (let t = 1; t <= after; t++) {
  play(stays); advanceTick(stays); advanceTick(goes); assertSound(goes);
  const line = (name: string, s: GameState, failed: number): void => {
    const x = at(s), moves = x.prices.map((p, i) => p / start.prices[i] - 1), wages = x.wages.map((n, i) => n / start.wages[i] - 1);
    const far = ids.map((id, i) => ({ id, m: moves[i] })).sort((a, b) => Math.abs(b.m) - Math.abs(a.m)).slice(0, 3).map((y) => `${RECIPES[y.id].name} ${pct(y.m)}`).join(', ');
    console.log(`week +${t} ${name}: prices middle ${pct(middle(moves))}, over 5%: ${moves.filter((m) => Math.abs(m) > 0.05).length}/${ids.length}, furthest ${far} | wages ${pct(Math.min(...wages))}..${pct(Math.max(...wages))} mean ${pct(total(wages) / wages.length)} | computers' capacity ${pct(x.capacity / start.capacity - 1)} | jobless ${pct(x.idle)} (was ${pct(start.idle)}) | people ${pct(x.people / start.people - 1)} | land ${pct(x.land / start.land - 1)} | pool ${pct(x.pool / start.pool - 1)} | failed ${x.failed - failed}`);
  };
  if (t <= 4 || t % 4 === 0) { line('stay', stays, Object.keys(w.gone ?? {}).length); line('gone', goes, failedAt); }
}
