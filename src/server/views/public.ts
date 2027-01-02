/** What everybody in a world sees, whoever asks. It can be worked out once for each week, and once more after each trade in shares or bonds. */
import { K } from '../../data/constants.ts';
import { BBB, GRADE_NAMES } from '../../data/finance.ts';
import { HOUSEHOLD_CLASSES, isConsumerProduct } from '../../data/households.ts';
import { DISTRICT_IDS, LAND } from '../../data/land.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { isStore, merchOf } from '../../data/retail.ts';
import { TRANSPORT } from '../../data/transport.ts';
import type { LaneMode, TerminalKind } from '../../data/transport.ts';
import * as E from '../../engine/index.ts';
import type { GameState, World } from '../../engine/index.ts';
import { isUnplayed } from './played.ts';
import type { Played } from './played.ts';
import { byProduct, num, numbers, pick, shown } from './plain.ts';
import { allowed, OTHER_BOOKS, statementsShown, summaryShown } from './rules.ts';
import type { Period } from './rules.ts';
import { capacityIn, freightWeek, needIn, needsOf, terminalUse } from './room.ts';
import { booksEnd, monthsOf, sharesOf, soldOf } from './shares.ts';
import type { Months } from './shares.ts';
import { closedMonths, closedStatements, openingLevels, partYear, TICKS, trailingYear } from './statements.ts';

/** The engine's reading functions take a company; for what all share it does not matter which. The world is read through its first. */
const host = (w: World): GameState => E.companiesOf(w)[0];
/** A company as others refer to it. */
export const refTo = (c: GameState) => ({ id: E.keyOf(c), name: E.nameOf(c) });
const refById = (w: World, key: string) => { const c = E.companyById(w, key); return c ? refTo(c) : null; };
export const ratingOf = (c: GameState) => ({ grade: GRADE_NAMES[c.credit?.grade ?? BBB], provisional: c.credit?.provisional ?? true });

// --- companies ------------------------------------------------------------------------------
/** What a company's finished buildings put on sale. A store sells the goods on its shelves. What it makes only for itself, and what is still being built, is its own business. */
function productsOf(c: GameState): ProductId[] {
  const sold = new Set<ProductId>();
  for (const f of c.facilities) if (f.buildTicksLeft === 0) { if (isStore(f.recipe)) for (const id of merchOf(f.recipe)) sold.add(id); else if (c.policy[f.recipe]?.sell) sold.add(f.recipe); }
  return ALL_PRODUCT_IDS.filter((id) => sold.has(id) && !isLab(id));
}
/** What most of its finished buildings have in common; the lowest wins a tie. Null before the first is finished. */
function mostOf<T extends string | number>(c: GameState, of: (f: GameState['facilities'][number]) => T): T | null {
  const size = new Map<T, number>();
  for (const f of c.facilities) if (f.buildTicksLeft === 0) size.set(of(f), (size.get(of(f)) ?? 0) + E.countOf(f) * f.level);
  return [...size].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}
/** Whether it has bonds on offer or outstanding. */
const hasBonds = (c: GameState): boolean => { const book = E.worldOf(c).capital, key = E.keyOf(c); return !!book && (book.bonds.some((b) => b.issuer === key) || (book.offers ?? []).some((o) => o.issuer === key)); };
/** The city most of its finished buildings are in. */
export const mainCityOf = (c: GameState): number | null => mostOf(c, (f) => f.city ?? 0);
/** A company's main figures. Its shares and their price are today's, as on the board; all else is as of a closed month. */
function summaryOf(c: GameState) {
  const end = booksEnd(c), key = E.keyOf(c), v = E.isPublic(c) ? E.shareView(c, key) : null, x = E.listingOf(c);
  const year = (to: number) => {
    const f = trailingYear(c, to), grade = c.credit?.history.find((h) => h.tick === to)?.grade;
    return f && { ...f, rating: grade === undefined ? null : GRADE_NAMES[grade], price: num(x?.history.find((h) => h.tick === to)?.mid) };
  };
  return { sharesNow: num(v?.shares), priceNow: v ? num(Math.round(v.mid)) : null, worthless: v?.worthless ?? null, current: year(end), prior: year(end - TICKS.month), /** The balance it began with, while `prior` has to wait for a second month. */ opening: openingLevels(c, end), months: closedMonths(c, end, OTHER_BOOKS.summaryMonths) };
}
/** A company as everybody sees it. `rules.ts` says which parts are given. */
export function companyView(c: GameState, months: Months = monthsOf(E.worldOf(c))) {
  const listed = E.isPublic(c), show = <T>(rule: Parameters<typeof allowed>[0], get: () => T): T | null => (allowed(rule, listed) ? get() : null);
  const shares = show('marketShare', () => sharesOf(c, months));
  return {
    id: E.keyOf(c), listed,
    name: show('name', () => E.nameOf(c)),
    kind: show('kind', () => c.kind),
    products: show('products', () => productsOf(c)),
    cities: show('cities', () => [...new Set(c.facilities.filter((f) => f.buildTicksLeft === 0).map((f) => f.city ?? 0))].sort((a, b) => a - b)),
    rating: show('rating', () => ratingOf(c)) ?? (hasBonds(c) ? show('ratingWithBonds', () => ratingOf(c)) : null),
    industry: show('industry', () => mostOf(c, (f) => RECIPES[f.recipe].domain)),
    mainCity: show('mainCity', () => mainCityOf(c)),
    ageWeeks: show('age', () => num(E.weeksOnBooks(c) + E.restWeeks(c))),
    /** By the money taken in the last closed month, and in the one before; then by units. */
    marketShare: shares?.marketShare ?? null, marketShareBefore: shares?.marketShareBefore ?? null, unitShare: shares?.unitShare ?? null,
    summary: summaryShown(listed) ? summaryOf(c) : null,
  };
}
/**
 * The closed statements of one company, for when a player opens them: they are not part of `playerView`. `asker` is the player's own
 * company. Gives a reason instead for a private company, the asker's own among them: a player's own statements are in their own part.
 */
export function companyStatements(w: World, asker: GameState, companyId: string) {
  if (asker.ai || !E.companiesOf(w).includes(asker)) throw new Error('Only a person in this world can ask for statements');
  const c = E.companyById(w, companyId);
  if (!c) return { refusal: 'There is no such company', code: 'no_such_company' as const };
  if (!statementsShown(E.isPublic(c))) return { refusal: 'A private company does not publish its statements', code: 'statements_private' as const };
  const end = booksEnd(c), statements: Partial<Record<Period, ReturnType<typeof closedStatements>>> = {};
  for (const period of OTHER_BOOKS.periods) statements[period] = closedStatements(c, period, end);
  return { company: refTo(c), toTick: end, statements, soFar: OTHER_BOOKS.periods.includes('year') ? partYear(c, end) : null };
}

export type StatementsRefusal = NonNullable<ReturnType<typeof companyStatements>['code']>;

// --- markets --------------------------------------------------------------------------------
/** The market price in the cheapest and the dearest city, from the prices by city that stand beside it. Null when it is the same in all of them. */
function cityRange(prices: number[] | undefined) {
  const low = prices?.length ? Math.min(...prices) : 0, high = prices?.length ? Math.max(...prices) : 0;
  return low < high ? { low: num(low), high: num(high) } : null;
}
/** Whether a computer-run company makes this today. When one will start to is on no statement, so nobody is told: see `rules.ts`. */
const computersMake = (w: World, id: ProductId): boolean => E.computersOf(w).some((c) => c.facilities.some((f) => f.recipe === id));
export function marketView(w: World, months: Months = monthsOf(w)) {
  const s = host(w), needs = needsOf(w);
  return {
    phase: E.macroPhase(w.tick + 1), baseRate: K.baseRate,
    /** What a search for each mineral turns up on average today, in every city alike: size against a usual deposit, and grade. */
    finds: Object.fromEntries(E.ORES.map((id) => [id, { size: num(E.averageFind(s, id)), grade: num(E.averageGrade(s, id)) }])),
    // Research is no good: it has no price and no market.
    products: Object.fromEntries(ALL_PRODUCT_IDS.filter((id) => !isLab(id)).map((id) => [id, {
      price: num(E.priceOf(s, id)), /** What the price is compared with on the exchange. */ reference: RECIPES[id].referenceUnitPriceCents, history: (w.market.history[id] ?? []).map(num), cityPrices: w.market.cityPrice?.[id]?.map(num) ?? null, cityRange: cityRange(w.market.cityPrice?.[id]),
      /** A week, over all cities, in milli-units: what is bought, what companies use as an input. */
      volume: num(E.sellDepth(s, id)), /** Null where that would tell what one private company uses: see `room.ts`. */ businessNeed: needIn(w, id, needs),
      shelfPrice: isConsumerProduct(id) ? num(E.shelfGoing(s, id)) : null, adLift: num(w.adLift?.[id] ?? 0),
      lastMonth: soldOf(s, w, id, months),
      computerMakers: { made: computersMake(w, id) },
    }])),
  };
}

// --- cities ---------------------------------------------------------------------------------
const OWNERS = new Set(HOUSEHOLD_CLASSES.filter((c) => c.source === 'profits').map((c) => c.id));
const TERMINAL_KINDS: TerminalKind[] = ['port', 'airport'];
/** Land prices as on the land screen, but not read through it: that one goes over a company's own land too. `full` is the part in use, in whole percent: finer steps would show one company's purchase. */
const districtsOf = (s: GameState, city: number) => DISTRICT_IDS.flatMap((id) => {
  const d = E.districtOf(s, city, id), price = d ? E.landPrice(s, city, id) : 0;
  return d ? [{ id, name: E.DISTRICT_NAMES[id], price: num(price), rentYear: num(Math.round(price * LAND.rentYield)), full: shown(LAND.cityUse + d.used / E.effectiveArea(s, city, id), 2), shoppers: num(LAND.districts[id].traffic) }] : [];
});
/** The stores of all companies in a city. Nothing but what a shopper sees: not what pulled a standard down, no weeks before, no setting and no number of buildings. Those of a company that no account plays are left out as it is itself (`inList`). */
const storesIn = (w: World, city: number, played?: Played) => E.storeFronts(w, city).filter((x) => inList(x.company, played)).map((x) => ({
  store: x.store, company: allowed('storeOwner', E.isPublic(x.company)) ? refTo(x.company) : null, standard: x.standard === null ? null : num(Math.round(x.standard)), prestige: num(Math.round(x.prestige)),
}));
export function citiesView(w: World, played?: Played) {
  const s = host(w);
  return (w.cities ?? []).map((c) => {
    const e = w.econ?.[c.id];
    return {
      ...pick(c, 'id', 'name', 'kind', 'climate', 'x', 'y', 'people'), coastal: E.isCoastal(c),
      economy: e ? {
        ...pick(e, 'wage', 'unemployed', 'companyJobs', 'otherJobs', 'governmentJobs', 'basketGap', 'benefit', 'income', 'ownerIncome'),
        owners: num((e.groups ?? []).reduce((a, g) => a + (OWNERS.has(g.cls ?? '') ? g.people : 0), 0)),
        spending: pick(e.spending, 'groceries', 'eatingOut', 'rent', 'utilities', 'transport', 'goods', 'services', 'saved'),
        demand: numbers(e.demand), governmentBought: numbers(e.govBought),
      } : null,
      /** What the buildings of all companies here can make a week. Null where that would tell what one private company has: see `room.ts`. */
      capacity: capacityIn(w, c.id),
      districts: districtsOf(s, c.id),
      stores: storesIn(w, c.id, played),
      terminals: Object.fromEntries(TERMINAL_KINDS.map((kind) => [kind, terminalUse(s, kind, c.id)])),
    };
  });
}

// --- land for all to take --------------------------------------------------------------------
const depositOf = (x: { recipe: ProductId; reserve?: number } | undefined) => (x?.reserve === undefined ? null : num(x.reserve / E.averageReserve(x.recipe, 1)));
/** The public list. Nobody is told whose land is for sale, what they paid for it or who passed on a find. What a find's land costs depends on who asks: that is in their own part. `worth` goes by the price of the district, not by what any one company's land would fetch. */
export function landListView(w: World) {
  const s = host(w);
  return {
    finds: (w.listed ?? []).map((x) => ({ id: x.id, product: x.recipe, city: x.city, grade: num(x.grade), deposit: depositOf(x), weeksLeft: Math.max(0, x.until - w.tick) })),
    offers: E.plotsForSale(E.companiesOf(w)).map(({ plot: p }) => ({
      id: p.offerId!, city: p.city, district: p.district, units: num(p.owned), worth: num(Math.round(p.owned * E.landPrice(s, p.city, p.district))), ask: num(p.ask), product: p.find?.recipe ?? null, grade: num(p.find?.grade), deposit: depositOf(p.find),
      weeksLeft: LAND.useIt ? Math.max(0, p.since + LAND.idleWeeks - w.tick) : null,
    })),
  };
}

// --- freight --------------------------------------------------------------------------------
const laneOwner = (w: World, key: string) => { const c = E.companyById(w, key); return c && allowed('laneOwner', E.isPublic(c)) ? refTo(c) : null; };
export function freightView(w: World) {
  const s = host(w), book = w.haul, cities = w.cities ?? [];
  const link = (mode: LaneMode, a: number, b: number) => { const q = E.laneQuote(s, mode, a, b); return q.error ? { refusal: q.error } : pick(q, 'cost', 'capacity', 'traffic', 'room', 'priceRatio'); };
  return {
    index: num(book?.index ?? 1), publicPrice: num(E.publicRate()),
    lastWeek: freightWeek(w),
    routes: cities.flatMap((x) => cities.filter((y) => y.id > x.id).map((y) => ({
      a: x.id, b: y.id, km: num(E.laneQuote(s, 'air', x.id, y.id).km), traffic: num(book?.lastPair?.[E.pairKey(x.id, y.id)]?.[0] ?? 0), sea: link('sea', x.id, y.id), air: link('air', x.id, y.id),
    }))),
    /** What a lane earned is its owner's business. `owner` is null for a private one: our own lanes are in `me.freight`. */
    lanes: (book?.lanes ?? []).map((l) => ({ ...pick(l, 'id', 'mode', 'a', 'b', 'level'), owner: laneOwner(w, l.owner), room: num(l.level * TRANSPORT.lanes[l.mode].capacityCents) })),
  };
}

// --- shares and bonds --------------------------------------------------------------------------
/** The boards, without who holds what. What investors hold of a bond is what can be bought. Shares are counted in thousandths. New bonds a company has on offer are its own business until they are sold. */
export function securitiesView(w: World) {
  const s = host(w);
  return {
    shares: E.shareBoard(s).map((v) => ({ company: refById(w, v.key), rating: v.gradeName, price: num(Math.round(v.mid)), ...pick(v, 'shares', 'worthless', 'yearChange', 'dividendYield') })),
    bonds: E.bondBoard(s).map((b) => ({ id: b.id, issuer: refById(w, b.issuer), rating: b.gradeName, coupon: num(b.couponBp / 10000), yield: num(b.yieldBp / 10000), weeksLeft: b.weeksLeft, price: num(Math.round(b.price * 100)), onOffer: num(b.pool) })),
  };
}

/**
 * Whether a company is in the list everybody gets. One that no account plays is not, as it is nobody's rival. But while its shares or bonds are on
 * the boards it stays, or what they name and link to would not be there.
 */
const inList = (c: GameState, played?: Played): boolean => !isUnplayed(c, played) || E.isPublic(c) || hasBonds(c);

/** `played`: the companies accounts play. The server always gives it. */
export function publicView(world: World, played?: Played) {
  // The engine's reading functions may fill in settings that are missing. They do it on a copy.
  return E.tryOn(host(world), (c) => shownToAll(E.worldOf(c), played));
}
function shownToAll(w: World, played?: Played) {
  const months = monthsOf(w);
  return { market: marketView(w, months), cities: citiesView(w, played), companies: E.companiesOf(w).filter((c) => inList(c, played)).map((c) => companyView(c, months)), land: landListView(w), freight: freightView(w), securities: securitiesView(w) };
}
