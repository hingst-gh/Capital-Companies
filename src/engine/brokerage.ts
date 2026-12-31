/**
 * The founder's own investing (docs/plans/capital-markets.md, sections 4.4 and 6). Orders trade at once
 * against the investor pool and touch only personal cash, the portfolio and the pool, never a company ledger.
 * Bonds here; shares join in stage C.
 */
import { F } from '../data/finance.ts';
import { bondBoard, fairPrice, portfolioOf } from './bonds.ts';
import type { BondView } from './bonds.ts';
import { keyOf } from './credit.ts';
import type { GameState } from './state.ts';

/** Cost of a part of a position: all of it for the last piece, so nothing is left over. */
const costPart = (cost: number, n: number, held: number): number => (n === held ? cost : Math.round(cost * (n / held)));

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
  if (b.issuer === keyOf(s) && !F.ownBonds) return none('Founders cannot trade their own company\'s bonds');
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

export interface PortfolioView {
  /** Each bond with what it cost and what it would fetch now, before the order's own effect on the price. */
  bonds: (BondView & { cost: number; worth: number })[];
  worth: number; cost: number; coupons: number; gains: number;
}
const bidFor = (b: BondView): number => Math.floor(b.mine * (b.price / 100) * (1 - F.bondHalfSpread));
/** The founder's securities. Changes nothing. */
export function portfolioView(s: GameState): PortfolioView {
  const p = s.personal.portfolio;
  const bonds = Object.keys(p?.bonds ?? {}).length ? bondBoard(s).filter((b) => b.mine > 0).map((b) => ({ ...b, cost: p!.bonds[b.id]?.cost ?? 0, worth: bidFor(b) })) : [];
  return { bonds, worth: bonds.reduce((a, b) => a + b.worth, 0), cost: bonds.reduce((a, b) => a + b.cost, 0), coupons: p?.coupons ?? 0, gains: p?.gains ?? 0 };
}
export const portfolioWorth = (s: GameState): number => portfolioView(s).worth;
