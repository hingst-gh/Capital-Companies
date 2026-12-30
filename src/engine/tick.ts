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
import type { Facility, Flow, GameState, Holding } from './state.ts';
import { priceOf, qualityMult, refreshPrices } from './market.ts';
import { refreshEconomy, economyOf, sellDepth, sellsLocally, cheapestFreight, originsOf } from './economy.ts';
import { isConsumerProduct } from '../data/households.ts';
import { capacityOf, complexity, creditAvailable, machineCount, machineQuality, machineUnitCost, weeklyWages, weeklyWear } from './company.ts';

type Pool = Map<ProductId, Holding>;

function flowOf(s: GameState, id: ProductId): Flow {
  return (s.flows[id] ??= { produced: 0, sold: 0, bought: 0, imported: 0, revenue: 0, avgPrice: 0 });
}

function spendable(s: GameState): number {
  return s.ledger.cash + creditAvailable(s);
}

/** Units the exchange will still sell the player this tick, in milli-units. */
function marketAvailable(s: GameState, id: ProductId): number {
  const depth = tunedRecipes()[id].depthMilli;
  return Math.max(0, Math.floor(depth * K.maxTradeShare) - flowOf(s, id).bought);
}

export function buyUnitPrice(s: GameState, id: ProductId): number {
  return Math.round(priceOf(s, id) * (1 + K.defaultBidPremium / 2));
}
export function importUnitPrice(id: ProductId): number {
  return Math.round(RECIPES[id].referenceUnitPriceCents * K.importMarkup);
}

/**
 * Buys up to `want` milli-units: exchange first, then the import desk if allowed.
 * Returns what was acquired. Cash leaves as an inventory purchase.
 */
function buy(s: GameState, id: ProductId, want: number): Holding {
  const got: Holding = { qty: 0, cost: 0, quality: K.marketQuality };
  if (want <= 0) return got;
  const fl = flowOf(s, id);
  const unit = buyUnitPrice(s, id);
  let fromMarket = Math.min(want, marketAvailable(s, id));
  const budget = spendable(s);
  if (valueOf(fromMarket, unit) > budget) fromMarket = Math.max(0, Math.floor((budget * 1000) / unit));
  if (fromMarket > 0) {
    got.qty += fromMarket;
    got.cost += valueOf(fromMarket, unit);
    fl.bought += fromMarket;
  }
  let rest = want - fromMarket;
  if (rest > 0 && policyOf(s, id).allowImport) {
    const iu = importUnitPrice(id);
    const left = budget - got.cost;
    if (valueOf(rest, iu) > left) rest = Math.max(0, Math.floor((left * 1000) / iu));
    if (rest > 0) {
      const c = valueOf(rest, iu);
      got.quality = (got.quality * got.qty + K.importQuality * rest) / (got.qty + rest);
      got.qty += rest;
      got.cost += c;
      fl.imported += rest;
    }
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

function askOffsetOf(s: GameState, id: ProductId): number {
  return policyOf(s, id).askOffset;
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
  return Math.max(0, reach(s, id, sellDepth(s, id)) - flowOf(s, id).sold);
}
/** Clearing price per unit: surplus split below market, the posted ask above it. */
export function sellUnitPrice(s: GameState, id: ProductId, quality: number): number {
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
  return revenue;
}
/** Charges the flat test freight fee for moving `qty` milli-units at `perUnit` cents each. */
function payFreight(s: GameState, qty: number, perUnit: number): void {
  const cost = valueOf(qty, perUnit);
  if (cost > 0) post(s.ledger, { freight: cost, cash: -cost }, s.cf, 'operating');
}
/** Sells shippable consumer goods city by city, nearest first, paying freight from where they are made. */
function sellGoods(s: GameState, id: ProductId, h: Holding, qty: number): number {
  const origins = originsOf(s, id);
  const unit = sellUnitPrice(s, id, h.quality);
  const routes = economyOf(s).map((_, c) => ({ c, freight: cheapestFreight(s, id, origins, c) })).sort((a, b) => a.freight - b.freight || a.c - b.c);
  let left = qty, revenue = 0;
  for (const r of routes) {
    if (left <= 0 || r.freight >= unit) break;
    const before = h.qty;
    revenue += sell(s, id, h, left, r.c);
    const moved = before - h.qty;
    payFreight(s, moved, r.freight);
    left -= moved;
  }
  return revenue;
}

/** Full-rate weekly input need by product across running facilities, in milli-units. */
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
function ownOutput(s: GameState, tick: number): Map<ProductId, number> {
  const out = new Map<ProductId, number>();
  for (const f of s.facilities) out.set(f.recipe, (out.get(f.recipe) ?? 0) + capacityOf(f, tick));
  return out;
}

/** What each city's sites made this tick of products that sell only locally, after own use. */
type LocalMade = Map<string, number>;

function runFacility(s: GameState, f: Facility, t: TunedRecipe, tick: number, pool: Pool, needs: Map<ProductId, number>, needLeft: Map<ProductId, number>, local: LocalMade): void {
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
      ? Math.max(0, (needLeft.get(f.recipe) ?? 0) + sellableIn(s, f.recipe, f.city ?? 0) - (local.get(`${f.city ?? 0}:${f.recipe}`) ?? 0))
      : Math.max(0, (needs.get(f.recipe) ?? 0) + sellable(s, f.recipe) - made);
    if (demand < limit) { limit = demand; note = 'Limited by demand at your price'; }
  }
  for (const i of t.inputs) {
    if (i.optional) continue;
    const storable = RECIPES[i.productId].storable;
    let avail = storable ? holdingOf(s, i.productId).qty : (pool.get(i.productId)?.qty ?? 0) + marketAvailable(s, i.productId);
    if (!storable && policyOf(s, i.productId).allowImport) avail = Number.MAX_SAFE_INTEGER;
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
      used = p ? takeFrom(p, need) : { qty: 0, cost: 0, quality: K.marketQuality };
      if (used.qty < need) addTo(used, buy(s, i.productId, need - used.qty));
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

export function advanceTick(s: GameState): void {
  const T = tunedRecipes();
  const tick = s.tick + 1;
  const l = s.ledger;
  const pretaxBefore = pretaxIncome(l);
  s.flows = {};
  s.exceptions = [];
  if (Object.keys(s.market.price).length === 0) refreshPricesFor(s);

  // 1. Quote activation and timers.
  for (const id of Object.keys(s.policy) as ProductId[]) {
    const p = s.policy[id]!;
    if (p.pendingAskOffset !== null) { p.askOffset = p.pendingAskOffset; p.pendingAskOffset = null; }
  }
  for (const f of s.facilities) if (f.buildTicksLeft > 0) f.buildTicksLeft--;
  // Jobs, wages and household demand for the week, from today's prices and staffing.
  refreshEconomy(s);

  // 2-3. Sourcing: top storable inputs up to par.
  const needs = weeklyNeeds(s, tick);
  const own = ownOutput(s, tick);
  for (const [id, need] of needs) {
    if (!RECIPES[id].storable) continue;
    const h = holdingOf(s, id);
    const want = Math.ceil(need * s.parTicks) - h.qty - Math.min(own.get(id) ?? 0, need);
    if (want > 0) {
      const got = buy(s, id, want);
      addTo(h, got);
      if (got.qty < want && h.qty < need)
        s.exceptions.push({ level: 'warn', role: 'CPO', text: `${RECIPES[id].name} supply short`, note: 'The exchange and import desk could not fill our order this week.', product: id });
    }
  }

  // 4. Production and maintenance, upstream tiers first.
  const pool: Pool = new Map();
  const needLeft = new Map(needs);
  const local: LocalMade = new Map();
  const order = [...s.facilities].sort((a, b) => TIER_ORDER[T[a.recipe].tier] - TIER_ORDER[T[b.recipe].tier] || a.id - b.id);
  for (const f of order) {
    runFacility(s, f, T[f.recipe], tick, pool, needs, needLeft, local);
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

  // 5. Sales.
  let revenue = 0;
  for (const id of ALL_PRODUCT_IDS) {
    const h = s.inv[id];
    if (!h || h.qty <= 0 || !policyOf(s, id).sell) continue;
    const reserve = Math.ceil((needs.get(id) ?? 0) * s.parTicks);
    const surplus = h.qty - reserve;
    if (surplus > 0) revenue += isConsumerProduct(id) ? sellGoods(s, id, h, surplus) : sell(s, id, h, surplus);
    const weekly = own.get(id) ?? 0;
    if (weekly > 0 && h.qty - reserve > weekly * 4)
      s.exceptions.push({ level: 'warn', role: 'CMO', product: id, amount: h.cost,
        text: `${RECIPES[id].name} unsold · ${Math.round((h.qty - reserve) / weekly)} wk of output`,
        note: 'Stock is piling up at our ask. Cash is tied up until it sells.' });
  }
  for (const [id, p] of pool) {
    if (sellsLocally(id)) {
      for (const [key, made] of local) {
        const [city, pid] = key.split(':');
        if (pid === id && made > 0 && p.qty > 0) revenue += sell(s, id, p, Math.min(made, p.qty), Number(city));
      }
    } else if (p.qty > 0) revenue += sell(s, id, p, p.qty);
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

  refreshPrices(s);
  assertBalanced(l);
}

function refreshPricesFor(s: GameState): void {
  refreshPrices(s);
  for (const id of ALL_PRODUCT_IDS) s.market.history[id] = [s.market.price[id]!];
}

export function advance(s: GameState, ticks: number): void {
  for (let i = 0; i < ticks; i++) advanceTick(s);
}
