/**
 * Computer-run companies (supply web, piece 2). Each is a real company on the player's rules: its
 * own books, buildings, Employees, stock and prices. They hold their buildings in blocks of
 * identical sites so that a realm's worth of capacity stays cheap to simulate.
 *
 * This first step gives them the household markets: finished goods, shops and services. They buy
 * their inputs from the exchange, as the player does. Raw and intermediate producers come next.
 */
import { RECIPES, ALL_PRODUCT_IDS, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { RIVAL_RETURN_ADJ } from '../data/rivalReturns.ts';
import { K } from '../data/constants.ts';
import { F } from '../data/finance.ts'; // capital-markets:
import { tunedRecipes } from '../data/balance.ts';
import { GOVERNMENT_SUPPLIED } from '../data/government.ts';
import { isConsumerProduct } from '../data/households.ts';
import { post } from './ledger.ts';
import { bookRights, ownersWillFund } from './shares.ts'; // capital-markets:
import { weeklyCosts } from './credit.ts';
import { blockRent, climateSuits, climateYield, fitOf, publishLand, recountLand } from './districts.ts';
import { computersOf, humansOf, worldOf } from './realm.ts';
import type { World } from './realm.ts';
import { blankCompany, policyOf, zeroSitePnl } from './state.ts';
import type { Facility, GameState } from './state.ts';
import { baseCapex, blockCost, capacityOf, countOf, creditAvailable, estimate, growStep, idleStores, makerQuality, storeFill, takesPremium } from './company.ts';
import { priceIn, priceOf, qualityMult } from './market.ts';
import { openPrestige } from './prestige.ts';
import { economyOf, governmentWants, refreshEconomy, sellsLocally, shelfRef, storeThroughput } from './economy.ts';
import { inboundFreight, outboundFreight } from './freight.ts';
import { isStore, merchOf } from '../data/retail.ts';
import { averageFind } from './survey.ts';
import { CHEMICALS, dropCrop, newGround, physicalUpkeep, reserveFactor, sowGoingConcern, soilUpkeepShare } from './physical.ts';

const DOMAIN_NAME: Record<string, string> = {
  ENERGY_UTILITIES: 'Energy', FOOD_BEV_HOSPITALITY: 'Foods', MANUFACTURING_LOGISTICS: 'Industries', TECH_SOFTWARE: 'Tech',
  REAL_ESTATE_CONSTRUCTION: 'Property', MEDIA_CREATIVE_RETAIL: 'Retail', FINANCIAL_SERVICES: 'Financial',
};
const HOUSES = ['Northgate', 'Meridian', 'Halcyon', 'Ironvale', 'Crestline', 'Bluewater', 'Summit', 'Arden', 'Kestrel', 'Lumen', 'Vantage', 'Pinecrest', 'Orchard', 'Redfern'];

/** Whether a computer-run company makes this product with the premium inputs it can have. What it has of a product is one lot, so it does so in every building or in none. */
export const usesPremium = (c: GameState, recipe: ProductId): boolean => !!c.ai?.premium && takesPremium(recipe);
/** The product whose computer-run makers decide which company makes the better goods. */
const PREMIUM_BY: ProductId = 'M18';
/** One computer-run company, the smaller of those that make apparel, takes premium inputs for all it makes, so that there is a better and a cheaper maker to buy from. A lone maker stays plain. */
export function choosePremiumMaker(s: GameState): void {
  const sites = (c: GameState): number => c.facilities.reduce((a, f) => a + (f.recipe === PREMIUM_BY ? countOf(f) : 0), 0);
  const makers = computersOf(s).filter((c) => c.ai && sites(c) > 0);
  if (makers.length < 2 || makers.some((c) => c.ai!.premium)) return;
  const c = makers.reduce((a, b) => (sites(b) < sites(a) ? b : a));
  c.ai!.premium = true;
  for (const f of c.facilities) if (usesPremium(c, f.recipe)) f.useOptional = true;
}

export function addBlock(c: GameState, recipe: ProductId, city: number, count: number, fromCash = false): void {
  const cost = blockCost(recipe, 1, 1) * count;
  const f: Facility = {
    id: c.nextFacilityId++, recipe, city, count, level: 1, staffPct: 100, automation: 0, extraMachines: 0, stance: 'standard', paused: false,
    condition: 0.9, site: 0.65, buildTicksLeft: 0, book: cost, accumDep: 0, maintFloor: K.defaultMaintFloor, useOptional: usesPremium(c, recipe),
    lastUtil: 0, lastQuality: 0, lastNote: '', pnl: zeroSitePnl(),
  };
  c.facilities.push(f);
  if (fromCash) post(c.ledger, { ppe: cost, cash: -cost }, c.cf, 'investing');
  else post(c.ledger, { ppe: cost, paidIn: -cost }, c.cf, 'financing');
  policyOf(c, recipe).sell = true;
}

function householdsWant(s: GameState, id: ProductId): number { return isConsumerProduct(id) || isStore(id) ? economyOf(s).reduce((a, e) => a + (e.demand[id] ?? 0), 0) : 0; }
/**
 * How many sites the realm needs of everything: what households buy and what is made for the government, plus what those
 * makers use, plus what their suppliers use, and so on down the chain.
 */
export function realmSiteNeeds(s: GameState): Partial<Record<ProductId, number>> {
  const T = tunedRecipes();
  const sites: Partial<Record<ProductId, number>> = {};
  const use: Partial<Record<ProductId, number>> = {}, premium = Math.min(...K.aiSplit); // the part of the makers that takes premium inputs
  for (let pass = 0; pass < 12; pass++) {
    for (const id of ALL_PRODUCT_IDS) use[id] = 0;
    for (const id of ALL_PRODUCT_IDS) for (const i of T[id].inputs) if (!i.optional || i.premium) use[i.productId] = (use[i.productId] ?? 0) + (sites[id] ?? 0) * T[id].capacityMilli * i.qty * (i.premium ? premium : 1);
    // Farms also buy chemicals to hold their soil.
    for (const id of ALL_PRODUCT_IDS) { const soil = soilUpkeepShare(id) / (1 + K.soilRestoreLaborShare); if (soil > 0) use[CHEMICALS] = (use[CHEMICALS] ?? 0) + ((sites[id] ?? 0) * T[id].capacityMilli * soil * RECIPES[id].referenceUnitPriceCents) / RECIPES[CHEMICALS].referenceUnitPriceCents; }
    for (const id of ALL_PRODUCT_IDS) sites[id] = (K.aiCoverage * (householdsWant(s, id) + governmentWants(s, id) + (use[id] ?? 0))) / T[id].capacityMilli;
  }
  return sites;
}

/**
 * Creates the realm's computer-run companies, sized to cover most of what households want to buy. In a realm that people play in already
 * (an operator's economy reset), `made` is what their companies make of each product in a week, in milli-units: the new ones leave that to
 * them, but make at least a fifth of what is needed, so that every product has a price set by sales.
 */
export function seedRivals(s: GameState, made: Partial<Record<ProductId, number>> = {}): void {
  const T = tunedRecipes();
  const econ = economyOf(s);
  const blocks: { id: ProductId; city: number; count: number }[] = [];
  const sites = realmSiteNeeds(s);
  for (const id of ALL_PRODUCT_IDS) if (sites[id] && made[id]) sites[id] = Math.max(sites[id] / 5, sites[id] - made[id] / T[id].capacityMilli);
  for (const id of ALL_PRODUCT_IDS) {
    const n = sites[id] ?? 0;
    if (n <= 0) continue;
    if (sellsLocally(id)) {
      const total = householdsWant(s, id);
      econ.forEach((e, city) => blocks.push({ id, city, count: total > 0 ? (n * (e.demand[id] ?? 0)) / total : n / econ.length }));
    } else if (governmentWants(s, id) > 0) {
      // A handful of plants for the whole realm: spread by population each share would round to nothing. They start in the
      // largest city, and like any maker move where the good is cheaper to make.
      const people = (s.cities ?? []).map((c) => c.people[0] + c.people[1] + c.people[2]);
      blocks.push({ id, city: people.indexOf(Math.max(...people)), count: Math.max(1, n) });
    } else {
      // Spread over the cities by population, so no one town is asked for more Employees than it has. Crops go only where they grow;
      // a realm with no such place needs more farms for the same harvest.
      const grown = (s.cities ?? []).some((_, city) => climateSuits(s, id, city));
      const people = (s.cities ?? []).map((c, city) => (grown && !climateSuits(s, id, city) ? 0 : c.people[0] + c.people[1] + c.people[2]));
      const need = grown ? n : n / climateYield(s, id, 0);
      const all = people.reduce((x, y) => x + y, 0);
      people.forEach((p, city) => blocks.push({ id, city, count: all > 0 ? (need * p) / all : need }));
    }
  }
  const domains = [...new Set(blocks.map((b) => RECIPES[b.id].domain))];
  const rivals: GameState[] = [];
  let house = s.rng % HOUSES.length;
  for (const domain of domains) {
    K.aiSplit.forEach((share) => {
      const c = blankCompany(s, `${HOUSES[house++ % HOUSES.length]} ${DOMAIN_NAME[domain] ?? domain}`, domain);
      let weeklyRevenue = 0, stockCash = 0;
      for (const b of blocks) {
        if (RECIPES[b.id].domain !== domain) continue;
        const count = Math.round(b.count * share);
        if (count < 1) continue;
        addBlock(c, b.id, b.city, count);
        weeklyRevenue += (count * T[b.id].capacityMilli * RECIPES[b.id].referenceUnitPriceCents) / 1000;
        // A store also has to pay for the goods on its shelves before it sells them.
        if (isStore(b.id)) stockCash += (count * T[b.id].capacityMilli * storeThroughput(b.id) * K.aiStoreStockWeeks) / 1000;
      }
      if (!c.facilities.length) return;
      // They are going concerns: their shops already have their custom.
      c.lastLocal = {};
      for (const f of c.facilities) {
        const k = sellsLocally(f.recipe) ? `${f.city}:${f.recipe}` : `x:${f.recipe}`;
        c.lastLocal[k] = (c.lastLocal[k] ?? 0) + countOf(f) * T[f.recipe].capacityMilli;
        if (isStore(f.recipe)) for (const g of merchOf(f.recipe)) {
          const m = `m:${f.recipe}:${g}`;
          c.lastLocal[m] = (c.lastLocal[m] ?? 0) + (countOf(f) * T[f.recipe].capacityMilli * storeThroughput(f.recipe)) / shelfRef(g) / merchOf(f.recipe).length;
        }
      }
      const cash = Math.round(weeklyRevenue * K.aiStartCashWeeks + stockCash);
      post(c.ledger, { cash, paidIn: -cash }, c.cf, 'financing');
      c.history.push({ tick: s.tick, ledger: { ...c.ledger }, cf: { ...c.cf } });
      priceFromCost(c);
      rivals.push(c);
    });
  }
  s.rivals = [...(s.rivals ?? []).filter((c) => !c.ai), ...rivals];
  choosePremiumMaker(s);
  // Their hires come out of the "other employers" block, so the realm starts with the same jobless rate.
  s.otherJobs = (s.cities ?? []).map((city) => {
    const jobs = [0, 0, 0];
    for (const c of rivals) for (const f of c.facilities) if (f.city === city.id) jobs[T[f.recipe].wageTier - 1] += (T[f.recipe].fteTenths / 10) * countOf(f);
    const other = city.people.map((p) => Math.floor(p * K.otherEmployersShare));
    // A tier short of room passes the remainder down to the tiers below it, which have more people.
    let carry = 0;
    for (let k = 2; k >= 0; k--) { const need = jobs[k] + carry; const take = Math.min(other[k], Math.ceil(need)); other[k] -= take; carry = need - take; }
    return other as [number, number, number];
  });
  refreshEconomy(s, false);
  for (const c of rivals) c.econ = s.econ;
  // The realm opens already settled: makers of shippable goods start where labor is cheapest for them, so a
  // newcomer's first estimate of a city is not undone by a wave of moves in the first year.
  for (let round = 0; round < 200; round++) {
    let any = false;
    // Land prices settle with the buildings, so a crowded district is already dear when the realm opens.
    recountLand(s);
    publishLand(s, { settle: true });
    s.realmSites = realmSitesOf(rivals, s.cities?.length ?? 1);
    for (const c of rivals) c.realmSites = s.realmSites;
    for (const c of rivals) any = moveToCheaperLabor(c, true) || any;
    if (!any) break;
    refreshEconomy(s, false);
    for (const c of rivals) c.econ = s.econ;
  }
  recountLand(s);
  publishLand(s, { settle: true });
  // Their fields are already sown: the harvests of the coming weeks are in the ground.
  for (const c of rivals) {
    for (const f of c.facilities) sowGoingConcern(c, f, makerQuality(c, f.recipe));
    c.history[0] = { tick: s.tick, ledger: { ...c.ledger }, cf: { ...c.cf } };
  }
  for (const c of rivals) priceFromCost(c);
  // So is their name: their stores are as well thought of as what they sell allows.
  openPrestige(s, (c) => rivals.includes(c));
}

/**
 * A product no computer-run company makes is an open field. Some time after a player first sells it, a rival from
 * that trade (or the richest one, if the trade has none) opens a small block; its usual growth rule takes over from there.
 */
export function entryStep(s: GameState): void {
  const rivals = computersOf(s), people = humansOf(s).filter((c) => !c.frozen);
  if (!rivals.length) return;
  const T = tunedRecipes();
  const first = (s.firstSale ??= {});
  for (const id of ALL_PRODUCT_IDS) {
    if (isLab(id) || rivals.some((r) => r.facilities.some((f) => f.recipe === id))) continue;
    if (first[id] === undefined) { if (people.some((c) => (c.flows[id]?.sold ?? 0) > 0)) first[id] = s.tick; continue; }
    if (s.tick - first[id]! < K.aiEntryDelayTicks || s.tick % K.ticksPerMonth !== 0) continue;
    const mine = people.flatMap((c) => c.facilities).filter((f) => f.recipe === id && f.buildTicksLeft === 0), lost = s.orphaned?.[id] !== undefined;
    if (!mine.length && !lost) continue;
    let cap = 0;
    for (const f of mine) cap += capacityOf(f, s.tick + 1);
    if (lost) cap = Math.max(cap, (realmSiteNeeds(s)[id] ?? 0) * T[id].capacityMilli); // capital-markets: its last computer-run maker was taken over, so the whole realm is short of one
    const count = Math.max(1, Math.round((cap * K.aiEntryShare) / T[id].capacityMilli));
    const cost = blockCost(id, 1, 1) * count;
    const trade = rivals.filter((r) => r.ai!.domain === RECIPES[id].domain);
    const pick = (trade.length ? trade : rivals).filter((r) => r.ledger.cash * 0.5 > cost).sort((a, b) => b.ledger.cash - a.ledger.cash)[0];
    if (!pick) continue;
    let where = mine.length ? mine.reduce((a, b) => (capacityOf(b, s.tick + 1) > capacityOf(a, s.tick + 1) ? b : a)).city ?? 0 : Math.max(0, cheapestCity(pick, id, count));
    // Beside the player, unless the crop does not grow there.
    if (!climateSuits(s, id, where)) { const to = cheapestCity(pick, id, count); if (to >= 0) where = to; }
    addBlock(pick, id, where, count, true);
    delete s.orphaned?.[id];
  }
}

/**
 * Whether there is work for more sites. A maker of government goods knows its whole market: it adds one only when all makers,
 * the player among them, would still be full enough to keep it. With a handful of plants, growing on a busy week alone would
 * open one and close it again month after month. So it is with any small block, where one step is so large that the custom it
 * has now would leave the new total under the closing line: it has to see the rest of the custom in what its market wants.
 */
function ordersFor(c: GameState, f: Facility, step: number): boolean {
  const id = f.recipe, one = tunedRecipes()[id].capacityMilli, sites = c.realmSites?.[id] ?? [];
  const all = sites.reduce((a, n) => a + n, 0), roomFor = (made: number, wanted: number): boolean => (made + step * one) * K.aiShrinkBelow <= wanted;
  if (GOVERNMENT_SUPPLIED.has(id)) return roomFor(all, governmentWants(c, id));
  // A store's format says little of what it would sell, as other formats and direct sales take their part. So it goes through a week's shopping.
  if (isStore(id)) return storeFill!(c, id, f.city ?? 0, step) >= K.aiStoreGrowFill;
  if (countOf(f) >= (countOf(f) + step) * K.aiShrinkBelow) return true;
  const econ = economyOf(c);
  // A household service has the custom of its own city. Anything else goes to every city and to the companies that use it.
  if (sellsLocally(id)) return roomFor(sites[f.city ?? 0] ?? 0, (econ[f.city ?? 0]?.demand[id] ?? 0) + (c.realmNeeds?.[id] ?? 0));
  const used = (c.realmNeeds?.[id] ?? 0) + householdsWant(c, id);
  return used <= 0 || roomFor(all, used); // what nobody here uses goes to the outside book
}
/** How many of a block's buildings to open in one step: a share of them, or as many of that as the cash kept for it pays for, with some weeks of costs left over. */
function affordableStep(c: GameState, f: Facility): number {
  const most = growStep(countOf(f)), each = blockCost(f.recipe, 1, 1), cash = c.ledger.cash, may = cash * K.aiGrowCashShare;
  if (each * most < may) return most;
  return Math.max(0, Math.min(most, Math.ceil(Math.min(may, cash - K.aiGrowKeepWeeks * weeklyCosts(c)) / each) - 1));
}
/**
 * How many of an idle block's buildings to close. Never so many that the custom it has would fill the rest and have them built again, except for stores:
 * those test by a week's shopping what one more would sell (`ordersFor`), so the rest can be full and turn some shoppers away without growing again.
 */
function idleSites(id: ProductId, n: number, util: number): number {
  let cut = idleStores(n, util);
  while (!isStore(id) && cut > 0 && util * n > K.aiGrowAbove * (n - cut)) cut--;
  return cut;
}
/** Sells all of a block, for what such a sale brings. Its caller takes it off the company's list. */
export function sellBlock(c: GameState, f: Facility): void {
  const proceeds = Math.round((f.book - f.accumDep) * K.aiShrinkRecovery);
  post(c.ledger, { cash: proceeds, accumDep: f.accumDep, disposal: f.book - f.accumDep - proceeds, ppe: -f.book }, c.cf, 'investing');
  dropCrop(c, f);
}
/** One week of decisions for a computer-run company: pay tax, tune prices, and grow or shrink once a quarter. */
export function rivalStep(c: GameState): void {
  const tick = c.tick + 1;
  const l = c.ledger;
  if (l.taxesDuePriorYear < 0 && c.tax.graceTicksLeft <= F.rivalTaxPayWeeks) { // capital-markets: before an unpaid bill costs a notch
    const due = -l.taxesDuePriorYear;
    if (due <= l.cash + creditAvailable(c)) { post(l, { taxesDuePriorYear: due, cash: -due }, c.cf, 'operating'); if (c.gov) c.gov.taxesReceived += due; }
  }
  // Owners refinance a company that has run dry, so a bad stretch does not end its supply for good.
  if (l.overdraft < 0 && ownersWillFund(c)) { // capital-markets: not for ever
    let weekly = 0;
    for (const f of c.facilities) weekly += (countOf(f) * tunedRecipes()[f.recipe].capacityMilli * RECIPES[f.recipe].referenceUnitPriceCents) / 1000;
    const amount = -l.overdraft + Math.round(weekly * K.aiRescueWeeks);
    post(l, { cash: amount, paidIn: -amount }, c.cf, 'financing');
    post(l, { overdraft: -l.overdraft, cash: l.overdraft }, c.cf, 'financing');
    c.ai!.rescues = (c.ai!.rescues ?? 0) + 1;
    bookRights(c, amount); // capital-markets: the owners get new shares for it
  }
  // They price from cost: what a unit costs to make and sell today, plus a fixed return on the building.
  if (tick % K.ticksPerMonth === 0 || c.facilities.some((f) => policyOf(c, f.recipe).askPrice === undefined)) {
    priceFromCost(c);
  }
  // They follow their custom: a block that sells all it can make grows, one that sits idle shrinks.
  if (tick % K.ticksPerMonth === 0) {
    const closed: Facility[] = [];
    const added: Facility[] = [];
    for (const f of c.facilities) {
      const n = countOf(f);
      // Mines whose deposit is giving out with no new one found close as they go, and their crews with them.
      const util = f.lastUtil * reserveFactor(f);
      const busy = util > K.aiGrowAbove;
      const idle = util < K.aiShrinkBelow;
      if (busy) {
        const step = affordableStep(c, f), cost = blockCost(f.recipe, 1, 1) * step;
        if (step > 0 && ordersFor(c, f, step)) {
          post(l, { ppe: cost, cash: -cost }, c.cf, 'investing');
          // Shippable goods can be made anywhere, so new capacity goes where its labor is cheapest; the rest grows where its customers are.
          const to = sellsLocally(f.recipe) ? -1 : cheapestCity(c, f.recipe, step);
          let g = f;
          if (to >= 0 && to !== (f.city ?? 0) && unitSiteCost(c, f.recipe, to) < unitSiteCost(c, f.recipe, f.city ?? 0)) {
            g = c.facilities.find((x) => x.recipe === f.recipe && (x.city ?? 0) === to) ?? f;
            if (g === f) { g = { ...f, ...newGround(f), id: c.nextFacilityId++, city: to, count: 0, book: 0, accumDep: 0, pnl: zeroSitePnl(), pnlPrev: undefined, crop: undefined, cropSites: undefined, climateFit: undefined, legacyClimate: undefined, prestige: undefined }; added.push(g); }
          }
          g.book += cost; g.count = countOf(g) + step;
          // The next maker to decide this week sees that this order is taken.
          if (c.realmSites?.[f.recipe]) c.realmSites[f.recipe]![g.city ?? 0] += step * tunedRecipes()[f.recipe].capacityMilli;
        }
      } else if (idle && n === 1 && util < K.aiCloseBelow && c.facilities.some((x) => x !== f && x.recipe === f.recipe)) {
        // A lone building with next to no custom is sold; the company's other sites carry the product.
        sellBlock(c, f);
        closed.push(f);
      } else if (idle && n > 1) {
        const cut = idleSites(f.recipe, n, util);
        if (!cut) continue;
        const share = cut / n;
        const book = Math.round(f.book * share), dep = Math.round(f.accumDep * share);
        const proceeds = Math.round((book - dep) * K.aiShrinkRecovery);
        post(l, { cash: proceeds, accumDep: dep, disposal: book - dep - proceeds, ppe: -book }, c.cf, 'investing');
        f.book -= book; f.accumDep -= dep; f.count = n - cut;
      }
    }
    if (closed.length) c.facilities = c.facilities.filter((f) => !closed.includes(f));
    c.facilities.push(...added);
    moveToCheaperLabor(c);
  }
}

/** Weekly capacity of every product by city, over the given companies. */
export function realmSitesOf(companies: GameState[], cities: number): Partial<Record<ProductId, number[]>> {
  const T = tunedRecipes();
  const out: Partial<Record<ProductId, number[]>> = {};
  for (const c of companies) for (const f of c.facilities) {
    const row = (out[f.recipe] ??= new Array(cities).fill(0));
    row[f.city ?? 0] += countOf(f) * T[f.recipe].capacityMilli * f.level;
  }
  return out;
}
/**
 * What it costs per unit to make a shippable product in a city, counting only what differs by city: labor, rent,
 * bringing the inputs in from where they are made, and carrying the product to where it is used or bought.
 */
export function unitSiteCost(c: GameState, id: ProductId, city: number): number {
  const t = tunedRecipes()[id];
  const labor = ((c.econ?.[city]?.wage[t.wageTier - 1] ?? 0) * (t.fteTenths / 10)) / (t.capacityMilli / 1000);
  const rent = blockRent(c, id, 1, city) / (t.capacityMilli / 1000);
  // A poor harvest spreads the same crew and land over fewer units.
  return (labor + rent) / climateYield(c, id, city) + inboundFreight(c, id, city) + outboundFreight(c, id, city);
}
/** The city where a shippable product is cheapest to make, among those with people to hire and, for a crop, a climate that suits it, or -1. */
function cheapestCity(c: GameState, id: ProductId, step: number, not = -1): number {
  const T = tunedRecipes();
  const econ = c.econ ?? [];
  const k = T[id].wageTier - 1;
  const crew = (T[id].fteTenths / 10) * step;
  let to = -1, best = Infinity;
  econ.forEach((e, city) => {
    // People free to hire for this work: its own tier and the tiers above it.
    const room = e.unemployed.slice(k).reduce((a, b) => a + b, 0);
    if (city === not || room < crew * 2 || !climateSuits(c, id, city)) return;
    const cost = unitSiteCost(c, id, city);
    if (cost < best) { best = cost; to = city; }
  });
  return to;
}

/**
 * Makers of goods that can be shipped go where labor is cheaper: each month part of the dearest block is sold and
 * rebuilt in the cheapest city with people to hire. This is what fills a cheap town and lifts its wages toward the rest.
 */
function moveToCheaperLabor(c: GameState, atSeed = false): boolean {
  let moved = false;
  const T = tunedRecipes();
  const econ = c.econ;
  if (!econ?.length || econ.length < 2) return false;
  for (const id of [...new Set(c.facilities.map((f) => f.recipe))]) {
    if (sellsLocally(id)) continue;
    const k = T[id].wageTier - 1;
    const blocks = c.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0);
    if (!blocks.length) continue;
    const from = blocks.reduce((a, f) => (unitSiteCost(c, id, f.city ?? 0) > unitSiteCost(c, id, a.city ?? 0) ? f : a));
    const n = countOf(from);
    const step = Math.max(1, Math.round(n * K.aiMoveStep));
    const to = cheapestCity(c, id, step, from.city ?? 0);
    // Worth a move once the saving is a few percent of what the labor costs here.
    const here = unitSiteCost(c, id, from.city ?? 0);
    const laborHere = (econ[from.city ?? 0].wage[k] * (T[id].fteTenths / 10)) / (T[id].capacityMilli / 1000);
    if (to < 0 || unitSiteCost(c, id, to) > here - K.aiMoveGap * laborHere) continue;
    const share = Math.min(1, step / n);
    const book = Math.round(from.book * share), dep = Math.round(from.accumDep * share);
    const proceeds = Math.round((book - dep) * K.divestRecovery);
    // When the realm is first laid out the buildings simply start in the cheaper city; later a move means selling and rebuilding.
    const cost = atSeed ? book : blockCost(id, 1, 1) * step;
    if (!atSeed && cost - proceeds > c.ledger.cash * 0.5) continue;
    if (!atSeed) post(c.ledger, { cash: proceeds, accumDep: dep, disposal: book - dep - proceeds, ppe: -book }, c.cf, 'investing');
    // A block that leaves for good takes no crop with it.
    if (step >= n) dropCrop(c, from);
    if (step >= n) c.facilities = c.facilities.filter((f) => f !== from);
    else { from.book -= book; from.accumDep -= atSeed ? 0 : dep; from.count = n - step; }
    let there = c.facilities.find((f) => f.recipe === id && (f.city ?? 0) === to);
    if (!there) {
      there = { ...from, ...newGround(from), id: c.nextFacilityId++, city: to, count: 0, book: 0, accumDep: 0, pnl: zeroSitePnl(), pnlPrev: undefined, crop: undefined, cropSites: undefined, climateFit: undefined, legacyClimate: undefined, prestige: undefined };
      c.facilities.push(there);
    }

    if (!atSeed) post(c.ledger, { ppe: cost, cash: -cost }, c.cf, 'investing');
    there.book += cost; there.count = countOf(there) + step;
    moved = true;
  }
  return moved;
}

/**
 * What a company asks for a product made in a city: full unit cost plus the target return on the building, at today's input
 * prices and wages. `made` is what it makes itself, which costs it its own asking price.
 */
function costPrice(c: GameState, id: ProductId, city: number, made: ProductId[]): number {
  const T = tunedRecipes();
  const better = usesPremium(c, id), e = estimate(c, id, 1, 100, false, 0, city, 1, { premium: better });
  // Farms from before climates counted still bring in full harvests.
  const farm = c.facilities.find((x) => x.recipe === id && (x.city ?? 0) === city);
  const units = (T[id].capacityMilli / 1000) * (farm ? fitOf(c, farm) : 1), lost = climateYield(c, id, city);
  const mult = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, e.quality);
  const assumed = e.weeklyRevenue / Math.max(1, priceIn(c, id, city) * mult);
  const scale = assumed > 0 ? units / assumed : 1;
  const admin = K.aiAdminRate;
  // Materials and freight follow output; the rest is paid whether or not the building is full.
  let materials = 0;
  for (const i of T[id].inputs) {
    if (i.optional && !(i.premium && better)) continue;
    // Household goods still come through the exchange at its buying price; the rest is bought from makers at their quality.
    const bought = priceOf(c, i.productId) * (RECIPES[i.productId].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(i.productId, makerQuality(c, i.productId)));
    const own = made.includes(i.productId) ? policyOf(c, i.productId).askPrice : undefined;
    // What it actually paid to have bought-in units carried here last week, spread over all that arrived: the freight counts
    // imports too, so dividing by purchases alone priced a nearly all-imported input at thousands of times its cost.
    const carried = c.flows[i.productId], arrived = (carried?.bought ?? 0) + (carried?.imported ?? 0);
    let unit = bought + (carried?.freightIn && arrived > 0 ? (carried.freightIn * 1000) / arrived : 0);
    const boughtIn = unit;
    if (own !== undefined) {
      // Part made in-house at its own price, part bought in: the cost is the mix it actually used last week.
      const fl = c.flows[i.productId];
      const inHouse = Math.max(0, (fl?.produced ?? 0) - (fl?.sold ?? 0));
      const share = fl && fl.bought + inHouse > 0 ? fl.bought / (fl.bought + inHouse) : 0;
      unit = own * (1 - share) + boughtIn * share;
    }
    materials += units * i.qty * unit;
  }
  // What the land takes follows output too: soil wears with each harvest and a deposit is used up as it is dug.
  const base = baseCapex(id, 1);
  const variable = materials + e.freight * scale + physicalUpkeep(id, (e.weeklyRevenue * scale) / (farm ? fitOf(c, farm) : 1), base, averageFind(c, id));
  // Stores never run quite as full as a factory: shelf space only counts when it sells.
  // A good whose makers cannot run flat out all year (a farm in winter, a pile nobody wants in summer) is priced on how
  // full its buildings really run, so that the price pays for the idle weeks too.
  const plan = isStore(id) ? K.aiStorePlanUtil : Math.min(K.aiPlanUtil, Math.max(K.aiPlanUtilFloor, c.market.runRate?.[id] ?? K.aiPlanUtil));
  const fixed = (e.wages * (1 + admin) + e.maintenance - physicalUpkeep(id, e.weeklyRevenue / lost, base, averageFind(c, id)) + e.depreciation + e.propertyTax + e.rent) / plan;
  const want = Math.min(K.aiTargetReturnRange[1], Math.max(K.aiTargetReturnRange[0], K.aiTargetReturn + (RIVAL_RETURN_ADJ[id] ?? 0)));
  const ret = ((want / (1 - K.corpTaxRate)) * e.capex) / K.ticksPerYear;
  const share = K.sgaRevenueShare * (1 + admin);
  return Math.max(1, Math.round((variable + fixed + ret / plan) / (units * Math.max(0.05, 1 - share))));
}
const entrantMemo = new WeakMap<World, { tick: number; asks: Map<string, number | null> }>();
/**
 * What a computer-run company would ask for a product in a city, were it to open there today. It is the company `entryStep` would
 * send: the richest of that trade, or of all when the trade has none. Null in a realm without any. Kept for the week, because the
 * build list asks for every product each time it is drawn.
 */
export function entrantPrice(s: GameState, id: ProductId, city: number): number | null {
  const w = worldOf(s);
  let memo = entrantMemo.get(w);
  if (!memo || memo.tick !== w.tick) entrantMemo.set(w, memo = { tick: w.tick, asks: new Map() });
  const key = `${id}:${city}`;
  let ask = memo.asks.get(key);
  if (ask === undefined) {
    const all = computersOf(w), trade = all.filter((r) => r.ai!.domain === RECIPES[id].domain);
    const pick = (trade.length ? trade : all).sort((a, b) => b.ledger.cash - a.ledger.cash)[0];
    ask = pick ? costPrice(pick, id, city, [...new Set([...pick.facilities.map((f) => f.recipe), id])]) : null;
    memo.asks.set(key, ask);
  }
  return ask;
}

/** Sets each product's asking price to full unit cost plus the target return on the building, at today's input prices and wages. */
export function priceFromCost(c: GameState): void {
  const made = [...new Set(c.facilities.map((f) => f.recipe))];
  // What it makes itself costs it its own asking price, so a chain is priced stage by stage; a few passes settle the order.
  for (let pass = 0; pass < 3; pass++) for (const id of made) {
    const blocks = c.facilities.filter((x) => x.recipe === id);
    // The largest block's city stands for the company's cost of making it.
    const f = blocks.reduce((a, b) => (countOf(b) > countOf(a) ? b : a));
    const p = policyOf(c, id);
    p.askPrice = costPrice(c, id, f.city ?? 0, made);
    // What is sold only where it is made is priced city by city, from what it costs to run there.
    if (pass === 2 && sellsLocally(id) && !isStore(id)) {
      p.cityAsk = {};
      for (const b of blocks) p.cityAsk[b.city ?? 0] ??= costPrice(c, id, b.city ?? 0, made);
    }
  }
  // A store's price is the margin it needs on a batch of shelf space; that sets its markup on every good it carries.
  for (const id of made) {
    if (!isStore(id)) continue;
    // Each unit of a good takes its share of a batch, so it must carry that share of the batch's price on top of what it cost.
    const perShelfCent = (policyOf(c, id).askPrice ?? RECIPES[id].referenceUnitPriceCents) / storeThroughput(id);
    for (const g of merchOf(id)) {
      const cost = priceOf(c, g) * (RECIPES[g].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(g, makerQuality(c, g)));
      policyOf(c, g).shelfAdd = Math.round(perShelfCent * shelfRef(g));
      policyOf(c, g).shelfMarkup = Math.min(1.5, (perShelfCent * shelfRef(g)) / Math.max(1, cost));
    }
  }
}
