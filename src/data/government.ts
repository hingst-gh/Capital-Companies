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
  M4: 0.1, M15: 0.09, R3: 0.04, R5: 0.045, R6: 0.045,
  // Vehicles, heavy gear and computers. No computer-run company makes these when a realm opens.
  M25: 0.13, M27: 0.13, T9: 0.055, T10: 0.1,
};
