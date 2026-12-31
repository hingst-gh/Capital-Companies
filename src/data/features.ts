/**
 * Building upgrades: features a building can add in a limited number of slots. Expansion (the building's level) has
 * no ceiling; upgrades do. An upgrade is the size of its building: it costs a share of the shell at the building's
 * level, and each later expansion costs that share more.
 */
export type FeatureId = 'shipHome' | 'machineRoom' | 'signage';

export interface FeatureDef {
  name: string;
  /** What the player gets, in one line. */
  blurb: string;
  /** Cost as a share of the building's shell cost at its level. */
  costShare: number;
  /** Which buildings can add it. */
  fits: 'consumerGoods' | 'machines' | 'stores';
}

export const FEATURES: Record<FeatureId, FeatureDef> = {
  shipHome: { name: 'Ship to home', blurb: 'Sell what this building makes straight to households, by parcel.', costShare: 0.08, fits: 'consumerGoods' },
  machineRoom: { name: 'Extra machine room', blurb: 'Room for twice as many machines, for bigger crews or more basic machines.', costShare: 0.1, fits: 'machines' },
  signage: { name: 'Signage', blurb: 'More shoppers walk into this store.', costShare: 0.1, fits: 'stores' },
};
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];

export const FEATURE_RULES = {
  /** Weeks to put an upgrade in, or to take one out. It does nothing meanwhile; the building keeps running. */
  buildTicks: 4,
  /** Upgrade slots at level 1, one more for every this many levels above it, and the most a building can ever hold. */
  slotsBase: 1,
  levelsPerSlot: 2,
  slotsMax: 4,
  /** Complexity load each installed upgrade adds to its building. */
  cuEach: 0.5,
  /** Machines a building has room for without the extra room, as a multiple of its normal set. With it: K.machineMaxMultiple. */
  machineBaseMultiple: 1.5,
  /** Share more foot traffic a store with signage draws. */
  signageLift: 0.25,
};
