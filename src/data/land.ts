/**
 * Land and city districts. Every city is split into districts, each with a limited area and one price per land unit that
 * rises with how much of it is in use. A building takes a fixed footprint of land per level. The land part of the catalog
 * price is taken out of the building's own price here, so at the usual land price a building costs what it always did.
 * Money is integer cents.
 */
import { RECIPES } from './recipes.ts';
import type { ProductId } from './recipes.ts';
import type { CityKind, DistrictId } from './cities.ts';
import { buildCostCents, tierOf } from './balance.ts';

export type LandGroup = 'farm' | 'mine' | 'utility' | 'factory' | 'depot' | 'yard' | 'shop' | 'office';

export interface GroupRule {
  /** Part of the catalog build cost that is land at the usual price. */
  share: number;
  home: DistrictId;
  /** Other districts it can stand in at no extra cost. */
  suits: DistrictId[];
  /** Extra shell cost anywhere else (0.25 = 25% more). It is never refused. */
  misfit: number;
}
export interface DistrictRule {
  /** Price per unit in cents at typical use. */
  ref: number;
  /** Units of area: a fixed part and a part per person living there when the realm opened. */
  flat: number;
  perPerson: number;
  /** Area by kind of city. */
  kinds: Record<CityKind, number>;
  /** How many shoppers pass a shop here, against a commercial street. */
  traffic: number;
  /** The location part of quality for buildings that depend on where they stand. */
  siteFit: number;
}

export const LAND = {
  /** Whether land can be bought and rented. At least one has to be on. */
  allowBuy: true,
  allowRent: true,
  /** Each further unit costs more, the larger the part of the district a company already holds. */
  ownShareSurcharge: true,
  /** Land with no building on it is taxed, and goes back to the city after a year. */
  useIt: true,

  groups: {
    farm: { share: 0.4, home: 'outskirts', suits: [], misfit: 0.5 },
    mine: { share: 0.1, home: 'outskirts', suits: [], misfit: 0.5 },
    utility: { share: 0.08, home: 'industrial', suits: ['outskirts'], misfit: 0.25 },
    factory: { share: 0.1, home: 'industrial', suits: [], misfit: 0.25 },
    depot: { share: 0.2, home: 'industrial', suits: ['airfield', 'harbor'], misfit: 0.1 },
    yard: { share: 0.15, home: 'industrial', suits: ['commercial'], misfit: 0.1 },
    shop: { share: 0.2, home: 'commercial', suits: ['downtown'], misfit: 0.1 },
    office: { share: 0.15, home: 'downtown', suits: ['commercial'], misfit: 0.1 },
  } as Record<LandGroup, GroupRule>,
  /** Buildings the general rule would put in the wrong group. */
  groupOverride: { C7: 'depot', M28: 'depot', T12: 'office', M29: 'yard', R10: 'yard' } as Partial<Record<ProductId, LandGroup>>,

  districts: {
    downtown: { ref: 20_000_00, flat: 0, perPerson: 0.035, kinds: { service: 0.75, industrial: 0.9, farm: 1.7 }, traffic: 1.08, siteFit: 0.65 },
    commercial: { ref: 8_000_00, flat: 0, perPerson: 0.13, kinds: { service: 1, industrial: 1, farm: 1 }, traffic: 1, siteFit: 0.65 },
    industrial: { ref: 2_500_00, flat: 0, perPerson: 3.6, kinds: { service: 0.8, industrial: 1.4, farm: 1.2 }, traffic: 0.88, siteFit: 0.65 },
    outskirts: { ref: 500_00, flat: 0, perPerson: 12, kinds: { service: 0.5, industrial: 1, farm: 4 }, traffic: 0.8, siteFit: 0.5 },
    harbor: { ref: 5_000_00, flat: 400, perPerson: 0.003, kinds: { service: 1, industrial: 1, farm: 1 }, traffic: 0.9, siteFit: 0.65 },
    airfield: { ref: 2_000_00, flat: 400, perPerson: 0.003, kinds: { service: 1, industrial: 1, farm: 1 }, traffic: 0.9, siteFit: 0.65 },
  } as Record<DistrictId, DistrictRule>,
  /** The smallest a district can be, in units, and how far its area and base price may sit from typical in a given city. */
  minArea: 200,
  areaSpread: 0.2,
  priceSpread: 0.1,

  /** Price factor at a share in use U: 1 + a x U^g. Gentle, then steep, never a wall. */
  a: 1.5,
  g: 2,
  /** The use at which a district costs its `ref` price. */
  typicalUse: 0.6,
  /** Share of every district already taken by housing, government and other employers. */
  cityUse: 0.3,
  /** How much of the way to its target the price moves in a week. */
  smooth: 0.1,
  /** Holding a share h of a district adds b x h to what the next unit costs. */
  b: 2,
  /** A year's rent as a share of the land's price, and the most it may rise in a week. */
  rentYield: 0.1,
  rentRiseCap: 0.005,
  /** Lost on every sale of land. */
  sellFee: 0.05,
  /** Weekly tax on idle land as a share of its market value, or of the price paid to another company for it when that is higher; the weeks until the city takes it back, and what it then pays. */
  holdingTax: 0.002,
  idleWeeks: 48,
  idleRefund: 0.7,
  /** Harvest of a crop in a climate that does not suit it, for the same cost. */
  climatePenalty: 0.5,

  /** The first plot of a survey round costs this share of the building's catalog price, and each further one this much of the first more than the one before. */
  surveyCostShare: 0.1,
  surveyStepUp: 0.25,
  surveyWeeks: 4,
  /** Sold within this many weeks, a building put up on unsurveyed ground loses the price of one search, so building to look is never the cheaper survey. */
  unsurveyedWeeks: 48,
  /** How many plots every founder can have searched in one round, and the most any founder's limit can be raised to. */
  surveyPlots: 3,
  surveyMaxPlots: 5,
  /** Weeks a find that was passed on stays on the public list: a quarter, long enough to be seen and short enough not to pile up. */
  listWeeks: 12,
  /** Size of the average find while the realm digs what it needs, in average deposits (K.reserveYears of digging); any mineral can be given its own. */
  findAverage: 1,
  findAverageOf: {} as Partial<Record<ProductId, number>>,
  /** The average find never falls under this share of normal: every mineral can always be mined, at up to twice the usual search cost. */
  findLow: 0.5,
  /** The worst grade there is, the average in normal times (halfway to perfect, as it always was) and the lowest the average can fall to. */
  gradeWorst: 0.3,
  gradeAverage: 0.65,
  gradeLow: 0.5,
  /** Weeks over which digging and searching are remembered: a year and a half, so a rush is felt and then forgotten. */
  findPeriod: 72,
  /** One search weighs on the realm like this many weeks of a mine's digging, so searching over and over spoils the odds. */
  searchWeeks: 24,
  /** One search in fifty turns up a very big deposit in normal times, between these sizes. They count toward the average. */
  bigFindOdds: 0.02,
  bigFind: [2, 4] as [number, number],

  /** People leave a city once its jobless share is this far above the realm's, whatever it was before. */
  moveGap: 0.08,
  /** Part of the people out of work beyond a city's usual share who leave in a week: half of a loss works through in about a year and a half. */
  moveSpeed: 0.02,
  /** A jobless share this close to the usual one moves nobody, so weekly noise does not. */
  moveSlack: 0.005,
  /** The most that leave a city in a week and that a city takes in, as shares of its people. */
  moveRate: 0.004,
  moveInCap: 0.002,
  /** Moving away never takes a city under this share of its opening size. Only there so that no city reaches zero; jobs decide the rest. */
  moveFloor: 0.1,
  /** The smallest piece of land, in units. */
  minUnits: 0.1,
};

export const DISTRICT_IDS = Object.keys(LAND.districts) as DistrictId[];

/** Units are kept to two decimals. */
export function roundUnits(n: number): number { return Math.round(n * 100) / 100; }

/** Which kind of land user a building is. */
export function groupOf(id: ProductId): LandGroup {
  const fixed = LAND.groupOverride[id];
  if (fixed) return fixed;
  const def = RECIPES[id], tier = tierOf(def);
  if (def.qualityModel === 'DEPLETING_EXTRACTION') return 'mine';
  if (tier === 'B') return 'farm';
  if (tier === 'A') return 'utility';
  if (tier === 'C') return 'factory';
  if (tier === 'D') return def.domain === 'REAL_ESTATE_CONSTRUCTION' ? 'yard' : 'factory';
  return def.qualityModel === 'LOCATION_RETAIL_SHELL' ? 'shop' : 'office';
}
export function homeDistrict(id: ProductId): DistrictId { return LAND.groups[groupOf(id)].home; }
/** The districts a building can stand in at no extra cost, its home first. */
export function suitedDistricts(id: ProductId): DistrictId[] { const g = LAND.groups[groupOf(id)]; return [g.home, ...g.suits]; }
/** What a building's shell costs in a district, as a multiple of its cost at home. */
export function misfitFactor(id: ProductId, district?: DistrictId): number {
  return !district || suitedDistricts(id).includes(district) ? 1 : 1 + LAND.groups[groupOf(id)].misfit;
}
/** The land part of one level's catalog price, in cents. It is the same for every level. */
export function landRef(id: ProductId): number {
  return Math.round(LAND.groups[groupOf(id)].share * buildCostCents(id));
}
/** Land units one level of a building needs. */
export function footprint(id: ProductId): number {
  return Math.max(LAND.minUnits, roundUnits(landRef(id) / LAND.districts[homeDistrict(id)].ref));
}
/** Land units a building of a level needs. */
export function landUnits(id: ProductId, level: number): number { return roundUnits(footprint(id) * level); }
/** Price factor at a share of a district in use. */
export function useFactor(use: number): number { return 1 + LAND.a * Math.pow(Math.max(0, use), LAND.g); }
