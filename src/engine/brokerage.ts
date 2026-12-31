/**
 * The founder's own investing (docs/plans/capital-markets.md, sections 4.4 and 6). Orders trade at once
 * against the investor pool and touch only personal cash, the portfolio and the pool, never a company ledger.
 */
import { F } from '../data/finance.ts';
import { bondBoard, companyOf, fairPrice, portfolioOf } from './bonds.ts';
import type { BondView } from './bonds.ts';
import { debtOf, keyOf, ratingOf } from './credit.ts';
import type { Grade } from '../data/finance.ts';
import { complexity, countOf, laborValueAt, weeklyWages } from './company.ts';
import { cloneWorld } from './realm.ts';
import type { Listing } from './capital.ts';
import { costPart, dividendsOfYear, equityValue, fairValue, fillOrder, listingOf, reprice } from './shares.ts';
import { takeOver, takeoverRefusal } from './takeover.ts';
import type { TakeoverRecord } from './takeover.ts';
import type { GameState } from './state.ts';
import { badFields, badSwitch } from './validate.ts';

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
    : face > b.held.personal ? 'You do not hold that much of this bond' : cash > book.pool.cash ? 'Investors do not have the cash to buy it' : null;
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
  return null;
}

// --- shares ---------------------------------------------------------------------------------
export interface ShareTradeQuote {
  /** Cash the founder pays or gets, and the average price per share. */
  cash: number; average: number;
  /** What the order does to the price: the share of a price move from trading, before and after. */
  pressure: number; after: number;
  /** The founder's part of the company afterwards. */
  stakeAfter: number;
  /** The order takes the founder past half, so their company has to buy everyone else out at once (see `takeoverPreview`). */
  takeover: boolean;
  error: string | null;
}
/** Shares of one company a buyer may still buy this week, however many orders they split it over. */
export function roomThisWeek(s: GameState, x: Listing, buyer = keyOf(s)): number {
  return Math.max(0, Math.floor(F.buyPerTick * x.shares) - (x.bought?.tick === s.tick ? x.bought.by[buyer] ?? 0 : 0));
}
/** What an order for a computer-run company's shares would trade at now. Changes nothing. */
export function shareTradeQuote(s: GameState, key: string, n: number, side: 'buy' | 'sell'): ShareTradeQuote {
  const book = s.capital, x = listingOf(s, key), c = companyOf(s, key), pressure = x?.pressure ?? 0;
  const none = (error: string): ShareTradeQuote => ({ cash: 0, average: 0, pressure, after: pressure, stakeAfter: x ? x.held.personal / x.shares : 0, takeover: false, error });
  if (s.ai) return none('Only a founder can trade');
  if (!book || !x || !c) return none('No such company');
  if (c === s) return none('Founders cannot trade their own company\'s shares');
  if (!x.public) return none('The company is not public');
  if (!Number.isSafeInteger(n) || n <= 0) return none('Enter a whole number of shares');
  const fair = fairValue(c);
  if (fair <= 0) return none('The company is worth less than it owes, so its shares have no price');
  if (side === 'buy' && n > x.held.pool) return none('Investors do not hold that many of these shares');
  if (side === 'sell' && n > x.held.personal) return none('You do not hold that many of these shares');
  const { cash, after } = fillOrder(x, fair, n, side), held = x.held.personal + (side === 'buy' ? n : -n), room = roomThisWeek(s, x);
  const takeover = side === 'buy' && held > F.controlShare * x.shares;
  const error = side === 'buy'
    ? n > room ? `One buyer may buy at most ${Math.round(F.buyPerTick * 100)}% of a company a week: ${room.toLocaleString('en-US')} shares are left` : cash > s.personal.cash ? 'Not enough personal cash' : takeover ? takeoverRefusal(s) : null
    : cash > book.pool.cash ? 'Investors do not have the cash to buy them' : null;
  return { cash, average: cash / n, pressure, after, stakeAfter: held / x.shares, takeover, error: error ?? (Math.abs(after) > F.pressureMax ? 'The order would move the price too far' : null) };
}
/** Buys shares. An order that takes the founder past half is refused unless `confirmTakeover` is set; it then closes the takeover in the same operation. */
export function buyShares(s: GameState, key: string, n: number, opts: { confirmTakeover?: boolean } = {}): string | null {
  const bad = badFields(opts, { confirmTakeover: badSwitch });
  if (bad) return bad;
  const q = shareTradeQuote(s, key, n, 'buy');
  if (q.error) return q.error;
  if (q.takeover && !opts.confirmTakeover) return 'This order takes you past half of the company, so your company has to buy out everyone else. Confirm the takeover to go ahead';
  const { pool } = s.capital!, x = listingOf(s, key)!, p = portfolioOf(s), cost = costPart(x.poolCost, n, x.held.pool);
  s.personal.cash -= q.cash;
  pool.cash += q.cash; pool.income += q.cash - cost; x.poolCost -= cost;
  x.held.pool -= n; x.held.personal += n; x.pressure = q.after;
  if (x.bought?.tick !== s.tick) x.bought = { tick: s.tick, by: {} };
  x.bought.by[keyOf(s)] = (x.bought.by[keyOf(s)] ?? 0) + n;
  const mine = (p.shares[key] ??= { n: 0, cost: 0 });
  mine.n += n; mine.cost += q.cash; p.bought += q.cash;
  reprice(companyOf(s, key)!, x);
  if (q.takeover) takeOver(s, s, companyOf(s, key)!);
  return null;
}
export interface TakeoverPreview {
  error: string | null;
  /** The crossing order itself, from the founder's own cash. */
  order: number;
  /** Everything that changes hands: see `TakeoverRecord`. Null with an error. */
  deal: TakeoverRecord | null;
  /** All that the company pays to the other holders. */
  bill: number;
  gradeBefore: Grade; gradeAfter: Grade;
  /** Everything that carries interest, after the deal. */
  debtAfter: number;
  /** Complexity load against the cap before and after, and the share of its people's work that still counts. */
  loadBefore: number; loadAfter: number; workAfter: number;
  /** Admin overhead in the first week after the deal, at today's payroll. */
  overheadAfter: number;
  buildings: number;
}
/** The whole takeover that an order would set off, worked out on a copy of the realm. Changes nothing. */
export function takeoverPreview(s: GameState, key: string, n: number): TakeoverPreview {
  const grade = s.credit?.grade ?? 3, load = complexity(s).ratio, q = shareTradeQuote(s, key, n, 'buy');
  const out: TakeoverPreview = { error: q.error ?? (q.takeover ? null : 'This order does not take you past half'), order: q.cash, deal: null, bill: 0, gradeBefore: grade, gradeAfter: grade, debtAfter: debtOf(s), loadBefore: load, loadAfter: load, workAfter: laborValueAt(load), overheadAfter: 0, buildings: 0 };
  if (out.error) return out;
  const c = cloneWorld(s), buildings = companyOf(s, key)!.facilities.reduce((a, f) => a + countOf(f), 0);
  out.error = buyShares(c, key, n, { confirmTakeover: true });
  if (out.error) return out;
  const deal = c.capital!.takeovers!.at(-1)!, { ratio: after, adminRate } = complexity(c);
  return { ...out, deal, bill: deal.toPool + deal.toFounder + deal.toOther, gradeAfter: deal.gradeAfter, debtAfter: debtOf(c), loadAfter: after, workAfter: laborValueAt(after), overheadAfter: Math.round(adminRate * c.facilities.reduce((a, f) => a + weeklyWages(f), 0)), buildings };
}
export function sellShares(s: GameState, key: string, n: number): string | null {
  const q = shareTradeQuote(s, key, n, 'sell');
  if (q.error) return q.error;
  const { pool } = s.capital!, x = listingOf(s, key)!, p = portfolioOf(s), mine = p.shares[key], cost = costPart(mine.cost, n, mine.n);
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
  mine: number; pool: number; roomToBuy: number;
  /** Change of the middle price over a year, or since the oldest price kept; null without one. */
  yearChange: number | null;
  /** Dividends of the last year, or since its books began, against its value today; null when it has no price. */
  dividendYield: number | null;
  /** It owes more than it is worth, so it has no price. */
  worthless: boolean;
}
/** One company's shares as a screen would show them. Changes nothing. */
export function shareView(s: GameState, key: string): ShareView | null {
  const x = listingOf(s, key), c = companyOf(s, key);
  if (!x || !c) return null;
  const fair = fairValue(c), mid = (fair / x.shares) * (1 + x.pressure), was = x.history.find((h) => h.tick >= s.tick - 48 && h.tick < s.tick)?.mid;
  const mine = c === s ? x.held.founder : x.held.personal;
  return {
    key, name: key === 'you' ? 'Your company' : key, public: x.public, gradeName: ratingOf(s, key)!.name, shares: x.shares, fair, mid,
    bid: mid * (1 - F.shareHalfSpread), ask: mid * (1 + F.shareHalfSpread), mine, pool: x.held.pool,
    roomToBuy: c === s ? 0 : Math.min(x.held.pool, roomThisWeek(s, x)), yearChange: was ? mid / was - 1 : null, dividendYield: fair > 0 ? dividendsOfYear(c) / fair : null, worthless: equityValue(c) <= 0,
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
  const shares = Object.keys(p?.shares ?? {}).length ? shareBoard(s).filter((v) => p!.shares[v.key]).map((v) => ({ ...v, cost: p!.shares[v.key].cost, worth: Math.floor(v.mine * v.bid), stake: v.mine / v.shares })) : [];
  const all = [...shares, ...bonds];
  return {
    shares, bonds, worth: all.reduce((a, b) => a + b.worth, 0), cost: all.reduce((a, b) => a + b.cost, 0), coupons: p?.coupons ?? 0, dividends: p?.dividends ?? 0,
    gains: p?.gains ?? 0, ownSales: p?.ownSales ?? 0, taxable: F.taxSecurities ? realizedOf(s) - (s.founder?.run.startSecurities ?? 0) : 0,
  };
}
export const portfolioWorth = (s: GameState): number => portfolioView(s).worth;
