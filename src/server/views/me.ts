/**
 * What a player sees of their own company and of themselves: all that the sandbox shows, less what the engine already knows and the
 * player does not. That is mainly dice thrown when an order is carried out and shown weeks later. Left out here on purpose:
 *   - the grade and deposit of a survey that has not ended, and of a search for a new deposit under a mine;
 *   - with waiting orders staged, the ground under a building that is only ordered: the grade is rolled as it goes up, so a player
 *     could otherwise order, look, cancel and try elsewhere;
 *   - the generator itself (`rng`), and the grade the next monthly rating will move towards.
 */
import { K } from '../../data/constants.ts';
import { FEATURE_IDS, FEATURE_RULES } from '../../data/features.ts';
import { D, F } from '../../data/finance.ts';
import { isConsumerProduct } from '../../data/households.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { tunedRecipes } from '../../data/balance.ts';
import { isStore, merchOf, priceRoom } from '../../data/retail.ts';
import * as E from '../../engine/index.ts';
import type { BuyLimit, Facility, GameState, InputOffer, Terminal } from '../../engine/index.ts';
import { lifeMark } from '../../db/orders.ts';
import type { WaitingSetting } from '../../db/orders.ts';
import { byCity, byProduct, num, pick, shown } from './plain.ts';
import { plainWords, worded } from '../words.ts';
import { mainCityOf, ratingOf, refTo } from './public.ts';
import { allowed } from './rules.ts';
import type { Period } from './rules.ts';
import { boughtShareOf, monthsOf, roughBeforeFor, roughFor, sharesOf } from './shares.ts';
import type { Months } from './shares.ts';
import { closedStatements, fullStatement, lastMonthEnd, TICKS } from './statements.ts';

const perPeriod = <T>(of: (period: Period) => T): Record<Period, T> => ({ month: of('month'), quarter: of('quarter'), year: of('year') });

// --- money ----------------------------------------------------------------------------------
function moneyView(c: GameState) {
  const end = lastMonthEnd(c), year = E.trailing(c, TICKS.year), weeks = Math.max(TICKS.month, year.toTick - year.fromTick), l = c.ledger;
  const invested = E.equity(l) - l.revolver - l.overdraft - l.taxLoan - l.acquisitionLoan - l.absenceLoan, before = c.history.find((h) => h.tick === c.tick - 1);
  return {
    ...pick(l, 'cash', 'inventory'), cashLastWeek: before ? num(l.cash - before.ledger.cash) : null,
    returnOnCapital: invested > 0 ? num((year.income.ebit * (1 - K.corpTaxRate) * TICKS.year) / weeks / invested) : null,
    tax: { accrued: num(-l.taxesPayable), due: num(-l.taxesDuePriorYear), graceWeeksLeft: c.tax.graceTicksLeft, loan: num(-l.taxLoan), loanWeeksLeft: c.taxLoan.ticksLeft },
    creditLimit: num(E.creditLimit(c)),
    statements: {
      toDate: fullStatement(E.sinceStart(c)),
      ...perPeriod((period) => closedStatements(c, period, end)),
    },
  };
}

// --- buildings ------------------------------------------------------------------------------
/** An offer as a buyer reads it: who, from where, at what price and quality. Quality has one decimal: every digit would tell one seller from another. */
const offerView = (c: GameState, id: ProductId, limits: BuyLimit) => (o: InputOffer) => {
  const seller = o.seller !== undefined ? E.companyById(E.worldOf(c), o.seller) : undefined;
  // The import desk has no end of stock, which is no number to send.
  const left = o.kind === 'exchange' || (seller && allowed('offerStock', E.isPublic(seller))) ? num(o.left) : null;
  return { ...pick(o, 'kind', 'city', 'unit', 'freight'), quality: shown(o.quality, 1), seller: seller ? refTo(seller) : null, left, inReach: E.offerPasses(id, o, limits) };
};
const offersFor = (c: GameState, id: ProductId, city: number, limits: BuyLimit, buyer?: Facility) => E.inputOffers(c, id, city, buyer).map(offerView(c, id, limits));

/** What one more machine costs: from the first offer that has a whole one. A machine put together from the last of several sellers would show in its price how little each has left, so that is given at the dearest of them. */
function quoteFor(c: GameState, f: Facility, used: boolean): { cost: number; quality: number } | null {
  const mixed = E.machineQuote(c, f, used), oem = RECIPES[f.recipe].maintenanceOemId, want = Math.max(1, Math.round(E.unitsPerMachine(f.recipe, f.level) * 1000));
  if (!mixed) return null;
  const offers = E.inputOffers(c, oem, f.city ?? 0, used ? f : undefined).filter((o) => E.offerPasses(oem, o, E.machineLimits(f))), cost = (o: InputOffer): number => E.valueOf(want, (o.own ? 0 : o.unit) + o.freight);
  const o = offers.find((x) => x.left >= want) ?? offers.reduce((a, x) => (cost(x) > cost(a) ? x : a));
  return { cost: cost(o), quality: o.quality };
}
/** What working a field does to its soil, and what holding it where it is takes. */
function soilCare(c: GameState, f: Facility) {
  const grown = E.soilYield(f), whole = { ...f, resting: false, paused: false };
  return {
    wearYear: shown(E.soilWearPerWeek(f.recipe, f.site) * E.soilWearOf(c) * K.ticksPerYear, 3), yieldLost: grown < 0.999 ? shown(1 - grown, 2) : 0,
    holdCost: num(Math.round(E.soilUpkeepShare(f.recipe) * (f.site / K.typicalSoil) * (E.capacityOf(whole, c.tick + 1) / 1000) * E.priceOf(c, f.recipe))),
  };
}
/** What is known of the ground under a building, or of its site. */
function groundView(c: GameState, f: Facility) {
  const crop = E.isCrop(f.recipe), digs = E.isExtraction(f.recipe) && f.reserve !== undefined;
  return {
    found: num(f.site), now: num(E.siteGrade(f)), soil: crop ? num(E.soilOf(f)) : null, soilCare: crop ? soilCare(c, f) : null,
    deposit: digs ? { left: num(E.reserveLeft(f)), weeks: num(E.reserveWeeks(f)), grade: num(E.depositGrade(f)), renewable: E.isRenewable(f.recipe) } : null,
  };
}
function machinesView(c: GameState, f: Facility) {
  if (!E.usesMachines(f.recipe)) return null;
  const oem = RECIPES[f.recipe].maintenanceOemId, quote = quoteFor(c, f, true), fresh = quoteFor(c, f, false), any = E.machineCount(f) >= 0.01;
  /** The part of a rated machine's hours that one of this quality carries. */
  const rated = (q: number): number => shown(E.machineHours(q), 2);
  return {
    product: oem, count: num(E.machineCount(f)), working: num(E.workingMachines(f)), normal: num(E.normalMachines(f.recipe, f.level) * E.countOf(f)), room: num(E.machineRoom(f)),
    hours: num(E.machineHoursCap(f)), quality: num(f.machineQ ?? K.marketQuality), replaceBelow: num(E.replaceBelowOf(f)), unitsEach: num(E.unitsPerMachine(f.recipe, f.level)), resale: num(E.machineResaleValue(c, f)),
    ratedHours: any ? shown(E.machineHoursFactor(f), 2) : null,
    /** Quality points lost in a week at full use before upkeep, and the part of each week's wear that the upkeep set undoes. */
    wear: any ? shown(E.weeklyWear(f, 1) * E.machineWearOf(c) * K.marketQuality, 2) : null, wearUndone: shown(f.maintFloor * K.machineUpkeepMaxUndo, 2),
    groups: (f.machines ?? []).map((m) => ({ ...pick(m, 'n', 'q'), ratedHours: rated(m.q), tradeIn: num(E.tradeInValue(c, f, m.q)), /** What one would be offered at on the market. */ ask: num(E.machineAsk(c, f, m.q)) })),
    quote: quote && pick(quote, 'cost', 'quality'), /** The same among new ones only: a worn machine is never replaced by a used one. */ quoteNew: fresh && pick(fresh, 'cost', 'quality'), offers: offersFor(c, oem, f.city ?? 0, E.machineLimits(f), f).map((o) => ({ ...o, ratedHours: o.quality === null ? null : rated(o.quality) })),
  };
}
/** Machines we have on the market, and our own buildings that could take them back. Others see them among the offers to their buildings, like any seller's. */
const usedView = (x: E.UsedOffer) => ({
  ...pick(x, 'id', 'product', 'quality', 'ask', 'weeks', 'city', 'from', 'book'), machines: shown(x.machines, 2), tradeIn: num(x.dealer), into: x.into.map((f) => ({ ...pick(f, 'id', 'all', 'freight'), machines: shown(f.machines, 2) })),
});
/** What went into a building, its upgrades and machines between two weeks: what its cost on the books rose by. Null where a save did not keep that. */
function spentOn(c: GameState, f: Facility, from: number, to: number): number | null {
  const at = (tick: number) => c.history.reduce((a, h) => (h.tick <= tick ? h : a), c.history[0]), first = at(from), start = first.books ?? (first.tick === 0 ? {} : undefined), end = to === c.tick ? f.book : at(to).books && (at(to).books![f.id] ?? 0);
  return start === undefined || end === undefined ? null : num(end - (start[f.id] ?? 0));
}
function siteResults(c: GameState, f: Facility) {
  const end = lastMonthEnd(c);
  return perPeriod((period) => {
    const n = TICKS[period], [from, to] = end >= n ? [end - n, end] : [0, c.tick], r = E.siteResult(c, f, from, to);
    return { spent: spentOn(c, f, from, to), ...pick(r, 'output', 'materials', 'wages', 'maintenance', 'depreciation', 'propertyTax', 'rent', 'directCost', 'contribution', 'margin', 'returnOnBook', 'ticks') };
  });
}
/** What can be done to a building costs, and what selling it pays: the shell at a discount, its machines and its land, less a survey that was saved. Null for what cannot be done to it at all. */
function costsView(c: GameState, f: Facility) {
  const v = E.marketValue(c, f), has = new Set((f.features ?? []).filter((x) => !x.leaving).map((x) => x.id));
  return {
    upgrade: num(E.upgradeCost(c, f) + E.upgradeLandCost(c, f)), automate: E.automationOf(f) < K.automationMaxLevel ? num(E.automationCost(f.recipe, f.level)) : null,
    features: Object.fromEntries(FEATURE_IDS.filter((id) => E.featureFits(f.recipe, id) && !has.has(id)).map((id) => [id, num(E.featureCost(c, f, id))])),
    search: E.isExtraction(f.recipe) && !E.isRenewable(f.recipe) ? num(E.prospectCost(f, c)) : null,
    sale: num(Math.max(0, Math.round(v.shell * K.divestRecovery) + v.machines - E.searchOwed(c, f)) + E.saleProceeds(v.land)),
  };
}
/** Standard and prestige of a building that sells to households, and what a store sells off. Null for all others. It says what was, and never where prestige is heading. */
function prestigeView(c: GameState, f: Facility) {
  const kind = f.buildTicksLeft > 0 ? null : E.homeSeller(f), p = f.prestige;
  if (!kind) return null;
  const now = E.prestigeOf(f), sold = p?.cleared ?? {}, off = new Set(kind === 'store' ? E.clearsNow(c, f) : []);
  return {
    kind, now: shown(now, 1), standard: p?.std === undefined ? null : shown(p.std, 1), /** The product on the shelf with the lowest quality. */ lowest: p?.low ?? null,
    /** How much further above the going price shoppers go along than at a usual store, as a part of the usual limit. */
    room: shown(priceRoom(now) - 1, 2), history: (p?.log ?? []).map((w) => ({ tick: num(w.tick), now: shown(w.now, 1), standard: w.std === null ? null : shown(w.std, 1) })),
    /** A store: its line, and the goods it would sell off in the coming week or did last week. `quality` is null once there is none of a good left to sell off. */
    clearance: kind !== 'store' ? null : {
      below: num(f.clearBelow),
      goods: merchOf(f.recipe).filter((id) => sold[id] || off.has(id)).map((id) => {
        const x = sold[id];
        return { product: id, quality: off.has(id) ? shown(c.inv[id]!.quality, 1) : null, units: num(x?.units ?? 0), revenue: num(x?.revenue ?? 0), price: x && x.units > 0 ? num(Math.round((x.revenue * 1000) / x.units)) : null };
      }),
    },
  };
}
/** What one unit takes and costs to make at today's bids and this building's crew, and what is left of our price: a lab's work has none. Null for a store, which makes nothing. */
function unitCostView(c: GameState, f: Facility) {
  if (isStore(f.recipe)) return null;
  const units = E.capacityOf(f, c.tick + 1) / 1000, wages = E.weeklyWages(f), hours = E.weeklyHours(f), some = (x: number): number => shown(x, x >= 100 ? 1 : x >= 1 ? 2 : 3);
  const parts = tunedRecipes()[f.recipe].inputs.filter((i) => E.usesInput(f, i)).map((i) => { const bid = E.buyUnitPrice(c, i.productId); return { id: i.productId, qty: i.qty, bid, cost: i.qty * bid }; });
  const materials = parts.reduce((a, p) => a + p.cost, 0), { royalty } = E.researchLately(c, f.recipe), labor = units > 0 ? wages / units : null, price = isLab(f.recipe) ? null : E.sellUnitPrice(c, f.recipe, f.lastQuality || K.marketQuality);
  return {
    inputs: parts.map((p) => ({ product: p.id, qty: some(p.qty), bid: num(p.bid), cost: num(Math.round(p.cost)) })), materials: num(Math.round(materials)),
    /** Royalties for licensed research, spread over all units made last week. */ royalty: num(Math.round(royalty)),
    labor: { hours: units > 0 ? some(hours / units) : null, perHour: hours > 0 ? num(Math.round(wages / hours)) : null, cost: labor === null ? null : num(Math.round(labor)) },
    total: labor === null ? null : num(Math.round(materials + royalty + labor)), price: num(price), left: labor === null || price === null ? null : num(Math.round(price - materials - royalty - labor)),
  };
}
/** Whether ten points more or fewer of the crew would pay better if all of the output sold. */
function staffHint(c: GameState, f: Facility): 'more' | 'fewer' | 'right' {
  if (isLab(f.recipe)) return 'right'; // it earns nothing by itself, so how fast it should go is the player's choice
  const staff = E.staffPctOf(f), pay = (pct: number): number => E.estimate(c, f.recipe, f.level, pct, false, E.automationOf(f), f.city ?? 0, undefined, { dedicated: E.featureLive(f, 'dedicatedLine'), premium: f.useOptional }).pretax, now = pay(staff);
  return pay(staff + 10) > now ? 'more' : pay(staff - 10) > now ? 'fewer' : 'right';
}
/** The premium inputs of what it makes: which they are, what they take for one unit at today's bids, and what they did last week where it used them. Null for a product without any. How many points each could add is not told. */
function premiumView(c: GameState, f: Facility) {
  if (!E.takesPremium(f.recipe)) return null;
  const inputs = tunedRecipes()[f.recipe].inputs.filter((i) => i.premium !== undefined), x = f.premium;
  return {
    inputs: inputs.map((i) => i.productId), perUnit: num(Math.round(inputs.reduce((a, i) => a + i.qty * E.buyUnitPrice(c, i.productId), 0))),
    /** The quality points they added, what they cost in all with their freight, and the part of the units they reached. */ lastWeek: x ? { points: shown(x.lift, 1), cost: num(x.cost), covered: shown(x.cover, 2) } : null,
  };
}
/** The level at which a building gets its next upgrade slot. Null once it has all it can have. */
function nextSlotAt(level: number): number | null {
  const slots = E.featureSlots(level);
  if (slots >= FEATURE_RULES.slotsMax) return null;
  let at = level;
  while (E.featureSlots(at) <= slots) at++;
  return at;
}
function facilityView(c: GameState, f: Facility, /** The same building in the published week; undefined for one that is only ordered. */ was: Facility | undefined) {
  const crop = E.isCrop(f.recipe) ? E.cropInGround(f) : null, value = E.marketValue(c, f), perUnit = E.siteHoursPerUnit(f);
  return {
    ...pick(f, 'id', 'recipe', 'level', 'stance', 'paused', 'buildTicksLeft', 'book', 'accumDep', 'machineWant', 'replaceNow', 'machineMinQ', 'machineMaxPrice', 'saasPct', 'saasLive', 'aiLive', 'compLive',
      'maintFloor', 'useOptional', 'lastUtil', 'lastQuality', 'lastNote', 'laborValue', 'soilFloor', 'chemCap', 'winterFallow', 'resting', 'autoProspect', 'peaking'),
    /** A building that holds no machine yet hires nobody, whatever its crew is set to: the page says it is waiting for machines rather than 0 Employees. */
    waitsForMachines: !f.retool && !!f.machines && !f.machines.some((m) => m.n > 0),
    city: f.city ?? 0, count: E.countOf(f), staffPct: num(E.staffPctOf(f)), automation: num(E.automationOf(f)), normalCrew: num(E.crewOf(f)), employees: num(E.headcount(f)), hours: num(E.weeklyHours(f)), wages: num(E.weeklyWages(f)),
    upgrades: (f.features ?? []).map((x) => pick(x, 'id', 'ticksLeft', 'leaving')), upgradeSlots: num(E.featureSlots(f.level)), nextSlotAt: nextSlotAt(f.level),
    /** Work hours for a unit with its automation and upgrades: now, and `normal` when the company is not over its Complexity cap. */
    hoursPerUnit: { now: shown(perUnit / (f.laborValue ?? 1), 1), normal: shown(perUnit, 1) },
    /** Its floor in m², and the most Employees and work hours a week there is room for. */
    space: { floor: shown(E.floorAreaM2(f.recipe, f.level) * E.countOf(f), 1), employees: shown(E.maxEmployees(f), 1), hours: shown(E.maxWeeklyHours(f), 0) }, staffHint: staffHint(c, f),
    /** Cents a week for one seat of rented software, where the machines are computers. */
    seatCost: E.usesComputers(f.recipe) ? num(Math.round(E.buyUnitPrice(c, 'T13') / 100)) : null,
    /** The part of a full harvest this city's climate takes off. A farm that stood here before climates counted loses nothing in one that does not suit it. */
    climate: crop && { suits: E.climateSuits(c, f.recipe, f.city ?? 0), penalty: shown(1 - E.fitOf(c, f), 2) },
    premium: premiumView(c, f),
    /** What households want of power this season, against the year's average. */
    seasonDemand: f.recipe === E.POWER ? shown(E.seasonalDemand(E.POWER, c.tick + 1), 2) : null,
    // Everything that follows from the roll of the dice stands together, so that it is there or not as a whole.
    ground: was ? { ...groundView(c, was), capacity: num(E.capacityOf(f, c.tick + 1)), unitCost: unitCostView(c, f) } : null,
    crop: crop && { ...pick(crop, 'qty', 'cost'), weeksToHarvest: num(E.weeksToHarvest(f)) },
    // A search under way: when it ends, never what it will find.
    search: f.prospect ? { weeksLeft: f.prospect.ticksLeft } : null,
    /** A lab: the product it researches, and what a week at full work adds to our own research on it, as a share of the bar. Its crew and costs are where every building has them. */
    lab: isLab(f.recipe) ? { product: f.researching ?? null, perWeek: f.researching ? num(E.researchOf(c, f.recipe, E.capacityOf(f, c.tick + 1), f.researching)) : null } : null,
    prestige: prestigeView(c, f),
    /** A store's clearance line, also while it is being built or expanded and has no `prestige` here: it still counts for what all our stores of the kind buy. */
    clearBelow: num(f.clearBelow),
    peaker: f.peaker ? pick(f.peaker, 'on', 'minPrice') : null,
    machines: machinesView(c, f),
    /** Closed for retooling: what it will make, the level it reopens at, and the weeks left. */
    retool: f.retool ? pick(f.retool, 'to', 'level', 'left') : null,
    value: pick(value, 'shell', 'machines', 'land', 'total'), land: f.land ? pick(f.land, 'district', 'owned', 'cost', 'rented', 'rent') : null,
    costs: costsView(c, f), results: siteResults(c, f),
  };
}

// --- goods ----------------------------------------------------------------------------------
/** The quality our price for a product is quoted at on the sandbox's price rows: what the first building that made some made last. */
const quotedQuality = (c: GameState, id: ProductId): number => c.facilities.find((f) => f.recipe === id && f.lastQuality)?.lastQuality || K.marketQuality;
/** Our price to companies at the quality we make. */
function askView(c: GameState, id: ProductId) {
  const quality = quotedQuality(c, id);
  return { quality: num(quality), now: num(E.sellUnitPrice(c, id, quality)) };
}
/** How a good on our own shelves is priced: what a markup is taken on (`wholesale`: our own price for what we make, `stock`: what the goods cost us, `market`: none in stock yet), and what the price of today comes to as a markup. */
function shelfView(c: GameState, id: ProductId) {
  const set = E.policyOf(c, id).shelfMarkup ?? null, h = c.inv[id], cost = h && h.qty > 0 ? (h.cost * 1000) / h.qty : 0, own = c.facilities.some((f) => f.recipe === id);
  const basis = own ? E.sellUnitPrice(c, id, h?.quality ?? K.marketQuality) : cost > 0 ? cost : E.priceOf(c, id);
  return {
    basis: num(Math.round(basis)), basisOf: own ? 'wholesale' as const : cost > 0 ? 'stock' as const : 'market' as const,
    markup: num(set ?? (basis > 0 && (own || cost > 0) ? Math.round((E.shelfUnitPrice(c, id) / basis - 1) * 100) / 100 : null)),
  };
}
function productsView(c: GameState, months: Months) {
  const shelves = new Set<ProductId>(c.facilities.flatMap((f) => (isStore(f.recipe) ? merchOf(f.recipe) : [])));
  const mine = new Set<ProductId>(c.facilities.flatMap((f) => (isLab(f.recipe) ? [] : [f.recipe, ...(isStore(f.recipe) ? merchOf(f.recipe) : [])])));
  for (const part of [c.inv, c.wip, c.flows, c.salesLog, c.brand, c.history.at(-1)?.bought]) for (const id of Object.keys(part ?? {}) as ProductId[]) mine.add(id);
  const view = (id: ProductId) => {
    const h = c.inv[id], wip = c.wip?.[id], fl = c.flows[id], p = E.policyOf(c, id), q = h?.quality ?? K.marketQuality;
    const made = c.facilities.filter((f) => f.recipe === id), city = made[0]?.city ?? 0, going = isConsumerProduct(id) ? E.shelfGoing(c, id) * E.qualityMult(id, q) : null;
    return {
      stock: h ? pick(h, 'qty', 'cost', 'quality') : null, stockByCity: (c.invAt?.[id] ?? []).map(num), inWork: wip ? pick(wip, 'qty', 'cost', 'quality') : null,
      lastWeek: fl ? { ...pick(fl, 'produced', 'sold', 'bought', 'imported', 'revenue', 'avgPrice', 'direct', 'freightIn', 'gov', 'retail', 'retailRevenue'), /** For a store: what it kept of its sales after paying for the goods. */ margin: isStore(id) ? num(fl.norm ?? 0) : null } : null, soldDirect: num(c.lastLocal?.[`d:${id}`] ?? 0),
      /** What we bought of it in the last closed month, imports apart, as a part of all of it that changed hands, and the month before. Null when that was nothing. */
      boughtShare: boughtShareOf(c, id, months),
      /** Today's prices for the quality in stock: to companies, by city for what sells where it is made, on our shelves and straight to homes. */
      price: num(E.sellUnitPrice(c, id, q)), priceByCity: RECIPES[id].storable ? null : Object.fromEntries([...new Set(made.map((f) => f.city ?? 0))].sort((a, b) => a - b).map((at) => [at, num(E.sellUnitPriceIn(c, id, q, at))])),
      shelfPrice: num(E.shelfUnitPrice(c, id)), directPrice: num(E.directUnitPrice(c, id, q, city)), /** What stores charge now for the quality we have. */ goingShelf: going === null ? null : num(Math.round(going)),
      ask: made.length && !isStore(id) ? askView(c, id) : null, shelf: shelves.has(id) ? shelfView(c, id) : null, shipsHome: E.shipsHome(c, id), bid: num(E.buyUnitPrice(c, id)),
      settings: {
        ...pick(p, 'sell', 'askOffset', 'allowImport', 'askPrice', 'stockWeeks', 'shelfMarkup', 'shelfPrice', 'direct', 'directMarkup', 'adBudget'),
        cityOffset: byCity(p.cityOffset),
      },
      sales: (c.salesLog?.[id] ?? []).map((w) => pick(w, 'tick', 'offset', 'price', 'market', 'made', 'sold', 'cost')),
      marketing: { remembered: num(c.brand?.[id] ?? 0), lift: num(E.brandLiftOf(c, id)) },
    };
  };
  return Object.fromEntries(ALL_PRODUCT_IDS.filter((id) => mine.has(id) && !isLab(id)).map((id) => [id, view(id)]));
}
/** For each kind of building: the inputs it buys, the limits set and what is on offer today, delivered to where we need it. */
function buyingView(c: GameState) {
  const kinds = new Set(c.facilities.map((f) => f.recipe)), T = tunedRecipes(), parts = E.parParts(c, c.tick + 1), needs = E.weeklyNeeds(c, c.tick + 1);
  return ALL_PRODUCT_IDS.filter((id) => kinds.has(id)).map((id) => {
    const city = E.mainCity(c, id), weeks = E.parWeeksOf(c, id), inputs: ProductId[] = [...T[id].inputs.map((x) => x.productId), ...(isStore(id) ? merchOf(id) : [])];
    return {
      building: id, parWeeks: weeks, /** `targets`: it holds stock to the targets in `me.stock`, and its weeks count for nothing. */ stockBy: E.holdsByTarget(id) && !E.stocksBySales(c) ? 'targets' as const : 'weeks' as const, deliveredTo: city,
      inputs: [...new Set(inputs)].map((input) => {
        const limits = E.buyLimitOf(c, id, input), own: BuyLimit = c.buyLimits?.[`${id}:${input}`] ?? {};
        return { product: input, ...pick(own, 'maxPrice', 'minQ'), /** The clearance line of our stores of this kind: they buy nothing below it, whatever our own limit is. */ floor: E.isShelfGood(id, input) ? num(E.clearanceLine(c, id)) : null, need: num(E.isShelfGood(id, input) ? 0 : E.holdsByTarget(id) ? E.weeklyRoom(c, id, input) : Math.round((parts.get(input)?.get(id) ?? 0) / Math.max(1, weeks))), needOfAll: num(needs.get(input) ?? 0), offers: offersFor(c, input, city, limits) };
      }),
    };
  });
}

/**
 * Our own research, by product, for what we make or have researched. `quality` is the level we hold, in whole points, and
 * `weight` is the part it is of the product's quality, 0 while research does not count for it. `share` is our part of all research
 * done on it last week, and `history` both by week, oldest first. A product we only make is there while research counts for it, which our own goods show anyway.
 * It tells nothing of other companies beyond that part: not their levels, nor who is ahead, nor how far, nor how the bar moves.
 */
function researchView(c: GameState) {
  const made = c.facilities.map((f) => f.recipe).filter((id) => E.researchShare(c, id) > 0), ids = new Set([...made, ...Object.keys(c.research ?? {}), ...Object.keys(c.researchLog ?? {})] as ProductId[]);
  return Object.fromEntries(ALL_PRODUCT_IDS.filter((id) => ids.has(id)).map((id) => {
    const weeks = c.researchLog?.[id] ?? [], last = weeks.at(-1);
    return [id, { quality: num(E.researchQuality(c, id)), weight: num(E.researchShare(c, id)), share: last?.tick === c.tick ? num(last.share) : 0, history: weeks.map((x) => pick(x, 'tick', 'own', 'share')) }];
  }));
}

/** An offer of a licence as a maker reads it: whose it is, its research quality and the royalty a unit. Not how much it still covers, nor who uses it. */
const licenceView = (c: GameState) => (o: E.LicenceOffer) => { const by = E.companyById(E.worldOf(c), o.company); return { company: by ? refTo(by) : null, quality: num(o.quality), royalty: num(o.royalty) }; };
/**
 * Licences on research. `offered`: what we offer or could, by product: the royalty in force, what our labs can cover a week, and what it brought. Who
 * uses it is not told, as no seller is told its buyers. `taken`: for what we make, our limits, the research quality that went in last week and the licences it
 * came from, and the offers that are open. Offers are shown to makers of the product alone, where they can be used.
 */
function licencesView(c: GameState) {
  const labs = new Set(c.facilities.flatMap((f) => f.researching ?? [])), made = new Set(c.facilities.map((f) => f.recipe)), all = ALL_PRODUCT_IDS.filter(E.canResearch);
  const offered = Object.fromEntries(all.filter((id) => labs.has(id) || c.policy[id]?.royalty !== undefined || c.royalties?.[id]).map((id) => {
    const r = c.royalties?.[id], w = r?.week?.tick === c.tick ? r.week : null, cover = E.coverageOf(c, id);
    return [id, {
      /** Why nobody used our research last week, or null when somebody did. */ why: E.whyNoTaker(c, id),
      royalty: num(c.policy[id]?.royalty), most: num(E.mostRoyalty(id)), coverage: num(cover), /** Whether a lab worked on it last week, without which nothing can be offered. */ ready: cover > 0,
      lastWeek: w && { coverage: num(w.cover), ...pick(w, 'used', 'units', 'income') }, total: { units: num(r?.units ?? 0), income: num(r?.income ?? 0) },
    }];
  }));
  const taken = Object.fromEntries(all.filter((id) => made.has(id)).map((id) => {
    const w = E.licencesUsed(c, id), p = c.policy[id], t = c.licensedIn?.[id];
    return [id, {
      /** Why no licence was used last week, or null when one was. */ why: E.whyNoLicence(c, id),
      /** The last week in which one was used. */ last: t ? pick(t.last, 'tick', 'units', 'paid') : null, /** Since the company began. */ total: { units: num(t?.units ?? 0), paid: num(t?.paid ?? 0) },
      maxRoyalty: num(p?.maxRoyalty), minQuality: num(p?.minResearch), most: num(E.mostRoyalty(id)), quality: shown(E.researchUsed(c, id), 1), made: w ? num(w.made) : null,
      units: num((w?.used ?? []).reduce((a, x) => a + x.units, 0)), paid: num((w?.used ?? []).reduce((a, x) => a + x.paid, 0)),
      from: (w?.used ?? []).map((x) => ({ ...licenceView(c)({ company: x.from, quality: x.quality, royalty: x.royalty }), ...pick(x, 'units', 'paid') })), offers: E.licenceOffers(c, id).map(licenceView(c)),
    }];
  }));
  return { offered, taken };
}

/**
 * Research that changes hands. `own`: what we ask for our research on a product, what the government would pay for it if the company ended now, and what we paid for it where it was bought. `offers` and `lots`
 * are what others ask and what the government auctions, for what we make or research. A lot has our own bid, and says neither whose research it was nor whether anybody else bids. Who looks at an offer of ours is not told.
 */
function researchSaleView(c: GameState) {
  const sale = E.researchForSale(c), w = E.worldOf(c);
  return {
    own: Object.fromEntries(Object.entries(E.ownResearch(c)).map(([id, x]) => [id, pick(x, 'ask', 'worth', 'cost', 'book', 'weekly')])),
    offers: sale.offers.map((o) => ({ product: o.product, company: refTo(E.companyById(w, o.company)!), quality: num(o.quality), price: num(o.price) })),
    lots: sale.lots.map((x) => pick(x, 'id', 'product', 'quality', 'least', 'weeksLeft', 'bid')),
  };
}

/** A week that lies ahead if nobody touches the target again. Quantities in milli-units, money in cents. */
export const stockWeekView = (w: E.StockWeek) => ({ ...pick(w, 'week', 'stock', 'forecast', 'missed', 'missedValue', 'tied'), cover: w.cover === null ? null : shown(w.cover, 1) });
/**
 * Stock targets of our stores and services, with our own sales, the forecast made from them and what it suggests. Nobody else sees any of it.
 * `target` and `auto` are in force; what waits is in `me.waiting`. While `auto` is on, the week begins by setting every target to its suggestion.
 */
function stockView(c: GameState) {
  const v = E.stockView(c);
  return {
    auto: v.auto, autoAllowed: v.autoAllowed,
    rows: v.rows.map((r) => ({
      ...pick(r, 'user', 'good', 'kind', 'most', 'onHand'), target: pick(r.target, 'min', 'max'), suggestion: pick(r.suggestion, 'min', 'max'),
      /** Oldest first. `ranOut`: the stock was gone before the week was over. */
      history: r.history.map((h) => pick(h, 'units', 'ranOut')), forecast: r.forecast.map(num), risk: r.risk.map(stockWeekView),
    })),
  };
}

// --- executives ---------------------------------------------------------------------------------
/** The six seats. Nobody else is told a level. `effects`: this week, from the next one with the level it has now, with one level more, and with one less. */
function execsView(c: GameState) {
  const v = E.execView(c), part = (n: number): number => shown(n, 4);
  return {
    pay: num(v.pay),
    seats: v.seats.map((r) => ({
      ...pick(r, 'role', 'title', 'level', 'pay', 'nextPay', 'lessPay', 'fee', 'severance', 'wait'), lift: r.lift && { span: r.lift.span, now: part(r.lift.now), next: part(r.lift.next), less: part(r.lift.less) },
      effects: r.effects.map((x) => ({ id: x.id, now: part(x.now), soon: part(x.soon), next: part(x.next), less: part(x.less) })),
    })),
  };
}

// --- land and freight -----------------------------------------------------------------------
/** Offers on the public list as the one who asks sees them: whether it is their own, which nobody else is told, and for the others the tax a week until something is built there. */
function offersView(published: GameState) {
  // A company that is frozen has none of its land on the list.
  const own = (published.frozen ? [] : published.plots ?? []).flatMap((p) => (p.ask === undefined || p.offerId === undefined ? [] : [{ id: p.offerId, mine: true, idleTax: null }]));
  return [...own, ...E.landView(published, 0).offers.map((o) => ({ id: o.id, mine: false, idleTax: num(o.idleTax) }))];
}
/** Of land with nothing on it: what it cost, what the city pays for it now, and for it once the weeks are up, and the survey fee that is lost then. */
function emptyPlot(c: GameState, r: E.LandRow) {
  const p = r.use.kind === 'empty' ? c.plots?.find((x) => x.id === r.use.id) : undefined;
  return p ? { cost: num(p.cost), cityPays: r.bought > 0 ? num(E.saleProceeds(r.worth)) : null, refund: r.bought > 0 ? num(r.refund) : null, fee: num(r.fee), deposit: p.find?.reserve === undefined ? null : num(p.find.reserve / E.averageReserve(p.find.recipe, 1)) } : null;
}
function landView(c: GameState, published: GameState) {
  const v = E.landView(c, 0); // the city only chooses the district prices, which everybody sees
  return {
    ...pick(v, 'units', 'cities', 'worth', 'weekly', 'idleUnits', 'idleWeeksLeft'),
    holdings: v.holdings.map((r) => ({
      ...pick(r, 'city', 'cityName', 'district', 'districtName', 'units', 'bought', 'rented', 'worth', 'rent', 'tax', 'weekly', 'weeksLeft', 'ask'),
      use: { ...pick(r.use, 'kind', 'id', 'building'), name: plainWords(r.use.name) }, empty: emptyPlot(c, r), find: r.find ? pick(r.find, 'product', 'name', 'grade') : null,
    })),
    found: v.found.map((r) => pick(r, 'id', 'product', 'name', 'city', 'cityName', 'grade', 'deposit', 'units', 'claimCost', 'claimRent', 'idleTax')),
    /** What the land of each find on the public list would cost us. The finds themselves are in the part everybody sees. */
    listed: v.listed.map((r) => pick(r, 'id', 'units', 'claimCost', 'claimRent', 'idleTax')), offers: offersView(published),
    searching: v.searching.map((r) => pick(r, 'id', 'product', 'name', 'city', 'cityName', 'weeksLeft', 'paid')),
    survey: { ...pick(v.survey, 'weeks', 'from', 'limit', 'blocked'), options: v.survey.options.map((o) => pick(o, 'product', 'name', 'cost')) },
  };
}
const terminalView = (c: GameState, t: Terminal) => ({
  ...pick(t, 'id', 'kind', 'city', 'level', 'book', 'accumDep'), adding: t.adding ? pick(t.adding, 'levels', 'ticksLeft') : null, tenure: E.terminalTenure(t),
  staff: num(E.terminalStaff(t)), crew: num(E.terminalCrew(t)), room: num(E.roomOfTerminal(t)), saleValue: num(E.terminalSaleValue(c, t)),
  lastWeek: t.last ? pick(t.last, 'fee', 'upkeep', 'wages', 'depreciation', 'propertyTax', 'rent') : null,
});
function freightView(c: GameState) {
  const depots = c.facilities.some((f) => f.recipe === E.FREIGHT && f.buildTicksLeft === 0 && !f.paused);
  return {
    carrier: depots ? { ...pick(E.carrierAsk(c), 'ask', 'score'), expected: num(c.haulPlan ?? 0), hauled: num(c.hauled ?? 0) } : null,
    lanes: E.lanesOf(c).map((l) => ({ ...pick(l, 'id', 'mode', 'a', 'b', 'level', 'book', 'accumDep'), fees: num(c.laneFees?.[l.id] ?? 0) })),
    terminals: E.terminalsOf(c).map((t) => terminalView(c, t)),
  };
}

/** What the savings fund alone would buy of a bond on offer next week, by the rules of the weekly sale. */
function fundBuys(c: GameState, o: E.OfferView): number {
  const q = E.bondQuote(c, { face: o.face, termTicks: o.termTicks, couponBp: o.couponBp, mode: o.mode }), sold = c.credit?.missed || o.couponBp < q.floorBp ? 0 : Math.max(0, q.sold);
  return sold < (o.mode === 'all' ? o.face : Math.min(F.bondMin, o.face)) ? 0 : sold;
}

// --- between two weeks ------------------------------------------------------------------------
/** What could be finished at once. `left`: the weeks of the founder's first days that are left. */
export const finishNowView = (c: GameState) => { const v = E.finishNowPreview(c); return { ...pick(v, 'refusal', 'left'), items: v.items.map((x) => ({ target: { ...pick(x.target, 'kind', 'id'), feature: x.target.kind === 'feature' ? x.target.feature : null }, recipe: x.recipe ?? null, ...pick(x, 'city', 'weeksLeft') })) }; };
/** The first days, and what the player can do at once. Read from the published week, as these orders happen before those that wait. What Source Now would buy is a preview (`previews.ts`). */
function quickStartView(c: GameState) {
  const wait = E.sourceWait(c), free = E.welcomeLeft(c);
  return { welcomeLeft: num(free), finishNow: finishNowView(c), sourceNow: { available: !c.frozen && wait === 0, wait: num(wait), free: free > 0 } };
}

// --- the founder ----------------------------------------------------------------------------
type Rest = E.SpanRest;
const restView = (r: Rest) => pick(r, 'cleared', 'paceNow', 'paceAfter');
const spans = (v: E.Spans) => pick(v, 'workforce', 'footprint', 'vertical');
export const studyView = (v: E.StudyView | null) => v && pick(v, 'domain', 'industry', 'level', 'name', 'weeks', 'weeksDone', 'weeksLeft', 'levels');
/** The founder's own money put into this company, the tax paid on it, and what may still go in untaxed. */
const entryView = (v: E.EntryTaxView) => pick(v, 'putIn', 'paid', 'free', 'left');
function wealthView(c: GameState) {
  const v = E.wealthView(c);
  return {
    /** What the whole company is worth, as shares are priced by it: all holders' parts together. */
    companyValue: num(E.shareView(c, E.keyOf(c))?.fair),
    ...pick(v, 'ownStakeAt', 'total', 'income', 'ownCash', 'cashShare', 'companyCash', 'gain', 'gainPct', 'grantOwed', 'dividendsHere'), entry: entryView(v.entry),
    rows: v.rows.map((r) => pick(r, 'kind', 'id', 'name', 'units', 'part', 'worth', 'book', 'share', 'income', 'yield', 'weeksLeft')),
    moves: v.moves.map((m) => pick(m, 'id', 'most', 'ownCash', 'companyCash', 'partAfter', 'outsidePart', 'tax', 'refusal')),
  };
}
function investingView(c: GameState) {
  const v = E.brokerageView(c), p = E.portfolioView(c);
  return {
    ...pick(v, 'ownCash', 'holdings', 'cost', 'sellsFor', 'gain', 'gainPct', 'received', 'weeklyLimit', 'ownershipCap'),
    // Prices and ratings are on the public board; here is what only this founder sees.
    companies: v.companies.map((r) => pick(r, 'key', 'mine', 'part', 'canBuy', 'capRoom')), bonds: v.bonds.map((r) => pick(r, 'id', 'mine')),
    /** What each holding cost, and what it would sell for now. */
    held: { shares: p.shares.map((r) => pick(r, 'key', 'cost', 'worth')), bonds: p.bonds.map((r) => pick(r, 'id', 'cost', 'worth')) },
  };
}
function skillsView(c: GameState) {
  const v = E.skillsView(c);
  return {
    ...pick(v, 'load', 'cap', 'ownCap', 'ratio', 'learning', 'fullAt', 'weeksHeld', 'weeksNeeded', 'heldAt', 'bonusNow', 'startLevel'), adminRate: num(E.complexity(c).adminRate),
    spans: v.spans.map((x) => ({ ...pick(x, 'id', 'name', 'level', 'growth', 'speed', 'load', 'loadShare'), rest: restView(x.rest) })), study: studyView(v.study),
    industries: v.industries.map((x) => {
      const w = E.courseView(c, x.domain);
      return {
        ...pick(x, 'domain', 'name', 'level', 'skill', 'relief', 'courses', 'held', 'status'),
        offered: w.courses.map((k) => pick(k, 'level', 'name', 'cost', 'weeks', 'levels', 'state', 'rounds', 'refusal', 'reason')),
        next: w.next && pick(w.next, 'level', 'name', 'levelBefore', 'levelAfter', 'skillBefore', 'skillAfter', 'reliefBefore', 'reliefAfter'),
      };
    }),
  };
}
/** How near a default is, or how far out of one. The limits these count toward are in the catalog's rules. */
function standingView(c: GameState) {
  const v = E.creditView(c);
  return { inDefault: v.grade === D, missed: v.missed ? pick(v.missed, 'bond', 'tick') : null, overdraftWeeks: v.overdraftWeeks, defaultWeeks: c.credit?.defaultWeeks ?? 0, cureWeeks: c.credit?.cureWeeks ?? 0 };
}
/** What automations may borrow (null: the whole line), and how much of that is used. */
function autoCreditOf(c: GameState) {
  const v = E.autoCreditView(c);
  return { ...pick(v, 'allowed', 'drawn', 'used', 'left', 'owed', 'lineFree'), lastWeek: v.lastWeek && pick(v.lastWeek, 'short', 'auto', 'fixed') };
}
/**
 * The first payment to come on the government's loan for an absence, with the interest of the weeks before it in the loan. `next` is the week the company runs in
 * next, or would if its player rejoined now: while it stands still the weeks of grace count from there. Null without such a loan.
 */
function absencePayment(c: GameState, frozen: boolean, next: number) {
  const loan = c.absenceLoan, owed = -c.ledger.absenceLoan;
  if (!loan) return null;
  const terms = frozen ? { rate: loan.rate, graceLeft: K.absenceGraceTicks } : loan, { first, firstPrincipal } = E.loanAhead(owed, terms, E.absencePrincipal(c, owed));
  return { week: (frozen ? next : c.tick + 1) + terms.graceLeft, amount: first, principal: firstPrincipal };
}
/** Weeks without a payment once the company is back, and what is paid back with the interest from then on: this part of an average week's profit in the last closed month, before tax. */
const absenceTerms = () => ({ graceWeeks: num(K.absenceGraceTicks), profitShare: num(K.absenceLoanProfitShare) });
function fundingView(c: GameState, frozen: boolean, next: number) {
  const v = E.fundingView(c), away = absencePayment(c, frozen, next), step = (x: typeof v.up) => x && pick(x, 'gradeName', 'score');
  return {
    ...pick(v, 'gradeName', 'provisional', 'score', 'ratedScore', 'rate', 'baseRate', 'spread', 'unused', 'limit', 'debt', 'debtCap', 'room', 'allDebt', 'sizeCap'),
    /** What the credit line is drawn on: what the buildings, machines and land would fetch, and the stock. Only a part of each counts. */
    lineOn: { assets: num(Math.round(E.siteWorth(c))), stock: num(c.ledger.inventory) },
    /** What household savings still have for new bonds and shares this week. */
    savingsLeft: num(E.poolView(c)?.weekLeft),
    /** The loan for an absence is the one of the kind `absenceLoan`. Its `next` is the payment `company.govLoan` tells of, and its terms stand here as long as it is owed. */
    borrowed: v.borrowed.map((b) => ({ ...pick(b, 'kind', 'id', 'issued', 'term', 'owed', 'rate', 'weeksLeft', 'capped'), ...(b.kind === 'absenceLoan' ? absenceTerms() : {}),
      next: b.kind === 'absenceLoan' && away ? pick({ ...away, weeks: away.week - c.tick }, 'amount', 'principal', 'weeks') : b.next && pick(b.next, 'amount', 'principal', 'weeks'), /** Interest on a bond that was not paid on its day. */ overdue: b.kind === 'bond' ? num(E.bondsOf(c).find((x) => x.id === b.id)?.overdue) : null })),
    /** Bonds on offer. `fundBuys` is what the savings fund alone would take: the engine's own forecast counts other companies' standing orders, which are theirs to know. */
    offers: E.offersOf(c).map((o) => ({ ...pick(o, 'id', 'size', 'face', 'couponBp', 'termTicks', 'mode', 'posted'), fundBuys: num(fundBuys(c, o)) })),
    bondsHeld: E.heldBondsOf(c).map((h) => { const by = E.companyById(E.worldOf(c), h.issuer); return { ...pick(h, 'id', 'gradeName', 'couponBp', 'weeksLeft', 'face', 'cost', 'worth', 'quarterly'), issuer: by ? refTo(by) : null }; }),
    bondOrder: c.bondOrder ? pick(c.bondOrder, 'minCouponBp', 'worstGrade', 'minFace', 'maxFace', 'maxTerm', 'limit', 'perIssuer', 'spent') : null,
    standing: standingView(c), autoCredit: autoCreditOf(c),
    shares: {
      ...pick(v.shares, 'listed', 'total', 'price', 'change', 'changeWeeks', 'sinceListing', 'worth', 'paidYear', 'unmet'),
      holders: v.shares.holders.map((h) => pick(h, 'id', 'shares', 'part', 'worth', 'paidYear')), gates: v.shares.gates.map((g) => pick(g, 'id', 'ok', 'text')),
    },
    drivers: v.drivers.map((d) => pick(d, 'id', 'name', 'value', 'unit', 'points', 'weight')), up: step(v.up), down: step(v.down), notches: v.notches.map((n) => pick(n, 'id', 'count', 'why')),
  };
}
/** A player's grant reserve, in cents, and the weeks until it is full: now, and right after the restart. */
export const reserveView = (v: E.GrantReserveView) => pick(v, 'now', 'fullIn', 'after', 'fullInAfter');
/** What closing the company today would come to, with nothing given up and an even spread unless a preview asks for something else. */
export function closingView(c: GameState, give?: number, weights?: Partial<E.Spans>) {
  const v = E.resetView(c, give, weights);
  return {
    ...pick(v, 'assets', 'land', 'stock', 'research', 'cash', 'debts', 'shortfall', 'severance', 'proceeds', 'given', 'tax', 'payout', 'growth', 'eligible', 'weeksAtCap', 'points', 'heldBonds', 'bonds', 'bondsPaid', 'outside', 'founderPart', 'grantBack', 'securities', 'taxed', 'grant',
      'buildingsAt', 'stockAt', 'part', 'allowance', 'taxedBefore', 'taxFree', 'weeksNeeded', 'weeksShort', 'pointsWhenReady', 'giveLift', 'nextInjection', 'ownCashAfter', 'investments'),
    owed: pick(v.owed, 'creditLine', 'takeoverLoan', 'absenceLoan', 'bonds', 'bondCount', 'taxesAndInterest'), gained: spans(v.gained), gainedWhenReady: spans(v.gainedWhenReady),
    reserve: reserveView(v.reserve), entry: entryView(v.entry), rest: { workforce: restView(v.rest.workforce), footprint: restView(v.rest.footprint), vertical: restView(v.rest.vertical) },
  };
}

/** What happened to the company while its player was away, or null: served while it stands still and in the first week after they are back. Money in cents, rates yearly. */
function absenceView(c: GameState, /** The week it runs in next, or would if its player rejoined now. */ next: number) {
  const a = c.absence, loan = c.absenceLoan, pays = absencePayment(c, !!c.frozen, next);
  if (!a) return null;
  const sum = (xs: readonly { amount?: number; proceeds?: number }[]) => num(xs.reduce((n, x) => n + (x.amount ?? x.proceeds ?? 0), 0));
  const costs = (x: typeof a.paid) => ({ total: num(x.lanes + x.terminals + x.tax), ...pick(x, 'lanes', 'terminals', 'tax') });
  const sold = (xs: E.SoldHolding[] = []) => ({ total: sum(xs), items: xs.map((x) => pick(x, 'kind', 'companyId', 'name', 'units', 'price', 'proceeds')) });
  return {
    frozenSinceWeek: num(a.since + 1),
    /** The week the company runs in again, or did. While it stands still and its player has not rejoined: if they do so now. */
    resumesInWeek: num(a.back === undefined ? next : a.back + 1),
    findsReleased: num(a.finds),
    debtsReplaced: { total: sum(a.replaced), items: a.replaced.map((d) => pick(d, 'kind', 'amount', 'rate')) },
    /** What was still owed then of the loan for an earlier absence: `debtsReplaced` and this are what the company, its founder and the loan paid between them. */
    earlierLoan: num(a.before?.amount ?? 0),
    /** What the company's own cash paid of these debts at the freeze, before its founder's did. */
    paidFromCompany: num(a.company?.toDebts ?? 0),
    /** What the founder's own cash paid of them then, and the entry tax it paid on top, if any. The loan covers the rest. */
    paidFromPersonal: num(a.personal?.toDebts ?? 0), ...(a.personal?.entryTax ? { entryTaxPaid: num(a.personal.entryTax) } : {}),
    /** What the government lent for its freight lanes, its ports and airfields, and its taxes, beyond the cash the company could spend. `fromCash`: what that cash paid for the same. Of lanes and terminals it is what a week cost beyond the fees it brought. */
    paidWhileAway: { ...costs(a.paid), fromCash: costs(a.spent) },
    /** What the government bought of the founder and of the company. `units` are thousandths of a share, or cents of a bond's face. */
    holdingsSold: { personal: sold(a.sold?.personal), company: sold(a.sold?.company) },
    /** `firstPaymentWeek` goes by `resumesInWeek`. `weeklyPayment` is that first payment, with the interest of the weeks before it in the loan. A part of it follows the profit of the last closed month, so it is exact once no more months close before it. */
    govLoan: loan && pays ? { balance: num(-c.ledger.absenceLoan), rate: num(loan.rate), firstPaymentWeek: num(pays.week), weeklyPayment: num(pays.amount), ...absenceTerms() } : null,
  };
}

/**
 * A player's own company and purse. `c` may be the copy that `stagedView` gives, with the waiting orders carried out; `published` is then
 * the company as it stands in the published week, which tells what the player already knows.
 */
/** `settings` says what waits to change a setting; `company` then has the settings as they are in force. */
export function meView(company: GameState, published: GameState = company, rejoining: { resumesAt: string | null } | null = null, settings: readonly WaitingSetting[] = [], /** For a company that stands still: the week it runs in next. */ next = published.tick + 1) {
  if (company.ai || published.ai) throw new Error('Only a person has a view of their own');
  // The engine's reading functions may fill in settings that are missing. They do it on a copy.
  return E.tryOn(company, (c) => company === published && E.isSealed(company) ? ownView(c, c, published, rejoining, settings, next) : E.tryOn(published, (asPublished) => ownView(c, asPublished, published, rejoining, settings, next)));
}
/** `c` and `asPublished` are copies to read from; `published` is the world itself. */
function ownView(c: GameState, asPublished: GameState, published: GameState, rejoining: { resumesAt: string | null } | null, settings: readonly WaitingSetting[], next: number) {
  const known = new Map(published.facilities.map((f) => [f.id, f]));
  const load = E.complexity(c), months = monthsOf(E.worldOf(c));
  return {
    company: { id: E.keyOf(c), name: E.nameOf(c), rating: ratingOf(c),
      /** Which of the player's companies this is, to send back with an order that closes it or wipes the account. It says nothing else. */
      life: lifeMark(published),
      /** The company stands still because its player was away, until they rejoin (`POST /rejoin`). */
      frozen: !!published.frozen,
      /** They have rejoined: when it goes on, if that is known. */
      rejoining: published.frozen && rejoining ? { resumesAt: rejoining.resumesAt } : null,
      /** What happened meanwhile, while it is frozen and in the first week back. Otherwise these fields are not there. */
      ...absenceView(published, next),
      load: { ...pick(load, 'total', 'cap', 'ratio', 'adminRate'), parts: spans(load.parts) } },
    /** What others see of a listed company only, for ours: see `shares.ts` for the products whose parts are in tenths here. */
    about: { mainCity: mainCityOf(c), ...sharesOf(c, months, true), rough: roughFor(c, months), /** The same for the month before: `was` and `marketShareBefore`. */ roughBefore: roughBeforeFor(c, months) },
    /** Settings that change when the order in `order` is carried out, in that order: where two name the same value, the later one counts. Every setting elsewhere in this view has the value in force. */
    waiting: settings.map((x) => ({ order: x.order, week: x.week, name: x.name, key: x.key, of: x.of, values: x.values })),
    notices: worded(c.exceptions.map((e) => pick(e, 'level', 'role', 'text', 'note', 'amount', 'perWeek', 'facilityId', 'product', 'listing'))),
    money: moneyView(c),
    quickStart: quickStartView(asPublished),
    facilities: c.facilities.map((f) => facilityView(c, f, known.get(f.id))),
    usedMachines: E.usedOffers(c).map(usedView),
    products: productsView(c, months),
    buying: buyingView(c), research: researchView(c), licences: licencesView(c), researchSale: researchSaleView(c),
    stock: stockView(c),
    execs: execsView(c),
    land: landView(c, asPublished),
    freight: freightView(c),
    funding: fundingView(c, !!published.frozen, next),
    founder: { wealth: wealthView(c), investing: investingView(c), skills: skillsView(c), closing: closingView(c), /** How many companies were closed before this one. */ closed: E.founderOf(c).resets.length, paidIn: num(c.personal.invested), takenOut: num(c.personal.dividends) },
  };
}
