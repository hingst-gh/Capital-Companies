/**
 * What a player sees of their own company and of themselves: all that the sandbox shows, less what the engine already knows and the
 * player does not. That is mainly dice thrown when an order is carried out and shown weeks later. Left out here on purpose:
 *   - the grade and deposit of a survey that has not ended, and of a search for a new deposit under a mine;
 *   - with waiting orders staged, the ground under a building that is only ordered: the grade is rolled as it goes up, so a player
 *     could otherwise order, look, cancel and try elsewhere;
 *   - the generator itself (`rng`), and the grade the next monthly rating will move towards.
 */
import { K } from '../../data/constants.ts';
import { FEATURE_IDS } from '../../data/features.ts';
import { D, F } from '../../data/finance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { tunedRecipes } from '../../data/balance.ts';
import { isStore, merchOf } from '../../data/retail.ts';
import * as E from '../../engine/index.ts';
import type { BuyLimit, Facility, GameState, InputOffer, Terminal } from '../../engine/index.ts';
import { byCity, byProduct, num, pick } from './plain.ts';
import { ratingOf, refTo } from './public.ts';
import { allowed } from './rules.ts';
import type { Period } from './rules.ts';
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
/** An offer as a buyer reads it: who, from where, at what price and quality. */
const offerView = (c: GameState, id: ProductId, limits: BuyLimit) => (o: InputOffer) => {
  const seller = o.seller !== undefined ? E.companyById(E.worldOf(c), o.seller) : undefined;
  // The import desk has no end of stock, which is no number to send.
  const left = o.kind === 'exchange' || (seller && allowed('offerStock', E.isPublic(seller))) ? num(o.left) : null;
  return { ...pick(o, 'kind', 'city', 'unit', 'freight', 'quality'), seller: seller ? refTo(seller) : null, left, inReach: E.offerPasses(id, o, limits) };
};
const offersFor = (c: GameState, id: ProductId, city: number, limits: BuyLimit) => E.inputOffers(c, id, city).map(offerView(c, id, limits));

/** What is known of the ground under a building, or of its site. */
function groundView(f: Facility) {
  const crop = E.isCrop(f.recipe), digs = E.isExtraction(f.recipe) && f.reserve !== undefined;
  return {
    found: num(f.site), now: num(E.siteGrade(f)), soil: crop ? num(E.soilOf(f)) : null,
    deposit: digs ? { left: num(E.reserveLeft(f)), weeks: num(E.reserveWeeks(f)), grade: num(E.depositGrade(f)), renewable: E.isRenewable(f.recipe) } : null,
  };
}
function machinesView(c: GameState, f: Facility) {
  if (!E.usesMachines(f.recipe)) return null;
  const oem = RECIPES[f.recipe].maintenanceOemId, quote = E.machineQuote(c, f);
  return {
    product: oem, count: num(E.machineCount(f)), working: num(E.workingMachines(f)), normal: num(E.normalMachines(f.recipe, f.level) * E.countOf(f)), room: num(E.machineRoom(f)),
    hours: num(E.machineHoursCap(f)), quality: num(f.machineQ ?? K.marketQuality), replaceBelow: num(E.replaceBelowOf(f)), unitsEach: num(E.unitsPerMachine(f.recipe, f.level)), resale: num(E.machineResaleValue(c, f)),
    groups: (f.machines ?? []).map((m) => ({ ...pick(m, 'n', 'q'), tradeIn: num(E.tradeInValue(c, f, m.q)) })),
    quote: quote && pick(quote, 'cost', 'quality'), offers: offersFor(c, oem, f.city ?? 0, E.machineLimits(f)),
  };
}
function siteResults(c: GameState, f: Facility) {
  const end = lastMonthEnd(c);
  return perPeriod((period) => {
    const n = TICKS[period], r = end >= n ? E.siteResult(c, f, end - n, end) : E.siteResult(c, f, 0, c.tick);
    return pick(r, 'output', 'materials', 'wages', 'maintenance', 'depreciation', 'propertyTax', 'rent', 'directCost', 'contribution', 'margin', 'returnOnBook', 'ticks');
  });
}
/** What can be done to a building costs, and what selling it pays: the shell at a discount, its machines and its land, less a survey that was saved. Null for what cannot be done to it at all. */
function costsView(c: GameState, f: Facility) {
  const v = E.marketValue(c, f), has = new Set((f.features ?? []).filter((x) => !x.leaving).map((x) => x.id));
  return {
    upgrade: num(E.upgradeCost(c, f) + E.upgradeLandCost(c, f)), automate: E.automationOf(f) < K.automationMaxLevel ? num(E.automationCost(f.recipe, f.level)) : null,
    features: Object.fromEntries(FEATURE_IDS.filter((id) => E.featureFits(f.recipe, id) && !has.has(id)).map((id) => [id, num(E.featureCost(c, f, id))])),
    search: E.isExtraction(f.recipe) && !E.isRenewable(f.recipe) ? num(E.prospectCost(f)) : null,
    sale: num(Math.max(0, Math.round(v.shell * K.divestRecovery) + v.machines - E.searchOwed(c, f)) + E.saleProceeds(v.land)),
  };
}
function facilityView(c: GameState, f: Facility, /** The same building in the published week; undefined for one that is only ordered. */ was: Facility | undefined) {
  const crop = E.isCrop(f.recipe) ? E.cropInGround(f) : null, value = E.marketValue(c, f);
  return {
    ...pick(f, 'id', 'recipe', 'level', 'stance', 'paused', 'buildTicksLeft', 'book', 'accumDep', 'machineWant', 'replaceNow', 'machineMinQ', 'machineMaxPrice', 'saasPct', 'saasLive', 'aiLive', 'compLive',
      'maintFloor', 'useOptional', 'lastUtil', 'lastQuality', 'lastNote', 'laborValue', 'soilFloor', 'chemCap', 'winterFallow', 'resting', 'autoProspect', 'peaking'),
    city: f.city ?? 0, count: E.countOf(f), staffPct: num(E.staffPctOf(f)), automation: num(E.automationOf(f)), normalCrew: num(E.crewOf(f)), employees: num(E.headcount(f)), hours: num(E.weeklyHours(f)), wages: num(E.weeklyWages(f)),
    upgrades: (f.features ?? []).map((x) => pick(x, 'id', 'ticksLeft', 'leaving')), upgradeSlots: num(E.featureSlots(f.level)),
    // Everything that follows from the roll of the dice stands together, so that it is there or not as a whole.
    ground: was ? { ...groundView(was), capacity: num(E.capacityOf(f, c.tick + 1)) } : null,
    crop: crop && { ...pick(crop, 'qty', 'cost'), weeksToHarvest: num(E.weeksToHarvest(f)) },
    // A search under way: when it ends, never what it will find.
    search: f.prospect ? { weeksLeft: f.prospect.ticksLeft } : null,
    peaker: f.peaker ? pick(f.peaker, 'on', 'minPrice') : null,
    machines: machinesView(c, f),
    value: pick(value, 'shell', 'machines', 'land', 'total'), land: f.land ? pick(f.land, 'district', 'owned', 'cost', 'rented', 'rent') : null,
    costs: costsView(c, f), results: siteResults(c, f),
  };
}

// --- goods ----------------------------------------------------------------------------------
function productsView(c: GameState) {
  const mine = new Set<ProductId>(c.facilities.flatMap((f) => [f.recipe, ...(isStore(f.recipe) ? merchOf(f.recipe) : [])]));
  for (const part of [c.inv, c.wip, c.flows, c.salesLog, c.brand]) for (const id of Object.keys(part ?? {}) as ProductId[]) mine.add(id);
  const view = (id: ProductId) => {
    const h = c.inv[id], wip = c.wip?.[id], fl = c.flows[id], p = E.policyOf(c, id), q = h?.quality ?? K.marketQuality;
    const made = c.facilities.filter((f) => f.recipe === id), city = made[0]?.city ?? 0;
    return {
      stock: h ? pick(h, 'qty', 'cost', 'quality') : null, stockByCity: (c.invAt?.[id] ?? []).map(num), inWork: wip ? pick(wip, 'qty', 'cost', 'quality') : null,
      lastWeek: fl ? pick(fl, 'produced', 'sold', 'bought', 'imported', 'revenue', 'avgPrice', 'direct', 'freightIn', 'gov', 'retail', 'retailRevenue') : null, soldDirect: num(c.lastLocal?.[`d:${id}`] ?? 0),
      /** Today's prices for the quality in stock: to companies, by city for what sells where it is made, on our shelves and straight to homes. */
      price: num(E.sellUnitPrice(c, id, q)), priceByCity: RECIPES[id].storable ? null : Object.fromEntries([...new Set(made.map((f) => f.city ?? 0))].sort((a, b) => a - b).map((at) => [at, num(E.sellUnitPriceIn(c, id, q, at))])),
      shelfPrice: num(E.shelfUnitPrice(c, id)), directPrice: num(E.directUnitPrice(c, id, q, city)), shipsHome: E.shipsHome(c, id), bid: num(E.buyUnitPrice(c, id)),
      settings: {
        ...pick(p, 'sell', 'askOffset', 'pendingAskOffset', 'allowImport', 'askPrice', 'pendingAskPrice', 'stockWeeks', 'shelfMarkup', 'shelfPrice', 'direct', 'directMarkup', 'adBudget'),
        cityOffset: byCity(p.cityOffset), pendingCityOffset: byCity(p.pendingCityOffset), pendingRetail: p.pendingRetail ? pick(p.pendingRetail, 'shelfMarkup', 'shelfPrice', 'direct', 'directMarkup') : null,
      },
      sales: (c.salesLog?.[id] ?? []).map((w) => pick(w, 'tick', 'offset', 'price', 'market', 'made', 'sold', 'cost')),
      marketing: { remembered: num(c.brand?.[id] ?? 0), lift: num(E.brandLiftOf(c, id)) },
    };
  };
  return Object.fromEntries(ALL_PRODUCT_IDS.filter((id) => mine.has(id)).map((id) => [id, view(id)]));
}
/** For each kind of building: the inputs it buys, the limits set and what is on offer today, delivered to where we need it. */
function buyingView(c: GameState) {
  const kinds = new Set(c.facilities.map((f) => f.recipe)), T = tunedRecipes(), parts = E.parParts(c, c.tick + 1), needs = E.weeklyNeeds(c, c.tick + 1);
  return ALL_PRODUCT_IDS.filter((id) => kinds.has(id)).map((id) => {
    const city = E.mainCity(c, id), weeks = E.parWeeksOf(c, id), inputs: ProductId[] = [...T[id].inputs.map((x) => x.productId), ...(isStore(id) ? merchOf(id) : [])];
    return {
      building: id, parWeeks: weeks, deliveredTo: city,
      inputs: [...new Set(inputs)].map((input) => {
        const limits = E.buyLimitOf(c, id, input);
        return { product: input, ...pick(limits, 'maxPrice', 'minQ'), need: num(Math.round((parts.get(input)?.get(id) ?? 0) / Math.max(1, weeks))), needOfAll: num(needs.get(input) ?? 0), offers: offersFor(c, input, city, limits) };
      }),
    };
  });
}

// --- land and freight -----------------------------------------------------------------------
function landView(c: GameState) {
  const v = E.landView(c, 0); // the city only chooses the district prices, which everybody sees
  return {
    ...pick(v, 'units', 'cities', 'worth', 'weekly', 'idleUnits', 'idleWeeksLeft'),
    holdings: v.holdings.map((r) => ({
      ...pick(r, 'city', 'cityName', 'district', 'districtName', 'units', 'bought', 'rented', 'worth', 'rent', 'tax', 'weekly', 'weeksLeft', 'ask'),
      use: pick(r.use, 'kind', 'id', 'name', 'building'), find: r.find ? pick(r.find, 'product', 'name', 'grade') : null,
    })),
    found: v.found.map((r) => pick(r, 'id', 'product', 'name', 'city', 'cityName', 'grade', 'deposit', 'units', 'claimCost', 'claimRent')),
    /** What the land of each find on the public list would cost us. The finds themselves are in the part everybody sees. */
    listed: v.listed.map((r) => pick(r, 'id', 'units', 'claimCost', 'claimRent')),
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
    ...pick(v, 'load', 'cap', 'ratio', 'learning', 'fullAt', 'weeksHeld', 'weeksNeeded', 'heldAt', 'bonusNow', 'startLevel'), adminRate: num(E.complexity(c).adminRate),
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
function fundingView(c: GameState) {
  const v = E.fundingView(c), step = (x: typeof v.up) => x && pick(x, 'gradeName', 'score');
  return {
    ...pick(v, 'gradeName', 'provisional', 'score', 'ratedScore', 'rate', 'baseRate', 'spread', 'unused', 'limit', 'debt', 'debtCap', 'room', 'allDebt', 'sizeCap'),
    borrowed: v.borrowed.map((b) => ({ ...pick(b, 'kind', 'id', 'issued', 'term', 'owed', 'rate', 'weeksLeft', 'capped'), next: b.next && pick(b.next, 'amount', 'principal', 'weeks') })),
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
/** What closing the company today would come to, with nothing given up and an even spread unless a preview asks for something else. */
export function closingView(c: GameState, give?: number, weights?: Partial<E.Spans>) {
  const v = E.resetView(c, give, weights);
  return {
    ...pick(v, 'assets', 'land', 'stock', 'cash', 'debts', 'shortfall', 'proceeds', 'given', 'tax', 'payout', 'growth', 'eligible', 'weeksAtCap', 'points', 'heldBonds', 'bonds', 'bondsPaid', 'outside', 'founderPart', 'grantBack', 'securities', 'taxed',
      'buildingsAt', 'stockAt', 'part', 'allowance', 'taxedBefore', 'taxFree', 'weeksNeeded', 'weeksShort', 'pointsWhenReady', 'giveLift', 'nextInjection', 'ownCashAfter', 'investments'),
    owed: pick(v.owed, 'creditLine', 'takeoverLoan', 'absenceLoan', 'bonds', 'bondCount', 'taxesAndInterest'), gained: spans(v.gained), gainedWhenReady: spans(v.gainedWhenReady),
    entry: entryView(v.entry), rest: { workforce: restView(v.rest.workforce), footprint: restView(v.rest.footprint), vertical: restView(v.rest.vertical) },
  };
}

/** What happened to the company while its player was away, or null: served while it stands still and in the first week after they are back. Money in cents, rates yearly. */
function absenceView(c: GameState, /** The week it runs in next, or would if its player rejoined now. */ next: number) {
  const a = c.absence, loan = c.absenceLoan, owed = -c.ledger.absenceLoan;
  if (!a) return null;
  const sum = (xs: readonly { amount?: number; proceeds?: number }[]) => num(xs.reduce((n, x) => n + (x.amount ?? x.proceeds ?? 0), 0));
  const sold = (xs: E.SoldHolding[] = []) => ({ total: sum(xs), items: xs.map((x) => pick(x, 'kind', 'companyId', 'name', 'units', 'price', 'proceeds')) });
  const terms = loan && (c.frozen ? { rate: loan.rate, graceLeft: K.absenceGraceTicks, ticksLeft: K.absenceLoanTicks } : loan);
  return {
    frozenSinceWeek: num(a.since + 1),
    /** The week the company runs in again, or did. While it stands still and its player has not rejoined: if they do so now. */
    resumesInWeek: num(a.back === undefined ? next : a.back + 1),
    findsReleased: num(a.finds),
    debtsReplaced: { total: sum(a.replaced), items: a.replaced.map((d) => pick(d, 'kind', 'amount', 'rate')) },
    /** What the founder's own cash paid of these debts at the freeze, and the entry tax it paid on top, if any. The loan covers the rest. */
    paidFromPersonal: num(a.personal?.toDebts ?? 0), ...(a.personal?.entryTax ? { entryTaxPaid: num(a.personal.entryTax) } : {}),
    /** What its freight lanes and its ports and airfields cost beyond the company's cash, and its taxes. */
    paidWhileAway: { total: num(a.paid.lanes + a.paid.terminals + a.paid.tax), ...pick(a.paid, 'lanes', 'terminals', 'tax') },
    /** What the government bought of the founder and of the company. `units` are thousandths of a share, or cents of a bond's face. */
    holdingsSold: { personal: sold(a.sold?.personal), company: sold(a.sold?.company) },
    /** `firstPaymentWeek` goes by `resumesInWeek`. `weeklyPayment` is that first payment, with the interest of the weeks before it in the loan; later ones are a little less. */
    govLoan: terms ? { balance: num(owed), rate: num(terms.rate), firstPaymentWeek: num((c.frozen ? next : c.tick + 1) + terms.graceLeft), weeklyPayment: num(E.loanAhead(owed, terms).first) } : null,
  };
}

/**
 * A player's own company and purse. `c` may be the copy that `stagedView` gives, with the waiting orders carried out; `published` is then
 * the company as it stands in the published week, which tells what the player already knows.
 */
export function meView(company: GameState, published: GameState = company, rejoining: { resumesAt: string | null } | null = null, /** For a company that stands still: the week it runs in next. */ next = published.tick + 1) {
  if (company.ai || published.ai) throw new Error('Only a person has a view of their own');
  // The engine's reading functions may fill in settings that are missing. They do it on a copy.
  const c = E.cloneWorld(company), known = new Map(published.facilities.map((f) => [f.id, f]));
  const load = E.complexity(c);
  return {
    company: { id: E.keyOf(c), name: E.nameOf(c), rating: ratingOf(c),
      /** The company stands still because its player was away, until they rejoin (`POST /rejoin`). */
      frozen: !!published.frozen,
      /** They have rejoined: when it goes on, if that is known. */
      rejoining: published.frozen && rejoining ? { resumesAt: rejoining.resumesAt } : null,
      /** What happened meanwhile, while it is frozen and in the first week back. Otherwise these fields are not there. */
      ...absenceView(published, next),
      load: { ...pick(load, 'total', 'cap', 'ratio', 'adminRate'), parts: spans(load.parts) } },
    notices: c.exceptions.map((e) => pick(e, 'level', 'role', 'text', 'note', 'amount', 'perWeek', 'facilityId', 'product')),
    money: moneyView(c),
    quickStart: quickStartView(E.cloneWorld(published)),
    facilities: c.facilities.map((f) => facilityView(c, f, known.get(f.id))),
    products: productsView(c),
    buying: buyingView(c),
    land: landView(c),
    freight: freightView(c),
    funding: fundingView(c),
    founder: { wealth: wealthView(c), investing: investingView(c), skills: skillsView(c), closing: closingView(c), paidIn: num(c.personal.invested), takenOut: num(c.personal.dividends) },
  };
}
