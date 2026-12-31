/**
 * Headless progression report. Usage: npm run playtest:reset [-- years]
 * Runs the credit-using manager bot as founders who never reset, or who reset after a year at the cap.
 */
import { K } from '../src/data/constants.ts';
import { isStore } from '../src/data/retail.ts';
import { newGame } from '../src/engine/state.ts';
import { strategies } from '../src/engine/bots.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { complexity, founderNetWorth, normalMachines } from '../src/engine/company.ts';
import { baseCap, founderOf } from '../src/engine/skills.ts';
import type { Spans } from '../src/engine/skills.ts';
import { resetCompany, resetPreview } from '../src/engine/progression.ts';

const years = Number(process.argv[2] ?? 30);
// Optional second argument: try another size for the reset bonus (K.resetConversion) without editing the constants.
if (process.argv[3]) (K as { resetConversion: number }).resetConversion = Number(process.argv[3]);
const usd = (c: number) => '$' + Math.round(c / 100).toLocaleString();
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const three = (o: Spans, d = 2) => `${o.workforce.toFixed(d)}/${o.footprint.toFixed(d)}/${o.vertical.toFixed(d)}`;

function run(name: string, plan: null | { monthsAtCap: number; give: number; weights: Partial<Spans> }): void {
  const s = newGame(1);
  // No stores: the manager bot with a veteran's cash piles into car dealerships and loses it (a store balance matter, not a reset one).
  const bot = strategies.manager(true, (id) => !isStore(id));
  console.log(`\n-- ${name} --`);
  for (let t = 1; t <= years * K.ticksPerYear; t++) {
    bot(s);
    for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
    advanceTick(s);
    const fo = founderOf(s);
    if (plan && fo.run.monthsAtCap >= plan.monthsAtCap) {
      const p = resetPreview(s, plan.give, plan.weights);
      console.log(`  reset ${fo.resets.length + 1} in year ${(t / K.ticksPerYear).toFixed(1)} after ${((t - fo.run.startTick) / K.ticksPerYear).toFixed(1)} years: skill growth ${pct(p.growth)}, speed earned ${pct(p.points)} (spread ${three(p.gained, 3)}), proceeds ${usd(p.proceeds)}, given ${usd(p.given)}, exit tax ${usd(p.tax)}, took home ${usd(p.payout)}`);
      resetCompany(s, { give: plan.give, weights: plan.weights, injection: Math.max(0, s.personal.cash + p.payout - 50_000_00) });
    }
    if (t % (5 * K.ticksPerYear) === 0) {
      const c = complexity(s);
      console.log(`  year ${t / K.ticksPerYear}: net worth ${usd(founderNetWorth(s))}, ${s.facilities.length} buildings, load ${c.total.toFixed(0)} of cap ${c.cap.toFixed(0)} (${pct(c.ratio)}), spans ${three(fo.skills)}, speed ${three(fo.speed)}, even-spread cap ${baseCap(fo.skills).toFixed(1)}`);
    }
  }
  const fo = founderOf(s);
  console.log(`  end: resets ${fo.resets.length}, expertise ${Object.entries(fo.expertise).map(([d, v]) => `${d.split('_')[0].toLowerCase()} ${v!.toFixed(0)}`).join(', ')}`);
}

console.log(`== Founders over ${years} years, bonus conversion ${K.resetConversion} (workforce/footprint/vertical) ==`);
run('Never resets', null);
run('Resets after a year at the cap, keeps all cash, even spread', { monthsAtCap: 12, give: 0, weights: { workforce: 1, footprint: 1, vertical: 1 } });
run('Resets after a year at the cap, gives up 25%, all on footprint', { monthsAtCap: 12, give: 0.25, weights: { footprint: 1 } });
