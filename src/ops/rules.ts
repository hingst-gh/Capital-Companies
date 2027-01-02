/**
 * Every threshold the goal checks and exploit detectors use, as one plain object that survives JSON.
 *
 * THIS REPOSITORY IS PUBLIC. The defaults below are deliberately loose placeholders for tests, not the values the live
 * game runs on: those are loaded by the server from a private setting and passed to `loadRules`. Do not commit them.
 * Shares are fractions, money is cents, times are ticks unless the name says otherwise.
 */
export const DEFAULT_RULES = {
  // --- goals ---
  /** Buildings younger than this are still settling in and are not measured. */
  minBuildingAge: 96,
  /** Points either side of the target return, and the share of recipes that may sit more than twice that away. */
  returnTolerance: 0.02,
  returnOutlierShare: 0.25,
  minReturnBuildings: 5,
  minReturnRecipes: 3,
  /** At this load a company counts as having reached its cap. */
  capLoad: 0.95,
  firstCapTarget: 92,
  firstCapTolerance: 0.4,
  minFirstCaps: 5,
  fastCapTicks: 14,
  fastCapShare: 0.2,
  minRestarts: 5,
  /** Average ticks between resets: under the first is frequent, up to the second is paced. */
  frequentResetTicks: 28,
  pacedResetTicks: 200,
  /** A founder watched for less than this says little about yearly growth. */
  minGrowthTicks: 120,
  minGrowthGroup: 5,
  minWideCompanies: 10,
  minWideGroup: 3,
  /** Weeks of results a company needs before its return is compared. */
  minEarningTicks: 48,
  tallShare: 0.5,
  tallEdge: 0.03,
  tickLimitMs: 300_000,
  tickWarnShare: 0.5,
  minTimedTicks: 10,
  maxBuyShare: 0.1,
  maxHoldShare: 0.05,
  shareEpsilon: 1e-6,
  // --- exploits ---
  /** Founders needed before one can be compared with the rest. */
  minPopulation: 8,
  farmResets: 4,
  farmWindow: 112,
  grantWindow: 480,
  /** Every reset may pay a grant, so a few inside the window are ordinary play. */
  grantMin: 4,
  /**
   * Resetting unusually often, whatever the kind: a chosen reset, a failure or an erased account. One real month is 120
   * ticks, and a player after the bonus resets about once in that time, so three inside one month is already unusual.
   * The flag is stronger when grants of at least `frequentGrantFloor` came with them, or value was passed on first.
   */
  frequentResets: 3,
  frequentWindow: 120,
  frequentGrantFloor: 500_000_00,
  /** Value leaving a founder in this many ticks before a reset that a grant follows within `grantAfter` ticks. */
  preResetWindow: 12,
  grantAfter: 4,
  preResetFloor: 25_000_00,
  /** Before a reset, trades count from this far off the market, and loans at an interest rate under this share of the going one. */
  preResetGap: 0.1,
  softLoanShare: 0.5,
  transferFloor: 50_000_00,
  tradeGap: 0.25,
  tradeMin: 3,
  /**
   * A royalty on research has no going price, so it is judged as a part of the product's reference price: above `royaltyShare`
   * for at least `royaltyWeeks` weeks between the same two players, what was paid above that part counts as moved.
   */
  royaltyShare: 0.3,
  royaltyWeeks: 3,
  /** A sale to the investors and a purchase from them count as one handover when both are this far off the going price, the same way, at most this many ticks apart. */
  handoverGap: 0.05,
  handoverWindow: 4,
  jumpFloor: 250_000_00,
  jumpRatio: 0.5,
  jumpMads: 8,
  cornerShare: 0.6,
  cornerWeeks: 8,
  cornerRise: 0.2,
};
export type WatchRules = { [K in keyof typeof DEFAULT_RULES]: number };

/** The defaults with some values replaced. Throws on a name that is not a rule or a value that is not a number of 0 or more. */
export function mergeRules(partial: Partial<WatchRules> = {}): WatchRules {
  const out: WatchRules = { ...DEFAULT_RULES };
  for (const [k, v] of Object.entries(partial)) {
    if (!Object.hasOwn(DEFAULT_RULES, k)) throw new Error(`Watch rules: "${k}" is not a rule`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`Watch rules: "${k}" must be a number of 0 or more`);
    out[k as keyof WatchRules] = v;
  }
  return out;
}
/** Reads an override, such as the text of an environment variable. Nothing given means the defaults. */
export function loadRules(json?: string): WatchRules {
  if (json === undefined || json.trim() === '') return mergeRules();
  let raw: unknown;
  // The text itself stays out of the message: it is a private setting.
  try { raw = JSON.parse(json); } catch { throw new Error('Watch rules: the override is not valid JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('Watch rules: the override must be a JSON object of rule names and numbers');
  return mergeRules(raw as Partial<WatchRules>);
}
