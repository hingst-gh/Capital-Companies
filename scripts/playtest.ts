/**
 * Headless balance report. Usage: npm run playtest [-- years]
 *  Part 1: every recipe run alone for N years (stand-alone return on build cost).
 *  Part 2: scripted growth strategies from the normal starting capital.
 */
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes, buildCostCents } from '../src/data/balance.ts';
import { runBot, strategies } from '../src/engine/bots.ts';
import type { BotResult } from '../src/engine/bots.ts';
import { isStore } from '../src/data/retail.ts';
import { shelfStockCost } from '../src/engine/economy.ts';

const years = Number(process.argv[2] ?? 10);
const ticks = years * 48;
const usd = (c: number) => '$' + Math.round(c / 100).toLocaleString();
const pct = (x: number) => (x * 100).toFixed(1) + '%';

export function standaloneTable(): { id: ProductId; roic: number; r: BotResult }[] {
  const rows = [];
  for (const id of ALL_PRODUCT_IDS) {
    const capex = buildCostCents(id);
    // A store also needs money for the goods on its shelves. The founder is far under the cap, so the table shows the recipe and not the Complexity penalty.
    const stock = isStore(id) ? shelfStockCost(id) : 0;
    const r = runBot(id, strategies.standalone(id), ticks, { personalCash: capex * 2 + stock, injection: Math.round(capex * 1.3) + stock, spans: 1000 });
    const steady = r.yearlyIncome.slice(1);
    const avg = steady.reduce((a, b) => a + b, 0) / Math.max(1, steady.length);
    rows.push({ id, roic: avg / capex, r });
  }
  return rows;
}

const T = tunedRecipes();
console.log(`\n== Stand-alone recipes, ${years} years (after-tax profit per year / build cost) ==`);
console.log('id   name                              tier  catalog%  tuned%  scale  target   ROIC    util   Q   ask');
const rows = standaloneTable();
for (const { id, roic, r } of rows) {
  const t = T[id];
  const f = r.state.facilities[0];
  console.log(
    `${id.padEnd(4)} ${t.def.name.slice(0, 33).padEnd(33)} ${t.tier}   ${pct(t.catalogShare).padStart(8)} ${pct(t.tunedShare).padStart(7)} ${t.inputScale.toFixed(2).padStart(6)} ${pct(t.targetRoic).padStart(6)} ${pct(roic).padStart(7)} ${pct(f.lastUtil).padStart(7)} ${f.lastQuality.toFixed(0).padStart(3)} ${pct(r.state.policy[id]!.askOffset).padStart(6)}${r.maxOverdraft > 0 ? '  OVERDRAFT ' + usd(r.maxOverdraft) : ''}`,
  );
}
const sorted = [...rows].sort((a, b) => a.roic - b.roic);
console.log(`\nROIC min ${pct(sorted[0].roic)} (${sorted[0].id}), median ${pct(sorted[sorted.length >> 1].roic)}, max ${pct(sorted.at(-1)!.roic)} (${sorted.at(-1)!.id}); negative: ${rows.filter((r) => r.roic < 0).map((r) => r.id).join(' ') || 'none'}`);
for (const tier of ['A', 'B', 'C', 'D', 'E']) {
  const rs = rows.filter((r) => T[r.id].tier === tier).map((r) => r.roic).sort((a, b) => a - b);
  console.log(`  tier ${tier}: n=${rs.length} min ${pct(rs[0])} median ${pct(rs[Math.floor(rs.length / 2)])} max ${pct(rs[rs.length - 1])}`);
}

console.log(`\n== Growth strategies from the default start, ${years} years ==`);
const runs: [string, ReturnType<typeof strategies.standalone>][] = [
  ['Farmer: grain, cash only', strategies.horizontal('F1')],
  ['Farmer: grain, uses credit', strategies.horizontal('F1', true)],
  ['Produce farms, cash only', strategies.horizontal('F5')],
  ['Lumber mills, cash only', strategies.horizontal('R4')],
  ['Cafe chain, cash only', strategies.horizontal('F18')],
  ['Cafe chain, never repairs', strategies.neglect('F18')],
  ['Cafe chain, ignores tax bill', strategies.taxDodger('F18')],
  ['Cafe, one site grown tall', strategies.tall('F18')],
  ['Timber > lumber > furniture', strategies.vertical(['R2', 'R4', 'M21'])],
  ['Cotton > textiles > apparel', strategies.vertical(['F3', 'M12', 'M18'], true)],
  ['Greedy best-ROIC, cash only', strategies.greedy(false)],
  ['Greedy best-ROIC, uses credit', strategies.greedy(true)],
  ['Manager, cash only', strategies.manager(false)],
  ['Manager, uses credit', strategies.manager(true)],
  ['Manager, food and retail only', strategies.manager(true, (id) => id.startsWith('F') || id.startsWith('C'))],
  ['Manager, simple recipes only', strategies.manager(true, (id) => RECIPES[id].baseStudyTicks <= 8)],
];
console.log('strategy                          yr1        yr3        yr5        yr10       CAGR   sites  CU%   maxOD');
for (const [name, strat] of runs) {
  const r = runBot(name, strat, ticks);
  const nw = (y: number) => usd(r.netWorth[Math.min(y, r.netWorth.length - 1)]).padStart(10);
  const mix: Record<string, number> = {};
  for (const f of r.state.facilities) mix[f.recipe] = (mix[f.recipe] ?? 0) + 1;
  console.log(`${name.padEnd(32)} ${nw(1)} ${nw(3)} ${nw(5)} ${nw(10)} ${pct(r.cagr).padStart(7)} ${String(r.facilities).padStart(5)} ${(r.cuRatio * 100).toFixed(0).padStart(4)}% ${usd(r.maxOverdraft).padStart(9)}  ${Object.entries(mix).map(([k, v]) => k + 'x' + v).join(' ')}  maxL${Math.max(0, ...r.state.facilities.map((f) => f.level))}`);
}
