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
  M20: { hard: 1.0, power: 2 },
  M23: { hard: 0.3, power: 1.2 },
  M24: { hard: 0.4, power: 1.5 },
  F18: { hard: 0.6, power: 1.5 },
  F19: { hard: 0.6, power: 1.5 },
};
export function priceCurveOf(id: ProductId): PriceCurve {
  return PRICE_CURVES[id] ?? DEFAULT_PRICE_CURVE;
}
/**
 * Share of shoppers still willing to buy at `over` above the going price for the quality (0 = at or under it). `room` is how much wider the
 * seller's prestige makes the limit (`priceRoom`); the whole curve is stretched by it.
 */
export function willingAt(id: ProductId, over: number, relief = 0, room = 1): number {
  const c = priceCurveOf(id), hard = c.hard * room;
  if (over <= 0) return 1;
  if (over >= hard) return 0;
  return Math.max(0, 1 - Math.pow((over * (1 - relief)) / hard, c.power));
}
/**
 * THE price room of a store: by how much its prestige, and nothing else, moves the limit of every price curve. It is 1 at the neutral
 * prestige and climbs in a straight line to the full room at 100. Below neutral it falls off more gently, as if the full room took all 100
 * points, so that a store without a name yet is held back a little and not shut out. It has no part in what quality is worth.
 */
export function priceRoom(prestige: number): number {
  const { room, neutral } = K.prestige, over = prestige - neutral;
  return 1 + (room * over) / (over > 0 ? 100 - neutral : 100);
}

/** How much price a full 50 points of quality are worth on a product. It depends on who buys it, never on the product itself. */
export function qualitySlopeOf(id: ProductId): number {
  return isConsumerProduct(id) || isStore(id) ? K.qualitySlope.households : K.qualitySlope.business;
}
/** How much households this well off care about quality when they compare sellers: 1 takes a price that is fair for the quality as it is, less looks at the price first, more at the quality. */
export function careOf(wealth: number): number {
  return Math.min(K.qualityCare.max, K.qualityCare.base + K.qualityCare.perWealth * wealth);
}
/**
 * How much more of a household group's custom a seller draws for its prestige: 1 at the neutral prestige, above it over that and below it under.
 * It goes by how much more the group cares about quality than one that only just gets by, so the poorest do not look at it and the richest the most.
 */
export function prestigeDraw(prestige: number, wealth: number): number {
  const least = careOf(1), lean = Math.max(0, careOf(wealth) - least) / (K.qualityCare.max - least);
  return Math.max(0, 1 + (K.prestige.draw * lean * (prestige - K.prestige.neutral)) / 100);
}
