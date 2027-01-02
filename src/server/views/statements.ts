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
  income: pick(st.income, 'revenue', 'cogs', 'grossProfit', 'wages', 'maintenance', 'sga', 'freight', 'rent', 'execPay', 'hiring', 'severance', 'depreciation', 'ebit', 'interest', 'propertyTax', 'pretax', 'incomeTax', 'netIncome', 'disposal', 'bondIncome'),
  balance: pick(st.balance, 'cash', 'inventory', 'surveys', 'bondsHeld', 'netPpe', 'land', 'research', 'goodwill', 'totalAssets', 'revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear', 'bonds', 'bondInterest', 'acquisitionLoan', 'absenceLoan', 'totalLiabilities', 'paidIn', 'retained', 'equity'),
  cashFlow: pick(st.cash, 'operating', 'investing', 'financing', 'net'),
});

/** The statements between two month ends, or null when the books do not reach that far. */
export function closedPeriod(c: GameState, from: number, to: number): Statements | null {
  const a = c.history.find((h) => h.tick === from), b = c.history.find((h) => h.tick === to);
  return a && b && from < to ? statementsBetween(a, b) : null;
}
export const TICKS: Record<Period, number> = { month: K.ticksPerMonth, quarter: K.ticksPerQuarter, year: K.ticksPerYear };
/** The last month end that has closed. */
export const lastMonthEnd = (c: Pick<GameState, 'tick'>): number => Math.floor(c.tick / TICKS.month) * TICKS.month;
/** The period of a kind that ends at a month end, the one before it and the same one a year earlier. Read from the closes the engine keeps, never from the running books. */
export function closedStatements(c: GameState, period: Period, end: number) {
  const n = TICKS[period], closed = (from: number, to: number) => { const st = closedPeriod(c, from, to); return st && fullStatement(st); };
  return { current: closed(end - n, end), prior: closed(end - 2 * n, end - n), yearAgo: closed(end - TICKS.year - n, end - TICKS.year) };
}

/** How many closed periods before the last one a player can look back on in their own books. */
export const PAST: Record<Period, number> = { month: 12, quarter: 8, year: 4 };
/**
 * A player's own closed periods before the one `closedStatements` calls `current`, newest first, so the first is its `prior`. There are fewer while the books are
 * young: a player's company keeps every month end since its books began. Not for other companies: what is shown of their books is in `rules.ts`.
 */
export function pastStatements(c: GameState, report: Period, back: number = PAST[report]) {
  const n = TICKS[report], past: ReturnType<typeof fullStatement>[] = [];
  for (let to = lastMonthEnd(c) - n; past.length < Math.min(back, PAST[report]); to -= n) { const st = closedPeriod(c, to - n, to); if (!st) break; past.push(fullStatement(st)); }
  return { report, past };
}

const owedIn = (b: Statements['balance']): number => b.revolver + b.overdraft + b.taxLoan + b.bonds + b.bondInterest + b.acquisitionLoan + b.absenceLoan;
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
    debt: num(owedIn(b)), cash: num(b.cash), totalAssets: num(b.totalAssets), equity: num(b.equity),
  };
}
/** The last closed months in a row, oldest first, with one month's revenue, EBITDA, profit and dividends each. */
export const closedMonths = (c: GameState, end: number, most: number) => {
  const out: (NonNullable<ReturnType<typeof figures>> & { toTick: number })[] = [];
  for (let to = end; out.length < most; to -= TICKS.month) { const f = figures(c, to - TICKS.month, to); if (!f) break; out.unshift({ toTick: to, ...f }); }
  return out;
};
/**
 * For a company that has not closed a whole year: the closed months it has, up to twelve, as one statement, with the month end before the last one
 * to compare with. `changes` marks what there is something to compare with yet: a month's figures from the second month on, and those of twelve
 * months from the thirteenth. Null before the first month has closed.
 */
export function partYear(c: GameState, end: number) {
  const M = TICKS.month, months = closedMonths(c, end, TICKS.year / M).length, st = closedPeriod(c, end - months * M, end), before = c.history.find((h) => h.tick === end - M), earlier = c.history.find((h) => h.tick === end - 2 * M), now = c.history.find((h) => h.tick === end);
  if (!st || !before || !now) return null;
  return {
    monthsCovered: months, sinceFounding: end - months * M === c.history[0].tick, statement: fullStatement(st), openingBalance: fullStatement(statementsBetween(before, before)).balance,
    dividends: { month: num(now.ledger.dividends - before.ledger.dividends), priorMonth: earlier ? num(before.ledger.dividends - earlier.ledger.dividends) : null, year: figures(c, end - months * M, end)!.dividends },
    changes: { month: !!earlier, year: !!closedPeriod(c, end - M - TICKS.year, end - M) },
  };
}
/** What a company's books began with, while it has closed one month only and so has no month before to compare with. Null from the second on. */
export function openingLevels(c: GameState, end: number) {
  const M = TICKS.month, from = c.history.find((h) => h.tick === end - M);
  if (!from || !closedPeriod(c, end - M, end) || c.history.some((h) => h.tick === end - 2 * M)) return null;
  const b = statementsBetween(from, from).balance;
  return { debt: num(owedIn(b)), ...pick(b, 'cash', 'totalAssets', 'equity') };
}
/** The year up to a month end, or as many closed months of it as the books hold: `monthsCovered` says how many. Debt, cash, assets and equity are as of the close. */
export function trailingYear(c: GameState, end: number) {
  const months = closedMonths(c, end, TICKS.year / TICKS.month).length, f = figures(c, end - months * TICKS.month, end);
  return f && { toTick: end, monthsCovered: months, ...f };
}
