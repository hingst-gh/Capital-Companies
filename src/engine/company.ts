import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import { dateOf } from './ledger.ts';
import type { Facility, GameState } from './state.ts';
import { priceOf, qualityMult } from './market.ts';

/** Base build cost for a level, before the k-th site step. */
export function baseCapex(recipe: ProductId, level: number): number {
  return Math.round(RECIPES[recipe].baseFacilityCapexCents * Math.pow(level, K.capexGamma));
}
/** Capex(b) = B_0 * (1 + beta * (k - 1)) * L^gamma, with k the player's k-th site. */
export function capexFor(recipe: ProductId, level: number, k: number): number {
  return Math.round(baseCapex(recipe, level) * (1 + K.capexBeta * (k - 1)));
}
export function upgradeCost(s: GameState, f: Facility): number {
  const k = Math.max(1, s.facilities.indexOf(f) + 1);
  return capexFor(f.recipe, f.level + 1, k) - capexFor(f.recipe, f.level, k);
}

export function levelScale(level: number): number {
  return Math.pow(level, K.capacityGamma);
}
export function conditionFactor(condition: number): number {
  return Math.min(1, 0.4 + 0.75 * condition);
}
export function seasonFactor(recipe: ProductId, tick: number): number {
  const ag = RECIPES[recipe].agriculture;
  return ag ? ag.seasonalYieldMultiplier[dateOf(tick).season] : 1;
}
/** Output capacity in milli-units for the given tick. */
export function capacityOf(f: Facility, tick: number): number {
  if (f.buildTicksLeft > 0 || f.paused) return 0;
  const t = tunedRecipes()[f.recipe];
  return Math.floor(t.capacityMilli * levelScale(f.level) * f.shifts * conditionFactor(f.condition) * seasonFactor(f.recipe, tick));
}

export function weeklyWages(f: Facility): number {
  if (f.buildTicksLeft > 0) return 0;
  const t = tunedRecipes()[f.recipe];
  const perShift = (t.fteTenths / 10) * levelScale(f.level) * K.weeklyWage[t.wageTier] * K.stanceWage[f.stance];
  if (f.paused) return Math.round(perShift * 0.3);
  let total = 0;
  for (let i = 0; i < f.shifts; i++) total += perShift * (1 + K.shiftWagePremium[i]);
  return Math.round(total);
}
export function headcount(f: Facility): number {
  if (f.buildTicksLeft > 0) return 0;
  return (tunedRecipes()[f.recipe].fteTenths / 10) * levelScale(f.level) * (f.paused ? 0.3 : f.shifts);
}

export interface Complexity { total: number; cap: number; ratio: number; adminRate: number }
export function complexity(s: GameState): Complexity {
  const recipes = new Set<ProductId>();
  const domains = new Set<string>();
  let sites = 0;
  let labor = 0;
  for (const f of s.facilities) {
    recipes.add(f.recipe);
    domains.add(RECIPES[f.recipe].domain);
    sites += K.cuPerSite * (1 + K.cuPerSiteLevel * (f.level - 1));
    labor += K.cuPerFte * headcount(f);
  }
  const vertical = K.cuPerExtraRecipe * Math.max(0, recipes.size - 1);
  const sector = 1 + K.cuSectorPenalty * Math.max(0, domains.size - 1);
  const total = sector * (sites + labor + vertical);
  const ratio = total / K.cuCap;
  return { total, cap: K.cuCap, ratio, adminRate: K.adminBaseRate * Math.pow(ratio, K.adminTheta) };
}

export function netPpe(s: GameState): number {
  return s.ledger.ppe + s.ledger.accumDep;
}
export function creditLimit(s: GameState): number {
  return Math.max(0, Math.round(K.ltvPpe * netPpe(s) + K.ltvInventory * s.ledger.inventory));
}
export function creditAvailable(s: GameState): number {
  return Math.max(0, creditLimit(s) + s.ledger.revolver);
}
export function founderNetWorth(s: GameState): number {
  return s.personal.cash + s.ledger.cash + s.ledger.inventory + netPpe(s)
    + s.ledger.revolver + s.ledger.overdraft + s.ledger.taxLoan + s.ledger.taxesPayable + s.ledger.taxesDuePriorYear;
}

export interface Estimate {
  capex: number; weeklyRevenue: number; materials: number; wages: number; maintenance: number;
  depreciation: number; overhead: number; propertyTax: number; pretax: number; afterTax: number;
  /** After-tax annual return on the build cost. */
  roic: number; quality: number;
}
/** Steady-state weekly economics of one facility at today's prices, full utilisation. */
export function estimate(s: GameState, recipe: ProductId, level = 1, shifts = 1, extraSite = true): Estimate {
  const t = tunedRecipes()[recipe];
  const w = t.def.qualityWeights;
  const quality = 100 * ((w.input ?? 0) * 0.5 + (w.machinery ?? 0) * 0.9 + (w.labor ?? 0) * K.stanceSkill.standard
    + ((w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0)) * 0.65);
  const units = (t.capacityMilli * levelScale(level) * shifts) / 1000;
  const weeklyRevenue = units * priceOf(s, recipe) * (t.def.qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(recipe, quality));
  let materials = 0;
  for (const i of t.inputs) if (!i.optional) materials += units * i.qty * priceOf(s, i.productId) * (1 + K.defaultBidPremium / 2);
  let wages = 0;
  const perShift = (t.fteTenths / 10) * levelScale(level) * K.weeklyWage[t.wageTier];
  for (let i = 0; i < shifts; i++) wages += perShift * (1 + K.shiftWagePremium[i]);
  const base = baseCapex(recipe, level);
  const maintenance = K.wearPerShiftTick * shifts * K.restoreCostShareOfCapex * base;
  const capex = capexFor(recipe, level, s.facilities.length + (extraSite ? 1 : 0));
  const depreciation = capex / K.depreciationTicks;
  const propertyTax = (capex * K.propertyTaxRate) / K.ticksPerYear;
  const admin = complexity(s).adminRate;
  const overhead = weeklyRevenue * K.sgaRevenueShare * (1 + admin) + wages * admin;
  const pretax = weeklyRevenue - materials - wages - maintenance - depreciation - overhead - propertyTax;
  const afterTax = pretax > 0 ? pretax * (1 - K.corpTaxRate) : pretax;
  return { capex, weeklyRevenue, materials, wages, maintenance, depreciation, overhead, propertyTax, pretax, afterTax,
    roic: (afterTax * K.ticksPerYear) / capex, quality };
}
