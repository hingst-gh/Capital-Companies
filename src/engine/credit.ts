/**
 * Credit ratings. Every company, player and computer-run alike, is scored once a month on its
 * debt, interest cover, cash and profit, then marked down for an overdraft or unpaid tax. The
 * grade sets what the credit line costs (`creditSpread`) and how much it lends (`ltvMult`).
 */
import { K } from '../data/constants.ts';
import { BBB, CCC, D, F, GRADE_NAMES, gradeFrom, onCurve, sizeCeiling, termsOf } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { RIVAL_RETURN_ADJ } from '../data/rivalReturns.ts';
import { borrowingBase, creditAssets, creditAvailable, creditLimit, debtRoom } from './company.ts';
import { creditSpread } from './executives.ts';
import { companyById, worldOf } from './realm.ts';
import type { GameState } from './state.ts';
import { restWeeks, working } from './statements.ts';

export interface ScoreParts { leverage: number; coverage: number; liquidity: number; profit: number }
/** What each part of the score is read from: debt against assets, profit against interest (null when no interest was paid), weeks of costs covered, and profit against assets. */
export interface ScoreInputs { leverage: number; coverage: number | null; liquidity: number; profit: number }
export interface Notches { overdraft: number; taxDue: number; taxLoan: number }
export interface CreditFile {
  grade: Grade;
  /** The grade the figures already earn. The published one climbs to it a step a month; market prices do not wait. */
  target?: Grade;
  /** Too young to be scored: the grade is BBB less any notches. */
  provisional: boolean;
  /** A takeover ends that grace: from then on the figures count. */
  scored?: boolean;
  /** The week the grade last changed. */
  since: number;
  /** 0 to 100, before size limits and notches. */
  score: number;
  parts: ScoreParts;
  notches: Notches;
  /** Weeks in a row over the default line, and weeks of good standing since. */
  overdraftWeeks: number;
  cureWeeks: number;
  /** Weeks in default without putting it right. */
  defaultWeeks?: number;
  /** Bond money that was not paid on its day. */
  missed?: { bond: number; tick: number };
  /** Monthly, most recent last. */
  history: { tick: number; grade: Grade; taxOwed: number }[];
}

/** What a company is called in every book and record: its id. For people to read there is `nameOf`. */
export const keyOf = (c: GameState): string => c.id;
/** Whether the computer owns and runs this company, not a player. */
export const computerRun = (c: GameState): boolean => c.kind === 'computer';

export function newCreditFile(tick: number): CreditFile {
  return {
    grade: BBB, provisional: true, since: tick, score: 0,
    parts: { leverage: 0, coverage: 0, liquidity: 0, profit: 0 }, notches: { overdraft: 0, taxDue: 0, taxLoan: 0 },
    overdraftWeeks: 0, cureWeeks: 0, history: [],
  };
}

/** Everything owed that carries interest. */
export function debtOf(s: GameState): number {
  const l = s.ledger;
  return -(l.revolver + l.overdraft + l.taxLoan + l.bonds + l.bondInterest + l.acquisitionLoan + l.absenceLoan);
}
export function taxOwedOf(s: GameState): { accrued: number; bill: number; loan: number; total: number } {
  const accrued = Math.max(0, -s.ledger.taxesPayable), bill = Math.max(0, -s.ledger.taxesDuePriorYear), loan = Math.max(0, -s.ledger.taxLoan);
  return { accrued, bill, loan, total: accrued + bill + loan };
}
/** Weeks of books the company has, without those it stood still. A reset starts again from nothing. */
export function weeksOnBooks(s: GameState): number {
  return s.tick - (s.history[0]?.tick ?? s.tick) - restWeeks(s);
}
/** The credit line at BBB terms, less what is drawn. Using fixed terms keeps one downgrade from causing the next. */
function baseUndrawn(s: GameState): number {
  return borrowingBase(s) + s.ledger.revolver;
}

/** What the last year of companies bought since then adds to a figure. It fades over `F.mergedWeeks` as the buyer's own books come to hold it. */
export function mergedPart(s: GameState, what: 'ebit' | 'costs' | 'interest'): number {
  return (s.merged ?? []).reduce((a, m) => a + m[what] * Math.max(0, 1 - (s.tick - m.tick) / F.mergedWeeks), 0);
}
/** An ordinary week's costs over the last year, in cents. Never below 1. */
export function weeklyCosts(s: GameState, t = working(s, F.scoreWeeks)): number {
  const i = t.income;
  return Math.max(1, (i.cogs + i.wages + i.maintenance + i.sga + i.freight + i.rent + i.execPay + i.interest) / Math.max(1, t.toTick - t.fromTick) + mergedPart(s, 'costs'));
}
/** What a computer-run company's buildings are planned to earn in a year before interest and tax: the return its prices aim at. */
export function plannedEbit(c: GameState): number {
  if (!c.ai) return 0;
  const [lo, hi] = K.aiTargetReturnRange;
  return c.facilities.reduce((a, f) => a + (f.book - f.accumDep) * Math.min(hi, Math.max(lo, K.aiTargetReturn + (RIVAL_RETURN_ADJ[f.recipe] ?? 0))), 0) / (1 - K.corpTaxRate);
}
/**
 * A year's operating profit. Computer-run companies open as going concerns, so the weeks they have no books for count at
 * plan: otherwise their first year reads as a start-up's, and everything priced on it would rise on a known date.
 */
export function yearEbit(s: GameState, t = working(s, F.scoreWeeks), disposal = false): number {
  const weeks = t.toTick - t.fromTick, got = t.income.ebit - (disposal ? t.income.disposal : 0);
  const year = (got * F.scoreWeeks) / Math.max(1, weeks), plan = s.ai ? Math.min(1, Math.max(0, 2 - weeksOnBooks(s) / F.scoreWeeks)) : 0;
  return (plan > 0 ? plan * plannedEbit(s) + (1 - plan) * year : year) + mergedPart(s, 'ebit');
}
/** The grade markets price a company at: the one its figures earn, without waiting for the monthly steps up to it. */
export function marketGrade(c: GameState | undefined): Grade {
  const grade = c?.credit?.grade ?? BBB;
  return grade === D ? D : (Math.min(grade, c?.credit?.target ?? grade) as Grade);
}
/** The score today, 0 to 100, with its four parts and what each was read from. Changes nothing. */
export function scoreOf(s: GameState): { score: number; parts: ScoreParts; inputs: ScoreInputs } {
  const l = s.ledger;
  const assets = creditAssets(s), debt = debtOf(s);
  const t = working(s, F.scoreWeeks);
  const weeks = Math.max(1, t.toTick - t.fromTick);
  const ebit = yearEbit(s, t), interest = (t.income.interest * F.scoreWeeks) / weeks + mergedPart(s, 'interest');
  const weekly = weeklyCosts(s, t);
  const taxes = taxOwedOf(s);
  const inputs: ScoreInputs = {
    leverage: debt <= 0 ? 0 : assets > 0 ? debt / assets : Infinity,
    coverage: interest > 0 ? ebit / interest : null,
    liquidity: (l.cash + baseUndrawn(s) - taxes.accrued - taxes.bill) / weekly,
    profit: ebit / Math.max(1, assets),
  };
  return { ...scoreFrom(inputs, ebit), inputs };
}
/** The score that these figures earn, with its four parts. `ebit` is the year's operating profit. */
export function scoreFrom(inputs: ScoreInputs, ebit: number): { score: number; parts: ScoreParts } {
  const parts: ScoreParts = {
    leverage: onCurve(F.curves.leverage, inputs.leverage),
    coverage: inputs.coverage !== null ? onCurve(F.curves.coverage, inputs.coverage) : ebit > 0 ? F.noInterest.profit : F.noInterest.loss,
    liquidity: onCurve(F.curves.liquidity, inputs.liquidity),
    profit: onCurve(F.curves.profit, inputs.profit),
  };
  const w = F.weights;
  return { score: parts.leverage * w.leverage + parts.coverage * w.coverage + parts.liquidity * w.liquidity + parts.profit * w.profit, parts };
}

/** Steps taken off the grade for an overdraft, last year's unpaid tax and a tax loan. */
export function notchesOf(s: GameState): Notches {
  const l = s.ledger, N = F.notches;
  const assets = Math.max(1, creditAssets(s));
  const out: Notches = { overdraft: 0, taxDue: 0, taxLoan: 0 };
  if (l.overdraft < 0) out.overdraft = -l.overdraft > N.overdraftLargeShare * assets ? N.overdraftLarge : N.overdraft;
  const { bill, loan } = taxOwedOf(s);
  if (bill > 0) {
    if (bill > N.taxDueFromShare * assets) out.taxDue = N.taxDue.find(([weeks]) => s.tax.graceTicksLeft <= weeks)?.[1] ?? 0;
    if (bill > l.cash + Math.max(0, baseUndrawn(s))) out.taxDue = Math.max(out.taxDue, N.taxUncovered);
  }
  if (loan > 0) out.taxLoan = N.taxLoan.find(([share]) => loan > share * assets)?.[1] ?? 0;
  return out;
}

const NOTCH_WHY: Record<keyof Notches, [on: string, off: string]> = {
  overdraft: ['The company is running on an overdraft.', 'The overdraft is repaid or smaller.'],
  taxDue: ['Last year\'s tax bill is still unpaid.', 'Last year\'s tax bill no longer weighs on the rating.'],
  taxLoan: ['The company owes the government a tax loan.', 'The tax loan is repaid or smaller.'],
};
const PART_WHY: Record<keyof ScoreParts, [bad: string, good: string]> = {
  leverage: ['Debt is high against what the company owns.', 'Debt is low against what the company owns.'],
  coverage: ['Operating profit covers little of the interest.', 'Operating profit covers the interest well.'],
  liquidity: ['Cash and unused credit cover few weeks of costs.', 'Cash and unused credit cover many weeks of costs.'],
  profit: ['Operating profit is low for the size of the company.', 'Operating profit is good for the size of the company.'],
};
const NOTCH_KEYS = ['taxLoan', 'taxDue', 'overdraft'] as const;
const PART_KEYS = ['leverage', 'coverage', 'liquidity', 'profit'] as const;

/** The main reason for a change: a notch put on or taken off, else the part of the score that weighs most. */
function causeOf(was: Notches, now: Notches, parts: ScoreParts, scored: boolean, sizeBound: boolean, fell: boolean): string {
  let top: keyof Notches | null = null, most = 0;
  for (const k of NOTCH_KEYS) { const d = (now[k] - was[k]) * (fell ? 1 : -1); if (d > most) { most = d; top = k; } }
  if (top) return NOTCH_WHY[top][fell ? 0 : 1];
  if (!scored) return fell ? 'The company is marked down for what it owes.' : 'The company is back in good standing.';
  if (fell && sizeBound) return 'The company has become too small for its old rating.';
  let part: keyof ScoreParts = PART_KEYS[0], best = -1;
  for (const k of PART_KEYS) { const x = F.weights[k] * (fell ? 100 - parts[k] : parts[k]); if (x > best) { best = x; part = k; } }
  return PART_WHY[part][fell ? 0 : 1];
}

/** The monthly rating of one company. It may fall any distance at once and rises one grade a month. */
export function rerate(s: GameState, tick: number): void {
  const file = (s.credit ??= newCreditFile(tick));
  const { score, parts } = scoreOf(s);
  const was = file.notches, notches = notchesOf(s);
  const young = weeksOnBooks(s) < F.provisionalWeeks;
  // A computer-run company opens as a going concern: it is scored from the start, and its first rating goes straight to its grade.
  const provisional = young && !s.ai && !file.scored, first = young && !!s.ai && file.history.length === 0;
  const ceiling = sizeCeiling(creditAssets(s)), earned = gradeFrom(score);
  let to = provisional ? BBB : Math.max(ceiling, earned);
  to += notches.overdraft + notches.taxDue + notches.taxLoan;
  if (notches.taxLoan > 0) to = Math.max(to, F.notches.taxLoanCeiling);
  const from = file.grade;
  // Only good standing ends a default (`defaultCheck`).
  const target = Math.min(CCC, to) as Grade;
  const grade = from === D ? D : first ? target : Math.max(target, from - 1) as Grade;
  Object.assign(file, { score, parts, notches, provisional, target });
  if (grade !== from) {
    file.grade = grade;
    file.since = tick;
    const fell = grade > from;
    if (!s.ai) s.exceptions.push({
      level: fell ? 'bad' : 'info', role: 'CFO', text: `Credit rating ${fell ? 'cut' : 'raised'} to ${GRADE_NAMES[grade]}`,
      note: `${causeOf(was, notches, parts, !provisional, ceiling > earned, fell)} The credit line now costs ${((K.baseRate + creditSpread(s, grade)) * 100).toFixed(2)}% a year.`,
    });
  }
  if (file.history.at(-1)?.tick === tick) file.history.pop(); // rated again in the same week, after a takeover
  file.history.push({ tick, grade, taxOwed: taxOwedOf(s).total });
  if (file.history.length > F.ratingHistory) file.history.splice(0, file.history.length - F.ratingHistory);
}

/**
 * The debts the last rating was marked down for have all been paid off (a freeze, `freeze.ts`), so what was taken off for them comes back at
 * once: as many grades as it was, and no more than the figures of that rating earn. A company in default stays there.
 */
export function endNotches(s: GameState, tick: number): void {
  const file = s.credit;
  if (!file) return;
  const off = file.notches.overdraft + file.notches.taxDue + file.notches.taxLoan;
  file.notches = { overdraft: 0, taxDue: 0, taxLoan: 0 };
  if (!off) return;
  const target = (file.provisional ? BBB : Math.min(CCC, Math.max(sizeCeiling(creditAssets(s)), gradeFrom(file.score)))) as Grade;
  file.target = target;
  if (file.grade === D || file.grade <= target) return;
  file.grade = Math.max(target, file.grade - off) as Grade;
  file.since = tick;
}

export interface RatingView { key: string; grade: Grade; name: string; provisional: boolean }
/** The published rating of a company in the realm, by its key. */
export function ratingOf(s: GameState, key = keyOf(s)): RatingView | null {
  const c = companyById(worldOf(s), key);
  if (!c) return null;
  const grade = c.credit?.grade ?? BBB;
  return { key, grade, name: GRADE_NAMES[grade], provisional: c.credit?.provisional ?? true };
}

export interface CreditView extends RatingView {
  since: number; score: number; parts: ScoreParts;
  /** Grades taken off at the last rating, with the reason. */
  notches: { id: keyof Notches; count: number; why: string }[];
  taxOwed: { accrued: number; bill: number; loan: number; total: number };
  /** Credit line: yearly rate, limit and what is left to draw. */
  rate: number; limit: number; available: number;
  /** Most the credit line and bonds together may reach at this grade, and how far off that is. */
  debtCap: number; room: number;
  /** Weeks in a row the overdraft has been over the default line, of `F.defaultWeeks`; and bond money not paid. */
  overdraftWeeks: number; missed: CreditFile['missed'];
  history: CreditFile['history'];
}
/** Everything a credit screen needs about one company. Changes nothing. */
export function creditView(s: GameState): CreditView {
  const file = s.credit ?? newCreditFile(s.tick);
  const debtCap = Math.floor(termsOf(file.grade).debtCap * creditAssets(s));
  return {
    ...ratingOf(s)!, since: file.since, score: file.score, parts: { ...file.parts },
    notches: NOTCH_KEYS.filter((id) => file.notches[id] > 0).map((id) => ({ id, count: file.notches[id], why: NOTCH_WHY[id][0] })),
    taxOwed: taxOwedOf(s), rate: K.baseRate + creditSpread(s, file.grade), limit: creditLimit(s), available: creditAvailable(s),
    debtCap, room: Math.max(0, debtRoom(s)), overdraftWeeks: file.overdraftWeeks, missed: file.missed && { ...file.missed }, history: file.history.map((h) => ({ ...h })),
  };
}
