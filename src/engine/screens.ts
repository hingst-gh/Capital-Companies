/**
 * What the wealth, investing, skills, reset, funding and land screens show, and what each order on them would do.
 *
 * Everything here reads the game and changes nothing. Money is integer cents, share counts are in thousandths of a share (`SHARE`,
 * shown with `sharesText`), prices are per whole share and rounded to whole cents, and
 * percentages are plain ratios (0.05 = 5%). Rules live in the modules this one reads: a preview takes its figures from the same
 * quote the action uses, or runs the real action on a copy, so the two cannot drift apart. A `refusal` is the sentence the
 * action itself would return, or null when it would go through.
 */
import { absencePrincipal, loanAhead, loanWeek, repayAbsenceLoan } from './absence.ts';
import type { Climate, DistrictId } from '../data/cities.ts';
import { K } from '../data/constants.ts';
import { CCC, D, F, GRADE_NAMES, SHARE, sizeCeiling, termsOf } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { DISTRICT_IDS, LAND, homeDistrict, landUnits, roundUnits } from '../data/land.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import { borrow, inject, payDividend, repay } from './actions.ts';
import { bondBoard, bondQuote, bondsOf, callQuote, companyOf, dividendRefusal, taxOwedNow, fillBond, floorBpOf, issueBond, quarterCoupon, shareOf } from './bonds.ts';
import type { BondOrder } from './bonds.ts';
import { bondTradeQuote, portfolioView, roomThisWeek, shareBoard, shareTradeQuote, shareView, takeoverPreview } from './brokerage.ts';
import type { ControlStop } from './brokerage.ts';
import { complexity, creditAssets, creditAvailable, laborValueAt, machineCount, usesMachines } from './company.ts';
import { creditSpread } from './executives.ts';
import { computerRun, creditView, debtOf, keyOf, rerate, scoreOf } from './credit.ts';
import type { CreditView, ScoreParts } from './credit.ts';
import { climateSuits, districtOf, effectiveArea, landPrice, landValue, quoteLand, weeklyRent } from './districts.ts';
import { dateOf, equity } from './ledger.ts';
import type { CalendarDate } from './ledger.ts';
import { averageReserve } from './physical.ts';
import { entryFree, entryTax, fatigueAt, resetPreview, restAt, restartAllowance, strainAt } from './progression.ts';
import type { ResetPreview } from './progression.ts';
import { terminalLevels, terminalsOf } from './routes.ts';
import { buybackQuote, dividendsOfYear, followOnQuote, founderSaleQuote, holdersOf, ipoGates, isPublic, listingOf, splitPayment } from './shares.ts';
import type { IpoGate, ShareDeal, TenderQuote } from './shares.ts';
import { CONTINUING, SECURITIES, SPANS, SPAN_NAMES, continuingTaken, courseName, coursesOpen, enroll, industryRelief, newFounder, skillAt } from './skills.ts';
import type { Founder, Span, Spans } from './skills.ts';
import { companyNameOf } from './state.ts';
import type { GameState, LandHolding, Plot, Tenure } from './state.ts';
import { askRefusal, buyFromCompany, idleTax } from './land.ts';
import { canSurvey, plotsForSale, reviewCost, reviewSurvey, surveyBlock, surveyCost, surveyFinds, surveyLand, surveyLimitOf, surveyQuote, takeListed } from './survey.ts';
import { badPaying, callBond, callCheck, payCheck } from './paying.ts';
import type { Funds, Paying } from './paying.ts';
import type { SurveyQuote } from './survey.ts';
import { repayTakeoverLoan } from './takeover.ts';
import type { TakeoverPath } from './takeover.ts';
import type { TakeoverWarning } from './takeoverWarning.ts';
import { TERMINAL_NAME } from './terminals.ts';
import { companiesOf, copyCapital, copyOf, nameOfId, overParts, replaceCompanies, worldOf } from './realm.ts';

/** The seven industries in the order a screen lists them. */
export const INDUSTRY_NAMES: Record<IndustryDomain, string> = {
  MANUFACTURING_LOGISTICS: 'Manufacturing', FOOD_BEV_HOSPITALITY: 'Food', ENERGY_UTILITIES: 'Energy', TECH_SOFTWARE: 'Tech',
  REAL_ESTATE_CONSTRUCTION: 'Real estate', MEDIA_CREATIVE_RETAIL: 'Media and retail', FINANCIAL_SERVICES: 'Finance',
};
const INDUSTRIES = Object.keys(INDUSTRY_NAMES) as IndustryDomain[];
export const DISTRICT_NAMES: Record<DistrictId, string> = { downtown: 'Downtown', commercial: 'Commercial', industrial: 'Industrial', outskirts: 'Outskirts', harbor: 'Harbor', airfield: 'Airfield' };
export const CLIMATE_NAMES: Record<Climate, string> = {
  TEMPERATE: 'Temperate', CONTINENTAL: 'Continental', MEDITERRANEAN: 'Mediterranean', SUBTROPICAL: 'Subtropical', TROPICAL: 'Tropical', ARID_IRRIGATED: 'Dry, irrigated',
};

/** The part of a payment to all owners of the player's company that does not go to the founder. */
const outsidePart = (s: GameState, amount: number): number => { const x = listingOf(s); return x?.public ? amount - splitPayment(x, amount).founder : 0; };
const sum = <T>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((a, r) => a + of(r), 0);
const fundsOf = ({ cashShort, creditAvailable, canIssueBond }: Funds): Funds => ({ cashShort, creditAvailable, canIssueBond });
const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 0);
/** The founder, without creating one on an old save that has none. */
const founderIn = (s: GameState): Founder => s.founder ?? newFounder('');
/** The same game with the founder in place, for engine functions that would otherwise add one. */
const withFounder = (s: GameState): GameState => (s.founder ? s : { ...s, founder: newFounder('') });
/** A copy on which the player's money, loans, shares and studies can be moved without touching the game. Buildings and the other companies are shared with it, except the books of those that hold bonds, which a repayment pays: only actions that leave the rest alone may run on it. */
function trial(s: GameState): GameState {
  const host = worldOf(s) as GameState, capital = copyCapital(s.capital), at = companiesOf(host).indexOf(s);
  const own = (c: GameState): GameState => ({
    ...c, ledger: { ...c.ledger }, cf: { ...c.cf }, tax: { ...c.tax }, taxLoan: { ...c.taxLoan }, gov: c.gov && { ...c.gov, ...(c.gov.absence ? { absence: copyOf(c.gov.absence) } : {}) }, capital,
    personal: copyOf(c.personal), credit: copyOf(c.credit), founder: copyOf(founderIn(c)), bondsOwned: copyOf(c.bondsOwned), creditWeek: c.creditWeek && { ...c.creditWeek },
    history: [...c.history], exceptions: [...c.exceptions],
  });
  // Every founder is copied, as a payment to holders reaches each of them.
  const t = own(host);
  t.deals = undefined; // what is only tried is no deal, and the list itself would be shared
  // In a sealed world a write to any part of another company throws, and `tryOn` does it again on a full copy. So whoever holds nothing of ours needs no copy.
  const away = (c: GameState): boolean => { const p = c.personal.portfolio; return Object.isFrozen(c.ledger) && !p?.shares[keyOf(s)] && !Object.keys(p?.bonds ?? {}).length && !c.bondsOwned; };
  replaceCompanies(t, (c) => (c !== s && !c.ai && away(c) ? { ...overParts(c), capital } : !c.ai || c === s ? own(c) : c.bondsOwned ? { ...c, ledger: { ...c.ledger }, cf: { ...c.cf }, tax: { ...c.tax }, bondsOwned: copyOf(c.bondsOwned), exceptions: [...c.exceptions] } : c));
  return companiesOf(t)[at];
}
/** A copy on which the founder can take a course: it moves only their cash, their studies and what the government has received. `trial` copies every founder in the world, which is far too much for each course on a list. */
const studyTrial = (s: GameState, founder: Founder = founderIn(s)): GameState => ({ ...s, personal: { ...s.personal }, founder: structuredClone(founder), gov: s.gov && { ...s.gov } });
/** The largest whole number up to `most` that passes a test which, once failed, stays failed. 0 when none does. */
function largest(most: number, passes: (n: number) => boolean): number {
  if (most < 1) return 0;
  if (passes(most)) return most;
  let lo = 0, hi = most;
  while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (passes(mid)) lo = mid; else hi = mid; }
  return lo;
}

// --- the founder's stake ---------------------------------------------------------------------------
export interface OwnStake {
  listed: boolean;
  shares: number; held: number; part: number;
  /** Cents per whole share, or null for an unlisted company, which has no market price. */
  price: number | null;
  /** What it counts as in the founder's wealth: `market` once listed, `book` before that. */
  worth: number;
  market: number | null; book: number;
}
/**
 * The founder's part of their own company. A listed company counts at the market price, because that is what the shares trade
 * at. An unlisted one counts at book: nobody quotes a price for it. A company that owes more than it owns then counts below zero, as
 * in `founderNetWorth`, so the debt is not hidden.
 */
export function ownStake(s: GameState): OwnStake {
  const h = holdersOf(s), shares = h?.shares ?? F.privateShares, held = h?.founder ?? shares, listed = h?.public ?? false;
  const book = listed ? Math.floor(equity(s.ledger) * (held / shares)) : equity(s.ledger), mid = listed ? shareView(s, keyOf(s))!.mid : 0;
  const market = listed ? Math.floor((mid * held) / SHARE) : null;
  return { listed, shares, held, part: held / shares, price: listed ? Math.round(mid) : null, worth: market ?? book, market, book };
}

/** The tax on the founder's own cash going into this company, counted over the company's life. */
export interface EntryTaxView {
  /** All put in so far, what of it was tax, what may go in untaxed in all, and what is left of that. */
  putIn: number; paid: number; free: number; left: number;
}
export function entryTaxView(s: GameState): EntryTaxView {
  const g = withFounder(s), run = g.founder!.run, putIn = run.putIn ?? 0, free = entryFree(g);
  return { putIn, paid: run.entryTaxPaid ?? 0, free, left: Math.max(0, free - putIn) };
}

// --- moving money between the founder and the company ----------------------------------------------------
export interface DividendPreview {
  amount: number; refusal: string | null;
  /** The founder's part and what goes to outside holders; they add up to the amount. */
  toFounder: number; outside: number;
  perShare: number;
  companyCashAfter: number; ownCashAfter: number;
  /** The most that can be paid now, and what stops more when that is less than the company's cash. */
  most: number; limit: string | null;
  /** All the tax the company owes now, which has to stay in cash. */
  taxOwed: number;
}
/** What a dividend would do. */
export function dividendPreview(s: GameState, amount: number): DividendPreview {
  amount = Number.isFinite(amount) ? Math.round(amount) : 0;
  const h = holdersOf(s), pay = Math.max(0, amount), outside = outsidePart(s, pay), cash = Math.max(0, s.ledger.cash);
  const most = mostDividend(s);
  return {
    amount, refusal: payDividend(trial(s), amount), toFounder: pay - outside, outside, perShare: (pay * SHARE) / (h?.shares ?? F.privateShares),
    companyCashAfter: s.ledger.cash - pay, ownCashAfter: s.personal.cash + pay - outside, most, limit: most < cash ? dividendRefusal(s, most + 1) : null, taxOwed: taxOwedNow(s),
  };
}
export interface InjectPreview {
  amount: number; refusal: string | null;
  /** New shares a listed company gives for it. */
  newShares: number;
  partBefore: number; partAfter: number; companyCashAfter: number; ownCashAfter: number;
  /** Entry tax on this deposit and what then reaches the company. */
  tax: number; reaches: number;
  /** Before this deposit: what may still go in untaxed, what has gone in, and the entry tax already paid on that. */
  freeLeft: number; putIn: number; taxPaid: number;
}
/** The most the company could pay its owners now. */
const mostDividend = (s: GameState): number => largest(Math.max(0, s.ledger.cash), (n) => dividendRefusal(s, n) === null);
/** What putting the founder's own cash into the company would do. */
export function injectPreview(s: GameState, amount: number): InjectPreview {
  amount = Number.isFinite(amount) ? Math.round(amount) : 0;
  const t = trial(s), tax = entryTax(t, amount), { putIn, left: freeLeft, paid: taxPaid } = entryTaxView(s);
  const refusal = inject(t, amount), was = ownStake(s), now = ownStake(t);
  return { amount, refusal, newShares: now.shares - was.shares, partBefore: was.part, partAfter: now.part, companyCashAfter: t.ledger.cash, ownCashAfter: t.personal.cash, tax, reaches: Math.max(0, amount) - tax, freeLeft, putIn, taxPaid };
}
/** What selling new shares, or making a tender offer at a premium, would do: the engine's own quotes, with the cash each side is left with. */
export function newSharesPreview(s: GameState, shares: number): ShareDeal & { refusal: string | null; companyCashAfter: number } {
  const q = followOnQuote(s, shares);
  return { ...q, refusal: q.error, companyCashAfter: s.ledger.cash + q.cash };
}
/** A tender offer is paid with cash and as much of the credit line as `opts` allows. */
export function tenderPreview(s: GameState, shares: number, premium: number, opts: Paying = {}): TenderQuote & Funds & { refusal: string | null; companyCashAfter: number; /** Tax owed, which has to stay in cash. */ taxOwed: number } {
  const q = buybackQuote(s, shares, premium, opts.credit), funds = payCheck(s, q.cash, opts.credit);
  return { ...q, ...fundsOf(funds), refusal: badPaying(opts) ?? q.error, companyCashAfter: s.ledger.cash + (q.error ? 0 : funds.creditUsed) - q.cash, taxOwed: taxOwedNow(s) };
}

// --- ME, wealth ----------------------------------------------------------------------------------------
export interface WealthRow {
  kind: 'cash' | 'own' | 'share' | 'bond';
  /** Company key or bond number; empty for cash. */
  id: string; name: string;
  /** Shares held, or cents of a bond's face. 0 for cash. */
  units: number;
  /** Part of that company, or of that bond issue. Null for cash. */
  part: number | null;
  worth: number;
  /** The own company's stake at book, whatever it counts at. */
  book?: number;
  /** Part of the founder's net worth. */
  share: number;
  /** Cash it brought in over the last year (a bond: what its coupon pays in a year), and that against its worth. */
  income: number; yield: number | null;
  /** Weeks until a bond is paid back. */
  weeksLeft?: number;
}
export interface MoneyMove {
  id: 'inject' | 'dividend' | 'sell';
  /** Most possible now: cents, or shares when selling. */
  most: number;
  /** What doing that much does to the founder's cash and the company's, and the founder's part afterwards. */
  ownCash: number; companyCash: number; partAfter: number;
  /** Part of a dividend that goes to outside holders. */
  outsidePart: number;
  /** Entry tax inside the founder's cash put in. 0 for the others. */
  tax: number;
  /** Why nothing can be moved this way now. */
  refusal: string | null;
}
export interface WealthView {
  /** Whether the own stake counts at the market price or at book (see `ownStake`). */
  ownStakeAt: 'market' | 'book';
  rows: WealthRow[];
  /** Net worth: the rows added up. */
  total: number; income: number;
  ownCash: number; cashShare: number; companyCash: number;
  /** Gain on the holdings still owned, against what they cost. */
  gain: number; gainPct: number | null;
  /** Part of the government's restart grant that goes back when the company closes. It is still inside the company's worth. */
  grantOwed: number;
  /** The founder's cash in this company, and the dividends it paid them since it began. */
  entry: EntryTaxView; dividendsHere: number;
  moves: MoneyMove[];
}
/** Everything the founder owns. Holdings count at what they would sell for now, like everywhere else in the game. */
export function wealthView(s: GameState): WealthView {
  const p = portfolioView(s), own = ownStake(s);
  const paid = dividendsOfYear(s), outside = outsidePart(s, paid);
  const rows: WealthRow[] = [
    { kind: 'cash', id: '', name: 'Own cash', units: 0, part: null, worth: s.personal.cash, share: 0, income: 0, yield: null },
    { kind: 'own', id: keyOf(s), name: companyNameOf(s), units: own.held, part: own.part, worth: own.worth, book: own.book, share: 0, income: paid - outside, yield: null },
    ...p.shares.map((v): WealthRow => ({ kind: 'share', id: v.key, name: v.name, units: v.mine, part: v.stake, worth: v.worth, share: 0, income: shareOf(dividendsOfYear(companyOf(s, v.key)!), v.mine, v.shares), yield: null })),
    ...p.bonds.map((b): WealthRow => ({ kind: 'bond', id: String(b.id), name: `${nameOfId(worldOf(s), b.issuer)} bond`, units: b.mine, part: b.mine / b.face, worth: b.worth, share: 0, income: Math.round((b.mine * b.couponBp) / 10000), yield: null, weeksLeft: b.weeksLeft })),
  ];
  const total = sum(rows, (r) => r.worth);
  for (const r of rows) { r.share = ratio(r.worth, total); r.yield = r.kind === 'cash' || r.worth <= 0 ? null : r.income / r.worth; }
  return {
    ownStakeAt: own.listed ? 'market' : 'book', rows, total, income: sum(rows, (r) => r.income), ownCash: s.personal.cash, cashShare: rows[0].share, companyCash: s.ledger.cash,
    gain: p.worth - p.cost, gainPct: p.cost > 0 ? p.worth / p.cost - 1 : null, grantOwed: founderIn(s).run.grant ?? 0,
    entry: entryTaxView(s), dividendsHere: s.personal.dividends - founderIn(s).run.startDividends, moves: movesOf(s, own),
  };
}
function movesOf(s: GameState, own: OwnStake): MoneyMove[] {
  const put = injectPreview(s, s.personal.cash), most = put.refusal ? 0 : put.amount;
  const paying = dividendPreview(s, Math.max(1, mostDividend(s))), paid = paying.refusal ? 0 : paying.amount;
  // Control needs more than half, so the last share that can go is the one that still leaves that.
  const spare = own.held - Math.floor(F.controlShare * own.shares) - 1;
  const n = largest(Math.min(spare, founderSaleQuote(s, 1).most), (k) => founderSaleQuote(s, k).error === null), one = founderSaleQuote(s, 1), sale = n > 0 ? founderSaleQuote(s, n) : null;
  return [
    { id: 'inject', most, ownCash: -most || 0, companyCash: most - (most ? put.tax : 0), partAfter: put.partAfter, outsidePart: 0, tax: most ? put.tax : 0, refusal: put.refusal },
    { id: 'dividend', most: paid, ownCash: paid ? paying.toFounder : 0, companyCash: -paid || 0, partAfter: own.part, outsidePart: 1 - own.part, tax: 0, refusal: paying.refusal },
    { id: 'sell', most: n, ownCash: sale?.cash ?? 0, companyCash: 0, partAfter: sale?.founderAfter ?? own.part, outsidePart: 0, tax: 0, refusal: n > 0 ? null : one.error ?? 'Selling any shares would leave you with half of the company or less' },
  ];
}

// --- ME, investing ------------------------------------------------------------------------------------
export interface CompanyRow {
  key: string; name: string;
  /** Who runs it: the realm's computer, the player or another player. */
  runBy: 'computer' | 'you' | 'player';
  gradeName: string;
  /** Cents per share; 0 for a company that owes more than it is worth. */
  price: number; worthless: boolean;
  /** Change over a year (or since the oldest price kept) and dividends against the price; null when unknown. */
  yearChange: number | null; dividendYield: number | null;
  mine: number; part: number;
  /** Shares the founder could still buy this week. Always 0 for the own company. */
  canBuy: number;
  /** What is left under the ownership limit on computer-run companies, already counted in `canBuy`; null when there is no limit. */
  capRoom: number | null;
}
export interface BondRow {
  id: number; issuer: string; name: string; gradeName: string;
  /** Yearly interest on the face, and what it comes to at today's price if held to the end. */
  coupon: number; yield: number;
  weeksLeft: number; yearsLeft: number;
  /** Cents per $100 of face. */
  price: number;
  /** Cents of face: held by investors, which can be bought, and held by the founder. */
  onOffer: number; mine: number;
}
export interface BrokerageView {
  ownCash: number; holdings: number; cost: number; sellsFor: number; gain: number; gainPct: number | null;
  /** Dividends and bond interest received on these investments so far, over the founder's whole life. */
  received: number;
  companies: CompanyRow[]; bonds: BondRow[];
  /** Most of one company a buyer may buy in a week, as a part of its shares. */
  weeklyLimit: number;
  /** Most of a computer-run company one player may own. */
  ownershipCap: number;
}
/** The market in companies and bonds. The own company's bonds are listed only while the founder holds some: they can be sold, not bought. */
export function brokerageView(s: GameState): BrokerageView {
  const p = portfolioView(s);
  return {
    ownCash: s.personal.cash, holdings: p.shares.length + p.bonds.length, cost: p.cost, sellsFor: p.worth, gain: p.worth - p.cost, gainPct: p.cost > 0 ? p.worth / p.cost - 1 : null, received: p.dividends + p.coupons,
    companies: shareBoard(s).map((v) => ({
      key: v.key, name: v.key === keyOf(s) ? companyNameOf(s) : v.name, runBy: v.key === keyOf(s) ? 'you' : computerRun(companyOf(s, v.key)!) ? 'computer' : 'player', gradeName: v.gradeName, price: Math.round(v.mid), worthless: v.worthless,
      yearChange: v.yearChange, dividendYield: v.dividendYield, mine: v.mine, part: v.mine / v.shares, canBuy: v.roomToBuy, capRoom: v.capRoom,
    })),
    bonds: bondBoard(s).filter((b) => b.issuer !== keyOf(s) || b.mine > 0).map((b) => ({
      id: b.id, issuer: b.issuer, name: nameOfId(worldOf(s), b.issuer), gradeName: b.gradeName, coupon: b.couponBp / 10000, yield: b.yieldBp / 10000,
      weeksLeft: b.weeksLeft, yearsLeft: b.weeksLeft / K.ticksPerYear, price: Math.round(b.price * 100), onOffer: b.pool, mine: b.mine,
    })),
    weeklyLimit: F.buyPerTick, ownershipCap: F.aiOwnershipCap,
  };
}

export interface TakeoverTerms extends Funds {
  /** How the other holders are paid: 'shares' of the founder's company where that is public, 'cash' for all of them where it is private, which it then stays. The other founder always gets cash. */
  path: TakeoverPath;
  /** What a share of each company counts for, and the bill in cash, which has the premium on top of `price`: the other founder's part of it, and everyone else's (0 where they get shares). */
  price: number; buyerPrice: number; bill: number; premium: number; toFounder: number; toOthers: number;
  /** The premium as a part of the price: the finance chiefs of both companies move it. */
  premiumRate: number;
  /** What the other company pays its executives as they leave, out of its own cash before that comes over. `severanceOwed` is the part its cash does not cover, which comes over as debt. */
  severance: number; severanceOwed: number;
  /** Where shares are exchanged: how many new ones of the founder's company the founder gets, and how many everyone else gets. */
  newForYou: number; newForOthers: number;
  /** What the founder paid for all their shares of it counts as money put into their company, and the entry tax on that, from their own cash on top of the order. `total` is all of it: the order, this tax and the company's bill. */
  counted: number; entryTax: number; total: number;
  /** Where the money comes from; the three add up to the bill. */
  fromCash: number; fromCredit: number; loan: number;
  loanRate: number; loanWeeks: number;
  /** The loan's first weekly payment, interest included. */
  loanWeekly: number;
  /** What comes with the company. */
  buildings: number; cashGained: number; debtsAssumed: number;
  /** Load against the Complexity cap, and the part of its people's work that then counts. */
  loadBefore: number; loadAfter: number; workBefore: number; workAfter: number; overheadAfter: number;
  gradeBefore: string; gradeAfter: string; debtAfter: number;
  /** The founder's part of their own company. */
  ownPartBefore: number; ownPartAfter: number;
  /** Why the company may not be able to carry the deal, or null. It stops nothing. It reads the other company's running books, so the server sends `publishedWarning` instead. */
  warning: TakeoverWarning | null;
}
export interface ShareOrderPreview {
  key: string; name: string; side: 'buy' | 'sell'; shares: number;
  /** What the order trades: `shares`, or fewer when it stops at half of the company. `stopped` then says why, and what is missing to go on: in the company's cash and borrowing room, for going public, and in the founder's own cash for the entry tax. All money and parts below are for this many. */
  trades: number; stopped: ControlStop | null;
  refusal: string | null;
  /** Cents the founder pays or gets, and the average per share. */
  cash: number; average: number; ownCashAfter: number;
  /** What trading costs, inside `cash`: how far it is from the middle price. And how far the order moves that price (0.01 = 1% up). */
  tradingCost: number; priceMove: number;
  /** The largest order of this kind that would go through now, whatever it sets off, and the cents it costs or brings in. */
  most: number; mostCash: number;
  /** What one buyer may buy of this company in a week, and how much of that is left. */
  weekLimit: number; weekLeft: number;
  held: number; heldAfter: number; partBefore: number; partAfter: number;
  /** What is left under the ownership limit on a computer-run company, null when there is no limit, and the shares in this order that the company would issue for it. */
  capRoom: number | null; fresh: number;
  /** Shares still missing for more than half: the order that sets off the takeover. 0 for a computer-run company, which cannot be taken over. */
  toControl: number;
  /** The order goes past half, so the company takes the other one over. `buyShares` then needs `confirmTakeover`. */
  crossesControl: boolean;
  takeover: TakeoverTerms | null;
}
/** What an order for a company's shares would do, with the whole takeover when it goes past half. `companyId` is the company's key, as in `CompanyRow`. */
export function shareOrderPreview(s: GameState, companyId: string, shares: number, side: 'buy' | 'sell'): ShareOrderPreview {
  const x = listingOf(s, companyId), v = shareView(s, companyId), q = shareTradeQuote(s, companyId, shares, side), held = v?.mine ?? 0, total = x?.shares ?? 0;
  // A quote that cannot be made carries no cash; the holding then stays as it is.
  const filled = q.cash > 0 || q.error === null, trades = filled ? q.shares : 0, heldAfter = filled ? held + (side === 'buy' ? trades : -trades) : held;
  const plan = q.takeover && !q.error ? takeoverPreview(s, companyId, shares) : null, own = companyId === keyOf(s), c = companyOf(s, companyId);
  // An order that stops at half counts as one that goes through, for what it buys: a larger one may be able to pay for the takeover, as it leaves fewer others to buy out.
  // It also costs the founder more, entry tax included, so the search ends where their own cash does.
  const top = largest(v ? (side === 'sell' ? held : v.roomToBuy) : 0, (n) => { const x = shareTradeQuote(s, companyId, n, side); return x.stopped ? x.stopped.ownShort === 0 : x.error === null; });
  const most = top > 0 ? shareTradeQuote(s, companyId, top, side).shares : 0;
  const out: ShareOrderPreview = {
    key: companyId, name: own ? companyNameOf(s) : v?.name ?? companyId, side, shares, trades, stopped: q.stopped, refusal: q.error ?? plan?.error ?? null,
    cash: q.cash, average: Math.round(q.average), ownCashAfter: s.personal.cash + (side === 'buy' ? -q.cash - q.entryTax : q.cash),
    tradingCost: q.cash > 0 && v ? Math.abs(q.cash - Math.round((trades / SHARE) * v.mid)) : 0, priceMove: q.after - q.pressure,
    most, mostCash: most > 0 ? shareTradeQuote(s, companyId, most, side).cash : 0,
    weekLimit: own ? 0 : Math.floor(F.buyPerTick * total), weekLeft: x && !own ? roomThisWeek(s, x) : 0,
    held, heldAfter, partBefore: ratio(held, total), partAfter: ratio(heldAfter, total + (filled ? q.fresh : 0)), capRoom: q.capRoom, fresh: q.fresh,
    toControl: own || !x || !c || computerRun(c) ? 0 : Math.max(0, Math.floor(F.controlShare * total) + 1 - held),
    crossesControl: q.takeover, takeover: null,
  };
  const d = plan?.deal;
  if (!plan || !d) return out;
  out.takeover = {
    ...fundsOf(plan), path: d.toOthers === undefined ? 'shares' : 'cash', price: Math.round(d.price), buyerPrice: Math.round(d.buyerPrice), bill: plan.bill, premium: d.premium, premiumRate: d.premiumRate ?? F.controlPremium, severance: d.severance ?? 0, severanceOwed: d.severanceOwed ?? 0, toFounder: d.toFounder, toOthers: d.toOthers ?? 0,
    newForYou: d.newShares.founder, newForOthers: d.newShares.pool + d.newShares.personal + d.newShares.others + (d.newShares.gov ?? 0), counted: plan.counted, entryTax: plan.entryTax, total: plan.total, fromCash: d.cash, fromCredit: d.credit, loan: d.loan, loanRate: d.rate, loanWeeks: F.acquisitionTicks, loanWeekly: d.weekly,
    buildings: plan.buildings, cashGained: d.cashGained, debtsAssumed: d.assumed,
    loadBefore: plan.loadBefore, loadAfter: plan.loadAfter, workBefore: laborValueAt(plan.loadBefore), workAfter: plan.workAfter, overheadAfter: plan.overheadAfter,
    gradeBefore: GRADE_NAMES[plan.gradeBefore], gradeAfter: GRADE_NAMES[plan.gradeAfter], debtAfter: plan.debtAfter, ownPartBefore: ownStake(s).part, ownPartAfter: plan.ownAfter, warning: plan.warning,
  };
  return out;
}

export interface BondOrderPreview {
  id: number; side: 'buy' | 'sell'; /** Cents of face. */ face: number; refusal: string | null;
  /** Cents the founder pays or gets, that per $100 of face, what trading costs in it, and how far the order moves the price. */
  cash: number; per100: number; tradingCost: number; priceMove: number; ownCashAfter: number;
  held: number; heldAfter: number;
  /** Interest on this much of the bond, each quarter, and the weeks between payments. */
  perPayment: number; paymentWeeks: number;
  /** Orders are in steps of this much face, and the largest that would go through now. */
  lot: number; most: number;
}
/** What an order for an existing bond would do. */
export function bondOrderPreview(s: GameState, id: number, face: number, side: 'buy' | 'sell'): BondOrderPreview {
  const b = bondBoard(s).find((x) => x.id === id), q = bondTradeQuote(s, id, face, side), held = b?.mine ?? 0, filled = q.error === null, lots = Math.floor((side === 'buy' ? b?.pool ?? 0 : held) / F.bondLot);
  return {
    id, side, face, refusal: q.error, cash: q.cash, per100: Math.round(q.per100 * 100), tradingCost: q.cash > 0 && b ? Math.abs(q.cash - Math.round((face * b.price) / 100)) : 0, priceMove: q.after - q.pressure,
    ownCashAfter: s.personal.cash + (side === 'buy' ? -q.cash : q.cash), held, heldAfter: filled ? held + (side === 'buy' ? face : -face) : held,
    perPayment: b && Number.isFinite(face) ? quarterCoupon({ face, couponBp: b.couponBp }) : 0, paymentWeeks: K.ticksPerQuarter,
    lot: F.bondLot, most: F.bondLot * largest(lots, (n) => bondTradeQuote(s, id, n * F.bondLot, side).error === null),
  };
}

// --- ME, skills --------------------------------------------------------------------------------------------
/** A span learns slower the more it has grown since it last rested. `cleared` is the part of that growth a reset today would stop counting; the paces are parts of the pace of a rested span, now and after that reset. */
export interface SpanRest { cleared: number; paceNow: number; paceAfter: number }
export interface SpanRow { id: Span; name: string; level: number; /** Levels gained in this run. */ growth: number; /** Learning speed, 1 = normal. */ speed: number; load: number; loadShare: number; rest: SpanRest }
export interface StudyView { domain: IndustryDomain; industry: string; level: number; name: string; weeks: number; weeksDone: number; weeksLeft: number; levels: number }
export interface IndustryRow {
  domain: IndustryDomain; name: string; level: number;
  /** Workforce skill, 0 to 1, and the part of this industry's Employee and building load that experience takes off. */
  skill: number; relief: number;
  /** Courses finished, degrees first, and how many: each round of continuing education counts. */
  courses: string[]; held: number;
  status: string;
}
export interface SkillsView {
  load: number; cap: number; ratio: number; /** The cap without the company's executives: what the founder learns goes by the load against this one. */ ownCap: number;
  /** Part of the full learning rate earned at this load, and the load from which it is full. */
  learning: number; fullAt: number;
  /** Weeks this run at `heldAt` of the cap or more, and the weeks a reset bonus needs: 0 when it needs none. */
  weeksHeld: number; weeksNeeded: number; heldAt: number;
  /** Learning speed a reset would add today, spread evenly and with no cash given up. */
  bonusNow: number;
  startLevel: number; spans: SpanRow[];
  study: StudyView | null;
  /** All seven industries, best known first. */
  industries: IndustryRow[];
}
const termOf = (level: number): { ticks: number; xp: number } => (level === SECURITIES ? K.securitiesCourse : level === CONTINUING ? K.continuing : K.courses[level - 1]);
function studyOf(fo: Founder): StudyView | null {
  if (!fo.study) return null;
  const { domain, level, ticksLeft } = fo.study, { ticks, xp } = termOf(level);
  return { domain, industry: INDUSTRY_NAMES[domain], level, name: courseName(level), weeks: ticks, weeksDone: ticks - ticksLeft, weeksLeft: ticksLeft, levels: xp };
}
function coursesHeld(fo: Founder, domain: IndustryDomain): { courses: string[]; held: number } {
  const e = fo.education?.[domain], courses = [...(e?.held ?? [])].sort((a, b) => a - b).map(courseName);
  // A round under way is counted when it is paid for; it is held only once it is finished.
  const rounds = (e?.continuing ?? 0) - (fo.study?.domain === domain && fo.study.level === CONTINUING ? 1 : 0), licence = domain === 'FINANCIAL_SERVICES' && (fo.clearances ?? []).includes(K.securitiesCourse.clears);
  const held = courses.length + rounds + (licence ? 1 : 0);
  if (rounds > 0) courses.push(rounds > 1 ? `${K.continuing.name} x${rounds}` : K.continuing.name);
  if (licence) courses.push(K.securitiesCourse.name);
  return { courses, held };
}
function restOf(fo: Founder, id: Span): SpanRest {
  const now = fo.skills[id], was = (fo.run.restSkills ?? fo.run.startSkills)[id], cleared = restAt(now / was - 1);
  return { cleared, paceNow: fatigueAt(now / was - 1), paceAfter: fatigueAt(now / (was + (now - was) * cleared) - 1) };
}
/** What the founder can run, how fast they learn and what they know. */
export function skillsView(s: GameState): SkillsView {
  const fo = founderIn(s), c = complexity(s), relief = industryRelief(s), study = studyOf(fo);
  const industries = INDUSTRIES.map((domain): IndustryRow => {
    const level = fo.expertise[domain] ?? 0, { courses, held } = coursesHeld(fo, domain), licence = K.securitiesCourse.name;
    // The highest degree says most; the licence stands in while there is none.
    const status = study?.domain === domain ? `studying, ${study.weeksLeft} wk left` : courses.filter((c) => c !== licence).at(-1) ?? (courses.length ? `${licence} done` : 'no course yet');
    return { domain, name: INDUSTRY_NAMES[domain], level, skill: skillAt(level), relief: relief[domain] ?? 0, courses, held, status };
  }).sort((a, b) => b.level - a.level); // equal levels keep the fixed order
  return {
    load: c.total, cap: c.cap, ratio: c.ratio, ownCap: c.ownCap, learning: c.total > 0 ? strainAt(c.ownRatio) : 0, fullAt: K.strainFullAt,
    weeksHeld: fo.run.weeksAtCap, weeksNeeded: K.resetGateWeeks, heldAt: K.resetGateRatio, bonusNow: resetPreview(withFounder(s)).points, startLevel: K.skillStart,
    spans: SPANS.map((id) => ({ id, name: SPAN_NAMES[id], level: fo.skills[id], growth: fo.skills[id] - fo.run.startSkills[id], speed: fo.speed[id], load: c.parts[id], loadShare: ratio(c.parts[id], c.total), rest: restOf(fo, id) })),
    study, industries,
  };
}

export interface CourseRow {
  level: number; name: string; cost: number; weeks: number; levels: number;
  /** `open` means its own conditions are met; `refusal` can still stop it today. */
  state: 'held' | 'studying' | 'open' | 'closed';
  /** Rounds finished, for continuing education. */
  rounds?: number;
  /** What `enroll` would answer now, and the same as a line for the screen: null when it can start, is held or is under way. */
  refusal: string | null; reason: string | null;
}
export interface CourseView {
  domain: IndustryDomain; industry: string; level: number; ownCash: number;
  courses: CourseRow[];
  /** Weeks until the founder is free to start another course: 0 when not studying. */
  weeksUntilFree: number;
  study: StudyView | null;
  /** Experience in this industry before and after the chosen course, or else the one under way here, or else its first open one. Null when neither adds any. */
  next: { level: number; name: string; levelBefore: number; levelAfter: number; skillBefore: number; skillAfter: number; reliefBefore: number; reliefAfter: number } | null;
}
/** Every course of one industry. `next` follows `chosen` when that course adds experience. */
export function courseView(s: GameState, domain: IndustryDomain, chosen?: number): CourseView {
  const g = withFounder(s), fo = g.founder!, study = studyOf(fo), here = study?.domain === domain ? study : null, open = coursesOpen(g, domain), held = fo.education?.[domain]?.held ?? [];
  const licensed = (fo.clearances ?? []).includes(K.securitiesCourse.clears);
  const levels = [...K.courses.map((_, i) => i + 1), CONTINUING, ...(domain === 'FINANCIAL_SERVICES' ? [SECURITIES] : [])];
  const courses = levels.map((level): CourseRow => {
    const offer = open.find((c) => c.level === level), { ticks, xp } = termOf(level);
    const state = here?.level === level ? 'studying' : held.includes(level) || (level === SECURITIES && licensed) ? 'held' : offer ? 'open' : 'closed';
    const cost = offer?.tuition ?? (level === SECURITIES ? K.securitiesCourse.tuition : level === CONTINUING ? Math.round(K.continuing.tuition * Math.pow(K.continuing.growth, continuingTaken(g))) : K.courses[level - 1].tuition);
    const refusal = enroll(studyTrial(g), domain, level);
    // A closed course says what it needs, even while another one is under way.
    const reason = state === 'held' || state === 'studying' ? null
      : state === 'closed' ? enroll(studyTrial(g, { ...fo, study: undefined }), domain, level)
      : study ? `One course at a time: free in ${study.weeksLeft} wk` : refusal;
    return { level, name: courseName(level), cost, weeks: ticks, levels: xp, state, ...(level === CONTINUING ? { rounds: (fo.education?.[domain]?.continuing ?? 0) - (here?.level === CONTINUING ? 1 : 0) } : {}), refusal, reason };
  });
  const now = fo.expertise[domain] ?? 0, pick = [chosen, here?.level, ...courses.filter((c) => c.state === 'open').map((c) => c.level)].find((level) => level !== undefined && termOf(level).xp > 0);
  const after = now + (pick === undefined ? 0 : termOf(pick).xp);
  return {
    domain, industry: INDUSTRY_NAMES[domain], level: now, ownCash: s.personal.cash, courses, weeksUntilFree: study?.weeksLeft ?? 0, study,
    next: pick === undefined ? null : {
      level: pick, name: courseName(pick), levelBefore: now, levelAfter: after, skillBefore: skillAt(now), skillAfter: skillAt(after), reliefBefore: industryRelief(g)[domain] ?? 0,
      reliefAfter: industryRelief({ ...g, founder: { ...fo, expertise: { ...fo.expertise, [domain]: after } } })[domain] ?? 0,
    },
  };
}

// --- ME, reset ---------------------------------------------------------------------------------------------
export interface ResetView extends ResetPreview {
  /** What `debts` is made of. The credit line includes any overdraft; the taxes include unpaid bond interest. */
  owed: { creditLine: number; takeoverLoan: number; /** What the government lent while the player was away. */ absenceLoan: number; bonds: number; bondCount: number; taxesAndInterest: number };
  /** Part of cost that buildings and stock fetch, and the founder's part of the company. */
  buildingsAt: number; stockAt: number; part: number;
  /** The exit tax falls on `taxed`, the cash the founder would hold. Up to `taxFree` of it is free: the allowance for their skills, or the cash that already passed an exit when that is more. */
  allowance: number; taxedBefore: number; taxFree: number;
  /** What closing today clears of each span's slowdown. */
  rest: Record<Span, SpanRest>;
  /** Weeks near the cap a bonus needs, and how many are missing: both 0 while `K.resetGateWeeks` is off. */
  weeksNeeded: number; weeksShort: number;
  /** The bonus at today's growth once any weeks needed are held, and how much larger the cash given up makes it (0.05 = 5% larger). */
  pointsWhenReady: number; gainedWhenReady: Spans; giveLift: number;
  /** Founder cash the next company starts with, and what stays with the founder. */
  nextInjection: number; ownCashAfter: number;
  investments: number;
  /** Tax already paid on cash put into this company, which closing does not give back. */
  entry: EntryTaxView;
}
/** The settlement of closing the company today, for the reset screens. */
export function resetView(s: GameState, give = 0, weights: Partial<Spans> = {}): ResetView {
  const g = withFounder(s), fo = g.founder!, p = resetPreview(g, give, weights), l = s.ledger;
  const ready: GameState = { ...g, founder: { ...fo, run: { ...fo.run, weeksAtCap: Math.max(fo.run.weeksAtCap, K.resetGateWeeks) } } }, then = resetPreview(ready, give, weights), plain = resetPreview(ready, 0, weights);
  const allowance = restartAllowance(fo.skills), taxedBefore = fo.taxedCash ?? 0;
  const cash = s.personal.cash + p.payout, nextInjection = Math.max(0, Math.min(K.startingInjection, cash));
  return {
    ...p, owed: { creditLine: -(l.revolver + l.overdraft) || 0, takeoverLoan: -l.acquisitionLoan || 0, absenceLoan: -l.absenceLoan || 0, bonds: -l.bonds || 0, bondCount: bondsOf(s).length, taxesAndInterest: p.unbookedTax - (l.taxLoan + l.taxesDuePriorYear + l.taxesPayable + l.bondInterest) || 0 },
    buildingsAt: K.resetAssetFloor, stockAt: K.resetInventoryFloor, part: ownStake(s).part, allowance, taxedBefore, taxFree: Math.max(allowance, taxedBefore), weeksNeeded: K.resetGateWeeks, weeksShort: Math.max(0, K.resetGateWeeks - p.weeksAtCap),
    rest: { workforce: restOf(fo, 'workforce'), footprint: restOf(fo, 'footprint'), vertical: restOf(fo, 'vertical') },
    pointsWhenReady: then.points, gainedWhenReady: then.gained, giveLift: plain.points > 0 ? then.points / plain.points - 1 : 0, nextInjection, ownCashAfter: cash - nextInjection, investments: portfolioView(s).worth, entry: entryTaxView(s),
  };
}

// --- FIN, funding --------------------------------------------------------------------------------------------
export interface BorrowedRow {
  kind: 'creditLine' | 'bond' | 'takeoverLoan' | 'absenceLoan' | 'taxLoan' | 'overdraft';
  /** Bond number, and the week it was issued and how long it runs. */
  id?: number; issued?: number; term?: number;
  owed: number; rate: number;
  /** The next payment and the weeks until it; `principal` is the part of it that pays the debt down. Null when nothing is due. */
  next: { amount: number; principal: number; weeks: number } | null;
  /** Weeks until it is fully repaid; null when it has no end. */
  weeksLeft: number | null;
  /** Counts toward the most the rating allows. */
  capped: boolean;
}
export interface HolderRow { id: 'founder' | 'outside'; shares: number; part: number; worth: number; /** Last year's dividends, split by what each holds today. */ paidYear: number }
export interface RatingDriver { id: keyof ScoreParts; name: string; /** A ratio (debt against assets, profit against interest, profit against assets) or weeks of costs. Null: no interest was paid, or debt against nothing. */ value: number | null; unit: 'ratio' | 'times' | 'weeks'; points: number; weight: number }
export interface FundingView {
  grade: Grade; gradeName: string;
  /** A company too young to be scored is rated BBB whatever its score. */
  provisional: boolean;
  /** The score on today's figures, and the one the last monthly rating used. */
  score: number; ratedScore: number;
  rate: number; baseRate: number; spread: number;
  unused: number; limit: number;
  /** Credit line, bonds, takeover loan and absence loan: what the rating limits, the most it allows, and the room between them. */
  debt: number; debtCap: number; room: number;
  /** Everything that carries interest, with accrued bond interest. */
  allDebt: number;
  borrowed: BorrowedRow[];
  shares: {
    listed: boolean; total: number;
    /** Cents per share, or null before listing; and its change since the oldest price kept, `sinceListing` while that is the first one. */
    price: number | null; change: number | null; changeWeeks: number; sinceListing: boolean;
    worth: number; paidYear: number; holders: HolderRow[];
    /** Every condition for listing, and the texts of those not met. Empty once listed. */
    gates: IpoGate[]; unmet: string[];
  };
  drivers: RatingDriver[];
  /** The next grade up and the score it takes; the next one down and the score it is reached below. Null at either end. */
  up: { gradeName: string; score: number } | null; down: { gradeName: string; score: number } | null;
  /** Best grade a company this size can have, and grades taken off for overdrafts and unpaid tax. */
  sizeCap: string; notches: CreditView['notches'];
}
const DRIVERS: [keyof ScoreParts, string, RatingDriver['unit']][] = [
  ['leverage', 'Debt against what it owns', 'ratio'], ['coverage', 'Profit covers interest', 'times'], ['liquidity', 'Cash and credit cover costs', 'weeks'], ['profit', 'Profit for its size', 'ratio'],
];
function borrowedOf(s: GameState, rate: number): BorrowedRow[] {
  const l = s.ledger, week = (owed: number, r: number): number => Math.round((owed * r) / K.ticksPerYear), out: BorrowedRow[] = [];
  const line = -l.revolver || 0, over = -l.overdraft || 0;
  out.push({ kind: 'creditLine', owed: line, rate, next: line > 0 ? { amount: week(line, rate), principal: 0, weeks: 1 } : null, weeksLeft: null, capped: true });
  for (const b of bondsOf(s)) {
    const wait = K.ticksPerQuarter - ((s.tick - b.issued) % K.ticksPerQuarter), late = b.overdue > 0 || b.weeksLeft <= 0, weeks = late ? 1 : Math.min(wait, b.weeksLeft);
    const principal = weeks >= b.weeksLeft ? b.face : 0, interest = late ? (principal ? b.accrued : b.overdue) : quarterCoupon(b);
    out.push({ kind: 'bond', id: b.id, issued: b.issued, term: b.matures - b.issued, owed: b.face, rate: b.couponBp / 10000, next: { amount: interest + principal, principal, weeks }, weeksLeft: b.weeksLeft, capped: true });
  }
  const loan = (kind: 'takeoverLoan' | 'taxLoan', owed: number, t: { ticksLeft: number; rate: number } | undefined, capped: boolean): void => {
    if (owed <= 0 || !t) return;
    const { interest, principal } = loanWeek(owed, t);
    out.push({ kind, owed, rate: t.rate, next: { amount: interest + principal, principal, weeks: 1 }, weeksLeft: t.ticksLeft, capped });
  };
  loan('takeoverLoan', -l.acquisitionLoan, s.takeoverLoan, true);
  if (s.absenceLoan) {
    const away = -l.absenceLoan, { first, firstPrincipal } = loanAhead(away, s.absenceLoan, absencePrincipal(s, away));
    out.push({ kind: 'absenceLoan', owed: away, rate: s.absenceLoan.rate, next: { amount: first, principal: firstPrincipal, weeks: s.absenceLoan.graceLeft + 1 }, weeksLeft: null, capped: true });
  }
  loan('taxLoan', -l.taxLoan, s.taxLoan, false);
  if (over > 0) out.push({ kind: 'overdraft', owed: over, rate: K.baseRate + K.overdraftSpread, next: { amount: week(over, K.baseRate + K.overdraftSpread), principal: 0, weeks: 1 }, weeksLeft: null, capped: false });
  return out;
}
/** How the company is paid for: what it owes, who owns it and how lenders rate it. */
export function fundingView(s: GameState): FundingView {
  const v = creditView(s), { score, parts, inputs } = scoreOf(s), borrowed = borrowedOf(s, v.rate), own = ownStake(s), x = listingOf(s), paid = dividendsOfYear(s);
  const outsidePaid = outsidePart(s, paid), mid = own.listed ? shareView(s, keyOf(s))!.mid : 0, worth = own.listed ? Math.floor((mid * own.shares) / SHARE) : own.worth;
  const first = own.listed ? x!.history[0] : undefined, gates = own.listed ? [] : ipoGates(s);
  const holder = (id: HolderRow['id'], shares: number, w: number, paidYear: number): HolderRow => ({ id, shares, part: shares / own.shares, worth: w, paidYear });
  return {
    grade: v.grade, gradeName: v.name, provisional: v.provisional, score, ratedScore: v.score, rate: v.rate, baseRate: K.baseRate, spread: creditSpread(s, v.grade), unused: v.available, limit: v.limit,
    debt: sum(borrowed.filter((r) => r.capped), (r) => r.owed), debtCap: v.debtCap, room: v.room, allDebt: debtOf(s) || 0, borrowed,
    shares: {
      listed: own.listed, total: own.shares, price: own.price, change: first && first.mid > 0 ? mid / first.mid - 1 : null, changeWeeks: first ? s.tick - first.tick : 0, sinceListing: !!first && x!.history.length < F.priceHistory,
      worth, paidYear: paid, holders: [holder('founder', own.held, own.worth, paid - outsidePaid), holder('outside', own.shares - own.held, worth - own.worth, outsidePaid)],
      gates, unmet: gates.filter((g) => !g.ok).map((g) => g.text),
    },
    drivers: DRIVERS.map(([id, name, unit]) => ({ id, name, unit, value: inputs[id] !== null && Number.isFinite(inputs[id]) ? inputs[id] : null, points: parts[id], weight: F.weights[id] })),
    up: v.grade > 0 && v.grade < D ? { gradeName: GRADE_NAMES[v.grade - 1], score: termsOf((v.grade - 1) as Grade).scoreFrom } : null,
    down: v.grade < CCC ? { gradeName: GRADE_NAMES[v.grade + 1], score: termsOf(v.grade).scoreFrom } : null,
    sizeCap: GRADE_NAMES[sizeCeiling(creditAssets(s))], notches: v.notches,
  };
}

export interface AutoCreditView {
  /** How much automations may draw on the credit line and still owe, in cents; null for all of it. */
  allowed: number | null;
  /** What they have drawn that is still owed, that as a part of the allowance (null without one), and what they could still draw now. */
  drawn: number; used: number | null; left: number;
  /** The whole line: owed on it, whoever drew it, and free. */
  owed: number; lineFree: number;
  /** Last week: buying cut for lack of cash, credit drawn for what automations bought, and credit drawn for what had to be paid. Null before a week has passed under a limit. */
  lastWeek: { short: number; auto: number; fixed: number } | null;
}
/** The limit on what automations may borrow and how it is doing (see `setAutoCredit`), or how it would be under another limit. Only what the automations drew and still owe counts against it, not what the player or fixed costs drew. */
export function autoCreditView(s: GameState, limit: number | null = s.autoCredit ?? null): AutoCreditView {
  const allowed = limit, w = s.creditWeek, owed = -s.ledger.revolver || 0, lineFree = creditAvailable(s), drawn = Math.min(w?.owed ?? 0, owed);
  return { allowed, drawn, used: allowed ? drawn / allowed : null, left: allowed === null ? lineFree : Math.min(lineFree, Math.max(0, allowed - drawn)), owed, lineFree, lastWeek: w ? { short: w.short, auto: w.auto, fixed: w.fixed } : null };
}

export interface DebtMove {
  kind: 'borrow' | 'repay' | 'repayTakeoverLoan' | 'repayAbsenceLoan'; amount: number; refusal: string | null;
  /** The largest amount that would go through now. */
  most: number;
  /** That debt, what is left to draw on the credit line and the company's cash, before and after. */
  owed: number; owedAfter: number; unusedAfter: number; companyCashAfter: number;
  /** Interest on that debt for a week, at today's rate, before and after. */
  weekly: number; weeklyAfter: number;
  /** What of `amount` would be taken: no more than is owed. Nothing when it is refused. */
  accepted: number;
  /** For the government's absence loan: interest that is then not due over the coming year, if as much is paid back each week as now. */
  interestSaved: number | null;
}
/** What drawing on the credit line, paying it down, or paying a takeover loan or the government's absence loan down would do. Paying more than is owed pays all of it. */
export function debtMovePreview(s: GameState, kind: DebtMove['kind'], amount: number): DebtMove {
  amount = Number.isFinite(amount) ? Math.round(amount) : 0;
  const t = trial(s), refusal = (kind === 'borrow' ? borrow : kind === 'repay' ? repay : kind === 'repayTakeoverLoan' ? repayTakeoverLoan : repayAbsenceLoan)(t, amount);
  const account = kind === 'repayTakeoverLoan' ? 'acquisitionLoan' : kind === 'repayAbsenceLoan' ? 'absenceLoan' : 'revolver', owed = (g: GameState): number => -g.ledger[account] || 0;
  const rate = kind === 'repayTakeoverLoan' ? s.takeoverLoan?.rate ?? 0 : kind === 'repayAbsenceLoan' ? s.absenceLoan?.rate ?? 0 : creditView(s).rate, week = (cents: number): number => Math.round((cents * rate) / K.ticksPerYear);
  const ahead = (g: GameState): number => (g.absenceLoan ? loanAhead(owed(g), g.absenceLoan, absencePrincipal(s, owed(s))).interest : 0);
  return {
    kind, amount, refusal, most: kind === 'borrow' ? creditAvailable(s) : Math.min(owed(s), Math.max(0, s.ledger.cash)), owed: owed(s), owedAfter: owed(t), unusedAfter: creditAvailable(t),
    companyCashAfter: t.ledger.cash, weekly: week(owed(s)), weeklyAfter: week(owed(t)), accepted: Math.abs(owed(s) - owed(t)),
    interestSaved: kind === 'repayAbsenceLoan' ? ahead(s) - ahead(t) : null,
  };
}
export interface BondCallPreview extends Funds { principal: number; interest: number; premium: number; total: number; refusal: string | null; companyCashAfter: number; /** Drawn on the credit line because cash does not cover it. */ fromCredit: number }
/** What paying one of the company's own bonds back early would cost, with as much credit as `opts` allows. Null when it has no such bond. */
export function bondCallPreview(s: GameState, id: number, opts: Paying = {}): BondCallPreview | null {
  const q = callQuote(s, id), f = callCheck(s, id), t = trial(s);
  return q && f && { ...q, ...fundsOf(f), refusal: callBond(t, id, opts), companyCashAfter: t.ledger.cash, fromCredit: s.ledger.revolver - t.ledger.revolver };
}

/** What others learn from a bond of a private company, which publishes no books. */
const BOND_SHOWS = 'Your company is private. Offering a bond shows every player its credit grade and the terms of the offer, and nothing else from its books';
export interface BondIssuePreview {
  /** For a private company: what offering a bond shows to others. Null for a public one, whose books are published anyway. */
  shows: string | null;
  /** The order as `issueBond` takes it. */
  order: BondOrder; refusal: string | null;
  /** Least and most yearly interest investors accept; null at a rating that cannot sell bonds. */
  leastCoupon: number | null; mostCoupon: number | null;
  /** What the savings fund can take of this company now, what it would buy of this order next week, whether that is all, and what holds it back. */
  canTake: number; buys: number; soldInFull: boolean; why: string;
  /** What is sold next week if only the fund buys: nothing when it takes too little, or not all of an offer that sells only whole. The fee, cash and interest are for this much. */
  sells: number; fee: number; cash: number;
  /** Interest each quarter and each year. */
  perPayment: number; perYear: number; paymentWeeks: number;
  repaidTick: number; repaidOn: CalendarDate;
  /** What the rating limits and the most it allows, both after the issue: the cash raised lifts the most, too. */
  debtBefore: number; debtAfter: number; debtCapAfter: number;
  creditBefore: number; creditAfter: number;
  scoreBefore: number; scoreAfter: number;
  /** The rating now, and the one the next monthly rating would give on these figures without and with the bond. */
  grade: string; nextWithout: string; nextWith: string;
  /** The score under which the present grade is lost. */
  gradeFloor: number;
}
/**
 * What offering a bond would do: `amount` in cents, `coupon` a yearly rate taken to the nearest hundredth of a percent. It is sold in the
 * next week. The figures after it come from selling to the savings fund on a copy, without what other companies may buy; when it is
 * refused, or the fund buys nothing, they are those of today. The score counts the new debt at once, but its
 * interest only as the weeks go by.
 */
export function bondIssuePreview(s: GameState, amount: number, years: number, coupon: number, mode: BondOrder['mode']): BondIssuePreview {
  const order: BondOrder = { face: amount, termTicks: Math.round(years * K.ticksPerYear), couponBp: Math.round(coupon * 10000), mode }, q = bondQuote(s, order), t = trial(s);
  const floor = Number.isFinite(q.floorBp) ? floorBpOf(s, order.termTicks) : null, refusal = issueBond(t, order);
  const debt = (c: GameState): number => -(c.ledger.revolver + c.ledger.bonds + c.ledger.acquisitionLoan + c.ledger.absenceLoan) || 0, next = (c: GameState): string => { const r = trial(c); rerate(r, r.tick); return GRADE_NAMES[r.credit!.grade]; };
  const grade = creditView(s).grade, repaidTick = s.tick + 1 + order.termTicks;
  const sells = q.sold >= (mode === 'all' ? amount : Math.min(F.bondMin, amount)) ? q.sold : 0, fee = sells ? q.fee : 0, perPayment = quarterCoupon({ face: sells, couponBp: order.couponBp });
  if (!refusal && sells) fillBond(t, t.capital!.offers!.at(-1)!, sells, sells, fee, t.tick + 1);
  return {
    shows: isPublic(s) ? null : BOND_SHOWS, order, refusal, leastCoupon: floor === null ? null : floor / 10000, mostCoupon: floor === null ? null : (floor + F.maxPremiumBp) / 10000,
    canTake: q.most, buys: q.sold, soldInFull: q.sold > 0 && q.sold === amount, why: q.why, sells, fee, cash: sells - fee,
    perPayment, perYear: perPayment * (K.ticksPerYear / K.ticksPerQuarter), paymentWeeks: K.ticksPerQuarter, repaidTick, repaidOn: dateOf(repaidTick),
    debtBefore: debt(s), debtAfter: debt(t), debtCapAfter: Math.floor(termsOf(grade).debtCap * creditAssets(t)), creditBefore: creditAvailable(s), creditAfter: creditAvailable(t),
    scoreBefore: scoreOf(s).score, scoreAfter: scoreOf(t).score, grade: GRADE_NAMES[grade], nextWithout: next(s), nextWith: next(t), gradeFloor: grade < D ? termsOf(grade).scoreFrom : 0,
  };
}

// --- OPS, land ---------------------------------------------------------------------------------------------------
export interface LandRow {
  city: number; cityName: string; district: DistrictId; districtName: string;
  units: number; bought: number; rented: number;
  /** What the bought part is worth today, before the cost of selling it. */
  worth: number;
  /** Rent for a week, and the land's part of the property tax with, on empty land, the tax on leaving it idle. */
  rent: number; tax: number; weekly: number;
  use: { kind: 'building' | 'terminal' | 'empty'; id: number; name: string; /** Still being built: bought land is not taxed until it is done. */ building: boolean };
  /** Weeks until empty land goes back to the city, and what the city would pay for it then at today's worth; null for land in use. */
  weeksLeft: number | null; refund: number | null;
  /** Survey fee still held with a find on empty land: an expense once the land goes to the city. */
  fee: number;
  find?: { product: ProductId; name: string; grade: number };
  /** What other companies are asked for it, when it is up for sale. */
  ask?: number;
}
export interface FindRow { id: number; product: ProductId; name: string; city: number; cityName: string; grade: number; /** Deposit against an average one; null for farmland. */ deposit: number | null; units: number; /** Cents to buy the land, or to rent it for a week. */ claimCost: number; claimRent: number; /** Tax a week while it is bought and nothing stands on it. */ idleTax: number; /** Weeks it stays on the public list; null for a find that waits for our review. */ weeksLeft: number | null }
/** Land another company sells at its own price. */
export interface OfferRow { /** The offer's own id, for `buyOffer`. */ id: string; city: number; cityName: string; districtName: string; units: number; worth: number; ask: number; /** Tax a week for the buyer until something is built on it. */ idleTax: number; find: string; grade: number | null; deposit: number | null; /** Weeks left to build on it: the year does not start over. */ weeksLeft: number | null }
export interface SearchRow { id: number; product: ProductId; name: string; city: number; cityName: string; weeksLeft: number; paid: number }
export interface DistrictRow { id: DistrictId; name: string; /** Cents for a unit this week, before the surcharge for land already held there, and a year's rent for it. */ price: number; rentYear: number; /** Part in use, homes and the city itself included. It can pass 1. */ full: number; /** Shoppers against a commercial street. */ shoppers: number }
export interface LandView {
  units: number; cities: number; worth: number; weekly: number; idleUnits: number; /** Weeks until the first empty piece goes back. */ idleWeeksLeft: number | null;
  holdings: LandRow[];
  /** Finds of our own round that wait for the review. */
  found: FindRow[]; searching: SearchRow[];
  /** The public list: finds companies passed on, and land other companies sell. */
  listed: FindRow[]; offers: OfferRow[];
  /** A new survey: how long it takes, the least it costs, and the cost for each thing to look for. */
  survey: { weeks: number; from: number; /** The most plots in one round. */ limit: number; /** Why none can be ordered now. */ blocked: string | null; options: { product: ProductId; name: string; cost: number }[] };
  city: number; cityName: string; climate: Climate | null; climateName: string; districts: DistrictRow[];
}
/** The week's tax on land with nothing on it, as `chargeLand` takes it. */
const plotTax = (s: GameState, p: Plot): number => Math.round((p.cost * K.propertyTaxRate) / K.ticksPerYear) + idleTax(s, p);
/** Land held, land searched for and what land costs in one city. */
export function landView(s: GameState, city: number): LandView {
  const nameOf = (i: number): string => s.cities?.[i]?.name ?? '', taxOn = (cents: number): number => Math.round((cents * K.propertyTaxRate) / K.ticksPerYear);
  const row = (at: number, h: LandHolding, tax: number, use: LandRow['use'], weeksLeft: number | null = null): LandRow => {
    const rent = weeklyRent(h.rented, h.rent);
    return { city: at, cityName: nameOf(at), district: h.district, districtName: DISTRICT_NAMES[h.district], units: roundUnits(h.owned + h.rented), bought: h.owned, rented: h.rented, worth: landValue(s, at, h), rent, tax, weekly: rent + tax, use, weeksLeft, refund: null, fee: 0 };
  };
  const holdings: LandRow[] = [];
  // A building's property tax falls on its book and its land together: the land's part is what the tax would be less without it.
  for (const f of s.facilities) if (f.land) holdings.push(row(f.city ?? 0, f.land, f.buildTicksLeft > 0 ? 0 : taxOn(f.book + f.land.cost) - taxOn(f.book), { kind: 'building', id: f.id, name: RECIPES[f.recipe].facilityName, building: f.buildTicksLeft > 0 }));
  for (const t of terminalsOf(s)) if (t.land) {
    const open = t.level / Math.max(1, terminalLevels(t)), cost = Math.round(t.book * open);
    holdings.push(row(t.city, t.land, taxOn(cost + t.land.cost * open) - taxOn(cost), { kind: 'terminal', id: t.id, name: TERMINAL_NAME[t.kind], building: t.level === 0 }));
  }
  for (const p of s.plots ?? []) holdings.push({
    ...row(p.city, p, plotTax(s, p), { kind: 'empty', id: p.id, name: '', building: false }, LAND.useIt ? Math.max(0, p.since + LAND.idleWeeks - s.tick) : null),
    refund: LAND.useIt ? Math.round(LAND.idleRefund * Math.min(p.cost, landValue(s, p.city, p))) : null, fee: p.find?.fee ?? 0,
    ...(p.find ? { find: { product: p.find.recipe, name: RECIPES[p.find.recipe].name, grade: p.find.grade } } : {}),
    ...(p.ask === undefined ? {} : { ask: p.ask }),
  });
  holdings.sort((a, b) => a.city - b.city || DISTRICT_IDS.indexOf(a.district) - DISTRICT_IDS.indexOf(b.district));
  const idle = holdings.filter((r) => r.use.kind === 'empty'), waits = idle.flatMap((r) => (r.weeksLeft === null ? [] : [r.weeksLeft]));
  // What grows here comes first, as the survey window opens on the first crop.
  const options = ALL_PRODUCT_IDS.filter(canSurvey).sort((a, b) => Number(climateSuits(s, b, city)) - Number(climateSuits(s, a, city))).map((product) => ({ product, name: RECIPES[product].name, cost: surveyCost(product) })), climate = s.cities?.[city]?.climate ?? null;
  const emptyTax = (at: number, district: DistrictId, units: number, cost: number, paid?: number): number => {
    const land = { district, owned: units, cost, rented: 0, rent: 0 };
    return plotTax(s, { ...land, id: 0, city: at, since: s.tick, ...(paid === undefined ? {} : { paid }) });
  };
  const findRow = (x: { id: number; recipe: ProductId; city: number; grade: number; reserve?: number }, weeksLeft: number | null): FindRow => {
    const lot = quoteLand(s, x.city, homeDistrict(x.recipe), landUnits(x.recipe, 1));
    return { id: x.id, product: x.recipe, name: RECIPES[x.recipe].name, city: x.city, cityName: nameOf(x.city), grade: x.grade, deposit: x.reserve === undefined ? null : x.reserve / averageReserve(x.recipe, 1), units: lot.units, claimCost: lot.cost, claimRent: lot.weekly, idleTax: emptyTax(x.city, homeDistrict(x.recipe), lot.units, lot.cost), weeksLeft };
  };
  return {
    units: roundUnits(sum(holdings, (r) => r.units)), cities: new Set(holdings.map((r) => r.city)).size, worth: sum(holdings, (r) => r.worth), weekly: sum(holdings, (r) => r.weekly),
    idleUnits: roundUnits(sum(idle, (r) => r.units)), idleWeeksLeft: waits.length ? Math.min(...waits) : null, holdings,
    found: surveyFinds(s).map((x) => findRow(x, null)),
    searching: (s.surveys ?? []).filter((x) => x.ticksLeft > 0).map((x) => ({ id: x.id, product: x.recipe, name: RECIPES[x.recipe].name, city: x.city, cityName: nameOf(x.city), weeksLeft: x.ticksLeft, paid: x.fee ?? 0 })),
    listed: (worldOf(s).listed ?? []).map((x) => findRow(x, Math.max(0, x.until - s.tick))),
    offers: plotsForSale(companiesOf(worldOf(s)).filter((c) => c !== s)).map(({ plot: p }) => ({
      id: p.offerId!, city: p.city, cityName: nameOf(p.city), districtName: DISTRICT_NAMES[p.district], units: roundUnits(p.owned), worth: landValue(s, p.city, p), ask: p.ask!, idleTax: emptyTax(p.city, p.district, p.owned, p.ask!, p.ask!),
      find: p.find ? RECIPES[p.find.recipe].name : '', grade: p.find?.grade ?? null, deposit: p.find?.reserve === undefined ? null : p.find.reserve / averageReserve(p.find.recipe, 1), weeksLeft: LAND.useIt ? Math.max(0, p.since + LAND.idleWeeks - s.tick) : null,
    })),
    survey: { weeks: LAND.surveyWeeks, from: Math.min(...options.map((o) => o.cost)), limit: surveyLimitOf(s), blocked: surveyBlock(s), options },
    city, cityName: nameOf(city), climate, climateName: climate ? CLIMATE_NAMES[climate] : '',
    districts: DISTRICT_IDS.flatMap((id) => {
      const d = districtOf(s, city, id), price = d ? landPrice(s, city, id) : 0;
      return d ? [{ id, name: DISTRICT_NAMES[id], price, rentYear: Math.round(price * LAND.rentYield), full: LAND.cityUse + d.used / effectiveArea(s, city, id), shoppers: LAND.districts[id].traffic }] : [];
    }),
  };
}
/** A trial copy on which land can be searched, taken, listed and sold as well. */
function landTrial(s: GameState): GameState {
  const t = Object.assign(trial(s), { cities: structuredClone(s.cities), plots: structuredClone(s.plots), surveys: structuredClone(s.surveys), ground: structuredClone(s.ground) }), w = worldOf(t);
  w.listed = structuredClone(w.listed);
  return t;
}
/** What a round of surveys would cost and could find, and what the company has left after paying for it with as much credit as `opts` allows. */
export function surveyPreview(s: GameState, city: number, product: ProductId, plots = 1, opts: Paying = {}): SurveyQuote & Funds & { refusal: string | null; companyCashAfter: number } {
  const t = landTrial(s), refusal = surveyLand(t, city, product, plots, opts), quote = surveyQuote(s, city, product, plots);
  return { ...quote, ...fundsOf(payCheck(s, quote.cost)), refusal, companyCashAfter: t.ledger.cash };
}
/** What closing the round this way would do, with as much credit as `opts` allows. `cost` is the land bought, `weekly` the rent of the land rented, `tax` the week's tax on the land bought while it is empty, `lost` the part of the fee that becomes an expense with the finds passed on. When it is refused the round stays as it is. */
export interface ReviewPreview extends Funds { refusal: string | null; cost: number; weekly: number; tax: number; kept: number; lost: number; passed: number; companyCashAfter: number }
export function reviewPreview(s: GameState, takes: { id: number; tenure: Tenure }[], opts: Paying = {}): ReviewPreview {
  const t = landTrial(s), before = t.plots?.length ?? 0, refusal = reviewSurvey(t, takes, opts), fees = sum(s.surveys ?? [], (x) => x.fee ?? 0), taken = refusal ? [] : (t.plots ?? []).slice(before), kept = sum(taken, (p) => p.find?.fee ?? 0);
  return { ...fundsOf(payCheck(s, reviewCost(s, takes))), refusal, cost: sum(taken, (p) => p.cost), weekly: sum(taken, (p) => weeklyRent(p.rented, p.rent)), tax: sum(taken, (p) => plotTax(t, p)), kept, lost: fees - kept, passed: surveyFinds(s).length - takes.length, companyCashAfter: t.ledger.cash };
}
/** Why the company cannot take a find from the public list now, or null. */
export const listedRefusal = (s: GameState, id: number, tenure: Tenure, opts: Paying = {}): string | null => takeListed(landTrial(s), id, tenure, opts);
/** The plot that is for sale under this id, and who sells it. An offer that was taken back, sold or given another price is not found. */
const offerIn = (s: GameState, id: string): { seller: GameState; plot: Plot } | undefined => plotsForSale(companiesOf(worldOf(s))).find((x) => x.plot.offerId === id);
/** Why the company cannot buy this land of another company now, or null. */
export function offerRefusal(s: GameState, id: string, opts: Paying = {}): string | null {
  const x = offerIn(s, id);
  return x ? buyFromCompany(landTrial(s), x.seller === s ? s : landTrial(x.seller), x.plot.id, opts) : 'No longer for sale';
}
/** Buys land another company offers in the public list. */
export function buyOffer(s: GameState, id: string, opts: Paying = {}): string | null {
  const x = offerIn(s, id);
  return x ? buyFromCompany(s, x.seller, x.plot.id, opts) : 'No longer for sale';
}
/** What asking a price for empty land would mean: the gain or loss before tax if another company pays it, and what the city would pay instead is in `saleProceeds`. */
export function askPreview(s: GameState, id: number, price: number): { refusal: string | null; paid: number; fee: number; gain: number } {
  const p = s.plots?.find((x) => x.id === id), paid = p?.cost ?? 0, fee = p?.find?.fee ?? 0;
  return { refusal: askRefusal(s, id, price), paid, fee, gain: price - paid - fee };
}

// --- OPS, a founder's first days -------------------------------------------------------------------------------------
export interface StartStep { id: 'rules' | 'source' | 'finish' | 'sale'; text: string; done: boolean }
/**
 * The first steps of a company and which are done, as far as its books tell. That Source Now was used is not recorded while it is free, so
 * the second step is done once any goods or machines have come in, in whichever way.
 */
export function startSteps(s: GameState): StartStep[] {
  const has = (o: object | undefined): boolean => !!o && Object.keys(o).length > 0, sold = s.ledger.revenue !== 0;
  const rules = has(s.buyLimits) || has(s.parByType) || s.facilities.some((f) => !usesMachines(f.recipe) || (f.machineWant ?? 0) > 0);
  const sourced = sold || !!s.ahead?.length || Object.values(s.inv).some((h) => (h?.qty ?? 0) > 0) || s.facilities.some((f) => machineCount(f) > 0);
  return [
    { id: 'rules', text: 'say what your buildings may buy', done: s.facilities.length > 0 && rules },
    { id: 'source', text: 'source your buildings', done: sourced },
    { id: 'finish', text: 'finish a building', done: s.facilities.some((f) => f.buildTicksLeft === 0) && s.facilities.every((f) => f.buildTicksLeft === 0) },
    { id: 'sale', text: 'make your first sale', done: sold },
  ];
}
