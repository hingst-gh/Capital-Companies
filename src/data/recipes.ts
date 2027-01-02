/**
 * Operating Capital (v1.3) — Complete 97-Item Product, Retail & Financial Service Matrix
 *
 * Pure zero-DOM declarative data catalog for `/src/engine`.
 * All prices are stored in integer cents (100 = $1.00) to preserve strict accounting invariants.
 * All quality weights within a non-utility recipe sum strictly to 1.00.
 */

export type IndustryDomain =
  | 'ENERGY_UTILITIES'
  | 'FOOD_BEV_HOSPITALITY'
  | 'MANUFACTURING_LOGISTICS'
  | 'TECH_SOFTWARE'
  | 'REAL_ESTATE_CONSTRUCTION'
  | 'MEDIA_CREATIVE_RETAIL'
  | 'FINANCIAL_SERVICES';

export type ProductTier =
  | 'TIER_A_UTILITY'
  | 'TIER_B_RAW_AG'
  | 'TIER_C_INTERMEDIATE'
  | 'TIER_D_FINISHED_OEM'
  | 'TIER_E_RETAIL_FINANCE';

export type QualityModel =
  | 'QUALITYLESS_CAPACITY' // E3 Grid Power (clears strictly on $/MWh & capacity)
  | 'DEPLETING_EXTRACTION' // Mines, oil/gas wells, timber, marine grounds (uses D_qual)
  | 'AGRICULTURE_SOIL' // Open-field & greenhouse crops F1-F6 (uses F_eff + optional I_chem)
  | 'STANDARD_PROCESSING' // Standard manufacturing, ranching, processing (I_qual + M_qual + L_skill)
  | 'LOCATION_RETAIL_SHELL' // Shells, hospitality, retail, logistics (incorporates N_loc)
  | 'RND_BLUEPRINT_IP' // Pure-play R&D lab output
  | 'FINANCIAL_SOLVENCY'; // Financial services & vehicles (incorporates C_cap solvency cushion)

export type ProductId =
  // Domain 1: Energy & Utilities (6)
  | 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6'
  // Domain 2: Food, Beverage & Hospitality (19)
  | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9'
  | 'F10' | 'F11' | 'F12' | 'F13' | 'F14' | 'F15' | 'F16' | 'F17' | 'F18' | 'F19'
  // Domain 3: Manufacturing & Logistics (33)
  | 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8' | 'M9' | 'M10'
  | 'M11' | 'M12' | 'M13' | 'M14' | 'M15' | 'M16' | 'M17' | 'M18' | 'M19' | 'M20'
  | 'M21' | 'M22' | 'M23' | 'M24' | 'M25' | 'M26' | 'M27' | 'M28' | 'M29'
  | 'M30' | 'M31' | 'M32' | 'M33'
  // Domain 4: Tech & Software (16)
  | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7'
  | 'T8' | 'T9' | 'T10' | 'T11' | 'T12' | 'T13' | 'T14'
  | 'T15' | 'T16'
  // Domain 5: Real Estate & Construction (11)
  | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9' | 'R10' | 'R11'
  // Domain 6: Media, Creative & Retail (7)
  | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7'
  // Domain 7: Financial Services (5)
  | 'K1' | 'K2' | 'K3' | 'K4' | 'K5';

export interface RecipeInput {
  productId: ProductId;
  /** Quantity consumed per 1 batch output */
  quantity: number;
  /**
   * Optional inputs (e.g., M9 Ag Chemicals on F1-F6 crops) do not block production
   * when omitted; omitting them zeroes out their corresponding quality contribution.
   */
  optional?: boolean;
  /** Flags explicit mobile/server/heavy hardware fractional wear inputs */
  isEquipmentWear?: boolean;
  /** Optional alternative substitute input (e.g., M5 cans instead of M11 glass, or E3 power instead of E5 fuel) */
  substitute?: {
    productId: ProductId;
    quantity: number;
  };
}

/**
 * Weighted quality coefficients. For every recipe where qualityModel !== 'QUALITYLESS_CAPACITY',
 * the sum of all defined weights equals 1.00.
 */
export interface QualityWeights {
  /** Weighted material/merchandise input quality (I_qual) */
  input?: number;
  /** Machinery, tooling, fleet, or IT hardware condition (M_qual) */
  machinery?: number;
  /** Workforce / specialist / creative / crew skill (L_skill) */
  labor?: number;
  /** Prospected mineral, hydrocarbon, timber, or marine deposit grade (D_qual) */
  deposit?: number;
  /** Effective farmland soil fertility (F_eff) */
  fertility?: number;
  /** Agricultural chemical quality term (I_chem) */
  agChem?: number;
  /** Neighborhood node fit: traffic, wealth, logistics, grid, or amenities (N_loc) */
  nodeFit?: number;
  /** Capital adequacy / LTV solvency / CMO or R&D continuity factor (C_cap) */
  capitalOrAlignment?: number;
}

export interface CropAgricultureConfig {
  /** Minimum 2 compatible climate zones required per crop to prevent single-region monopolies */
  suitableClimates: Array<'TEMPERATE' | 'CONTINENTAL' | 'MEDITERRANEAN' | 'SUBTROPICAL' | 'TROPICAL' | 'ARID_IRRIGATED'>;
  /** Ticks from planting to harvest (1 tick = 1 financial week) */
  growthCycleTicks: number;
  /** Seasonal yield multipliers [Spring, Summer, Autumn, Winter] */
  seasonalYieldMultiplier: [number, number, number, number];
  /** Soil fertility loss per unfertilized harvest cycle (long-horizon drift) */
  fertilityDepletionPerHarvest: number;
}

export interface RecipeDefinition {
  id: ProductId;
  name: string;
  domain: IndustryDomain;
  tier: ProductTier;
  facilityName: string;
  unitLabel: string;
  batchOutputUnits: number;
  qualityModel: QualityModel;
  /** Storable in universal warehouses/silos? (False for pure capacity E3, shells, retail, financial services) */
  storable: boolean;
  /** Freight ton-miles (M28 units) required per 100 units shipped inter-district/city */
  freightWeightPer100: number;
  /** Visible as an initial bottom-up study root on Day 1 without prior N-1/N+1 adjacency */
  isStarterRoot: boolean;
  /** Allowed in Phase 0 Garage Sole Proprietorship / Micro-Office */
  garageEligible: boolean;
  /** Process Study duration in ticks (4-48 ticks scaled strictly by structural complexity) */
  baseStudyTicks: number;
  /** Baseline Level-1 facility build capex B_0 in integer cents */
  baseFacilityCapexCents: number;
  /** Baseline reference/import anchor unit price in integer cents */
  referenceUnitPriceCents: number;
  /** Primary OEM capital good consumed for background COO Target Condition Floor repairs */
  maintenanceOemId: 'M26' | 'M27' | 'M25' | 'T9' | 'T10';
  /** Prestige sensitivity [0.0 - 1.0]: High favors single Flagship Mega-Shops; Low favors Multi-Shop Chains */
  prestigeSensitivity: number;
  /** Direct production or operational inputs per batch */
  inputs: RecipeInput[];
  /** Wholesale SKUs stocked & resold to B2C consumers (for Tier E Retail Storefronts & Plazas) */
  merchandisedGoods?: ProductId[];
  /** Production quality attribute weights (sum === 1.00 unless QUALITYLESS_CAPACITY) */
  qualityWeights: QualityWeights;
  /** Crop-specific multi-week growth & soil fertility parameters (F1-F6) */
  agriculture?: CropAgricultureConfig;
}

export const RECIPES: Record<ProductId, RecipeDefinition> = {
  // ============================================================================
  // DOMAIN 1: ENERGY & UTILITIES (6 Items — Skill: ENERGY_UTILITIES)
  // ============================================================================
  E1: {
    id: 'E1',
    name: 'Crude Oil',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Oil Rig / Oil Field',
    unitLabel: 'bbl',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 14,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 45_000_000, // $450,000
    referenceUnitPriceCents: 6_800, // $68.00
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 2.0 },
      { productId: 'M27', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  E2: {
    id: 'E2',
    name: 'Natural Gas',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Gas Well & Compressor',
    unitLabel: 'MMBtu',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 38_000_000,
    referenceUnitPriceCents: 3_600,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 2.0 },
      { productId: 'M27', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  E3: {
    id: 'E3',
    name: 'Grid Power',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_A_UTILITY',
    facilityName: 'Power Plant (Gas / Solar-Wind / Peaker)',
    unitLabel: 'MWh',
    batchOutputUnits: 1,
    qualityModel: 'QUALITYLESS_CAPACITY',
    storable: false, // Pure per-tick generation capacity; unconsumed MWh expire each tick
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 65_000_000,
    referenceUnitPriceCents: 4_500, // $45.00 / MWh baseline
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E2', quantity: 0.4, optional: true }, // Optional 0-fuel Solar/Wind plant variant trades fuel for higher M26 capex wear
      { productId: 'E4', quantity: 0.5, optional: true },
    ],
    qualityWeights: {}, // Qualityless fungible capacity
  },

  E4: {
    id: 'E4',
    name: 'Industrial Water',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_A_UTILITY',
    facilityName: 'Water Treatment & Reservoir Plant',
    unitLabel: 'kGal',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 28_000_000,
    referenceUnitPriceCents: 1_200,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 1.5 },
      { productId: 'M8', quantity: 0.05 },
    ],
    qualityWeights: { machinery: 0.50, input: 0.30, labor: 0.20 },
  },

  E5: {
    id: 'E5',
    name: 'Refined Fuel',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Petroleum Refinery',
    unitLabel: 'bbl-eq',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 55_000_000,
    referenceUnitPriceCents: 18_500,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'E1', quantity: 2.0 },
      { productId: 'E3', quantity: 3.0 },
      { productId: 'E4', quantity: 1.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  E6: {
    id: 'E6',
    name: 'Fuel & EV Charging Station',
    domain: 'ENERGY_UTILITIES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Roadside Fuel & Charging Plaza',
    unitLabel: '100 fills',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 18_000_000,
    referenceUnitPriceCents: 1_650_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15, // Favors ubiquitous roadside chains
    inputs: [
      { productId: 'E5', quantity: 60.0 },
      { productId: 'E3', quantity: 80.0 },
      { productId: 'F15', quantity: 1.0 },
    ],
    merchandisedGoods: ['E5', 'F15'],
    qualityWeights: { input: 0.35, machinery: 0.30, nodeFit: 0.20, labor: 0.15 },
  },

  // ============================================================================
  // DOMAIN 2: FOOD, BEVERAGE & HOSPITALITY (19 Items — Skill: FOOD_BEV_HOSPITALITY)
  // ============================================================================
  F1: {
    id: 'F1',
    name: 'Grains & Corn',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Arable Crop Farm',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 4,
    baseFacilityCapexCents: 12_000_000,
    referenceUnitPriceCents: 9_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 4.0 },
      { productId: 'M9', quantity: 0.5, optional: true },
      { productId: 'E3', quantity: 0.5 },
    ],
    qualityWeights: { fertility: 0.40, agChem: 0.25, machinery: 0.20, labor: 0.15 },
    agriculture: {
      suitableClimates: ['CONTINENTAL', 'TEMPERATE'],
      growthCycleTicks: 12,
      seasonalYieldMultiplier: [1.1, 1.25, 1.35, 0.30],
      fertilityDepletionPerHarvest: 0.015,
    },
  },

  F2: {
    id: 'F2',
    name: 'Oilseeds & Olives',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Arable Farm / Grove',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 14_000_000,
    referenceUnitPriceCents: 11_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 4.5 },
      { productId: 'M9', quantity: 0.6, optional: true },
      { productId: 'E3', quantity: 0.5 },
    ],
    qualityWeights: { fertility: 0.40, agChem: 0.25, machinery: 0.20, labor: 0.15 },
    agriculture: {
      suitableClimates: ['MEDITERRANEAN', 'TEMPERATE', 'SUBTROPICAL'],
      growthCycleTicks: 12,
      seasonalYieldMultiplier: [1.05, 1.30, 1.25, 0.40],
      fertilityDepletionPerHarvest: 0.015,
    },
  },

  F3: {
    id: 'F3',
    name: 'Raw Cotton',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Cotton Plantation',
    unitLabel: 'bale',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 15_000_000,
    referenceUnitPriceCents: 12_200,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 5.0 },
      { productId: 'M9', quantity: 0.6, optional: true },
      { productId: 'E3', quantity: 0.5 },
    ],
    qualityWeights: { fertility: 0.40, agChem: 0.25, machinery: 0.20, labor: 0.15 },
    agriculture: {
      suitableClimates: ['SUBTROPICAL', 'ARID_IRRIGATED'],
      growthCycleTicks: 14,
      seasonalYieldMultiplier: [1.10, 1.35, 1.20, 0.35],
      fertilityDepletionPerHarvest: 0.018,
    },
  },

  F4: {
    id: 'F4',
    name: 'Green Coffee & Cocoa',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Tropical Plantation / Greenhouse',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 17_500_000,
    referenceUnitPriceCents: 15_800,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 5.0 },
      { productId: 'M9', quantity: 0.7, optional: true },
      { productId: 'E3', quantity: 0.5 },
    ],
    qualityWeights: { fertility: 0.35, agChem: 0.25, machinery: 0.15, labor: 0.25 },
    agriculture: {
      suitableClimates: ['TROPICAL', 'SUBTROPICAL'],
      growthCycleTicks: 16,
      seasonalYieldMultiplier: [1.15, 1.20, 1.15, 0.50],
      fertilityDepletionPerHarvest: 0.016,
    },
  },

  F5: {
    id: 'F5',
    name: 'Fresh Produce',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Produce Farm / Greenhouse',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 4,
    baseFacilityCapexCents: 11_000_000,
    referenceUnitPriceCents: 13_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 5.5 },
      { productId: 'M9', quantity: 0.7, optional: true },
      { productId: 'E3', quantity: 1.0 },
    ],
    qualityWeights: { fertility: 0.35, agChem: 0.25, machinery: 0.20, labor: 0.20 },
    agriculture: {
      suitableClimates: ['MEDITERRANEAN', 'TEMPERATE', 'SUBTROPICAL'],
      growthCycleTicks: 6,
      seasonalYieldMultiplier: [1.20, 1.30, 1.10, 0.40],
      fertilityDepletionPerHarvest: 0.012,
    },
  },

  F6: {
    id: 'F6',
    name: 'Sugar Cane',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Subtropical Plantation',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'AGRICULTURE_SOIL',
    storable: true,
    freightWeightPer100: 11,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 13_500_000,
    referenceUnitPriceCents: 10_200,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E4', quantity: 5.0 },
      { productId: 'M9', quantity: 0.5, optional: true },
      { productId: 'E3', quantity: 0.5 },
    ],
    qualityWeights: { fertility: 0.45, agChem: 0.25, machinery: 0.15, labor: 0.15 },
    agriculture: {
      suitableClimates: ['SUBTROPICAL', 'TROPICAL'],
      growthCycleTicks: 12,
      seasonalYieldMultiplier: [1.10, 1.25, 1.20, 0.45],
      fertilityDepletionPerHarvest: 0.015,
    },
  },

  F7: {
    id: 'F7',
    name: 'Livestock (Cattle/Poultry)',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Livestock Ranch',
    unitLabel: 'head-eq',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 10,
    baseFacilityCapexCents: 18_000_000,
    referenceUnitPriceCents: 38_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'F1', quantity: 3.0 },
      { productId: 'E4', quantity: 4.0 },
      { productId: 'E3', quantity: 1.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.25, labor: 0.30 },
  },

  F8: {
    id: 'F8',
    name: 'Raw Milk',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Dairy Farm',
    unitLabel: 'kL',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 16_500_000,
    referenceUnitPriceCents: 34_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'F1', quantity: 2.5 },
      { productId: 'E4', quantity: 4.0 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.30, labor: 0.25 },
  },

  F9: {
    id: 'F9',
    name: 'Wild & Farmed Seafood',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Fishing Base & Aquaculture Dock',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 22_000_000,
    referenceUnitPriceCents: 42_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E5', quantity: 1.5 },
      { productId: 'F1', quantity: 0.5 },
      { productId: 'M27', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.40, machinery: 0.35, labor: 0.25 },
  },

  F10: {
    id: 'F10',
    name: 'Bulk Flour & Milled Sugar',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Grain & Sugar Mill',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 20_000_000,
    referenceUnitPriceCents: 41_500,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'F1', quantity: 2.0 },
      { productId: 'F6', quantity: 1.0 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.35, labor: 0.15 },
  },

  F11: {
    id: 'F11',
    name: 'Vegetable & Olive Oils',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Oilseed Press',
    unitLabel: 'kL',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 19_000_000,
    referenceUnitPriceCents: 43_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15,
    inputs: [
      { productId: 'F2', quantity: 2.5 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.55, machinery: 0.30, labor: 0.15 },
  },

  F12: {
    id: 'F12',
    name: 'Roasted Coffee & Syrups',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Roastery & Syrup Plant',
    unitLabel: 'crate',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 6,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 16_000_000,
    referenceUnitPriceCents: 48_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.35,
    inputs: [
      { productId: 'F4', quantity: 1.5 },
      { productId: 'F6', quantity: 1.0 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.25, labor: 0.25 },
  },

  F13: {
    id: 'F13',
    name: 'Cut Meat & Dairy Products',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Meatpacking & Creamery',
    unitLabel: 'pallet',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 26_000_000,
    referenceUnitPriceCents: 132_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15,
    inputs: [
      { productId: 'F7', quantity: 1.5 },
      { productId: 'F8', quantity: 1.5 },
      { productId: 'M6', quantity: 0.5 },
      { productId: 'E4', quantity: 1.5 },
      { productId: 'E3', quantity: 2.5 },
    ],
    qualityWeights: { input: 0.55, machinery: 0.25, labor: 0.20 },
  },

  F14: {
    id: 'F14',
    name: 'Processed & Frozen Seafood',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Fish Processing Plant',
    unitLabel: 'pallet',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 14,
    baseFacilityCapexCents: 24_000_000,
    referenceUnitPriceCents: 118_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'F9', quantity: 2.0 },
      { productId: 'F11', quantity: 0.3 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.55, machinery: 0.25, labor: 0.20 },
  },

  F15: {
    id: 'F15',
    name: 'Packaged Groceries',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Food Packaging Factory',
    unitLabel: 'case',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 7,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 20,
    baseFacilityCapexCents: 30_000_000,
    referenceUnitPriceCents: 245_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15, // Staple good — favors chain ubiquity
    inputs: [
      { productId: 'F10', quantity: 1.5 },
      { productId: 'F11', quantity: 0.5 },
      { productId: 'F13', quantity: 1.0 },
      { productId: 'M10', quantity: 1.0 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.35, labor: 0.15 },
  },

  F16: {
    id: 'F16',
    name: 'Jarred & Artisanal Foods',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Specialty Culinary Plant',
    unitLabel: 'case',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 20,
    baseFacilityCapexCents: 22_000_000,
    referenceUnitPriceCents: 225_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.70, // High prestige sensitivity
    inputs: [
      { productId: 'F5', quantity: 1.5 },
      { productId: 'F14', quantity: 1.0 },
      { productId: 'F11', quantity: 0.5 },
      { productId: 'M11', quantity: 1.0 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.20, labor: 0.30 },
  },

  F17: {
    id: 'F17',
    name: 'Bottled & Craft Beverages',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Beverage Bottling & Brewery',
    unitLabel: 'case',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 25_000_000,
    referenceUnitPriceCents: 138_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'F10', quantity: 1.0 },
      { productId: 'F12', quantity: 0.8 },
      { productId: 'E4', quantity: 3.0 },
      { productId: 'M11', quantity: 1.0, substitute: { productId: 'M5', quantity: 0.8 } },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.30, labor: 0.25 },
  },

  F18: {
    id: 'F18',
    name: 'Coffee & Bakery Cafe',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Cafe Storefront',
    unitLabel: '100 orders',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 12_500_000,
    referenceUnitPriceCents: 1_850_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25, // Neighborhood chain friendly
    inputs: [
      { productId: 'F12', quantity: 12.0 },
      { productId: 'F10', quantity: 10.0 },
      { productId: 'F8', quantity: 8.0 },
      { productId: 'M10', quantity: 5.0 },
      { productId: 'E3', quantity: 6.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.20, labor: 0.25, nodeFit: 0.15 },
  },

  F19: {
    id: 'F19',
    name: 'Fast-Casual Restaurant',
    domain: 'FOOD_BEV_HOSPITALITY',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Restaurant Storefront',
    unitLabel: '100 meals',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 18_500_000,
    referenceUnitPriceCents: 5_200_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'F13', quantity: 15.0 },
      { productId: 'F14', quantity: 10.0 },
      { productId: 'F5', quantity: 15.0 },
      { productId: 'F11', quantity: 8.0 },
      { productId: 'F17', quantity: 8.0 },
      { productId: 'E3', quantity: 10.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.15, labor: 0.25, nodeFit: 0.15 },
  },

  // ============================================================================
  // DOMAIN 3: MANUFACTURING & LOGISTICS (32 Items — Skill: MANUFACTURING_LOGISTICS)
  // ============================================================================
  M1: {
    id: 'M1',
    name: 'Iron Ore',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Open-Pit / Shaft Mine',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 18,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 36_000_000,
    referenceUnitPriceCents: 11_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 2.5 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'M27', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  M2: {
    id: 'M2',
    name: 'Bauxite & Copper Ore',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Non-Ferrous Mine',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 16,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 40_000_000,
    referenceUnitPriceCents: 16_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 3.0 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'M27', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  M3: {
    id: 'M3',
    name: 'Precious Metals & Gems',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Deep Lode & Gem Mine',
    unitLabel: 'kg-eq',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 4,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 55_000_000,
    referenceUnitPriceCents: 95_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 3.5 },
      { productId: 'E4', quantity: 1.5 },
      { productId: 'M27', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.60, machinery: 0.25, labor: 0.15 },
  },

  M4: {
    id: 'M4',
    name: 'Structural & Sheet Steel',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Steel Mill & Foundry',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 15,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 48_000_000,
    referenceUnitPriceCents: 56_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'M1', quantity: 2.5 },
      { productId: 'E3', quantity: 4.5 },
      { productId: 'E4', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M5: {
    id: 'M5',
    name: 'Aluminum & Copper Wire',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Smelter & Wire Mill',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 50_000_000,
    referenceUnitPriceCents: 74_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'M2', quantity: 2.5 },
      { productId: 'E3', quantity: 5.5 },
      { productId: 'E4', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.40, labor: 0.15 },
  },

  M6: {
    id: 'M6',
    name: 'Polymers & Plastics',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Petrochemical Plant',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 44_000_000,
    referenceUnitPriceCents: 36_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'E1', quantity: 1.5 },
      { productId: 'E2', quantity: 1.0 },
      { productId: 'E4', quantity: 1.5 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.40, labor: 0.20 },
  },

  M7: {
    id: 'M7',
    name: 'Tires',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Tire Plant',
    unitLabel: 'set',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 38_000_000,
    referenceUnitPriceCents: 92_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'M33', quantity: 0.6 },
      { productId: 'M4', quantity: 0.5 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M8: {
    id: 'M8',
    name: 'Ind. Solvents & Chemicals',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Chemical Synthesis Plant',
    unitLabel: 'drum',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 11,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 42_000_000,
    referenceUnitPriceCents: 32_500,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'E2', quantity: 1.2 },
      { productId: 'R1', quantity: 0.8 },
      { productId: 'E4', quantity: 2.0 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.35, machinery: 0.45, labor: 0.20 },
  },

  M9: {
    id: 'M9',
    name: 'Ag Chemicals & Fertilizers',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Agrochemical Plant',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 11,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 44_000_000,
    referenceUnitPriceCents: 64_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'E2', quantity: 1.8 },
      { productId: 'M8', quantity: 1.0 },
      { productId: 'E4', quantity: 2.0 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.40, labor: 0.20 },
  },

  M10: {
    id: 'M10',
    name: 'Paper & Packaging',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Pulp & Packaging Mill',
    unitLabel: 'pallet',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 8,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 28_000_000,
    referenceUnitPriceCents: 38_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'R2', quantity: 2.0 },
      { productId: 'M8', quantity: 0.3 },
      { productId: 'E4', quantity: 3.0 },
      { productId: 'E3', quantity: 2.5 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.40, labor: 0.20 },
  },

  M11: {
    id: 'M11',
    name: 'Industrial Glass',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Glassworks Plant',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 13,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 14,
    baseFacilityCapexCents: 32_000_000,
    referenceUnitPriceCents: 44_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.10,
    inputs: [
      { productId: 'T1', quantity: 2.0 },
      { productId: 'R1', quantity: 0.5 },
      { productId: 'E2', quantity: 1.0 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M12: {
    id: 'M12',
    name: 'Woven Textiles',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Textile Mill',
    unitLabel: 'bolt',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 6,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 22_000_000,
    referenceUnitPriceCents: 58_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'F3', quantity: 2.0 },
      { productId: 'M6', quantity: 0.5 },
      { productId: 'E4', quantity: 2.0 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  M13: {
    id: 'M13',
    name: 'Treated Leather',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Tannery',
    unitLabel: 'hide-lot',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 7,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 14,
    baseFacilityCapexCents: 24_000_000,
    referenceUnitPriceCents: 96_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'F7', quantity: 1.5 },
      { productId: 'M8', quantity: 0.5 },
      { productId: 'E4', quantity: 2.0 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.20, labor: 0.30 },
  },

  M14: {
    id: 'M14',
    name: 'Office Consumables',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Stationery & Toner Plant',
    unitLabel: 'carton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 6,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 20_000_000,
    referenceUnitPriceCents: 105_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'M10', quantity: 1.5 },
      { productId: 'M6', quantity: 0.5 },
      { productId: 'M8', quantity: 0.3 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.40, labor: 0.15 },
  },

  M15: {
    id: 'M15',
    name: 'Electric Motors & Drives',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Motor & Drivetrain Plant',
    unitLabel: 'unit',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 11,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 46_000_000,
    referenceUnitPriceCents: 285_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'M4', quantity: 1.5 },
      { productId: 'M5', quantity: 1.5 },
      { productId: 'T2', quantity: 0.5 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M16: {
    id: 'M16',
    name: 'Auto Chassis & Frames',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Stamping & Chassis Plant',
    unitLabel: 'frame',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 18,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 22,
    baseFacilityCapexCents: 52_000_000,
    referenceUnitPriceCents: 330_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15,
    inputs: [
      { productId: 'M4', quantity: 3.0 },
      { productId: 'M5', quantity: 1.0 },
      { productId: 'M6', quantity: 0.5 },
      { productId: 'E3', quantity: 3.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.40, labor: 0.15 },
  },

  M17: {
    id: 'M17',
    name: 'Household & Personal Care',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Consumer Chemical Plant',
    unitLabel: 'case',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 7,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 28_000_000,
    referenceUnitPriceCents: 165_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'M8', quantity: 1.0 },
      { productId: 'F11', quantity: 0.8 },
      { productId: 'M6', quantity: 1.0 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M18: {
    id: 'M18',
    name: 'Everyday Apparel',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Garment Factory',
    unitLabel: 'rack',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 5,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 14,
    baseFacilityCapexCents: 20_000_000,
    referenceUnitPriceCents: 210_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25, // Mass-market staple
    inputs: [
      { productId: 'M12', quantity: 2.0 },
      { productId: 'M33', quantity: 0.4 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.25, labor: 0.30 },
  },

  M19: {
    id: 'M19',
    name: 'Luxury Fashion & Leather',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Atelier & Leatherworks',
    unitLabel: 'collection',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 4,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 32_000_000,
    referenceUnitPriceCents: 395_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.90, // Strong Flagship Mega-Shop preference
    inputs: [
      { productId: 'M13', quantity: 1.5 },
      { productId: 'M12', quantity: 1.0 },
      { productId: 'M3', quantity: 0.3 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 1.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.15, labor: 0.40 },
  },

  M20: {
    id: 'M20',
    name: 'Fine Jewelry & Watches',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Horology & Gem Workshop',
    unitLabel: 'case',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 2,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 35_000_000,
    referenceUnitPriceCents: 340_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.95, // Peak Flagship luxury sensitivity
    inputs: [
      { productId: 'M3', quantity: 1.5 },
      { productId: 'M11', quantity: 0.3 },
      { productId: 'M13', quantity: 0.2 },
      { productId: 'E3', quantity: 1.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.20, labor: 0.30 },
  },

  M21: {
    id: 'M21',
    name: 'Home Furniture',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Furniture Factory',
    unitLabel: 'suite',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 16,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 26_000_000,
    referenceUnitPriceCents: 255_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.50,
    inputs: [
      { productId: 'R4', quantity: 2.5 },
      { productId: 'M12', quantity: 1.0 },
      { productId: 'M4', quantity: 0.5 },
      { productId: 'M11', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.25, labor: 0.30 },
  },

  M22: {
    id: 'M22',
    name: 'Major Home Appliances',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Appliance Assembly Plant',
    unitLabel: 'unit',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 15,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 32,
    baseFacilityCapexCents: 54_000_000,
    referenceUnitPriceCents: 690_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'M4', quantity: 2.0 },
      { productId: 'M15', quantity: 1.0 },
      { productId: 'T4', quantity: 1.0 },
      { productId: 'M6', quantity: 1.0 },
      { productId: 'M11', quantity: 0.5 },
      { productId: 'E3', quantity: 3.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M23: {
    id: 'M23',
    name: 'Economy Cars',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Auto Assembly Plant',
    unitLabel: 'vehicle',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 25,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 40,
    baseFacilityCapexCents: 95_000_000,
    referenceUnitPriceCents: 1_580_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.55,
    inputs: [
      { productId: 'M16', quantity: 1.0 },
      { productId: 'M15', quantity: 1.0 },
      { productId: 'M7', quantity: 4.0 },
      { productId: 'T4', quantity: 1.0 },
      { productId: 'M11', quantity: 1.0 },
      { productId: 'M12', quantity: 1.0 },
      { productId: 'E3', quantity: 5.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M24: {
    id: 'M24',
    name: 'Electric Vehicles (EVs)',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Auto Assembly Plant',
    unitLabel: 'vehicle',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 26,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 48,
    baseFacilityCapexCents: 120_000_000,
    referenceUnitPriceCents: 2_950_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.80, // High showroom prestige sensitivity
    inputs: [
      { productId: 'M16', quantity: 1.0 },
      { productId: 'M15', quantity: 2.0 },
      { productId: 'T6', quantity: 4.0 },
      { productId: 'M7', quantity: 4.0 },
      { productId: 'T4', quantity: 2.0 },
      { productId: 'T5', quantity: 1.0 },
      { productId: 'M13', quantity: 1.0 },
      { productId: 'E3', quantity: 6.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.35, labor: 0.15 },
  },

  M25: {
    id: 'M25',
    name: 'Commercial Trucks & Vans',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Heavy Vehicle Plant',
    unitLabel: 'truck',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 30,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 40,
    baseFacilityCapexCents: 98_000_000,
    referenceUnitPriceCents: 2_350_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.35,
    inputs: [
      { productId: 'M16', quantity: 2.0 },
      { productId: 'M15', quantity: 2.0 },
      { productId: 'M7', quantity: 6.0 },
      { productId: 'T4', quantity: 1.0 },
      { productId: 'M11', quantity: 1.0 },
      { productId: 'E3', quantity: 6.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M26: {
    id: 'M26',
    name: 'Factory Machinery',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'OEM Engineering Plant',
    unitLabel: 'machine',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 22,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 85_000_000,
    referenceUnitPriceCents: 1_280_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.30,
    inputs: [
      { productId: 'M4', quantity: 3.0 },
      { productId: 'M15', quantity: 2.0 },
      { productId: 'T4', quantity: 1.5 },
      { productId: 'M5', quantity: 1.0 },
      { productId: 'E3', quantity: 5.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.35, labor: 0.25 },
  },

  M27: {
    id: 'M27',
    name: 'Heavy Mobile & Extr. Gear',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Heavy Equip & Shipyard',
    unitLabel: 'rig-unit',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 32,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 42,
    baseFacilityCapexCents: 110_000_000,
    referenceUnitPriceCents: 2_450_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.30,
    inputs: [
      { productId: 'M4', quantity: 3.5 },
      { productId: 'M16', quantity: 2.0 },
      { productId: 'M15', quantity: 2.0 },
      { productId: 'M7', quantity: 4.0 },
      { productId: 'T4', quantity: 1.0 },
      { productId: 'E3', quantity: 6.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  M28: {
    id: 'M28',
    name: 'Freight Capacity',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_A_UTILITY',
    facilityName: 'Logistics Depot & Carrier',
    unitLabel: '100 ton-mi',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 20_000_000,
    referenceUnitPriceCents: 380_000,
    maintenanceOemId: 'M25',
    prestigeSensitivity: 0.10,
    inputs: [
      { productId: 'E5', quantity: 12.0, substitute: { productId: 'E3', quantity: 25.0 } },
      { productId: 'M7', quantity: 0.2 },
      { productId: 'M25', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { machinery: 0.45, labor: 0.30, nodeFit: 0.25 },
  },

  M29: {
    id: 'M29',
    name: 'Ind. & Fleet Maintenance',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Overhaul & Repair Depot',
    unitLabel: '10 jobs',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 16_000_000,
    referenceUnitPriceCents: 460_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'M26', quantity: 0.25, substitute: { productId: 'M25', quantity: 0.25 } },
      { productId: 'M8', quantity: 0.2 },
      { productId: 'M7', quantity: 0.2 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.35, machinery: 0.25, labor: 0.40 },
  },
  M30: {
    // Bought by the government (government.ts).
    id: 'M30',
    name: 'City Buses',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Bus & Coach Plant',
    unitLabel: 'bus',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 90,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 40,
    baseFacilityCapexCents: 70_000_000,
    referenceUnitPriceCents: 9_500_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'M16', quantity: 7.0 },
      { productId: 'M15', quantity: 5.0 },
      { productId: 'T6', quantity: 9.0 },
      { productId: 'M7', quantity: 5.0 },
      { productId: 'T4', quantity: 3.0 },
      { productId: 'M11', quantity: 3.0 },
      { productId: 'E3', quantity: 25.0 },
    ],
    qualityWeights: { input: 0.30, machinery: 0.50, labor: 0.20 },
  },
  M31: {
    // Bought by the government (government.ts).
    id: 'M31',
    name: 'Aircraft',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Aircraft Assembly Plant',
    unitLabel: 'aircraft',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 300,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 46,
    baseFacilityCapexCents: 185_000_000,
    referenceUnitPriceCents: 48_000_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'M5', quantity: 110.0 },
      { productId: 'M6', quantity: 75.0 },
      { productId: 'M15', quantity: 40.0 },
      { productId: 'T4', quantity: 50.0 },
      { productId: 'T5', quantity: 20.0 },
      { productId: 'M7', quantity: 15.0 },
      { productId: 'E3', quantity: 150.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.35, labor: 0.25 },
  },
  M32: {
    // Bought by the government (government.ts).
    id: 'M32',
    name: 'Rail Cars & Locomotives',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Rolling Stock Works',
    unitLabel: 'rail unit',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 250,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 42,
    baseFacilityCapexCents: 165_000_000,
    referenceUnitPriceCents: 18_000_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'M4', quantity: 105.0 },
      { productId: 'M15', quantity: 22.0 },
      { productId: 'M5', quantity: 30.0 },
      { productId: 'M11', quantity: 12.0 },
      { productId: 'E3', quantity: 90.0 },
    ],
    qualityWeights: { input: 0.30, machinery: 0.50, labor: 0.20 },
  },
  M33: {
    id: 'M33',
    name: 'Synthetic Rubber',
    domain: 'MANUFACTURING_LOGISTICS',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Synthetic Rubber Plant',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 38_000_000,
    referenceUnitPriceCents: 67_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'E1', quantity: 1.5 },
      { productId: 'M6', quantity: 1.0 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  // ============================================================================
  // DOMAIN 4: TECH & SOFTWARE (16 Items — Skill: TECH_SOFTWARE)
  // ============================================================================
  T1: {
    id: 'T1',
    name: 'Silica Sand',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Silica Quarry',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 15,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 26_000_000,
    referenceUnitPriceCents: 9_800,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 2.0 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'M27', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.60, machinery: 0.25, labor: 0.15 },
  },

  T2: {
    id: 'T2',
    name: 'Lithium & Rare Earths',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Brine & Rare-Earth Mine',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 58_000_000,
    referenceUnitPriceCents: 82_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'M8', quantity: 0.5 },
      { productId: 'E3', quantity: 3.5 },
      { productId: 'E4', quantity: 2.5 },
      { productId: 'M27', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  T3: {
    id: 'T3',
    name: 'Silicon Wafers',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Ingot & Wafer Foundry',
    unitLabel: 'cassette',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 4,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 68_000_000,
    referenceUnitPriceCents: 98_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'T1', quantity: 2.0 },
      { productId: 'M8', quantity: 0.5 },
      { productId: 'E4', quantity: 4.0 },
      { productId: 'E3', quantity: 5.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.45, labor: 0.15 },
  },

  T4: {
    id: 'T4',
    name: 'Microchips & Processors',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Semiconductor Fab',
    unitLabel: 'tray',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 2,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 135_000_000,
    referenceUnitPriceCents: 245_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.40,
    inputs: [
      { productId: 'T3', quantity: 1.0 },
      { productId: 'M3', quantity: 0.2 },
      { productId: 'M8', quantity: 0.5 },
      { productId: 'E4', quantity: 5.0 },
      { productId: 'E3', quantity: 6.0 },
    ],
    qualityWeights: { input: 0.35, machinery: 0.45, labor: 0.20 },
  },

  T5: {
    id: 'T5',
    name: 'Display Panels',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Display Fab Plant',
    unitLabel: 'lot',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 5,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 28,
    baseFacilityCapexCents: 78_000_000,
    referenceUnitPriceCents: 280_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.30,
    inputs: [
      { productId: 'M11', quantity: 1.5 },
      { productId: 'T4', quantity: 0.5 },
      { productId: 'T2', quantity: 0.3 },
      { productId: 'M6', quantity: 0.5 },
      { productId: 'E3', quantity: 4.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.40, labor: 0.20 },
  },

  T6: {
    id: 'T6',
    name: 'Battery Cells',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Battery Gigafactory',
    unitLabel: 'pack',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 14,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 28,
    baseFacilityCapexCents: 88_000_000,
    referenceUnitPriceCents: 340_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'T2', quantity: 2.0 },
      { productId: 'M5', quantity: 1.0 },
      { productId: 'M8', quantity: 0.5 },
      { productId: 'E3', quantity: 4.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  T7: {
    id: 'T7',
    name: 'Smartphones',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Electronics Assembly',
    unitLabel: 'crate',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 3,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 72_000_000,
    referenceUnitPriceCents: 1_120_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.85, // Flagship showroom sensitivity
    inputs: [
      { productId: 'T4', quantity: 1.0 },
      { productId: 'T5', quantity: 1.0 },
      { productId: 'T6', quantity: 1.0 },
      { productId: 'M5', quantity: 0.5 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  T8: {
    id: 'T8',
    name: 'Personal Computers',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Electronics Assembly',
    unitLabel: 'crate',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 6,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 68_000_000,
    referenceUnitPriceCents: 1_490_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.70,
    inputs: [
      { productId: 'T4', quantity: 2.0 },
      { productId: 'T5', quantity: 1.0 },
      { productId: 'T6', quantity: 1.0 },
      { productId: 'M5', quantity: 1.0 },
      { productId: 'M6', quantity: 1.0 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'E3', quantity: 2.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  T9: {
    id: 'T9',
    name: 'Office Workstations & Gear',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Commercial IT Plant',
    unitLabel: 'suite',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 9,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 45_000_000,
    referenceUnitPriceCents: 1_920_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.35,
    inputs: [
      { productId: 'T8', quantity: 1.0 },
      { productId: 'R4', quantity: 1.0 },
      { productId: 'M4', quantity: 0.5 },
      { productId: 'T5', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  T10: {
    id: 'T10',
    name: 'Commercial Servers',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Enterprise Hardware Plant',
    unitLabel: 'rack',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 10,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 82_000_000,
    referenceUnitPriceCents: 1_680_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.40,
    inputs: [
      { productId: 'T4', quantity: 4.0 },
      { productId: 'M5', quantity: 1.5 },
      { productId: 'M4', quantity: 1.0 },
      { productId: 'R6', quantity: 0.5 },
      { productId: 'E3', quantity: 3.5 },
    ],
    qualityWeights: { input: 0.55, machinery: 0.30, labor: 0.15 },
  },

  T11: {
    id: 'T11',
    name: 'Cloud Compute',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_A_UTILITY',
    facilityName: 'Server Data Center',
    unitLabel: '100 CU',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 20,
    baseFacilityCapexCents: 90_000_000,
    referenceUnitPriceCents: 215_000,
    maintenanceOemId: 'T10',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'E3', quantity: 18.0 },
      { productId: 'E4', quantity: 6.0 },
      { productId: 'T10', quantity: 0.05, isEquipmentWear: true },
    ],
    qualityWeights: { machinery: 0.55, labor: 0.30, nodeFit: 0.15 },
  },

  T12: {
    id: 'T12',
    name: 'Telecom & Mobile Network',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Telecom Exchange & Towers',
    unitLabel: '100 subs',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 75_000_000,
    referenceUnitPriceCents: 1_550_000,
    maintenanceOemId: 'T10',
    prestigeSensitivity: 0.30,
    inputs: [
      { productId: 'T11', quantity: 4.0 },
      { productId: 'E3', quantity: 8.0 },
      { productId: 'M5', quantity: 0.2 },
      { productId: 'T10', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { machinery: 0.45, labor: 0.25, nodeFit: 0.30 },
  },

  T13: {
    id: 'T13',
    name: 'Enterprise SaaS',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Software Studio',
    unitLabel: '100 seats',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 14_000_000,
    referenceUnitPriceCents: 1_750_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.45,
    inputs: [
      { productId: 'T11', quantity: 6.0 },
      { productId: 'M14', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
      { productId: 'T9', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.30, machinery: 0.15, labor: 0.55 },
  },

  // Not a good: a lab's work is research on another product (`isLab`), and nothing of it is stocked or sold.
  T14: {
    id: 'T14',
    name: 'Research',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'R&D Lab',
    unitLabel: 'research pt',
    batchOutputUnits: 1,
    qualityModel: 'RND_BLUEPRINT_IP',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 60_000_000,
    referenceUnitPriceCents: 2_800_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.65,
    inputs: [
      { productId: 'T11', quantity: 8.0 },
      { productId: 'E3', quantity: 4.0 },
      { productId: 'T9', quantity: 0.05, isEquipmentWear: true, substitute: { productId: 'M26', quantity: 0.05 } },
    ],
    qualityWeights: { machinery: 0.25, labor: 0.60, capitalOrAlignment: 0.15 },
  },
  T15: {
    // Bought by the government (government.ts).
    id: 'T15',
    name: 'Satellites',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Satellite Integration Plant',
    unitLabel: 'satellite',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 25,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 48,
    baseFacilityCapexCents: 170_000_000,
    referenceUnitPriceCents: 36_000_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.35,
    inputs: [
      { productId: 'T4', quantity: 34.0 },
      { productId: 'T6', quantity: 30.0 },
      { productId: 'T2', quantity: 40.0 },
      { productId: 'M5', quantity: 110.0 },
      { productId: 'E3', quantity: 100.0 },
    ],
    qualityWeights: { input: 0.40, machinery: 0.40, labor: 0.20 },
  },
  T16: {
    // Bought by the government (government.ts).
    id: 'T16',
    name: 'Medical Equipment',
    domain: 'TECH_SOFTWARE',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Medical Device Plant',
    unitLabel: 'system',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 34,
    baseFacilityCapexCents: 95_000_000,
    referenceUnitPriceCents: 6_200_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.50,
    inputs: [
      { productId: 'T4', quantity: 8.0 },
      { productId: 'T5', quantity: 6.0 },
      { productId: 'M6', quantity: 8.0 },
      { productId: 'M15', quantity: 3.0 },
      { productId: 'M8', quantity: 8.0 },
      { productId: 'E3', quantity: 25.0 },
    ],
    qualityWeights: { input: 0.35, machinery: 0.40, labor: 0.25 },
  },

  // ============================================================================
  // DOMAIN 5: REAL ESTATE & CONSTRUCTION (11 Items — Skill: REAL_ESTATE_CONSTRUCTION)
  // ============================================================================
  R1: {
    id: 'R1',
    name: 'Limestone & Aggregates',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Stone Quarry',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 20,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 4,
    baseFacilityCapexCents: 24_000_000,
    referenceUnitPriceCents: 8_500,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E3', quantity: 2.0 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'M27', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.55, machinery: 0.30, labor: 0.15 },
  },

  R2: {
    id: 'R2',
    name: 'Raw Timber',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_B_RAW_AG',
    facilityName: 'Forestry & Logging Tract',
    unitLabel: 'm3',
    batchOutputUnits: 1,
    qualityModel: 'DEPLETING_EXTRACTION',
    storable: true,
    freightWeightPer100: 16,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 4,
    baseFacilityCapexCents: 20_000_000,
    referenceUnitPriceCents: 12_800,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.0,
    inputs: [
      { productId: 'E5', quantity: 1.0 },
      { productId: 'E4', quantity: 1.0 },
      { productId: 'M27', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { deposit: 0.50, machinery: 0.30, labor: 0.20 },
  },

  R3: {
    id: 'R3',
    name: 'Cement & Concrete',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Cement Kiln & Batch Plant',
    unitLabel: 'ton',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 18,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 12,
    baseFacilityCapexCents: 35_000_000,
    referenceUnitPriceCents: 42_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'R1', quantity: 2.5 },
      { productId: 'E4', quantity: 1.5 },
      { productId: 'E3', quantity: 3.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.40, labor: 0.15 },
  },

  R4: {
    id: 'R4',
    name: 'Cut Lumber',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Sawmill',
    unitLabel: 'board-lot',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 13,
    isStarterRoot: false,
    garageEligible: true,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 22_000_000,
    referenceUnitPriceCents: 36_500,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.05,
    inputs: [
      { productId: 'R2', quantity: 2.0 },
      { productId: 'E3', quantity: 1.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  R5: {
    id: 'R5',
    name: 'Prefab Structural Framing',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'Structural Fab Plant',
    unitLabel: 'bay-kit',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 17,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 18,
    baseFacilityCapexCents: 40_000_000,
    referenceUnitPriceCents: 240_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.10,
    inputs: [
      { productId: 'M4', quantity: 2.0 },
      { productId: 'R4', quantity: 1.5 },
      { productId: 'R3', quantity: 1.0 },
      { productId: 'E3', quantity: 2.5 },
    ],
    qualityWeights: { input: 0.50, machinery: 0.30, labor: 0.20 },
  },

  R6: {
    id: 'R6',
    name: 'HVAC & Plumbing Assemblies',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_C_INTERMEDIATE',
    facilityName: 'MEP Systems Factory',
    unitLabel: 'system',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: true,
    freightWeightPer100: 12,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 24,
    baseFacilityCapexCents: 44_000_000,
    referenceUnitPriceCents: 485_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'M5', quantity: 1.5 },
      { productId: 'M4', quantity: 1.0 },
      { productId: 'M15', quantity: 0.5 },
      { productId: 'T4', quantity: 0.5 },
      { productId: 'E3', quantity: 2.5 },
    ],
    qualityWeights: { input: 0.45, machinery: 0.35, labor: 0.20 },
  },

  R7: {
    id: 'R7',
    name: 'Residential Multifamily Shell',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Construction Dev Site',
    unitLabel: 'L1 shell',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 32,
    baseFacilityCapexCents: 75_000_000,
    referenceUnitPriceCents: 12_800_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.50,
    inputs: [
      { productId: 'R3', quantity: 25.0 },
      { productId: 'R4', quantity: 30.0 },
      { productId: 'R5', quantity: 15.0 },
      { productId: 'R6', quantity: 10.0 },
      { productId: 'M11', quantity: 10.0 },
      { productId: 'E3', quantity: 15.0 },
      { productId: 'M27', quantity: 0.15, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.45, machinery: 0.20, labor: 0.20, nodeFit: 0.15 },
  },

  R8: {
    id: 'R8',
    name: 'Commercial / Retail Shell',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Construction Dev Site',
    unitLabel: 'L1 shell',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 32,
    baseFacilityCapexCents: 82_000_000,
    referenceUnitPriceCents: 15_600_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.60,
    inputs: [
      { productId: 'R3', quantity: 30.0 },
      { productId: 'R4', quantity: 15.0 },
      { productId: 'R5', quantity: 25.0 },
      { productId: 'R6', quantity: 12.0 },
      { productId: 'M11', quantity: 18.0 },
      { productId: 'E3', quantity: 18.0 },
      { productId: 'M27', quantity: 0.15, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.45, machinery: 0.20, labor: 0.20, nodeFit: 0.15 },
  },

  R9: {
    id: 'R9',
    name: 'Industrial / Warehouse Shell',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_D_FINISHED_OEM',
    facilityName: 'Construction Dev Site',
    unitLabel: 'L1 shell',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 32,
    baseFacilityCapexCents: 80_000_000,
    referenceUnitPriceCents: 17_400_000,
    maintenanceOemId: 'M27',
    prestigeSensitivity: 0.20,
    inputs: [
      { productId: 'R3', quantity: 40.0 },
      { productId: 'R5', quantity: 35.0 },
      { productId: 'M4', quantity: 15.0 },
      { productId: 'R6', quantity: 12.0 },
      { productId: 'E3', quantity: 20.0 },
      { productId: 'M27', quantity: 0.20, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.45, machinery: 0.25, labor: 0.15, nodeFit: 0.15 },
  },

  R10: {
    id: 'R10',
    name: 'Building & Trade Contractor',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Contractor Trade Yard',
    unitLabel: '10 jobs',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 14_000_000,
    referenceUnitPriceCents: 2_350_000,
    maintenanceOemId: 'M25',
    prestigeSensitivity: 0.25,
    inputs: [
      { productId: 'R4', quantity: 4.0 },
      { productId: 'R6', quantity: 3.0 },
      { productId: 'R3', quantity: 3.0 },
      { productId: 'E5', quantity: 2.0 },
      { productId: 'M25', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.35, machinery: 0.20, labor: 0.45 },
  },

  R11: {
    id: 'R11',
    name: 'Property Management LLC',
    domain: 'REAL_ESTATE_CONSTRUCTION',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Leasing & Property Office',
    unitLabel: 'portfolio-blk',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 15_000_000,
    referenceUnitPriceCents: 3_450_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.40,
    inputs: [
      { productId: 'T13', quantity: 1.0 },
      { productId: 'M14', quantity: 1.0 },
      { productId: 'R10', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
      { productId: 'T9', quantity: 0.02, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.45, labor: 0.35, machinery: 0.20 },
  },

  // ============================================================================
  // DOMAIN 6: MEDIA, CREATIVE & RETAIL (7 Items — Skill: MEDIA_CREATIVE_RETAIL)
  // ============================================================================
  C1: {
    id: 'C1',
    name: 'Marketing & Ad Campaigns',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Marketing & Ad Agency',
    unitLabel: '100 imp.',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 12_000_000,
    referenceUnitPriceCents: 4_850_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.55,
    inputs: [
      { productId: 'T13', quantity: 2.0 },
      { productId: 'T11', quantity: 3.0 },
      { productId: 'M14', quantity: 1.0 },
      { productId: 'E3', quantity: 2.0 },
      { productId: 'T9', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { machinery: 0.25, labor: 0.55, capitalOrAlignment: 0.20 },
  },

  C2: {
    id: 'C2',
    name: 'Consumer Media & Streaming',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Media Production Studio',
    unitLabel: '100 subs',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 16,
    baseFacilityCapexCents: 34_000_000,
    referenceUnitPriceCents: 4_600_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.65,
    inputs: [
      { productId: 'T11', quantity: 6.0 },
      { productId: 'T13', quantity: 1.5 },
      { productId: 'E3', quantity: 3.0 },
      { productId: 'T9', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { machinery: 0.30, labor: 0.55, capitalOrAlignment: 0.15 },
  },

  C3: {
    id: 'C3',
    name: 'Supermarket & Grocery',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Commercial Storefront (R8)',
    unitLabel: 'store-batch',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 4,
    baseFacilityCapexCents: 18_000_000,
    referenceUnitPriceCents: 1_250_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.15, // Classic multi-neighborhood chain format
    inputs: [
      { productId: 'E3', quantity: 4.0 },
      { productId: 'M10', quantity: 0.5 },
      { productId: 'T13', quantity: 0.5 },
    ],
    merchandisedGoods: ['F5', 'F13', 'F14', 'F15', 'F16', 'F17', 'M17'],
    qualityWeights: { input: 0.45, machinery: 0.15, labor: 0.15, nodeFit: 0.25 },
  },

  C4: {
    id: 'C4',
    name: 'Apparel & Home Dept. Store',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Commercial Storefront (R8)',
    unitLabel: 'store-batch',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 24_000_000,
    referenceUnitPriceCents: 1_650_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.70, // High prestige sensitivity when carrying M19/M20
    inputs: [
      { productId: 'E3', quantity: 5.0 },
      { productId: 'M14', quantity: 0.5 },
      { productId: 'T13', quantity: 0.5 },
    ],
    merchandisedGoods: ['M17', 'M18', 'M19', 'M20', 'M21'],
    qualityWeights: { input: 0.45, machinery: 0.15, labor: 0.20, nodeFit: 0.20 },
  },

  C5: {
    id: 'C5',
    name: 'Electronics & Appliance Store',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Commercial Storefront (R8)',
    unitLabel: 'store-batch',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 26_000_000,
    referenceUnitPriceCents: 1_850_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.75, // Favors Apple-style Flagship showrooms
    inputs: [
      { productId: 'E3', quantity: 5.0 },
      { productId: 'T13', quantity: 0.5 },
    ],
    merchandisedGoods: ['M22', 'T7', 'T8', 'T9'],
    qualityWeights: { input: 0.50, machinery: 0.15, labor: 0.20, nodeFit: 0.15 },
  },

  C6: {
    id: 'C6',
    name: 'Auto Dealership',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Dealership Showroom (R8)',
    unitLabel: 'lot-batch',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: false,
    baseStudyTicks: 8,
    baseFacilityCapexCents: 36_000_000,
    referenceUnitPriceCents: 4_800_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.75,
    inputs: [
      { productId: 'E3', quantity: 5.0 },
      { productId: 'T13', quantity: 1.0 },
      { productId: 'C1', quantity: 0.5 },
    ],
    merchandisedGoods: ['M23', 'M24', 'M25'],
    qualityWeights: { input: 0.50, machinery: 0.15, labor: 0.20, nodeFit: 0.15 },
  },

  C7: {
    id: 'C7',
    name: 'E-Commerce Fulfillment Hub',
    domain: 'MEDIA_CREATIVE_RETAIL',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Industrial/Warehouse (R9)',
    unitLabel: 'fulfillment-blk',
    batchOutputUnits: 1,
    qualityModel: 'LOCATION_RETAIL_SHELL',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 20,
    baseFacilityCapexCents: 48_000_000,
    referenceUnitPriceCents: 5_900_000,
    maintenanceOemId: 'M26',
    prestigeSensitivity: 0.30,
    inputs: [
      { productId: 'T11', quantity: 6.0 },
      { productId: 'T13', quantity: 2.0 },
      { productId: 'M10', quantity: 3.0 },
      { productId: 'M28', quantity: 2.0 },
      { productId: 'E3', quantity: 5.0 },
    ],
    merchandisedGoods: ['F15', 'F16', 'M17', 'M18', 'M19', 'M20', 'T7', 'T8'],
    qualityWeights: { input: 0.45, machinery: 0.25, labor: 0.15, nodeFit: 0.15 },
  },

  // ============================================================================
  // DOMAIN 7: FINANCIAL SERVICES (5 Items — Skill: FINANCIAL_SERVICES)
  // ============================================================================
  K1: {
    id: 'K1',
    name: 'Accounting, Audit & Tax Advisory',
    domain: 'FINANCIAL_SERVICES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Advisory & Audit Office (R8)',
    unitLabel: '10 retainers',
    batchOutputUnits: 1,
    qualityModel: 'STANDARD_PROCESSING',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: true,
    garageEligible: true,
    baseStudyTicks: 6,
    baseFacilityCapexCents: 11_000_000,
    referenceUnitPriceCents: 2_600_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.50,
    inputs: [
      { productId: 'T13', quantity: 1.0 },
      { productId: 'M14', quantity: 1.0 },
      { productId: 'E3', quantity: 1.5 },
      { productId: 'T9', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { input: 0.20, machinery: 0.20, labor: 0.60 },
  },

  K2: {
    id: 'K2',
    name: 'Private Credit & Direct Lending LLC',
    domain: 'FINANCIAL_SERVICES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Credit Underwriting Desk (R8)',
    unitLabel: 'loan-book blk',
    batchOutputUnits: 1,
    qualityModel: 'FINANCIAL_SOLVENCY',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 20,
    baseFacilityCapexCents: 45_000_000,
    referenceUnitPriceCents: 5_500_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.60,
    inputs: [
      { productId: 'T13', quantity: 2.0 },
      { productId: 'K1', quantity: 0.5 },
      { productId: 'M14', quantity: 0.5 },
      { productId: 'E3', quantity: 2.0 },
      { productId: 'T9', quantity: 0.03, isEquipmentWear: true },
    ],
    qualityWeights: { capitalOrAlignment: 0.40, labor: 0.40, machinery: 0.20 },
  },

  K3: {
    id: 'K3',
    name: 'Chartered Commercial Bank',
    domain: 'FINANCIAL_SERVICES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Chartered Bank HQ & Branches (R8)',
    unitLabel: 'banking-charter',
    batchOutputUnits: 1,
    qualityModel: 'FINANCIAL_SOLVENCY',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 140_000_000,
    referenceUnitPriceCents: 9_800_000,
    maintenanceOemId: 'T10',
    prestigeSensitivity: 0.75,
    inputs: [
      { productId: 'T11', quantity: 6.0 },
      { productId: 'T13', quantity: 3.0 },
      { productId: 'K1', quantity: 1.0 },
      { productId: 'M14', quantity: 1.0 },
      { productId: 'E3', quantity: 5.0 },
      { productId: 'T9', quantity: 0.05, isEquipmentWear: true },
    ],
    qualityWeights: { capitalOrAlignment: 0.45, labor: 0.35, machinery: 0.20 },
  },

  K4: {
    id: 'K4',
    name: 'Public REIT Charter',
    domain: 'FINANCIAL_SERVICES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'REIT Institutional Trust HQ (R8)',
    unitLabel: 'reit-trust',
    batchOutputUnits: 1,
    qualityModel: 'FINANCIAL_SOLVENCY',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 36,
    baseFacilityCapexCents: 125_000_000,
    referenceUnitPriceCents: 8_900_000,
    maintenanceOemId: 'T9',
    prestigeSensitivity: 0.70,
    inputs: [
      { productId: 'R11', quantity: 2.0 },
      { productId: 'K1', quantity: 1.0 },
      { productId: 'T13', quantity: 2.0 },
      { productId: 'E3', quantity: 3.0 },
      { productId: 'T9', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { capitalOrAlignment: 0.40, input: 0.30, labor: 0.30 },
  },

  K5: {
    id: 'K5',
    name: 'Index & Sector ETF Sponsor',
    domain: 'FINANCIAL_SERVICES',
    tier: 'TIER_E_RETAIL_FINANCE',
    facilityName: 'Asset Management & ETF Desk (R8)',
    unitLabel: 'fund-vehicle',
    batchOutputUnits: 1,
    qualityModel: 'FINANCIAL_SOLVENCY',
    storable: false,
    freightWeightPer100: 0,
    isStarterRoot: false,
    garageEligible: false,
    baseStudyTicks: 28,
    baseFacilityCapexCents: 95_000_000,
    referenceUnitPriceCents: 7_200_000,
    maintenanceOemId: 'T10',
    prestigeSensitivity: 0.65,
    inputs: [
      { productId: 'T11', quantity: 4.0 },
      { productId: 'T13', quantity: 2.0 },
      { productId: 'K1', quantity: 1.0 },
      { productId: 'E3', quantity: 3.0 },
      { productId: 'T9', quantity: 0.04, isEquipmentWear: true },
    ],
    qualityWeights: { capitalOrAlignment: 0.40, labor: 0.40, machinery: 0.20 },
  },
};

export const ALL_PRODUCT_IDS = Object.keys(RECIPES) as ProductId[];
/** Whether the building of this recipe is a lab. It researches a product of its company's choice and makes nothing to stock, offer or sell. */
export const isLab = (id: ProductId): boolean => RECIPES[id].qualityModel === 'RND_BLUEPRINT_IP';

// ============================================================================
// RELATIONAL ADJACENCY & TWO-AXIS STUDY HELPERS (N-1 / N+1 & Cross-Bridges)
// ============================================================================

export interface RecipeAdjacency {
  /** Immediate upstream inputs (N-1) consumed or merchandised by this node */
  upstreamIds: ProductId[];
  /** Immediate downstream nodes (N+1) that consume or merchandise this node */
  downstreamIds: ProductId[];
  /** Subset of upstream/downstream neighbors that cross into a different IndustryDomain */
  crossDomainBridges: Array<{
    targetId: ProductId;
    direction: 'UPSTREAM_N_MINUS_1' | 'DOWNSTREAM_N_PLUS_1';
    fromDomain: IndustryDomain;
    toDomain: IndustryDomain;
  }>;
}

/**
 * Computes the complete bidirectional N-1 / N+1 relational graph across all 97 items,
 * including substitute inputs and retail merchandising links.
 */
export function buildAdjacencyGraph(): Record<ProductId, RecipeAdjacency> {
  const upstreamMap = new Map<ProductId, Set<ProductId>>();
  const downstreamMap = new Map<ProductId, Set<ProductId>>();

  for (const id of ALL_PRODUCT_IDS) {
    upstreamMap.set(id, new Set());
    downstreamMap.set(id, new Set());
  }

  for (const recipe of Object.values(RECIPES)) {
    const referencedInputs = new Set<ProductId>();

    for (const inp of recipe.inputs) {
      referencedInputs.add(inp.productId);
      if (inp.substitute) {
        referencedInputs.add(inp.substitute.productId);
      }
    }
    if (recipe.merchandisedGoods) {
      for (const goodId of recipe.merchandisedGoods) {
        referencedInputs.add(goodId);
      }
    }

    for (const upId of referencedInputs) {
      if (upId === recipe.id) continue;
      upstreamMap.get(recipe.id)!.add(upId);
      downstreamMap.get(upId)!.add(recipe.id);
    }
  }

  const result = {} as Record<ProductId, RecipeAdjacency>;

  for (const id of ALL_PRODUCT_IDS) {
    const recipe = RECIPES[id];
    const upstreamIds = Array.from(upstreamMap.get(id)!);
    const downstreamIds = Array.from(downstreamMap.get(id)!);
    const crossDomainBridges: RecipeAdjacency['crossDomainBridges'] = [];

    for (const upId of upstreamIds) {
      if (RECIPES[upId].domain !== recipe.domain) {
        crossDomainBridges.push({
          targetId: upId,
          direction: 'UPSTREAM_N_MINUS_1',
          fromDomain: recipe.domain,
          toDomain: RECIPES[upId].domain,
        });
      }
    }

    for (const downId of downstreamIds) {
      if (RECIPES[downId].domain !== recipe.domain) {
        crossDomainBridges.push({
          targetId: downId,
          direction: 'DOWNSTREAM_N_PLUS_1',
          fromDomain: recipe.domain,
          toDomain: RECIPES[downId].domain,
        });
      }
    }

    result[id] = { upstreamIds, downstreamIds, crossDomainBridges };
  }

  return result;
}

export const RECIPE_ADJACENCY_GRAPH = buildAdjacencyGraph();

/**
 * Returns all recipes currently visible for Process Study based on:
 * - Day-1 starter roots (`isStarterRoot === true`)
 * - Recipes already unlocked (via Process Study or Bachelor's Degrees)
 * - Immediate N-1 and N+1 neighbors of steps actively operated or worked as a Specialist
 */
export function getVisibleStudyTargets(
  unlockedIds: Iterable<ProductId>,
  activeOperatedOrWorkedIds: Iterable<ProductId>
): ProductId[] {
  const unlockedSet = new Set(unlockedIds);
  const visible = new Set<ProductId>();

  for (const recipe of Object.values(RECIPES)) {
    if (recipe.isStarterRoot && !unlockedSet.has(recipe.id)) {
      visible.add(recipe.id);
    }
  }

  for (const activeId of activeOperatedOrWorkedIds) {
    const adj = RECIPE_ADJACENCY_GRAPH[activeId];
    if (!adj) continue;
    for (const upId of adj.upstreamIds) {
      if (!unlockedSet.has(upId)) visible.add(upId);
    }
    for (const downId of adj.downstreamIds) {
      if (!unlockedSet.has(downId)) visible.add(downId);
    }
  }

  return Array.from(visible);
}

/**
 * Calculates Process Study tuition cost in integer cents from live Realm Sector Profit Rank.
 * StudyCost(r) = C_base * (1 + mu * (P_rank(r) ^ alpha))
 */
export function calculateProcessStudyCostCents(
  productId: ProductId,
  profitPercentileRank: number, // clamped [0.0, 1.0]
  baseStudyCostCents = 2_500_000, // $25,000 baseline
  mu = 6.0,
  alpha = 1.5
): number {
  const clampedRank = Math.max(0, Math.min(1, profitPercentileRank));
  const complexityTierFactor = Math.max(1, RECIPES[productId].baseStudyTicks / 8);
  const rawCents =
    baseStudyCostCents *
    complexityTierFactor *
    (1 + mu * Math.pow(clampedRank, alpha));
  return Math.round(rawCents);
}

/**
 * Validates at boot/test time that all 97 items have normalized quality weights summing to 1.00
 * (except E3 Grid Power, which is pure qualityless capacity).
 */
export function validateRecipeCatalog(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (ALL_PRODUCT_IDS.length !== 97) {
    errors.push(`Expected 97 recipes, found ${ALL_PRODUCT_IDS.length}`);
  }

  for (const recipe of Object.values(RECIPES)) {
    const weights = Object.values(recipe.qualityWeights).filter(
      (v): v is number => typeof v === 'number'
    );
    const sum = weights.reduce((acc, w) => acc + w, 0);

    if (recipe.qualityModel === 'QUALITYLESS_CAPACITY') {
      if (sum !== 0) {
        errors.push(`${recipe.id} is QUALITYLESS_CAPACITY but has weight sum ${sum}`);
      }
    } else if (Math.abs(sum - 1.0) > 1e-6) {
      errors.push(`${recipe.id} quality weights sum to ${sum.toFixed(4)} instead of 1.00`);
    }

    if (recipe.qualityModel === 'AGRICULTURE_SOIL') {
      if (!recipe.agriculture || recipe.agriculture.suitableClimates.length < 2) {
        errors.push(`${recipe.id} must define >= 2 suitable climates`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}