/**
 * The founder's own investing (docs/plans/capital-markets.md, sections 4.4 and 6). Orders trade at once
 * against the investor pool and touch only personal cash, the portfolio and the pool, never a company ledger.
 */
import { F, SHARE } from '../data/finance.ts';
import { bondBoard, bondsHeldBy, companyOf, fairPrice, portfolioOf, sharesHeldBy } from './bonds.ts';
import type { BondView } from './bonds.ts';
import { founderIn, noteDeal } from './deals.ts';
import { computerRun, debtOf, keyOf, ratingOf } from './credit.ts';
import type { Grade } from '../data/finance.ts';
import { complexity, countOf, creditAvailable, laborValueAt, weeklyWages } from './company.ts';
import { nameOf, trialWorld } from './realm.ts';
import type { Listing } from './capital.ts';
import { costPart, dividendsOfYear, equityValue, fairValue, fillOrder, fillPurchase, forSale, issueOnDemand, listingOf, perShare, reprice, sharesText } from './shares.ts';
import { entryTax, takeEntryTax } from './founderTax.ts';
import { buyoutFunds, buyoutGap, closeSale, takeoverBill, takeoverRefusal } from './takeover.ts';
import type { BuyoutGap, TakeoverRecord } from './takeover.ts';
import { takeoverWarning } from './takeoverWarning.ts';
import type { TakeoverWarning } from './takeoverWarning.ts';
import { askForCredit, canIssueBond } from './paying.ts';
import type { Funds, Paying } from './paying.ts';
import type { GameState } from './state.ts';
import { badCredit, badFields, badSwitch } from './validate.ts';

export interface TradeQuote {
  /** Cash the founder pays or gets, and the price it comes to per $100 of face. */
  cash: number; per100: number;
  /** What the order does to the price: the share of a price move from trading, before and after. */
  pressure: number; after: number;
  error: string | null;
}
/** What an order would trade at now. The price moves along a line as the order fills, so splitting it changes nothing. */
export function bondTradeQuote(s: GameState, id: number, face: number, side: 'buy' | 'sell'): TradeQuote {
  const book = s.capital, b = book?.bonds.find((x) => x.id === id);
  const none = (error: string): TradeQuote => ({ cash: 0, per100: 0, pressure: b?.pressure ?? 0, after: b?.pressure ?? 0, error });
  if (s.ai) return none('Only a founder can trade');
  if (!book || !b) return none('No such bond');
  if (b.issuer === keyOf(s) && side === 'buy' && !F.ownBonds) return none('Founders cannot trade their own company\'s bonds');
  if (!Number.isSafeInteger(face) || face <= 0 || face % F.bondLot !== 0) return none('Bonds trade in steps of $1,000');
  const move = F.bondImpact * (face / b.face), sign = side === 'buy' ? 1 : -1;
  const raw = face * fairPrice(s, b) * (1 + b.pressure + (sign * move) / 2) * (1 + sign * F.bondHalfSpread);
  // Rounding is always against the founder.
  const cash = Math.max(0, side === 'buy' ? Math.ceil(raw) : Math.floor(raw)), after = b.pressure + sign * move;
  const error = side === 'buy'
    ? face > b.held.pool ? 'Investors do not hold that much of this bond' : cash > s.personal.cash ? 'Not enough personal cash' : null
    : face > bondsHeldBy(s, id) ? 'You do not hold that much of this bond' : cash > book.pool.cash ? 'Investors do not have the cash to buy it' : null;
  return { cash, per100: (cash / face) * 100, pressure: b.pressure, after, error: error ?? (Math.abs(after) > F.pressureMax ? 'The order would move the price too far' : null) };
}

export function buyBond(s: GameState, id: number, face: number): string | null {
  const q = bondTradeQuote(s, id, face, 'buy');
  if (q.error) return q.error;
  const { pool, bonds } = s.capital!, b = bonds.find((x) => x.id === id)!, p = portfolioOf(s);
  const cost = costPart(b.poolCost, face, b.held.pool);
  s.personal.cash -= q.cash;
  pool.cash += q.cash; pool.income += q.cash - cost; b.poolCost -= cost;
  b.held.pool -= face; b.held.personal += face; b.pressure = q.after;
  const mine = (p.bonds[id] ??= { face: 0, cost: 0 });
  mine.face += face; mine.cost += q.cash; p.bought += q.cash;
  noteDeal(s, { kind: 'security', tick: s.tick, what: 'bond', issuer: b.issuer, bond: id, buyer: founderIn(s), units: face, price: q.cash, market: Math.round(face * fairPrice(s, b)), fraction: face / b.face, heldAfter: mine.face / b.face });
  return null;
}
export function sellBond(s: GameState, id: number, face: number): string | null {
  const q = bondTradeQuote(s, id, face, 'sell');
  if (q.error) return q.error;
  const { pool, bonds } = s.capital!, b = bonds.find((x) => x.id === id)!, p = portfolioOf(s), mine = p.bonds[id];
  const cost = costPart(mine.cost, face, mine.face);
  s.personal.cash += q.cash;
  pool.cash -= q.cash; b.poolCost += q.cash;
  b.held.pool += face; b.held.personal -= face; b.pressure = q.after;
  mine.face -= face; mine.cost -= cost; p.sold += q.cash; p.gains += q.cash - cost;
  if (mine.face === 0) delete p.bonds[id];
  noteDeal(s, { kind: 'security', tick: s.tick, what: 'bond', issuer: b.issuer, bond: id, seller: founderIn(s), units: face, price: q.cash, market: Math.round(face * fairPrice(s, b)), fraction: face / b.face });
  return null;
}

// --- shares ---------------------------------------------------------------------------------
export interface ShareTradeQuote {
  /** What the order trades: as many shares as were asked for, or fewer where `stopped` says why. */
  shares: number;
  /** The order would take the founder past half, but their company is private and cannot pay out everyone else, or they cannot pay the entry tax themselves. It then buys only up to half, or nothing with an error when they are there already. */
  stopped: ControlStop | null;
  /** Cash the founder pays or gets, and the average price per whole share. */
  cash: number; average: number;
  /** What the order does to the price: the share of a price move from trading, before and after. */
  pressure: number; after: number;
  /** The founder's part of the company afterwards. */
  stakeAfter: number;
  /** The order takes the founder past half, so their company takes it over at once (see `takeoverPreview`). */
  takeover: boolean;
  /** Entry tax a takeover adds, from the founder's own cash: what they paid for the shares, this order included, goes into their company with them. */
  entryTax: number;
  /** Shares the founder may still buy, before this order, under the ownership limit on computer-run companies. Null when there is no limit. */
  capRoom: number | null;
  /** Shares in a purchase that a computer-run company issues for it, because investors have too few left. */
  fresh: number;
  error: string | null;
}
/** Shares of one company a buyer may still buy this week, however many orders they split it over. */
export function roomThisWeek(s: GameState, x: Listing, buyer = keyOf(s)): number {
  return Math.max(0, Math.floor(F.buyPerTick * x.shares) - (x.bought?.tick === s.tick ? x.bought.by[buyer] ?? 0 : 0));
}
/** Shares the founder may still buy before they own `F.aiOwnershipCap` of a computer-run company; none while they are over it. Null for a player's company, which has no limit. */
export function ownershipRoom(s: GameState, x: Listing): number | null {
  const c = companyOf(s, x.key);
  return c && computerRun(c) ? Math.max(0, Math.floor(F.aiOwnershipCap * x.shares) - sharesHeldBy(s, x.key)) : null;
}
const usd = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`;
const shortOfTax = (short: number, tax: number): string => `Not enough personal cash: what you paid for these shares goes into your company with the takeover, and the entry tax on it is ${usd(tax)}. You are ${usd(short)} short`;
/**
 * Why an order that would pass half of a player's company stops there. Two purses have to cover a takeover. The buying company pays the other
 * holders; only a private one can fall `short` of that (`buyoutGap`). Its founder pays the order and the `entryTax` from their own cash, whether the company
 * is public or private; `ownShort` is what is missing there. `why` names what is missing.
 */
export interface ControlStop extends BuyoutGap { entryTax: number; ownShort: number }
/** `order` and `tax`: what the founder would pay for the shares, and in entry tax on all their shares of it. An order they cannot pay even without the tax is refused, not stopped, unless the company is short as well. */
function controlStop(s: GameState, c: GameState, n: number, order: number, tax: number): ControlStop | null {
  const gap = buyoutGap(s, s, c, n), ownShort = Math.max(0, order + tax - s.personal.cash);
  if (!gap && (!ownShort || order > s.personal.cash)) return null;
  const own = ownShort > 0 ? shortOfTax(ownShort, tax) : tax > 0 ? `You would also pay ${usd(tax)} of entry tax, from your own cash` : null;
  return { ...(gap ?? { cost: takeoverBill(s, s, c, n), funds: buyoutFunds(s), short: 0, listing: null }), entryTax: tax, ownShort, why: [gap?.why, own].filter(Boolean).join('. ') };
}
/** What an order for another company's shares would trade at now. Changes nothing. */
export function shareTradeQuote(s: GameState, key: string, n: number, side: 'buy' | 'sell'): ShareTradeQuote {
  const book = s.capital, x = listingOf(s, key), c = companyOf(s, key), pressure = x?.pressure ?? 0, capRoom = x ? ownershipRoom(s, x) : null, mine = sharesHeldBy(s, key);
  const none = (error: string): ShareTradeQuote => ({ shares: 0, stopped: null, cash: 0, average: 0, pressure, after: pressure, stakeAfter: x ? mine / x.shares : 0, takeover: false, entryTax: 0, capRoom, fresh: 0, error });
  if (s.ai) return none('Only a founder can trade');
  if (!book || !x || !c) return none('No such company');
  if (key === keyOf(s)) return none('Founders cannot trade their own company\'s shares');
  if (!x.public) return none('The company is not public');
  if (!Number.isSafeInteger(n) || n <= 0) return none('Enter how many shares, down to a thousandth');
  const fair = fairValue(c);
  if (fair <= 0) return none('The company is worth less than it owes, so its shares have no price');
  const sale = side === 'buy' ? forSale(c, x) : null, most = sale ? sale.pool + sale.fresh : 0;
  if (sale && n > most) return none(!computerRun(c) ? 'Investors do not hold that many of these shares'
    : `${most ? `Only ${sharesText(most)} shares are for sale this week` : 'No shares are for sale this week'}: ${sale.fresh ? 'investors have no more, and the company sells only a few new ones a week' : 'investors have no more, and the company has no use for more cash'}`);
  if (side === 'sell' && n > mine) return none('You do not hold that many of these shares');
  const fill = side === 'buy' ? fillPurchase(x, fair, n) : null, { cash, after } = fill ?? fillOrder(x, fair, n, side), held = mine + (side === 'buy' ? n : -n), room = roomThisWeek(s, x);
  const takeover = side === 'buy' && held > F.controlShare * x.shares;
  const tax = takeover && !computerRun(c) ? entryTax(s, (s.personal.portfolio?.shares[key]?.cost ?? 0) + cash) : 0;
  if (takeover && !computerRun(c) && n <= room && takeoverRefusal(s, s, c) === null) {
    const stopped = controlStop(s, c, n, cash, tax), left = Math.floor(F.controlShare * x.shares) - mine;
    if (stopped) return left > 0 ? { ...shareTradeQuote(s, key, left, 'buy'), stopped } : { ...none(stopped.why), stopped };
  }
  const error = side === 'buy'
    ? takeover && computerRun(c) ? takeoverRefusal(s, s, c)
    : capRoom !== null && n > capRoom ? `One player may own at most ${Math.round(F.aiOwnershipCap * 100)}% of a computer-run company, so that everyone can buy in: ${capRoom ? `you can buy ${sharesText(capRoom)} more shares` : 'you cannot buy more'}`
    : n > room ? `One buyer may buy at most ${Math.round(F.buyPerTick * 100)}% of a company a week: ${sharesText(room)} shares are left` : cash > s.personal.cash ? 'Not enough personal cash' : takeover ? takeoverRefusal(s, s, c) : null
    : cash > book.pool.cash ? 'Investors do not have the cash to buy them' : null;
  return { shares: n, stopped: null, cash, average: perShare(cash, n), pressure, after, stakeAfter: held / x.shares, takeover, entryTax: tax, capRoom, fresh: fill?.fresh ?? 0, error: error ?? (Math.abs(after) > F.pressureMax ? 'The order would move the price too far' : null) };
}
/** Buys shares. An order that takes the founder past half is refused unless `confirmTakeover` is set; it then closes the takeover in the same operation.
 * Where their private company could not pay for it, or they could not pay the entry tax, the order buys only up to half: the quote's `shares`, with the reason in `stopped`.
 * The company pays for a takeover from its cash, then the credit line, then a loan for the rest. `credit` has to allow the part from the credit line. */
export function buyShares(s: GameState, key: string, n: number, opts: { confirmTakeover?: boolean } & Paying = {}): string | null {
  const bad = badFields(opts, { confirmTakeover: badSwitch, credit: badCredit });
  if (bad) return bad;
  const q = shareTradeQuote(s, key, n, 'buy');
  if (q.error) return q.error;
  if (q.takeover && !opts.confirmTakeover) return 'This order takes you past half of the company, so your company takes it over. Confirm the takeover to go ahead, once you have seen what it costs and whether your company can carry it';
  if (q.takeover) {
    const { deal } = takeoverPreview(s, key, n);
    const refused = deal && takeoverCreditRefusal(deal.credit, deal.loan, opts.credit);
    if (refused) return refused;
  }
  carryOut(s, key, q.shares, q);
  return null;
}
/** Why a takeover that draws this much on the credit line, next to this loan, needs more credit than was allowed, or null. */
export const takeoverCreditRefusal = (drawn: number, loan: number, credit = 0): string | null => (drawn > credit ? askForCredit(drawn + loan, drawn, loan > 0 ? ' next to the takeover loan' : '') : null);
/** Books an order that has been checked, with the takeover it sets off. */
function carryOut(s: GameState, key: string, n: number, q: ShareTradeQuote): void {
  const { pool } = s.capital!, c = companyOf(s, key)!, x = listingOf(s, key)!, p = portfolioOf(s), fair = fairValue(c), market = Math.round((fair / x.shares) * n), { fromPool, fresh, toPool, toCompany } = fillPurchase(x, fair, n);
  const cost = fromPool ? costPart(x.poolCost, fromPool, x.held.pool) : 0;
  s.personal.cash -= q.cash;
  pool.cash += toPool; pool.income += toPool - cost; x.poolCost -= cost;
  if (fresh) issueOnDemand(c, x, fresh, toCompany);
  x.held.pool -= fromPool; x.held.personal += n; x.pressure = q.after;
  if (x.bought?.tick !== s.tick) x.bought = { tick: s.tick, by: {} };
  x.bought.by[keyOf(s)] = (x.bought.by[keyOf(s)] ?? 0) + n;
  const mine = (p.shares[key] ??= { n: 0, cost: 0 });
  mine.n += n; mine.cost += q.cash; p.bought += q.cash;
  reprice(c, x);
  noteDeal(s, { kind: 'security', tick: s.tick, what: 'shares', issuer: key, buyer: founderIn(s), units: n, price: q.cash, market, fraction: n / x.shares, heldAfter: mine.n / x.shares });
  if (!q.takeover) return;
  // The founder's shares turn into a part of their own company. What they paid for them counts as personal money put into it, and the founder pays the tax on top.
  s.personal.cash -= mine.cost - takeEntryTax(s, mine.cost);
  closeSale(s, c);
}
/** The largest order in thousandths of a share that costs, or brings in, no more than this much money. Limits on the order are not looked at. 0 for a private company, whose worth this would tell. */
export function sharesForMoney(s: GameState, key: string, cents: number, side: 'buy' | 'sell'): number {
  const x = listingOf(s, key), c = companyOf(s, key), fair = c ? fairValue(c) : 0;
  if (!x?.public || fair <= 0 || !(cents > 0)) return 0;
  // Both ways a larger order moves more money, so halving steps find it.
  const most = side === 'buy' ? x.shares : sharesHeldBy(s, key), cash = (n: number) => (side === 'buy' ? fillPurchase(x, fair, n) : fillOrder(x, fair, n, 'sell')).cash;
  let n = 0;
  for (let step = 2 ** Math.floor(Math.log2(Math.max(1, most))); step >= 1; step /= 2) if (n + step <= most && cash(n + step) <= cents) n += step;
  return n;
}
/** The company's bill for the other shareholders is not in cash when `cashShort` is above 0: the credit line covers it first (`deal.credit`), then the loan. */
export interface TakeoverPreview extends Funds {
  error: string | null;
  /** The crossing order itself, from the founder's own cash. */
  order: number;
  /** What the founder paid for all their shares of it, this order included, which counts as money put into their company, and the entry tax on that. They pay it on top of the order. */
  counted: number; entryTax: number;
  /** All that the takeover costs: the founder's `order` and `entryTax`, and the company's `bill`. */
  total: number;
  /** Everything that changes hands: see `TakeoverRecord`. Null with an error. */
  deal: TakeoverRecord | null;
  /** All that the company pays in cash, premium included: to the other founder, and where it is private to everyone else. */
  bill: number;
  gradeBefore: Grade; gradeAfter: Grade;
  /** Everything that carries interest, after the deal. */
  debtAfter: number;
  /** The founder's part of their own company after the deal. */
  ownAfter: number;
  /** Complexity load against the cap before and after, and the share of its people's work that still counts. */
  loadBefore: number; loadAfter: number; workAfter: number;
  /** Admin overhead in the first week after the deal, at today's payroll. */
  overheadAfter: number;
  buildings: number;
  /** Why the company may not be able to carry this, from the books of both as they are now. Null when nothing speaks against it. It stops nothing. */
  warning: TakeoverWarning | null;
}
/** The whole takeover that an order would set off, worked out on a copy of the realm. Changes nothing. */
export function takeoverPreview(s: GameState, key: string, n: number): TakeoverPreview {
  const grade = s.credit?.grade ?? 3, load = complexity(s).ratio, q = shareTradeQuote(s, key, n, 'buy');
  const out: TakeoverPreview = { error: q.error ?? (q.takeover ? null : q.stopped?.why ?? 'This order does not take you past half'), order: q.cash, counted: q.takeover ? (s.personal.portfolio?.shares[key]?.cost ?? 0) + q.cash : 0, entryTax: q.entryTax, total: 0, deal: null, bill: 0, gradeBefore: grade, gradeAfter: grade, debtAfter: debtOf(s), ownAfter: 0, loadBefore: load, loadAfter: load, workAfter: laborValueAt(load), overheadAfter: 0, buildings: 0, warning: null, cashShort: 0, creditAvailable: creditAvailable(s), canIssueBond: canIssueBond(s) };
  if (out.error) return out;
  const c = trialWorld(s), buildings = companyOf(s, key)!.facilities.reduce((a, f) => a + countOf(f), 0);
  carryOut(c, key, n, q);
  const deal = c.capital!.takeovers!.at(-1)!, { ratio: after, adminRate } = complexity(c);
  const bill = deal.toFounder + (deal.toOthers ?? 0);
  return { ...out, deal, total: q.cash + q.entryTax + bill, cashShort: deal.credit + deal.loan, bill, gradeAfter: deal.gradeAfter, debtAfter: debtOf(c), ownAfter: listingOf(c)!.held.founder / listingOf(c)!.shares, loadAfter: after, workAfter: laborValueAt(after), overheadAfter: Math.round(adminRate * c.facilities.reduce((a, f) => a + weeklyWages(f), 0)), buildings, warning: takeoverWarning(s, companyOf(s, key)!, c) };
}
export function sellShares(s: GameState, key: string, n: number): string | null {
  const q = shareTradeQuote(s, key, n, 'sell');
  if (q.error) return q.error;
  const { pool } = s.capital!, x = listingOf(s, key)!, p = portfolioOf(s), mine = p.shares[key], cost = costPart(mine.cost, n, mine.n);
  noteDeal(s, { kind: 'security', tick: s.tick, what: 'shares', issuer: key, seller: founderIn(s), units: n, price: q.cash, market: Math.round((fairValue(companyOf(s, key)!) / x.shares) * n), fraction: n / x.shares });
  s.personal.cash += q.cash;
  pool.cash -= q.cash; x.poolCost += q.cash;
  x.held.pool += n; x.held.personal -= n; x.pressure = q.after;
  mine.n -= n; mine.cost -= cost; p.sold += q.cash; p.gains += q.cash - cost;
  if (mine.n === 0) delete p.shares[key];
  reprice(companyOf(s, key)!, x);
  return null;
}

/**
 * Clears out the founder's portfolio, as when their account is wiped: everything is sold to the investors, and what they cannot or
 * will not buy today is left to them for nothing, so that no share or bond is ever without a holder.
 */
export function releasePortfolio(s: GameState): void {
  const p = portfolioOf(s), book = s.capital;
  if (!book) return;
  for (const [key, mine] of Object.entries(p.shares)) if (sellShares(s, key, mine.n) !== null) {
    const x = listingOf(s, key)!;
    x.held.pool += mine.n; x.held.personal -= mine.n; p.gains -= mine.cost;
    delete p.shares[key];
  }
  for (const [id, mine] of Object.entries(p.bonds)) if (sellBond(s, Number(id), mine.face) !== null) {
    const b = book.bonds.find((x) => x.id === Number(id))!;
    b.held.pool += mine.face; b.held.personal -= mine.face; p.gains -= mine.cost;
    delete p.bonds[Number(id)];
  }
}

export interface ShareView {
  key: string; name: string; public: boolean; gradeName: string;
  shares: number;
  /** Company value, and per share: middle, buying and selling price, in cents. */
  fair: number; mid: number; bid: number; ask: number;
  /** The founder's own holding, what investors hold, and the most the founder could still buy this week. */
  mine: number; pool: number; /** New shares the company would sell this week once investors have none left. */ fresh: number; roomToBuy: number;
  /** What is left under the ownership limit on computer-run companies, already counted in `roomToBuy`. Null when there is no limit. */
  capRoom: number | null;
  /** Change of the middle price over a year, or since the oldest price kept; null without one. */
  yearChange: number | null;
  /** Dividends of the last year, or since its books began, against its value today; null when it has no price. */
  dividendYield: number | null;
  /** It owes more than it is worth, so it has no price. */
  worthless: boolean;
}
/** One company's shares as a screen would show them. Changes nothing. Null for a private company that is not the asker's own: what it is worth is its own business. */
export function shareView(s: GameState, key: string): ShareView | null {
  const x = listingOf(s, key), c = companyOf(s, key);
  if (!x || !c || (!x.public && key !== keyOf(s))) return null;
  const fair = fairValue(c), mid = perShare(fair, x.shares) * (1 + x.pressure), was = x.history.find((h) => h.tick >= s.tick - 48 && h.tick < s.tick)?.mid;
  const own = key === keyOf(s), mine = own ? x.held.founder : sharesHeldBy(s, key), capRoom = own ? null : ownershipRoom(s, x), sale = forSale(c, x);
  return {
    key, name: own ? 'Your company' : nameOf(c), public: x.public, gradeName: ratingOf(s, key)!.name, shares: x.shares, fair, mid,
    bid: mid * (1 - F.shareHalfSpread), ask: mid * (1 + F.shareHalfSpread), mine, pool: x.held.pool, fresh: sale.fresh,
    roomToBuy: own ? 0 : Math.min(sale.pool + sale.fresh, roomThisWeek(s, x), capRoom ?? Infinity), capRoom, yearChange: was ? mid / was - 1 : null, dividendYield: fair > 0 ? dividendsOfYear(c) / fair : null, worthless: equityValue(c) <= 0,
  };
}
/** Every public company, in realm order. */
export const shareBoard = (s: GameState): ShareView[] => (s.capital?.listings ?? []).filter((x) => x.public).map((x) => shareView(s, x.key)).filter((v) => v !== null);
/** A company's prices and what buying and selling `n` of its shares would come to. */
export function shareQuote(s: GameState, key: string, n: number): (ShareView & { buy: ShareTradeQuote; sell: ShareTradeQuote }) | null {
  const v = shareView(s, key);
  return v && { ...v, buy: shareTradeQuote(s, key, n, 'buy'), sell: shareTradeQuote(s, key, n, 'sell') };
}

// --- the founder's portfolio -------------------------------------------------------------------
/** Income the founder has realised on securities so far: interest, dividends, gains and sales of their own shares. */
export function realizedOf(s: GameState): number {
  const p = s.personal.portfolio;
  return p ? p.coupons + p.dividends + p.gains + p.ownSales : 0;
}
export interface PortfolioView {
  /** Each stake with what it cost and what it would fetch now, before the order's own effect on the price. */
  shares: (ShareView & { cost: number; worth: number; stake: number })[];
  /** Each bond with what it cost and what it would fetch now, before the order's own effect on the price. */
  bonds: (BondView & { cost: number; worth: number })[];
  worth: number; cost: number; coupons: number; dividends: number; gains: number; ownSales: number;
  /** Realised income that will count at the exit tax of this run. */
  taxable: number;
}
const bidFor = (b: BondView): number => Math.floor(b.mine * (b.price / 100) * (1 - F.bondHalfSpread));
/** The founder's securities. Changes nothing. */
export function portfolioView(s: GameState): PortfolioView {
  const p = s.personal.portfolio;
  const bonds = Object.keys(p?.bonds ?? {}).length ? bondBoard(s).filter((b) => b.mine > 0).map((b) => ({ ...b, cost: p!.bonds[b.id]?.cost ?? 0, worth: bidFor(b) })) : [];
  const shares = Object.keys(p?.shares ?? {}).length ? shareBoard(s).filter((v) => p!.shares[v.key]).map((v) => ({ ...v, cost: p!.shares[v.key].cost, worth: Math.floor((v.mine / SHARE) * v.bid), stake: v.mine / v.shares })) : [];
  const all = [...shares, ...bonds];
  return {
    shares, bonds, worth: all.reduce((a, b) => a + b.worth, 0), cost: all.reduce((a, b) => a + b.cost, 0), coupons: p?.coupons ?? 0, dividends: p?.dividends ?? 0,
    gains: p?.gains ?? 0, ownSales: p?.ownSales ?? 0, taxable: F.taxSecurities ? realizedOf(s) - (s.founder?.run.startSecurities ?? 0) : 0,
  };
}
export const portfolioWorth = (s: GameState): number => portfolioView(s).worth;
