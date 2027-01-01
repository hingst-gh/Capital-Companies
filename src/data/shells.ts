/**
 * What a building can be turned into: building type > specialization > product.
 *
 * A standing building changes its product for free inside its specialization, and for a tooling charge or a closure to another
 * specialization of its type (`K.retool`, src/engine/switching.ts). To another type it cannot change at all: sell it and build.
 *
 * A NEW PRODUCT needs one line here: its id in the list of its building type, which makes it a specialization of its own, or an entry in
 * `SHARED_BY` that puts it into a specialization there already is. Tests hold every product to a place in this file, and every product
 * of one type to the same machines, because the machines stay when the product changes.
 */
import { RECIPES } from './recipes.ts';
import type { ProductId } from './recipes.ts';

/** Every building type, with the products that are each a specialization of their own. */
const TYPES = {
  cropFarm: { name: 'Crop farm', own: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'] },
  ranch: { name: 'Livestock ranch', own: ['F7'] },
  dairy: { name: 'Dairy farm', own: ['F8'] }, // milking lines are factory machinery (M26), a ranch runs on mobile gear (M27)
  extraction: { name: 'Extraction site', own: ['E1', 'E2', 'M1', 'M2', 'M3', 'T1', 'T2', 'R1', 'R2', 'F9'] },
  foodPlant: { name: 'Food plant', own: ['F10', 'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17'] },
  processPlant: { name: 'Process plant', own: ['E5', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13', 'M14', 'R3', 'R4', 'R5', 'R6'] },
  lightGoods: { name: 'Light goods factory', own: ['M15', 'M16', 'M17', 'M18', 'M19', 'M20', 'M21'] },
  heavyAssembly: { name: 'Heavy assembly plant', own: ['M22', 'M23', 'M24', 'M25', 'M26', 'M27', 'M30', 'M31', 'M32', 'T15', 'T16'] },
  electronics: { name: 'Electronics plant', own: ['T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10'] },
  store: { name: 'Store', own: ['C3', 'C4', 'C5', 'C6'] },
  foodService: { name: 'Café, restaurant or plaza', own: ['F18', 'F19', 'E6'] },
  warehouse: { name: 'Warehouse or depot', own: ['C7', 'M29'] },
  constructionSite: { name: 'Construction site', own: ['R7', 'R8', 'R9'] },
  office: { name: 'Office', own: ['T13', 'T14', 'R11', 'C1', 'C2', 'K1', 'K2', 'K4'] },
  powerPlant: { name: 'Power plant', own: ['E3'] },
  waterPlant: { name: 'Water plant', own: ['E4'] },
  dataCenter: { name: 'Data center', own: ['T11'] },
  telecom: { name: 'Telecom exchange', own: ['T12'] },
  freightDepot: { name: 'Freight depot', own: ['M28'] },
  tradeYard: { name: 'Contractor yard', own: ['R10'] },
  bank: { name: 'Bank', own: ['K3'] },
  assetManager: { name: 'Asset manager', own: ['K5'] },
} as const satisfies Record<string, { name: string; own: readonly ProductId[] }>;

export type BuildingTypeId = keyof typeof TYPES;
/** The id of a specialization: the id of the product it began with. */
export type SpecializationId = ProductId;
export interface Specialization { id: SpecializationId; type: BuildingTypeId; name: string }

export const BUILDING_TYPE_IDS = Object.keys(TYPES) as BuildingTypeId[];
export const buildingTypeName = (id: BuildingTypeId): string => TYPES[id].name;
/** Names for specializations that hold several products. One without a name here is called after its first product. */
const NAMES: Partial<Record<SpecializationId, string>> = {};
export const SPECIALIZATIONS: Partial<Record<SpecializationId, Specialization>> = Object.fromEntries(
  BUILDING_TYPE_IDS.flatMap((type) => TYPES[type].own.map((id) => [id, { id, type, name: NAMES[id] ?? RECIPES[id].name }])));

/** Products made in the specialization of another product, as `product: specialization`. None yet: today every product is its own. */
const SHARED_BY: Partial<Record<ProductId, SpecializationId>> = {};
let trial: Partial<Record<ProductId, SpecializationId>> | null = null;
/** For tests only: runs something with these products moved into other specializations, and puts everything back. */
export function withShared<T>(shared: Partial<Record<ProductId, SpecializationId>>, work: () => T): T {
  const before = trial;
  trial = shared;
  try { return work(); } finally { trial = before; }
}

export function specializationOf(id: ProductId): Specialization {
  const s = SPECIALIZATIONS[trial?.[id] ?? SHARED_BY[id] ?? id];
  if (!s) throw new Error(`${id} has no place in src/data/shells.ts`);
  return s;
}
export const buildingTypeOf = (id: ProductId): BuildingTypeId => specializationOf(id).type;
