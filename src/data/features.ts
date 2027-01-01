/**
 * Building upgrades: features a building can add in a limited number of slots. Expansion (the building's level) has
 * no ceiling; upgrades do. An upgrade is the size of its building: it costs a share of the shell at the building's
 * level, and each later expansion costs that share more.
 */
import type { ProductId } from './recipes.ts';
import { buildingTypeOf } from './shells.ts';
import type { BuildingTypeId } from './shells.ts';

export type FeatureId = 'shipHome' | 'machineRoom' | 'signage' | 'controlStation' | 'computerization' | 'aiIntegration' | 'specialMenu' | 'dedicatedLine';

export interface FeatureDef {
  name: string;
  /** What the player gets, in one line. */
  blurb: string;
  /** Cost as a share of the building's shell cost at its level. */
  costShare: number;
  /** Another share for some building types, where the same one would pay back much sooner or later. Read it with `costShareOf`. */
  costShareByType?: Partial<Record<BuildingTypeId, number>>;
  /** Which buildings can add it. `choices`: those that could change to another specialization, so that there is something to give up. */
  fits: 'consumerGoods' | 'machines' | 'stores' | 'makers' | 'noComputers' | 'computers' | 'restaurants' | 'choices';
}

export const FEATURES: Record<FeatureId, FeatureDef> = {
  shipHome: { name: 'Ship to home', blurb: 'Sell what this building makes straight to households, by parcel.', costShare: 0.08, fits: 'consumerGoods' },
  machineRoom: { name: 'Extra machine room', blurb: 'Room for twice as many machines, for bigger crews or more basic machines.', costShare: 0.1, fits: 'machines' },
  signage: { name: 'Signage', blurb: 'More shoppers walk into this store.', costShare: 0.25, fits: 'stores' },
  controlStation: { name: 'Control station', blurb: 'Each automation level saves 20% of the work hours instead of 15%.', costShare: 0.1, fits: 'makers' },
  computerization: { name: 'Computerization', blurb: 'Office work moves onto rented software: it rents software seats and draws power for each Employee, for half the admin overhead on this crew and far fewer office supplies.', costShare: 0.06, fits: 'noComputers' },
  aiIntegration: { name: 'AI integration', blurb: 'Rented software does up to 30% of the crew\'s work hours, eight seats for each Employee it stands in for.', costShare: 0.1, fits: 'computers' },
  specialMenu: { name: 'Special menu', blurb: 'A richer menu: 6% more ingredients for a better meal that sells for more.', costShare: 0.06, fits: 'restaurants' },
  dedicatedLine: { name: 'Dedicated line', blurb: 'A line set up for one specialization: 5% fewer work hours. The building cannot change specialization while it is in.', costShare: 0.08, fits: 'choices',
    // What it saves is wages, which are a large part of a shop's costs and a small part of a farm's. So it earns its cost back in 4 to 5 years in all of them.
    costShareByType: { cropFarm: 0.05, store: 0.18, foodService: 0.18, warehouse: 0.18, office: 0.18 } },
};
/** What an upgrade costs a building that makes this product, as a share of its shell, and what it adds to each later expansion. */
export const costShareOf = (id: FeatureId, recipe: ProductId): number => FEATURES[id].costShareByType?.[buildingTypeOf(recipe)] ?? FEATURES[id].costShare;
/** Buildings that serve meals. */
export const RESTAURANTS: readonly string[] = ['F18', 'F19'];
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];

export const FEATURE_RULES = {
  /** Weeks to put an upgrade in, or to take one out. It does nothing meanwhile; the building keeps running. */
  buildTicks: 4,
  /** Upgrade slots at level 1, one more for every this many levels above it, and the most a building can ever hold. */
  slotsBase: 1,
  levelsPerSlot: 2,
  slotsMax: 4,
  /** Complexity load each installed upgrade adds to its building. Computerization adds none: it is there to take office work away. */
  cuEach: 0.5,
  /** Machines a building has room for without the extra room, as a multiple of its normal set. With it: K.machineMaxMultiple. */
  machineBaseMultiple: 1.5,
  /** Share more foot traffic a store with signage draws. */
  signageLift: 0.05,
  /** Points more of the work hours each automation level saves with a control station. */
  controlStationCut: 0.05,
  /** Computerization: software seats per Employee, the power they draw, the share of office supplies still needed, the share of this crew's admin overhead it removes. */
  computerSeats: 0.1,
  /** Units of grid power the computers use per Employee each week. */
  computerPowerPerEmployee: 0.3,
  computerSupplies: 0.3,
  computerAdminCut: 0.5,
  /** AI integration: the most of a crew's hours software can do, and seats rented for each Employee stood in for. */
  aiShare: 0.3,
  aiSeatsPerEmployee: 8,
  /** Special menu: how much more of every ingredient, and the quality points it adds to the meal. */
  menuInputs: 1.06,
  menuQuality: 10,
  /** Dedicated line: the share of its work hours a building still needs, on top of what its automation saves. */
  dedicatedHours: 0.95,
};
