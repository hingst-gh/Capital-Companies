/**
 * Derives the recipes the engine actually runs from the designer's catalog plus the tuning table.
 * The catalog file itself is left untouched so every change made for balance is visible here:
 *   1. Equipment-wear inputs are removed from the bill of materials and handled by the
 *      maintenance model instead (the catalog quantities wear out a rig every ~50 barrels).
 *   2. Each recipe has two authored labor numbers in labor.ts: work hours per unit, and the
 *      weekly work hours a Level-1 building is sized for. Normal output is size / hours per
 *      unit. The catalog gives neither, so the table was first generated from tier ratios
 *      (`npm run gen:labor` regenerates it); after that the numbers are edited by hand.
 *   2b. Farms and mines burn Refined Fuel, and a power plant must burn gas (constants.ts).
 *   2c. Farms pay to keep their soil and mines to find their next deposit (physical rules); both count as costs here.
 *   3. All of a recipe's input quantities are scaled by one factor so that a single Level-1
 *      facility earns the target return for its complexity at reference prices. Recipes with
 *      no required inputs get their capacity solved instead. Premium inputs are left as the catalog has them.
 */
import { RECIPES, ALL_PRODUCT_IDS, isLab } from './recipes.ts';
import type { ProductId, RecipeDefinition } from './recipes.ts';
import { K, tuningVersion, machineCostRate } from './constants.ts';
import type { TierKey } from './constants.ts';
import { LABOR } from './labor.ts';
import { qualitySlopeOf } from './retail.ts';

export interface TunedInput {
  productId: ProductId;
  /** Units consumed per unit of output, after scaling. */
  qty: number;
  optional: boolean;
  /** Of a premium input: the quality points it adds, see `RecipeInput.premium`. */
  premium?: number;
}

export interface TunedRecipe {
  id: ProductId;
  def: RecipeDefinition;
  tier: TierKey;
  inputs: TunedInput[];
  /** Material share of revenue in the raw catalog (wear inputs included). */
  catalogShare: number;
  /** Material share after tuning. */
  tunedShare: number;
  inputScale: number;
  /** After-tax return on build cost this recipe is tuned to. */
  targetRoic: number;
  /** Annual revenue per dollar of capex at normal staffing (follows from the labor table). */
  turnover: number;
  /** Authored: work hours one unit takes at normal staffing. */
  hoursPerUnit: number;
  /** Authored: weekly work hours a Level-1 building is sized for (its normal staffing). */
  sizeHours: number;
  /** Normal output in milli-units per tick at Level 1: sizeHours / hoursPerUnit. */
  capacityMilli: number;
  /** Normal crew at Level 1, in tenths of an Employee: sizeHours / hours per Employee. */
  fteTenths: number;
  wageTier: 1 | 2 | 3;
  /** Rest-of-world weekly volume in milli-units. */
  depthMilli: number;
  cyclicality: number;
}

export function tierOf(def: RecipeDefinition): TierKey {
  return def.tier.charAt(5) as TierKey;
}

function refPrice(id: ProductId): number {
  return RECIPES[id].referenceUnitPriceCents;
}

/** False for a building that runs without machines: a crop farm, whose wearing asset is its soil. */
export function usesMachines(id: ProductId): boolean {
  return !(K.farmsHaveNoMachines && RECIPES[id].agriculture);
}
/** What a Level-1 building of this recipe costs with its normal machines. A farm's price leaves the machine set out. */
export function buildCostCents(id: ProductId): number {
  const full = RECIPES[id].baseFacilityCapexCents;
  return usesMachines(id) ? full : Math.round(full * (1 - K.restoreCostShareOfCapex));
}
/** The recipe's quality weights. Without machines, the machinery share is spread over the other parts in proportion. */
export function qualityWeightsOf(id: ProductId): RecipeDefinition['qualityWeights'] {
  const w = RECIPES[id].qualityWeights;
  const m = w.machinery ?? 0;
  if (usesMachines(id) || m <= 0 || m >= 1) return w;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(w)) if (k !== 'machinery' && typeof v === 'number') out[k] = v / (1 - m);
  return out as RecipeDefinition['qualityWeights'];
}
/** How complex a product is, 0 to 1, by the weeks it takes to learn. */
const complexityOf = (def: RecipeDefinition): number => Math.min(1, Math.max(0, (def.baseStudyTicks - 4) / 44));
/** The part of a product's quality that is research once somebody has researched it: more for a complex product, none for one without quality and for a lab, which makes no product. The weights above share the rest. Labs can work on any product where it is above 0. */
export function researchWeightOf(id: ProductId): number {
  const def = RECIPES[id], { weightMin, weightMax } = K.research;
  return def.qualityModel === 'QUALITYLESS_CAPACITY' || isLab(id) ? 0 : weightMin + (weightMax - weightMin) * complexityOf(def);
}
/**
 * What a crop in the ground costs a farm, as a share of revenue: the money spent on tending sits in the field for the
 * growth weeks before it sells, and that money has to earn the target return like the building does.
 */
export function cropCarryShare(id: ProductId, targetRoic: number): number {
  const ag = RECIPES[id].agriculture;
  if (!ag) return 0;
  return (targetRoic / (1 - K.corpTaxRate)) * (ag.growthCycleTicks / K.ticksPerYear) * K.cropCarryCostShare;
}
/** Soil points a week of full work takes from land of a grade. */
export function soilWearPerWeek(id: ProductId, grade: number): number {
  const ag = RECIPES[id].agriculture;
  if (!ag) return 0;
  if (K.soilLifeYears > 0) return grade / (K.soilLifeYears * K.ticksPerYear);
  return ag.fertilityDepletionPerHarvest / ag.growthCycleTicks;
}
/** True for deposits that grow back (forests, fishing grounds). */
export function isRenewable(id: ProductId): boolean {
  return K.regrowthShare[id] !== undefined;
}
/** What a farm spends to hold its soil steady, as a share of its revenue: chemicals for the wear of each harvest, and the labor to spread them. */
export function soilUpkeepShare(id: ProductId): number {
  const ag = RECIPES[id].agriculture;
  if (!ag) return 0;
  return soilWearPerWeek(id, K.typicalSoil) * K.soilRestoreWeeksOfRevenue * (1 + K.soilRestoreLaborShare);
}
/** What a mine spends a year on finding its next deposit, as a share of its build cost. Living stocks cost nothing at a normal take. */
export function depletionCapexShare(id: ProductId): number {
  if (RECIPES[id].qualityModel !== 'DEPLETING_EXTRACTION' || isRenewable(id)) return 0;
  return K.prospectCostShare / K.reserveYears;
}

/** Shared pieces of the return calculation for one recipe. */
function economics(id: ProductId) {
  const def = RECIPES[id];
  const tier = tierOf(def);
  const t = K.tiers[tier];
  const ov = K.recipeOverrides[id] ?? {};
  const revenue = def.batchOutputUnits * def.referenceUnitPriceCents;
  const catalogCost = def.inputs
    .filter((i) => !i.optional)
    .reduce((s, i) => s + i.quantity * refPrice(i.productId), 0);
  const forced = K.requiredOptionalInputs[id] ?? [];
  const material = def.inputs
    .filter((i) => !i.isEquipmentWear)
    .map((i) => ({ productId: i.productId, quantity: i.quantity, optional: !!i.optional && !forced.includes(i.productId), premium: i.premium }));
  for (const kind of ['farm', 'mine'] as const) {
    if (!K.fuelUsers[kind].includes(id) || material.some((i) => i.productId === K.fuelProduct)) continue;
    const fuelQty = (K.fuelShareOfPrice[kind] * revenue) / refPrice(K.fuelProduct as ProductId);
    material.push({ productId: K.fuelProduct as ProductId, quantity: fuelQty, optional: false, premium: undefined });
  }
  const requiredCost = material
    .filter((i) => !i.optional)
    .reduce((s, i) => s + i.quantity * refPrice(i.productId), 0);
  const share = requiredCost / revenue;
  const w = qualityWeightsOf(id);
  const quality = 100 * ((w.input ?? 0) * 0.5 + (w.machinery ?? 0) * K.machineQualityFixed + (w.labor ?? 0) * K.stanceSkill.standard
    + ((w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0)) * 0.65);
  const qm = def.qualityModel === 'QUALITYLESS_CAPACITY' ? 1
    : 1 + ((quality - K.marketQuality) / 50) * qualitySlopeOf(id);
  const complexityT = complexityOf(def);
  const targetRoic = ov.targetRoic ?? K.roicAtSimplest + (K.roicAtHardest - K.roicAtSimplest) * complexityT;
  // Yearly costs that scale with capex rather than revenue.
  const capexCosts = (usesMachines(id) ? machineCostRate() * K.ticksPerYear * K.restoreCostShareOfCapex : 0)
    + K.ticksPerYear / K.depreciationTicks + K.propertyTaxRate;
  const spread = 1 + K.defaultBidPremium / 2;
  return { def, tier, t, ov, revenue, catalogCost, material, share, qm, targetRoic, capexCosts: capexCosts + depletionCapexShare(id), spread, soilShare: soilUpkeepShare(id) + cropCarryShare(id, targetRoic) };
}

/**
 * First-pass labor numbers for a recipe, from the tier ratios in constants.ts (yearly revenue per
 * dollar of build cost, and wages as a share of revenue). Used only by `npm run gen:labor` to
 * write labor.ts; the engine reads labor.ts.
 */
export function seedLabor(id: ProductId): { hoursPerUnit: number; sizeHours: number } {
  const e = economics(id);
  const laborShare = e.ov.laborShare ?? e.t.laborShare;
  let turnover = e.ov.assetTurnover ?? e.t.assetTurnover;
  const marginNeeded = (e.targetRoic / (1 - K.corpTaxRate) + e.capexCosts) / turnover;
  const target = (e.qm - laborShare - K.sgaRevenueShare - marginNeeded - e.soilShare) / e.spread;
  if (e.share === 0 || target < K.minMaterialShare || target > K.maxMaterialShare) {
    const clamped = e.share === 0 ? 0 : Math.min(K.maxMaterialShare, Math.max(K.minMaterialShare, target));
    turnover = (e.targetRoic / (1 - K.corpTaxRate) + e.capexCosts) / (e.qm - clamped * e.spread - laborShare - K.sgaRevenueShare);
  }
  const weeklyRevenue = (buildCostCents(id) * turnover) / K.ticksPerYear;
  const units = Math.max(0.001, weeklyRevenue / e.def.referenceUnitPriceCents);
  const fteTenths = Math.max(1, Math.round((weeklyRevenue * laborShare * 10) / K.weeklyWage[e.t.wageTier]));
  const sizeHours = (fteTenths / 10) * K.hoursPerEmployeeWeek;
  return { hoursPerUnit: Number((sizeHours / units).toPrecision(5)), sizeHours };
}

let cache: { v: number; table: Record<ProductId, TunedRecipe> } | null = null;

export function tunedRecipes(): Record<ProductId, TunedRecipe> {
  if (cache && cache.v === tuningVersion.n) return cache.table;
  const table = {} as Record<ProductId, TunedRecipe>;
  for (const id of ALL_PRODUCT_IDS) {
    const e = economics(id);
    const { def, t } = e;
    const labor = LABOR[id];
    const capacityMilli = Math.max(1, Math.round((labor.sizeHours / labor.hoursPerUnit) * 1000));
    const fte = labor.sizeHours / K.hoursPerEmployeeWeek;
    const weeklyRevenue = (capacityMilli / 1000) * def.referenceUnitPriceCents;
    const turnover = (weeklyRevenue * K.ticksPerYear) / buildCostCents(id);
    const laborShare = (fte * K.weeklyWage[t.wageTier]) / weeklyRevenue;
    const marginNeeded = (e.targetRoic / (1 - K.corpTaxRate) + e.capexCosts) / turnover;
    const solved = (e.qm - laborShare - K.sgaRevenueShare - marginNeeded - e.soilShare) / e.spread;
    const target = e.share === 0 ? 0 : Math.min(K.maxMaterialShare, Math.max(K.minMaterialShare, solved));
    const inputScale = e.ov.inputScale ?? (e.share > 0 ? target / e.share : 1);
    const inputs: TunedInput[] = e.material.map((i) => ({
      productId: i.productId,
      qty: (i.quantity * (i.premium === undefined ? inputScale : 1)) / def.batchOutputUnits,
      optional: !!i.optional,
      ...(i.premium === undefined ? {} : { premium: i.premium }),
    }));
    table[id] = {
      id,
      def,
      tier: e.tier,
      inputs,
      catalogShare: e.catalogCost / e.revenue,
      tunedShare: e.share * inputScale,
      inputScale,
      targetRoic: e.targetRoic,
      turnover,
      hoursPerUnit: labor.hoursPerUnit,
      sizeHours: labor.sizeHours,
      capacityMilli,
      fteTenths: fte * 10,
      wageTier: t.wageTier,
      depthMilli: capacityMilli * K.depthMultiple,
      cyclicality: t.cyclicality,
    };
  }
  cache = { v: tuningVersion.n, table };
  return table;
}

/** Tier order used so upstream facilities run before the ones that consume their output. */
export const TIER_ORDER: Record<TierKey, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 };
