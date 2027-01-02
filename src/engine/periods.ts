/** The closes that every person's and computer-run company's books go through: the week's income tax, the month and the tax year. */
import { K } from '../data/constants.ts';
import { post, pretaxIncome } from './ledger.ts';
import { sitePnlOf } from './state.ts';
import type { GameState } from './state.ts';

/** Income tax accrues on year-to-date profit and never drops below zero for the year. `pretaxBefore` is the profit in the books when the week began. */
export function accrueIncomeTax(s: GameState, pretaxBefore: number): void {
  const l = s.ledger;
  s.tax.ytdPretax += pretaxIncome(l) - pretaxBefore;
  const target = taxOn(s.tax.ytdPretax);
  const delta = target - s.tax.ytdAccrued;
  if (delta) { post(l, { incomeTax: delta, taxesPayable: -delta }); s.tax.ytdAccrued = target; }
}
const taxOn = (profit: number): number => Math.max(0, Math.round(profit * K.corpTaxRate));
/** Income tax on the year so far that is not in the books: on what the company earned since the last week closed, trades between two weeks included. Negative after a loss, but never more than the books say is owed. `costs`: what the company still has to pay before its year ends. */
export function unbookedTax(s: GameState, costs = 0): number {
  return Math.max(taxOn(s.tax.ytdPretax - costs + (s.early?.pretax ?? 0)) - s.tax.ytdAccrued, Math.min(0, s.ledger.taxesPayable)) || 0;
}
/** Puts that tax in the books at once, for a company that ends before its week does. The caller clears the tax year. */
export function bookIncomeTax(s: GameState, due = unbookedTax(s)): void {
  if (due) { post(s.ledger, { incomeTax: due, taxesPayable: -due }); s.tax.ytdAccrued += due; }
}
/** At the end of a year, turns the tax owed to date into a bill with its weeks of grace. */
export function closeTaxYear(s: GameState, tick: number): void {
  if (tick % K.ticksPerYear !== 0) return;
  const locked = -s.ledger.taxesPayable;
  if (locked) post(s.ledger, { taxesPayable: locked, taxesDuePriorYear: -locked });
  s.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: K.taxGraceTicks };
}
/** At the end of a month, keeps the books as they stand, with the month's sales. */
export function closeMonth(s: GameState, tick: number): void {
  if (tick % K.ticksPerMonth !== 0) return;
  s.history.push({ tick, ledger: { ...s.ledger }, cf: { ...s.cf }, sales: s.monthSales ?? {}, sites: Object.fromEntries(s.facilities.map((f) => [f.id, { ...sitePnlOf(f) }])), books: Object.fromEntries(s.facilities.map((f) => [f.id, f.book])) });
  s.monthSales = {};
  if (s.ai) return;
  if (s.monthBought !== null) s.history.at(-1)!.bought = s.monthBought ?? {};
  s.monthBought = {};
  const old = s.history.at(-3);
  if (old) delete old.bought;
}
