/** Income statements, balance sheets and cash flows as views show them. */
import { K } from '../../data/constants.ts';
import { statementsBetween } from '../../engine/statements.ts';
import type { Statements } from '../../engine/statements.ts';
import type { GameState } from '../../engine/state.ts';
import { pick } from './plain.ts';

const income = (st: Statements) => pick(st.income, 'revenue', 'cogs', 'grossProfit', 'wages', 'maintenance', 'sga', 'freight', 'rent', 'depreciation', 'ebit', 'interest', 'propertyTax', 'disposal', 'pretax', 'incomeTax', 'netIncome');
const fixedAndOwed = (st: Statements) => pick(st.balance, 'netPpe', 'land', 'goodwill', 'totalAssets', 'revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear', 'bonds', 'bondInterest', 'acquisitionLoan', 'totalLiabilities', 'paidIn', 'retained', 'equity');

/** Every line. */
export const fullStatement = (st: Statements) => ({
  ...pick(st, 'fromTick', 'toTick'), income: income(st), balance: { ...pick(st.balance, 'cash', 'inventory'), ...fixedAndOwed(st) }, cashFlow: pick(st.cash, 'operating', 'investing', 'financing', 'net'),
});
/** The same without what tells its cash: cash and stock are one line, and the cash flows are left out. */
export const statementWithoutCash = (st: Statements) => ({
  ...pick(st, 'fromTick', 'toTick'), income: income(st), balance: { cashAndInventory: st.balance.cash + st.balance.inventory, ...fixedAndOwed(st) },
});

/** The statements between two month ends, or null when the books do not reach that far. */
export function closedPeriod(c: GameState, from: number, to: number): Statements | null {
  const a = c.history.find((h) => h.tick === from), b = c.history.find((h) => h.tick === to);
  return a && b && from < to ? statementsBetween(a, b) : null;
}
/** The last closed quarters, newest first. The one under way is not among them. */
export function closedQuarters(c: GameState, count: number): Statements[] {
  const n = K.ticksPerQuarter, end = Math.floor(c.tick / n) * n;
  return Array.from({ length: count }, (_, i) => closedPeriod(c, end - (i + 1) * n, end - i * n)).filter((st) => st !== null);
}
