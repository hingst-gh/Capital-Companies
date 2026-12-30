/**
 * What households buy. Spending is worked out in layers (survival, comfort, then discretionary)
 * in engine/economy.ts; this file says which catalog products each kind of spending reaches.
 * The shape follows the US Consumer Expenditure Survey by income decile (2019): necessities take
 * a falling share as income rises, transport and goods peak for middle earners, services and
 * savings take over at the top. `rest` is spending with no catalog product yet (rent to landlords,
 * insurance, health, education); it leaves the model until those exist.
 * Stores are not in the basket: households buy the goods, and a store is one of the places that sells them.
 */
import type { ProductId } from './recipes.ts';

export type SpendCategory = 'groceries' | 'eatingOut' | 'utilities' | 'transport' | 'goods' | 'services';

export const HOUSEHOLD_BASKET: Record<SpendCategory, { rest: number; products: Partial<Record<ProductId, number>> }> = {
  groceries: { rest: 0, products: { F15: 0.4, F16: 0.12, F17: 0.18 } },
  eatingOut: { rest: 0, products: { F18: 0.4, F19: 0.6 } },
  utilities: { rest: 0, products: { E3: 1 } },
  transport: { rest: 0.15, products: { M23: 0.28, M24: 0.12, E6: 0.3 } },
  goods: { rest: 0, products: { M17: 0.14, M18: 0.12, M19: 0.05, M20: 0.04, M21: 0.12, M22: 0.1, T7: 0.08, T8: 0.06 } },
  services: { rest: 0.45, products: { T12: 0.3, C2: 0.25 } },
};

export const CONSUMER_PRODUCTS: ProductId[] = [...new Set(Object.values(HOUSEHOLD_BASKET).flatMap((c) => Object.keys(c.products) as ProductId[]))];
const CONSUMER_SET = new Set<string>(CONSUMER_PRODUCTS);
export function isConsumerProduct(id: string): boolean { return CONSUMER_SET.has(id); }

/** The grocery products whose prices set the price of an "average food item". */
export const FOOD_INDEX_PRODUCTS: ProductId[] = ['F15', 'F16', 'F17'];
