/**
 * The two taxes on a founder's own money, on one curve: the exit tax on the cash they walk away with at a reset, and the entry tax on
 * personal money that goes into a company, as a deposit or as shares of a company it takes over.
 *
 * This module must not import `progression.ts` or `tick.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { baseCap, founderOf } from './skills.ts';
import type { Spans } from './skills.ts';
import type { GameState } from './state.ts';

/** Cash a founder with these skills may take through an exit untaxed: what everyone starts with, more for a larger cap. */
export function restartAllowance(skills: Spans): number {
  return Math.round(K.startingPersonalCash * Math.pow(Math.max(1, baseCap(skills) / K.cuCap), K.exitFreeCapPower));
}
/** What a founder keeps of this much cash at an exit: all of it up to the allowance, then less and less of each further dollar. */
export function exitKeep(cash: number, free: number = K.startingPersonalCash): number {
  const over = cash - free;
  if (over <= 0) return Math.max(0, cash);
  return free + Math.min(over, K.exitKeepScale * Math.pow(over / 1_000_000_00, K.exitKeepPower));
}
/** Exit tax on the cash a founder would hold after a reset. `taxed` is cash that already passed an exit and is not taxed again. */
export function exitTax(cash: number, free: number = K.startingPersonalCash, taxed = 0): number {
  return Math.max(0, Math.round(cash - Math.max(Math.min(taxed, cash), exitKeep(cash, free))));
}
/** Personal money that may go into the company untaxed over its life: the restart allowance, or the cash that already passed an exit tax if that is more. */
export function entryFree(s: GameState): number {
  const fo = founderOf(s);
  return Math.max(restartAllowance(fo.skills), fo.run.freeIn ?? 0);
}
/**
 * The tax on putting `amount` of personal money into the company now. Everything put in over the company's life is
 * counted together, so many small deposits pay what one large one would, and the part above the free amount is taxed
 * on the exit tax curve wherever the money came from. Money taken out and put back counts again.
 */
export function entryTax(s: GameState, amount: number): number {
  if (!s.founder || amount <= 0) return 0;
  const free = entryFree(s), was = s.founder.run.putIn ?? 0;
  const due = (x: number) => x - exitKeep(x, free);
  return Math.max(0, Math.min(amount, Math.round(due(was + amount) - due(was))));
}
/** Counts a deposit of personal money, sends its entry tax to the government and returns what reaches the company. */
export function takeEntryTax(s: GameState, amount: number): number {
  if (!s.founder || amount <= 0) return Math.max(0, amount);
  const tax = entryTax(s, amount);
  s.founder.run.putIn = (s.founder.run.putIn ?? 0) + amount;
  if (tax) s.founder.run.entryTaxPaid = (s.founder.run.entryTaxPaid ?? 0) + tax;
  if (tax && s.gov) s.gov.taxesReceived += tax;
  return amount - tax;
}
