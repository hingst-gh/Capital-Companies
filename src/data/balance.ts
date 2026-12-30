/**
 * Derives the recipes the engine actually runs from the designer's catalog plus the tuning table.
 * The catalog file itself is left untouched so every change made for balance is visible here:
 *   1. Equipment-wear inputs are removed from the bill of materials and handled by the
 *      maintenance model instead (the catalog quantities wear out a rig every ~50 barrels).
 *   2. Facility capacity, crew size and market depth are derived from capex and price,
 *      because the catalog gives neither a throughput nor a headcount.
 *   3. All of a recipe's input quantities are scaled by one factor so that a single Level-1
 *      facility earns the target return for its complexity at reference prices. Recipes with
 *      no required inputs get their capacity solved instead.
 */
import { RECIPES, ALL_PRODUCT_IDS } from './recipes.ts';
import type { ProductId, RecipeDefinition } from './recipes.ts';
import { K, tuningVersion } from './constants.ts';
import type { TierKey } from './constants.ts';

export interface TunedInput {
  productId: ProductId;
  /** Units consumed per unit of output, after scaling. */
  qty: number;
  optional: boolean;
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
  /** Annual revenue per dollar of capex at one shift. */
  turnover: number;
  /** Output in milli-units per tick, per level, per shift. */
  capacityMilli: number;
  /** Crew per level per shift, in tenths of a full-time worker. */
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

let cache: { v: number; table: Record<ProductId, TunedRecipe> } | null = null;

export function tunedRecipes(): Record<ProductId, TunedRecipe> {
  if (cache && cache.v === tuningVersion.n) return cache.table;
  const table = {} as Record<ProductId, TunedRecipe>;
  for (const id of ALL_PRODUCT_IDS) {
    const def = RECIPES[id];
    const tier = tierOf(def);
    const t = K.tiers[tier];
    const ov = K.recipeOverrides[id] ?? {};
    const revenue = def.batchOutputUnits * def.referenceUnitPriceCents;
    const catalogCost = def.inputs
      .filter((i) => !i.optional)
      .reduce((s, i) => s + i.quantity * refPrice(i.productId), 0);
    const material = def.inputs.filter((i) => !i.isEquipmentWear);
    const requiredCost = material
      .filter((i) => !i.optional)
      .reduce((s, i) => s + i.quantity * refPrice(i.productId), 0);
    const share = requiredCost / revenue;
    const w = def.qualityWeights;
    const quality = 100 * ((w.input ?? 0) * 0.5 + (w.machinery ?? 0) * (1 - Math.pow(0.1, K.machineQualityExponent)) + (w.labor ?? 0) * K.stanceSkill.standard
      + ((w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0)) * 0.65);
    const qm = def.qualityModel === 'QUALITYLESS_CAPACITY' ? 1
      : 1 + ((quality - K.marketQuality) / 50) * (K.qualityPremiumBase + K.qualityPremiumPrestige * def.prestigeSensitivity);
    const complexityT = Math.min(1, Math.max(0, (def.baseStudyTicks - 4) / 44));
    const targetRoic = ov.targetRoic ?? K.roicAtSimplest + (K.roicAtHardest - K.roicAtSimplest) * complexityT;
    const laborShare = ov.laborShare ?? t.laborShare;
    // Yearly costs that scale with capex rather than revenue.
    const capexCosts = K.wearPerShiftTick * K.ticksPerYear * K.restoreCostShareOfCapex
      + K.ticksPerYear / K.depreciationTicks + K.propertyTaxRate;
    const spread = 1 + K.defaultBidPremium / 2;
    let turnover = ov.assetTurnover ?? t.assetTurnover;
    const marginNeeded = (targetRoic / (1 - K.corpTaxRate) + capexCosts) / turnover;
    let target = (qm - laborShare - K.sgaRevenueShare - marginNeeded) / spread;
    if (share === 0 || target < K.minMaterialShare || target > K.maxMaterialShare) {
      target = share === 0 ? 0 : Math.min(K.maxMaterialShare, Math.max(K.minMaterialShare, target));
      turnover = (targetRoic / (1 - K.corpTaxRate) + capexCosts) / (qm - target * spread - laborShare - K.sgaRevenueShare);
    }
    const inputScale = ov.inputScale ?? (share > 0 ? target / share : 1);
    const inputs: TunedInput[] = material.map((i) => ({
      productId: i.productId,
      qty: (i.quantity * inputScale) / def.batchOutputUnits,
      optional: !!i.optional,
    }));
    const weeklyRevenue = (def.baseFacilityCapexCents * turnover) / K.ticksPerYear;
    const capacityMilli = Math.max(1, Math.round((weeklyRevenue / def.referenceUnitPriceCents) * 1000));
    const fteTenths = Math.max(1, Math.round((weeklyRevenue * laborShare * 10) / K.weeklyWage[t.wageTier]));
    table[id] = {
      id,
      def,
      tier,
      inputs,
      catalogShare: catalogCost / revenue,
      tunedShare: share * inputScale,
      inputScale,
      targetRoic,
      turnover,
      capacityMilli,
      fteTenths,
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
