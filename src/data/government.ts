/**
 * What the government buys each week (docs/plans/households-government.md), and how it splits its money over the goods. Only
 * goods that can be stored and that households do not buy. The weights need not add up to 1. Goods companies already make are
 * weighted by how much of them the realm can make, so that the government stays a small customer for each.
 */
import type { ProductId } from './recipes.ts';

export const GOVERNMENT_BASKET: Partial<Record<ProductId, number>> = {
  // Running costs: fuel for the fleets, office supplies.
  E5: 0.3, M14: 0.015,
  // Works and utilities: steel, pumps, cement, framing, building systems.
  M4: 0.1, M15: 0.09, R3: 0.035, R5: 0.04, R6: 0.04,
  // Vehicles, heavy gear and computers. No computer-run company makes these when a realm opens.
  M25: 0.03, M27: 0.08, T9: 0.04, T10: 0.06,
  // Goods made for the government: city buses, rail stock, aircraft, satellites, hospital equipment.
  M30: 0.1, M32: 0.03, M31: 0.04, T15: 0.02, T16: 0.03,
};
/**
 * Goods from the basket that computer-run companies make when a realm opens, although no household and no company uses them.
 * Their makers are sized by what the government spends and sell nothing to the outside book, though a player may. The rest
 * of the basket is left open for a player to be first in.
 */
export const GOVERNMENT_SUPPLIED: ReadonlySet<ProductId> = new Set<ProductId>(['M30']);
