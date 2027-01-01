/**
 * Brings the numbers a world keeps in its saved state in line with today's settings. Most settings are read from `src/data` every week and
 * need nothing. What was worked out from them when the world was made, and kept since, stays as it was; this works it out again. The
 * operator's command makes a plan (`planRebalance`), the plan waits in `game.rebalances`, and the tick job takes one step before each week
 * (`rebalanceStep`). A step is worked out from the world, the plan and its number alone, so a week that is run again gives the same.
 *
 * What a new world would open with (`openingOf`) is the measure for people, jobs at other employers, land and minerals. In a world whose
 * settings have not changed those come out as they are, so a plan for it is empty. Computer-run makers and their prices go on from where
 * they are: what last week's numbers, made under the old settings, say against the same ones worked out under today's.
 */
import type { Queryable } from '../../db/client.ts';
import { K } from '../../data/constants.ts';
import { tunedRecipes } from '../../data/balance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { blockCost, countOf } from '../../engine/company.ts';
import { recountLand } from '../../engine/districts.ts';
import { governmentWants, newCities, refreshEconomy, sellsLocally } from '../../engine/economy.ts';
import { post } from '../../engine/ledger.ts';
import { computePrice } from '../../engine/market.ts';
import { dropCrop } from '../../engine/physical.ts';
import { cloneWorld, computersOf, humansOf, runningOf } from '../../engine/realm.ts';
import { addBlock, priceFromCost, realmSiteNeeds, realmSitesOf } from '../../engine/rivals.ts';
import { equityValue, listingOf, reprice, sharesFor } from '../../engine/shares.ts';
import type { GameState } from '../../engine/state.ts';
import { linkRealm, weeklyNeeds } from '../../engine/tick.ts';
import { newWorld } from '../../engine/world.ts';

type Tier3 = [number, number, number];
export interface RebalancePlan {
  /** For each tier, what the opening population is multiplied by. */
  people?: Tier3;
  /** Jobs at other employers, by city and tier, to add in all. */
  jobs?: number[][];
  /** By city: its wage index, and its districts' area and base price. */
  cities?: { wageIndex?: number; districts: Record<string, { area: number; base: number }> }[];
  /** By mineral: what the record of digging is multiplied by. */
  ground?: Partial<Record<ProductId, number>>;
  /** By product: how many sites computer-run companies are to have in all, and had. */
  sites?: Partial<Record<ProductId, { from: number; to: number }>>;
  /** Products whose makers ask a price that is out of date. */
  asks?: ProductId[];
  /** Products that would jump to a new reference price at once: the pressure that holds them at last week's price, and fades. */
  pressure?: Partial<Record<ProductId, number>>;
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const TIERS = [0, 1, 2] as const;
/** Differences smaller than these are what any running world shows, not a change of settings. */
const BAND = { jobs: 0.02, sites: 0.1, asks: 0.05 };
/** No maker is taken past this many times what it is, or under one part in as many: a number that asks for more is a mistake to look at. */
const MOST = 4;

/** The number a world was made from, if its map is that of one of these. */
export function seedOf(w: GameState, guess: number[]): number | null {
  const same = (seed: number): boolean => { const c = newCities(seed, w.cities!.length); return c.every((x, i) => x.x === w.cities![i].x && x.y === w.cities![i].y); };
  const known = guess.find((n) => Number.isInteger(n) && n > 0 && same(n));
  if (known !== undefined) return known;
  for (let n = 1; n <= 1000; n++) if (same(n)) return n;
  return null;
}
/** The world as today's settings would open it. */
export const openingOf = (seed: number): GameState => newWorld(seed);

/** What the realm wants of each product in a week under today's settings, and how much its computer-run makers can make. */
function wants(w: GameState): Partial<Record<ProductId, number>> {
  const out: Partial<Record<ProductId, number>> = {};
  for (const e of w.econ ?? []) for (const [id, n] of Object.entries(e.demand) as [ProductId, number][]) out[id] = (out[id] ?? 0) + n;
  for (const id of ALL_PRODUCT_IDS) { const n = governmentWants(w, id); if (n) out[id] = (out[id] ?? 0) + n; }
  for (const [id, n] of Object.entries(w.realmNeeds ?? {}) as [ProductId, number][]) out[id] = (out[id] ?? 0) + n;
  return out;
}
function needsNow(w: GameState): Partial<Record<ProductId, number>> {
  const out: Partial<Record<ProductId, number>> = {};
  for (const c of runningOf(w)) for (const [id, n] of weeklyNeeds(c, w.tick + 1)) out[id] = (out[id] ?? 0) + n;
  return out;
}
const sitesOf = (w: GameState): Partial<Record<ProductId, number>> => {
  const out: Partial<Record<ProductId, number>> = {};
  for (const c of computersOf(w)) for (const f of c.facilities) out[f.recipe] = (out[f.recipe] ?? 0) + countOf(f);
  return out;
};
function planSites(w: GameState): RebalancePlan['sites'] {
  // A world that has not run a week has nothing to go by, and needs nothing.
  if (!w.realmSites || !w.realmNeeds) return undefined;
  const old = wants(w), from = sitesOf(w), T = tunedRecipes(), was = w.realmSites, t = cloneWorld(w), out: NonNullable<RebalancePlan['sites']> = {};
  // What players have built since last week is not in last week's list.
  const now = realmSitesOf(runningOf(w).map((c) => (c.ai ? c : { ...c, facilities: c.facilities.filter((f) => f.pnlPrev) })), w.cities!.length), yields = (id: ProductId): number => (was[id] && now[id] && sum(was[id]!) > 0 ? sum(now[id]!) / sum(was[id]!) : 1);
  refreshEconomy(t, false);
  const to = { ...from };
  // What makers use follows how many they are, down the chain.
  for (let pass = 0; pass < 8; pass++) {
    t.realmNeeds = needsNow(t);
    const want = wants(t);
    for (const id of Object.keys(from) as ProductId[]) {
      const asked = old[id] && want[id] ? want[id]! / old[id]! / yields(id) : 1, factor = Math.min(MOST, Math.max(1 / MOST, asked));
      to[id] = Math.abs(factor - 1) < BAND.sites ? from[id] : Math.max(1, Math.round(from[id]! * factor));
    }
    for (const [i, c] of computersOf(t).entries()) for (const [j, f] of c.facilities.entries()) f.count = countOf(computersOf(w)[i].facilities[j]) * (to[f.recipe]! / from[f.recipe]!);
  }
  for (const id of Object.keys(from) as ProductId[]) if (to[id] !== from[id]) out[id] = { from: from[id]!, to: to[id]! };
  // A product that is new to the world: nobody has wanted it yet, and no computer-run company would make it for two years (`entryStep`).
  const need = realmSiteNeeds(t), theirs = realmSitesOf(humansOf(w), w.cities!.length);
  for (const id of ALL_PRODUCT_IDS) {
    if (from[id] || w.orphaned?.[id] !== undefined || w.market.price[id] !== undefined || !need[id]) continue;
    const n = Math.round(need[id]! - sum(theirs[id] ?? []) / T[id].capacityMilli);
    if (n >= 1) out[id] = { from: 0, to: n };
  }
  return Object.keys(out).length ? out : undefined;
}

type Asks = Partial<Record<ProductId, { askPrice?: number; cityAsk?: Record<number, number>; shelfAdd?: number; shelfMarkup?: number }>>;
const asksOf = (c: GameState): Asks => Object.fromEntries(Object.entries(c.policy).map(([id, p]) => [id, { askPrice: p!.askPrice, cityAsk: p!.cityAsk && { ...p!.cityAsk }, shelfAdd: p!.shelfAdd, shelfMarkup: p!.shelfMarkup }]));

const tier = (rows: readonly (readonly number[])[], k: number): number => sum(rows.map((r) => r[k]));
/** Jobs at other employers that a world should have, by tier: those it would open with, and for people who came with players' companies their share. */
export function otherJobsAim(w: GameState, open: GameState): Tier3 {
  const base = w.popBase ?? w.cities!.map((c) => c.people), all = sum(base.map(sum));
  return TIERS.map((k) => tier(open.otherJobs!, k) + K.otherEmployersShare * (w.popExtra ?? 0) * (tier(base, k) / all)) as Tier3;
}

/** Everything that differs from what today's settings give. `seed` is that of the world; without one, what a new world would open with is not looked at. */
export function planRebalance(w: GameState, seed: number | null): RebalancePlan {
  const plan: RebalancePlan = {}, off = (a: number, b: number): boolean => Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(b));
  if (seed !== null) {
    const open = openingOf(seed), base = w.popBase ?? w.cities!.map((c) => [...c.people] as Tier3);
    const people = TIERS.map((k) => tier(open.cities!.map((c) => c.people), k) / tier(base, k)) as Tier3;
    if (people.some((f) => off(f, 1))) plan.people = people;
    if (w.otherJobs && open.otherJobs) {
      const aim = otherJobsAim(w, open), has = TIERS.map((k) => tier(w.otherJobs!, k));
      const grown = sum(TIERS.map((k) => (people[k] - 1) * tier(w.cities!.map((c) => c.people), k) * K.otherEmployersShare)); // comes with the people
      if (Math.abs(sum(aim) - sum(has) - grown) > BAND.jobs * sum(has)) {
        const gap = sum(aim) - sum(has) - grown, all = sum(w.cities!.map((c) => sum(c.people)));
        plan.jobs = w.cities!.map((c) => c.people.map((n) => Math.round((gap * n) / all)));
      }
    }
    const cities = w.cities!.map((c, i) => {
      const o = open.cities![i], districts: Record<string, { area: number; base: number }> = {};
      for (const [id, d] of Object.entries(o.districts ?? {})) { const has = c.districts?.[id as 'downtown']; if (!has || off(has.area, d.area) || off(has.base, d.base)) districts[id] = { area: d.area, base: d.base }; }
      return { ...(off(c.wageIndex, o.wageIndex) ? { wageIndex: o.wageIndex } : {}), districts };
    });
    if (cities.some((c) => c.wageIndex !== undefined || Object.keys(c.districts).length)) plan.cities = cities;
    const ground: NonNullable<RebalancePlan['ground']> = {};
    for (const [id, g] of Object.entries(w.ground ?? {}) as [ProductId, { open: number }][]) { const o = open.ground?.[id]; if (o && off(g.open, o.open)) ground[id] = o.open / g.open; }
    if (Object.keys(ground).length) plan.ground = ground;
  }
  const sites = planSites(w);
  if (sites) plan.sites = sites;
  const t = cloneWorld(w), asks = new Set<ProductId>();
  for (const c of computersOf(t)) {
    const was = asksOf(c);
    priceFromCost(c);
    for (const [id, p] of Object.entries(c.policy) as [ProductId, { askPrice?: number }][]) { const old = was[id]?.askPrice; if (old && p.askPrice && Math.abs(p.askPrice / old - 1) > BAND.asks) asks.add(id); }
  }
  if (asks.size) plan.asks = ALL_PRODUCT_IDS.filter((id) => asks.has(id));
  const pressure: NonNullable<RebalancePlan['pressure']> = {};
  for (const id of ALL_PRODUCT_IDS) {
    const has = w.market.price[id], next = has === undefined ? 0 : computePrice(w, id, w.tick + 1);
    // What computer-run companies make goes on from last week's price by itself (`refreshPrices`).
    if (has !== undefined && !w.realmMakers?.[id] && Math.abs(next / has - 1) > 0.01) pressure[id] = -Math.log(has / next) / K.pressureEta;
  }
  if (Object.keys(pressure).length) plan.pressure = pressure;
  return plan;
}
export const emptyPlan = (p: RebalancePlan): boolean => Object.keys(p).length === 0;

/** The investors put more money into a computer-run company, for shares at today's value. It is on the record as money they brought in (`pool.contributed`). */
function fund(w: GameState, c: GameState, amount: number): void {
  const x = listingOf(c), pool = w.capital?.pool;
  if (!x || !pool) return;
  const n = sharesFor(x, Math.max(0, equityValue(c) - amount), amount);
  x.held.pool += n; x.shares += n; x.poolCost += amount;
  pool.contributed += amount;
  reprice(c, x);
}
/** Opens or closes sites of one product, over the companies that make it by how many they have. */
function moveSites(w: GameState, id: ProductId, by: number): void {
  const blocks = computersOf(w).flatMap((c) => c.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0).map((f) => ({ c, f, n: countOf(f) }))), all = sum(blocks.map((b) => b.n));
  if (by > 0 && !all) {
    // The richest company of the trade starts it, as `entryStep` would: near its customers, or else where most people live.
    const makers = computersOf(w), trade = makers.filter((c) => c.ai!.domain === RECIPES[id].domain), c = [...(trade.length ? trade : makers)].sort((a, b) => b.ledger.cash - a.ledger.cash)[0];
    if (!c) return;
    const people = w.cities!.map((x) => sum(x.people)), total = sum(people), cost = blockCost(id, 1, 1);
    const put = (city: number, n: number): void => { if (n > 0) { addBlock(c, id, city, n); fund(w, c, cost * n); } };
    if (sellsLocally(id)) spread(by, people.map((n) => n / total)).forEach((n, city) => put(city, n)); else put(people.indexOf(Math.max(...people)), by);
    return;
  }
  spread(Math.abs(by), blocks.map((b) => b.n / all)).forEach((n, i) => {
    const { c, f } = blocks[i];
    if (!n) return;
    if (by > 0) {
      const cost = blockCost(id, 1, 1) * n;
      post(c.ledger, { ppe: cost, paidIn: -cost }, c.cf, 'financing');
      f.book += cost; f.count = countOf(f) + n;
      fund(w, c, cost);
      return;
    }
    // Sold as they sell what stands idle (`rivalStep`), but never the last.
    const cut = Math.min(n, countOf(f) - 1);
    if (cut <= 0) return;
    const part = cut / countOf(f), book = Math.round(f.book * part), dep = Math.round(f.accumDep * part), proceeds = Math.round((book - dep) * K.aiShrinkRecovery);
    post(c.ledger, { cash: proceeds, accumDep: dep, disposal: book - dep - proceeds, ppe: -book }, c.cf, 'investing');
    f.book -= book; f.accumDep -= dep; f.count = countOf(f) - cut;
    if (f.count < 1) dropCrop(c, f);
  });
}
/** Whole numbers that add up to `n`, by weight, the largest remainders first. */
function spread(n: number, weights: number[]): number[] {
  const exact = weights.map((w) => n * w), out = exact.map(Math.floor);
  const order = exact.map((_, i) => i).sort((a, b) => exact[b] - out[b] - (exact[a] - out[a]) || a - b);
  for (let i = 0, left = n - sum(out); left > 0; i++, left--) out[order[i % order.length]]++;
  return out;
}

/** Takes step `k` of `weeks` in a world between two weeks. Each step goes an equal part of what is left, so the last one arrives. */
export function rebalanceStep(w: GameState, plan: RebalancePlan, k: number, weeks: number): void {
  const left = weeks - k + 1, toward = (now: number, aim: number): number => now + (aim - now) / left;
  if (plan.people) {
    const base = (w.popBase ??= w.cities!.map((c) => [...c.people] as Tier3)), f = plan.people.map((n) => n ** (1 / weeks));
    const scale = (): number => { const n = sum(base.map(sum)); return (n + (w.popExtra ?? 0)) / n; };
    w.cities!.forEach((c, i) => { if (c.moved) c.moved *= sum(base[i].map((n, t) => n * f[t])) / sum(base[i]); });
    for (const row of base) for (const t of TIERS) row[t] *= f[t];
    const s = scale();
    w.cities!.forEach((c, i) => { for (const t of TIERS) {
      const next = Math.round(base[i][t] * s);
      if (w.otherJobs?.[i]) w.otherJobs[i][t] = Math.max(0, w.otherJobs[i][t] + Math.floor((next - c.people[t]) * K.otherEmployersShare));
      c.people[t] = next;
    } });
  }
  if (plan.jobs) plan.jobs.forEach((row, i) => row.forEach((n, t) => { const part = Math.round((n * k) / weeks) - Math.round((n * (k - 1)) / weeks), o = w.otherJobs![i]; o[t] = Math.max(0, o[t] + part); }));
  plan.cities?.forEach((to, i) => {
    const c = w.cities![i];
    if (to.wageIndex !== undefined) c.wageIndex = left === 1 ? to.wageIndex : toward(c.wageIndex, to.wageIndex);
    for (const [id, d] of Object.entries(to.districts)) {
      const has = c.districts![id as 'downtown'];
      if (!has) c.districts![id as 'downtown'] = { area: d.area, base: d.base, price: d.base, used: 0 };
      else { has.area = Math.round(toward(has.area, d.area)); has.base = Math.round(toward(has.base, d.base)); }
    }
  });
  for (const [id, f] of Object.entries(plan.ground ?? {}) as [ProductId, number][]) { const g = w.ground?.[id]; if (g) for (const key of ['open', 'taken', 'need'] as const) g[key] = Math.round(g[key] * f ** (1 / weeks)); }
  // By the plan's own steps: what the companies open and close by themselves meanwhile comes on top.
  for (const [id, { from, to }] of Object.entries(plan.sites ?? {}) as [ProductId, { from: number; to: number }][]) { const at = (n: number): number => Math.round(((to - from) * n) / weeks), by = at(k) - at(k - 1); if (by) moveSites(w, id, by); }
  if (k === 1) for (const [id, p] of Object.entries(plan.pressure ?? {}) as [ProductId, number][]) w.market.pressure[id] = (w.market.pressure[id] ?? 0) + p;
  if (plan.cities || plan.sites) recountLand(w);
  linkRealm(w);
  if (plan.asks) for (const c of computersOf(w)) {
    const was = asksOf(c);
    priceFromCost(c);
    for (const [key, old] of Object.entries(was)) {
      const id = key as ProductId, p = c.policy[id]!, part = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined || b === undefined ? b : Math.max(1, Math.round(toward(a, b))));
      if (!plan.asks.includes(id)) { Object.assign(p, old); for (const f of Object.keys(old!) as (keyof typeof p)[]) if (p[f] === undefined) delete p[f]; continue; }
      p.askPrice = part(old!.askPrice, p.askPrice);
      if (p.cityAsk) for (const city of Object.keys(p.cityAsk)) p.cityAsk[Number(city)] = part(old!.cityAsk?.[Number(city)], p.cityAsk[Number(city)])!;
    }
  }
  // What is usual for a city is measured again once people and jobs are where they belong (`migrationStep`).
  if (left === 1 && (plan.people || plan.jobs)) delete w.usualIdle;
}

// --- the plan that is under way -------------------------------------------------------------------
export interface Running { plan: RebalancePlan; weeks: number; done: number }
export async function rebalanceOf(q: Queryable, worldId: number): Promise<Running | null> {
  return (await q.query<Running>('select plan, weeks, done from game.rebalances where world_id = $1', [worldId]))[0] ?? null;
}
export const dropRebalance = (q: Queryable, worldId: number): Promise<unknown> => q.query('delete from game.rebalances where world_id = $1', [worldId]);
export const startRebalance = (q: Queryable, worldId: number, plan: RebalancePlan, weeks: number, done = 0): Promise<unknown> =>
  q.query('insert into game.rebalances (world_id, plan, weeks, done) values ($1, $2::json, $3, $4)', [worldId, JSON.stringify(plan), weeks, done]);
/** Writes down that the week `tick` was resolved with the next step, or without it and why. */
export async function settleRebalance(q: Queryable, worldId: number, tick: number, r: Running, failed: string | null, at: Date): Promise<void> {
  const last = r.done + 1 >= r.weeks;
  if (failed !== null || last) await dropRebalance(q, worldId); else await q.query('update game.rebalances set done = done + 1 where world_id = $1', [worldId]);
  await q.query(`insert into game.operator_log (at, world_id, command, tick, summary) values ($1, $2, 'rebalance (tick job)', $3, $4)`,
    [at, worldId, tick - 1, failed === null ? `Week ${tick} was resolved with step ${r.done + 1} of ${r.weeks}${last ? ', the last' : ''}.` : `Week ${tick} could not be resolved with step ${r.done + 1} of ${r.weeks}, so the rebalance ended there: ${failed}`]);
}
