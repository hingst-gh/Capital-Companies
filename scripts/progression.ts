/**
 * Headless progression report: one founder, one reset policy.
 * Usage: npm run playtest:reset -- [policy] [realMonths] [span]
 *   policy: never (default), hold (reset after a real week at the cap), or a number of ticks between resets
 *   span:   the founder's starting level in every management span (10 is a new founder); cash is the restart allowance
 * Environment: TARGET (share of the cap to run at, for example 0.7 or 1.25), LOAD (three-tier load set, for example 8,3,0.75), WAIT (ticks the realm runs before the founder joins), CASH (dollars) overrides the starting money, STORES=0 bars stores, PAD=0 never takes on extra crew to
 * hold the cap, SPREAD (most buildings of one product, so that the founder does not flood one market), EXECS (seats to raise, for example COO,CHRO,CPO) with EXECPART (raise one when its fee is at most this part of the cash, 0.1) and EXECWHEN=cap (only while the load is near the cap, and only the one whose span carries most of it) and EXECKEEP (dollars that stay in cash after the fee, to build into the new room), EXECMAX (no seat goes higher), EXECSET (JSON laid over the executives' numbers, to try others), SEED picks the realm. One real month is 120 ticks (2.5 game years).
 */
import { K } from '../src/data/constants.ts';
import { isStore } from '../src/data/retail.ts';
import { newGame } from '../src/engine/state.ts';
import { rideCap, strategies } from '../src/engine/bots.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { complexity, founderNetWorth, normalMachines } from '../src/engine/company.ts';
import { baseCap, founderOf } from '../src/engine/skills.ts';
import { execLevel, execPayroll, hiringFee, setExecLevel } from '../src/engine/executives.ts';
import { EXEC, type ExecRole } from '../src/data/executives.ts';
import { resetCompany, resetPreview, restartAllowance } from '../src/engine/progression.ts';
const env = process.env;
const every = process.argv[2] ?? 'never', T = Math.round(Number(process.argv[3] ?? 5) * 120), span = Number(process.argv[4] ?? K.skillStart), hold = 28;
// LOAD=type,specialization,product tries a three-tier load set in place of today's charge per kind and per product.
if (env.LOAD) {
  const [type, spec, product] = env.LOAD.split(',').map(Number);
  Object.assign(K, { cuPerExtraBuildingType: type, cuPerExtraSpecialization: spec, cuPerExtraProduct: product });
}
if (env.EXECSET) Object.assign(EXEC, JSON.parse(env.EXECSET));
const stores = env.STORES !== '0', quiet = false;
const even = { workforce: span, footprint: span, vertical: span };
const cash = env.CASH ? Number(env.CASH) * 100 : restartAllowance(even);
const s = newGame(Number(env.SEED ?? 1), { personalCash: cash, injection: cash - 60_000_00, spans: span, stockBySales: true });
const spread = Number(env.SPREAD ?? 99);
const inner = strategies.founder((id) => (stores || !isStore(id)) && s.facilities.filter((f) => f.recipe === id).length < spread);
const plain = env.PAD === '0' ? inner : rideCap(inner, false);
// TARGET: the share of the cap the founder aims to run at (1 is the edge; 0.7 coasts, 1.25 runs well over it).
const target = Number(env.TARGET ?? 1);
const bot = (x: typeof s) => { const cap = K.cuCap; K.cuCap = cap * target; try { plain(x); } finally { K.cuCap = cap; } };
const seats = (env.EXECS ?? '').split(',').filter(Boolean) as ExecRole[], execPart = Number(env.EXECPART ?? 0.1), execKeep = Number(env.EXECKEEP ?? 0) * 100, execMax = Number(env.EXECMAX ?? 99);
let fees = 0, pay = 0;
/** Who may be raised now. A careful founder raises a chief only when the company has run out of room, and the one that gives the most. */
const wanted = (x: typeof s): readonly ExecRole[] => {
  if (env.EXECWHEN !== 'cap') return seats;
  const c = complexity(x), of: Partial<Record<ExecRole, number>> = { COO: c.parts.footprint, CHRO: c.parts.workforce, CPO: c.parts.vertical };
  return c.ratio < 0.9 ? [] : [...seats].sort((a, b) => (of[b] ?? 0) * EXEC.liftKeep ** execLevel(x, b) / hiringFee(execLevel(x, b) + 1) - (of[a] ?? 0) * EXEC.liftKeep ** execLevel(x, a) / hiringFee(execLevel(x, a) + 1)).slice(0, 1);
};
const usd = (c: number) => '$' + Math.round(c / 100000).toLocaleString() + 'k';
const mo = (t: number) => (t / 120).toFixed(2);
let reached = -1, runStart = 0, fails = 0; const log: string[] = [];
const cap0 = baseCap(s.founder!.skills);
// WAIT: the realm runs this many ticks before the founder joins (336 is seven game years).
const wait = Number(env.WAIT ?? 0);
for (let i = 0; i < wait; i++) advanceTick(s);
if (wait) console.log(`joined a realm ${wait} ticks old with net worth ${usd(founderNetWorth(s))}`);
for (let t = 1; t <= T; t++) {
  bot(s);
  for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
  for (const role of wanted(s)) {
    const fee = hiringFee(execLevel(s, role) + 1);
    if (execLevel(s, role) < execMax && fee <= Math.min(execPart * s.ledger.cash, s.ledger.cash - execKeep) && !setExecLevel(s, role, execLevel(s, role) + 1)) fees += fee;
  }
  pay += execPayroll(s);
  const n = founderOf(s).resets.length;
  advanceTick(s);
  const fo = founderOf(s);
  if (fo.resets.length > n) { fails++; log.push(`  ${mo(t)}: FORCED wind-up`); reached = -1; runStart = t; continue; }
  const c = complexity(s);
  if (reached < 0 && c.ownRatio >= 0.95) { reached = t; log.push(`  ${mo(t)}: at the cap ${mo(t - runStart)} months into company ${n + 1}, ${s.facilities.length} buildings (${[...new Set(s.facilities.map((f) => f.recipe))].join(' ')}), net worth ${usd(founderNetWorth(s))}`); }
  const due = every === 'never' ? false : every === 'hold' ? fo.run.weeksAtCap >= hold : t - runStart >= Number(every);
  if (due) {
    const p = resetPreview(s);
    log.push(`  ${mo(t)}: reset ${n + 1} after ${mo(t - runStart)} months: growth ${(p.growth * 100).toFixed(1)}%, proceeds ${usd(p.proceeds)} of net worth ${usd(founderNetWorth(s))}, tax ${usd(p.tax)}`);
    resetCompany(s, { injection: Math.max(0, s.personal.cash + p.payout - 60_000_00) });
    reached = -1; runStart = t;
  }
  if (!quiet && t % 60 === 0) log.push(`  ${mo(t)}: net worth ${usd(founderNetWorth(s))}, cash ${usd(s.ledger.cash)}, load ${(c.ratio * 100).toFixed(0)}% of cap ${c.cap.toFixed(1)}${seats.length ? ` (${(c.ownRatio * 100).toFixed(0)}% of own ${c.ownCap.toFixed(1)}), levels ${seats.map((r) => execLevel(s, r)).join('/')} at ${usd(execPayroll(s) * 48)} a year` : ''}, skills ${(baseCap(fo.skills) / cap0 * 100).toFixed(1)}%, ${s.facilities.map((f) => `${f.recipe}L${f.level}`).join(' ')}`);
}
const fo = founderOf(s), last = complexity(s), close = resetPreview(s);
console.log(`span ${span} cash ${usd(cash)} policy ${every}${every === 'hold' ? hold : ''} stores ${stores}: skills ${(baseCap(fo.skills) / cap0 * 100).toFixed(1)}% of start, speed x${((fo.speed.workforce + fo.speed.footprint + fo.speed.vertical) / 3).toFixed(3)}, resets ${fo.resets.length} (forced ${fails}), net worth ${usd(founderNetWorth(s))}`);
console.log(`at the end: own cap ${last.ownCap.toFixed(1)}, with executives ${last.cap.toFixed(1)}, kept after closing today ${usd(s.personal.cash + close.payout)} (exit tax ${usd(close.tax)})${seats.length ? `, levels ${seats.map((r) => execLevel(s, r)).join('/')}, fees ${usd(fees)}, pay ${usd(pay)}` : ''}`);
console.log(log.join('\n'));
