/**
 * What households buy. Spending is worked out in layers (survival, comfort, then discretionary)
 * in engine/economy.ts; this file says which catalog products each kind of spending reaches.
 * The shape follows the US Consumer Expenditure Survey by income decile (2019): necessities take
 * a falling share as income rises, transport and goods peak for middle earners, services and
 * savings take over at the top. `rest` is spending with no catalog product yet (rent to landlords,
 * insurance, health, education); it leaves the model until those exist.
 * Every household splits a need over its products in the same shares. What being better off changes is how much quality counts
 * when it picks a seller (`careOf` in retail.ts).
 * Stores are not in the basket: households buy the goods, and a store is one of the places that sells them.
 */
import type { ProductId } from './recipes.ts';

export type SpendCategory = 'groceries' | 'eatingOut' | 'utilities' | 'transport' | 'goods' | 'services';

export const HOUSEHOLD_BASKET: Record<SpendCategory, { rest: number; products: Partial<Record<ProductId, number>> }> = {
  groceries: { rest: 0, products: { F15: 0.396, F16: 0.128, F17: 0.176 } },
  eatingOut: { rest: 0, products: { F18: 0.367, F19: 0.633 } },
  utilities: { rest: 0, products: { E3: 1 } },
  transport: { rest: 0.15, products: { M23: 0.298, M24: 0.155, E6: 0.247 } },
  goods: { rest: 0, products: { M17: 0.116, M18: 0.099, M19: 0.065, M20: 0.054, M21: 0.116, M22: 0.093, T7: 0.1, T8: 0.067 } },
  services: { rest: 0.45, products: { T12: 0.254, C2: 0.296 } },
};

export const CONSUMER_PRODUCTS: ProductId[] = [...new Set(Object.values(HOUSEHOLD_BASKET).flatMap((c) => Object.keys(c.products) as ProductId[]))];
const CONSUMER_SET = new Set<string>(CONSUMER_PRODUCTS);
export function isConsumerProduct(id: string): boolean { return CONSUMER_SET.has(id); }

/**
 * The classes households are counted in, city by city. A class is not a job tier: it says where its income comes from. Job tiers
 * decide who is hired and what the work pays; this list only decides how the people paid that way are grouped when they shop.
 */
export interface HouseholdClass {
  id: string; name: string;
  /** Pay of the employed of one job tier, the benefit of the jobless, or what company owners are paid out. */
  source: 'wage' | 'benefit' | 'profits';
  /** Job tier, from 0. For `wage` only. */
  tier?: 0 | 1 | 2;
  /** Share of the people on this source who are in the class (1 when left out), and their income against the average of the source. */
  people?: number; payMult?: number;
}
/** Another class is one more line. The classes of a source must share out all of its people and all of its money (`setHouseholdClasses`). */
export const HOUSEHOLD_CLASSES: readonly HouseholdClass[] = [
  { id: 'general', name: 'General workers', source: 'wage', tier: 0 },
  { id: 'skilled', name: 'Skilled workers', source: 'wage', tier: 1 },
  { id: 'degreed', name: 'Degreed workers', source: 'wage', tier: 2 },
  { id: 'jobless', name: 'Jobless', source: 'benefit' },
  { id: 'owners', name: 'Company owners', source: 'profits' },
];
let classes = HOUSEHOLD_CLASSES;
export const householdClasses = (): readonly HouseholdClass[] => classes;
/** Runs the game on another list of classes, for tests and trials. Without one it goes back to the list above. Throws if the list would lose or create people or money. */
export function setHouseholdClasses(list: readonly HouseholdClass[] = HOUSEHOLD_CLASSES): void {
  if (new Set(list.map((c) => c.id)).size !== list.length) throw new Error('Two household classes have the same id');
  for (const [source, tier] of [['wage', 0], ['wage', 1], ['wage', 2], ['benefit', undefined], ['profits', undefined]] as const) {
    const on = list.filter((c) => c.source === source && c.tier === tier);
    const people = on.reduce((a, c) => a + (c.people ?? 1), 0), pay = on.reduce((a, c) => a + (c.people ?? 1) * (c.payMult ?? 1), 0);
    if (!(Math.abs(people - 1) < 1e-9 && Math.abs(pay - 1) < 1e-9)) throw new Error(`Household classes do not share out ${source}${tier === undefined ? '' : ` of tier ${tier + 1}`} exactly`);
  }
  classes = list;
}

/** The grocery products whose prices set the price of an "average food item". */
export const FOOD_INDEX_PRODUCTS: ProductId[] = ['F15', 'F16', 'F17'];
