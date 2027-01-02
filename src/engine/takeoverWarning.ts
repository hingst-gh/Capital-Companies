/**
 * Whether a company may be unable to carry a takeover (docs/plans/capital-markets.md, section 19). This is a forecast for the founder who is about to
 * confirm, never a block: nothing here stops an order, as there is always something the founder can still do about it.
 *
 * It is worked out in two ways with the same rules and words. `takeoverWarning` reads the company as it is after the deal, tried on a copy. `publishedWarning`
 * is what a player in a shared world may be told: of the other company it knows only the closed books that everybody can read.
 */
import { K } from '../data/constants.ts';
import { CCC, D, F, GRADE_NAMES, gradeFrom, ltvMult, sizeCeiling, termsOf } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { absencePrincipal, loanWeek, taxLoanRate } from './absence.ts';
import { bondsIssuedBy } from './bonds.ts';
import { borrowingBase, complexity, creditAssets, creditAvailable } from './company.ts';
import { creditSpread } from './executives.ts';
import { debtOf, keyOf, mergedPart, scoreFrom, taxOwedOf, weeklyCosts, yearEbit } from './credit.ts';
import { isPublic } from './shares.ts';
import type { GameState } from './state.ts';
import { statementsBetween, working } from './statements.ts';
import type { Statements } from './statements.ts';

export interface TakeoverWarning {
  /** What speaks against the deal, each in a sentence with its figures. Never empty. */
  reasons: { id: 'payments' | 'bonds' | 'rating' | 'load' | 'default'; text: string }[];
  /** What the forecast takes for granted, in words. */
  assumes: string;
  /** What is known of the other company: its books as they are now, or those it has published. */
  basis: 'now' | 'published';
  /** Everything that carries interest, and how much of it the deal adds: what is borrowed for it and what the other company owes. */
  debt: { before: number; after: number; added: number };
  /** A week after the deal: interest, and what is paid back on loans. Bonds are paid back in one sum and are not in it. */
  interest: number; repayments: number;
  /** What both companies together earned in an average week of the last year, before interest, profit tax and write-offs. */
  profit: number;
  /** Cash and unused credit right after the deal, and the full weeks until they are used up at that rate, bonds that fall due included. Null when they last as long as the loan runs. */
  funds: number; weeks: number | null;
  rating: { before: string; after: string };
  /** Against the Complexity cap. `after` is null where it is not told. */
  load: { before: number; after: number | null };
}

/** What a company owes and on which terms. A bond is paid back in `weeks`. */
interface Debts { revolver: number; overdraft: number; loans: { owed: number; rate: number; ticksLeft: number }[]; absence: { owed: number; rate: number; principal: number }; bonds: { face: number; couponBp: number; weeks: number }[] }
interface Outlook { debts: Debts; total: number; grade: Grade; profit: number; funds: number; load: number | null }

function debtsOf(c: GameState): Debts {
  const l = c.ledger, loan = (owed: number, t?: { rate: number; ticksLeft: number }) => (owed > 0 && t ? [{ owed, rate: t.rate, ticksLeft: t.ticksLeft }] : []);
  return {
    revolver: -l.revolver, overdraft: -l.overdraft, loans: [...loan(-l.taxLoan, c.taxLoan), ...loan(-l.acquisitionLoan, c.takeoverLoan)],
    absence: { owed: -l.absenceLoan, rate: c.absenceLoan?.rate ?? 0, principal: l.absenceLoan < 0 ? absencePrincipal(c, -l.absenceLoan) : 0 },
    bonds: c.capital ? bondsIssuedBy(c.capital, keyOf(c)).map((b) => ({ face: b.face, couponBp: b.couponBp, weeks: b.matures - c.tick })) : [],
  };
}
/** What the debts take company `s` in a week, as the weekly close charges it. */
function weekOf(s: GameState, d: Debts, grade: Grade): { interest: number; repayments: number } {
  const loans = d.loans.map((x) => loanWeek(x.owed, x)), year = (owed: number, rate: number): number => Math.round((owed * rate) / K.ticksPerYear);
  return {
    interest: year(d.revolver, K.baseRate + creditSpread(s, grade)) + year(d.overdraft, K.baseRate + K.overdraftSpread) + loans.reduce((a, x) => a + x.interest, 0)
      + year(d.absence.owed, d.absence.rate) + d.bonds.reduce((a, b) => a + year(b.face, b.couponBp / 10_000), 0),
    repayments: loans.reduce((a, x) => a + x.principal, 0) + d.absence.principal,
  };
}
/** Full weeks that the money lasts when it changes by `net` each week and bonds are paid back on their day. Null when that is as far as we look. */
function weeksOf(funds: number, net: number, bonds: Debts['bonds']): number | null {
  for (let w = 1; w <= F.takeoverWarning.horizonWeeks; w++) {
    const due = bonds.reduce((a, b) => a + (b.weeks <= w ? b.face : 0), 0);
    if (funds + net * w - due < 0) return w - 1;
  }
  return null;
}
const usd = (cents: number): string => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const many = (n: number): string => `${n} week${n === 1 ? '' : 's'}`;

function judge(s: GameState, target: GameState, x: Outlook, basis: TakeoverWarning['basis'], from: string): TakeoverWarning | null {
  const W = F.takeoverWarning, { interest, repayments } = weekOf(s, x.debts, x.grade), pay = interest + repayments, net = x.profit - pay, weeks = weeksOf(x.funds, net, x.debts.bonds);
  const load = complexity(s).ratio, grade = s.credit?.grade ?? 3, reasons: TakeoverWarning['reasons'] = [];
  const last = weeks === 0 ? 'Cash and unused credit would not cover the first week' : `Cash and unused credit would last about ${many(weeks ?? 0)}`;
  if (net < 0 && weeks !== null) reasons.push({ id: 'payments', text: `${x.profit >= 0 ? `Interest and loan payments would take ${usd(pay)} a week, and both companies together earned ${usd(x.profit)} a week` : `Both companies together lost ${usd(-x.profit)} a week, and interest and loan payments would take ${usd(pay)} more`}. ${last}.` });
  else if (weeks !== null && weeks < W.bondWeeks) reasons.push({ id: 'bonds', text: `Bonds have to be paid back in about ${many(weeks + 1)}, and cash, unused credit and profit would not cover them by then.` });
  if (x.grade >= CCC) reasons.push({ id: 'rating', text: `The credit rating would be ${GRADE_NAMES[x.grade]}. The company could then not sell bonds or new shares to investors, and its credit line is small and dear.` });
  else if (x.grade >= W.noShares && isPublic(s)) reasons.push({ id: 'rating', text: `The credit rating would be ${GRADE_NAMES[x.grade]}. Investors would then buy no new shares of the company, and borrowing costs more.` });
  const over = x.load ?? load;
  if (over > W.load) reasons.push({ id: 'load', text: x.load === null ? `The Complexity load is ${Math.round(load * 100)}% of the cap already, and the other company adds to it. People above the cap get less done.` : `The Complexity load would be ${Math.round(x.load * 100)}% of the cap. People above the cap get less done.` });
  if (target.credit?.grade === D) reasons.push({ id: 'default', text: 'The other company is in default, and what it failed to pay becomes yours to pay. Until that is put right your company can fall into default too.' });
  if (!reasons.length) return null;
  const before = debtOf(s) || 0;
  return {
    reasons, basis, debt: { before, after: x.total, added: x.total - before }, interest, repayments, profit: x.profit, funds: x.funds, weeks, rating: { before: GRADE_NAMES[grade], after: GRADE_NAMES[x.grade] }, load: { before: load, after: x.load },
    assumes: `This is a forecast, not a verdict. It assumes that nothing changes: both companies go on as in the last year, nothing is sold, no money is raised and no costs are cut. ${from} You may see it differently or have a plan, and you can go ahead.`,
  };
}

/** The warning from both companies' books as they are. `after` is the buyer once the deal is done, on a copy; `s` and `target` are the two before it. */
export function takeoverWarning(s: GameState, target: GameState, after: GameState): TakeoverWarning | null {
  const off = (c: GameState): number => { const t = working(c, F.scoreWeeks); return t.income.depreciation / Math.max(1, t.toTick - t.fromTick); };
  return judge(s, target, {
    debts: debtsOf(after), total: debtOf(after) || 0, grade: after.credit!.grade, profit: Math.round(yearEbit(after) / F.scoreWeeks + off(s) + off(target)),
    funds: Math.max(0, after.ledger.cash) + creditAvailable(after), load: complexity(after).ratio,
  }, 'now', 'Profit is counted before profit tax and write-offs.');
}

/** The year up to a month end, or as much of it as its books hold. Null when it has closed no month by then. */
function publishedYear(c: GameState, end: number): Statements | null {
  const to = c.history.find((h) => h.tick === end), from = c.history.find((h) => h.tick >= end - F.scoreWeeks && h.tick < end);
  return to && from ? statementsBetween(from, to) : null;
}
/** The same with nothing of the other company but its books as published up to week `end`, and its rating and bonds as on the boards. So some of it is rough, and the load is not told. `deal`: how the buyer pays. */
export function publishedWarning(s: GameState, target: GameState, deal: { cash: number; credit: number; loan: number; rate: number }, end: number): TakeoverWarning | null {
  const st = publishedYear(target, end), b = st?.balance, i = st?.income, weeks = Math.max(1, st ? st.toTick - st.fromTick : 1), l = s.ledger, own = debtsOf(s), at = (what: keyof Statements['balance']): number => b?.[what] ?? 0;
  const tick = (x: number): number => x * (F.scoreWeeks / weeks), t = working(s, F.scoreWeeks), ran = Math.max(1, t.toTick - t.fromTick), rate = K.baseRate + creditSpread(s);
  // Every one of its bonds is on the board with its interest and its last day, but not how large it is: the sum in the books is spread over them.
  const issued = s.capital ? bondsIssuedBy(s.capital, keyOf(target)) : [];
  const takeover = own.loans.filter((x) => x.rate === s.takeoverLoan?.rate && x.owed === -l.acquisitionLoan), rest = own.loans.filter((x) => !takeover.includes(x));
  const debts: Debts = {
    revolver: own.revolver + deal.credit + at('revolver'), overdraft: own.overdraft + at('overdraft'), absence: { owed: own.absence.owed + at('absenceLoan'), rate: own.absence.owed > 0 ? own.absence.rate : taxLoanRate(), principal: own.absence.principal },
    loans: [...rest, ...takeover.map((x) => (deal.loan > 0 ? { ...x, ticksLeft: F.acquisitionTicks } : x)), { owed: deal.loan, rate: deal.rate, ticksLeft: F.acquisitionTicks }, { owed: at('acquisitionLoan'), rate, ticksLeft: F.acquisitionTicks }, { owed: at('taxLoan'), rate: taxLoanRate(), ticksLeft: K.taxLoanTicks }].filter((x) => x.owed > 0),
    bonds: [...own.bonds, ...issued.map((x) => ({ face: at('bonds') / issued.length, couponBp: x.couponBp, weeks: x.matures - s.tick }))],
  };
  const total = (debtOf(s) || 0) + deal.credit + deal.loan + at('revolver') + at('overdraft') + at('taxLoan') + at('bonds') + at('bondInterest') + at('acquisitionLoan') + at('absenceLoan');
  // The rating those figures would earn, by the rules of `rerate`. What its buildings would fetch is not known: they count at what its books say.
  const ebit = yearEbit(s) + tick(i?.ebit ?? 0), cash = l.cash - deal.cash + at('cash'), assets = creditAssets(s) - deal.cash + at('cash') + at('inventory') + at('netPpe') + at('land'), base = borrowingBase(s) + K.ltvPpe * (at('netPpe') + at('land')) + K.ltvInventory * at('inventory');
  const interest = (t.income.interest * F.scoreWeeks) / ran + mergedPart(s, 'interest') + tick(i?.interest ?? 0) + (deal.credit + deal.loan) * deal.rate, taxes = taxOwedOf(s);
  const costs = weeklyCosts(s) + (i ? (i.cogs + i.wages + i.maintenance + i.sga + i.freight + i.rent + i.execPay + i.interest) / weeks : 0);
  const { score } = scoreFrom({
    leverage: total <= 0 ? 0 : assets > 0 ? total / assets : Infinity, coverage: interest > 0 ? ebit / interest : null,
    liquidity: (cash + base - debts.revolver - taxes.accrued - taxes.bill - Math.max(0, at('taxesPayable')) - Math.max(0, at('taxesDuePriorYear'))) / costs, profit: ebit / Math.max(1, assets),
  }, ebit);
  const was = s.credit?.grade ?? 3, n = s.credit?.notches ?? { overdraft: 0, taxDue: 0, taxLoan: 0 }, N = F.notches, taxLoan = -l.taxLoan + at('taxLoan');
  const marks = (debts.overdraft > 0 ? Math.max(n.overdraft, debts.overdraft > N.overdraftLargeShare * assets ? N.overdraftLarge : N.overdraft) : 0) + n.taxDue + (taxLoan > 0 ? N.taxLoan.find(([share]) => taxLoan > share * assets)?.[1] ?? 0 : 0);
  const earned = Math.max(sizeCeiling(assets), gradeFrom(score)) + marks, grade = Math.max(was - 1, Math.min(CCC, taxLoan > 0 ? Math.max(earned, N.taxLoanCeiling) : earned)) as Grade;
  const secured = debts.revolver + debts.absence.owed + at('bonds') - l.bonds - l.acquisitionLoan + deal.loan + at('acquisitionLoan');
  const credit = Math.max(0, Math.min(ltvMult(grade) * base - debts.revolver, termsOf(grade).debtCap * assets - secured));
  return judge(s, target, {
    debts, total, grade, profit: Math.round((yearEbit(s) + tick((i?.ebit ?? 0) + (i?.depreciation ?? 0))) / F.scoreWeeks + t.income.depreciation / ran),
    funds: Math.round(Math.max(0, cash) + credit), load: null,
  }, 'published', `Profit is counted before profit tax and write-offs. ${st ? 'Of the other company it knows only the books it last published, so these figures are rough, and its Complexity load is not told.' : 'The other company has not published any books yet, so nothing of it is counted.'}`);
}
