/** The closes that every person's and computer-run company's books go through: the week's income tax, the month and the tax year. */
import { K } from '../data/constants.ts';
import { post, pretaxIncome } from './ledger.ts';
import { sitePnlOf } from './state.ts';
import type { GameState } from './state.ts';

/** Income tax accrues on year-to-date profit and never drops below zero for the year. `pretaxBefore` is the profit in the books when the week began. */
export function accrueIncomeTax(s: GameState, pretaxBefore: number): void {
  const l = s.ledger;
  s.tax.ytdPretax += pretaxIncome(l) - pretaxBefore;
  const target = Math.max(0, Math.round(s.tax.ytdPretax * K.corpTaxRate));
  const delta = target - s.tax.ytdAccrued;
  if (delta) { post(l, { incomeTax: delta, taxesPayable: -delta }); s.tax.ytdAccrued = target; }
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
