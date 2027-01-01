/**
 * Machines on the market. A player can take machines out of a building and offer them to every player's buildings at the market price for
 * their quality. They leave the building's books at what they stand at there, wait in inventory, and the sale books the difference as a
 * trade-in does. One who would rather not wait sells to a dealer at once, for K.machineTradeInFee less. The orders are in actions.ts and the
 * weekly buying in tick.ts. Computer-run companies never list and never buy any.
 */
import { RECIPES } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { machineUnitCost, unitsPerMachine, usedTradeIn } from './company.ts';
import { post } from './ledger.ts';
import type { Facility, GameState, UsedMachines } from './state.ts';

export type MachineGroup = NonNullable<Facility['machines']>[number];

/** Milli-units of its machine product in one machine of a building. */
export const milliPerMachine = (f: Facility): number => Math.max(1, Math.round(unitsPerMachine(f.recipe, f.level) * 1000));
/** How many machines an offer is, of the size they had in their building. */
export const usedCount = (x: UsedMachines): number => x.units / x.each;
export const weeksListed = (s: GameState, x: UsedMachines): number => Math.max(0, s.tick - x.since);

/** The most worn of a building's machines, this many of them: how many come out of each group. */
export function weakestMachines(f: Facility, count: number): { m: MachineGroup; n: number }[] {
  const out: { m: MachineGroup; n: number }[] = [];
  let left = count;
  for (const m of [...(f.machines ?? [])].sort((a, b) => a.q - b.q)) {
    const n = Math.min(m.n, left);
    if (n > 1e-9) { out.push({ m, n }); left -= n; }
  }
  return out;
}
/** Takes machines out of a building's own record: gives their cost and their part of the building's write-down, for the caller to book. */
export function takeOut(s: GameState, f: Facility, m: MachineGroup, qty: number): { gross: number; dep: number } {
  const gross = Math.min(f.book, Math.round((m.v ?? machineUnitCost(s, f)) * qty));
  const dep = Math.min(gross, f.accumDep, Math.round(((m.d ?? 0) * qty) / Math.max(qty, m.n)));
  f.book -= gross; f.accumDep -= dep; m.d = Math.max(0, (m.d ?? 0) - dep);
  m.n -= qty;
  return { gross, dep };
}
/** Puts machines on the market. Those of one building, week and quality make one offer. */
export function addUsed(s: GameState, f: Facility, x: Pick<UsedMachines, 'units' | 'q' | 'cost' | 'dep'>): void {
  const all = (s.usedMachines ??= []), product = RECIPES[f.recipe].maintenanceOemId, each = milliPerMachine(f);
  const same = all.find((y) => y.from === f.id && y.since === s.tick && y.product === product && y.each === each && Math.round(y.q) === Math.round(x.q));
  if (!same) { const id = s.nextUsedId ?? 1; s.nextUsedId = id + 1; all.push({ id, product, units: x.units, each, q: x.q, cost: x.cost, dep: x.dep, since: s.tick, from: f.id, city: f.city ?? 0 }); return; }
  same.q = (same.q * same.units + x.q * x.units) / (same.units + x.units);
  same.units += x.units; same.cost += x.cost; same.dep += x.dep;
}
/** Takes units off an offer, with their part of what it stands at. An empty one goes. */
export function takeUsed(s: GameState, x: UsedMachines, units: number): { cost: number; dep: number } {
  const all = units >= x.units, cost = all ? x.cost : Math.round((x.cost * units) / x.units), dep = all ? x.dep : Math.round((x.dep * units) / x.units);
  x.units -= units; x.cost -= cost; x.dep -= dep;
  if (x.units <= 0) { s.usedMachines = s.usedMachines!.filter((y) => y !== x); if (!s.usedMachines.length) delete s.usedMachines; }
  return { cost, dep };
}
/** Books what a sale of machines on the market brought in. The difference to the books is a gain or loss on disposal, as with a trade-in. */
export function sellUsed(s: GameState, x: UsedMachines, units: number, cash: number): void {
  const { cost } = takeUsed(s, x, units);
  post(s.ledger, { cash, inventory: -cost, disposal: cost - cash }, s.cf, 'investing');
}
/** Sells all that is left of an offer to a dealer at once. */
export function sellToDealer(s: GameState, x: UsedMachines): void { sellUsed(s, x, x.units, usedTradeIn(s, x)); }

/** A note from the COO on each offer that has stood for a while, for as long as it stands. It only offers the instant sale. */
export function usedNotes(s: GameState): void {
  for (const x of s.usedMachines ?? []) {
    const weeks = weeksListed(s, x), n = usedCount(x), many = n.toFixed(Math.abs(n - Math.round(n)) < 0.05 ? 0 : 1), one = many === '1';
    if (weeks < K.usedMachines.nudgeTicks) continue;
    s.exceptions.push({ level: 'info', role: 'COO', product: x.product, listing: x.id, amount: usedTradeIn(s, x),
      text: `${many} used machine${one ? '' : 's'} at Q${x.q.toFixed(0)} unsold for ${weeks} wk`,
      note: `No building has bought ${one ? 'it' : 'them all'} at the market price for ${one ? 'its' : 'their'} quality. A dealer pays ${Math.round(K.machineTradeInFee * 100)}% less at once. Sell now, take ${one ? 'it' : 'them'} back into a building, or wait for a buyer.` });
  }
}
