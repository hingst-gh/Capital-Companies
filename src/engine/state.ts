import type { FeatureId } from '../data/features.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { newLedger, post } from './ledger.ts';
import { returnLot, setGrade, unblend } from './lots.ts';
import type { Ledger, CashFlows } from './ledger.ts';
import type { City, DistrictId } from '../data/cities.ts';
import { ensureDistricts, publishLand, recountLand } from './districts.ts';
import { newCities, refreshEconomy } from './economy.ts';
import type { CityEconomy, Government } from './economy.ts';
import type { HaulBook } from './routes.ts';
import { seedRivals } from './rivals.ts';
import type { AbsenceRecord, AbsenceTerms } from './absence.ts';
import type { Rest } from './statements.ts';
import type { Executives } from './executives.ts';
import type { ExecRole } from '../data/executives.ts';
import type { StorePrestige } from './prestige.ts';
import { ensureCapital } from './capital.ts'; // capital-markets:
import type { CapitalBook, Portfolio } from './capital.ts'; // capital-markets:
import type { BondStandingOrder } from './offers.ts'; // capital-markets:
import type { CreditFile } from './credit.ts'; // capital-markets:
import type { DealBook } from './deals.ts';
import type { MergedYear } from './takeover.ts'; // capital-markets:
import { ensureHouseholds } from './owners.ts';
import type { OwnerCity } from './owners.ts';
import { ensureGround } from './survey.ts';
import type { GrantRecord } from './grants.ts';
import type { Founder } from './skills.ts';
import { SPANS, newFounder } from './skills.ts';
import { humanNameRefusal, linkCompany, takeCompanyId, takeFounderId, worldOf } from './realm.ts';
import { RECIPES } from '../data/recipes.ts';

export type Stance = 'budget' | 'standard' | 'elite';

export type Tenure = 'buy' | 'rent';
/** A company's land in one place. Part of it can be bought and part rented. */
export interface LandHolding {
  district: DistrictId;
  /** Units bought, and what they cost in cents. The costs of all holdings add up to the ledger's `land`. */
  owned: number;
  cost: number;
  /** Units rented, and the rent for one of them for a year, in cents. It is repriced every week. */
  rented: number;
  rent: number;
}
/** Land with no building on it. */
export interface Plot extends LandHolding {
  id: number;
  city: number;
  /** The week it became idle. */
  since: number;
  /** The price its owner asks for it on the public list, in cents, and the id of that offer. Another price is another offer with an id of its own. */
  ask?: number;
  offerId?: string;
  /** Land bought from another company: who sold it (`keyOf`) and the cents paid. That company cannot buy it back for less, and the tax on idle land goes by this price when it is above the land's value. */
  from?: string;
  paid?: number;
  /** What a survey found here. A building of this kind takes the grade and the deposit as they are, with no dice. */
  find?: { recipe: ProductId; grade: number; reserve?: number; /** What is held of the survey's fee, in cents. */ fee?: number };
}
/** One plot of a round of searches. Its result is fixed when it is ordered and is shown once the round is back; then it waits for the review. */
export interface Survey {
  id: number;
  city: number;
  recipe: ProductId;
  /** Its part of the round's fee, in cents, held in the ledger's `surveys`. Surveys from before rounds were expensed at once and have none. */
  fee?: number;
  ticksLeft: number;
  grade: number;
  /** What the deposit holds, in milli-units. */
  reserve?: number;
}
/** A find on the public list that nobody owns: whoever takes the land gets it as it is. It is gone in the week `until`. */
export interface ListedFind { id: number; city: number; recipe: ProductId; grade: number; reserve?: number; until: number }

/** A week of a company's research on one product: its own level after it, and its part of all research done on that product that week. Both in whole points of 100. */
export interface ResearchWeek { tick: number; own: number; share: number }

/** One licence a maker used in a week: the company it is from, the milli-units made under it, the research quality it gave, the royalty a unit and all that was paid, in cents. */
export interface LicenceUse { from: string; units: number; quality: number; royalty: number; paid: number }
/** A week of a maker that was looking for licences on a product: milli-units made, and the research quality that went into them on average, licensed or its own. */
export interface LicenceWeek { tick: number; made: number; quality: number; used: LicenceUse[] }
/** All a maker ever made of a product under licences and paid for them, in milli-units and cents, and the last week in which it used any. */
export interface LicenceTotal { units: number; paid: number; last: { tick: number; units: number; paid: number } }
/**
 * What a company's offer of a licence on one product brought. `week`: what its labs could cover in that week and how much of it was used, in cents of
 * the licensees' output at reference prices, with the milli-units made and the royalties. `units` and `income` are the same since the company began.
 */
/** Research of a company that ended, which the government sells by sealed bids: its level on the scale of the bar, the lowest bid in cents, and the week before which it closes. */
export interface ResearchLot { id: number; product: ProductId; level: number; least: number; closes: number }
export interface RoyaltyRecord { week?: { tick: number; cover: number; used: number; units: number; income: number }; units: number; income: number }

export interface Facility {
  id: number;
  recipe: ProductId;
  /** The city the building stands in. It hires there, and what it cannot ship it sells there. */
  city: number;
  /** Weekly pay per Employee in that city, set each week from the local labor market. */
  wageRate?: number;
  /** Share of the Employees it wants that the city could supply this week (1 = all). */
  laborFill?: number;
  /** Share of each Employee's work that counts while the company is over its Complexity cap (1 = all of it). */
  laborValue?: number;
  level: number;
  /**
   * Upgrades in this building's slots. `ticksLeft` weeks until one works (or, with `leaving`, until it is gone);
   * `v` is what was paid for it, inside `book`. Undefined on buildings from before upgrades and on computer-run blocks,
   * which keep the old rules (direct selling and full machine room for all).
   */
  features?: { id: FeatureId; ticksLeft: number; v: number; leaving?: boolean }[];
  /** Share of the crew's work hours rented software did this week (AI integration), and how much of the software computerization needs was rented (0 to 1). */
  aiLive?: number;
  compLive?: number;
  /** Identical buildings run as one block. Computer-run companies use blocks; a player's building is 1. */
  count?: number;
  /** Employees as a percent of the recipe's normal crew for this level (100 = normal). */
  staffPct: number;
  /** Automation level, 0 to K.automationMaxLevel. Each level cuts work hours per unit. */
  automation: number;
  /** Machines bought beyond the building's normal set. They spread the same hours over more machines. */
  extraMachines: number;
  /**
   * The machines installed, each group wearing on its own: how many, their quality, their condition 0 to 1.
   * Present on a player's building, which is built empty. `condition` and `machineQ` are then the pooled averages.
   */
  machines?: { n: number; /** Its quality now: the one number that sets its hours, wear and worth. */ q: number; /** Old saves only: condition, folded into q on load. */ c?: number; /** Quality points worn this week, before upkeep. */ w?: number; /** What one of them cost, in cents. */ v?: number; /** Depreciation charged on the group so far, in cents. */ d?: number }[];
  /**
   * Enterprise SaaS for a building that runs on computers: percent more hours than its working computers carry that it may
   * cover with rented seats, and the Employees' worth of seats live this week. A top-up, never a stand-in for computers.
   */
  saasPct?: number;
  saasLive?: number;
  /** Machines this building should hold. It buys up to this many at the week's close, within its own limits. */
  machineWant?: number;
  /** Replace machines that fall under this quality, trading them in. Undefined = the default, 0 = never. */
  replaceBelowQ?: number;
  /** Machines to trade in for new ones at the coming week's close, weakest first. */
  replaceNow?: number;
  /** Machines traded in for new ones at the last close. */
  traded?: number;
  /** Average quality of the machines installed. */
  machineQ?: number;
  /** This building's own limits when it buys machines or parts: lowest quality to accept, highest price per unit in cents. */
  machineMinQ?: number;
  machineMaxPrice?: number;
  stance: Stance;
  paused: boolean;
  /** Of a lab: the product it researches. Without one its crew has nothing to work on. */
  researching?: ProductId;
  /** Of a lab whose product was changed since the last week: what it worked on in it, or null for nothing. Gone once the next week has run. */
  workedOn?: ProductId | null;
  /** Machinery condition, 0 to 1. */
  condition: number;
  /** Prospected site grade (deposit, soil, location or capital fit), 0.3 to 1. */
  site: number;
  buildTicksLeft: number;
  /** Closed for retooling: what it will make, at which level, and the weeks left. Until then it counts as what `recipe` says (see switching.ts). */
  retool?: { to: ProductId; level: number; left: number };
  /** Gross book value in cents. */
  book: number;
  accumDep: number;
  /** The land it stands on, for a player's building. A computer-run block's land is worked out from the block (see `blockUnits`). */
  land?: LandHolding;
  /** A farm's harvest against a normal one in this climate, set each week, and the mark of a farm from before climates counted. */
  climateFit?: number;
  legacyClimate?: boolean;
  maintFloor: number;
  /** Use optional inputs: farm chemicals, or the premium inputs of a product that has them (`hasOptional`). */
  useOptional: boolean;
  /** What its premium inputs did last week, in a player's building that used them: the quality points they added, what they cost with their freight, in cents, and the share of the units they reached. */
  premium?: { lift: number; cost: number; cover: number };
  lastUtil: number;
  lastQuality: number;
  lastNote: string;
  /** How well a building that sells to households is thought of (prestige.ts). Left out before it has sold anything, and on all others. */
  prestige?: StorePrestige;
  /** Of a player's store: goods of less than this quality are sold off as clearance. Left out: none are. */
  clearBelow?: number;
  /**
   * Crops in the ground: one lot for each week of growing, oldest first. What they cost so far is part of inventory.
   * `share` is how much of that week's full work was done (1 = all the fields were tended).
   */
  crop?: (Holding & { share?: number })[];
  /** The week until which a building put up on unsurveyed ground sells for less (see `searchOwed`). */
  unsurveyed?: number;
  /** A farm's soil today, 0 to 1. It starts at the grade the land was prospected at. */
  soil?: number;
  /** The soil level the farm buys chemicals to hold (0 or unset: none), and the most it may spend on them in a week, in cents. */
  soilFloor?: number;
  chemCap?: number;
  /** Rest the fields in winter: nothing is tended, the crew is on the paused rate and the soil wins some back. */
  winterFallow?: boolean;
  /** Set by the tick for the week: the fields are resting. */
  resting?: boolean;
  /** What is left in the deposit and what it held when found, in milli-units, and the number of sites that was sized for. */
  reserve?: number;
  reserve0?: number;
  reserveSites?: number;
  /** What finding this deposit cost, in cents. It is written down as the deposit is dug, on top of ordinary depreciation. */
  depositCost?: number;
  /** Deposit written down this week and not yet booked, in cents. */
  depletionDue?: number;
  /** The number of sites a computer-run block's fields were sown for. */
  cropSites?: number;
  /** A search for a new deposit under way: weeks left, and the grade and size it will find. */
  prospect?: { ticksLeft: number; site: number; reserve: number; cost?: number };
  /** Order the next search without being asked once the deposit runs low. */
  autoProspect?: boolean;
  /** A power plant's reserve: switched in while the city's going price is at or above `minPrice` (cents per MWh). */
  peaker?: { on: boolean; minPrice: number };
  /** Set by the tick for the week: the reserve is switched in. */
  peaking?: boolean;
  /** Cumulative site-level results since the site was built (see sites.ts for the rule). */
  pnl: SitePnl;
  /** Site results as they stood a week ago, for last week's unit cost. */
  pnlPrev?: SitePnl;
}

/**
 * Per-building results. Output and materials are valued at the market price of the week they were
 * made or used, so a site that feeds another of your sites is judged as if it sold at market.
 * Admin overhead, interest and income tax stay at company level and are never allocated.
 */
export interface SitePnl { output: number; materials: number; wages: number; maintenance: number; depreciation: number; propertyTax: number; /** Rent on its land. Missing on saves from before land. */ rent?: number }
export const zeroSitePnl = (): SitePnl => ({ output: 0, materials: 0, wages: 0, maintenance: 0, depreciation: 0, propertyTax: 0, rent: 0 });
/** Site results, tolerating saves made before they were tracked. */
export function sitePnlOf(f: Facility): SitePnl { return (f.pnl ??= zeroSitePnl()); }

/**
 * What every unit of a lot has: its quality, 0 to 100, and the research points that are a part of it, 0 to 100, which fall behind as the bar advances (`ageStock`).
 * Left out when there are none, as in goods made by the computer or before anybody had researched them. Both are averages where lots were joined (`lots.ts`).
 */
export interface Grade { quality: number; rp?: number }
/** A lot: milli-units, all of its cost in cents, and what its units are like. */
export interface Holding extends Grade { qty: number; cost: number }

/**
 * Machines a player took out of a building and put on the market (usedMachines.ts). Their worth on the books stands in inventory meanwhile. They
 * are offered at the market price for their quality as it is each week, so there is no price here. They do not wear and are not written down.
 */
export interface UsedMachines {
  id: number;
  /** The machine product. */
  product: ProductId;
  /** What is left of it, in milli-units, and the milli-units in one machine of the building they came from. */
  units: number; each: number;
  q: number;
  /** In cents: what they stand at in inventory, and what had been written off them before. The two add up to what was paid. */
  cost: number; dep: number;
  /** The week they were listed. Weeks the company stands still do not count. */
  since: number;
  /** The building they came from, and the city they ship from. */
  from: number; city: number;
}

export interface ProductPolicy {
  /** Sell surplus stock on the exchange. */
  sell: boolean;
  /** Ask relative to the quality-adjusted market price, as a fraction (-0.05 = 5% under). */
  askOffset: number;
  /** A new offset published for the next cycle. */
  pendingAskOffset: number | null;
  allowImport: boolean;
  /** A fixed asking price per unit in cents, whatever the market does. Computer-run companies price from cost this way. */
  askPrice?: number;
  /** A fixed price published for the next cycle; null clears it. */
  pendingAskPrice?: number | null;
  /** The same, by city, for what sells only where it is made. */
  cityAsk?: Record<number, number>;
  /** A player's own offset on a city's going price for a service, where it differs from the company-wide one; and edits waiting to publish. */
  cityOffset?: Record<number, number>;
  pendingCityOffset?: Record<number, number | null>;
  /** Weeks of unsold output to hold before the buildings stop making it. Unset means the default. */
  stockWeeks?: number;
  /** In our stores: markup on what the good cost us (0.33 = a third on top). Unset means the going price for the quality. */
  shelfMarkup?: number;
  /** Computer-run stores: cents added to what a unit cost, so each unit carries its share of the store's running cost. */
  shelfAdd?: number;
  /** In our stores: a fixed shelf price per unit in cents. Wins over the markup. */
  shelfPrice?: number;
  /** A maker's choice to sell this good straight to households as well as to companies. Unset means yes. */
  direct?: boolean;
  /** Markup on our wholesale price when selling straight to households. Unset means the default. */
  directMarkup?: number;
  /** Money spent on ad campaigns for this good each week, in cents. */
  adBudget?: number;
  /** Shelf and direct price changes the player has published; they take effect at the next tick, like any public price. */
  pendingRetail?: { shelfMarkup?: number | null; shelfPrice?: number | null; direct?: boolean; directMarkup?: number } | null;
  /** The royalty a unit, in cents, for which others may make the product with our research (licences.ts). Unset: no licence is offered. And a change published for the next cycle; null ends the offer. */
  royalty?: number;
  pendingRoyalty?: number | null;
  /** As a maker of it: the highest royalty a unit to pay for a licence, in cents, and the lowest research quality to accept. Without the first no licence is used. */
  maxRoyalty?: number;
  minResearch?: number;
}

export interface Flow { produced: number; sold: number; bought: number; imported: number; revenue: number; avgPrice: number; /** Part of `bought` that came straight from another company's stock. */ direct?: number; /** Part of `direct` that was another player's used machines. Nobody made them this week, so they move no price. */ used?: number; /** Freight paid to bring this week's purchases in, in cents. */ freightIn?: number; /** Revenue restated at standard quality, for the market price. */ norm?: number; /** Part of `sold` that the government bought. It moves no market price. */ gov?: number; /** Units sold to households through our stores, and what they paid. */ retail?: number; retailRevenue?: number }

/** Buying limits for one input of one building type. Unset means no limit. */
export interface BuyLimit { /** Highest price per unit to pay, in cents. */ maxPrice?: number; /** Lowest quality to accept. */ minQ?: number; /** Highest price to pay once restated at standard quality, in cents. Used by computer-run stores. */ maxValue?: number }

/** The stock a building type holds of a good: once less than `min` is left it buys up to `max`. Milli-units. */
export interface StockTarget { min: number; max: number }
/** The last weeks of a good, oldest first: milli-units sold or used, and 1 where the stock ran out. */
export interface StockWeeks { sold: number[]; out: number[] }

/** One week of selling a product: what we asked, the market price, and how much of what we made sold. */
export interface SaleWeek { tick: number; offset: number; price: number; market: number; made: number; sold: number; /** Direct cost per unit made that week (inputs at market price, wages, upkeep, depreciation, property tax); 0 if nothing was made. */ cost?: number }

/** What a company sold of each product over a month: milli-units, and whole cents. A store's sales stand under the store. */
export type MonthSales = Partial<Record<ProductId, { units: number; revenue: number }>>;
/**
 * Realm-wide: milli-units of each product bought by anyone from anyone in a month. Every company's purchases, from companies and from the
 * exchange, and what companies sold to households, the government and the exchange. Imports and repairs by contract are not in it, nor is
 * what a company used of its own make. `now` runs since the last month end, null in a save in which that month began uncounted; `closes` has the last two.
 */
export interface MonthTraded { now: Partial<Record<ProductId, number>> | null; closes: { tick: number; units: Partial<Record<ProductId, number>> }[] }
export interface Snapshot { tick: number; ledger: Ledger; cf: CashFlows; /** The sales of the month this closes. They add up to its revenue, less what others paid for freight on its lanes, use of its terminals and licences on its research. Missing at the start of the books and in closes from before shape 7. */ sales?: MonthSales; /** What a person's company bought of each product in that month from companies and the exchange, in milli-units: not imports. Only the last two closes have it. */ bought?: Partial<Record<ProductId, number>>; /** Cumulative site results by facility id. */ sites?: Record<number, SitePnl>; /** Gross book value by facility id, to see what was spent on each building in a period. */ books?: Record<number, number> }

export type { ExecRole };
export interface Exception {
  level: 'info' | 'warn' | 'bad';
  /** The C-suite seat (or its free clerk) raising it. */
  role: ExecRole;
  /** Short headline. */
  text: string;
  /** One plain sentence on why it matters. */
  note: string;
  /** Money at stake in cents, if known. `perWeek` marks a weekly run-rate. */
  amount?: number;
  perWeek?: boolean;
  facilityId?: number;
  product?: ProductId;
  /** The id of the machines on the market that it is about (`usedMachines`). `amount` is then what they would fetch at once. */
  listing?: number;
}

export const DEFAULT_COMPANY_NAME = 'My Company';
/** Why a company cannot be called this, or null. */
export function companyNameRefusal(name: string): string | null {
  const n = [...name].length;
  return n < 3 || n > 32 ? 'A company name has 3 to 32 characters'
    : !/^[\p{L}\p{Nd} &.,'-]+$/u.test(name) ? "A company name can use letters, digits, spaces and & . , ' -"
    : null;
}
/** One sale of stored goods from a company to another. Freight, which the buyer pays the carriers, is not in it. */
export interface Trade {
  tick: number;
  /** The two companies, by id. */
  seller: string; buyer: string;
  product: ProductId;
  /** In milli-units, as all quantities. */
  units: number;
  /** Whole cents per unit, before freight. */
  price: number;
  quality: number;
  /** The going price that week for standard quality, in whole cents per unit. */
  market: number;
}
/**
 * What a company bought and sold between two ticks (Source Now). The tick that follows starts from it, so an early trade shows once
 * in that week's figures and is charged admin overhead and income tax like any other. Gone once that tick has begun.
 */
export interface EarlyWeek {
  flows: Partial<Record<ProductId, Flow>>;
  /** Revenue that admin overhead is charged on, and the profit or loss already in the ledger, in cents. */
  revenue: number; pretax: number;
  /** Units sold, as in `lastLocal`. */
  soldLocal: Record<string, number>;
  /** What this company bought from others. */
  trades: Trade[];
  /** By product: what other companies had to spare before this company's first early purchase, and how much of it it has taken, in milli-units. */
  took: Partial<Record<ProductId, { spare: number; units: number }>>;
}
/** One week of a company that limits what automations may borrow. All in cents. */
export interface CreditWeek {
  /** What automations would have bought and could not pay for within the limit. */
  short: number;
  /** Drawn on the credit line this week for what automations bought, and for what had to be paid: wages, power, freight, rent, overhead, interest. */
  auto: number; fixed: number;
  /** All that automations have drawn and that is still owed. */
  owed: number;
}
/** What one building made before its week, after Source Now (see quickstart.ts). The tick puts the inputs back and makes the goods in the ordinary way. */
export interface AheadBatch {
  facility: number; product: ProductId; city: number;
  /** The goods as they went into stock, and what there was of the product before: null for nothing at all. */
  goods: Holding; was: (Grade & { qty: number }) | null;
  /** The stock used up, with what came out of each city. */
  used: { id: ProductId; lot: Holding; at: number[] }[];
}
/** What a company is called. The books know it by its id, so a new name changes nothing there. */
export const companyNameOf = (s: GameState): string => s.name ?? DEFAULT_COMPANY_NAME;

/** The shape of saved games this version writes. Raise it together with a new entry in `UPGRADES` (migrate.ts). */
export const SAVE_SCHEMA = 28;

export interface GameState {
  /** The shape this game was saved in, on the player's own state only. Missing in saves from before shapes were numbered (0). */
  schema?: number;
  tick: number;
  /** Names this company in every book and record. Given by the world (`takeCompanyId`), never used again for another one. It stays through a reset; a successor gets its own. */
  id: string;
  /**
   * Who runs it. A computer-run company has its settings in `ai`. Tests also have companies of kind 'human' with an `ai`: the computer moves them,
   * but other players' rules hold for them (no limit on what one owner may hold, and they can be taken over).
   */
  kind: 'human' | 'computer';
  /** What people read. Not unique. A player's choice stays through a reset. */
  name: string;
  /** On the realm: the numbers of the next company and founder to join and of the next offer of land, and what companies that no longer exist were called, by id. */
  nextCompanyId?: number;
  nextFounderId?: number;
  nextLandOfferId?: number;
  gone?: Record<string, string>;
  rng: number;
  ledger: Ledger;
  cf: CashFlows;
  personal: { cash: number; invested: number; dividends: number; /** capital-markets: the founder's own securities. */ portfolio?: Portfolio };
  /** capital-markets: this company's credit rating. */
  credit?: CreditFile;
  /** capital-markets: the realm's investor pool, bonds and listings, shared by every company. */
  capital?: CapitalBook;
  /** The player's skills, learning speeds and reset record. They belong to the person, not the company. */
  founder?: Founder;
  /**
   * What belongs to the player's account and outlives a complete wipe. The multiplayer server keeps this in its own account table
   * and puts it here each time it reads the world (`recallAccounts`); a game on one device has no server, so this is the only place.
   */
  account?: { /** How often the player has wiped everything, and the tick of the last time. */ wipes: number; lastWipeTick?: number; /** What was drawn from this player's grant reserve. Absent while it is full. */ grants?: GrantRecord };
  /**
   * How much the tick's automatic buying (stock, machines, repairs, soil, software, ads) may have drawn on the credit line and still owe, in
   * cents, before it spends cash only. What the player or a fixed cost drew does not count (see `creditWeek.owed`). Unset means the whole
   * line. What has to be paid may always use all of it.
   */
  autoCredit?: number;
  /** What the last week did under that limit. Only while one is set. */
  creditWeek?: CreditWeek;
  /** Trades made since the last tick, which the coming tick counts. */
  early?: EarlyWeek;
  /** Goods made since the last tick, at most one week's at each building, which the coming tick takes back. */
  ahead?: AheadBatch[];
  /** The company's hired executives (executives.ts), and last week's wages and what they were paid on top. Left out while every seat is a clerk's. */
  execs?: Executives;
  execWeek?: { wages: number; pay: number };
  facilities: Facility[];
  nextFacilityId: number;
  /** Land held with no building on it. */
  plots?: Plot[];
  nextPlotId?: number;
  /** Searches for land under way, and finds not claimed yet. */
  surveys?: Survey[];
  nextSurveyId?: number;
  /** Total sites ever built, used for the k-th site capex step. */
  inv: Partial<Record<ProductId, Holding>>;
  /** This company's research by product, as a share of the bar (see research.ts). Left out where it has none. Above 1 only while it is frozen. */
  research?: Partial<Record<ProductId, number>>;
  /** The weeks behind it, oldest first, up to K.research.historyWeeks of them. Only on a player's company. */
  researchLog?: Partial<Record<ProductId, ResearchWeek[]>>;
  /** Licences on others' research used last week, by product made, and what our own offers of them brought. Left out where there are none. */
  licences?: Partial<Record<ProductId, LicenceWeek>>;
  royalties?: Partial<Record<ProductId, RoyaltyRecord>>;
  /** What licences on others' research came to since the company began, by product made. Left out where it never used one. */
  licensedIn?: Partial<Record<ProductId, LicenceTotal>>;
  /**
   * Research that changes hands (researchSale.ts), in cents, and each left out while there is none: the price asked for ours, what the books still carry of what was
   * bought and what it cost, all we ever spent on it, our sealed bids by lot with the week they were made in, and what we are told after the coming week.
   */
  researchOffers?: Partial<Record<ProductId, number>>;
  researchBook?: Partial<Record<ProductId, { cost: number; book: number }>>;
  researchSpent?: Partial<Record<ProductId, number>>;
  researchBids?: Record<number, { cash: number; at: number }>;
  researchNews?: Exception[];
  /** Where each product's stock sits: milli-units per city. Sums to the holding's quantity. */
  invAt?: Partial<Record<ProductId, number[]>>;
  /** Machines on the market, oldest first. Only on a player's company, and only while there are any. */
  usedMachines?: UsedMachines[];
  nextUsedId?: number;
  policy: Partial<Record<ProductId, ProductPolicy>>;
  market: {
    pressure: Partial<Record<ProductId, number>>;
    price: Partial<Record<ProductId, number>>;
    history: Partial<Record<ProductId, number[]>>;
    /** Going price by city (standard quality) for what sells only where it is made. Unset cities use the realm price. */
    cityPrice?: Partial<Record<ProductId, number[]>>;
    /** How full the realm's computer-run makers of each good ran over about the last year: output over best-case capacity. */
    runRate?: Partial<Record<ProductId, number>>;
  };
  flows: Partial<Record<ProductId, Flow>>;
  tax: { ytdPretax: number; ytdAccrued: number; graceTicksLeft: number };
  taxLoan: { ticksLeft: number; rate: number };
  /** capital-markets: the terms of the loan that closed a takeover (its balance is in the ledger), the goodwill written off each week, and the last year of companies bought. */
  takeoverLoan?: { ticksLeft: number; rate: number };
  goodwillWeekly?: number;
  merged?: MergedYear[];
  /** The terms of what the government lent while the player was away, what happened in that time, and every time the company has stood still. */
  absenceLoan?: AbsenceTerms;
  absence?: AbsenceRecord;
  rests?: Rest[];
  /** capital-markets: bonds of other companies this company holds, by bond, and what it buys by itself. */
  bondsOwned?: Record<number, { face: number; cost: number }>;
  bondOrder?: BondStandingOrder;
  /** capital-markets: products whose last computer-run maker was taken over, and when. */
  orphaned?: Partial<Record<ProductId, number>>;
  /** The realm's cities, generated once from the seed. */
  cities?: City[];
  /** This week's jobs, wages, income and demand per city. */
  econ?: CityEconomy[];
  gov?: Government;
  /** Households that live off company profits, by city. Shared by every company in the realm. */
  owners?: OwnerCity[];
  /** Set on computer-run companies. */
  ai?: { domain: string; /** Times its owners had to refinance it. */ rescues?: number; /** Its makers take the premium inputs of every product that has them (`choosePremiumMaker`). */ premium?: true };
  /** The other companies in the realm: the computer-run ones, and those of other people, which have no `ai`. They live inside the first player's state and share its cities and markets. */
  rivals?: GameState[];
  /** The week a player first sold each product that no computer-run company makes; rivals enter some time after. */
  /** The going shelf price of each household good at standard quality, averaged from what stores and makers actually charged. */
  /** Inputs already used on service work that did not sell; next week's work uses them first. */
  wip?: Partial<Record<ProductId, Holding>>;
  /** The player's last year of weekly sales by product, to judge what a price change did. */
  salesLog?: Partial<Record<ProductId, SaleWeek[]>>;
  shelf?: Partial<Record<ProductId, number>>;
  /** What our marketing has built up for each good, in cents of campaigns still remembered. It fades each week. */
  brand?: Partial<Record<ProductId, number>>;
  /** Realm-wide: how much marketing by every seller has lifted each good's share of household spending (0 = none). */
  adLift?: Partial<Record<ProductId, number>>;
  firstSale?: Partial<Record<ProductId, number>>;
  /**
   * Realm-wide, by mineral: units dug lately (searches count as digging too) and units the realm needed, both fading over
   * `LAND.findPeriod` weeks, and the weekly need when the realm opened (see survey.ts).
   */
  ground?: Partial<Record<ProductId, { open: number; taken: number; need: number }>>;
  /** Finds companies have passed on, open to all. It belongs to the realm and outlives a company. */
  listed?: ListedFind[];
  nextListedId?: number;
  /** The most plots this founder can have surveyed in one round. Left out: `LAND.surveyPlots`. It outlives a reset. */
  surveyLimit?: number;
  /** Each city's jobless share against the realm's when people first settled there (see migration.ts). */
  usualIdle?: number[];
  /** Jobs with employers outside the catalog (landlords, clinics, schools), per city and labor tier. */
  otherJobs?: [number, number, number][];
  /** By city and labor tier: the smoothed share of the tier's shopping that went unmet. Drives wage demands. */
  basketGap?: [number, number, number][];
  /** Each city's people when the realm opened; population scales from here as companies come and go. */
  popBase?: [number, number, number][];
  /** People in the realm on top of the opening population. */
  popExtra?: number;
  /** Other players' companies the realm is sized for, each taken at its full Complexity cap (testing waves of joiners). */
  standIns?: number;
  /** The player has been away for long, so the company stands still (see freeze.ts). It holds no people in the realm. */
  frozen?: boolean;
  /** Units of each local service this company sold last week, by `city:product`. New shops build custom from here. */
  lastLocal?: Record<string, number>;
  /** Units all companies offered households this week, by product. */
  offered?: Partial<Record<ProductId, number>>;
  /** What households and companies wanted of each product this week (realm-wide). */
  wanted?: Partial<Record<ProductId, number>>;
  /** What changed hands of each product by month, for the part of it a company bought. Missing until the first week is played. */
  monthTraded?: MonthTraded;
  /** Every company's weekly input needs added up, by product, in milli-units. */
  realmNeeds?: Partial<Record<ProductId, number>>;
  /** Products for which a company that is not frozen holds research. Kept by `settleResearch`; left out while there are none. */
  researched?: Partial<Record<ProductId, true>>;
  /** On the realm: research the government is selling, left out while there is none. */
  researchLots?: ResearchLot[];
  nextResearchLotId?: number;
  /** Products some computer-run company makes. For these there is no outside buyer and the price comes from real sales. */
  realmMakers?: Partial<Record<ProductId, true>>;
  /** Realm-wide: weekly capacity of each product by city, over every company. Tells a maker how far its inputs and customers are. */
  realmSites?: Partial<Record<ProductId, number[]>>;
  /** The realm's freight book: price level, sea and air lanes, and this week's haulage. Shared by every company in the realm. */
  haul?: HaulBook;
  /** Milli-units of land freight this carrier can expect this week at its asking price, and what it hauled last week. */
  haulPlan?: number;
  hauled?: number;
  /** Fees each of our lanes earned last week, in cents, by lane id. */
  laneFees?: Record<number, number>;
  history: Snapshot[];
  /** Sales since the last month end, which the next close takes. Nobody else sees them before. */
  monthSales?: MonthSales;
  /** What a person's company has bought since the last month end (`Snapshot.bought`). Null until the next one in a save in which that month began uncounted. */
  monthBought?: Partial<Record<ProductId, number>> | null;
  exceptions: Exception[];
  parTicks: number;
  /** Weeks of inputs to keep on hand, by building type (what the building makes). Falls back to parTicks. */
  parByType?: Partial<Record<ProductId, number>>;
  /** Buying limits by `buildingType:input`. */
  buyLimits?: Record<string, BuyLimit>;
  /** Stock to hold in stores and other buildings that sell to households only, by `buildingType:good` (see stock.ts). The player sets it, and nothing else changes it while `stockAuto` is off. */
  stockTargets?: Record<string, StockTarget>;
  /** Set the targets to what the forecast suggests, every week. */
  stockAuto?: boolean;
  /** What those buildings sold and used, by the same keys. */
  stockLog?: Record<string, StockWeeks>;
  /** The engine's own, never a player's: stock follows last week's sales and full capacity, as it does in computer-run companies. For bots. */
  stockBySales?: boolean;
  lastAdminRate: number;
  /** On the realm: this week's sales between companies. Emptied as each week starts, and not saved. */
  trades?: Trade[];
  /** On the world: what players dealt with each other, for the operator's report alone (see deals.ts). Not saved, and never shown to a player. */
  deals?: DealBook;
}

export function newGame(seed = 1, opts: { personalCash?: number; injection?: number; cities?: number; rivals?: boolean; /** Start the founder with this industry expertise everywhere (K.expertiseHalf / 2 matches a computer-run company). */ expertise?: number; /** Start every management span at this level (K.skillStart is a new founder). */ spans?: number; /** What automations may draw on the credit line (`GameState.autoCredit`). `K.autoCreditStart` for a real player. */ autoCredit?: number; /** For bots: see `GameState.stockBySales`. */ stockBySales?: boolean } = {}): GameState {
  const s: GameState = {
    schema: SAVE_SCHEMA,
    tick: 0,
    id: 'c1', kind: 'human', name: DEFAULT_COMPANY_NAME,
    nextCompanyId: 2, nextFounderId: 1, nextLandOfferId: 1,
    rng: seed >>> 0 || 1,
    ledger: newLedger(),
    cf: { operating: 0, investing: 0, financing: 0 },
    personal: { cash: opts.personalCash ?? K.startingPersonalCash, invested: 0, dividends: 0 },
    facilities: [],
    nextFacilityId: 1,
    inv: {},
    policy: {},
    market: { pressure: {}, price: {}, history: {} },
    flows: {},
    tax: { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 },
    taxLoan: { ticksLeft: 0, rate: 0 },
    cities: newCities(seed >>> 0 || 1, opts.cities),
    gov: { wagesPaid: 0, benefitsPaid: 0, taxesReceived: 0 },
    history: [],
    exceptions: [],
    parTicks: K.parTicks,
    lastAdminRate: 0,
    ...(opts.autoCredit === undefined ? {} : { autoCredit: opts.autoCredit }),
    ...(opts.stockBySales ? { stockBySales: true } : {}),
  };
  ensureDistricts(s);
  startFounder(s, opts);
  refreshEconomy(s, false);
  ensureGround(s);
  if (opts.rivals !== false) seedRivals(s);
  recountLand(s);
  publishLand(s, { settle: true });
  ensureCapital(s); // capital-markets:
  ensureHouseholds(s);
  return s;
}
/**
 * Puts a new founder behind an empty company: beginner's skills, the starting money in their own pocket (`personal.cash`), the founding
 * deposit out of it, and the first days' boost. A new game, a joiner and a complete wipe all start here.
 */
export function startFounder(s: GameState, opts: { injection?: number; expertise?: number; spans?: number; /** Somebody who already has an id. */ founder?: Founder } = {}): void {
  s.founder = opts.founder ?? newFounder(takeFounderId(worldOf(s)));
  s.founder.welcomeUntil = s.tick + K.welcomeTicks;
  s.founder.run.startTick = s.tick;
  s.account ??= { wipes: 0 };
  if (opts.spans) { for (const k of SPANS) s.founder.skills[k] = opts.spans; s.founder.run.startSkills = { ...s.founder.skills }; }
  if (opts.expertise) for (const d of new Set(Object.values(RECIPES).map((r) => r.domain))) s.founder.expertise[d] = opts.expertise;
  const inj = Math.min(opts.injection ?? K.startingInjection, s.personal.cash);
  s.personal.cash -= inj;
  s.personal.invested += inj;
  post(s.ledger, { cash: inj, paidIn: -inj }, s.cf, 'financing');
  // The founding deposit counts toward what may go in untaxed; a realm set up with more than that starts with it cleared.
  s.founder.run.putIn = inj;
  if (opts.injection !== undefined) s.founder.run.freeIn = inj;
  s.history.push({ tick: s.tick, ledger: { ...s.ledger }, cf: { ...s.cf } });
}

/** Deterministic generator (mulberry32). Used only for prospecting rolls. */
export function nextRandom(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function policyOf(s: GameState, id: ProductId): ProductPolicy {
  let p = s.policy[id];
  if (!p) {
    p = { sell: false, askOffset: 0, pendingAskOffset: null, allowImport: true };
    s.policy[id] = p;
  }
  return p;
}

export function holdingOf(s: GameState, id: ProductId): Holding {
  let h = s.inv[id];
  if (!h) {
    h = { qty: 0, cost: 0, quality: K.marketQuality };
    s.inv[id] = h;
  }
  return h;
}

/** Undoes batches made ahead of the week, the last one first: the goods leave stock and the inputs are back as they were. */
export function takeBackBatches(c: GameState): void {
  for (const b of [...(c.ahead ?? [])].reverse()) {
    const h = c.inv[b.product]!, at = c.invAt;
    const rest = h.qty - b.goods.qty;
    const left = rest <= 0 || rest === b.was?.qty ? b.was ?? { quality: K.marketQuality } : unblend(h, b.goods, rest);
    setGrade(h, left.quality, left.rp);
    h.qty = rest; h.cost -= b.goods.cost;
    if (at?.[b.product]) at[b.product]![b.city] -= b.goods.qty;
    if (!b.was && h.qty === 0 && h.cost === 0) { delete c.inv[b.product]; delete at?.[b.product]; }
    for (const { id, lot, at: from } of b.used) {
      const x = holdingOf(c, id), row = c.invAt?.[id];
      returnLot(x, lot);
      if (row) from.forEach((n, i) => { row[i] = (row[i] ?? 0) + n; });
    }
  }
  delete c.ahead;
}

/** An empty company with no money and no buildings: a computer-run one with the trade it works in, or without one a person's. */
export function blankCompany(realm: GameState, name: string, domain?: string): GameState {
  const w = worldOf(realm), refused = domain === undefined ? humanNameRefusal(w, name) : null;
  if (refused) throw new Error(refused);
  const c: GameState = {
    tick: realm.tick, id: takeCompanyId(w), kind: domain === undefined ? 'human' : 'computer', name, rng: 1, ledger: newLedger(), cf: { operating: 0, investing: 0, financing: 0 },
    personal: { cash: 0, invested: 0, dividends: 0 }, facilities: [], nextFacilityId: 1, inv: {}, policy: {},
    market: realm.market, flows: {}, tax: { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 }, taxLoan: { ticksLeft: 0, rate: 0 },
    cities: realm.cities, econ: realm.econ, gov: realm.gov, ...(domain === undefined ? { founder: newFounder(takeFounderId(w)) } : { ai: { domain } }),
    history: [], exceptions: [], parTicks: K.parTicks, lastAdminRate: 0,
  };
  linkCompany(c, w);
  return c;
}
