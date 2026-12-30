/**
 * Computer-run companies (supply web, piece 2). Each is a real company on the player's rules: its
 * own books, buildings, Employees, stock and prices. They hold their buildings in blocks of
 * identical sites so that a realm's worth of capacity stays cheap to simulate.
 *
 * This first step gives them the household markets: finished goods, shops and services. They buy
 * their inputs from the exchange, as the player does. Raw and intermediate producers come next.
 */
import { RECIPES, ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import { isConsumerProduct } from '../data/households.ts';
import { post } from './ledger.ts';
import { blankCompany, policyOf, zeroSitePnl } from './state.ts';
import type { Facility, GameState } from './state.ts';
import { capexFor, countOf, creditAvailable, estimate } from './company.ts';
import { economyOf, refreshEconomy, sellsLocally } from './economy.ts';

const DOMAIN_NAME: Record<string, string> = {
  ENERGY_UTILITIES: 'Energy', FOOD_BEV_HOSPITALITY: 'Foods', MANUFACTURING_LOGISTICS: 'Industries', TECH_SOFTWARE: 'Tech',
  REAL_ESTATE_CONSTRUCTION: 'Property', MEDIA_CREATIVE_RETAIL: 'Retail', FINANCIAL_SERVICES: 'Financial',
};
const HOUSES = ['Northgate', 'Meridian', 'Halcyon', 'Ironvale', 'Crestline', 'Bluewater', 'Summit', 'Arden', 'Kestrel', 'Lumen', 'Vantage', 'Pinecrest', 'Orchard', 'Redfern'];

function addBlock(c: GameState, recipe: ProductId, city: number, count: number): void {
  const cost = capexFor(recipe, 1, 1) * count;
  const f: Facility = {
    id: c.nextFacilityId++, recipe, city, count, level: 1, staffPct: 100, automation: 0, extraMachines: 0, stance: 'standard', paused: false,
    condition: 0.9, site: 0.65, buildTicksLeft: 0, book: cost, accumDep: 0, maintFloor: K.defaultMaintFloor, useOptional: false,
    lastUtil: 0, lastQuality: 0, lastNote: '', pnl: zeroSitePnl(),
  };
  c.facilities.push(f);
  post(c.ledger, { ppe: cost, paidIn: -cost }, c.cf, 'financing');
  policyOf(c, recipe).sell = true;
}

/** Creates the realm's computer-run companies, sized to cover most of what households want to buy. */
export function seedRivals(s: GameState): void {
  const T = tunedRecipes();
  const econ = economyOf(s);
  const blocks: { id: ProductId; city: number; count: number }[] = [];
  const households = (id: ProductId) => (isConsumerProduct(id) ? econ.reduce((a, e) => a + (e.demand[id] ?? 0), 0) : 0);
  // How many sites the realm needs of everything: what households buy, plus what those makers use,
  // plus what their suppliers use, and so on down the chain.
  const sites: Partial<Record<ProductId, number>> = {};
  const use: Partial<Record<ProductId, number>> = {};
  for (let pass = 0; pass < 12; pass++) {
    for (const id of ALL_PRODUCT_IDS) use[id] = 0;
    for (const id of ALL_PRODUCT_IDS) for (const i of T[id].inputs) if (!i.optional) use[i.productId] = (use[i.productId] ?? 0) + (sites[id] ?? 0) * T[id].capacityMilli * i.qty;
    for (const id of ALL_PRODUCT_IDS) sites[id] = (K.aiCoverage * (households(id) + (use[id] ?? 0))) / T[id].capacityMilli;
  }
  for (const id of ALL_PRODUCT_IDS) {
    const n = sites[id] ?? 0;
    if (n <= 0) continue;
    if (sellsLocally(id)) {
      const total = households(id);
      econ.forEach((e, city) => blocks.push({ id, city, count: total > 0 ? (n * (e.demand[id] ?? 0)) / total : n / econ.length }));
    } else {
      // Spread over the cities by population, so no one town is asked for more Employees than it has.
      const people = (s.cities ?? []).map((c) => c.people[0] + c.people[1] + c.people[2]);
      const all = people.reduce((x, y) => x + y, 0);
      people.forEach((p, city) => blocks.push({ id, city, count: all > 0 ? (n * p) / all : n }));
    }
  }
  const domains = [...new Set(blocks.map((b) => RECIPES[b.id].domain))];
  const rivals: GameState[] = [];
  let house = s.rng % HOUSES.length;
  for (const domain of domains) {
    K.aiSplit.forEach((share) => {
      const c = blankCompany(s, `${HOUSES[house++ % HOUSES.length]} ${DOMAIN_NAME[domain] ?? domain}`, domain);
      let weeklyRevenue = 0;
      for (const b of blocks) {
        if (RECIPES[b.id].domain !== domain) continue;
        const count = Math.round(b.count * share);
        if (count < 1) continue;
        addBlock(c, b.id, b.city, count);
        weeklyRevenue += (count * T[b.id].capacityMilli * RECIPES[b.id].referenceUnitPriceCents) / 1000;
      }
      if (!c.facilities.length) return;
      // They are going concerns: their shops already have their custom.
      c.lastLocal = {};
      for (const f of c.facilities) c.lastLocal[sellsLocally(f.recipe) ? `${f.city}:${f.recipe}` : `x:${f.recipe}`] = countOf(f) * T[f.recipe].capacityMilli;
      const cash = Math.round(weeklyRevenue * K.aiStartCashWeeks);
      post(c.ledger, { cash, paidIn: -cash }, c.cf, 'financing');
      c.history.push({ tick: s.tick, ledger: { ...c.ledger }, cf: { ...c.cf } });
      rivals.push(c);
    });
  }
  s.rivals = rivals;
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
}

/** One week of decisions for a computer-run company: pay tax, tune prices, and grow or shrink once a quarter. */
export function rivalStep(c: GameState): void {
  const tick = c.tick + 1;
  const l = c.ledger;
  if (l.taxesDuePriorYear < 0 && c.tax.graceTicksLeft <= 2) {
    const due = -l.taxesDuePriorYear;
    if (due <= l.cash + creditAvailable(c)) { post(l, { taxesDuePriorYear: due, cash: -due }, c.cf, 'operating'); if (c.gov) c.gov.taxesReceived += due; }
  }
  // Owners refinance a company that has run dry, so a bad stretch does not end its supply for good.
  if (l.overdraft < 0) {
    let weekly = 0;
    for (const f of c.facilities) weekly += (countOf(f) * tunedRecipes()[f.recipe].capacityMilli * RECIPES[f.recipe].referenceUnitPriceCents) / 1000;
    const amount = -l.overdraft + Math.round(weekly * K.aiRescueWeeks);
    post(l, { cash: amount, paidIn: -amount }, c.cf, 'financing');
    post(l, { overdraft: -l.overdraft, cash: l.overdraft }, c.cf, 'financing');
    c.ai!.rescues = (c.ai!.rescues ?? 0) + 1;
  }
  if (tick % K.ticksPerMonth === 0) {
    // Prices follow how well the output is selling.
    for (const id of new Set(c.facilities.map((f) => f.recipe))) {
      const p = policyOf(c, id);
      const sites = c.facilities.filter((f) => f.recipe === id);
      const fl = c.flows[id];
      const util = sites.reduce((x, f) => x + f.lastUtil * countOf(f), 0) / Math.max(1, sites.reduce((x, f) => x + countOf(f), 0));
      const slow = util < 0.8;
      const soldOut = util > 0.97;
      const now = p.pendingAskOffset ?? p.askOffset;
      if (slow && now > -K.aiAskBand) p.pendingAskOffset = Math.round((now - 0.01) * 100) / 100;
      else if (soldOut && now < K.aiAskBand) p.pendingAskOffset = Math.round((now + 0.01) * 100) / 100;
    }
  }
  if (tick % K.ticksPerQuarter === 0) {
    for (const f of c.facilities) {
      const n = countOf(f);
      const step = Math.max(1, Math.round(n * K.aiGrowStep));
      const e = estimate(c, f.recipe, 1, 100, false, 0, f.city ?? 0, 1);
      const busy = f.lastUtil > 0.97;
      const idle = f.lastUtil < 0.6;
      if (busy && e.roic > K.roicAtSimplest * K.aiHurdleShare) {
        const cost = capexFor(f.recipe, 1, 1) * step;
        if (cost < l.cash * 0.5) { post(l, { ppe: cost, cash: -cost }, c.cf, 'investing'); f.book += cost; f.count = n + step; }
      } else if ((idle || e.roic < 0) && n > step) {
        const share = step / n;
        const book = Math.round(f.book * share), dep = Math.round(f.accumDep * share);
        const proceeds = Math.round((book - dep) * K.divestRecovery);
        post(l, { cash: proceeds, accumDep: dep, disposal: book - dep - proceeds, ppe: -book }, c.cf, 'investing');
        f.book -= book; f.accumDep -= dep; f.count = n - step;
      }
    }
  }
}
