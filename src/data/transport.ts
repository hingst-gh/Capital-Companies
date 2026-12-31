/**
 * Tuning for freight carriers and routes. Every number here is a stand-in to be balanced by playtests.
 * Carriers are companies that run Logistics Depots (M28). Goods moving between cities pay freight, and that
 * money goes to the carriers that hauled it. What they cannot carry rides with the public carrier.
 */
import type { DistrictId } from './cities.ts';

export type LaneMode = 'sea' | 'air';
/** Where a lane starts and ends: sea lanes at ports, air lanes at airports. */
export type TerminalKind = 'port' | 'airport';
export const TERMINAL_OF: Record<LaneMode, TerminalKind> = { sea: 'port', air: 'airport' };

export interface TerminalTuning {
  /** Room of the city's own terminal: this many cents of handling fees a week, at the base rate, for each working person... */
  publicPerPersonCents: number;
  /** ...but never less than this. */
  publicMinCents: number;
  /** The district a company's terminal stands in, and the land units each level takes. */
  district: DistrictId;
  landPerLevel: number;
  /** What one level costs to build without its land, in cents. */
  worksCents: number;
  /** Handling one level can do a week with a full crew, in cents of fees at the base rate. */
  capacityCents: number;
  /** General Employees one level needs. */
  crewPerLevel: number;
  /** Share of its fees that goes on upkeep. */
  upkeepShare: number;
}

export interface LaneTuning {
  /** Cost per km against the land rate (1 = the same as a truck). */
  perKm: number;
  /**
   * Loading and unloading at both ends together, as km of land haul. Makes short lanes pointless. This part of the price
   * goes to the terminals, half at each end, not to the lane.
   */
  terminalKm: number;
  /** What one level of a lane costs to open, in cents. Ports and airfields are not part of it. */
  capexCents: number;
  /** Freight one level can carry a week, in cents of lane fees (handling left out) at the base rate. */
  capacityCents: number;
  /** Share of a lane's fees that goes on running it (crews and fuel; terminals are paid by the shipper). */
  runningShare: number;
}

export const TRANSPORT = {
  /**
   * Freight, in cents at the base rate, that one unit of Freight Capacity (M28) hauls. Set a little above what computer-run
   * carriers ask for a unit, so that freight costs slightly less than the old flat fee once they carry most of it.
   */
  unitBaseCents: 500_000,
  /** The public carrier always has room and charges this much over the base rate. */
  publicPremium: 1.05,
  /** The freight price level never falls below this share of the base rate. */
  indexFloor: 0.6,
  /** How far the published freight price moves each week toward what carriers really charged. */
  indexBlend: 0.25,
  /** Carriers plan for last week's freight plus this much room. */
  demandHeadroom: 1.1,
  /** A city is on the coast when it lies within this share of the map's width from an edge. */
  coastShare: 0.25,
  /** Computer-run carriers add depots until private carriers haul this share of land freight. */
  aiCoverage: 0.7,
  /** Share of the uncovered freight a computer-run carrier adds capacity for each month. */
  aiGapStep: 0.25,
  /** Share of a corridor's unmet lane traffic a computer-run carrier adds capacity for each quarter. */
  aiLaneStep: 0.25,
  /** Weeks over which a lane's cost is written off. */
  laneLifeTicks: 480,
  laneMaxLevel: 500,
  /** Share of a lane's remaining book value recovered when it is closed. */
  laneRecovery: 0.5,
  lanes: {
    // Sea is cheap per km for everything, with heavy port handling: it wins on long hauls and for bulk.
    sea: { perKm: 0.45, terminalKm: 60, capexCents: 18_500_000, capacityCents: 300_000, runningShare: 0.6 },
    // Air charges by size alone (no bulk rate), with light handling: it wins for small goods over middle distances.
    air: { perKm: 0.6, terminalKm: 30, capexCents: 18_500_000, capacityCents: 300_000, runningShare: 0.6 },
  } as Record<LaneMode, LaneTuning>,
  /**
   * Every coastal city runs a port and every city an airfield, which take what company terminals have no room for; their
   * fees leave the realm. A level of a company terminal earns about 10% a year after tax at 90% use, at the usual price of
   * freight (0.9 of the base rate) and land. It takes little land, so that a busy port can grow to a hundred levels before
   * its district gets dear.
   */
  terminals: {
    port: { publicPerPersonCents: 60, publicMinCents: 2_000_000, district: 'harbor', landPerLevel: 3, worksCents: 21_000_000, capacityCents: 250_000, crewPerLevel: 1, upkeepShare: 0.15 },
    airport: { publicPerPersonCents: 30, publicMinCents: 1_200_000, district: 'airfield', landPerLevel: 7.5, worksCents: 21_000_000, capacityCents: 250_000, crewPerLevel: 1, upkeepShare: 0.15 },
  } as Record<TerminalKind, TerminalTuning>,
  /** Computer-run carriers build terminals until companies handle this share of what passes through a port or airfield... */
  aiTerminalCoverage: 0.85,
  /** ...adding this share of what is missing each quarter, and only where a level should return at least this much a year after tax. */
  aiTerminalStep: 0.25,
  /** They build for lanes that will have grown by this share of what they lack by the time the next quarter's are open. */
  aiTerminalLead: 0.45,
  aiTerminalReturn: 0.04,
  /** A save from before terminals keeps this much times the handling its lanes were doing, if that is more. */
  publicKeepRoom: 1.1,
};
