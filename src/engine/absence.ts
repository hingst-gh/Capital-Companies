/**
 * What the government does for the company of a player who stays away (see freeze.ts): the loan it gives, and the shares and bonds it holds
 * for a while. It is a record of the world, kept with the rest of the government's money (`gov.absence`), so that every cent it puts in
 * or takes out can be traced. A world in which nobody has ever been frozen has none.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import type { CapitalBook } from './capital.ts';
import { post } from './ledger.ts';
import { companiesOf, worldOf } from './realm.ts';
import { working } from './statements.ts';
import type { GameState } from './state.ts';
import { badNumber } from './validate.ts';

/** What the government paid for: the debts a company had when it froze, the lanes and terminals others use, a tax bill, or anything else. */
export type AdvanceKind = 'debts' | 'lanes' | 'terminals' | 'tax';
export interface Advance { company: string; why: AdvanceKind; amount: number }
/** Money in cents, to date. What is owed to it is `lent` + `interest` - `repaid` - `writtenOff`; what it holds cost `bought` - `sold` + `gains`. */
export interface AbsenceBook {
  lent: Record<AdvanceKind, number>; interest: number; repaid: number; writtenOff: number;
  bought: number; sold: number; gains: number;
  /** Dividends and bond interest on what it holds. */
  income: number;
  /** Shares it holds, by company: in thousandths, and how many it sells in a week. */
  shares: Record<string, { n: number; cost: number; step: number }>;
  bonds: Record<number, { face: number; cost: number }>;
  /** What it paid out for companies in the week `tick`, for the report on that week. */
  week: { tick: number; advances: Advance[] };
}
/** A debt the government took over, with the yearly rate it stood at. */
export interface ReplacedDebt { kind: 'creditLine' | 'overdraft' | 'takeoverLoan' | 'taxLoan' | 'taxBill' | 'bond' | 'bondInterest'; amount: number; rate: number }
/** Something the government bought: `units` in thousandths of a share or cents of face, `price` in cents for a whole share or for $100 of face. */
export interface SoldHolding { kind: 'share' | 'bond'; companyId: string; name: string; units: number; price: number; proceeds: number }
/** What happened to a company while its player was away. Kept until the first week after they are back. */
export interface AbsenceRecord {
  /** The last week before it stood still, and the last week it did. */
  since: number; back?: number;
  /** Survey finds that went on the public list. */
  finds: number;
  /** What the government lent for, after the freeze, and what the company's own cash paid for the same. Both are what a week cost beyond the fees it brought. */
  paid: Record<Exclude<AdvanceKind, 'debts'>, number>;
  spent: Record<Exclude<AdvanceKind, 'debts'>, number>;
  replaced: ReplacedDebt[];
  /** What was still owed of the loan for an earlier absence. Absent when nothing was. */
  before?: { amount: number; rate: number };
  /** The company's own cash that went to these debts, and what it was left with of it: while it stands still, it never spends more of it. Absent until the first frozen week. */
  company?: { toDebts: number; kept: number };
  /** The founder's own cash that went to these debts, and the entry tax on it. Absent when there was none. */
  personal?: { toDebts: number; entryTax: number };
  /** What the government bought of the founder and of the company. Absent until the first frozen week. */
  sold?: { personal: SoldHolding[]; company: SoldHolding[] };
}
/** The loan's terms. Its balance is in the ledger. */
export interface AbsenceTerms { /** Yearly. */ rate: number; /** Weeks before the first payment. */ graceLeft: number }

/** What a week's payment on an amortising loan is: interest on what is owed, and an equal part of it for each week left. */
export function loanWeek(owed: number, t: { rate: number; ticksLeft: number }): { interest: number; principal: number } {
  return { interest: Math.round((owed * t.rate) / K.ticksPerYear), principal: t.ticksLeft <= 1 ? owed : Math.round(owed / t.ticksLeft) };
}

/**
 * What a company pays back of an absence loan in a week, beside the interest: a part of what it earned in an average week of its last
 * closed month, after all interest and before tax. Nothing when it earned nothing, so the loan never asks for more than was there before
 * the company went away. Weeks it stood still are not counted, nor is what it made or lost on buildings sold.
 */
export function absencePrincipal(c: GameState, owed: number): number {
  const rests = c.rests ?? [], last = c.history.filter((h) => !rests.some((r) => h.tick > r.from && h.tick < (r.to ?? Infinity))).at(-1);
  if (!last) return 0;
  const t = working({ ...c, tick: last.tick, ledger: last.ledger, history: c.history.filter((h) => h.tick <= last.tick), rests: rests.filter((r) => r.to !== undefined && r.to <= last.tick) }, K.ticksPerMonth);
  const earned = (t.income.ebit - t.income.disposal - t.income.interest) / Math.max(1, t.toTick - t.fromTick);
  return Math.min(owed, Math.max(0, Math.round(earned * K.absenceLoanProfitShare)));
}
/** What is to come on an absence loan if `principal` is paid back each week: the first payment, after the interest of the weeks of grace has joined the loan, and the interest of `weeks` weeks. */
export function loanAhead(owed: number, t: AbsenceTerms, principal: number, weeks: number = K.ticksPerYear): { first: number; firstPrincipal: number; interest: number } {
  let left = owed, total = 0;
  const week = (): number => Math.round((left * t.rate) / K.ticksPerYear);
  for (let n = 0; n < t.graceLeft; n++) { const interest = week(); left += interest; if (n < weeks) total += interest; }
  const firstPrincipal = Math.min(left, principal), first = week() + firstPrincipal;
  for (let n = t.graceLeft; n < weeks && left > 0; n++) { total += week(); left -= Math.min(left, principal); }
  return { first, firstPrincipal, interest: total };
}

export const newAbsenceBook = (): AbsenceBook => ({
  lent: { debts: 0, lanes: 0, terminals: 0, tax: 0 }, interest: 0, repaid: 0, writtenOff: 0, bought: 0, sold: 0, gains: 0, income: 0, shares: {}, bonds: {}, week: { tick: 0, advances: [] },
});
/** The government's record of this, made when it is first needed. */
export function absenceBook(any: GameState): AbsenceBook {
  const w = worldOf(any) as GameState, gov = (w.gov ??= { wagesPaid: 0, benefitsPaid: 0, taxesReceived: 0 });
  return (gov.absence ??= newAbsenceBook());
}
/** What the government paid out for companies in the last week. */
export const advancesOf = (w: GameState): Advance[] => (w.gov?.absence?.week.tick === w.tick ? w.gov.absence.week.advances : []);

// --- the loan ---------------------------------------------------------------------------------
/** The rate at which the government lends for unpaid tax: the least it asks for anything it pays while a company is frozen. */
export const taxLoanRate = (): number => K.baseRate + K.taxLoanSpread;
/** The government lends a company money, in the week `tick`. The loan has one rate: the average of everything in it. Without `rate` it is the loan's own, and at least that of a tax loan. */
export function lendToAbsent(c: GameState, why: AdvanceKind, amount: number, tick: number, rate?: number): void {
  if (amount <= 0) return;
  const l = c.ledger, book = absenceBook(c), owed = -l.absenceLoan, t = (c.absenceLoan ??= { rate: 0, graceLeft: K.absenceGraceTicks });
  t.rate = (owed * t.rate + amount * (rate ?? Math.max(t.rate, taxLoanRate()))) / (owed + amount);
  post(l, { cash: amount, absenceLoan: -amount }, c.cf, 'financing');
  book.lent[why] += amount;
  if (c.absence && why !== 'debts') c.absence.paid[why] += amount;
  if (book.week.tick !== tick) book.week = { tick, advances: [] };
  book.week.advances.push({ company: c.id, why, amount });
}
/**
 * Cash of the company, with what its founder has put in, has paid `paid` of the debts, so the government never lent that part. `old` of it
 * was a loan from an earlier absence, which is paid back instead. `rate` is what the rest costs.
 */
export function ownShare(c: GameState, paid: number, old: number, rate: number): void {
  const book = absenceBook(c), fresh = paid - old, at = book.week.advances.findIndex((a) => a.company === c.id && a.why === 'debts');
  post(c.ledger, { absenceLoan: paid, cash: -paid }, c.cf, 'financing');
  book.repaid += old; book.lent.debts -= fresh;
  if (fresh && (book.week.advances[at].amount -= fresh) === 0) book.week.advances.splice(at, 1);
  if (c.ledger.absenceLoan === 0) delete c.absenceLoan; else c.absenceLoan!.rate = rate;
}
/** One week of the loan of a company that runs again: interest joins it until the first payment is due, and is paid with a part of the loan from then on. It has no last week. What cash does not cover goes to the credit line and the overdraft, and from there to default, like any other payment. */
export function absenceWeek(c: GameState): void {
  const l = c.ledger, t = c.absenceLoan;
  if (!t || l.absenceLoan >= 0) return;
  const book = absenceBook(c), interest = Math.round((-l.absenceLoan * t.rate) / K.ticksPerYear);
  book.interest += interest;
  if (t.graceLeft > 0) {
    if (interest) post(l, { interest, absenceLoan: -interest });
    t.graceLeft--;
    return;
  }
  if (interest) post(l, { interest, cash: -interest }, c.cf, 'operating');
  const principal = absencePrincipal(c, -l.absenceLoan);
  if (principal) post(l, { absenceLoan: principal, cash: -principal }, c.cf, 'financing');
  book.repaid += interest + principal;
  if (l.absenceLoan === 0) delete c.absenceLoan;
}
/** Pays off part or all of the loan early, from cash. */
export function repayAbsenceLoan(c: GameState, amount: number): string | null {
  const bad = badNumber(amount);
  if (bad) return bad;
  const pay = Math.min(Math.round(amount), -c.ledger.absenceLoan);
  if (!(pay > 0)) return 'Nothing to repay';
  if (pay > c.ledger.cash) return 'Not enough corporate cash';
  post(c.ledger, { absenceLoan: pay, cash: -pay }, c.cf, 'financing');
  settleLoan(c, pay, 0);
  return null;
}
/** Books what came back of a loan, and what was lost of it in a company that ended. The caller has posted both. */
export function settleLoan(c: GameState, paid: number, lost: number): void {
  const book = absenceBook(c);
  book.repaid += paid; book.writtenOff += lost;
  if (c.ledger.absenceLoan === 0) delete c.absenceLoan;
}

// --- what it holds ------------------------------------------------------------------------------
/** The government takes over shares for cash. It sells an equal part of them each week. */
export function governmentTakesShares(any: GameState, key: string, n: number, cash: number): void {
  const book = absenceBook(any), at = (book.shares[key] ??= { n: 0, cost: 0, step: 0 });
  at.n += n; at.cost += cash; at.step += Math.ceil(n * K.governmentSellsPerWeek);
  book.bought += cash;
}
export function governmentTakesBond(any: GameState, id: number, face: number, cash: number): void {
  const book = absenceBook(any), at = (book.bonds[id] ??= { face: 0, cost: 0 });
  at.face += face; at.cost += cash;
  book.bought += cash;
}
/** The government is paid for some or all of its shares of a company. */
export function governmentSold(any: GameState, key: string, n: number, cash: number): void {
  const book = absenceBook(any), at = book.shares[key], cost = n >= at.n ? at.cost : Math.round(at.cost * (n / at.n));
  at.n -= n; at.cost -= cost;
  book.sold += cash; book.gains += cash - cost;
  if (at.n === 0) delete book.shares[key];
}
/** All of its shares of a company turn into `n` of another, at what they cost. */
export function governmentExchanges(any: GameState, from: string, to: string, n: number): void {
  const book = absenceBook(any), was = book.shares[from];
  if (!was) return;
  delete book.shares[from];
  if (n <= 0) { book.gains -= was.cost; return; } // too few to make a thousandth of a new share
  const at = (book.shares[to] ??= { n: 0, cost: 0, step: 0 });
  at.n += n; at.cost += was.cost; at.step += Math.max(1, Math.ceil((was.step * n) / was.n));
}
/** Interest on a bond it holds, and when the issue closes what came back of it. */
export function governmentPaidOnBond(any: GameState, id: number, coupon: number, principal: number, closes: boolean): void {
  const book = absenceBook(any);
  book.income += coupon;
  if (!closes) return;
  book.sold += principal; book.gains += principal - book.bonds[id].cost;
  delete book.bonds[id];
}

/** What does not add up between the government's record, the companies' books and the capital book, or null. */
export function absenceOff(s: GameState): string | null {
  const a = s.gov?.absence, companies = companiesOf(s), book: CapitalBook | undefined = s.capital;
  const owed = companies.reduce((n, c) => n - (c.ledger.absenceLoan ?? 0), 0);
  for (const c of companies) {
    if (c.ledger.absenceLoan > 0) return `${c.id} has lent to the government`;
    if ((c.ledger.absenceLoan < 0) !== !!c.absenceLoan) return `the absence loan of ${c.id} and its terms differ`;
  }
  const held = [...(book?.listings ?? []).map((x) => x.held.gov ?? 0), ...(book?.bonds ?? []).map((b) => b.held.gov ?? 0)];
  if (!a) return owed || held.some((n) => n) ? 'the government has no record of what it lent and holds' : null;
  const whole = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;
  if (![...Object.values(a.lent), a.interest, a.repaid, a.writtenOff, a.bought, a.sold, a.income].every(whole) || !Number.isSafeInteger(a.gains)) return 'the government\'s record of absences has a bad amount';
  const lent = Object.values(a.lent).reduce((x, y) => x + y, 0);
  if (owed !== lent + a.interest - a.repaid - a.writtenOff) return `absence loans come to ${owed}, and the government's record to ${lent + a.interest - a.repaid - a.writtenOff}`;
  const all = [...Object.values(a.shares), ...Object.values(a.bonds)];
  if (!all.every((h) => whole(h.cost))) return 'the government has a bad holding';
  if (all.reduce((n, h) => n + h.cost, 0) !== a.bought - a.sold + a.gains) return 'what the government holds does not add up';
  for (const [key, h] of Object.entries(a.shares)) if (!whole(h.n) || h.n === 0 || book?.listings.find((x) => x.key === key)?.held.gov !== h.n) return `the government's shares of ${key} differ`;
  for (const [id, h] of Object.entries(a.bonds)) if (!whole(h.face) || h.face === 0 || book?.bonds.find((b) => b.id === Number(id))?.held.gov !== h.face) return `the government's part of bond ${id} differs`;
  for (const x of book?.listings ?? []) if (x.held.gov !== undefined && a.shares[x.key]?.n !== x.held.gov) return `shares of ${x.key} are held by the government and not on its record`;
  for (const b of book?.bonds ?? []) if (b.held.gov !== undefined && a.bonds[b.id]?.face !== b.held.gov) return `bond ${b.id} is held by the government and not on its record`;
  return null;
}
/** Changes how much of something the government holds, and forgets the count when it is none. */
export function holdByGovernment(held: { gov?: number }, by: number): void {
  const n = (held.gov ?? 0) + by;
  if (n) held.gov = n; else delete held.gov;
}
/** A company whose debts the government has just paid is no longer late with any of them. */
export function clearArrears(c: GameState): void {
  if (!c.credit) return;
  delete c.credit.missed;
  c.credit.overdraftWeeks = 0;
}
