/**
 * Where a product belongs: the building type it is made in, and the specialization, which is the trade it is part of.
 *
 * The two cut across each other. A building type can hold several specializations, and a specialization can span several building types.
 * A standing building changes its product for free where both are the same, and for a tooling charge or a closure to another specialization
 * of its type (`K.retool`, src/engine/switching.ts). To another type it cannot change at all, not even inside its specialization: sell it
 * and build. Across types a shared specialization only makes the further product a lighter load (`complexity`, src/engine/company.ts).
 *
 * A NEW PRODUCT needs its id in the list of its building type, and in the list of a specialization if it joins one. In no list it is a
 * specialization of its own. TO REGROUP, change `GROUPS` and nothing else: nothing of it is kept in saved games. Tests hold every product
 * to one building type and at most one group, and every product of one type to the same machines, because those stay when the product changes.
 */
import { RECIPES } from './recipes.ts';
import type { ProductId } from './recipes.ts';

/** Every building type, with the products made in it. */
const TYPES = {
  cropFarm: { name: 'Crop farm', makes: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'] },
  ranch: { name: 'Livestock ranch', makes: ['F7'] },
  dairy: { name: 'Dairy farm', makes: ['F8'] }, // milking lines are factory machinery (M26), a ranch runs on mobile gear (M27)
  extraction: { name: 'Extraction site', makes: ['E1', 'E2', 'M1', 'M2', 'M3', 'T1', 'T2', 'R1', 'R2', 'F9'] },
  foodPlant: { name: 'Food plant', makes: ['F10', 'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17'] },
  processPlant: { name: 'Process plant', makes: ['E5', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13', 'M14', 'M33', 'R3', 'R4', 'R5', 'R6'] },
  lightGoods: { name: 'Light goods factory', makes: ['M15', 'M16', 'M17', 'M18', 'M19', 'M20', 'M21'] },
  heavyAssembly: { name: 'Heavy assembly plant', makes: ['M22', 'M23', 'M24', 'M25', 'M26', 'M27', 'M30', 'M31', 'M32', 'T15', 'T16'] },
  electronics: { name: 'Electronics plant', makes: ['T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10'] },
  store: { name: 'Store', makes: ['C3', 'C4', 'C5', 'C6'] },
  foodService: { name: 'Café, restaurant or plaza', makes: ['F18', 'F19', 'E6'] },
  warehouse: { name: 'Warehouse or depot', makes: ['C7', 'M29'] },
  constructionSite: { name: 'Construction site', makes: ['R7', 'R8', 'R9'] },
  office: { name: 'Office', makes: ['T13', 'T14', 'R11', 'C1', 'C2', 'K1', 'K2', 'K4'] },
  powerPlant: { name: 'Power plant', makes: ['E3'] },
  waterPlant: { name: 'Water plant', makes: ['E4'] },
  dataCenter: { name: 'Data center', makes: ['T11'] },
  telecom: { name: 'Telecom exchange', makes: ['T12'] },
  freightDepot: { name: 'Freight depot', makes: ['M28'] },
  tradeYard: { name: 'Contractor yard', makes: ['R10'] },
  bank: { name: 'Bank', makes: ['K3'] },
  assetManager: { name: 'Asset manager', makes: ['K5'] },
} as const satisfies Record<string, { name: string; makes: readonly ProductId[] }>;

/** The specializations that hold several products. */
const GROUPS = {
  fieldCrops: { name: 'Field crops', products: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'] },
  foodProcessing: { name: 'Food processing', products: ['F10', 'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17'] },
  miningQuarrying: { name: 'Mining and quarrying', products: ['M1', 'M2', 'M3', 'R1', 'T1'] },
  metalsGlass: { name: 'Metals and glass', products: ['M4', 'M5', 'M11'] },
  petroleumProducts: { name: 'Petroleum products', products: ['E5', 'M6'] },
  animalProducts: { name: 'Animal products', products: ['F7', 'F8', 'F9'] },
  textilesLeather: { name: 'Textiles and leather', products: ['M12', 'M13'] },
  chemicalIntermediatesUtilities: { name: 'Chemical intermediates and utilities', products: ['E3', 'E4', 'M8', 'M9', 'M33', 'T2'] },
  electronicComponents: { name: 'Electronic components', products: ['T3', 'T4', 'T5', 'T6'] },
  eatingOut: { name: 'Eating out', products: ['F18', 'F19'] },
  roadVehicles: { name: 'Road vehicles', products: ['M23', 'M24', 'M25', 'M30'] },
  devicesEquipment: { name: 'Devices and equipment', products: ['T7', 'T8', 'T10', 'T16'] },
  clothing: { name: 'Clothing', products: ['M18', 'M19'] },
  officeHomeFurnishings: { name: 'Office and home furnishings', products: ['M14', 'M21'] },
  digitalServices: { name: 'Digital services', products: ['C2', 'T11', 'T12', 'T13'] },
  buildingMaterials: { name: 'Building materials', products: ['R3', 'R5'] },
  industrialMachinery: { name: 'Industrial machinery', products: ['M26', 'M27', 'M32'] },
  electronicsOnlineRetail: { name: 'Electronics and online retail', products: ['C5', 'C7'] },
  buildingSystemsAppliances: { name: 'Building systems and appliances', products: ['M22', 'R6'] },
  vehicleParts: { name: 'Vehicle parts', products: ['M7', 'M15', 'M16'] },
  oilGas: { name: 'Oil and gas', products: ['E1', 'E2'] },
  aerospace: { name: 'Aerospace', products: ['M31', 'T15'] },
  transportFleetServices: { name: 'Transport and fleet services', products: ['M28', 'M29'] },
  bankingFunds: { name: 'Banking and funds', products: ['K3', 'K5'] },
  construction: { name: 'Construction', products: ['R7', 'R8', 'R9', 'R10'] },
  property: { name: 'Property', products: ['K4', 'R11'] },
} as const satisfies Record<string, { name: string; products: readonly ProductId[] }>;

export type BuildingTypeId = keyof typeof TYPES;
/** The key of a group, or the id of a product that is a specialization of its own. */
export type SpecializationId = keyof typeof GROUPS | ProductId;
export interface Specialization { id: SpecializationId; name: string }

export const BUILDING_TYPE_IDS = Object.keys(TYPES) as BuildingTypeId[];
export const buildingTypeName = (id: BuildingTypeId): string => TYPES[id].name;
/** The products of each group, in the order of the table. */
export const GROUP_PRODUCTS: Readonly<Record<keyof typeof GROUPS, readonly ProductId[]>> = Object.fromEntries(Object.entries(GROUPS).map(([id, g]) => [id, g.products])) as never;

const TYPE_OF = new Map(BUILDING_TYPE_IDS.flatMap((type) => TYPES[type].makes.map((id: ProductId) => [id, type] as const)));
const ALONE = new Map((Object.keys(RECIPES) as ProductId[]).map((id) => [id, { id, name: RECIPES[id].name } as Specialization]));
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([id, g]) => { const spec = { id, name: g.name } as Specialization; return g.products.map((p: ProductId) => [p, spec] as const); }));

/** A product id puts a product with that one, and its own id puts it alone. */
type Regrouped = Partial<Record<ProductId, ProductId>>;
let trial: Regrouped | null = null;
/** For tests only: runs something with these products moved into other specializations, and puts everything back. */
export function withShared<T>(shared: Regrouped, work: () => T): T {
  const before = trial;
  trial = shared;
  try { return work(); } finally { trial = before; }
}

export function specializationOf(id: ProductId): Specialization {
  const to = trial?.[id], s = to === id ? ALONE.get(id) : GROUP_OF.get(to ?? id) ?? ALONE.get(to ?? id);
  if (!s) throw new Error(`${id} has no specialization in src/data/shells.ts`);
  return s;
}
export function buildingTypeOf(id: ProductId): BuildingTypeId {
  const type = TYPE_OF.get(id);
  if (!type) throw new Error(`${id} has no building type in src/data/shells.ts`);
  return type;
}
