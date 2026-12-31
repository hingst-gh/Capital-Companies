/**
 * Headless progression report. Usage: npm run playtest:reset [-- realMonths] [conversion]
 * Runs a manager bot that rides its Complexity cap, as founders who never reset or who reset as soon as the bonus
 * is earned. One real month is 120 ticks (2.5 game years).
 */
import { K } from '../src/data/constants.ts';
import { isStore } from '../src/data/retail.ts';
import { newGame } from '../src/engine/state.ts';
import { rideCap, strategies } from '../src/engine/bots.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { complexity, founderNetWorth, normalMachines } from '../src/engine/company.ts';
import { baseCap, founderOf } from '../src/engine/skills.ts';
import type { Spans } from '../src/engine/skills.ts';
import { resetCompany, resetPreview } from '../src/engine/progression.ts';

const MONTH = 120;
// The test founder resets once the company has spent this many weeks at the cap (one real week).
const HOLD = 28;
const months = Number(process.argv[2] ?? 5);
// Optional second argument: try another size for the reset bonus (K.resetConversion) without editing the constants.
if (process.argv[3]) (K as { resetConversion: number }).resetConversion = Number(process.argv[3]);
const usd = (c: number) => '$' + Math.round(c / 100).toLocaleString();
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const mo = (t: number) => (t / MONTH).toFixed(2);
const three = (o: Spans, d = 2) => `${o.workforce.toFixed(d)}/${o.footprint.toFixed(d)}/${o.vertical.toFixed(d)}`;

function run(name: string, plan: null | { give: number; weights: Partial<Spans> }): void {
  const s = newGame(1);
  // No stores: the manager bot with a veteran's cash piles into car dealerships and loses it (a store balance matter, not a reset one).
  const bot = rideCap(strategies.manager(true, (id) => !isStore(id)));
  console.log(`\n-- ${name} --`);
  let reached = false, earned = false;
  for (let t = 1; t <= months * MONTH; t++) {
    bot(s);
    for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
    advanceTick(s);
    const fo = founderOf(s);
    if (!reached && complexity(s).ratio >= K.resetGateRatio) { reached = true; console.log(`  month ${mo(t)}: reached the cap, ${mo(t - fo.run.startTick)} months into this company`); }
    if (fo.run.weeksAtCap >= HOLD && (plan || !earned)) {
      earned = true;
      const p = resetPreview(s, plan?.give ?? 0, plan?.weights ?? {});
      console.log(`  month ${mo(t)}: bonus earned ${mo(t - fo.run.startTick)} months into this company: skill growth ${pct(p.growth)}, speed ${pct(p.points)} (${three(p.gained, 3)}), proceeds ${usd(p.proceeds)}, given ${usd(p.given)}, exit tax ${usd(p.tax)}, home ${usd(p.payout)}${plan ? ' -> RESET ' + (fo.resets.length + 1) : ''}`);
      if (plan) { resetCompany(s, { give: plan.give, weights: plan.weights, injection: Math.max(0, s.personal.cash + p.payout - 50_000_00) }); reached = false; }
    }
    if (t % MONTH === 0) {
      const c = complexity(s);
      console.log(`  month ${t / MONTH}: net worth ${usd(founderNetWorth(s))}, ${s.facilities.length} buildings, load ${c.total.toFixed(1)} of cap ${c.cap.toFixed(1)} (${pct(c.ratio)}), spans ${three(fo.skills)}, speed ${three(fo.speed)}, skills at ${pct(baseCap(fo.skills) / K.cuCap)} of a new founder's`);
    }
  }
}

console.log(`== Founders over ${months} real months, bonus conversion ${K.resetConversion} (workforce/footprint/vertical) ==`);
run('Never resets', null);
run('Resets when the bonus is earned, keeps all cash, even spread', { give: 0, weights: { workforce: 1, footprint: 1, vertical: 1 } });
run('Resets when the bonus is earned, gives up 25%, all on workforce', { give: 0.25, weights: { workforce: 1 } });
