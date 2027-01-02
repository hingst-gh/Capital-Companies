/**
 * The deals in which money or value can pass from one person to another, the restart grants the government paid, and the accounts that were wiped: written down as they
 * happen, for the operator's report (`src/ops`) and nobody else. No player may see this list, and it is no part of a save: the server keeps it in
 * tables of its own (`src/db/records.ts`). Nothing in the game reads it.
 *
 * `price` and `market` are cents. `market` is what the same would have been worth at the going price, without what trading had done to it.
 * A company is named by its id and a founder who deals with their own money by the founder's.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `bonds.ts` loads it.
 */
import type { DistrictId } from '../data/cities.ts';
import type { ProductId } from '../data/recipes.ts';
import { keyOf } from './credit.ts';
import { worldOf } from './realm.ts';
import type { GameState } from './state.ts';

/** `tick`: the last week that was over when the deal was struck, or for what the week itself settles that week. */
export type Deal = { tick: number } & (
  /** Goods from one player's company to another's: milli-units, and both prices per unit, at the quality that was sold and before freight. */
  | { kind: 'trade'; seller: string; buyer: string; product: ProductId; units: number; price: number; market: number; /** Machines out of the seller's building (`usedMachines.ts`), whose going price is that for used ones. */ used?: true }
  /** An empty plot from one player's company to another's. Both prices are for all of it. What was found there is in neither. */
  | { kind: 'land'; seller: string; buyer: string; city: number; district: DistrictId; units: number; price: number; market: number }
  /**
   * Shares (`units` in thousandths) or a bond (`units` in cents of face) of the company `issuer`; both prices are for all of it. Without a `seller` or a `buyer`
   * the investors are on that side: players trade with them and not with each other, but one can sell cheap what the next then buys cheap.
   * `fraction` is the part of the company or the issue, and `heldAfter` the part a buyer then holds.
   */
  | { kind: 'security'; what: 'shares' | 'bond'; issuer: string; bond?: number; seller?: string; buyer?: string; units: number; price: number; market: number; fraction: number; heldAfter?: number }
  /** A week of a licence on research (`licences.ts`): milli-units made, the royalty a unit, and the product's reference price in `market`, as a royalty has no going price. */
  | { kind: 'royalty'; seller: string; buyer: string; product: ProductId; units: number; price: number; market: number; quality: number }
  /** All of a company's research on a product, sold to another one or, without a `seller`, by the government. Prices are for all of it, and `market` is what the same research would cost to do again. */
  | { kind: 'research'; seller?: string; buyer: string; product: ProductId; price: number; market: number; quality: number }
  | { kind: 'grant'; founder: string; amount: number }
  /**
   * A player wiped their whole account: `founder` is gone and `next` is who the same player is from the same moment on. `grant` is the part of the new start that came out of
   * the reserve, in cents. A wipe is no `reset`, and its grant is told here alone.
   */
  | { kind: 'wipe'; founder: string; next: string; grant: number }
);
/** The deals of a week: those struck since the week before, and its own. `open` until the week is over. */
export interface DealBook { open: boolean; list: Deal[] }

/** Writes a deal down in the world of this company. The first one after a week is over begins a new list. */
export function noteDeal(c: GameState, deal: Deal): void { openDeals(c).list.push(deal); }
function openDeals(c: GameState): DealBook {
  const w = worldOf(c);
  return w.deals?.open ? w.deals : (w.deals = { open: true, list: [] });
}
/** Called as a week begins, so that the deals of the one before do not stay when this one has none. */
export const beginDeals = (w: GameState): void => { openDeals(w); };
export const endDeals = (w: GameState): void => { openDeals(w).open = false; };

/** A founder who trades with their own money. */
export const founderIn = (c: GameState): string => c.founder?.id ?? keyOf(c);
