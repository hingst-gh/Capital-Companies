/**
 * Central tuning table. Every exponent, rate and share the engine uses lives here so the
 * Dev Tuning Drawer and the playtest scripts can change them in one place.
 * Money is integer cents. Rates are annual unless the name says otherwise.
 */
import type { CityTuning } from './cities.ts';

export type TierKey = 'A' | 'B' | 'C' | 'D' | 'E';

export interface TierTuning {
  /** Wage bill as a share of revenue at one full shift. */
  laborShare: number;
  /** Annual revenue per dollar of base capex at one full shift. Sets facility capacity. */
  assetTurnover: number;
  /** Labor tier hired (1 general, 2 skilled, 3 degreed). */
  wageTier: 1 | 2 | 3;
  /** How strongly the macro wave moves this tier's prices. */
  cyclicality: number;
}

export const K = {
  ticksPerMonth: 4,
  /** Month ends a computer-run company keeps, next to the start of its books: a year, the same year a month earlier, and one to spare. */
  rivalCloses: 15,
  ticksPerQuarter: 12,
  ticksPerYear: 48,

  startingPersonalCash: 700_000_00,
  startingInjection: 640_000_00,

  // --- credit for automations ----------------------------------------------------
  /** Cents of the credit line a new founder lets the week's automatic buying use: none, so debt never comes by accident. Without a setting it may use the whole line. */
  autoCreditStart: 0,
  /** Share of that allowance from which the CFO warns. */
  autoCreditWarn: 0.8,

  // --- a new founder's first days ------------------------------------------------
  /** Ticks after joining (or after a complete wipe) in which building can be finished at once and Source Now is free and without limit. Three real days. */
  welcomeTicks: 12,
  /** What Source Now costs on top of the price of a unit once those days are over. */
  sourceNowPremium: 0.05,
  /** Source Now leaves a product alone, but for imports, while companies hold less to spare of it than the realm uses in this many weeks. In a realm two years old half the products have under 1.1 weeks to spare, so a whole week left almost nothing to buy. */
  sourceNowScarceWeeks: 0.5,
  /** The most of a product's spare stock one company may take with Source Now between two ticks. */
  sourceNowShare: 0.1,
  /** Part of a week's need of an input under which an order is left for the tick, and not listed. */
  sourceNowMinShare: 0.02,
  /** Ticks from one use of Source Now to the next after the first days: one real day. */
  sourceNowEveryTicks: 4,
  /** Ticks from one complete wipe of an account to the next. Each hands out fresh starting money. Thirty real days. */
  wipeEveryTicks: 120,
  /** Ticks in which an empty grant reserve fills up again after one grant: thirty real days. Twice as long for each further full grant drawn lately. */
  grantRefillTicks: 120,
  /** Ticks in which one full grant is forgotten: ninety real days. In the long run nobody draws more than one full grant in this time. */
  grantForgetTicks: 360,

  // --- tax -----------------------------------------------------------------
  corpTaxRate: 0.25,
  propertyTaxRate: 0.012,
  taxGraceTicks: 12,
  taxLoanSpread: 0.035,
  taxLoanFee: 0.02,
  taxLoanTicks: 48,

  // --- absence ---------------------------------------------------------------
  /** The loan the government gives a company while its player is away: weeks after the player is back before the first payment. Interest is paid each week from then on. */
  absenceGraceTicks: 4,
  /** And what is paid back with it: this part of an average week's profit in the last closed month, after interest and before tax. */
  absenceLoanProfitShare: 0.25,
  /** Weeks over which wages in the realm come to follow the jobs of a company that is back. Its people are at work from the first week. */
  absencePhaseTicks: 4,
  /** Whether the bonds a frozen company holds are sold to the government, like its founder's own shares and bonds. */
  freezeSellsCompanyHoldings: true,
  /** Weeks of running costs that a freeze leaves a company of its own cash, so that it can start again. What it has beyond that pays its debts, before its founder's cash does. */
  freezeKeepsCompanyWeeks: 12,
  /** Founder's cash that a freeze never takes for the company's debts: what everyone has beside the first company, for courses. */
  freezeKeepsPersonal: 60_000_00,
  /** Whether what a founder's cash pays of those debts is taxed on its way into the company, and counted, like other money put in. Decided by Drenin: it is not. */
  freezeInjectionPaysEntryTax: false,
  /** Part of the shares it took over from one founder that the government sells each week. Bonds it keeps until they are repaid. */
  governmentSellsPerWeek: 1 / 20,

  // --- credit ----------------------------------------------------------------
  baseRate: 0.04,
  revolverSpread: 0.03,
  overdraftSpread: 0.14,
  ltvPpe: 0.5,
  ltvInventory: 0.4,

  // --- capex and assets ------------------------------------------------------
  capexBeta: 0.1,
  capexGamma: 1.7,
  /** Output, crew and floor area scale with level^capacityGamma. 1 = linear (Drenin): a Level-2 building makes twice as much while its cost rises with capexGamma. */
  capacityGamma: 1,
  buildTicks: 4,
  upgradeTicks: 2,
  depreciationTicks: 960,
  /** A standing shell never sells for less than this share of what it cost, however old: the market prices the building, not its books. */
  shellResidual: 0.3,
  /** How much of a mine's or well's shell value is the deposit under it, and of a farm's the soil: that part follows what is left. */
  depositShareOfValue: 0.5,
  soilShareOfValue: 0.3,
  /** A machine is written down on its own clock: to nothing over five years, whatever state it is kept in. */
  machineDepreciationTicks: 240,
  divestRecovery: 0.7,
  /**
   * Turning a building to a product of another specialization (src/engine/switching.ts). Either the player pays `chargeShare` of the price of a
   * new normal machine set for the new product, or the building closes for `closeTicks` weeks with its crew on full pay.
   */
  retool: { chargeShare: 0.3, closeTicks: 3 },

  // --- labor -----------------------------------------------------------------
  weeklyWage: { 1: 700_00, 2: 1_100_00, 3: 1_700_00 } as Record<1 | 2 | 3, number>,
  stanceWage: { budget: 0.95, standard: 1.0, elite: 1.1 },
  stanceSkill: { budget: 0.45, standard: 0.55, elite: 0.65 },
  /**
   * Employees replace shifts. Staffing is a share of the recipe's normal crew (1 = normal).
   * Output follows a bell curve around peak staffing: almost nothing with very few Employees,
   * falling again when overstaffed. Normal staffing sits at 1 / staffPeakRatio of the peak.
   */
  /** Work hours one Employee supplies in a week. Recipes state labor as hours per unit. */
  hoursPerEmployeeWeek: 40,
  /** Floor area one Employee takes up (Drenin: 0.5 m2, final). */
  personalSpaceM2: 0.5,
  /** Automation: each level cuts a building's work hours per unit by this share. */
  automationHoursCut: 0.15,
  automationMaxLevel: 4,
  /** Cost of one automation level as a share of the building's base build cost at its level. */
  automationCostShare: 0.15,
  automationTicks: 2,
  staffPeakRatio: 1 / 0.75,
  /** Width of the bell curve as a share of peak staffing. Narrower punishes mis-staffing harder. */
  staffCurveWidth: 0.4,
  /**
   * Width of the curve past its peak, by labor tier. Crowding cheap general labor into a building
   * costs output much faster than adding skilled or degreed people.
   */
  overstaffWidth: { 1: 0.16, 2: 0.28, 3: 0.4 } as Record<number, number>,
  /** Most Employees a building will take, as a percent of its normal crew. */
  staffMaxPct: 250,
  /** Per-recipe curve overrides: { M5: { peak: 1.5, width: 0.3 } }. */
  staffCurves: {} as Record<string, { peak?: number; width?: number }>,

  // --- machinery -------------------------------------------------------------
  /** Average machine wear per week at normal hours: a machine left without upkeep goes from new to nothing in 1 / this weeks (250). */
  wearPerShiftTick: 0.004,
  /**
   * Wear speeds up as a machine runs down: a machine at condition c wears (1 + wearAccel x (1 - c)) times as fast as a new one,
   * so three times as fast at the end with 2. The neglected life stays 1 / wearPerShiftTick weeks whatever this is; 0 is even wear.
   */
  wearAccel: 2,
  /** A machine far above standard still wears at least this share of the base rate. */
  wearMinFactor: 0.4,
  /** One number per machine: its quality. A machine at this quality carries one rated machine's hours; a new standard one a little more. */
  machineRatedQ: 40,
  /** How hours follow quality: (quality / rated) ^ this. Under 1, so hours fall slowly at first and steeply near the end. */
  machineHoursExp: 0.4,
  /** At or under this quality a machine has broken for good. */
  machineBrokenQ: 0.5,
  /** Warn when a machine is this close to breaking. */
  machineWarnQ: 8,
  /** Warnings of what is coming look this many weeks ahead: a real day, so that a player who looks in once a day can still act. */
  warnAheadWeeks: 4,
  /** Stock that will miss less than this share of a week's expected sales is not worth a warning. */
  stockWarnMiss: 0.05,
  /** Full upkeep undoes this share of each week's wear, never all of it: a standard machine lasts about ten years kept, five neglected. */
  machineUpkeepMaxUndo: 0.48,
  /** Parts cost this share of the value of the wear they undo, so upkeep is cheaper than wearing machines out. */
  machineRepairCostShare: 0.6,
  /** A new player building's upkeep effort, 0 to 1. */
  defaultUpkeep: 1,
  /** What a dealer keeps when a machine is traded in or sold: the rest of its market value at its quality is paid. */
  machineTradeInFee: 0.3,
  /** Machines a player has put on the market: weeks without selling out before the COO offers the instant sale (13 weeks are a little over three days). */
  usedMachines: { nudgeTicks: 13 },
  /** A new building replaces machines that fall under this quality, when it can buy better within its limits. 0 = never. */
  machineReplaceBelow: 30,
  /** A machine this close to worn out raises a warning. At zero it expires and leaves the building. */
  machineExpiryWarn: 0.15,
  /** Machines are worth this share of a building's base build cost, priced at the OEM product. */
  restoreCostShareOfCapex: 0.25,
  /**
   * Quality from machines falls with wear on a curve, not a line: machine quality =
   * 1 - (share of life used) ^ exponent. 1 is linear; 2 holds quality early and drops it late.
   */
  machineQualityExponent: 2,
  /**
   * A machine's quality sets the hours it carries each week, and is no part of product quality (Drenin, 2026-12-31).
   * Wear lowers the same number: a machine at machineRatedCondition and standard quality carries its rated hours, a new one more.
   */
  machineRatedCondition: 0.8,
  /**
   * What the recipes' machinery share of product quality counts as, now that machines no longer move it: a fixed score.
   * Spreading the share over inputs and labor instead was tried and pulled every product's quality down a third, because
   * each tier's inputs are the tier below's output and the machinery share was what held the chain up.
   */
  machineQualityFixed: 0.99,
  /** Until research exists, the best machine the exchange sells gains this share of quality a year, so old machines are outclassed. */
  machineProgressPerYear: 0.02,
  /** Each point of machine quality above or below standard moves the hours a machine carries by this much. */
  machineGradePerPoint: 0.01,
  /** A machine sold on fetches this share of what it cost, times its condition: always less than it is worth to keep, so trading machines never pays. */
  machineResale: 0.5,
  /** Enterprise SaaS tops up an office's computers: at most this share more worked hours than the working computers carry. */
  saasMaxTopUp: 0.5,
  /** Most extra machines a building has room for, as a multiple of its normal set. */
  machineMaxMultiple: 3,
  defaultMaintFloor: 0.8,

  // --- quality ---------------------------------------------------------------
  marketQuality: 50,
  importQuality: 20,
  /** How much more 50 points of quality above standard fetch, as a share of the price: for what households buy (and the stores they buy it in), and for what companies buy. */
  qualitySlope: { households: 0.30, business: 0.21 },
  /**
   * The part of a product's quality that is research, once a company in the realm has researched it: from the simplest product to the most
   * complex. The other parts shrink in proportion. `least`: a level below this share of the bar counts as none.
   */
  research: {
    weightMin: 0.05, weightMax: 0.30, least: 1e-6,
    /** What a level-1 lab with a full crew and all its inputs adds in a week, as a share of the bar, for a company that is at the bar. */
    weekShare: 0.005,
    /** How many times as fast a company at level 0 moves. It falls in a straight line to 1 at the bar. */
    speedFromZero: 10,
    /** The level computer-run makers count as having. They run no labs, hold nothing and never set the bar. */
    computerLevel: 0.10,
    /** Weeks of a company's own research that are kept to look back on. */
    historyWeeks: 52,
    /** What licences on a company's research cover in a week for each level-1 lab at full work on the product: the licensees' output at reference prices, in cents. */
    coverPerLab: 1_000_000_00,
    /** The highest royalty a unit may carry, as a part of the product's reference price. Far above what research adds to a price, and low enough that a licence is no way to hand over a fortune. */
    royaltyMax: 1,
    /** Years over which bought research is written down. A single lab at the bar moves it by about a quarter a year, so after three what was bought is worth about half. */
    boughtLifeYears: 3,
    /**
     * What the government pays for the research of a company that ends, as a part of what it would cost to do again and of what was spent on it. It has to stay
     * well under 1 less the company tax rate, as what a lab costs also lowers the tax.
     */
    salvageShare: 0.4,
    /** Weeks its auction of each product is open, and the lowest bid as a part of what the government takes the research to be worth. At 1 or more nobody can buy their own back for less than they were paid. */
    auctionTicks: 4, auctionFloor: 1,
  },

  // --- market ----------------------------------------------------------------
  depthMultiple: 200,
  baseSellShare: 0.2,
  maxTradeShare: 0.6,
  askElasticity: 4,
  pressureDecay: 0.7,
  pressureEta: 0.25,
  priceFloor: 0.4,
  priceCeil: 2.5,
  importMarkup: 1.3,
  /**
   * A business good that can be shipped and that no computer-run company in the realm makes is otherwise brought in from
   * outside, so whoever makes it here sells against the import and gets this much over the going price. Buyers do not pay it.
   * A player's own sales used to be read as a shortage and pushed the price up by about this much within weeks.
   */
  importParityPremium: 0.2,
  defaultBidPremium: 0.05,
  parTicks: 2,
  maxParWeeks: 8,
  // --- Stock targets and the sales forecast behind them (stock.ts) ---
  /** The highest stock target, in weeks of what the buildings could sell at most. */
  stockMaxWeeks: 8,
  /**
   * A new store or café starts with stock for what it is expected to sell in this many of its first weeks, together. For a store that is half
   * of its shelf a week (`merchFloor`), split over its goods as shoppers do, so four weeks come to what the build window counts for shelf stock (`shelfStockCost`). A café's customers build up.
   */
  stockStartWeeks: 4,
  /** For this many weeks the forecast expects no less than a new building usually sells. The build window counts as many weeks of inputs and wages against the cash a build leaves (`openingCash`). */
  stockOpeningWeeks: 4,
  /** Weeks of own sales kept, and weeks looked ahead: enough for a night. */
  stockLogWeeks: 12,
  stockForecastWeeks: 4,
  /** How far one week moves the level and the trend, and how much of the trend is left a week later. */
  stockLevelWeight: 0.8,
  stockTrendWeight: 0.15,
  stockTrendFade: 0.6,
  /** In a week that ran out, customers wanted about this times what was sold. */
  stockOutLift: 1.25,
  /** The suggestion: buy for so many weeks of forecast and a margin, once less than so many are left (measured in docs/stock-study.md). */
  stockCoverWeeks: 2,
  stockReorderWeeks: 1.5,
  stockMargin: 0.1,
  /** The least that is suggested, as a share of the week's sales expected of a building at the end of those opening weeks. */
  stockLeast: 0.2,
  /** A note comes when more than this many weeks of sales are in stock, worth at least this many cents, in a building with this many weeks on record. */
  stockOverWeeks: 6,
  stockOverCents: 1000_00,
  stockOverAfterWeeks: 4,
  macroAmplitude: 0.06,
  macroPeriodTicks: 144,

  // --- organisation ----------------------------------------------------------
  /** A new founder's cap: five small buildings of one type fit; a plant with its own store takes most of it. */
  cuCap: 28,
  cuPerSite: 3,
  cuPerSiteLevel: 0.25,
  /** Every building after the first of one type weighs this share of the first (running wide). */
  cuSiteRepeat: 0.5,
  cuPerFte: 3,
  /**
   * Running several things weighs by the groups of src/data/shells.ts (`rangeLoad`, src/engine/company.ts): a further product adds up slowly, a further
   * specialization counts, and a further building type counts a lot.
   */
  /** Each further product in a specialization and building type the company already runs. */
  cuPerExtraProduct: 0.75,
  /** Each further specialization in a building type the company already runs, and each further building type in a specialization it already runs. Also each product made from another one of the same specialization and building type. */
  cuPerExtraSpecialization: 3,
  /** Each building type after the first that shares no specialization with the rest. A type that works at two production steps (parts and the goods made of them) counts once for each. */
  cuPerExtraBuildingType: 8,
  /** Each production step after the second costs this much more than the step before it, so a whole chain weighs far more than its parts. */
  cuFurtherStepRise: 4,
  cuSectorPenalty: 0.05,
  /** Admin overhead while at or under the Complexity cap, as a share of wages and base overhead. */
  adminBaseRate: 0.08,
  /** Admin rate of a company with almost no load. Equal to adminBaseRate means flat under the cap. */
  adminFloorRate: 0.03,
  adminUnderPower: 1.65,
  /** Past the cap the surcharge is adminOverScale x (e^(adminOverK x share over the cap) - 1). */
  adminOverScale: 0.5,
  adminOverK: 3,
  /** The surcharge stops growing this far past the cap (3 = at four times the cap), so no load can overflow the books. */
  adminOverMaxShare: 3,
  /** Past the cap each Employee's work counts for e^(-overCapLaborK x share over the cap) of its normal value. */
  overCapLaborK: 1,
  // --- founder skills, learning and reset (numbers are stand-ins until playtested) ----------
  /** Every founder starts each management span at this level; the Complexity cap is cuCap at this level and grows in step. */
  skillStart: 10,
  /** Levels a span gains in a month of full strain, fresh into a run, at normal learning speed. The gain is in levels, so it is a smaller share of a higher level. */
  skillBaseMonthly: 0.6,
  /** Extra slowing by level: gains are scaled by (skillStart / level)^skillResistPower. Off at 0. */
  skillResistPower: 0,
  /** Within one company a span learns slower the more it has already grown in that run: gains x 1 / (1 + run growth / runFatigueHalf)^runFatiguePower. A reset clears it. */
  runFatigueHalf: 0.2,
  runFatiguePower: 2,
  /** Learning by load against the cap: a trickle when coasting, full from strainFullAt, a little less in chaos. */
  strainFloor: 0.02,
  strainFullAt: 0.95,
  strainPower: 6,
  strainChaosFrom: 1.3,
  strainChaos: 0.9,
  /** Industry expertise: levels gained in a month of full strain by a newcomer, and how fast that slows. */
  expertiseBaseMonthly: 1,
  expertiseEase: 10,
  /** A trade is learned by doing it: expertise earns at least this share of its full rate however lightly the company runs. */
  expertiseStrainFloor: 0.5,
  /**
   * Experience in an industry (its expertise level) is one number, earned by running a company there and bought in
   * set chunks by study. It takes this much off the Employee and building load of that industry, rising toward
   * `expertiseReliefMax` and halfway there at `expertiseReliefHalf` levels.
   */
  expertiseReliefMax: 0.4,
  expertiseReliefHalf: 20,
  /** The industry a founder knows best counts its relief in full; each further industry counts this share of the one before it. */
  educationFocus: 0.6,
  /**
   * Courses by industry, one at a time, paid from the founder's own cash and kept across companies. Each is taken once
   * per industry and adds `xp` levels of experience there. `needs` names the course that must be held first (0: none).
   */
  courses: [
    { name: 'Certificate', tuition: 15_000_00, ticks: 12, xp: 3, needs: 0 },
    { name: "Bachelor's degree", tuition: 60_000_00, ticks: 48, xp: 9, needs: 0 },
    { name: 'Advanced degree', tuition: 150_000_00, ticks: 96, xp: 15, needs: 2 },
  ],
  /**
   * Continuing education: open after the advanced degree of an industry and repeatable without end. Each one adds
   * `xp` levels; the price rises by `growth` with every one taken, in any industry, so going wide and going deep draw
   * on the same purse.
   */
  /** capital-markets: clears a founder to take a company public. Not in `courses`, whose order and length saves and continuing education rely on. */
  securitiesCourse: { name: 'Securities course', tuition: 25_000_00, ticks: 12, xp: 0, clears: 'ipo' },
  continuing: { name: 'Continuing education', tuition: 100_000_00, growth: 1.25, ticks: 12, xp: 4 },
  /** Workforce skill (the labor part of quality) runs from skillNovice toward skillMaster; halfway at expertiseHalf levels. */
  skillNovice: 0.45,
  skillMaster: 0.75,
  expertiseHalf: 20,
  /** The capital part of a financial company's quality until capital markets give it a real solvency cushion. Never rolled. */
  financeCapitalFit: 0.65,
  /** Pay stance shifts workforce skill by this much. */
  stanceSkillOffset: { budget: -0.1, standard: 0, elite: 0.1 },
  /** Store staff soften a high price by reliefPerSkill x (skill - reliefSkillZero), up to reliefMax of the markup. */
  reliefSkillZero: 0.45,
  reliefPerSkill: 2,
  reliefMax: 0.6,
  /**
   * A reset pays its bonus at any time (Drenin, 2026-12-31): the bonus follows skill growth, and growth is slow away from the cap.
   * resetGateWeeks is a reserve setting, off at 0: weeks at or above resetGateRatio of the cap before a reset pays a bonus.
   */
  resetGateRatio: 0.95,
  resetGateWeeks: 0,
  /**
   * A reset rests a span only as far as it has grown since it last rested: the share of its slowdown cleared is
   * g^2 / (g^2 + resetRestHalf^2) for growth g. A quick reset clears almost nothing, so resetting often earns no more than staying.
   */
  resetRestHalf: 0.08,
  /** Learning speed earned per unit of relative skill growth over the run (5% growth gives 2.5% speed at 0.5). */
  resetConversion: 0.5,
  /** Giving up cash at exit lifts the bonus by up to resetCashTopUp: x (1 + top-up x share given^resetCashPower). */
  resetCashTopUp: 0.2,
  resetCashPower: 0.5,
  /** Reserve balancing tool, off at 0: the bonus of reset n is divided by 1 + resetTaper x (n - 1). */
  resetTaper: 0,
  /** Spreading the bonus: every span gets at least resetFloor of it, and shares pass through ^resetConcave. */
  resetFloor: 0.15,
  resetConcave: 0.85,
  /** Winding up: buildings sell at this share of their market value (which already marks machines down to resale) and stock at this share of cost. */
  resetAssetFloor: 1,
  resetInventoryFloor: 0.8,
  /**
   * Personal tax, charged only at exit, on the cash a founder would walk away with (Drenin: back to a moderate start, a little
   * more than a beginner, never enough to buy straight to the cap). Free up to the money everyone starts with, scaled by how far
   * the founder's cap has grown ^exitFreeCapPower. Above that a founder keeps exitKeepScale x (excess / $1M)^exitKeepPower:
   * about $200k of the next $1.3M, $330k of $4.3M, $600k of $19M. Cash that already passed an exit is not taxed again.
   */
  exitFreeCapPower: 0.9,
  exitKeepScale: 180_000_00,
  exitKeepPower: 0.4,
  sgaFixedWeekly: 100_00,
  sgaRevenueShare: 0.03,

  // --- cities and households (supply web, piece 1) ---------------------------
  startingCities: 3,
  cities: {
    /** Working people in the whole realm. How they are spread across cities differs by realm. */
    realmPopulation: 260_000,
    /** Drenin: each city is unique in how its people are distributed. */
    sizeSpread: 0.3,
    mixSpread: 0.3,
    mapKm: 400,
    rankExponent: 0.9,
    kinds: {
      service: { tierMix: [0.4, 0.33, 0.27], wageIndex: 1.12, size: 1 },
      industrial: { tierMix: [0.5, 0.36, 0.14], wageIndex: 1.0, size: 0.55 },
      farm: { tierMix: [0.68, 0.24, 0.08], wageIndex: 0.88, size: 0.2 },
    },
  } as CityTuning,
  /**
   * The base rate of freight (Drenin), per cubic metre per km. Bulky goods pay less (`bulkFreightSharePer100Km`), the week's price
   * level moves it, and lanes and terminals work out their fees from it (src/engine/routes.ts). A product's size is the catalog's freight weight, read as m3 per 100 units.
   */
  freightFeePerM3KmCents: 1_00,
  /** Sellers on the anonymous exchange and the import desk are outside the realm: goods from them travel this far. */
  exchangeFreightKm: 60,
  importFreightKm: 120,
  /** Bulk rate: freight never costs more than this share of a product's reference price per 100 km. */
  bulkFreightSharePer100Km: 0.08,
  // --- company owners (docs/plans/households-government.md) ---
  /** Weeks over which a city's purse of owner income is paid out: each week this fraction of what is in it. Payments into it come once a quarter. */
  ownerPayoutWeeks: 48,
  /** Income over the cost of survival at which the number of owner households holds steady. Degreed workers are at 9 to 12. */
  ownerTargetWealth: 18,
  /** Owners are paid out at most this much, on the same scale. The rest waits in the purse until there are more of them. */
  ownerMaxWealth: 36,
  /** The number of owner households moves by at most this share of itself a week, or by this share of the city's people where that is more. */
  ownerMaxWeeklyChange: 0.01,
  ownerMinStepShare: 0.0003,
  // --- government buying (same plan; the basket is in government.ts) ---
  /** Share of the household saving that leaves the game which the government spends on goods, city by city. What it does not spend lapses. */
  govBuyShare: 0.05,
  /** The most it pays, against the going price and against the catalog price, both for the quality. The price of an import is a limit too. */
  govCeilingOverGoing: 1.1,
  govCeilingOverRef: 1.5,
  /** Share of every city's people who work for the government. */
  governmentShare: 0.15,
  /**
   * Piece 1 stand-in for the AI corporations: other employers hold this share of every city's
   * people. Piece 2 deletes it and real computer-run companies hire instead.
   */
  otherEmployersShare: 0.5,
  // --- computer-run companies (supply web, piece 2) ---
  /** Two companies in each product domain, holding these shares of that domain's starting capacity. */
  /** Computer-run companies make plain goods: their output quality never exceeds this. */
  aiQualityCap: 60,
  /** Computer-run companies make goods this many quality points below what the same building would make for a player. */
  aiQualityGap: 5,
  /**
   * What trailing in quality costs a computer-run company, as yearly return on its buildings: the gap in quality points is
   * sized per product so that its price premium times the product's turnover comes to this. A flat gap handed fast-turning
   * household services three times the edge it gave slow raw goods.
   */
  aiQualityEdge: 0.05,
  aiQualityGapRange: [1, 10] as [number, number],
  /** They price as if their buildings run this full, between where they shrink and where they grow. */
  aiPlanUtil: 0.95,
  /** The least full a computer-run maker will assume its buildings run when it prices from cost. */
  aiPlanUtilFloor: 0.6,
  aiStorePlanUtil: 0.9,
  /** A computer-run store pays at most this multiple of the market price for the quality. */
  aiStoreBuyOver: 1.16,
  /** They buy an input they also make from another computer-run company only when it is this much better value. */
  aiSwitchEdge: 0.02,
  /** A player's offer counts as equal value to a computer-run maker's own output when it is within this share of it. Two rivals' prices never
   *  match to the cent, so without it a player priced at the going rate would win only the dearer rival's custom. */
  playerTieEdge: 0.01,
  /** A block of their buildings grows when it runs above this share of capacity. */
  aiGrowAbove: 0.97,
  /** A block of their buildings shrinks when it runs below this share of capacity, unless the buildings left would then be full enough to grow again. */
  aiShrinkBelow: 0.9,
  /** A full block of stores grows only when the larger one would still fill this share of its shelves. It lies a little over the closing line, so that a small change in custom does not close the new store again. */
  aiStoreGrowFill: 0.92,
  /** The most of a block they close in one month. */
  aiShrinkMax: 0.1,
  /**
   * Share of book value a computer-run company gets for buildings it closes. They sell idle sites to their peers near book.
   * At the player's 0.7 the yearly closing and reopening of sites cost them 3.6% to 5.1% of their assets, half of what they earned.
   */
  aiShrinkRecovery: 0.92,
  /** A lone building running below this is sold if the company makes the product elsewhere. */
  aiCloseBelow: 0.3,
  /** They price at full cost plus this after-tax return on what the building cost. */
  aiTargetReturn: 0.09,
  /** What a player's single building should earn a year on its cost once settled; src/data/rivalReturns.ts is calibrated to it. */
  playerTargetReturn: 0.1,
  /** Their target return after the per-product adjustment never leaves this range. */
  aiTargetReturnRange: [-0.1, 0.2] as [number, number],
  /** How far the market price moves each week toward the average price goods really sold at. */
  realPriceBlend: 0.5,
  aiSplit: [0.6, 0.4],
  /** Starting capacity of the computer-run companies as a share of household demand. */
  aiCoverage: 0.85,
  aiAdminRate: 0.04,
  aiStartCashWeeks: 8,
  /** Weeks of goods sales a computer-run store starts with in cash, to stock its shelves. */
  aiStoreStockWeeks: 3,
  /** They add or shed this share of a block's buildings at a time, at most once a month. */
  aiGrowStep: 0.07,
  /** They put less than this share of their cash into one step: a whole step where that pays for it, and otherwise as many buildings as it does pay for. */
  aiGrowCashShare: 0.5,
  /** A part of a step leaves them at least this many weeks of their costs in cash. Without it a maker that is always short of a whole step would run its cash down to nothing month after month. */
  aiGrowKeepWeeks: 2,
  /** Weeks after a player first sells a product nobody else makes before a computer-run company enters it. */
  aiEntryDelayTicks: 96,
  /** Its first block, as a share of the player's capacity in that product. */
  aiEntryShare: 0.25,
  /** No one seller can take more than this share of a city's spending on a product. */
  maxHouseholdShare: 0.6,
  /** A local service can sell this much more than last week, plus this share of its capacity: customers build up. */
  customGrowth: 1.2,
  customStart: 0.1,
  /** Computer-run companies know their trade: they make services only a little ahead of last week's custom. */
  aiCustomGrowth: 1.05,
  aiCustomStart: 0.02,
  /** How hard household prices react when companies offer more or less than households want. */
  consumerPressure: 0.3,
  /** The exchange's supply of an input grows with what all companies need of it (stand-in until companies trade directly). */
  exchangeDepthPerNeed: 20,
  /** A building stops making a storable product once this many weeks of its output sit unsold. */
  finishedStockWeeks: 2,
  /** The most weeks of unsold output a company may choose to hold. */
  maxStockWeeks: 26,
  /** Shipping to homes: parcel handling paid per m3 sold straight to households. */
  parcelFeePerM3Cents: 300_00,
  /** Shipping to homes: extra work hours per m3 to pick and pack single orders, paid at the local general wage. */
  parcelHoursPerM3: 4,
  /** Households treat offers within this share of the cheapest as the same price. */
  priceTieBand: 0.02,
  // --- Retail stores ---
  /** Share of a good's shelf price a store keeps at the reference: a store-batch earns its catalog price on batch price / this of goods. */
  retailMarginRef: 0.25,
  /** The usual markup on cost that gives that margin; also where shelf prices rest against wholesale. */
  retailMarkupRef: 1 / 3,
  /** Share of household goods spending that stores are expected to carry (the rest goes direct). Sizes store demand. */
  storeShareOfGoods: 0.7,
  /** Selling straight to households costs the maker this share of the sale in order handling, returns and service, on top of parcels. */
  directHandlingShare: 0.3,
  /** A player's default markup on its wholesale price when it sells straight to households. */
  directMarkupDefault: 0.45,
  /** A maker selling direct is seen by this share of a city's shoppers for the good, against a store's shelf capacity. */
  directReach: 0.15,
  /** Share of each household group's spending that goes where the shoppers already are (foot traffic), before price is compared. */
  convenienceShare: 0.2,
  /** How fast a dearer seller loses the price-shopping money: its share is weighted by (best deal / its deal) to this power. 8 means 2% dearer keeps 85%, 10% dearer 47%, 30% dearer 12%. */
  priceSensitivity: 8,
  /** A group can pay up to this multiple of the going shelf price: base plus a step per unit of wealth (income over survival cost). */
  affordBase: 1.0,
  affordPerWealth: 0.25,
  /** How much a household group cares about quality when it compares sellers: base + perWealth x wealth, up to max. It is the power the worth of quality is raised to,
   *  so at 1 a dearer, better seller and a cheaper, poorer one with fair prices are equal; the poor stay under it, the rich go over it. */
  qualityCare: { base: 0.4, perWealth: 0.18, max: 2.2 },
  /** Store staff soften a high price by this share of the markup (stand-in for skill until progression). */
  stancePriceRelief: { budget: 0, standard: 0.2, elite: 0.4 },
  /** Weeks of expected sales a store keeps of each good, and the share of its shelf a new line starts with. */
  /** The going shelf price follows real sales this fast, and stays within this band of the usual markup on wholesale. */
  shelfBlend: 0.25,
  shelfBandLow: 0.9,
  shelfBandHigh: 1.25,
  maxShelfMarkup: 3,
  // --- Store standard, prestige and clearance (engine/prestige.ts, and `priceRoom` and `prestigeDraw` in retail.ts) ---
  prestige: {
    /** Share of the gap up to its ceiling that prestige closes in a week with sales, and the share of itself it loses in a week without. */
    rise: 0.04, fade: 0.01,
    /** How much further above the going price a seller can go at prestige 100 (0.25 = a quarter further). */
    room: 0.25,
    /** How strongly prestige draws the households that care most about quality: 1 is one percent of custom for each point from neutral. */
    draw: 1,
    /** The prestige at which both effects are nil: about that of an ordinary computer-run store once its makers have their skill. */
    neutral: 65,
    /** The prestige every new building that sells to households starts with: a modest name, still to be built. */
    start: 40,
    /** Clearance sells at this share of what the store lately got for the good, over this many weeks with sales. */
    clearance: 0.7, clearanceWeeks: 8,
    /** Weeks of its past that a player's store shows. */
    historyWeeks: 24,
  },
  // --- Marketing ---
  /** Share of a good's remembered campaigns that fades each week. */
  brandDecay: 0.1,
  /** All sellers' remembered campaigns worth this share of a week's household spending on the good give half the full lift to its share of the need. */
  brandScale: 0.05,
  /** A seller's remembered campaigns worth this share of what it can sell of the good in a week give half the full lift to its foot traffic. */
  brandOwnScale: 0.5,
  /** Most a seller's own marketing can add to its foot traffic for the good (1 = double). */
  brandSellerLift: 1,
  /** Most that all sellers' marketing together can add to the good's weight in the household basket. */
  brandNeedLift: 0.3,
  merchWeeks: 2,
  /** A good that sells slowly keeps at least this share of an even split of the shelf. */
  merchFloor: 0.5,
  /** Unsold stock, in weeks of household demand, at which a consumer price holds steady. */
  restingStockWeeks: 0.75,
  /** A computer-run company that runs out of cash is refinanced by its owners up to this many weeks of revenue. */
  aiRescueWeeks: 4,
  /** Weekly unemployment benefit as a share of the city's general-tier wage. */
  benefitShareOfWage: 0.3,
  /** Wages rise by this share of the base wage for each point of employment above the starting level. */
  wageTightness: 1.0,
  /**
   * Workers ask for more pay where they cannot buy what they want locally (Drenin, 2026-12-30): each point of a tier's
   * shopping that goes unmet above the normal level adds this much to its wage. Degreed workers are the pickiest.
   */
  wageBasketSens: [0.25, 0.5, 0.8] as [number, number, number],
  /** The unmet share a healthy city runs at; only the excess moves wages. */
  basketGapNormal: 0.05,
  /** How fast the measured gap follows the latest week (0.1 = a tenth of the way each week). */
  basketGapBlend: 0.1,
  /** People a company brings to the realm for each point of Complexity it has put to use: 25 x a cap of 12 = 300 people, about 105 of them free to hire. */
  popPerCu: 11,
  /** The realm's population changes by at most this share a week. */
  popMaxWeeklyChange: 0.02,
  /** On top of that, the last people in a city are dear: this share of the base wage is added as a labor tier runs out, on a steep curve. */
  wageScarcity: 0.3,
  wageScarcityPower: 3,
  /** Computer-run makers of shippable goods move toward cheaper labor once another city's wage is this far below their own. */
  aiMoveGap: 0.04,
  /** Share of a block they move each month while that gap holds. */
  aiMoveStep: 0.04,
  /** Household layers (Drenin): survival is 7 average food items a week plus basic housing, comfort is 21 plus mid-tier housing. */
  foodItemCents: 6_00,
  survivalFoodItems: 7,
  comfortFoodItems: 21,
  basicRentCents: 150_00,
  midRentCents: 300_00,
  /** Of the food bought between survival and comfort, the share eaten out. */
  comfortFoodEatenOut: 0.25,
  /** Share of housing money that is utilities. */
  utilitiesShareOfHousing: 0.2,
  /** Saving starts once income passes this multiple of the survival cost and tops out at saveMax. */
  saveFromWealth: 3,
  saveFullWealth: 12,
  saveMax: 0.5,
  /**
   * How money left after comfort is split, by wealth (income / survival cost). `upgrade` is better
   * food and housing. Rows are interpolated.
   */
  discretionary: [
    { wealth: 2.2, transport: 0.3, goods: 0.3, services: 0.2, upgrade: 0.2 },
    { wealth: 4, transport: 0.34, goods: 0.3, services: 0.2, upgrade: 0.16 },
    { wealth: 6, transport: 0.3, goods: 0.26, services: 0.28, upgrade: 0.16 },
    { wealth: 9, transport: 0.22, goods: 0.2, services: 0.42, upgrade: 0.16 },
  ],
  /** Share of the services budget spent eating out. */
  servicesEatenOut: 0.15,

  // --- unit economics targets -------------------------------------------------
  /**
   * After-tax annual return on build cost that a single Level-1 facility should earn at
   * reference prices. It rises with the recipe's study time so harder recipes pay more.
   * Each recipe's input quantities are scaled by one factor to land on this target.
   */
  roicAtSimplest: 0.1,
  roicAtHardest: 0.1,
  minMaterialShare: 0.1,
  maxMaterialShare: 0.9,

  tiers: {
    A: { laborShare: 0.08, assetTurnover: 0.5, wageTier: 2, cyclicality: 0.3 },
    B: { laborShare: 0.18, assetTurnover: 0.8, wageTier: 1, cyclicality: 1.0 },
    C: { laborShare: 0.1, assetTurnover: 2.2, wageTier: 2, cyclicality: 1.0 },
    D: { laborShare: 0.1, assetTurnover: 2.6, wageTier: 2, cyclicality: 1.5 },
    E: { laborShare: 0.18, assetTurnover: 3.0, wageTier: 3, cyclicality: 1.0 },
  } as Record<TierKey, TierTuning>,

  /** Per-recipe overrides found by playtesting. Keys are product ids. */
  /**
   * Fuel added to recipes the catalog runs without it (Drenin: farming and mining need fuel).
   * Each listed recipe burns Refined Fuel worth this share of its own reference price per unit,
   * before the recipe's input scale is applied.
   */
  fuelProduct: 'E5',
  fuelShareOfPrice: { farm: 0.08, mine: 0.1 },
  fuelUsers: {
    farm: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'],
    mine: ['E1', 'E2', 'M1', 'M2', 'M3', 'T1', 'T2', 'R1'],
  } as Record<'farm' | 'mine', string[]>,
  // --- physical rules: crops, soil, deposits and power (supply web piece 5) -----
  /** Soil never falls below this, however long it is farmed without care. */
  soilMin: 0,
  /**
   * What it costs in farm chemicals to lift soil by a whole point (0 to 1), in weeks of the farm's normal revenue at
   * reference prices. With the catalog's wear per harvest this makes holding soil steady cost about 1.5% of revenue.
   */
  soilRestoreWeeksOfRevenue: 12,
  /** The most soil a farm can win back in one week with chemicals. */
  soilMaxRestorePerWeek: 0.01,
  /** Farm labor to spread the chemicals, as a share of their value. Paid as wages. */
  soilRestoreLaborShare: 0.25,
  /** Soil a resting field wins back each winter week, up to the grade it was prospected at. */
  fallowRecoveryPerWeek: 0.0025,
  /** Computer-run farms hold their soil at this level. */
  aiSoilFloor: 0.65,
  /**
   * True takes machinery off crop farms: nothing to buy or repair, a build price without the machine set, and the machinery
   * share of crop quality spread over the other parts. Drenin tried this on 2026-12-30 and then asked for machines back, so
   * that a farm has machines wearing and depreciating beside its soil. Kept as a switch.
   */
  farmsHaveNoMachines: false,
  /**
   * Years of full work that take completely neglected soil from the grade the land was found at down to nothing.
   * 0 uses the catalog's wear per harvest instead.
   */
  soilLifeYears: 10,
  /**
   * Share of a normal crop a field still grows once its soil is truly at nothing. Above nothing the harvest is full and only
   * quality falls (the PRD's rule); 1 switches the cut off.
   */
  deadSoilYield: 0.6,
  /** Share of a crop's selling price that is spent while it grows and so sits in the field until harvest. Used by the balance solver. */
  cropCarryCostShare: 0.85,
  /** Land grade the balance solver and computer-run farms take as typical. */
  typicalSoil: 0.65,
  /** Years of normal output in an average deposit. Each find is between the two spread factors times this. */
  reserveYears: 12,
  reserveSizeSpread: [0.6, 1.4] as [number, number],
  /** Forests and fishing grounds grow back: each week this share of a normal week's take returns, up to the full stock. */
  regrowthShare: { R2: 1, F9: 1 } as Record<string, number>,
  /** A living stock starts with this many years of normal take in it. */
  renewableYears: 4,
  /** Below this share of the deposit left, output falls in step with what remains. */
  reserveTailShare: 0.15,
  /** The best of a deposit is dug first: its grade has lost this share by the time it is empty, slowly at first. */
  gradeFade: 0.3,
  /** Finding and opening a new deposit costs this share of the building's price, and takes this many weeks. */
  prospectCostShare: 0.25,
  prospectTicks: 4,
  /** A building set to prospect by itself orders the search when this share of the deposit is left. */
  autoProspectAt: 0.2,
  /** How much power households want by season [Spring, Summer, Autumn, Winter]; averages 1 over the year. */
  powerSeasonDemand: [0.92, 1.1, 0.9, 1.08] as [number, number, number, number],
  /** A plant's peaker reserve adds this share to its output while switched in, burning this multiple of the usual fuel on the extra. */
  peakerExtra: 0.3,
  peakerFuelMult: 1.6,
  /** Computer-run plants switch their reserve in once the city's going price is this far above their own ask. */
  aiPeakerTrigger: 1.03,
  /** Catalog inputs marked optional that the game treats as required (a power plant must burn gas). */
  requiredOptionalInputs: { E3: ['E2'] } as Record<string, string[]>,
  recipeOverrides: {} as Record<string, { assetTurnover?: number; laborShare?: number; targetRoic?: number; /** Hand-set multiplier on the catalog's input quantities, replacing the solved one. */ inputScale?: number }>,
};

export type Tuning = typeof K;
/**
 * Weekly wear of a machine at normal hours, as a share of a standard machine's quality. `condition` is the machine's
 * quality against the standard (1 = K.marketQuality): the lower it stands the faster it goes, and a better machine wears
 * slower. Scaled so that a neglected standard machine takes 1 / wearPerShiftTick weeks from new to nothing.
 */
export function wearRateAt(condition: number): number {
  const a = K.wearAccel;
  const base = a > 1e-9 ? (K.wearPerShiftTick * Math.log(1 + a)) / a : K.wearPerShiftTick;
  return base * Math.max(K.wearMinFactor, 1 + a * (1 - Math.max(0, condition)));
}
/** Hours a machine of this quality carries, against a rated one: none once it has worn to nothing. */
export function machineHoursAt(q: number): number {
  return q > K.machineBrokenQ ? Math.pow(q / K.machineRatedQ, K.machineHoursExp) : 0;
}
let service: number[] | null = null;
/**
 * The work left in a machine of this quality against a new standard one: the hours it will carry before it wears to
 * nothing. This is what a machine below standard is worth, so a worn machine and a cheap new one of the same quality
 * cost the same, and the worth reaches nothing at nothing.
 */
export function machineWorkLeft(q: number): number {
  if (!service) {
    service = [0];
    for (let i = 1; i <= 1000; i++) { const x = (i - 0.5) / 10; service.push(service[i - 1] + (0.1 * machineHoursAt(x)) / (K.marketQuality * wearRateAt(x / K.marketQuality))); }
  }
  const at = (x: number): number => service![Math.round(Math.min(100, Math.max(0, x)) * 10)];
  return at(q) / at(K.marketQuality);
}
/** What machines cost a building a week, as a share of their value, at the default upkeep: parts plus wearing them out. */
export function machineCostRate(): number {
  return K.wearPerShiftTick * (1 - K.defaultUpkeep * K.machineUpkeepMaxUndo * (1 - K.machineRepairCostShare));
}
/** Bumped whenever K is edited at runtime so derived tables rebuild. */
export const tuningVersion = { n: 0 };
export function touchTuning(): void {
  tuningVersion.n++;
}
