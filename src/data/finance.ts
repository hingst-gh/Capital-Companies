/**
 * Tuning for the capital markets: credit ratings, the investor pool, bonds and shares
 * (docs/plans/capital-markets.md). Rates are whole basis points (100 bp = 1%), money is cents.
 * This file imports constants only, so `company.ts` can use it without a circular import.
 */
import { K } from './constants.ts';

/** AAA AA A BBB BB B CCC D. A higher number is a weaker rating. */
export type Grade = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const GRADE_NAMES = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC', 'D'] as const;
/** The rating of a new company, and the one at which every borrowing term equals the plain `K` figures. */
export const BBB: Grade = 3;
export const CCC: Grade = 6;
/** In default. Set only by a missed bond payment or a long overdraft, never by score. */
export const D: Grade = 7;

/**
 * Share counts are whole numbers of thousandths: this many make one share. Everybody can then afford a piece of a company,
 * however dear its shares are. Prices stay per whole share.
 */
export const SHARE = 1000;
/** The most of them a company can have, so that every count stays an exact integer. */
export const MAX_SHARES = 1e15;

export interface GradeTerms {
  /** Lowest score that earns the grade. D is never earned by score. */
  scoreFrom: number;
  /** Credit line interest above the base rate. */
  revolverBp: number;
  /** Multiple of the ordinary borrowing limit. */
  ltvMult: number;
  /** Credit line and bonds together, at most this share of the company's assets. */
  debtCap: number;
  /** Bond interest above the base rate, before the term premium. */
  bondBp: number;
  /** Yearly return shareholders ask for. */
  returnBp: number;
  /** Share of the company's assets investors will hold in its bonds. */
  appetite: number;
}

type Points = readonly (readonly [number, number])[];

export const F = {
  grades: [
    { scoreFrom: 90, revolverBp: 150, ltvMult: 1.2, debtCap: 0.75, bondBp: 50, returnBp: 925, appetite: 0.4 },
    { scoreFrom: 80, revolverBp: 190, ltvMult: 1.12, debtCap: 0.7, bondBp: 75, returnBp: 950, appetite: 0.36 },
    { scoreFrom: 68, revolverBp: 240, ltvMult: 1.06, debtCap: 0.65, bondBp: 115, returnBp: 975, appetite: 0.32 },
    { scoreFrom: 50, revolverBp: 300, ltvMult: 1, debtCap: 0.6, bondBp: 175, returnBp: 1000, appetite: 0.26 },
    { scoreFrom: 38, revolverBp: 425, ltvMult: 0.85, debtCap: 0.5, bondBp: 325, returnBp: 1150, appetite: 0.16 },
    { scoreFrom: 22, revolverBp: 650, ltvMult: 0.65, debtCap: 0.35, bondBp: 525, returnBp: 1400, appetite: 0.08 },
    { scoreFrom: 0, revolverBp: 1000, ltvMult: 0.4, debtCap: 0.2, bondBp: 900, returnBp: 1800, appetite: 0.02 },
    { scoreFrom: Infinity, revolverBp: 1400, ltvMult: 0, debtCap: 0, bondBp: Infinity, returnBp: 2500, appetite: 0 },
  ] as readonly GradeTerms[],

  // --- score -------------------------------------------------------------------
  weights: { leverage: 0.35, coverage: 0.25, liquidity: 0.15, profit: 0.25 },
  /** Straight lines between [input, points]; flat beyond the ends. */
  curves: {
    leverage: [[0, 100], [0.2, 85], [0.35, 65], [0.5, 45], [0.65, 25], [0.8, 0]] as Points,
    coverage: [[0, 0], [1, 25], [2, 50], [4, 75], [8, 100]] as Points,
    liquidity: [[0, 0], [4, 40], [12, 80], [26, 100]] as Points,
    profit: [[-0.05, 0], [0, 25], [0.05, 50], [0.1, 75], [0.15, 100]] as Points,
  },
  /** Coverage points of a company that pays no interest: with an operating profit, and without one. */
  noInterest: { profit: 100, loss: 40 },
  /** Weeks of results the score looks at. Rivals keep just enough monthly closes for this. */
  scoreWeeks: 48,
  /** A company with assets under the first figure rates no better than the grade beside it. */
  sizeCaps: [[1_000_000_00, 3], [3_000_000_00, 2], [10_000_000_00, 1]] as readonly (readonly [number, Grade])[],
  /**
   * Weeks of history before the score counts. Two years, so that the opening year has left the scored window: judged on
   * its start-up losses, a sound young company lost its credit line and with it the money to buy stock, and never recovered.
   */
  provisionalWeeks: 96,
  /** Monthly ratings kept for the history line. */
  ratingHistory: 60,

  // --- notches -------------------------------------------------------------------
  notches: {
    overdraft: 1, overdraftLarge: 2, overdraftLargeShare: 0.05,
    /** An unpaid tax bill: notches once at most this many grace weeks are left, tightest first. */
    taxDue: [[4, 2], [8, 1]] as readonly (readonly [number, number])[],
    /** A bill up to this share of assets is small change to a lender and costs nothing until it becomes a loan. */
    taxDueFromShare: 0.02,
    /** A bill of any size that cash and unused credit cannot cover. */
    taxUncovered: 1,
    /** A live Government Tax Loan: notches once it is over this share of assets, largest first. */
    taxLoan: [[0.15, 4], [0.05, 3], [0, 2]] as readonly (readonly [number, number])[],
    /** Best rating a company with a tax loan can have. */
    taxLoanCeiling: 4 as Grade, // BB
  },
  /** Computer-run companies settle last year's tax with this many grace weeks left, before it can cost them a notch. */
  rivalTaxPayWeeks: 9,

  // --- investor pool ---------------------------------------------------------------
  /** Cash the pool opens with, in weeks of the realm's household saving. */
  poolEndowmentWeeks: 6,
  /** Share of each week's household saving paid into the pool. */
  poolSavingsShare: 0.1,
  /** Free cash above this many weeks of household saving goes back to the investors each quarter. */
  poolTargetWeeks: 12,
  /** Share of what goes back that is paid to the realm's company owners, who are households. The rest leaves the game. */
  poolToOwners: 1,
  /** Share of the pool's cash that player issues can raise in one week. */
  poolWeeklyShare: 0.1,
  /** Share of the pool's cash all computer-run companies together can raise in one quarter. */
  poolRivalShare: 0.5,
  /** Most of the pool's assets that one issue may take. */
  poolIssueShare: 0.1,

  // --- bonds -------------------------------------------------------------------------
  /** Extra yearly interest per year of term left, in basis points. */
  termBpPerYear: 10,
  bondTerms: [240, 480] as readonly number[],
  /** Bonds are sold and traded in lots of this size, and an issue is at least `bondMin`. */
  bondLot: 1_000_00,
  bondMin: 50_000_00,
  /** Weeks of books a company needs before it can borrow for ten years. */
  longBondWeeks: 48,
  /** Highest coupon above the floor. */
  maxPremiumBp: 1000,
  /** Each percentage point above the floor lifts what investors will hold by this share, up to the multiple beside it. */
  premiumAppetite: 0.5, premiumAppetiteMax: 2,
  /** What investors will hold of a company with last year's tax unpaid or a tax loan, against one without. */
  taxAppetite: 0.5,
  /** Part of an issue paid to the pool as a fee. */
  bondFee: 0.015,
  /** Premium for repaying early, by third of the term, and the last weeks in which there is none. */
  callPremium: [0.03, 0.02, 0.01] as readonly number[],
  callFreeWeeks: 12,
  /** Extra yearly interest on bond money that was not paid on its day. */
  missedPenaltyBp: 200,
  /** Trading: half the gap between the buying and selling price, and how far buying a whole issue moves its price. */
  bondHalfSpread: 0.005,
  bondImpact: 0.1,
  /** Share of a price move from trading that fades each week, and the furthest trading may move a price. */
  pressureDecay: 0.1, pressureMax: 0.3,
  /** Most offers one company may have open. */
  bondOffers: 5,
  /** What lenders count of a bond a company holds, by its issuer's rating, and the part of that its credit line lends on. */
  heldBondShare: [0.95, 0.9, 0.85, 0.8, 0.65, 0.5, 0.25, 0] as readonly number[],
  heldBondLtv: 0.5,
  /** Whether founders may hold their own company's bonds. */
  ownBonds: false,
  /** Closed issues kept on record. */
  closedKept: 100,

  // --- bonds of computer-run companies --------------------------------------------------
  /** 'grow' borrows for growth it cannot pay from cash; 'refinanceOnly' only replaces issues that fall due. */
  rivalBonds: 'grow' as 'grow' | 'refinanceOnly' | 'off',
  /** Most a computer-run company borrows by bond for growth, as a share of its assets. Low, because product returns are calibrated without this extra growth. */
  rivalBondCap: 0.1,
  /** What they pay above the coupon floor. */
  rivalPremiumBp: 25,
  /** They replace an issue 12 weeks before it falls due when cash would leave fewer than this many weeks of costs. */
  rivalRefinanceWeeks: 4,

  // --- default ---------------------------------------------------------------------------
  /** An overdraft above this share of assets for this many weeks in a row is a default. */
  defaultOverdraftShare: 0.05, defaultWeeks: 8,
  /** Weeks of good standing that end a default. */
  cureWeeks: 4,
  /** Weeks a company in default has to put things right before it is wound up. */
  windUpWeeks: 4,
  /** What buildings fetch in a failure, against an orderly sale. */
  distressFactor: 0.75,
  /** Who is paid first when a company is wound up. Within a class everyone gets the same share. */
  waterfall: [['revolver', 'overdraft', 'acquisitionLoan'], ['taxLoan', 'taxesDuePriorYear', 'taxesPayable', 'absenceLoan'], ['bonds', 'bondInterest']] as const,
  /** Check every week that no money appeared or vanished in the capital markets. */
  checks: true,

  // --- shares ----------------------------------------------------------------------------
  /** Earnings are worth at most this many times the operating assets that make them. */
  capMultipleMax: 2.5,
  /** Weight of its own earnings in a company's value once it has a year of them; the rest is what its operating assets ordinarily earn. */
  earningsWeight: 0.5,
  /**
   * What operating assets ordinarily earn in a year after tax: against the 10% investors ask of a BBB
   * company, an asset with no record of its own is worth 95 cents on the dollar. Computer-run companies were measured at 6.6% to 7.4%, with land rents and once they sold idle sites near book (K.aiShrinkRecovery).
   * Set above that so that a typical computer-run share returns 8% to 11% a year (test C17).
   */
  assetReturn: 0.095,
  /** Months of results a computer-run company is priced on: one business cycle. */
  valueMonths: K.macroPeriodTicks / K.ticksPerMonth,
  /** Before it has those, the missing months count at this share of what its prices are planned to earn. Measured with land rents: they reach 0.63 to 0.78. */
  openingPlanShare: 0.7,
  /** Weeks of books before earnings count at all, for a company that started from nothing. */
  earningsFromWeeks: 12,
  /** Shares of a private company, all the founder's, and the opening book value per share of a computer-run one. */
  privateShares: 1_000_000 * SHARE,
  rivalSharePrice: 25_00,
  /** At listing the founder's holding is restated so that a share is worth about this before the sale. */
  ipoPrice: 10_00, ipoMinShares: 1000 * SHARE,
  /** Track record for going public: rating, company value, and quarters in a row with a net profit. */
  ipoGrade: BBB as Grade,
  /** The money a founder starts a company with: a company must be worth at least what was put in to list. */
  ipoMinValue: K.startingInjection,
  ipoQuarters: 4,
  /** Least part of the company that has to be sold at listing. */
  ipoMinFloat: 0.1,
  /** Investors pay this much under fair value, plus the second figure times the part sold. Half of both on a later issue. */
  issueDiscount: 0.05, issueDiscountFloat: 0.2, followOnDiscount: 0.5,
  /** Fees to the pool on what is raised, and the lowest rating that can sell more shares after listing. */
  ipoFee: 0.04, followOnFee: 0.03, followOnGrade: 4 as Grade,
  /** Weeks between issues, between tender offers, and between buying back and selling. */
  shareGapWeeks: 12,
  /** Most new shares in one later issue, as a share of those there are. They all go to the investors, so an issue can neither make a takeover nor quickly water down a holder who is near one. */
  followOnShare: 0.25,
  /** Weeks of prices that a tender offer and a takeover may not go under. */
  buybackAverageWeeks: 12,
  /** Tender offers: the highest premium over the market, and the part of their shares investors hand in at a premium. */
  tenderMaxPremium: 0.5,
  tenderCurve: [[0, 0.05], [0.1, 0.35], [0.2, 0.6], [0.3, 0.8], [0.5, 1]] as Points,
  /** Another founder's holding is handed in whole at this premium or more, and not at all below it. */
  tenderHolderPremium: 0.1,
  /** Trading: half the gap between buying and selling price, and how far buying the whole company would move the price. */
  shareHalfSpread: 0.01, shareImpact: 0.5,
  /** Most of one company's shares that one buyer may buy in a week, however the orders are split. Selling has no such limit. */
  buyPerTick: 0.1,
  /**
   * Most of one computer-run company that one player may own, as a part of its shares, so that every player has a chance to buy in.
   * Companies run by players have no such limit. A holding that ends up above it without a purchase is never sold by force: it only
   * cannot grow. With this limit nobody can take over a computer-run company.
   *
   * Rule: computer-run companies never buy shares or bonds of other companies. They are there to steady the markets for goods, and
   * owning securities does not serve that. Only the investor pool and players hold securities (test C19).
   */
  aiOwnershipCap: 0.05,
  /** New shares a computer-run company may sell in a week, as a part of those there are: only once investors have none left, and only for money it can use. */
  aiIssuePerWeek: 0.01,
  /** A holder with more than this part of a company has to buy out everyone else. Only a company run by a player can be bought this way. */
  controlShare: 0.5,
  /**
   * What the buyer pays on top of the takeover price for shares it takes for cash: the price of giving up the company. A public buyer pays cash
   * only to the founder of the bought company, and exchanges everyone else's shares at the plain price. A private one pays this to every shareholder but its own founder (plan, section 18).
   */
  controlPremium: 0.15,
  /** Whether computer-run companies may take over a player's company. Off until the owner decides; the rule for when they would is only in the plan. */
  aiTakeovers: false,
  /** Weeks over which the loan that closes a takeover is repaid, and over which goodwill is written off. */
  acquisitionTicks: 240, goodwillTicks: 480,
  /** Weeks over which a rating stops counting the bought company's own last year and relies on the buyer's books alone. */
  mergedWeeks: 48,
  /** Weekly prices kept per listing. */
  priceHistory: 96,
  /** New shares in one owner refinancing or injection, at most this many times the shares there are. */
  rescueDilution: 9,

  /**
   * When a takeover comes with a warning. It never stops one: see plan, section 19. `horizonWeeks`: how far ahead the cash is counted, the life
   * of the takeover loan. `bondWeeks`: bonds that fall due within this time and are not covered count. `noShares`: from this rating down investors
   * buy no new shares, and at CCC no bonds either. `load`: part of the Complexity cap above which people get less done.
   */
  takeoverWarning: { horizonWeeks: 240, bondWeeks: 48, noShares: 5 as Grade, load: 1 },

  // --- shares of computer-run companies -----------------------------------------------------
  rivalDividends: true,
  /** Cash they keep: weeks of costs, and this many times the cost of their pending growth steps (they spend at most half their cash on one). */
  rivalReserveWeeks: 8, rivalReserveSteps: 2,
  /** Most they pay out: this share of the cash a year's business brings in. */
  payoutShare: 0.9,
  /** Owners refinance a company at most this often in this many weeks. */
  rescueMax: 2, rescueWindow: 96,
  /** Weeks of costs the investors behind a failed company's successor put in as cash. */
  successorWeeks: 8,

  // --- owner decisions (plan, section 14) ----------------------------------------------
  /** Realised income on the founder's own securities joins the exit tax at a reset. Nothing is taxed before that. */
  taxSecurities: true,
  /** Household savings pay into the investor pool. */
  poolFromSavings: true,
  /** Going public needs the paid securities course as well as the track record. */
  ipoNeedsCourse: true,
  /** What a default does: 'windUp' ends the company (for the player a forced reset with no bonus), 'rateOnly' only rates it D. */
  insolvency: { rivals: 'windUp', player: 'windUp' } as { rivals: 'windUp' | 'rateOnly'; player: 'windUp' | 'rateOnly' },
  /** After a forced reset a government grant tops the founder up to this, counting cash, securities and all tuition ever paid as money they still have. It cannot be taken out of the company. */
  restartWealth: K.startingPersonalCash,
};

export function termsOf(grade: Grade | undefined): GradeTerms {
  return F.grades[grade ?? BBB];
}
/** The multiple a rating puts on the borrowing limit: exactly 1 at BBB and for an unrated company. */
export function ltvMult(grade: Grade | undefined): number {
  return termsOf(grade).ltvMult / F.grades[BBB].ltvMult;
}
/** Credit line interest above the base rate, as a fraction. `K.revolverSpread` itself at BBB, and moves with it. */
export function revolverSpread(grade: Grade | undefined): number {
  const bp = termsOf(grade).revolverBp - F.grades[BBB].revolverBp;
  return bp === 0 ? K.revolverSpread : K.revolverSpread + bp / 10000;
}
/** Reads a value off a straight-line curve. */
export function onCurve(points: Points, x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) { const [x0, y0] = points[i - 1]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  }
  return points[points.length - 1][1];
}
/** The grade a score earns before size limits and notches. Never D. */
export function gradeFrom(score: number): Grade {
  for (let g = 0; g < CCC; g++) if (score >= F.grades[g].scoreFrom) return g as Grade;
  return CCC;
}
/** Best grade a company of this size can have. */
export function sizeCeiling(assets: number): Grade {
  for (const [under, grade] of F.sizeCaps) if (assets < under) return grade;
  return 0;
}
