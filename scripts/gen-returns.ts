/**
 * Measures what a single standalone building of each product earns a year on its cost, years 3 to 8, long enough to take in one round of machine replacement.
 * Usage: node scripts/gen-returns.ts measure <ids...>   prints one JSON line per product
 * `npm run gen:returns` runs it over the catalog in parallel and rewrites src/data/rivalReturns.ts (scripts/gen-returns.sh).
 */
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { runBot, strategies, shelfStockCost } from '../src/engine/index.ts';
import { isStore } from '../src/data/retail.ts';

for (const id of process.argv.slice(3) as ProductId[]) {
  const capex = RECIPES[id].baseFacilityCapexCents;
  try {
    // A store also needs money for the goods on its shelves, and its return is measured on building plus stock.
    const stock = isStore(id) ? shelfStockCost(id) : 0;
    const r = runBot(id, strategies.standalone(id), 384, { personalCash: capex * 2 + stock, injection: Math.round(capex * 1.3) + stock, spans: 1000 });
    const y = r.yearlyIncome.slice(2, 8).map((x: number) => x / (capex + stock));
    console.log(JSON.stringify({ id, ret: y.reduce((a: number, b: number) => a + b, 0) / y.length, built: r.state.facilities.length }));
  } catch (e) { console.log(JSON.stringify({ id, error: String(e).slice(0, 80) })); }
}
