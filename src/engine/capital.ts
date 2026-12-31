/**
 * The realm's capital book and its weekly step (docs/plans/capital-markets.md). Stage A keeps
 * every company's credit file. The investor pool, bonds and share listings join in stages B and C,
 * which create `s.capital`; until then it stays unset.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it, and the carriers
 * register themselves with `company.ts` as they load.
 */
import { K } from '../data/constants.ts';
import type { Grade } from '../data/finance.ts';
import { newCreditFile, rerate } from './credit.ts';
import type { GameState } from './state.ts';

export interface Bond {
  id: number; issuer: string;
  /** Outstanding face value, cents. */
  face: number;
  couponBp: number; issued: number; matures: number; gradeAtIssue: Grade;
  /** Unpaid interest, cents. */
  accrued: number;
  /** Face by holder; sums to `face`. */
  held: { pool: number; personal: number };
  poolCost: number; pressure: number;
}
export interface Listing {
  key: string; public: boolean; shares: number;
  /** Sums to `shares`. */
  held: { founder: number; pool: number; personal: number };
  poolCost: number; pressure: number;
  /** Published equity value in cents, and price per share in cents. */
  fair: number; mid: number;
  lastIssue: number; lastBuyback: number; lastFounderSale: number;
  quarter: { start: number; buyback: number; founderSold: number };
  /** Weeks its owners refinanced it. */
  rights: number[];
  history: { tick: number; mid: number; fair: number }[];
}
export interface CapitalBook {
  pool: { cash: number; contributed: number; distributed: number; income: number; fees: number; weekLeft: number };
  bonds: Bond[]; nextBondId: number;
  closed: { id: number; issuer: string; how: 'repaid' | 'called' | 'defaulted'; tick: number; lossFace: number }[];
  listings: Listing[];
  /** Cash owed to the founder inside a tick; 0 outside it. */
  personalDue: number;
}
/** The founder's own securities. */
export interface Portfolio {
  shares: Record<string, { n: number; cost: number }>;
  bonds: Record<number, { face: number; cost: number }>;
  bought: number; sold: number;
  coupons: number; dividends: number; gains: number;
  ownSales: number;
}

/** Gives every company in the realm whatever capital records it lacks. Safe to call at any time, so old saves heal. */
export function ensureCapital(s: GameState): void {
  for (const c of [s, ...(s.rivals ?? [])]) c.credit ??= newCreditFile(c.tick);
}

/** One week of capital markets, after every company has closed its books. */
export function capitalStep(s: GameState, tick: number): void {
  if (tick % K.ticksPerMonth !== 0) return;
  for (const c of [s, ...(s.rivals ?? [])]) rerate(c, tick);
  const rank = { bad: 0, warn: 1, info: 2 };
  s.exceptions.sort((a, b) => rank[a.level] - rank[b.level]);
}
