/**
 * Company bonds: price, issue, weekly interest, coupons, repayment and default
 * (docs/plans/capital-markets.md, sections 4 and 8). A new issue is posted here and sold the week after (offers.ts).
 * A bond's price per cent of face already contains the interest earned so far. Prices follow the grade a company's
 * figures already earn (`marketGrade`), so nobody can buy ahead of a published rating on its way up.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { BBB, CCC, D, F, GRADE_NAMES, termsOf } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { governmentPaidOnBond } from './absence.ts';
import type { Bond, BondOffer, CapitalBook, Portfolio } from './capital.ts';
import { blockCost, clearance, countOf, creditAssets, creditLimit, debtRoom, stockClearance } from './company.ts';
import { bondRelief } from './executives.ts';
import { computerRun, keyOf, marketGrade, taxOwedOf, weeklyCosts, weeksOnBooks } from './credit.ts';
import { equity, post } from './ledger.ts';
import { unbookedTax } from './periods.ts';
import type { Account } from './ledger.ts';
import { companyById, computersOf, humansOf, nameOfId, worldOf } from './realm.ts';
import { researchWorth } from './researchSale.ts';
import type { GameState } from './state.ts';
import { badChoice, badFields } from './validate.ts';

const QUARTER = K.ticksPerMonth * 3;
const usd = (cents: number) => `$${Math.floor(cents / 100).toLocaleString('en-US')}`;
/** Rounded down to whole lots, never below 0. */
export const lots = (cents: number) => Math.max(0, Math.floor(cents / F.bondLot) * F.bondLot);
/** Rounded-down part of an amount, exact for any size. */
export function shareOf(amount: number, part: number, whole: number): number {
  return whole > 0 ? Number((BigInt(amount) * BigInt(part)) / BigInt(whole)) : 0;
}
const gradeOf = (s: GameState): Grade => s.credit?.grade ?? BBB;
export const bondsIssuedBy = (book: CapitalBook, key: string): Bond[] => book.bonds.filter((b) => b.issuer === key);
export const companyOf = (s: GameState, key: string): GameState | undefined => companyById(worldOf(s), key);
export function portfolioOf(s: GameState): Portfolio {
  return (s.personal.portfolio ??= { shares: {}, bonds: {}, bought: 0, sold: 0, coupons: 0, dividends: 0, gains: 0, ownSales: 0 });
}

/** What the founder of a company holds themselves: thousandths of a share of another company, or cents of a bond's face. */
export const sharesHeldBy = (c: GameState, key: string): number => c.personal.portfolio?.shares[key]?.n ?? 0;
export const bondsHeldBy = (c: GameState, id: number): number => c.personal.portfolio?.bonds[id]?.face ?? 0;
/** A founder, named by the company they run, and what they hold of something. */
export interface Stake { c: GameState; n: number }
const stakes = (s: GameState, held: (c: GameState) => number): Stake[] => humansOf(worldOf(s)).map((c) => ({ c, n: held(c) })).filter((x) => x.n > 0);
/** Every founder who holds shares of another person's or a computer-run company, or a bond, in the order of the realm. Together they hold its `held.personal`. */
export const shareholders = (s: GameState, key: string): Stake[] => stakes(s, (c) => sharesHeldBy(c, key));
export const bondholders = (s: GameState, id: number): Stake[] => stakes(s, (c) => bondsHeldBy(c, id));
/** Shares an amount out by what each holds, to the last cent: everyone's part is rounded down, and the odd cents go one each from the first on. */
export function splitAmong(amount: number, holders: Stake[]): number[] {
  const all = holders.reduce((a, x) => a + x.n, 0), parts = holders.map((x) => shareOf(amount, x.n, all));
  let odd = all > 0 ? amount - parts.reduce((a, b) => a + b, 0) : 0;
  holders.forEach((x, i) => { if (odd > 0 && BigInt(parts[i]) * BigInt(all) < BigInt(amount) * BigInt(x.n)) { parts[i]++; odd--; } });
  return parts;
}

// --- price ----------------------------------------------------------------------------------
/** Yearly interest investors ask for, in basis points. */
export function requiredBp(grade: Grade, weeksLeft: number): number {
  return 10000 * K.baseRate + termsOf(grade).bondBp + (F.termBpPerYear * weeksLeft) / K.ticksPerYear;
}
/** Interest paid each quarter on an issue, in cents. */
export function quarterCoupon(b: { face: number; couponBp: number }): number {
  return Math.round((b.face * b.couponBp) / 40000);
}
/** Price per cent of face that gives this yearly yield. */
export function priceAt(couponBp: number, weeksLeft: number, yieldBp: number): number {
  const q = 1 + yieldBp / 40000;
  let p = Math.pow(q, -weeksLeft / QUARTER);
  for (let w = weeksLeft; w > 0; w -= QUARTER) p += (couponBp / 40000) * Math.pow(q, -w / QUARTER);
  return p;
}
/** Yearly yield in basis points at a price per cent of face. */
export function yieldAt(couponBp: number, weeksLeft: number, price: number): number {
  let lo = 0, hi = 100_000;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (priceAt(couponBp, weeksLeft, mid) > price) lo = mid; else hi = mid; }
  return hi;
}
/** Middle price per cent of face today, before what trading has done to it. A company in default is priced on what holders would recover. */
export function fairPrice(s: GameState, b: Bond): number {
  const c = companyOf(s, b.issuer);
  if (!c) return 0;
  const grade = marketGrade(c), left = Math.max(0, b.matures - s.tick);
  return grade === D ? recoveryShare(c) : priceAt(b.couponBp, left, requiredBp(grade, left) - (b.reliefBp ?? 0));
}
export const midPrice = (s: GameState, b: Bond): number => fairPrice(s, b) * (1 + b.pressure);

// --- failure ----------------------------------------------------------------------------------
/** What investors pay for a bond a company has to give up, at the price published this week. */
export const bidOf = (b: Bond, face: number): number => Math.max(0, Math.floor(face * (b.mark ?? 1) * (1 - F.bondHalfSpread)));
/** The same for all the bonds a company holds. */
export function heldBondsBid(c: GameState): number {
  return Object.entries(c.bondsOwned ?? {}).reduce((a, [id, h]) => a + bidOf(c.capital!.bonds.find((b) => b.id === Number(id))!, h.face), 0);
}
export interface Waterfall { buildings: number; stock: number; pot: number; paid: Partial<Record<Account, number>>; left: number }
/** Who would get what if the company were wound up today. Changes nothing. */
export function waterfallOf(c: GameState): Waterfall {
  const buildings = clearance(c, true).total;
  const stock = c.ai ? c.ledger.inventory : stockClearance(c, true), pot = Math.max(0, buildings + stock + heldBondsBid(c) + researchWorth(c) + c.ledger.cash);
  const paid: Waterfall['paid'] = {};
  let left = pot;
  for (const group of F.waterfall) {
    const owed = group.map((a) => Math.max(0, -c.ledger[a]));
    const total = owed.reduce((a, b) => a + b, 0), pay = Math.min(left, total);
    const parts = owed.map((o) => shareOf(pay, o, total));
    parts[0] += pay - parts.reduce((a, b) => a + b, 0);
    group.forEach((a, i) => { paid[a] = parts[i]; });
    left -= pay;
  }
  return { buildings, stock, pot, paid, left };
}
/** The part of their claim bondholders would get back, at most 1. */
export function recoveryShare(c: GameState): number {
  const owed = -(c.ledger.bonds + c.ledger.bondInterest);
  if (owed <= 0) return 1;
  const { paid } = waterfallOf(c);
  return Math.min(1, ((paid.bonds ?? 0) + (paid.bondInterest ?? 0)) / owed);
}

// --- money to holders ----------------------------------------------------------------------------
/** Splits a payment by face between founders, companies, the government and the pool, which gets the odd cents. `closes` ends the issue; `principal` is then all that comes back for the face. */
export function payHolders(book: CapitalBook, b: Bond, interest: number, principal: number, closes: CapitalBook['closed'][number]['how'] | null, tick: number, lossFace = 0): void {
  const coupon = shareOf(interest, b.held.personal, b.face), back = shareOf(principal, b.held.personal, b.face);
  let toPool = interest - coupon + (principal - back);
  for (const [to, face] of Object.entries(b.held.companies ?? {})) {
    const part = shareOf(interest, face, b.face), whole = shareOf(principal, face, b.face);
    toPool -= part + whole;
    book.dues.push({ bond: b.id, coupon: part, principal: whole, closes: closes !== null, to });
  }
  if (b.held.gov) {
    const part = shareOf(interest, b.held.gov, b.face), whole = shareOf(principal, b.held.gov, b.face);
    toPool -= part + whole;
    book.dues.push({ bond: b.id, coupon: part, principal: whole, closes: closes !== null, gov: true });
  }
  book.pool.cash += toPool;
  book.pool.income += toPool - (closes ? b.poolCost : 0);
  if (b.held.personal > 0) {
    book.dues.push({ bond: b.id, coupon, principal: back, closes: closes !== null });
    book.personalDue += coupon + back;
  }
  if (!closes) return;
  book.bonds.splice(book.bonds.indexOf(b), 1);
  book.closed.push({ id: b.id, issuer: b.issuer, how: closes, tick, lossFace });
  if (book.closed.length > F.closedKept) book.closed.splice(0, book.closed.length - F.closedKept);
}
/** Pays founders and companies what bonds brought in. One company's books close without sight of another's, so payments wait here. What founders get of a bond waits in one sum and is shared out by what each holds. */
export function settleDues(s: GameState): void {
  const book = s.capital;
  if (!book?.dues.length) return;
  for (const d of book.dues) {
    if (d.gov) { governmentPaidOnBond(s, d.bond, d.coupon, d.principal, d.closes); continue; }
    if (d.to !== undefined) {
      const c = companyOf(s, d.to)!, cost = d.closes ? c.bondsOwned![d.bond].cost : 0, gain = d.principal - cost;
      if (d.coupon) post(c.ledger, { cash: d.coupon, bondIncome: -d.coupon }, c.cf, 'operating');
      if (d.closes) {
        post(c.ledger, { cash: d.principal, bondsHeld: -cost, bondIncome: -gain }, c.cf, 'investing');
        delete c.bondsOwned![d.bond];
        if (!Object.keys(c.bondsOwned!).length) delete c.bondsOwned;
        if (gain < 0 && !c.ai) c.exceptions.push({ level: 'bad', role: 'CFO', amount: -gain, text: 'Lost money on a bond', note: 'Its issuer failed and could not pay all of it back.' });
      }
      c.tax.ytdPretax += d.coupon + gain;
      continue;
    }
    const holders = bondholders(s, d.bond), coupons = splitAmong(d.coupon, holders), principals = splitAmong(d.principal, holders);
    book.personalDue -= d.coupon + d.principal;
    holders.forEach(({ c }, i) => {
      const p = portfolioOf(c);
      c.personal.cash += coupons[i] + principals[i];
      p.coupons += coupons[i];
      if (!d.closes) return;
      p.sold += principals[i];
      p.gains += principals[i] - p.bonds[d.bond].cost;
      delete p.bonds[d.bond];
    });
  }
  book.dues = [];
}

// --- issue ---------------------------------------------------------------------------------------
export interface BondOrder { face: number; termTicks: number; couponBp: number; mode: 'all' | 'partial' }
export type BondLimit = 'demand' | 'debtCap' | 'poolWeek' | 'poolShare';
const LIMIT_WHY: Record<BondLimit, string> = {
  demand: 'Investors will not hold more of this company\'s debt at this rating and coupon.',
  debtCap: 'The credit line and bonds together would pass the most this rating allows.',
  poolWeek: 'Investors have no more money for new issues this week.',
  poolShare: 'One issue may take only a small part of what investors have.',
};
export interface BondQuote {
  floorBp: number;
  /** What investors would buy, before and after the order's own size. */
  most: number; sold: number;
  /** Cents of face each limit allows; `binding` is the tightest. */
  limits: Record<BondLimit, number>; binding: BondLimit; why: string;
  /** Unpaid tax is holding investors back. */
  taxHit: boolean;
  fee: number; netCash: number; quarterly: number;
  /** Why investors would not buy all of it. Companies' standing orders may take the rest. */
  note: string | null;
  error: string | null;
}
/** The lowest coupon investors accept for a new issue. A finance chief they trust lowers it, and the bond keeps that for as long as it runs (`Bond.reliefBp`). */
export const floorBpOf = (s: GameState, termTicks: number): number => Math.ceil(requiredBp(gradeOf(s), termTicks) - bondRelief(s, gradeOf(s)) - 1e-9);
export const poolAssets = (book: CapitalBook): number => book.pool.cash + book.bonds.reduce((a, b) => a + b.poolCost, 0);
export const feeOn = (face: number): number => Math.round(face * F.bondFee);

/** What an issue would raise today. Changes nothing. `budget` replaces the pool's weekly money for computer-run issuers. */
export function bondQuote(s: GameState, o: BondOrder, budget?: number): BondQuote {
  const book = s.capital, grade = gradeOf(s), terms = termsOf(grade), l = s.ledger;
  const floorBp = grade < CCC ? floorBpOf(s, o.termTicks) : Infinity;
  const premium = Math.max(0, (o.couponBp - floorBp) / 100);
  const taxes = taxOwedOf(s), taxHit = taxes.bill > 0 || taxes.loan > 0;
  const appetite = terms.appetite * Math.min(F.premiumAppetiteMax, 1 + F.premiumAppetite * premium) * (taxHit ? F.taxAppetite : 1);
  const money = book ? Math.min(book.pool.cash, budget ?? book.pool.weekLeft) : 0;
  const limits: BondQuote['limits'] = {
    demand: lots(Math.floor(appetite * creditAssets(s)) + l.bonds),
    debtCap: lots(debtRoom(s)),
    poolWeek: lots(Math.floor(money / (1 - F.bondFee))),
    poolShare: lots(book ? Math.floor(F.poolIssueShare * poolAssets(book)) : 0),
  };
  const binding = (Object.keys(limits) as BondLimit[]).reduce((a, b) => (limits[b] < limits[a] ? b : a));
  const most = limits[binding], valid = Number.isSafeInteger(o.face) && o.face > 0;
  const sold = valid ? Math.min(lots(o.face), most) : 0, fee = feeOn(sold);
  const error = !book ? 'There is no bond market in this realm'
    : grade === D ? 'A company in default cannot sell bonds'
    : grade >= CCC ? `Investors do not buy new bonds rated ${GRADE_NAMES[grade]}`
    : s.credit?.missed ? 'Bond money that is overdue has to be paid first'
    : !F.bondTerms.includes(o.termTicks) ? 'Bonds run for five or ten years'
    : o.termTicks > F.bondTerms[0] && weeksOnBooks(s) < F.longBondWeeks ? 'A ten-year bond needs a year of books'
    : !valid || o.face % F.bondLot !== 0 ? `Bonds are sold in steps of ${usd(F.bondLot)}`
    : o.face < F.bondMin ? `An issue is at least ${usd(F.bondMin)}`
    : !Number.isInteger(o.couponBp) || o.couponBp < floorBp ? `Investors ask for at least ${(floorBp / 100).toFixed(2)}% a year`
    : o.couponBp > floorBp + F.maxPremiumBp ? `The coupon can be at most ${((floorBp + F.maxPremiumBp) / 100).toFixed(2)}% a year`
    : (book.offers ?? []).filter((x) => x.issuer === keyOf(s)).length >= F.bondOffers ? `A company can have ${F.bondOffers} offers open at most`
    // Nothing would come of the offer: what the rating allows is used up. Computer-run companies go on as they did.
    : !computerRun(s) && debtRoom(s) < 0 ? 'The company owes more than this rating allows'
    : null;
  const note = valid && sold < o.face ? `Investors would buy ${usd(most)} of this issue. ${LIMIT_WHY[binding]}` : null;
  return { floorBp, most, sold, limits, binding, why: LIMIT_WHY[binding], taxHit, fee, netCash: sold - fee, quarterly: quarterCoupon({ face: sold, couponBp: o.couponBp }), note, error };
}

/** Offers a new issue for sale at par. It is sold in the next week (`settleOffers`), to investors first and then to companies with a standing order. */
export function issueBond(s: GameState, o: BondOrder): string | null {
  const bad = badFields(o, { mode: badChoice(['all', 'partial']) }); // the quote checks the numbers
  if (bad) return bad;
  const q = bondQuote(s, o);
  if (q.error) return q.error;
  const book = s.capital!, id = book.nextOfferId ?? 1;
  book.nextOfferId = id + 1;
  (book.offers ??= []).push({ id, issuer: keyOf(s), size: o.face, face: o.face, couponBp: o.couponBp, termTicks: o.termTicks, mode: o.mode, posted: s.tick });
  return null;
}
/**
 * Books the sale of `face` of an offer: the issuer gets it less the fee, and the investors pay for the part they take and keep
 * the fee for arranging it. The caller books what companies take, at par. A playable bank or credit fund would go ahead of the
 * investors here, with its own rate and ledger.
 */
export function fillBond(issuer: GameState, o: BondOffer, face: number, byPool: number, fee: number, tick: number): Bond {
  const { pool, bonds } = issuer.capital!, book = issuer.capital!;
  post(issuer.ledger, { cash: face - fee, interest: fee, bonds: -face }, issuer.cf, 'financing');
  issuer.tax.ytdPretax -= fee;
  pool.cash -= byPool - fee;
  pool.income += fee;
  pool.fees += fee;
  const b: Bond = {
    id: book.nextBondId++, issuer: keyOf(issuer), face, couponBp: o.couponBp, issued: tick, matures: tick + o.termTicks,
    gradeAtIssue: gradeOf(issuer), accrued: 0, overdue: 0, held: { pool: byPool, personal: 0 }, poolCost: byPool, pressure: 0, grade: gradeOf(issuer), mark: 1,
  };
  const relief = bondRelief(issuer, gradeOf(issuer));
  if (relief > 0) b.reliefBp = relief;
  bonds.push(b);
  return b;
}

// --- weekly interest, coupons and repayment ----------------------------------------------------------
/** The credit line that may go into bond money. Repaying principal frees its own room under the debt cap. */
function creditFor(s: GameState, principal: number): number {
  return Math.max(0, Math.min(creditLimit(s) + s.ledger.revolver, debtRoom(s) + principal));
}
/** Pays interest, principal and any premium from cash and the credit line, never the overdraft. False, with nothing paid, when they fall short. */
function payFromFunds(s: GameState, interest: number, principal: number, premium = 0): boolean {
  const l = s.ledger, due = interest + principal + premium;
  if (due > l.cash + creditFor(s, principal)) return false;
  const draw = due - l.cash;
  if (draw > 0) post(l, { cash: draw, revolver: -draw }, s.cf, 'financing');
  if (interest) post(l, { bondInterest: interest, cash: -interest }, s.cf, 'operating');
  if (principal) post(l, { bonds: principal, interest: premium, cash: -(principal + premium) }, s.cf, 'financing');
  return true;
}
/** One week of a company's own bonds, inside its weekly close and before income tax. */
export function bondWeek(c: GameState, tick: number): void {
  const book = c.capital;
  if (!book || !c.ledger.bonds) return;
  let missed: number | null = null;
  for (const b of bondsIssuedBy(book, keyOf(c))) {
    const age = tick - b.issued, k = ((age - 1) % QUARTER) + 1, coupon = quarterCoupon(b), ended = tick >= b.matures;
    const late = b.overdue + (tick > b.matures ? b.face : 0);
    const penalty = late ? Math.round((late * F.missedPenaltyBp) / 10000 / K.ticksPerYear) : 0;
    const accrual = Math.floor((coupon * k) / QUARTER) - Math.floor((coupon * (k - 1)) / QUARTER) + penalty;
    if (accrual) post(c.ledger, { interest: accrual, bondInterest: -accrual });
    b.accrued += accrual;
    b.overdue += penalty;
    const interest = ended || k === QUARTER ? b.accrued : b.overdue, principal = ended ? b.face : 0;
    if (!interest && !principal) continue;
    if (payFromFunds(c, interest, principal)) {
      b.accrued -= interest;
      b.overdue = 0;
      payHolders(book, b, interest, principal, ended ? 'repaid' : null, tick);
    } else { b.overdue = interest; missed ??= b.id; }
  }
  if (!c.credit) return;
  if (missed === null) delete c.credit.missed; else c.credit.missed ??= { bond: missed, tick };
}

/** What repaying an issue early would cost now. */
export function callQuote(s: GameState, id: number): { principal: number; interest: number; premium: number; total: number } | null {
  const b = s.capital?.bonds.find((x) => x.id === id && x.issuer === keyOf(s));
  if (!b) return null;
  const left = b.matures - s.tick, term = b.matures - b.issued;
  const third = Math.min(F.callPremium.length - 1, Math.floor(((s.tick - b.issued) * F.callPremium.length) / term));
  const premium = left <= F.callFreeWeeks ? 0 : Math.round(b.face * F.callPremium[third]);
  return { principal: b.face, interest: b.accrued, premium, total: b.face + b.accrued + premium };
}
/** Repays a whole issue early. It is the only way a company can retire its own bonds. */
export function callBond(s: GameState, id: number): string | null {
  const q = callQuote(s, id);
  if (!q) return 'No such bond';
  const book = s.capital!, b = book.bonds.find((x) => x.id === id)!;
  if (!payFromFunds(s, q.interest, q.principal, q.premium)) return `Not enough cash or credit: needs ${usd(q.total)}`;
  s.tax.ytdPretax -= q.premium;
  payHolders(book, b, q.interest, q.principal + q.premium, 'called', s.tick);
  settleDues(s);
  if (s.credit?.missed && !bondsIssuedBy(book, keyOf(s)).some((x) => x.overdue > 0 || s.tick >= x.matures)) delete s.credit.missed;
  return null;
}

/** Pays bondholders from what is left in a wound-up company, all in the same proportion, and writes off the rest. */
export function settleBonds(s: GameState): void {
  const book = s.capital, l = s.ledger;
  if (!book || !l.bonds) return;
  const mine = bondsIssuedBy(book, keyOf(s)), owed = -(l.bonds + l.bondInterest), pot = Math.min(owed, Math.max(0, l.cash));
  const paid = mine.map((b) => shareOf(pot, b.face + b.accrued, owed));
  // Rounding leaves fewer cents than there are issues; they go to the oldest issues that are still short.
  let spare = pot - paid.reduce((a, b) => a + b, 0);
  mine.forEach((b, i) => { const add = Math.min(spare, b.face + b.accrued - paid[i]); paid[i] += add; spare -= add; });
  mine.forEach((b, i) => {
    const principal = Math.min(b.face, paid[i]), interest = paid[i] - principal;
    if (interest) post(l, { bondInterest: interest, cash: -interest }, s.cf, 'operating');
    if (principal) post(l, { bonds: principal, cash: -principal }, s.cf, 'financing');
    const loss = b.face + b.accrued - paid[i];
    if (loss) post(l, { bonds: b.face - principal, bondInterest: b.accrued - interest, disposal: -loss });
    payHolders(book, b, interest, principal, loss ? 'defaulted' : 'repaid', s.tick, b.face - principal);
  });
  settleDues(s);
}

/** All the tax the company owes now: last year's bill, the tax loan, and this year's so far with what was earned since the last week closed. */
export const taxOwedNow = (s: GameState): number => taxOwedOf(s).total + unbookedTax(s);
/** Why a payment to owners would break a promise to bondholders or to the government, or null. The tax owed has to stay in cash. `drawn` is the part of it that would first be drawn on the credit line. */
export function dividendRefusal(s: GameState, amount: number, drawn = 0): string | null {
  const grade = gradeOf(s), grant = s.founder?.run.grant ?? 0;
  if (grade === D) return 'A company in default cannot pay its owners';
  if (grant && equity(s.ledger) - amount < grant) return 'The government\'s restart grant has to stay in the company';
  const taxes = taxOwedNow(s);
  if (taxes > 0 && s.ledger.cash + drawn - amount < taxes) return `This would leave less cash than the $${Math.round(taxes / 100).toLocaleString('en-US')} of tax the company owes`;
  const lender = s.ledger.bonds ? 'Bondholders do' : s.ledger.acquisitionLoan ? 'The takeover lender does' : 'The government does';
  if (!s.ledger.bonds && !s.ledger.acquisitionLoan && !s.ledger.absenceLoan) return null;
  if (s.credit?.missed) return 'Bondholders have to be paid what is overdue first';
  if (grade > 4) return `${lender} not allow payments to owners at a ${GRADE_NAMES[grade]} rating`;
  const debt = drawn - (s.ledger.revolver + s.ledger.bonds + s.ledger.acquisitionLoan + s.ledger.absenceLoan);
  if (debt > termsOf(grade).debtCap * (creditAssets(s) + drawn - amount)) return `${lender} not allow it: debt would be too high for what is left in the company`;
  return null;
}

// --- computer-run issuers --------------------------------------------------------------------------
/** What growing its full buildings would cost a company, counting only steps its cash is too thin to pay in full. */
export function blockedGrowth(c: GameState): number {
  let sum = 0;
  for (const f of c.facilities) {
    if (f.lastUtil <= K.aiGrowAbove) continue; // the same test and step as `rivalStep`
    const cost = blockCost(f.recipe, 1, 1) * Math.max(1, Math.round(countOf(f) * K.aiGrowStep));
    if (cost >= c.ledger.cash * K.aiGrowCashShare) sum += cost;
  }
  return sum;
}
/** The quarter's new bond offers of the computer-run companies. Investors have their own money for them. */
export function rivalIssues(s: GameState, tick: number): void {
  const book = s.capital;
  if (!book || F.rivalBonds === 'off') return;
  const sell = (c: GameState, want: number) => {
    const face = lots(want);
    if (face < F.bondMin || gradeOf(c) >= CCC) return;
    issueBond(c, { face, termTicks: F.bondTerms[0], couponBp: floorBpOf(c, F.bondTerms[0]) + F.rivalPremiumBp, mode: 'partial' });
  };
  for (const c of computersOf(s)) {
    if (!computerRun(c)) continue;
    const grade = gradeOf(c);
    const due = bondsIssuedBy(book, keyOf(c)).filter((b) => b.matures === tick + QUARTER).reduce((a, b) => a + b.face, 0);
    if (due && grade <= 4 && c.ledger.cash < due + F.rivalRefinanceWeeks * weeklyCosts(c)) sell(c, due);
    if (F.rivalBonds !== 'grow' || grade > BBB) continue;
    const blocked = blockedGrowth(c);
    if (blocked > 0) sell(c, Math.min(2 * blocked, Math.floor(F.rivalBondCap * creditAssets(c)) + c.ledger.bonds));
  }
}

// --- views -------------------------------------------------------------------------------------------
export interface BondView {
  id: number; issuer: string; name: string; grade: Grade; gradeName: string; couponBp: number; face: number;
  issued: number; matures: number; weeksLeft: number; accrued: number; overdue: number;
  /** Middle price per $100 of face, and the yearly yield it gives. */
  price: number; yieldBp: number;
  /** Face held by investors, which is what the founder can buy, and by the founder who looks. */
  pool: number; mine: number;
}
function viewOf(s: GameState, b: Bond): BondView {
  const grade = gradeOf(companyOf(s, b.issuer) ?? s), weeksLeft = Math.max(0, b.matures - s.tick), price = midPrice(s, b);
  return {
    id: b.id, issuer: b.issuer, name: `${b.issuer === keyOf(s) ? 'Your company' : nameOfId(worldOf(s), b.issuer)} ${(b.couponBp / 100).toFixed(2)}%`, grade, gradeName: GRADE_NAMES[grade],
    couponBp: b.couponBp, face: b.face, issued: b.issued, matures: b.matures, weeksLeft, accrued: b.accrued, overdue: b.overdue,
    price: price * 100, yieldBp: weeksLeft > 0 ? yieldAt(b.couponBp, weeksLeft, price) : 0, pool: b.held.pool, mine: bondsHeldBy(s, b.id),
  };
}
export const bondsOf = (s: GameState, key = keyOf(s)): BondView[] => (s.capital ? bondsIssuedBy(s.capital, key).map((b) => viewOf(s, b)) : []);
export const bondBoard = (s: GameState): BondView[] => (s.capital?.bonds ?? []).map((b) => viewOf(s, b));
