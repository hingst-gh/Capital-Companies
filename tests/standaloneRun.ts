/**
 * Plays one company with one building of each product given on the command line for five years and prints, as one JSON line, what it
 * earned a year on the building's cost in years 2 to 5. tests/engine.test.ts starts several of these side by side, because every run
 * plays a whole realm and thirty-two of them one after another took over four minutes.
 * Usage: node tests/standaloneRun.ts <product ids...>
 */
import type { ProductId } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';
import { buildCostCents, runBot, shelfStockCost, strategies } from '../src/engine/index.ts';

const out: Record<string, number> = {};
for (const id of process.argv.slice(2) as ProductId[]) {
  const capex = buildCostCents(id);
  // A store also needs money for the goods on its shelves.
  const stock = isStore(id) ? shelfStockCost(id) : 0;
  const r = runBot(id, strategies.standalone(id), 240, { personalCash: capex * 2 + stock, injection: Math.round(capex * 1.3) + stock, spans: 1000 });
  out[id] = r.yearlyIncome.slice(1).reduce((x, y) => x + y, 0) / 4 / capex;
}
console.log(JSON.stringify(out));
