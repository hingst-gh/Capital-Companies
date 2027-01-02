/**
 * Cities, jobs and household demand (supply web, piece 1).
 *
 * Every working person in a city is counted in exactly one place each week: a player company,
 * the other employers (a stand-in for AI corporations until piece 2), the government, or
 * unemployed. Company owners are counted beside them. Wages, benefits and what owners are paid out become household income, and households spend it in layers:
 * survival, comfort, then discretionary money whose mix shifts with how well off they are.
 * Everything here is a pure function of the state, so a tick stays deterministic.
 */
import { POWER, seasonalDemand } from './physical.ts';
import { RECIPES } from '../data/recipes.ts';
import { freightIndex, routeCents, terminalCrew } from './routes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { F } from '../data/finance.ts';
import { GOVERNMENT_BASKET, GOVERNMENT_SUPPLIED } from '../data/government.ts';
import { tunedRecipes } from '../data/balance.ts';
import { distanceKm, generateCities } from '../data/cities.ts';
import type { City } from '../data/cities.ts';
import { CONSUMER_PRODUCTS, FOOD_INDEX_PRODUCTS, HOUSEHOLD_BASKET, householdClasses, isConsumerProduct } from '../data/households.ts';
import type { SpendCategory } from '../data/households.ts';
import { STORE_RECIPES, isStore, merchOf, storesFor } from '../data/retail.ts';
import type { AbsenceBook } from './absence.ts';
import { crewKept, crewOf, staffPctOf } from './company.ts';
import { keyOf } from './credit.ts';
import { execCity } from './executives.ts';
import { humansOf, runningOf } from './realm.ts';
import type { Facility, GameState } from './state.ts';
import { backShare } from './statements.ts';

type Tier3 = [number, number, number];

export interface Spending { groceries: number; eatingOut: number; rent: number; utilities: number; transport: number; goods: number; services: number; saved: number }
export const zeroSpending = (): Spending => ({ groceries: 0, eatingOut: 0, rent: 0, utilities: 0, transport: 0, goods: 0, services: 0, saved: 0 });

export interface CityEconomy {
  /** Weekly wage per Employee by labor tier, in cents. */
  wage: Tier3;
  /** Share of each tier's shopping it could not do here lately (missing or priced out of reach), smoothed. */
  basketGap?: Tier3;
  /** Employees of the companies people run, by the tier of the work. */
  playerJobs: Tier3;
  /** People working for any company (player and computer-run), by the tier they were hired from. */
  companyJobs: Tier3;
  /** Households' weekly budget for each product, in cents. */
  budget: Partial<Record<ProductId, number>>;
  /** Cents households spent with companies this week, by product. */
  spent: Partial<Record<ProductId, number>>;
  otherJobs: Tier3;
  governmentJobs: Tier3;
  unemployed: Tier3;
  /** Weekly benefit paid to each unemployed person, in cents. */
  benefit: number;
  /** Weekly household income from wages, benefits and company profits, in cents, and the last of the three alone. */
  income: number;
  ownerIncome?: number;
  spending: Spending;
  /** Units households want this week at today's price, in milli-units. */
  demand: Partial<Record<ProductId, number>>;
  /** Units the player sold into this city this week (products that cannot be shipped). */
  sold: Partial<Record<ProductId, number>>;
  /** What the government spent on goods here this week, by product, freight included, in cents. */
  govBought?: Partial<Record<ProductId, number>>;
  /** The city's households by income group, richest first: how many, how well off, and what each will spend on every product. */
  groups?: HouseholdGroup[];
}
export interface HouseholdGroup { /** Id of the household class it belongs to. */ cls?: string; people: number; /** Income over the local cost of survival. */ wealth: number; budget: Partial<Record<ProductId, number>> }

/** Shelf value a store-batch can sell in a week, in cents of goods at reference shelf prices. */
export function storeThroughput(store: ProductId): number {
  return RECIPES[store].referenceUnitPriceCents / K.retailMarginRef;
}
/** Roughly what it costs to fill one new store's shelves, at reference prices: money a store needs on top of its building. */
export function shelfStockCost(store: ProductId): number {
  return Math.round((tunedRecipes()[store].capacityMilli / 1000) * storeThroughput(store) * K.merchWeeks / (1 + K.retailMarkupRef));
}
/** A good's reference shelf price: the catalog (wholesale) price plus the usual store markup. */
export function shelfRef(good: ProductId): number {
  return RECIPES[good].referenceUnitPriceCents * (1 + K.retailMarkupRef);
}

export interface Government { wagesPaid: number; benefitsPaid: number; taxesReceived: number; /** Land sold to companies, bought back from them, and rent they paid, in cents to date. */ landSales?: number; landBuybacks?: number; landRent?: number; /** capital-markets: restart grants to founders whose company failed, less what came back. */ grantsPaid?: number; /** Complete wipes: personal money that left the game with them, and the starting money handed out again, in cents to date. */ wipedOut?: number; wipeStarts?: number; /** Goods bought from companies, and the freight on them, in cents to date. */ purchases?: number; purchaseFreight?: number; /** Loans to companies whose players are away, and what it holds for them (absence.ts). */ absence?: AbsenceBook; /** This week's buying over all cities: milli-units, and cents paid to sellers and carriers. */ week?: Partial<Record<ProductId, { qty: number; paid: number; freight: number }>> }

export function newCities(seed: number, count = K.startingCities): City[] {
  return generateCities(seed, count, K.cities);
}

function marketPrice(s: GameState, id: ProductId): number {
  return s.market.price[id] ?? RECIPES[id].referenceUnitPriceCents;
}
/** Price of an average food item today: the base price moved by the grocery products' market prices. */
export function foodItemPrice(s: GameState): number {
  let r = 0;
  for (const id of FOOD_INDEX_PRODUCTS) r += marketPrice(s, id) / RECIPES[id].referenceUnitPriceCents;
  return K.foodItemCents * (r / FOOD_INDEX_PRODUCTS.length);
}
export interface LivingCosts { survivalFood: number; comfortFood: number; basicRent: number; midRent: number; survival: number; comfort: number }
export function livingCosts(s: GameState, city: City): LivingCosts {
  const fi = foodItemPrice(s);
  const survivalFood = K.survivalFoodItems * fi, comfortFood = K.comfortFoodItems * fi;
  const basicRent = K.basicRentCents * city.wageIndex, midRent = K.midRentCents * city.wageIndex;
  return { survivalFood, comfortFood, basicRent, midRent, survival: survivalFood + basicRent, comfort: comfortFood + midRent };
}

function lerpRow(wealth: number): { transport: number; goods: number; services: number; upgrade: number } {
  const rows = K.discretionary;
  if (wealth <= rows[0].wealth) return rows[0];
  for (let i = 1; i < rows.length; i++) {
    if (wealth <= rows[i].wealth) {
      const a = rows[i - 1], b = rows[i], t = (wealth - a.wealth) / (b.wealth - a.wealth);
      return { transport: a.transport + t * (b.transport - a.transport), goods: a.goods + t * (b.goods - a.goods),
        services: a.services + t * (b.services - a.services), upgrade: a.upgrade + t * (b.upgrade - a.upgrade) };
    }
  }
  return rows[rows.length - 1];
}
export function savingRate(wealth: number): number {
  const t = (wealth - K.saveFromWealth) / (K.saveFullWealth - K.saveFromWealth);
  return K.saveMax * Math.min(1, Math.max(0, t));
}

/** How one household with this weekly income spends it. All amounts in cents and they sum to the income. */
export function householdSpending(income: number, c: LivingCosts): Spending {
  const out = zeroSpending();
  const wealth = income / c.survival;
  out.saved = income * savingRate(wealth);
  const budget = income - out.saved;
  let food: number, housing: number, away = 0;
  if (budget <= c.survival) {
    food = budget * (c.survivalFood / c.survival);
    housing = budget - food;
  } else if (budget <= c.comfort) {
    const t = (budget - c.survival) / (c.comfort - c.survival);
    const extraFood = t * (c.comfortFood - c.survivalFood);
    away = extraFood * K.comfortFoodEatenOut;
    food = c.survivalFood + extraFood - away;
    housing = budget - food - away;
  } else {
    const extraFood = c.comfortFood - c.survivalFood;
    away = extraFood * K.comfortFoodEatenOut;
    food = c.comfortFood - away;
    housing = c.midRent;
    const left = budget - c.comfort;
    const mix = lerpRow(wealth);
    out.transport = left * mix.transport;
    out.goods = left * mix.goods;
    const services = left * mix.services;
    out.services = services * (1 - K.servicesEatenOut);
    away += services * K.servicesEatenOut + (left * mix.upgrade) / 2;
    housing += (left * mix.upgrade) / 2;
  }
  out.groceries = food;
  out.eatingOut = away;
  out.utilities = housing * K.utilitiesShareOfHousing;
  out.rent = housing - out.utilities;
  return out;
}

function addSpending(total: Spending, one: Spending, people: number): void {
  for (const k of Object.keys(total) as (keyof Spending)[]) total[k] += one[k] * people;
}

/** Adds one income group's product demand, in dollars, tilting toward prestige products as wealth rises. */
function addDemand(dollars: Partial<Record<ProductId, number>>, one: Spending, people: number, wealth: number, lift?: Partial<Record<ProductId, number>>): void {
  for (const cat of Object.keys(HOUSEHOLD_BASKET) as SpendCategory[]) {
    const money = one[cat] * people;
    if (money <= 0) continue;
    const basket = HOUSEHOLD_BASKET[cat];
    const ids = Object.keys(basket.products) as ProductId[];
    let sum = 0;
    const w = ids.map((id) => {
      const tilt = Math.pow(Math.max(0.5, wealth) / 4, 2 * (RECIPES[id].prestigeSensitivity - 0.5));
      // Marketing moves how much of the need this good fills, at the expense of the others in its category.
      const x = basket.products[id]! * tilt * (1 + (lift?.[id] ?? 0));
      sum += x;
      return x;
    });
    ids.forEach((id, i) => { dollars[id] = (dollars[id] ?? 0) + (money * (1 - basket.rest) * w[i]) / sum; });
  }
}

function wantedJobs(f: Facility): number {
  if (f.buildTicksLeft > 0) return 0;
  return crewOf(f) * (staffPctOf(f) / 100) * crewKept(f);
}

/**
 * Works out this week's jobs, wages, household income and demand for every city, and tells each
 * building what it pays per Employee and what share of the Employees it wants it could hire.
 */
export function refreshEconomy(s: GameState, countGovernment = true): void {
  const T = tunedRecipes();
  s.cities ??= newCities(s.rng);
  s.gov ??= { wagesPaid: 0, benefitsPaid: 0, taxesReceived: 0 };
  const neutral = K.governmentShare + K.otherEmployersShare;
  s.econ = s.cities.map((city) => {
    const want: Tier3 = [0, 0, 0];
    const all = runningOf(s);
    const mine = all.flatMap((c) => c.facilities.filter((f) => (f.city ?? 0) === city.id));
    const playerWant: Tier3 = [0, 0, 0];
    // The jobs of companies that have just come back from an absence, as far as wages do not follow them yet.
    const fresh: Tier3 = [0, 0, 0];
    for (const f of mine) want[T[f.recipe].wageTier - 1] += wantedJobs(f);
    for (const c of all) { const part = 1 - backShare(c); if (part > 0) for (const f of c.facilities) if ((f.city ?? 0) === city.id) fresh[T[f.recipe].wageTier - 1] += part * wantedJobs(f); }
    const people = humansOf(s).filter((c) => !c.frozen), theirs = new Set(people.map(keyOf));
    for (const f of people.flatMap((c) => c.facilities)) if ((f.city ?? 0) === city.id) playerWant[T[f.recipe].wageTier - 1] += wantedJobs(f);
    // Ports and airfields that companies run hire general labor.
    const docks = (s.haul?.terminals ?? []).filter((t) => t.city === city.id);
    for (const t of docks) { want[0] += terminalCrew(t); if (theirs.has(t.owner)) playerWant[0] += terminalCrew(t); }
    const gov = city.people.map((p) => Math.floor(p * K.governmentShare)) as Tier3;
    const other = (s.otherJobs?.[city.id] ?? city.people.map((p) => Math.floor(p * K.otherEmployersShare))) as Tier3;
    const spare = city.people.map((p, k) => p - gov[k] - other[k]) as Tier3;
    // Each tier hires its own people first; what it still lacks comes from the tiers above.
    const taken: Tier3 = [0, 0, 0];
    /** got[k][j]: Employees wanted for tier-k work who were hired from tier j. */
    const got = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let k = 2; k >= 0; k--) { const own = Math.min(want[k], spare[k]); got[k][k] = own; taken[k] += own; }
    for (let k = 0; k < 3; k++) {
      let lack = want[k] - got[k][k];
      for (let j = k + 1; j < 3 && lack > 1e-9; j++) {
        const x = Math.min(lack, spare[j] - taken[j]);
        if (x > 0) { got[k][j] = x; taken[j] += x; lack -= x; }
      }
    }
    // What each tier could not buy here last week: goods and services that were missing locally or priced out of reach.
    // Workers ask for more pay where that gap is wide, the better-paid tiers most of all. It moves slowly.
    const last = s.econ?.[city.id];
    const lastGap = s.basketGap?.[city.id] ?? [K.basketGapNormal, K.basketGapNormal, K.basketGapNormal];
    const basketGap = lastGap.map((old, k) => {
      if (!last || !Object.keys(last.spent).length) return old;
      const lc = livingCosts(s, city);
      const mix: Partial<Record<ProductId, number>> = {};
      addDemand(mix, householdSpending(last.wage[k], lc), 1, last.wage[k] / lc.survival, s.adLift);
      let want = 0, missed = 0;
      for (const id of Object.keys(mix) as ProductId[]) {
        const b = last.budget[id] ?? 0;
        if (b <= 0) continue;
        want += mix[id]!;
        missed += mix[id]! * (1 - Math.min(1, (last.spent[id] ?? 0) / b));
      }
      return want > 0 ? old + K.basketGapBlend * (missed / want - old) : old;
    }) as Tier3;
    (s.basketGap ??= [])[city.id] = basketGap;
    /** Employees hired from a tier for those jobs. */
    const unheard = (j: number): number => fresh.reduce((a, n, k) => a + (n > 0 ? (n * got[k][j]) / want[k] : 0), 0);
    const wage = city.people.map((p, k) => {
      const employed = p > 0 ? (gov[k] + other[k] + taken[k] - unheard(k)) / p : neutral;
      const over = employed - neutral;
      const scarce = K.wageScarcity * Math.pow(Math.max(0, over / (1 - neutral)), K.wageScarcityPower);
      return Math.round(K.weeklyWage[(k + 1) as 1 | 2 | 3] * city.wageIndex * (1 + K.wageTightness * over + scarce) * (1 + K.wageBasketSens[k] * Math.max(0, basketGap[k] - K.basketGapNormal)));
    }) as Tier3;
    for (const f of mine) {
      const k = T[f.recipe].wageTier - 1;
      const hired = got[k][0] + got[k][1] + got[k][2];
      f.laborFill = want[k] > 0 ? Math.min(1, hired / want[k]) : 1;
      f.wageRate = hired > 0 ? Math.round((got[k][0] * wage[0] + got[k][1] * wage[1] + got[k][2] * wage[2]) / hired) : wage[k];
    }
    if (docks.length) {
      const hired = got[0][0] + got[0][1] + got[0][2];
      const fill = want[0] > 0 ? Math.min(1, hired / want[0]) : 1;
      const rate = hired > 0 ? Math.round((got[0][0] * wage[0] + got[0][1] * wage[1] + got[0][2] * wage[2]) / hired) : wage[0];
      for (const t of docks) { t.laborFill = fill; t.wageRate = rate; }
    }
    const unemployed = spare.map((x, k) => Math.max(0, x - taken[k])) as Tier3;
    const benefit = Math.round(K.benefitShareOfWage * K.weeklyWage[1] * city.wageIndex);
    const costs = livingCosts(s, city);
    const spending = zeroSpending();
    const dollars: Partial<Record<ProductId, number>> = {};
    const groups: HouseholdGroup[] = [];
    let income = 0;
    const group = (cls: string, people: number, pay: number) => {
      if (people <= 0 || pay <= 0) return;
      const one = householdSpending(pay, costs);
      addSpending(spending, one, people);
      const mine: Partial<Record<ProductId, number>> = {};
      addDemand(mine, one, people, pay / costs.survival, s.adLift);
      // Heating and cooling: households want more power in summer and winter and less in between.
      if (mine[POWER]) mine[POWER] *= seasonalDemand(POWER, s.tick + 1);
      for (const id of Object.keys(mine) as ProductId[]) { mine[id] = Math.floor(mine[id]!); dollars[id] = (dollars[id] ?? 0) + mine[id]!; }
      groups.push({ cls, people, wealth: pay / costs.survival, budget: mine });
      income += pay * people;
    };
    // Executives are degreed people of their company's own city: what they were paid last week comes on top of what the others there earn.
    const atTop = people.reduce((a, c) => a + (c.execWeek?.pay && execCity(c) === city.id ? c.execWeek.pay : 0), 0), degreed = gov[2] + other[2] + taken[2], extra = atTop > 0 && degreed > 0 ? atTop / degreed : 0;
    const owners = s.owners?.[city.id], ownerIncome = owners?.people ? owners.income : 0;
    for (const c of householdClasses()) {
      const people = c.people ?? 1, pay = c.payMult ?? 1;
      if (c.source === 'wage') group(c.id, (gov[c.tier!] + other[c.tier!] + taken[c.tier!]) * people, (wage[c.tier!] + (c.tier === 2 ? extra : 0)) * pay);
      else if (c.source === 'benefit') for (const n of unemployed) group(c.id, n * people, benefit * pay);
      else if (ownerIncome > 0) group(c.id, owners!.people * people, (ownerIncome / owners!.people) * pay);
    }
    const demand: Partial<Record<ProductId, number>> = {};
    // Goods reach households at shelf prices, a store markup above the wholesale market price.
    for (const id of CONSUMER_PRODUCTS) demand[id] = Math.floor(((dollars[id] ?? 0) * 1000) / (marketPrice(s, id) * (RECIPES[id].storable ? 1 + K.retailMarkupRef : 1)));
    // What stores are wanted for: their share of the spending on the goods they carry, in store-batches.
    for (const r of STORE_RECIPES) {
      let money = 0;
      for (const g of merchOf(r)) money += (dollars[g] ?? 0) / storesFor(g).length;
      demand[r] = Math.floor((money * K.storeShareOfGoods * 1000) / storeThroughput(r));
    }
    groups.sort((a, b) => b.wealth - a.wealth);
    if (countGovernment) {
      s.gov!.wagesPaid += gov[0] * wage[0] + gov[1] * wage[1] + gov[2] * wage[2];
      s.gov!.benefitsPaid += (unemployed[0] + unemployed[1] + unemployed[2]) * benefit;
    }
    const fillOf = (k: number) => (want[k] > 0 ? Math.min(1, (got[k][0] + got[k][1] + got[k][2]) / want[k]) : 1);
    const playerJobs = playerWant.map((w, k) => w * fillOf(k)) as Tier3;
    const budget: Partial<Record<ProductId, number>> = {};
    for (const id of CONSUMER_PRODUCTS) budget[id] = Math.floor(dollars[id] ?? 0);
    return { wage, playerJobs, companyJobs: taken, budget, spent: {}, otherJobs: other, governmentJobs: gov, unemployed, benefit, income: Math.round(income), ownerIncome, spending, demand, sold: {}, groups, basketGap };
  });
}

/** What each income group of a city has to spend on every product in a whole week. During a week `groups` counts down, so between weeks it says what was left over. */
export function weekBudgets(s: GameState, city: number): Pick<HouseholdGroup, 'wealth' | 'budget'>[] {
  const costs = livingCosts(s, s.cities![city]);
  return (economyOf(s)[city].groups ?? []).map(({ people, wealth }) => {
    const budget: HouseholdGroup['budget'] = {};
    addDemand(budget, householdSpending(wealth * costs.survival, costs), people, wealth, s.adLift);
    return { wealth, budget };
  });
}
export function economyOf(s: GameState): CityEconomy[] {
  if (!s.econ || !s.cities || s.econ.length !== s.cities.length) refreshEconomy(s, false);
  return s.econ!;
}
/** Households' weekly demand for a product across all cities, in milli-units. */
export function householdDemand(s: GameState, id: ProductId): number {
  let d = 0;
  for (const c of economyOf(s)) d += c.demand[id] ?? 0;
  return d;
}
/** What the government can spend on goods in a city this week: part of the household saving that is not paid into the investor pool. */
export function governmentBudget(e: CityEconomy): number {
  return Math.floor(K.govBuyShare * e.spending.saved * (F.poolFromSavings ? 1 - F.poolSavingsShare : 1));
}
/** Units of a good, in milli-units a week, that the government's money for it buys at today's price, for the goods computer-run companies are set up to make for it. */
export function governmentWants(s: GameState, id: ProductId): number {
  if (!GOVERNMENT_SUPPLIED.has(id)) return 0;
  const all = Object.values(GOVERNMENT_BASKET).reduce((a, w) => a + w, 0), money = economyOf(s).reduce((a, e) => a + governmentBudget(e), 0);
  return Math.floor((money * (GOVERNMENT_BASKET[id] ?? 0) * 1000) / all / marketPrice(s, id));
}
/** The weekly volume a seller's price is measured against: household demand for consumer products, the exchange's depth for the rest. */
export function sellDepth(s: GameState, id: ProductId): number {
  return isConsumerProduct(id) || isStore(id) ? Math.max(1, householdDemand(s, id)) : tunedRecipes()[id].depthMilli;
}
/** True for products households buy that cannot be shipped: they sell only in the city they are made in. */
export function sellsLocally(id: ProductId): boolean {
  return (isConsumerProduct(id) && !RECIPES[id].storable) || isStore(id);
}
export function unemploymentRate(c: CityEconomy, city: City): number {
  const people = city.people[0] + city.people[1] + city.people[2];
  return people > 0 ? (c.unemployed[0] + c.unemployed[1] + c.unemployed[2]) / people : 0;
}

// --- Freight: what it costs to move a unit. The routes and the carriers' price level are in routes.ts ---
/** A unit's size in m3: the catalog's freight weight, read as m3 per 100 units. */
export function unitVolumeM3(id: ProductId): number {
  return RECIPES[id].freightWeightPer100 / 100;
}
/** Cost in cents to move one unit of a product between two cities this week, by the cheapest chain of legs. Zero inside a city. */
export function freightPerUnit(s: GameState, id: ProductId, from: number, to: number): number {
  return routeCents(s, id, from, to);
}
/**
 * Freight by truck for one unit over a distance: the base rate by size, but never more than the bulk rate. Cheap bulky goods
 * (water, ore, grain) move in bulk, so their freight is held to a share of their value per 100 km. With a company given,
 * it is priced at its realm's freight price level this week.
 */
export function freightForKm(id: ProductId, km: number, s?: GameState): number {
  return Math.round(freightRatePerKm(id) * km * (s ? freightIndex(s) : 1));
}
/**
 * A product's own freight cost in cents per unit per km. It comes from the product's freight factor (its space and weight in one
 * number), and bulky low-value goods ride at a bulk rate so that they can still travel.
 */
export function freightRatePerKm(id: ProductId): number {
  const bySize = unitVolumeM3(id) * K.freightFeePerM3KmCents;
  const bulk = (RECIPES[id].referenceUnitPriceCents * K.bulkFreightSharePer100Km) / 100;
  return Math.min(bySize, bulk);
}
/** The cities the player ships a product from: where it is made, or else where the company started. */
export function originsOf(s: GameState, id: ProductId): number[] {
  const made = [...new Set(s.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0).map((f) => f.city ?? 0))];
  return made.length ? made : [s.facilities[0]?.city ?? 0];
}
/** Cheapest freight per unit into a city from any of the given origin cities. */
export function cheapestFreight(s: GameState, id: ProductId, origins: number[], to: number): number {
  let best = Infinity;
  for (const o of origins) best = Math.min(best, freightPerUnit(s, id, o, to));
  return Number.isFinite(best) ? best : 0;
}

/** The exchange's weekly supply of a product to buyers: its base depth plus a multiple of what all companies need. */
export function buyDepth(s: GameState, id: ProductId): number {
  return tunedRecipes()[id].depthMilli + K.exchangeDepthPerNeed * (s.realmNeeds?.[id] ?? 0);
}
