/**
 * The six executives: what a level costs and what it brings. Everything about them that can be tuned is here.
 * Level 0 is the clerk every company has for nothing, and leaves the game as it is without executives.
 */
export type ExecRole = 'COO' | 'CHRO' | 'CPO' | 'CMO' | 'CFO' | 'CTO';
export const EXEC_ROLES: readonly ExecRole[] = ['COO', 'CHRO', 'CPO', 'CMO', 'CFO', 'CTO'];

/** What an executive improves, apart from the Complexity cap. */
export type ExecEffect =
  | 'machineWear' | 'soilWear' | 'searchCost' | 'crewSkill' | 'freight' | 'advertising' | 'customerGrowth' | 'storePrestige'
  | 'borrowSpread' | 'buyback' | 'shareDiscount' | 'buyoutPremium' | 'labResearch' | 'labCoverage';

export const EXEC = {
  titles: {
    COO: 'Chief Operating Officer', CHRO: 'Chief Human Resources Officer', CPO: 'Chief Procurement Officer',
    CMO: 'Chief Marketing Officer', CFO: 'Chief Financial Officer', CTO: 'Chief Technology Officer',
  } as Record<ExecRole, string>,
  /** Weeks between two raises of one seat: a real day. The seats do not wait for one another. */
  raiseEvery: 4,
  /** The fee for level 1, in cents, and how many times as much each further level costs. */
  feeBase: 40_000_00,
  feeGrowth: 1.3,
  /** Weekly pay at level 1: a share of the company's weekly wages, but never less than the floor (cents). Each further level earns this many times as much. */
  salaryShare: 0.0025,
  salaryFloor: 50_00,
  salaryGrowth: 1.35,
  /** Weeks of the pay given up that are owed when a level or a whole seat goes. */
  severanceWeeks: 12,
  /** The part of a founder's reach that each of these three adds to: at most `liftMax`, with the share `liftKeep` of what is missing left over by every level. */
  lifts: { COO: 'footprint', CHRO: 'workforce', CPO: 'vertical' } as Partial<Record<ExecRole, 'workforce' | 'footprint' | 'vertical'>>,
  liftMax: 1,
  liftKeep: 0.9,
  /** The most each effect can come to, and the share of what is missing that every level leaves over. */
  effectKeep: 0.8,
  effects: {
    COO: { machineWear: 0.15, soilWear: 0.15, searchCost: 0.25 },
    CHRO: { crewSkill: 0.03 },
    CPO: { freight: 0.12 },
    CMO: { advertising: 0.2, customerGrowth: 0.25, storePrestige: 0.5 },
    CFO: { borrowSpread: 0.2, buyback: 0.15, shareDiscount: 0.3, buyoutPremium: 1 },
    CTO: { labResearch: 0.3, labCoverage: 0.3 },
  } as Record<ExecRole, Partial<Record<ExecEffect, number>>>,
  /** How far the two finance chiefs move the premium for control, and the least and the most of it that can be left, as a part of the ordinary one. */
  premiumPull: 0.5,
  premiumLeast: 0.5,
  premiumMost: 1.5,
};
