/** Income statements, balance sheets and cash flows as views show them. */
import { K } from '../../data/constants.ts';
import { statementsBetween } from '../../engine/statements.ts';
import type { Statements } from '../../engine/statements.ts';
import type { GameState } from '../../engine/state.ts';
import { num, pick } from './plain.ts';
import type { Period } from './rules.ts';

/** Every line. */
export const fullStatement = (st: Statements) => ({
  ...pick(st, 'fromTick', 'toTick'),
  income: pick(st.income, 'revenue', 'cogs', 'grossProfit', 'wages', 'maintenance', 'sga', 'freight', 'rent', 'depreciation', 'ebit', 'interest', 'propertyTax', 'pretax', 'incomeTax', 'netIncome', 'disposal', 'bondIncome'),
  balance: pick(st.balance, 'cash', 'inventory', 'surveys', 'bondsHeld', 'netPpe', 'land', 'goodwill', 'totalAssets', 'revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear', 'bonds', 'bondInterest', 'acquisitionLoan', 'absenceLoan', 'totalLiabilities', 'paidIn', 'retained', 'equity'),
  cashFlow: pick(st.cash, 'operating', 'investing', 'financing', 'net'),
});

/** The statements between two month ends, or null when the books do not reach that far. */
export function closedPeriod(c: GameState, from: number, to: number): Statements | null {
  const a = c.history.find((h) => h.tick === from), b = c.history.find((h) => h.tick === to);
  return a && b && from < to ? statementsBetween(a, b) : null;
}
export const TICKS: Record<Period, number> = { month: K.ticksPerMonth, quarter: K.ticksPerQuarter, year: K.ticksPerYear };
/** The last month end that has closed. */
export const lastMonthEnd = (c: GameState): number => Math.floor(c.tick / TICKS.month) * TICKS.month;
/** The period of a kind that ends at a month end, the one before it and the same one a year earlier. Read from the closes the engine keeps, never from the running books. */
export function closedStatements(c: GameState, period: Period, end: number) {
  const n = TICKS[period], closed = (from: number, to: number) => { const st = closedPeriod(c, from, to); return st && fullStatement(st); };
  return { current: closed(end - n, end), prior: closed(end - 2 * n, end - n), yearAgo: closed(end - TICKS.year - n, end - TICKS.year) };
}

/**
 * The figures of a summary, all from two closes. EBITDA is no line of the statements: it is operating profit (after rent and property tax)
 * with depreciation, which includes what is written off of goodwill, added back. Debt is the credit line, overdraft, tax loan, bonds with
 * the interest due on them, the takeover loan, and what the government lent while the player was away. Dividends are what was declared.
 */
function figures(c: GameState, from: number, to: number) {
  const st = closedPeriod(c, from, to), at = (tick: number) => c.history.find((h) => h.tick === tick)?.ledger.dividends ?? 0;
  if (!st) return null;
  const { income: i, balance: b } = st;
  return {
    revenue: num(i.revenue), ebitda: num(i.ebit + i.depreciation), netIncome: num(i.netIncome), dividends: num(at(to) - at(from)),
    debt: num(b.revolver + b.overdraft + b.taxLoan + b.bonds + b.bondInterest + b.acquisitionLoan + b.absenceLoan), cash: num(b.cash), totalAssets: num(b.totalAssets), equity: num(b.equity),
  };
}
/** The last closed months in a row, oldest first, with one month's revenue, EBITDA, profit and dividends each. */
export const closedMonths = (c: GameState, end: number, most: number) => {
  const out: (NonNullable<ReturnType<typeof figures>> & { toTick: number })[] = [];
  for (let to = end; out.length < most; to -= TICKS.month) { const f = figures(c, to - TICKS.month, to); if (!f) break; out.unshift({ toTick: to, ...f }); }
  return out;
};
/** The year up to a month end, or as many closed months of it as the books hold: `monthsCovered` says how many. Debt, cash, assets and equity are as of the close. */
export function trailingYear(c: GameState, end: number) {
  const months = closedMonths(c, end, TICKS.year / TICKS.month).length, f = figures(c, end - months * TICKS.month, end);
  return f && { toTick: end, monthsCovered: months, ...f };
}
