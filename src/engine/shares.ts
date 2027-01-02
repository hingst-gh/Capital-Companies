/**
 * Shares (docs/plans/capital-markets.md, section 5): what a company is worth, going public, later issues, buybacks,
 * dividends to every holder, and how the owners of computer-run companies are paid and called on.
 * Every share count in the engine is in thousandths of a share (`SHARE`); every price is per whole share.
 * Every company has one listing. A private player company is all the founder's; computer-run ones start with the pool.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { D, F, GRADE_NAMES, MAX_SHARES, SHARE, onCurve, termsOf } from '../data/finance.ts';
import { blockedGrowth, bondsIssuedBy, dividendRefusal, portfolioOf, quarterCoupon, shareholders, shareOf, splitAmong } from './bonds.ts';
import { absenceBook, governmentSold, holdByGovernment } from './absence.ts';
import type { CapitalBook, Listing } from './capital.ts';
import { blockCost, countOf, heldBondsWorth, siteWorth, stockWorth } from './company.ts';
import { execEffect } from './executives.ts';
import { computerRun, keyOf, marketGrade, plannedEbit, taxOwedOf, weeklyCosts, weeksOnBooks, yearEbit } from './credit.ts';
import { founderIn, noteDeal } from './deals.ts';
import { equity, netIncome, post } from './ledger.ts';
import { callOwners } from './owners.ts';
import { badPaying, pay, payCheck } from './paying.ts';
import type { Paying } from './paying.ts';
import { companiesOf, companyById, computersOf } from './realm.ts';
import { hasClearance } from './skills.ts';
import type { GameState, Snapshot } from './state.ts';
import { statementsBetween, trailing, working } from './statements.ts';
import { badFields, badNumber } from './validate.ts';

const QUARTER = K.ticksPerMonth * 3;
const LONG_AGO = -100_000;
const usd = (cents: number) => `$${Math.floor(cents / 100).toLocaleString('en-US')}`;
/** A share count as people read it: whole shares, with up to three decimals. */
export const sharesText = (n: number): string => (n / SHARE).toLocaleString('en-US', { maximumFractionDigits: 3 });
const BAD_COUNT = 'Enter how many shares, down to a thousandth';
const whole = (n: number) => Number.isSafeInteger(n) && n >= 0;
/** Cost of a part of a position: all of it for the last piece, so nothing is left over. */
export const costPart = (cost: number, n: number, held: number): number => (n === held ? cost : Math.round(cost * (n / held)));

// --- value ----------------------------------------------------------------------------------
/**
 * Yearly return a computer-run company makes on its operating assets, after tax and after what it loses on buildings it
 * sells: the average of a whole business cycle, so that neither a good year nor the calendar moves the price. Months
 * from before its books began count at part of what its prices are planned to earn.
 */
function cycleReturn(c: GameState, op: number, x: Listing | undefined): number {
  const months = (x?.results ?? []).slice(-F.valueMonths), assets = months.reduce((a, m) => a + m.assets, 0);
  const known = months.length / F.valueMonths, made = months.reduce((a, m) => a + m.earned, 0);
  const plan = (F.openingPlanShare * plannedEbit(c) * (1 - K.corpTaxRate)) / op;
  return (assets > 0 ? known * ((made * K.ticksPerYear) / K.ticksPerMonth / assets) : 0) + (1 - known) * plan;
}
/**
 * What the company is worth to its owners before the floor of zero: its operating assets at what they earn against the
 * return investors ask, plus cash, less everything owed. Half of what they earn is taken from the books and half is what
 * such assets ordinarily earn. Assets that earn less than investors ask are worth less than they cost. A dividend lowers
 * the value by exactly what it pays.
 */
export function equityValue(c: GameState, x = listingOf(c)): number {
  const l = c.ledger, op = siteWorth(c) + stockWorth(c), asked = termsOf(marketGrade(c)).returnBp / 10000;
  const t = working(c, F.scoreWeeks), weeks = t.toTick - t.fromTick;
  const profit = op <= 0 ? 0 : c.ai ? cycleReturn(c, op, x) * op : yearEbit(c, t, true) * (1 - K.corpTaxRate);
  const earnings = Math.min(F.capMultipleMax * op, Math.max(0, profit / asked));
  const w = c.ai ? F.earningsWeight : weeks < F.earningsFromWeeks ? 0 : F.earningsWeight * Math.min(1, weeks / F.scoreWeeks);
  return Math.round((1 - w) * op * (F.assetReturn / asked) + w * earnings) + heldBondsWorth(c, 'price') + l.cash + l.revolver + l.overdraft + l.taxLoan + l.taxesPayable + l.taxesDuePriorYear + l.bonds + l.bondInterest + l.acquisitionLoan + l.absenceLoan;
}
export const fairValue = (c: GameState, x = listingOf(c)): number => Math.max(0, equityValue(c, x));

// --- listings ---------------------------------------------------------------------------------
export function listingOf(s: GameState, key = keyOf(s)): Listing | undefined {
  return s.capital?.listings.find((x) => x.key === key);
}
/** Price in cents of one whole share. */
export const perShare = (fair: number, shares: number): number => (fair / shares) * SHARE;
export const isPublic = (s: GameState): boolean => listingOf(s)?.public ?? false;
/** Publishes a listing's value and price. */
export function reprice(c: GameState, x: Listing): void {
  x.fair = fairValue(c, x);
  x.mid = perShare(x.fair, x.shares) * (1 + x.pressure);
}
const blankListing = (key: string, shares: number, byPool: boolean, poolCost = 0): Listing => ({
  key, public: byPool, shares, held: { founder: byPool ? 0 : shares, pool: byPool ? shares : 0, personal: 0 }, poolCost, pressure: 0, fair: 0, mid: 0,
  lastIssue: LONG_AGO, lastBuyback: LONG_AGO, lastFounderSale: LONG_AGO, rights: [], history: [],
});
/** A new company's listing: the founder's own private company, or a computer-run one that the pool holds in full at `cost`. */
export function newListing(c: GameState, cost = 0): Listing {
  const x = blankListing(keyOf(c), c.ai ? Math.max(1, Math.round(equity(c.ledger) / F.rivalSharePrice)) * SHARE : F.privateShares, !!c.ai, cost);
  if (c.ai) x.results = monthResults(c.history);
  reprice(c, x);
  return x;
}
/** What a month's operations earned after tax and losses on buildings sold, and the operating assets at its close. */
function monthResult(from: Snapshot, to: Snapshot): NonNullable<Listing['results']>[number] {
  const { income } = statementsBetween(from, to), l = to.ledger;
  return { earned: Math.round((income.ebit - income.disposal) * (1 - K.corpTaxRate)), assets: l.ppe + l.accumDep + l.inventory };
}
/** The same for every whole month in a run of closes. Computer-run companies keep their first close and only the latest ones after it. */
function monthResults(closes: Snapshot[]): NonNullable<Listing['results']> {
  return closes.slice(1).flatMap((h, i) => (h.tick - closes[i].tick === K.ticksPerMonth ? [monthResult(closes[i], h)] : []));
}
/** Gives every company without a listing one. The pool's stake in a computer-run company stands at what its owners paid in. */
export function ensureListings(s: GameState): void {
  const book = s.capital;
  if (!book) return;
  for (const c of companiesOf(s)) {
    if (book.listings.some((x) => x.key === keyOf(c))) continue;
    const cost = c.ai ? Math.max(0, -c.ledger.paidIn) : 0;
    book.pool.contributed += cost;
    book.listings.push(newListing(c, cost));
  }
}
/** A company ends: the other founders who held shares of it are paid `amount` for them, and hold none any more. */
export function endHoldings(c: GameState, amount: number): void {
  const key = keyOf(c), holders = shareholders(c, key), parts = splitAmong(amount, holders);
  holders.forEach(({ c: h }, i) => {
    const p = portfolioOf(h);
    h.personal.cash += parts[i]; p.sold += parts[i]; p.gains += parts[i] - p.shares[key].cost;
    delete p.shares[key];
  });
}
/** A player's company ends: outside shareholders get `outside`, and the next company starts private. The cash is taken by the caller. */
export function closeListing(s: GameState, outside: number): void {
  const book = s.capital, i = book?.listings.findIndex((x) => x.key === keyOf(s)) ?? -1;
  if (!book || i < 0) return;
  const { pool, personal, others = 0, gov = 0 } = book.listings[i].held, all = pool + personal + others + gov, away = shareOf(outside, others, all), toGov = personal + pool > 0 ? shareOf(outside, gov, all) : outside - away, toFounders = pool > 0 ? shareOf(outside, personal, all) : outside - away - toGov;
  endHoldings(s, toFounders);
  if (gov) governmentSold(s, keyOf(s), gov, toGov);
  book.pool.cash += outside - away - toFounders - toGov;
  book.pool.income += outside - away - toFounders - toGov - book.listings[i].poolCost;
  if (away) book.others = (book.others ?? 0) + away;
  book.listings[i] = blankListing(keyOf(s), F.privateShares, false);
}
/** Weekly: fades what trading did to a price, before anything else happens. */
export function fadePressure(x: { pressure: number }): void {
  x.pressure *= 1 - F.pressureDecay;
  if (Math.abs(x.pressure) < 1e-9) x.pressure = 0;
}
/** Weekly: publishes every value and price and keeps the history. */
export function repriceAll(s: GameState, tick: number): void {
  const book = s.capital;
  if (!book) return;
  for (const c of companiesOf(s)) {
    const x = listingOf(s, keyOf(c));
    if (!x) continue;
    if (c.ai && tick % K.ticksPerMonth === 0) {
      x.results = x.results ? [...x.results, ...monthResults(c.history.slice(-2))] : monthResults(c.history); // a save from before results were kept has none
      if (x.results.length > F.valueMonths) x.results.splice(0, x.results.length - F.valueMonths);
    }
    reprice(c, x);
    x.history.push({ tick, mid: x.mid, fair: x.fair });
    if (x.history.length > F.priceHistory) x.history.splice(0, x.history.length - F.priceHistory);
  }
}
/**
 * Cash for an order of `n` shares that moves the price along a line as it fills, so splitting it changes nothing.
 * Rounded against whoever places it. `after` is the pressure it leaves.
 */
export function fillOrder(x: Listing, fair: number, n: number, side: 'buy' | 'sell'): { cash: number; after: number } {
  const sign = side === 'buy' ? 1 : -1, move = F.shareImpact * (n / x.shares);
  const raw = n * (fair / x.shares) * (1 + x.pressure + (sign * move) / 2) * (1 + sign * F.shareHalfSpread);
  return { cash: Math.max(0, side === 'buy' ? Math.ceil(raw) : Math.floor(raw)), after: x.pressure + sign * move };
}

/**
 * Splits money between the holders of a company by their shares. Everyone's part is rounded down; the odd cents go to the
 * founder, or to the investors where no founder holds any.
 */
export function splitPayment(x: Listing, amount: number): { founder: number; pool: number; personal: number; others: number; gov: number } {
  const { held } = x, gov = shareOf(amount, held.gov ?? 0, x.shares), personal = shareOf(amount, held.personal, x.shares), others = shareOf(amount, held.others ?? 0, x.shares);
  const pool = held.founder > 0 ? shareOf(amount, held.pool, x.shares) : amount - personal - others - gov;
  return { founder: amount - pool - personal - others - gov, pool, personal, others, gov };
}
/** Pays the outside holders of `c` their parts of money that has just left its books. Returns its own founder's part, which the caller pays. */
function payOut(c: GameState, x: Listing, amount: number): number {
  const part = splitPayment(x, amount), book = c.capital!;
  book.pool.cash += part.pool; book.pool.income += part.pool;
  if (part.others) book.others = (book.others ?? 0) + part.others;
  if (part.gov) absenceBook(c).income += part.gov;
  const holders = part.personal ? shareholders(c, x.key) : [], parts = splitAmong(part.personal, holders);
  holders.forEach(({ c: h }, i) => { h.personal.cash += parts[i]; portfolioOf(h).dividends += parts[i]; });
  return part.founder;
}

// --- control -------------------------------------------------------------------------------------
/** While the founder holds more than half, nobody else can. */
export const keepsControl = (founder: number, shares: number): boolean => founder > F.controlShare * shares;
/** What a founder is told before a sale or an issue that leaves them with half or less, or null while they keep control. */
function controlWarning(founder: number, shares: number): string | null {
  return keepsControl(founder, shares) ? null
    : `You would hold ${((100 * founder) / shares).toFixed(1)}% of the company. Anyone who then buys more than half takes the whole company over: they have to buy you out at the market price plus ${Math.round(F.controlPremium * 100)}%, and you start again with a new one.`;
}
/** Average price of the last `F.buybackAverageWeeks` weeks, or 0 with no history. */
export function averageMid(x: Listing): number {
  const past = x.history.slice(-F.buybackAverageWeeks);
  return past.length ? past.reduce((a, h) => a + h.mid, 0) / past.length : 0;
}
/** Raises money from the pool: it pays `gross` and gets the fee back. */
function poolBuys(book: CapitalBook, x: Listing, n: number, gross: number, fee: number, ofWeek: boolean): void {
  const { pool } = book;
  pool.cash -= gross - fee; pool.income += fee; pool.fees += fee;
  if (ofWeek) pool.weekLeft = Math.max(0, pool.weekLeft - (gross - fee));
  x.held.pool += n; x.poolCost += gross;
}

// --- going public ------------------------------------------------------------------------------------
export interface IpoPlan { newShares: number; founderShares: number }
export type IpoGateId = 'course' | 'record' | 'grade' | 'value' | 'profit' | 'standing';
export interface IpoGate { id: IpoGateId; ok: boolean; text: string }
export interface IpoPreview {
  /** Everything a company needs before it can list, met or not. */
  gates: IpoGate[];
  /** Company value, and the founder's shares once restated to about $10 each. */
  fair: number; shares: number;
  /** What investors pay per whole share, how far under fair value that is, and the part of the company sold (all fractions of 1). */
  price: number; discount: number; float: number;
  /** Cash for new shares (the company's) and for the founder's own, before and after fees. */
  companyGross: number; founderGross: number; fee: number; companyNet: number; founderNet: number;
  /** The founder's part afterwards, the least and most new shares that go with the founder's own, and what investors can still pay this week. */
  founderAfter: number; leastNew: number; mostNew: number; poolLeft: number;
  /** The most new shares that leave the founder more than half. Past that `controlAtRisk` is set and `warning` says what it means. */
  keepNew: number; controlAtRisk: boolean; warning: string | null;
  /** Net profit of the last closed quarters, oldest first. */
  quarters: number[];
  error: string | null;
}
/** Net profit of the last `n` closed quarters, or fewer if the books do not go back that far. Quarters the company stood still in from end to end are passed over. */
export function quarterProfits(s: GameState, n = F.ipoQuarters): number[] {
  const ends = s.history.filter((h) => h.tick % QUARTER === 0);
  const ran = ends.slice(1).map((h, i) => ({ from: ends[i], to: h })).filter(({ from, to }) => !s.rests?.some((r) => r.from <= from.tick && (r.to ?? s.tick) >= to.tick));
  return ran.slice(-n).map(({ from, to }) => netIncome(to.ledger) - netIncome(from.ledger));
}
export function ipoGates(s: GameState): IpoGate[] {
  const grade = s.credit?.grade ?? F.ipoGrade, quarters = quarterProfits(s), left = F.provisionalWeeks - weeksOnBooks(s), c = K.securitiesCourse;
  return [
    { id: 'course', ok: hasClearance(s, c.clears), text: `The founder holds the ${c.name.toLowerCase()} (${usd(c.tuition)}, ${c.ticks} weeks, in financial services)` },
    { id: 'record', ok: left <= 0 && s.credit?.provisional === false, text: `Two years of books${left > 0 ? `: ${left} weeks to go` : ''}` },
    { id: 'grade', ok: grade <= F.ipoGrade, text: `Rated ${GRADE_NAMES[F.ipoGrade]} or better: now ${GRADE_NAMES[grade]}` },
    { id: 'value', ok: fairValue(s) >= F.ipoMinValue, text: `Worth at least ${usd(F.ipoMinValue)}: now ${usd(fairValue(s))}` },
    { id: 'profit', ok: quarters.length >= F.ipoQuarters && quarters.every((q) => q > 0), text: `A net profit in each of the last ${F.ipoQuarters} quarters` },
    { id: 'standing', ok: !s.credit?.missed && s.ledger.taxLoan === 0, text: 'No overdue bond money and no government tax loan' },
  ];
}
/** What a listing would raise today, with every condition that is not met. Changes nothing. */
export function ipoPreview(s: GameState, plan: IpoPlan): IpoPreview {
  const book = s.capital, gates = ipoGates(s), fair = fairValue(s), shares = Math.max(F.ipoMinShares, Math.round(fair / F.ipoPrice) * SHARE);
  const valid = whole(plan.newShares) && whole(plan.founderShares);
  const fresh = valid ? plan.newShares : 0, own = valid ? plan.founderShares : 0, sold = fresh + own, total = shares + fresh;
  const float = sold / total, cut = F.issueDiscount * (1 - execEffect(s, 'CFO', 'shareDiscount')), discount = cut + F.issueDiscountFloat * float, price = perShare(fair, shares) * (1 - discount);
  const companyGross = Math.floor((price * fresh) / SHARE), founderGross = Math.floor((price * own) / SHARE);
  const companyFee = Math.ceil(companyGross * F.ipoFee), founderFee = Math.ceil(founderGross * F.ipoFee), fee = companyFee + founderFee;
  const poolLeft = book ? Math.min(book.pool.weekLeft, book.pool.cash) : 0;
  const missing = gates.find((g) => !g.ok);
  const error = !book || s.ai ? 'There is no share market for this company'
    : isPublic(s) ? 'The company is already public'
    : missing ? `Not ready to go public. ${missing.text}`
    : !valid || sold <= 0 ? BAD_COUNT
    : own >= shares ? 'The founder has to keep at least one share'
    : float < F.ipoMinFloat ? `At least ${Math.round(F.ipoMinFloat * 100)}% of the company has to be sold`
    : companyGross + founderGross - fee > poolLeft ? `Investors have ${usd(poolLeft)} left for new issues this week`
    : null;
  // The most new shares investors have the money for, beside the founder's own.
  const costs = (n: number) => { const f = (n + own) / (shares + n), g = Math.floor((fair / shares) * (1 - cut - F.issueDiscountFloat * f) * n) + Math.floor((fair / shares) * (1 - cut - F.issueDiscountFloat * f) * own); return g - Math.ceil(g * F.ipoFee); };
  let mostNew = 0;
  for (let step = 2 ** 44; step >= 1 && fair > 0; step /= 2) if (costs(mostNew + step) <= poolLeft) mostNew += step;
  const warning = sold > 0 && own < shares ? controlWarning(shares - own, total) : null;
  return {
    gates, fair, shares, price, discount, float, companyGross, founderGross, fee, companyNet: companyGross - companyFee, founderNet: founderGross - founderFee,
    founderAfter: (shares - own) / total, leastNew: Math.max(0, Math.ceil((F.ipoMinFloat * shares - own) / (1 - F.ipoMinFloat))), mostNew, keepNew: Math.max(0, shares - 2 * own - 1), controlAtRisk: warning !== null, warning, poolLeft, quarters: quarterProfits(s), error,
  };
}
/** Lists the player's company: new shares raise money for the company, the founder's own shares for the founder. */
export function goPublic(s: GameState, plan: IpoPlan): string | null {
  const bad = badFields(plan, { newShares: badNumber, founderShares: badNumber });
  if (bad) return bad;
  const q = ipoPreview(s, plan);
  if (q.error) return q.error;
  const book = s.capital!, x = listingOf(s)!, { newShares, founderShares } = plan;
  x.shares = q.shares + newShares;
  x.held = { founder: q.shares - founderShares, pool: 0, personal: 0 };
  x.public = true; x.pressure = 0; x.history = [];
  x.lastIssue = s.tick;
  if (founderShares) x.lastFounderSale = s.tick;
  payIn(s, q.companyNet);
  sellerGets(s, q.founderNet);
  poolBuys(book, x, newShares + founderShares, q.companyGross + q.founderGross, q.fee, true);
  reprice(s, x);
  return null;
}
function payIn(s: GameState, net: number): void {
  if (net) post(s.ledger, { cash: net, paidIn: -net }, s.cf, 'financing');
}
function sellerGets(s: GameState, net: number): void {
  if (!net) return;
  s.personal.cash += net;
  s.personal.portfolio!.ownSales += net;
}

// --- after listing --------------------------------------------------------------------------------------
export interface ShareDeal {
  /** Average price per whole share, cash for or from the seller after any fee, and the fee. */
  price: number; cash: number; fee: number;
  /** The founder's part afterwards. */
  founderAfter: number;
  /** Shares that may still be traded this way now. */
  most: number;
  /** The founder would be left with half or less, so somebody else could take the company over; `warning` says so in words. */
  controlAtRisk: boolean; warning: string | null;
  error: string | null;
}
const noDeal = (error: string): ShareDeal => ({ price: 0, cash: 0, fee: 0, founderAfter: 1, most: 0, controlAtRisk: false, warning: null, error });
const waiting = (s: GameState, since: number): number => Math.max(0, F.shareGapWeeks - (s.tick - since));
const NO_QUOTE = 'The company is worth less than it owes, so its shares have no price';

/** What selling more new shares would raise. Changes nothing. */
export function followOnQuote(s: GameState, n: number): ShareDeal {
  const book = s.capital, x = listingOf(s), fair = fairValue(s), ok = whole(n) && n > 0;
  if (!book || !x?.public || s.ai) return noDeal('The company is not public');
  const total = x.shares + (ok ? n : 0), discount = F.followOnDiscount * (1 - execEffect(s, 'CFO', 'shareDiscount')) * (F.issueDiscount + F.issueDiscountFloat * ((ok ? n : 0) / total));
  const price = perShare(fair, x.shares) * (1 - discount), gross = ok ? Math.floor((price * n) / SHARE) : 0, fee = Math.ceil(gross * F.followOnFee);
  const grade = s.credit?.grade ?? D, left = Math.min(book.pool.weekLeft, book.pool.cash), most = Math.floor(F.followOnShare * x.shares), warning = ok ? controlWarning(x.held.founder, total) : null;
  const error = !ok ? BAD_COUNT
    : fair <= 0 ? NO_QUOTE
    : grade > F.followOnGrade ? `Investors want a ${GRADE_NAMES[F.followOnGrade]} rating or better`
    : s.credit?.missed ? 'Bond money that is overdue has to be paid first'
    : waiting(s, x.lastIssue) ? `The next issue has to wait ${waiting(s, x.lastIssue)} weeks`
    : waiting(s, x.lastBuyback) ? `After a buyback, new shares have to wait ${waiting(s, x.lastBuyback)} weeks`
    : n > most ? `One issue may add at most ${Math.round(F.followOnShare * 100)}% to the shares there are: ${sharesText(most)}`
    : gross - fee > left ? `Investors have ${usd(left)} left for new issues this week` : null;
  return { price, cash: gross - fee, fee, founderAfter: x.held.founder / total, most, controlAtRisk: warning !== null, warning, error };
}
export function followOn(s: GameState, n: number): string | null {
  const q = followOnQuote(s, n);
  if (q.error) return q.error;
  const x = listingOf(s)!;
  payIn(s, q.cash);
  poolBuys(s.capital!, x, n, q.cash + q.fee, q.fee, true);
  x.shares += n; x.lastIssue = s.tick;
  reprice(s, x);
  return null;
}

/** What the founder would get for some of their own shares. Changes nothing. */
export function founderSaleQuote(s: GameState, n: number): ShareDeal {
  const book = s.capital, x = listingOf(s), fair = fairValue(s), ok = whole(n) && n > 0;
  if (!book || !x?.public || s.ai) return noDeal('The company is not public');
  const { cash, after } = ok ? fillOrder(x, fair, n, 'sell') : { cash: 0, after: x.pressure };
  const most = Math.max(0, Math.min(x.held.founder, Math.floor(((F.pressureMax + x.pressure) / F.shareImpact) * x.shares)));
  const left = x.held.founder - (ok ? n : 0), warning = ok && left >= 0 ? controlWarning(left, x.shares) : null;
  const error = !ok ? BAD_COUNT
    : fair <= 0 ? NO_QUOTE
    : waiting(s, x.lastBuyback) ? `After a buyback, the founder's shares have to wait ${waiting(s, x.lastBuyback)} weeks`
    : left < 0 ? 'You do not hold that many shares'
    : Math.abs(after) > F.pressureMax ? 'The order would move the price too far'
    : cash > book.pool.cash ? 'Investors do not have the cash to buy them' : null;
  return { price: ok ? perShare(cash, n) : 0, cash, fee: 0, founderAfter: left / x.shares, most, controlAtRisk: warning !== null, warning, error };
}
export function sellFounderShares(s: GameState, n: number): string | null {
  const q = founderSaleQuote(s, n);
  if (q.error) return q.error;
  const book = s.capital!, x = listingOf(s)!, fair = fairValue(s);
  noteDeal(s, { kind: 'security', tick: s.tick, what: 'shares', issuer: keyOf(s), seller: founderIn(s), units: n, price: q.cash, market: Math.round((fair / x.shares) * n), fraction: n / x.shares });
  x.pressure = fillOrder(x, fair, n, 'sell').after;
  x.lastFounderSale = s.tick;
  x.held.founder -= n;
  sellerGets(s, q.cash);
  poolBuys(book, x, n, q.cash, 0, false);
  reprice(s, x);
  return null;
}

// --- tender offers ------------------------------------------------------------------------------------------
export interface TenderQuote extends ShareDeal {
  /** The premium over the market price that `price` contains. */
  premium: number; market: number;
  /** Shares holders hand in at this premium, and how many of them the offer takes: from the investors, and from other founders who hold some. */
  offered: number; taken: number; fromPool: number; fromHolder: number; holderCash: number;
}
/** Shares each kind of holder hands in at a premium: investors a part that grows with it, other founders all or nothing (`F.tenderHolderPremium`). `pull`: how much more the premium counts with investors, for a company with a finance chief. */
export function tenderedAt(x: Listing, premium: number, pull = 0): { pool: number; holder: number } {
  return { pool: Math.floor(onCurve(F.tenderCurve, premium * (1 + pull)) * x.held.pool), holder: premium >= F.tenderHolderPremium ? x.held.personal : 0 };
}
/** Why a buyback of this size cannot be paid. What lenders forbid comes first: credit would not help there. */
function payRefusal(c: GameState, cash: number, credit: number): string | null {
  const funds = payCheck(c, cash, credit);
  return dividendRefusal(c, cash, funds.cashShort) ?? funds.refusal;
}
/**
 * What an offer to buy back up to `n` shares at a premium would do. The market price it starts from is the highest of fair value,
 * today's price and the `F.buybackAverageWeeks`-week average. Holders hand in what `tenderedAt` says; when that is more than
 * was asked for, each is cut back in the same proportion. The company pays with cash and at most `credit` from the credit line. Changes nothing.
 */
export function buybackQuote(c: GameState, n: number, premium = 0, credit = 0): TenderQuote {
  const none = { premium, market: 0, offered: 0, taken: 0, fromPool: 0, fromHolder: 0, holderCash: 0 };
  const book = c.capital, x = listingOf(c), fair = fairValue(c), ok = whole(n) && n > 0;
  if (!book || !x?.public) return { ...noDeal('The company is not public'), ...none };
  const fine = premium >= 0 && premium <= F.tenderMaxPremium, market = Math.max(perShare(fair, x.shares) * Math.max(1, 1 + x.pressure), averageMid(x)), price = market * (1 + (fine ? premium : 0));
  const by = tenderedAt(x, fine ? premium : 0, execEffect(c, 'CFO', 'buyback')), offered = by.pool + by.holder, taken = ok ? Math.min(n, offered) : 0;
  const fromHolder = shareOf(taken, by.holder, offered), fromPool = taken - fromHolder, holderCash = Math.ceil((price * fromHolder) / SHARE), cash = Math.ceil((price * fromPool) / SHARE) + holderCash;
  const since = Math.max(x.lastIssue, x.lastFounderSale), left = x.shares - taken, holders = shareholders(c, x.key), handed = splitAmong(fromHolder, holders);
  const error = !ok ? BAD_COUNT
    : !fine ? `The premium can be from 0% to ${Math.round(F.tenderMaxPremium * 100)}%`
    : fair <= 0 ? NO_QUOTE
    : waiting(c, since) ? `After selling shares, a buyback has to wait ${waiting(c, since)} weeks`
    : waiting(c, x.lastBuyback) ? `The next offer has to wait ${waiting(c, x.lastBuyback)} weeks`
    : taken === 0 ? 'Nobody would hand in shares at this price'
    : left <= 0 ? 'The company cannot buy back all of its shares'
    : holders.some((h, i) => h.n - handed[i] > F.controlShare * left) ? 'It would leave another holder with more than half of the company'
    : payRefusal(c, cash, credit);
  return { price, cash, fee: 0, founderAfter: x.held.founder / Math.max(1, left), most: offered, controlAtRisk: false, warning: null, error, premium, market, offered, taken, fromPool, fromHolder, holderCash };
}
/**
 * Buys back up to `n` shares at a premium and cancels them. With the last outside share the company is private again. Founders who
 * hold shares of it hand theirs in in the same proportion. No computer-run company makes such offers by itself yet.
 */
export function buyback(c: GameState, n: number, premium = 0, opts: Paying = {}): string | null {
  const bad = badNumber(premium) ?? badPaying(opts);
  if (bad) return bad;
  const fair = fairValue(c), q = buybackQuote(c, n, premium, opts.credit), refused = q.error ?? pay(c, q.cash, opts.credit);
  if (refused) return refused;
  const { pool } = c.capital!, x = listingOf(c)!, before = x.shares, cost = costPart(x.poolCost, q.fromPool, x.held.pool), toPool = q.cash - q.holderCash;
  post(c.ledger, { paidIn: q.cash, cash: -q.cash }, c.cf, 'financing');
  pool.cash += toPool; pool.income += toPool - cost;
  x.poolCost -= cost; x.held.pool -= q.fromPool; x.held.personal -= q.fromHolder; x.shares -= q.taken;
  if (q.fromHolder) {
    const holders = shareholders(c, x.key), handed = splitAmong(q.fromHolder, holders), paid = splitAmong(q.holderCash, holders.map((h, i) => ({ c: h.c, n: handed[i] })));
    holders.forEach(({ c: h }, i) => {
      const p = portfolioOf(h), mine = p.shares[x.key], was = costPart(mine.cost, handed[i], mine.n);
      h.personal.cash += paid[i]; p.sold += paid[i]; p.gains += paid[i] - was;
      mine.n -= handed[i]; mine.cost -= was;
      if (mine.n === 0) delete p.shares[x.key];
      if (handed[i]) noteDeal(c, { kind: 'security', tick: c.tick, what: 'shares', issuer: x.key, seller: founderIn(h), buyer: x.key, units: handed[i], price: paid[i], market: Math.round((fair / before) * handed[i]), fraction: handed[i] / before });
    });
  }
  x.lastBuyback = c.tick;
  if (!c.ai && x.held.pool + x.held.personal + (x.held.others ?? 0) + (x.held.gov ?? 0) === 0) { x.public = false; x.pressure = 0; }
  reprice(c, x);
  return null;
}

/** New shares for money put in at fair value. A company worth nothing gives the most there can be. */
export function sharesFor(x: Listing, fair: number, amount: number): number {
  const most = Math.min(F.rescueDilution * x.shares, MAX_SHARES - x.shares);
  return Math.max(0, fair > 0 ? Math.min(most, Math.floor(amount / (fair / x.shares))) : most);
}
/** The founder puts money into their public company and gets new shares for it. */
export function injectForShares(s: GameState, amount: number, /** What reaches the company after the entry tax; the caller counts and pays the tax. */ net = amount): string | null {
  // New shares are issued for what reaches the company.
  const x = listingOf(s)!, n = sharesFor(x, fairValue(s), net);
  if (n < 1) return 'That is less than the price of a thousandth of a share';
  s.personal.cash -= amount;
  s.personal.invested += net;
  payIn(s, net);
  x.held.founder += n; x.shares += n;
  reprice(s, x);
  return null;
}
/** Pays every shareholder the same per share. The caller has checked the cash and the promises to lenders. */
export function payDividendProRata(s: GameState, amount: number): string | null {
  const x = listingOf(s)!;
  post(s.ledger, { dividends: amount, cash: -amount }, s.cf, 'financing');
  const mine = payOut(s, x, amount);
  s.personal.cash += mine;
  s.personal.dividends += mine;
  reprice(s, x);
  return null;
}

// --- shares the government holds ------------------------------------------------------------------------------
/** One week: the government sells the investors a part of each holding it took over, at what anybody gets for as many. It waits while they have no cash for it, trading has pushed the price too far, or the company is worth nothing. */
export function governmentSells(s: GameState): void {
  const book = s.capital, held = s.gov?.absence?.shares;
  if (!book || !held) return;
  for (const x of book.listings) {
    const mine = held[x.key], c = mine && companyById(s, x.key), fair = c ? fairValue(c, x) : 0;
    if (!mine || fair <= 0) continue;
    const n = Math.min(mine.step, mine.n), { cash, after } = fillOrder(x, fair, n, 'sell');
    if (cash > book.pool.cash || after < -F.pressureMax) continue;
    book.pool.cash -= cash; x.poolCost += cash;
    x.held.pool += n; holdByGovernment(x.held, -n); x.pressure = after;
    governmentSold(s, x.key, n, cash);
  }
}

// --- computer-run companies --------------------------------------------------------------------------------
/** Whether the owners put in more money: not into a company in default, and not a third time within two years. */
export function ownersWillFund(c: GameState): boolean {
  const x = listingOf(c), tick = c.tick + 1;
  if (!x) return true;
  return c.credit?.grade !== D && x.rights.filter((t) => t > tick - F.rescueWindow).length < F.rescueMax;
}
/** Books an owner refinancing that has just been posted as a rights issue: the pool pays by capital call, which the company owners of its cities cover as far as they can, and gets new shares at the value before it. */
export function bookRights(c: GameState, amount: number): void {
  const book = c.capital, x = listingOf(c);
  if (!book || !x) return;
  const n = sharesFor(x, Math.max(0, equityValue(c) - amount), amount);
  x.held.pool += n; x.shares += n; x.poolCost += amount;
  book.pool.contributed += amount;
  callOwners(c, amount);
  x.rights = [...x.rights.filter((t) => t > c.tick + 1 - F.rescueWindow), c.tick + 1];
  reprice(c, x);
}
/** Cash a computer-run company keeps before it pays its owners. */
export function reserveOf(c: GameState): number {
  const taxes = taxOwedOf(c);
  let busy = 0, dearest = 0;
  for (const f of c.facilities) {
    const step = blockCost(f.recipe, 1, 1) * Math.max(1, Math.round(countOf(f) * K.aiGrowStep)); // the step `rivalStep` takes
    if (f.lastUtil > 0.97) busy += step;
    dearest = Math.max(dearest, step);
  }
  let bonds = 0;
  for (const b of c.capital ? bondsIssuedBy(c.capital, keyOf(c)) : []) bonds += 2 * quarterCoupon(b) + (b.matures - c.tick <= K.ticksPerYear ? b.face : 0);
  return Math.ceil(F.rivalReserveWeeks * weeklyCosts(c) + taxes.total + F.rivalReserveSteps * Math.max(busy, dearest) + bonds);
}
/** Quarterly: computer-run companies pay down their credit line, then pay their owners from cash they have no use for. */
export function rivalPayouts(s: GameState, tick: number): void {
  const book = s.capital;
  if (!book || !F.rivalDividends) return;
  for (const c of computersOf(s)) {
    const l = c.ledger, x = listingOf(s, keyOf(c)), grade = c.credit?.grade ?? D;
    if (!x || l.overdraft < 0 || c.credit?.missed || grade > 4 || (book.offers ?? []).some((o) => o.issuer === x.key && o.posted === tick)) continue;
    let excess = l.cash - reserveOf(c);
    const repay = Math.min(excess, -l.revolver);
    if (repay > 0) { post(l, { revolver: repay, cash: -repay }, c.cf, 'financing'); excess -= repay; }
    const t = trailing(c, F.scoreWeeks), weeks = Math.max(1, t.toTick - t.fromTick);
    const made = Math.max(0, ((t.income.netIncome + t.income.depreciation + t.income.disposal) * QUARTER) / weeks);
    const amount = Math.floor(Math.min(excess, F.payoutShare * made));
    if (amount <= 0 || dividendRefusal(c, amount)) continue;
    post(l, { dividends: amount, cash: -amount }, c.cf, 'financing');
    c.personal.cash += payOut(c, x, amount);
  }
}

/** Cash a computer-run company has a use for: adding to buildings that are sold out, where its own cash is too thin, and debt that spare cash does not cover. */
export function cashUse(c: GameState): { growth: number; debt: number } {
  const l = c.ledger, blocked = blockedGrowth(c); // a step may take half of the cash, so it needs twice its cost
  return { growth: blocked > 0 ? Math.max(0, 2 * blocked - l.cash) : 0, debt: Math.max(0, -(l.revolver + l.overdraft) - Math.max(0, l.cash - reserveOf(c))) };
}
/** Shares that are for sale: the investors' own come first, then new ones that a computer-run company may still sell this week. */
export function forSale(c: GameState, x: Listing): { pool: number; fresh: number } {
  const price = fairValue(c, x) / x.shares;
  if (!computerRun(c) || c.credit?.grade === D || c.credit?.missed || price <= 0) return { pool: x.held.pool, fresh: 0 };
  const done = x.issued?.tick === c.tick ? x.issued.n : 0, week = Math.floor(F.aiIssuePerWeek * (x.shares - done)) - done;
  const use = week > 0 ? cashUse(c) : { growth: 0, debt: 0 };
  return { pool: x.held.pool, fresh: Math.max(0, Math.min(week, Math.floor((use.growth + use.debt) / price))) };
}
/** What a buyer pays for `n` shares: `toPool` for the investors' own, `toCompany` for `fresh` new ones, which are never sold under fair value. */
export function fillPurchase(x: Listing, fair: number, n: number): { cash: number; after: number; fromPool: number; fresh: number; toPool: number; toCompany: number } {
  const fromPool = Math.min(n, x.held.pool), fresh = n - fromPool, old = fromPool ? fillOrder(x, fair, fromPool, 'buy') : { cash: 0, after: x.pressure };
  const add = fresh ? fillOrder({ ...x, pressure: Math.max(0, old.after) }, fair, fresh, 'buy') : { cash: 0, after: old.after };
  return { cash: old.cash + add.cash, after: add.after, fromPool, fresh, toPool: old.cash, toCompany: add.cash };
}
/** Books new shares sold to a player: cash for the company, and what growth does not need goes to its debts at once. The buyer's holding is the caller's to book. */
export function issueOnDemand(c: GameState, x: Listing, n: number, cash: number): void {
  const l = c.ledger, use = cashUse(c);
  payIn(c, cash);
  const over = Math.min(-l.overdraft, Math.max(0, cash - use.growth)), line = Math.min(-l.revolver, Math.max(0, cash - use.growth - over));
  if (over + line > 0) post(l, { overdraft: over, revolver: line, cash: -(over + line) }, c.cf, 'financing');
  x.shares += n;
  x.issued = { tick: c.tick, n: n + (x.issued?.tick === c.tick ? x.issued.n : 0) };
}

/** Dividends a company declared over the last year, or since its books began. */
export function dividendsOfYear(c: GameState): number {
  const from = c.history.filter((h) => h.tick <= c.tick - K.ticksPerYear).at(-1) ?? c.history[0];
  return c.ledger.dividends - (from?.ledger.dividends ?? 0);
}

// --- views ---------------------------------------------------------------------------------------------------
export interface Holders { shares: number; founder: number; pool: number; personal: number; others?: number; public: boolean }
/** Who holds a company. */
export function holdersOf(s: GameState, key = keyOf(s)): Holders | null {
  const x = listingOf(s, key);
  return x ? { shares: x.shares, ...x.held, public: x.public } : null;
}
