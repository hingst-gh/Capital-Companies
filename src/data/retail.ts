/**
 * Retail stores (supply web, piece 3).
 *
 * A store sells no product of its own. Its weekly output is shelf capacity, and through that
 * capacity it resells the household goods its format carries, bought from any seller. This file
 * says which buildings are stores, what each carries, and how far above the going price a product
 * can be priced before households walk away.
 */
import { K } from './constants.ts';
import { RECIPES } from './recipes.ts';
import type { ProductId } from './recipes.ts';
import { isConsumerProduct } from './households.ts';

/** Store formats. The e-commerce hub ships to every city; the rest serve the city they stand in. */
export const STORE_RECIPES: ProductId[] = ['C3', 'C4', 'C5', 'C6', 'C7'];
const STORE_SET = new Set<string>(STORE_RECIPES);
export function isStore(id: string): boolean { return STORE_SET.has(id); }
/** A store that sells into every city and sends goods to homes as parcels. */
export function shipsEverywhere(id: ProductId): boolean { return id === 'C7'; }

const MERCH: Partial<Record<ProductId, ProductId[]>> = {};
/** The household goods a store format carries (catalog goods households do not buy are left out). */
export function merchOf(store: ProductId): ProductId[] {
  return (MERCH[store] ??= (RECIPES[store].merchandisedGoods ?? []).filter((g) => isConsumerProduct(g) && RECIPES[g].storable));
}
/** The store formats that carry a good. */
export function storesFor(good: ProductId): ProductId[] {
  return STORE_RECIPES.filter((r) => merchOf(r).includes(good));
}

/**
 * How a price above the going rate for its quality loses buyers. `hard` is the limit: at that much
 * over (0.5 = 50%) nobody buys, whatever the foot traffic, marketing or staff. Below it the share of
 * shoppers still willing falls as 1 - (over / hard) ^ power, so a higher power forgives small markups.
 */
export interface PriceCurve { hard: number; power: number }
export const DEFAULT_PRICE_CURVE: PriceCurve = { hard: 0.5, power: 1.5 };
/** Per-product curves. Staples punish a markup quickly; luxuries and cars tolerate far more. */
export const PRICE_CURVES: Partial<Record<ProductId, PriceCurve>> = {
  F15: { hard: 0.35, power: 1.2 },
  F16: { hard: 0.6, power: 1.5 },
  F17: { hard: 0.45, power: 1.3 },
  E3: { hard: 0.3, power: 1 },
  E6: { hard: 0.3, power: 1 },
  M17: { hard: 0.4, power: 1.2 },
  M19: { hard: 1.0, power: 2 },
  M20: { hard: 1.0, power: 2 },
  M23: { hard: 0.3, power: 1.2 },
  M24: { hard: 0.4, power: 1.5 },
  F18: { hard: 0.6, power: 1.5 },
  F19: { hard: 0.6, power: 1.5 },
};
export function priceCurveOf(id: ProductId): PriceCurve {
  return PRICE_CURVES[id] ?? DEFAULT_PRICE_CURVE;
}
/** Share of shoppers still willing to buy at `over` above the going price for the quality (0 = at or under it). */
export function willingAt(id: ProductId, over: number, relief = 0): number {
  const c = priceCurveOf(id);
  if (over <= 0) return 1;
  if (over >= c.hard) return 0;
  return Math.max(0, 1 - Math.pow((over * (1 - relief)) / c.hard, c.power));
}

/** How much price a full 50 points of quality are worth on a product. It depends on who buys it, never on the product itself. */
export function qualitySlopeOf(id: ProductId): number {
  return isConsumerProduct(id) || isStore(id) ? K.qualitySlope.households : K.qualitySlope.business;
}
/** How much households this well off care about quality when they compare sellers: 1 takes a price that is fair for the quality as it is, less looks at the price first, more at the quality. */
export function careOf(wealth: number): number {
  return Math.min(K.qualityCare.max, K.qualityCare.base + K.qualityCare.perWealth * wealth);
}
