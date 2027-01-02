import type { ProductId } from './recipes.ts';

/** A product that is no longer made, and what stands in its place. Only saved games still name it (`src/engine/retired.ts`). */
export interface Retired {
  now: ProductId;
  /** Units of the new product for one of the old, by their reference prices: what somebody owns keeps its value. */
  units: number;
  /** Buildings of the new kind that make as much, by value, as one of the old. A player's building turns into one of the nearest level instead. */
  sites: number;
  /** Machines in the normal set of the old building, by its level. */
  machines: readonly number[];
  /** What old texts called the product and its building. */
  name: string; building: string;
}
export const RETIRED: Readonly<Record<string, Retired>> = {
  // Luxury fashion: a garment factory with premium inputs makes it now.
  M19: { now: 'M18', units: 3950 / 2100, sites: 1.6, machines: [6, 20, 40, 66, 96, 131, 171, 214], name: 'Luxury Fashion & Leather', building: 'Atelier & Leatherworks' },
};
