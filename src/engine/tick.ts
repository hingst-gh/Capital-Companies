/**
 * Weekly tick resolution, in the PRD's fixed order:
 *  1 quote activation and timers, 2-3 sourcing, 4 production and maintenance,
 *  5 sales, 6 accruals and periodic closes.
 */
import { RECIPES, ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { tunedRecipes, TIER_ORDER } from '../data/balance.ts';
import type { TunedRecipe } from '../data/balance.ts';
import { assertBalanced, post, pretaxIncome, valueOf } from './ledger.ts';
import { holdingOf, policyOf, sitePnlOf } from './state.ts';
import type { BuyLimit, Facility, Flow, GameState, Holding } from './state.ts';
import { priceOf, qualityMult, refreshPrices } from './market.ts';
import { unitVolumeM3, refreshEconomy, economyOf, sellDepth, sellsLocally, cheapestFreight, originsOf, buyDepth } from './economy.ts';
import { CONSUMER_PRODUCTS } from '../data/households.ts';
import { entryStep, rivalStep } from './rivals.ts';
import { isConsumerProduct } from '../data/households.ts';
import { laborValueAt, capacityOf, complexity, creditAvailable, machineCount, machineQuality, machineUnitCost, weeklyWages, weeklyWear } from './company.ts';

type Pool = Map<ProductId, Holding>;

function flowOf(s: GameState, id: ProductId): Flow {
  return (s.flows[id] ??= { produced: 0, sold: 0, bought: 0, imported: 0, revenue: 0, avgPrice: 0 });
}

function spendable(s: GameState): number {
  return s.ledger.cash + creditAvailable(s);
}

/** Units the exchange will still sell the player this tick, in milli-units. */
function marketAvailable(s: GameState, id: ProductId): number {
  const fl = flowOf(s, id);
  return Math.max(0, Math.floor(buyDepth(s, id) * K.maxTradeShare) - (fl.bought - (fl.direct ?? 0)));
}

export function buyUnitPrice(s: GameState, id: ProductId): number {
  return Math.round(priceOf(s, id) * (1 + K.defaultBidPremium / 2));
}
export function importUnitPrice(id: ProductId): number {
  return Math.round(RECIPES[id].referenceUnitPriceCents * K.importMarkup);
}

/** The companies whose stock is on offer this tick. Set only while a tick is producing. */
let activeRuns: Run[] | null = null;
/** For the computer-run company now producing: how much of each service it uses it leaves to better-value makers. */
let serviceYield: Map<ProductId, number> | null = null;

export function buyLimitOf(s: GameState, recipe: ProductId, input: ProductId): BuyLimit {
  return s.buyLimits?.[`${recipe}:${input}`] ?? {};
}
/** One source a company can buy an input from this week. */
export interface InputOffer { from: string; kind: 'company' | 'exchange' | 'import'; left: number; unit: number; quality: number; /** Price for the quality: unit price over the quality multiplier. Lower is better value. */ score: number; run?: Run }
interface Seller { c: GameState; par: Map<ProductId, number> }
function offersFor(s: GameState, id: ProductId, sellers: Seller[]): InputOffer[] {
  const out: InputOffer[] = [];
  const value = (unit: number, quality: number): number => unit / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality));
  // Goods households buy still reach companies through the exchange, after households have had their pick.
  if (RECIPES[id].storable && !isConsumerProduct(id)) for (const run of sellers) {
    const c = run.c, h = c.inv[id];
    if (c === s || !h || h.qty <= 0 || !policyOf(c, id).sell) continue;
    const left = h.qty - (run.par.get(id) ?? 0);
    if (left <= 0) continue;
    const unit = sellUnitPrice(c, id, h.quality);
    out.push({ from: c.ai?.name ?? 'Another company', kind: 'company', left, unit, quality: h.quality, score: value(unit, h.quality), run: 'pool' in run ? run as Run : undefined });
  }
  // Where companies in the realm make and trade a stored good, there is no anonymous seller either: only them, then imports.
  const realOnly = RECIPES[id].storable && !isConsumerProduct(id) && !outsideBuys(s, id);
  const m = realOnly ? 0 : marketAvailable(s, id);
  if (m > 0) out.push({ from: 'Exchange', kind: 'exchange', left: m, unit: buyUnitPrice(s, id), quality: K.marketQuality, score: value(buyUnitPrice(s, id), K.marketQuality) });
  if (policyOf(s, id).allowImport) out.push({ from: 'Import desk', kind: 'import', left: Number.MAX_SAFE_INTEGER, unit: importUnitPrice(id), quality: K.importQuality, score: value(importUnitPrice(id), K.importQuality) });
  const rank = { company: 0, exchange: 1, import: 2 };
  return out.sort((a, b) => a.score - b.score || rank[a.kind] - rank[b.kind]);
}
/** True when an offer passes a building type's limits. Quality is ignored for products that have none. */
export function offerPasses(id: ProductId, o: { unit: number; quality: number }, lim: BuyLimit): boolean {
  if (lim.maxPrice !== undefined && o.unit > lim.maxPrice) return false;
  return lim.minQ === undefined || RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' || o.quality >= lim.minQ;
}
/** What is on offer for an input right now, best value first: other companies' spare stock, the exchange, the import desk. */
export function inputOffers(s: GameState, id: ProductId): InputOffer[] {
  const tick = s.tick + 1;
  return offersFor(s, id, (s.rivals ?? []).map((c) => ({ c, par: parTargets(c, tick) })));
}

/**
 * Buys up to `want` milli-units from the offers that pass the limits, best value for the quality first. Stock bought from another
 * company moves cash to that company; the exchange and the import desk are outside the realm.
 * Returns what was acquired. Cash leaves as an inventory purchase.
 */
function buy(s: GameState, id: ProductId, want: number, lim: BuyLimit = {}, stat?: { skipped: number }): Holding {
  const got: Holding = { qty: 0, cost: 0, quality: K.marketQuality };
  if (want <= 0) return got;
  const fl = flowOf(s, id);
  const all = offersFor(s, id, activeRuns ?? []);
  const offers = all.filter((o) => offerPasses(id, o, lim));
  if (stat) stat.skipped += all.length - offers.length;
  let budget = spendable(s);
  let rest = want;
  const take = (o: InputOffer, ask: number): void => {
    let q = Math.min(ask, o.left, rest);
    if (valueOf(q, o.unit) > budget) q = Math.max(0, Math.floor((budget * 1000) / o.unit));
    if (q <= 0) return;
    const cost = valueOf(q, o.unit);
    if (o.run) {
      const c = o.run.c;
      const slice = takeFrom(c.inv[id]!, q);
      post(c.ledger, { cash: cost, revenue: -cost }, c.cf, 'operating');
      if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
      const sf = flowOf(c, id);
      sf.sold += q; sf.revenue += cost; sf.avgPrice = o.unit; noteSale(sf, id, cost, o.quality);
      o.run.revenue += cost;
      o.run.soldLocal[`x:${id}`] = (o.run.soldLocal[`x:${id}`] ?? 0) + q;
      fl.direct = (fl.direct ?? 0) + q;
    }
    got.quality = (got.quality * got.qty + o.quality * q) / (got.qty + q);
    got.qty += q; got.cost += cost;
    budget -= cost; rest -= q; o.left -= q;
    if (o.kind === 'import') fl.imported += q; else fl.bought += q;
  };
  for (let a = 0; a < offers.length && rest > 0;) {
    let b = a + 1;
    // Companies asking within the tie band share the order by what they have.
    while (offers[a].kind === 'company' && b < offers.length && offers[b].kind === 'company' && offers[b].score - offers[a].score <= K.priceTieBand * offers[a].score) b++;
    const group = offers.slice(a, b);
    if (group.length > 1) {
      const total = group.reduce((x, o) => x + o.left, 0), pot = rest;
      for (const o of group) take(o, Math.floor((pot * o.left) / total));
    }
    for (const o of group) take(o, rest);
    a = b;
  }
  if (got.cost > 0) post(s.ledger, { inventory: got.cost, cash: -got.cost }, s.cf, 'operating');
  return got;
}

function addTo(h: Holding, add: Holding): void {
  if (add.qty <= 0) return;
  h.quality = (h.quality * h.qty + add.quality * add.qty) / (h.qty + add.qty);
  h.qty += add.qty;
  h.cost += add.cost;
}
/** Removes `qty` from a holding at average cost and returns the removed slice. */
function takeFrom(h: Holding, qty: number): Holding {
  const q = Math.min(qty, h.qty);
  if (q <= 0) return { qty: 0, cost: 0, quality: h.quality };
  const cost = q === h.qty ? h.cost : Math.round((h.cost * q) / h.qty);
  h.qty -= q;
  h.cost -= cost;
  return { qty: q, cost, quality: h.quality };
}

function stdMult(id: ProductId, quality: number): number {
  return RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality);
}
function askOffsetOf(s: GameState, id: ProductId): number {
  const p = policyOf(s, id);
  if (p.askPrice === undefined) return p.askOffset;
  return p.askPrice / Math.max(1, priceOf(s, id) * stdMult(id, s.inv[id]?.quality ?? K.aiQualityCap)) - 1;
}
/** Books a sale's revenue restated at standard quality, which is what the market price is averaged from. */
function noteSale(fl: Flow, id: ProductId, revenue: number, quality: number): void {
  fl.norm = (fl.norm ?? 0) + revenue / stdMult(id, quality);
}
/**
 * True when the outside book still buys this: nobody in the realm makes it, or nobody in the realm
 * uses it (until building work consumes materials, construction goods have no customer here).
 */
export function outsideBuys(s: GameState, id: ProductId): boolean {
  if (!s.realmMakers?.[id]) return true;
  return !isConsumerProduct(id) && !((s.realmNeeds?.[id] ?? 0) > 0);
}
/** Milli-units the exchange will still take from the player this tick at the posted ask. */
function reach(s: GameState, id: ProductId, depth: number): number {
  const o = askOffsetOf(s, id);
  const want = depth * K.baseSellShare * Math.pow(Math.max(0.05, 1 + o), -K.askElasticity);
  return Math.floor(Math.min(want, depth * K.maxTradeShare));
}
/** Milli-units one city's households will still take from the player this tick (products that cannot be shipped). */
export function sellableIn(s: GameState, id: ProductId, city: number): number {
  const c = economyOf(s)[city];
  if (!c) return 0;
  return Math.max(0, reach(s, id, c.demand[id] ?? 0) - (c.sold[id] ?? 0));
}
export function sellable(s: GameState, id: ProductId): number {
  if (sellsLocally(id)) {
    // Only the cities where we run this business count.
    const cities = new Set(s.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0 && !f.paused).map((f) => f.city ?? 0));
    let total = 0;
    for (const c of cities) total += sellableIn(s, id, c);
    return total;
  }
  if (isConsumerProduct(id)) {
    // Goods ship to every city's households.
    let total = 0;
    for (let c = 0; c < economyOf(s).length; c++) total += sellableIn(s, id, c);
    return total;
  }
  if (!outsideBuys(s, id)) return 0;
  return Math.max(0, reach(s, id, sellDepth(s, id)) - flowOf(s, id).sold);
}
/** Clearing price per unit: surplus split below market, the posted ask above it. */
export function sellUnitPrice(s: GameState, id: ProductId, quality: number): number {
  const fixed = policyOf(s, id).askPrice;
  if (fixed !== undefined) return Math.max(1, Math.round(fixed));
  const o = askOffsetOf(s, id);
  const qm = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality);
  return Math.max(1, Math.round(priceOf(s, id) * qm * (o <= 0 ? 1 + o / 2 : 1 + o)));
}

function sell(s: GameState, id: ProductId, h: Holding, qty: number, city?: number): number {
  const q = Math.min(qty, h.qty, city === undefined ? sellable(s, id) : sellableIn(s, id, city));
  if (q <= 0) return 0;
  if (city !== undefined) { const c = economyOf(s)[city]; c.sold[id] = (c.sold[id] ?? 0) + q; }
  const unit = sellUnitPrice(s, id, h.quality);
  const revenue = valueOf(q, unit);
  const slice = takeFrom(h, q);
  post(s.ledger, { cash: revenue, revenue: -revenue }, s.cf, 'operating');
  if (slice.cost) post(s.ledger, { cogs: slice.cost, inventory: -slice.cost });
  const fl = flowOf(s, id);
  fl.sold += q;
  fl.revenue += revenue;
  fl.avgPrice = unit;
  noteSale(fl, id, revenue, slice.quality);
  return revenue;
}
/** Charges the flat test freight fee for moving `qty` milli-units at `perUnit` cents each. */
function payFreight(s: GameState, qty: number, perUnit: number): void {
  const cost = valueOf(qty, perUnit);
  if (cost > 0) post(s.ledger, { freight: cost, cash: -cost }, s.cf, 'operating');
}
/** Full-rate weekly input need by product across running facilities, in milli-units. */
/** Cents per unit to send a product to homes as parcels: [carrier handling, the seller's own pick-and-pack wages]. */
export function parcelCostPerUnit(s: GameState, id: ProductId, city: number): [number, number] {
  const vol = unitVolumeM3(id);
  const wage = s.econ?.[city]?.wage[0] ?? K.weeklyWage[1];
  return [vol * K.parcelFeePerM3Cents, (vol * K.parcelHoursPerM3 * wage) / K.hoursPerEmployeeWeek];
}
/** Goods sold straight to households go out as parcels, which costs handling and extra hours. */
function shipToHome(s: GameState, id: ProductId, qty: number, city: number): void {
  const [fee, hours] = parcelCostPerUnit(s, id, city);
  payFreight(s, qty, fee);
  const wages = Math.round((qty * hours) / 1000);
  if (wages > 0) post(s.ledger, { wages, cash: -wages }, s.cf, 'operating');
}
export function weeklyNeeds(s: GameState, tick: number): Map<ProductId, number> {
  const T = tunedRecipes();
  const needs = new Map<ProductId, number>();
  for (const f of s.facilities) {
    const cap = capacityOf(f, tick);
    if (cap <= 0) continue;
    for (const i of T[f.recipe].inputs) {
      if (i.optional && !(f.useOptional && T[f.recipe].def.qualityWeights.agChem)) continue;
      needs.set(i.productId, (needs.get(i.productId) ?? 0) + Math.ceil(cap * i.qty));
    }
  }
  return needs;
}
/** Weeks of inputs a building type keeps on hand: its own setting, else the company default. */
export function parWeeksOf(s: GameState, recipe: ProductId): number {
  return s.parByType?.[recipe] ?? s.parTicks;
}
/** Input stock to hold, by product: each building's weekly need times its building type's par weeks. */
export function parTargets(s: GameState, tick: number): Map<ProductId, number> {
  const par = new Map<ProductId, number>();
  for (const [id, by] of parParts(s, tick)) { let n = 0; for (const q of by.values()) n += q; par.set(id, n); }
  return par;
}
/** The same input stock targets, split by the building type that wants them. */
export function parParts(s: GameState, tick: number): Map<ProductId, Map<ProductId, number>> {
  const T = tunedRecipes();
  const parts = new Map<ProductId, Map<ProductId, number>>();
  for (const f of s.facilities) {
    const cap = capacityOf(f, tick);
    if (cap <= 0) continue;
    const weeks = parWeeksOf(s, f.recipe);
    for (const i of T[f.recipe].inputs) {
      if (i.optional && !(f.useOptional && T[f.recipe].def.qualityWeights.agChem)) continue;
      let by = parts.get(i.productId);
      if (!by) parts.set(i.productId, by = new Map());
      by.set(f.recipe, (by.get(f.recipe) ?? 0) + Math.ceil(cap * i.qty) * weeks);
    }
  }
  return parts;
}
function ownOutput(s: GameState, tick: number): Map<ProductId, number> {
  const out = new Map<ProductId, number>();
  for (const f of s.facilities) out.set(f.recipe, (out.get(f.recipe) ?? 0) + capacityOf(f, tick));
  return out;
}

/**
 * How much of a local service a company's sites in one city may make this week: a little more than
 * they sold last week, plus a slice of their capacity. A new shop starts small and builds custom.
 */
function customAllowance(s: GameState, id: ProductId, city: number, tick: number): number {
  let cap = 0;
  for (const f of s.facilities) if (f.recipe === id && (f.city ?? 0) === city) cap += capacityOf(f, tick);
  return Math.floor((s.lastLocal?.[`${city}:${id}`] ?? 0) * (s.ai ? K.aiCustomGrowth : K.customGrowth) + cap * (s.ai ? K.aiCustomStart : K.customStart));
}

/** What each city's sites made this tick of products that sell only locally, after own use. */
type LocalMade = Map<string, number>;

function runFacility(s: GameState, f: Facility, t: TunedRecipe, tick: number, pool: Pool, needs: Map<ProductId, number>, needLeft: Map<ProductId, number>, local: LocalMade, par: Map<ProductId, number>): void {
  const def = t.def;
  const T = tunedRecipes();
  const cap = capacityOf(f, tick);
  f.lastUtil = 0;
  f.lastNote = f.buildTicksLeft > 0 ? `Under construction, ${f.buildTicksLeft} wk left` : f.paused ? 'Paused' : '';
  if (cap <= 0) return;
  let limit = cap;
  let note = '';
  if (!def.storable) {
    const made = pool.get(f.recipe)?.qty ?? 0;
    const demand = sellsLocally(f.recipe)
      ? Math.max(0, Math.max(0, (needLeft.get(f.recipe) ?? 0) - (serviceYield?.get(f.recipe) ?? 0)) + customAllowance(s, f.recipe, f.city ?? 0, tick) - (local.get(`${f.city ?? 0}:${f.recipe}`) ?? 0))
      : Math.max(0, Math.max(0, (needs.get(f.recipe) ?? 0) - (serviceYield?.get(f.recipe) ?? 0)) + sellable(s, f.recipe) + exchangeAllowance(s, f.recipe, tick) - made);
    if (demand < limit) { limit = demand; note = 'Limited by demand at your price'; }
  } else if (policyOf(s, f.recipe).sell) {
    // Stop adding to a pile that is not selling.
    let total = 0;
    for (const x of s.facilities) if (x.recipe === f.recipe && x.buildTicksLeft === 0 && !x.paused) total += capacityOf(x, tick);
    const unsold = (s.inv[f.recipe]?.qty ?? 0) - (par.get(f.recipe) ?? 0);
    const room = Math.max(0, Math.floor((((policyOf(s, f.recipe).stockWeeks ?? K.finishedStockWeeks) * total - unsold) * cap) / Math.max(1, total)));
    if (room < limit) { limit = room; note = 'Limited by unsold stock'; }
  }
  for (const i of t.inputs) {
    if (i.optional) continue;
    const storable = RECIPES[i.productId].storable;
    let avail = storable ? holdingOf(s, i.productId).qty : pool.get(i.productId)?.qty ?? 0;
    if (!storable) {
      const lim = buyLimitOf(s, f.recipe, i.productId);
      for (const o of offersFor(s, i.productId, [])) if (offerPasses(i.productId, o, lim)) avail = Math.min(Number.MAX_SAFE_INTEGER, avail + o.left);
    }
    const lim = Math.floor(avail / i.qty);
    if (lim < limit) { limit = lim; note = `Short of ${RECIPES[i.productId].name}`; }
  }
  const runs = Math.max(0, Math.floor(limit));
  f.lastUtil = runs / cap;
  f.lastNote = note;
  if (runs <= 0) return;

  const out: Holding = { qty: runs, cost: 0, quality: 0 };
  const site = sitePnlOf(f);
  let qCost = 0;
  let qSum = 0;
  for (const i of t.inputs) {
    if (i.optional) continue;
    const need = Math.max(1, Math.round(runs * i.qty));
    let used: Holding;
    if (RECIPES[i.productId].storable) {
      used = takeFrom(holdingOf(s, i.productId), need);
    } else {
      const p = pool.get(i.productId);
      // The share left to better-value makers is bought first; the rest comes from our own output.
      const y = serviceYield?.get(i.productId) ?? 0;
      const pre = y > 0 ? Math.floor(need * Math.min(1, y / Math.max(1, needs.get(i.productId) ?? need))) : 0;
      used = pre > 0 ? buy(s, i.productId, pre, buyLimitOf(s, f.recipe, i.productId)) : { qty: 0, cost: 0, quality: K.marketQuality };
      if (p && used.qty < need) addTo(used, takeFrom(p, need - used.qty));
      if (used.qty < need) addTo(used, buy(s, i.productId, need - used.qty, buyLimitOf(s, f.recipe, i.productId)));
    }
    out.cost += used.cost;
    site.materials += valueOf(used.qty, priceOf(s, i.productId));
    // An input we make ourselves in another city has to be moved here.
    if (RECIPES[i.productId].storable && s.facilities.some((x) => x.recipe === i.productId && x.buildTicksLeft === 0)) {
      const perUnit = cheapestFreight(s, i.productId, originsOf(s, i.productId), f.city ?? 0);
      const moved = valueOf(used.qty, perUnit);
      if (moved > 0) { payFreight(s, used.qty, perUnit); site.materials += moved; }
    }
    if (RECIPES[i.productId].qualityModel !== 'QUALITYLESS_CAPACITY') {
      const weight = valueOf(used.qty, RECIPES[i.productId].referenceUnitPriceCents);
      qCost += weight;
      qSum += weight * used.quality;
    }
  }
  const w = def.qualityWeights;
  let chem = 0;
  if (w.agChem && f.useOptional) {
    for (const i of t.inputs) {
      if (!i.optional) continue;
      const need = Math.max(1, Math.round(runs * i.qty));
      const used = takeFrom(holdingOf(s, i.productId), need);
      out.cost += used.cost;
      site.materials += valueOf(used.qty, priceOf(s, i.productId));
      chem = Math.max(chem, (used.qty / need) * (0.5 + used.quality / 200));
    }
  }
  const inputAttr = qCost > 0 ? qSum / qCost / 100 : 0.5;
  const siteW = (w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0);
  out.quality = 100 * ((w.input ?? 0) * inputAttr + (w.machinery ?? 0) * machineQuality(f.condition)
    + (w.labor ?? 0) * K.stanceSkill[f.stance] + siteW * f.site + (w.agChem ?? 0) * chem);
  if (s.ai) out.quality = Math.min(out.quality, K.aiQualityCap);
  f.lastQuality = out.quality;
  site.output += valueOf(runs, Math.round(priceOf(s, f.recipe) * qualityMult(f.recipe, out.quality)));
  flowOf(s, f.recipe).produced += runs;
  if (sellsLocally(f.recipe)) {
    const own = Math.min(runs, needLeft.get(f.recipe) ?? 0);
    needLeft.set(f.recipe, (needLeft.get(f.recipe) ?? 0) - own);
    const key = `${f.city ?? 0}:${f.recipe}`;
    local.set(key, (local.get(key) ?? 0) + runs - own);
  }
  if (def.storable) addTo(holdingOf(s, f.recipe), out);
  else {
    const p = pool.get(f.recipe) ?? { qty: 0, cost: 0, quality: out.quality };
    addTo(p, out);
    pool.set(f.recipe, p);
  }
  f.condition = Math.max(0, f.condition - weeklyWear(f, f.lastUtil));
  void T;
}

function maintain(s: GameState, f: Facility): void {
  if (f.buildTicksLeft > 0 || f.condition >= f.maintFloor) return;
  const oem = RECIPES[f.recipe].maintenanceOemId;
  const delta = f.maintFloor - f.condition;
  let cost = Math.round(delta * machineCount(f) * machineUnitCost(s, f));
  let done = delta;
  const budget = spendable(s);
  if (cost > budget) { done = budget > 0 ? (delta * budget) / cost : 0; cost = Math.max(0, budget); }
  if (cost <= 0) return;
  post(s.ledger, { maintenance: cost, cash: -cost }, s.cf, 'operating');
  flowOf(s, oem).bought += Math.round((cost * 1000) / buyUnitPrice(s, oem));
  sitePnlOf(f).maintenance += cost;
  f.condition += done;
}

/** Settles negative cash against the revolver, then the overdraft; repays the overdraft when flush. */
function sweepCash(s: GameState): void {
  const l = s.ledger;
  if (l.cash < 0) {
    const draw = Math.min(-l.cash, creditAvailable(s));
    if (draw > 0) post(l, { cash: draw, revolver: -draw }, s.cf, 'financing');
    if (l.cash < 0) { const od = -l.cash; post(l, { cash: od, overdraft: -od }, s.cf, 'financing'); }
  } else if (l.overdraft < 0 && l.cash > 0) {
    const pay = Math.min(l.cash, -l.overdraft);
    post(l, { overdraft: pay, cash: -pay }, s.cf, 'financing');
  }
}

/** One company's working state for a tick. */
/** What a maker may plan to sell to other companies: last week's sales and a little more. */
function exchangeAllowance(s: GameState, id: ProductId, tick: number): number {
  if (!s.ai && !s.rivals?.length) return 0;
  let cap = 0;
  for (const f of s.facilities) if (f.recipe === id) cap += capacityOf(f, tick);
  return Math.floor((s.lastLocal?.[`x:${id}`] ?? 0) * (s.ai ? K.aiCustomGrowth : K.customGrowth) + cap * (s.ai ? K.aiCustomStart : K.customStart));
}
interface Run {
  c: GameState; pretaxBefore: number; needs: Map<ProductId, number>; par: Map<ProductId, number>; own: Map<ProductId, number>;
  pool: Pool; local: LocalMade; revenue: number;
  /** Sales this week by `city:product`, or `x:product` for sales to other companies. */
  soldLocal: Record<string, number>;
  /** True when other companies share the realm, so company-to-company sales clear together. */
  joint: boolean;
}

/** The companies of a realm: the player's first, then the computer-run ones. */
export function companiesOf(s: GameState): GameState[] {
  return [s, ...(s.rivals ?? [])];
}
/** Computer-run companies share the realm's cities, prices and household economy with the player. */
export function linkRealm(s: GameState): void {
  for (const r of s.rivals ?? []) { r.cities = s.cities; r.market = s.market; r.econ = s.econ; r.gov = s.gov; r.realmNeeds = s.realmNeeds; r.realmMakers = s.realmMakers; }
}

/** A copy for saving: computer-run companies drop the realm data they share with the player. */
export function packState(s: GameState): GameState {
  return { ...s, rivals: s.rivals?.map((r) => ({ ...r, cities: undefined, market: undefined as unknown as GameState['market'], econ: undefined, gov: undefined, realmNeeds: undefined, realmMakers: undefined })) };
}

// 1. Quote activation and timers.
function begin(c: GameState): Run {
  const run: Run = { c, pretaxBefore: pretaxIncome(c.ledger), needs: new Map(), par: new Map(), own: new Map(), pool: new Map(), local: new Map(), revenue: 0, soldLocal: {}, joint: false };
  c.flows = {};
  c.exceptions = [];
  for (const id of Object.keys(c.policy) as ProductId[]) {
    const p = c.policy[id]!;
    if (p.pendingAskOffset !== null) { p.askOffset = p.pendingAskOffset; p.pendingAskOffset = null; }
  }
  for (const f of c.facilities) if (f.buildTicksLeft > 0) f.buildTicksLeft--;
  // Over the Complexity cap, managers are stretched and each Employee's work counts for less.
  const cu = complexity(c);
  const value = c.ai ? 1 : laborValueAt(cu.ratio);
  for (const f of c.facilities) f.laborValue = value;
  if (value < 0.995)
    c.exceptions.push({ level: 'warn', role: 'COO', text: `Over the Complexity cap · labor counts for ${Math.round(value * 100)}%`,
      note: `The company runs at ${Math.round(cu.ratio * 100)}% of what its managers can handle. Every building makes less, and admin overhead is up.` });
  return run;
}

// 2-4. Sourcing, production and maintenance.
function produce(run: Run, tick: number): void {
  const s = run.c;
  const T = tunedRecipes();
  const needs = run.needs = weeklyNeeds(s, tick);
  const parts = parParts(s, tick);
  const par = run.par;
  const pool = run.pool, local = run.local;
  const needLeft = new Map(needs);
  // 2-3. Sourcing: top storable inputs up to par.
  const own = run.own = ownOutput(s, tick);
  for (const [id, need] of needs) {
    if (!RECIPES[id].storable) continue;
    const h = holdingOf(s, id);
    const mine = Math.min(own.get(id) ?? 0, need);
    // A computer-run company that makes its own input still buys it where another company offers better value,
    // and gives a player's offer the sale at equal value. Its own buildings then sit idle and shrink.
    let yielded = 0;
    if (s.ai && mine > 0) {
      const ask = policyOf(s, id).askPrice;
      const q = s.facilities.find((x) => x.recipe === id)?.lastQuality ?? K.aiQualityCap;
      if (ask !== undefined) {
        const ownScore = ask / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, q));
        for (const o of offersFor(s, id, activeRuns ?? []))
          if (o.kind === 'company' && o.score <= ownScore * (o.run?.c.ai ? 1 - K.aiSwitchEdge : 1)) yielded += o.left;
        yielded = Math.min(yielded, mine);
      }
    }
    const want = Math.max(0, (par.get(id) ?? 0) - h.qty - mine) + yielded;
    if (want > 0) {
      // Each building type buys its share under its own price and quality limits.
      const by = [...(parts.get(id) ?? [])];
      const total = by.reduce((a, [, n]) => a + n, 0);
      const stat = { skipped: 0 };
      let got = 0, left = want;
      by.forEach(([recipe, share], k) => {
        const w = k === by.length - 1 ? left : Math.floor((want * share) / Math.max(1, total));
        left -= w;
        const g = buy(s, id, w, buyLimitOf(s, recipe, id), stat);
        addTo(h, g);
        got += g.qty;
      });
      if (got < want && h.qty < need)
        s.exceptions.push(stat.skipped > 0
          ? { level: 'warn', role: 'CPO', text: `${RECIPES[id].name} supply short · our limits ruled out ${stat.skipped} offer${stat.skipped === 1 ? '' : 's'}`, note: 'Our max price or min Q passed over offers that could have filled the order. Raise the price, lower the Q, or accept the shortfall.', product: id }
          : { level: 'warn', role: 'CPO', text: `${RECIPES[id].name} supply short`, note: 'Other companies, the exchange and the import desk could not fill our order this week.', product: id });
    }
  }

  // 4. Production and maintenance, upstream tiers first.
  // A computer-run company that makes a service it also uses stands aside where another company offers better value,
  // and gives a player the custom at equal value: it makes less itself and buys the rest.
  serviceYield = null;
  if (s.ai) for (const [id, need] of needs) {
    if (RECIPES[id].storable || isConsumerProduct(id) || !(own.get(id) ?? 0)) continue;
    const ask = policyOf(s, id).askPrice;
    if (ask === undefined) continue;
    const flat = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY';
    const ownScore = ask / (flat ? 1 : qualityMult(id, s.facilities.find((x) => x.recipe === id)?.lastQuality ?? K.aiQualityCap));
    let others = 0;
    for (const r of activeRuns ?? []) {
      const c = r.c;
      if (c === s) continue;
      const fs = c.facilities.filter((x) => x.recipe === id && x.buildTicksLeft === 0 && !x.paused);
      if (!fs.length) continue;
      const q = fs[0].lastQuality ?? K.marketQuality;
      const score = sellUnitPrice(c, id, q) / (flat ? 1 : qualityMult(id, q));
      if (score <= ownScore * (c.ai ? 1 - K.aiSwitchEdge : 1)) for (const x of fs) others += capacityOf(x, tick);
    }
    if (others > 0) (serviceYield ??= new Map()).set(id, Math.min(need, others));
  }
  const order = [...s.facilities].sort((a, b) => TIER_ORDER[T[a.recipe].tier] - TIER_ORDER[T[b.recipe].tier] || a.id - b.id);
  for (const f of order) {
    runFacility(s, f, T[f.recipe], tick, pool, needs, needLeft, local, par);
    maintain(s, f);
    if (f.buildTicksLeft === 0 && !f.paused && f.lastUtil < 0.85 && f.lastNote) {
      const demand = f.lastNote.startsWith('Limited');
      const lost = -valueOf(Math.round(capacityOf(f, tick) * (1 - f.lastUtil)), priceOf(s, f.recipe));
      s.exceptions.push({ level: 'warn', role: demand ? 'CMO' : 'CPO', facilityId: f.id, amount: lost, perWeek: true,
        text: `${RECIPES[f.recipe].facilityName} at ${Math.round(f.lastUtil * 100)}% · ${demand ? 'weak demand' : f.lastNote.toLowerCase()}`,
        note: demand ? (sellsLocally(f.recipe) ? `Households in ${s.cities?.[f.city ?? 0]?.name ?? 'this city'} buy no more at our price. Cut the price or the crew.` : 'Buyers take less at our ask. Cut the price or the crew.') : 'An input ran out, so the line stood idle part of the week.' });
    }
    if (f.buildTicksLeft === 0 && !f.paused && (f.laborFill ?? 1) < 0.98)
      s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} short of Employees · ${Math.round((f.laborFill ?? 1) * 100)}% hired`,
        note: `${s.cities?.[f.city ?? 0]?.name ?? 'The city'} has too few people free to hire. Build elsewhere or automate.` });
    if (f.buildTicksLeft === 0 && f.condition < f.maintFloor - 0.02)
      s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} cond. ${Math.round(f.condition * 100)}% < ${Math.round(f.maintFloor * 100)}% floor`,
        note: 'Repairs could not reach the floor because cash ran short. Quality and output fall.' });
  }
}

/**
 * Households shop. In each city they have a budget for each product and buy from the cheapest
 * offer for the quality first, so a seller with a lower ask sells first and the same budget buys
 * more units from them. Sellers at the same ask share the custom, nearer sellers getting more.
 * Goods can come from any city and pay the freight fee; services sell only where they are made.
 */
function clearHouseholds(s: GameState, runs: Run[]): void {
  const econ = economyOf(s);
  s.offered = {};
  interface Offer { r: number; h: Holding; left: number; unit: number; score: number; city: number | null; origins: number[] }
  for (const id of CONSUMER_PRODUCTS) {
    const offers: Offer[] = [];
    const storable = RECIPES[id].storable;
    runs.forEach((run, r) => {
      const c = run.c;
      const price = (h: Holding) => { const unit = sellUnitPrice(c, id, h.quality); return { unit, score: unit / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, h.quality)) }; };
      if (storable) {
        const h = c.inv[id];
        if (!h || h.qty <= 0 || !policyOf(c, id).sell) return;
        const left = h.qty - (run.par.get(id) ?? 0);
        if (left > 0) offers.push({ r, h, left, ...price(h), city: null, origins: originsOf(c, id) });
      } else {
        const p = run.pool.get(id);
        if (!p || p.qty <= 0) return;
        for (const [key, made] of run.local) {
          const [city, pid] = key.split(':');
          if (pid === id && made > 0) offers.push({ r, h: p, left: Math.min(made, p.qty), ...price(p), city: Number(city), origins: [Number(city)] });
        }
      }
    });
    if (!offers.length) continue;
    const offeredAll = offers.reduce((a, o) => a + o.left, 0);
    offers.sort((a, b) => a.score - b.score || a.r - b.r);
    const budget = econ.map((e) => e.budget[id] ?? 0);
    const cap = budget.map((b) => Math.floor(b * K.maxHouseholdShare));
    const took = offers.map(() => econ.map(() => 0));
    const sellTo = (oi: number, city: number, want: number, freight: number): void => {
      const o = offers[oi], c = runs[o.r].c;
      const afford = Math.floor((Math.min(budget[city], cap[city] - took[oi][city]) * 1000) / o.unit);
      const q = Math.min(want, o.left, o.h.qty, afford);
      if (q <= 0) return;
      const revenue = valueOf(q, o.unit);
      const slice = takeFrom(o.h, q);
      post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
      if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
      payFreight(c, q, freight);
      if (o.city === null) shipToHome(c, id, q, o.origins[0] ?? 0);
      const fl = flowOf(c, id);
      fl.sold += q; fl.revenue += revenue; fl.avgPrice = o.unit; noteSale(fl, id, revenue, slice.quality);
      o.left -= q; budget[city] -= revenue; took[oi][city] += revenue;
      runs[o.r].revenue += revenue;
      econ[city].sold[id] = (econ[city].sold[id] ?? 0) + q;
      econ[city].spent[id] = (econ[city].spent[id] ?? 0) + revenue;
      if (o.city !== null) { const sl = runs[o.r].soldLocal; sl[`${city}:${id}`] = (sl[`${city}:${id}`] ?? 0) + q; }
    };
    for (let a = 0; a < offers.length;) {
      let b = a + 1;
      while (b < offers.length && offers[b].score - offers[a].score <= K.priceTieBand * offers[a].score) b++;
      const group: number[] = [];
      for (let i = a; i < b; i++) group.push(i);
      const freight = (oi: number, city: number) => { const o = offers[oi]; return o.city === null ? cheapestFreight(runs[o.r].c, id, o.origins, city) : 0; };
      const reaches = (oi: number, city: number) => { const o = offers[oi]; return o.city === null ? freight(oi, city) < o.unit : o.city === city; };
      // Nearest cities first, so nobody ships far while custom remains close to home.
      const cities = econ.map((_, i) => i).sort((x, y) => {
        const cost = (city: number) => group.reduce((t, oi) => t + (reaches(oi, city) ? offers[oi].left * freight(oi, city) : 0), 0);
        return cost(x) - cost(y) || x - y;
      });
      for (const city of cities) {
        const able = group.filter((oi) => offers[oi].left > 0 && reaches(oi, city));
        if (!able.length || budget[city] <= 0) continue;
        const weight = able.map((oi) => offers[oi].left / (1 + (20 * freight(oi, city)) / offers[oi].unit));
        const total = weight.reduce((x, y) => x + y, 0);
        const pot = budget[city];
        able.forEach((oi, i) => sellTo(oi, city, Math.floor(((pot * weight[i]) / total) * 1000 / offers[oi].unit), freight(oi, city)));
        // Whatever the shares left unspent goes to whoever still has stock.
        for (const oi of able) sellTo(oi, city, offers[oi].left, freight(oi, city));
      }
      a = b;
    }
    // Storable goods: what matters to the price is the stock left over. Services: what was served.
    s.offered[id] = storable ? offers.reduce((a, o) => a + o.left, 0) : offeredAll;
  }
}

/**
 * Companies sell to each other. What every company bought of a product this week is the custom;
 * makers fill it cheapest ask first, sharing it when their asks are within the tie band. Anything
 * a maker of a non-household product has left can still go to the outside book, as before.
 */
function clearExchange(s: GameState, runs: Run[]): void {
  const T = tunedRecipes();
  s.wanted = {};
  s.offered ??= {};
  interface Offer { r: number; h: Holding; left: number; unit: number; score: number }
  for (const id of ALL_PRODUCT_IDS) {
    const consumer = isConsumerProduct(id);
    const storable = RECIPES[id].storable;
    // What companies bought through the exchange is matched to sellers here; stock bought straight from a company already changed hands.
    let use = 0, direct = 0;
    for (const run of runs) { const fl = run.c.flows[id]; if (fl) { use += fl.bought - (fl.direct ?? 0); direct += fl.direct ?? 0; } }
    const offers: Offer[] = [];
    runs.forEach((run, r) => {
      const c = run.c;
      const h = storable ? c.inv[id] : run.pool.get(id);
      if (!h || h.qty <= 0 || (storable && !policyOf(c, id).sell)) return;
      const left = storable ? h.qty - (run.par.get(id) ?? 0) : h.qty;
      if (left <= 0) return;
      const unit = sellUnitPrice(c, id, h.quality);
      offers.push({ r, h, left, unit, score: unit / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, h.quality)) });
    });
    const households = consumer ? s.econ?.reduce((a, e) => a + (e.demand[id] ?? 0), 0) ?? 0 : 0;
    if (use + direct > 0 || households > 0) s.wanted[id] = households + use + direct;
    if (!offers.length) continue;
    const offeredAll = offers.reduce((a, o) => a + o.left, 0);
    offers.sort((a, b) => a.score - b.score || a.r - b.r);
    const sellTo = (o: Offer, want: number, outside: boolean): number => {
      const c = runs[o.r].c;
      const q = Math.min(want, o.left, o.h.qty);
      if (q <= 0) return 0;
      const revenue = valueOf(q, o.unit);
      const slice = takeFrom(o.h, q);
      post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
      if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
      const fl = flowOf(c, id);
      fl.sold += q; fl.revenue += revenue; fl.avgPrice = o.unit; noteSale(fl, id, revenue, slice.quality);
      o.left -= q;
      runs[o.r].revenue += revenue;
      if (!outside) {
        const sl = runs[o.r].soldLocal;
        if (sellsLocally(id)) {
          // Spread over the cities this company makes it in, by capacity.
          const sites = c.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0);
          const total = sites.reduce((a, f) => a + capacityOf(f, c.tick + 1), 0);
          for (const f of sites) { const k = `${f.city ?? 0}:${id}`; sl[k] = (sl[k] ?? 0) + (total > 0 ? Math.floor((q * capacityOf(f, c.tick + 1)) / total) : 0); }
        } else sl[`x:${id}`] = (sl[`x:${id}`] ?? 0) + q;
      }
      return q;
    };
    // Stored goods were bought straight from sellers' stock; only what cannot be stored is matched here.
    let remaining = storable && !consumer ? 0 : use;
    for (let a = 0; a < offers.length && remaining > 0;) {
      let b = a + 1;
      while (b < offers.length && offers[b].score - offers[a].score <= K.priceTieBand * offers[a].score) b++;
      const group = offers.slice(a, b);
      const total = group.reduce((x, o) => x + o.left, 0);
      const pot = remaining;
      for (const o of group) remaining -= sellTo(o, Math.floor((pot * o.left) / total), false);
      for (const o of group) if (remaining > 0) remaining -= sellTo(o, remaining, false);
      a = b;
    }
    // Stock kept back for the companies that buy from us, so the outside book does not take it first.
    const hold = new Map<Offer, number>();
    const held = (o: Offer): number => {
      if (!storable) return 0;
      const c = runs[o.r].c, k = `x:${id}`;
      let cap = 0;
      for (const f of c.facilities) if (f.recipe === id) cap += capacityOf(f, c.tick + 1);
      return Math.floor(Math.max(c.lastLocal?.[k] ?? 0, runs[o.r].soldLocal[k] ?? 0) * K.customGrowth + cap * K.customStart);
    };
    if (!consumer && outsideBuys(s, id)) {
      for (const o of offers) {
        const c = runs[o.r].c;
        const keep = hold.set(o, held(o)).get(o)!;
        sellTo(o, Math.max(0, Math.min(reach(c, id, T[id].depthMilli), o.left - keep)), true);
      }
    }
    if (storable) s.offered[id] = offers.reduce((a, o) => a + Math.max(0, o.left - (hold.get(o) ?? 0)), 0);
    else if (!consumer) s.offered[id] = offeredAll;
    // Sales to the outside book are custom too, so a maker that sells everything abroad is not read as a glut.
    let soldAll = 0;
    for (const run of runs) soldAll += run.c.flows[id]?.sold ?? 0;
    if (soldAll > (s.wanted[id] ?? 0)) s.wanted[id] = soldAll;
  }
}

// 5. Sales of everything households do not buy, then 6. accruals and closes.
function close(run: Run, tick: number): void {
  const s = run.c;
  const l = s.ledger;
  const { needs, own, pool, pretaxBefore } = run;
  let revenue = run.revenue;
  for (const id of ALL_PRODUCT_IDS) {
    const h = s.inv[id];
    if (!h || h.qty <= 0 || !policyOf(s, id).sell) continue;
    const reserve = run.par.get(id) ?? 0;
    const surplus = h.qty - reserve;
    if (surplus > 0 && !isConsumerProduct(id) && !run.joint) revenue += sell(s, id, h, surplus);
    const weekly = own.get(id) ?? 0;
    if (weekly > 0 && h.qty - reserve > weekly * 4)
      s.exceptions.push({ level: 'warn', role: 'CMO', product: id, amount: h.cost,
        text: `${RECIPES[id].name} unsold · ${Math.round((h.qty - reserve) / weekly)} wk of output`,
        note: 'Stock is piling up at our ask. Cash is tied up until it sells.' });
  }
  for (const [id, p] of pool) {
    if (p.qty > 0 && !isConsumerProduct(id) && !run.joint) revenue += sell(s, id, p, p.qty);
    if (p.cost > 0) post(l, { cogs: p.cost, inventory: -p.cost });
    if (p.qty > 0) s.exceptions.push({ level: 'info', role: 'CMO', product: id, text: `${RECIPES[id].name} output went unsold`, note: 'It cannot be stored, so the unsold part was lost.' });
  }
  for (const id of Object.keys(s.inv) as ProductId[]) if (s.inv[id]!.qty <= 0 && s.inv[id]!.cost === 0) delete s.inv[id];

  // 6. Weekly accruals.
  let wages = 0;
  for (const f of s.facilities) { const w = weeklyWages(f); wages += w; sitePnlOf(f).wages += w; }
  if (wages) post(l, { wages, cash: -wages }, s.cf, 'operating');
  const cu = complexity(s);
  s.lastAdminRate = cu.adminRate;
  const baseSga = s.facilities.length > 0 ? K.sgaFixedWeekly + Math.round(revenue * K.sgaRevenueShare) : 0;
  const sga = baseSga + Math.round((wages + baseSga) * cu.adminRate);
  if (sga) post(l, { sga, cash: -sga }, s.cf, 'operating');

  let dep = 0;
  let propertyTax = 0;
  for (const f of s.facilities) {
    if (f.buildTicksLeft > 0) continue;
    const d = Math.min(f.book - f.accumDep, Math.ceil(f.book / K.depreciationTicks));
    f.accumDep += d;
    dep += d;
    const pt = Math.round((f.book * K.propertyTaxRate) / K.ticksPerYear);
    propertyTax += pt;
    sitePnlOf(f).depreciation += d;
    sitePnlOf(f).propertyTax += pt;
  }
  if (dep) post(l, { depreciation: dep, accumDep: -dep });
  if (propertyTax) post(l, { propertyTax, taxesPayable: -propertyTax });

  const interest = Math.round((-l.revolver * (K.baseRate + K.revolverSpread)) / K.ticksPerYear)
    + Math.round((-l.overdraft * (K.baseRate + K.overdraftSpread)) / K.ticksPerYear);
  if (interest) post(l, { interest, cash: -interest }, s.cf, 'operating');
  if (s.taxLoan.ticksLeft > 0 && l.taxLoan < 0) {
    const bal = -l.taxLoan;
    const i = Math.round((bal * s.taxLoan.rate) / K.ticksPerYear);
    const principal = s.taxLoan.ticksLeft === 1 ? bal : Math.round(bal / s.taxLoan.ticksLeft);
    post(l, { interest: i, cash: -i }, s.cf, 'operating');
    post(l, { taxLoan: principal, cash: -principal }, s.cf, 'financing');
    s.taxLoan.ticksLeft--;
  }

  // Income tax accrues on year-to-date profit and never drops below zero for the year.
  s.tax.ytdPretax += pretaxIncome(l) - pretaxBefore;
  const target = Math.max(0, Math.round(s.tax.ytdPretax * K.corpTaxRate));
  const delta = target - s.tax.ytdAccrued;
  if (delta) { post(l, { incomeTax: delta, taxesPayable: -delta }); s.tax.ytdAccrued = target; }

  sweepCash(s);
  s.tick = tick;

  // Periodic closes.
  if (s.tax.graceTicksLeft > 0) {
    s.tax.graceTicksLeft--;
    if (s.tax.graceTicksLeft === 0 && l.taxesDuePriorYear < 0) {
      const due = -l.taxesDuePriorYear;
      const fee = Math.round(due * K.taxLoanFee);
      post(l, { taxesDuePriorYear: due, interest: fee, taxLoan: -(due + fee) });
      s.tax.ytdPretax -= fee;
      s.taxLoan = { ticksLeft: K.taxLoanTicks, rate: K.baseRate + K.taxLoanSpread };
      s.exceptions.push({ level: 'bad', role: 'CFO', amount: due + fee, text: 'Unpaid tax became a Government Tax Loan', note: `It now amortises over ${K.taxLoanTicks} weeks with a ${Math.round(K.taxLoanFee * 100)}% fee added.` });
    }
  }
  if (tick % K.ticksPerYear === 0) {
    const locked = -l.taxesPayable;
    if (locked) post(l, { taxesPayable: locked, taxesDuePriorYear: -locked });
    s.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: K.taxGraceTicks };
  }
  if (tick % K.ticksPerMonth === 0) s.history.push({ tick, ledger: { ...l }, cf: { ...s.cf }, sites: Object.fromEntries(s.facilities.map((f) => [f.id, { ...sitePnlOf(f) }])) });

  if (l.taxesDuePriorYear < 0)
    s.exceptions.push({ level: s.tax.graceTicksLeft <= 4 ? 'bad' : 'warn', role: 'CFO', amount: -l.taxesDuePriorYear,
      text: `Q1 tax due in ${s.tax.graceTicksLeft} wk`, note: `Pay within ${s.tax.graceTicksLeft} weeks or it becomes a loan.` });
  if (l.overdraft < 0) s.exceptions.push({ level: 'bad', role: 'CFO', amount: -l.overdraft, text: 'Overdraft at penalty interest', note: 'Cash and the credit line ran out. Raise cash or cut costs.' });
  else if (l.cash < -(l.taxesPayable + l.taxesDuePriorYear))
    s.exceptions.push({ level: 'info', role: 'CFO', amount: -(l.taxesPayable + l.taxesDuePriorYear) - l.cash, text: 'Cash is below taxes owed', note: 'Part of the tax bill is already spent. Plan how to cover it.' });
  const rank = { bad: 0, warn: 1, info: 2 };
  s.exceptions.sort((a, b) => rank[a.level] - rank[b.level]);
  assertBalanced(l);
  if (s.ai && s.history.length > 14) s.history.splice(1, s.history.length - 14);
}

export function advanceTick(s: GameState): void {
  const tick = s.tick + 1;
  if (Object.keys(s.market.price).length === 0) refreshPricesFor(s);
  linkRealm(s);
  entryStep(s);
  for (const r of s.rivals ?? []) rivalStep(r);
  const runs = companiesOf(s).map(begin);
  // Jobs, wages and household demand for the week, from today's prices and every company's staffing.
  refreshEconomy(s);
  const realmNeeds: Partial<Record<ProductId, number>> = {};
  for (const run of runs) for (const [id, n] of weeklyNeeds(run.c, tick)) realmNeeds[id] = (realmNeeds[id] ?? 0) + n;
  s.realmNeeds = realmNeeds;
  const makers: Partial<Record<ProductId, true>> = {};
  for (const r of s.rivals ?? []) for (const f of r.facilities) makers[f.recipe] = true;
  s.realmMakers = makers;
  linkRealm(s);
  for (const run of runs) run.par = parTargets(run.c, tick);
  activeRuns = runs;
  try { for (const run of runs) produce(run, tick); } finally { activeRuns = null; serviceYield = null; }
  for (const run of runs) run.joint = runs.length > 1;
  clearHouseholds(s, runs);
  if (runs.length > 1) clearExchange(s, runs);
  for (const run of runs) run.c.lastLocal = run.soldLocal;
  for (const run of runs) close(run, tick);
  refreshPrices(s);
}

function refreshPricesFor(s: GameState): void {
  refreshPrices(s);
  for (const id of ALL_PRODUCT_IDS) s.market.history[id] = [s.market.price[id]!];
}

export function advance(s: GameState, ticks: number): void {
  for (let i = 0; i < ticks; i++) advanceTick(s);
}
