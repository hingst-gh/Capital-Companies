/** What everybody in a world sees, whoever asks. It can be worked out once for each week, and once more after each trade in shares or bonds. */
import { K } from '../../data/constants.ts';
import { BBB, GRADE_NAMES } from '../../data/finance.ts';
import { HOUSEHOLD_CLASSES, isConsumerProduct } from '../../data/households.ts';
import { DISTRICT_IDS, LAND } from '../../data/land.ts';
import { ALL_PRODUCT_IDS } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { isStore, merchOf } from '../../data/retail.ts';
import { TRANSPORT } from '../../data/transport.ts';
import type { LaneMode, TerminalKind } from '../../data/transport.ts';
import { rowIdOf } from '../../db/worldRows.ts';
import * as E from '../../engine/index.ts';
import type { GameState, World } from '../../engine/index.ts';
import { byProduct, num, numbers, pick } from './plain.ts';
import { allowed, STATEMENT_QUARTERS } from './rules.ts';
import { closedQuarters, fullStatement, statementWithoutCash } from './statements.ts';

/** The engine's reading functions take a company; for what all share it does not matter which. The world is read through its first. */
const host = (w: World): GameState => E.companiesOf(w)[0];
/** A company as others refer to it. */
export const refTo = (c: GameState) => ({ id: rowIdOf(c), name: E.nameOf(c) });
const refByKey = (w: World, key: string) => { const c = E.companyByKey(w, key); return c ? refTo(c) : null; };
export const ratingOf = (c: GameState) => ({ grade: GRADE_NAMES[c.credit?.grade ?? BBB], provisional: c.credit?.provisional ?? true });

// --- companies ------------------------------------------------------------------------------
/** What a company's finished buildings put on sale. A store sells the goods on its shelves. What it makes only for itself, and what is still being built, is its own business. */
function productsOf(c: GameState): ProductId[] {
  const sold = new Set<ProductId>();
  for (const f of c.facilities) if (f.buildTicksLeft === 0) { if (isStore(f.recipe)) for (const id of merchOf(f.recipe)) sold.add(id); else if (c.policy[f.recipe]?.sell) sold.add(f.recipe); }
  return ALL_PRODUCT_IDS.filter((id) => sold.has(id));
}
/** A company as everybody sees it. `rules.ts` says which parts are given. */
export function companyView(c: GameState) {
  const listed = E.isPublic(c), show = <T>(rule: Parameters<typeof allowed>[0], get: () => T): T | null => (allowed(rule, listed) ? get() : null);
  return {
    id: rowIdOf(c), listed,
    name: show('name', () => E.nameOf(c)),
    kind: show('kind', () => (c.ai ? 'computer' : 'human')),
    products: show('products', () => productsOf(c)),
    cities: show('cities', () => [...new Set(c.facilities.filter((f) => f.buildTicksLeft === 0).map((f) => f.city ?? 0))].sort((a, b) => a - b)),
    rating: show('rating', () => ratingOf(c)),
    statements: show('statements', () => closedQuarters(c, STATEMENT_QUARTERS).map((st) => (allowed('statementCash', listed) ? fullStatement(st) : statementWithoutCash(st)))),
  };
}

// --- markets --------------------------------------------------------------------------------
/** Weeks until a computer-run company starts to make what none makes yet; null when one does, or before anyone has sold it. */
function rivalIn(w: World, id: ProductId): { made: boolean; weeks: number | null } {
  const made = E.computersOf(w).some((c) => c.facilities.some((f) => f.recipe === id)), first = w.firstSale?.[id];
  return { made, weeks: made || first === undefined || !E.hasComputers(w) ? null : Math.max(0, K.aiEntryDelayTicks - (w.tick - first)) };
}
export function marketView(w: World) {
  const s = host(w), sellers = E.companiesOf(w);
  return {
    phase: E.macroPhase(w.tick + 1), baseRate: K.baseRate,
    /** What a search for each mineral turns up on average today, in every city alike: size against a usual deposit, and grade. */
    finds: Object.fromEntries(E.ORES.map((id) => [id, { size: num(E.averageFind(s, id)), grade: num(E.averageGrade(s, id)) }])),
    products: Object.fromEntries(ALL_PRODUCT_IDS.map((id) => [id, {
      price: num(E.priceOf(s, id)), history: (w.market.history[id] ?? []).map(num), cityPrices: w.market.cityPrice?.[id]?.map(num) ?? null,
      /** A week, over all cities, in milli-units: what is bought, what companies use as an input. */
      volume: num(E.sellDepth(s, id)), businessNeed: num(w.realmNeeds?.[id] ?? 0),
      shelfPrice: isConsumerProduct(id) ? num(E.shelfGoing(s, id)) : null, adLift: num(w.adLift?.[id] ?? 0),
      computerMakers: rivalIn(w, id),
      sellers: isConsumerProduct(id) ? sellers.filter((c) => (c.flows[id]?.sold ?? 0) > 0 && allowed('householdPrice', E.isPublic(c))).map((c) => ({ ...refTo(c), price: num(c.flows[id]!.avgPrice) })) : [],
    }])),
  };
}

// --- cities ---------------------------------------------------------------------------------
const OWNERS = new Set(HOUSEHOLD_CLASSES.filter((c) => c.source === 'profits').map((c) => c.id));
const TERMINAL_KINDS: TerminalKind[] = ['port', 'airport'];
/** Last week's handling at a city's ports or airfields against their room. Companies' own come first, the city's take the rest. */
function terminalUse(s: GameState, kind: TerminalKind, city: number) {
  const key = E.terminalKey(kind, city), companyRoom = E.companyTerminalRoom(s, kind, city), cityRoom = E.publicTerminalRoom(s, kind, city);
  const moved = Math.min(companyRoom + cityRoom, (s.haul?.lastTermPaid?.[key] ?? 0) / (s.haul?.index || 1)), company = Math.min(moved, companyRoom);
  return { companyRoom: num(companyRoom), cityRoom: num(cityRoom), companyUsed: num(company), cityUsed: num(moved - company), wanted: num(s.haul?.lastTermWant?.[key] ?? 0) };
}
/** Land prices as on the land screen, but not read through it: that one goes over a company's own land too. `full` is the part in use. */
const districtsOf = (s: GameState, city: number) => DISTRICT_IDS.flatMap((id) => {
  const d = E.districtOf(s, city, id), price = d ? E.landPrice(s, city, id) : 0;
  return d ? [{ id, name: E.DISTRICT_NAMES[id], price: num(price), rentYear: num(Math.round(price * LAND.rentYield)), full: num(LAND.cityUse + d.used / E.effectiveArea(s, city, id)), shoppers: num(LAND.districts[id].traffic) }] : [];
});
export function citiesView(w: World) {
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
      /** What the buildings of all companies here can make a week. */
      capacity: byProduct(w.realmSites, (at) => num(at[c.id] ?? 0)),
      districts: districtsOf(s, c.id),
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
      city: p.city, district: p.district, units: num(p.owned), worth: num(Math.round(p.owned * E.landPrice(s, p.city, p.district))), ask: num(p.ask), product: p.find?.recipe ?? null, grade: num(p.find?.grade), deposit: depositOf(p.find),
      weeksLeft: LAND.useIt ? Math.max(0, p.since + LAND.idleWeeks - w.tick) : null,
    })),
  };
}

// --- freight --------------------------------------------------------------------------------
export function freightView(w: World) {
  const s = host(w), book = w.haul, cities = w.cities ?? [];
  const link = (mode: LaneMode, a: number, b: number) => { const q = E.laneQuote(s, mode, a, b); return q.error ? { refusal: q.error } : pick(q, 'cost', 'capacity', 'traffic', 'room', 'priceRatio'); };
  return {
    index: num(book?.index ?? 1), publicPrice: num(E.publicRate()),
    lastWeek: book?.last ? pick(book.last, 'paid', 'carriers', 'lanes', 'terminals', 'public', 'cityTerminals') : null,
    routes: cities.flatMap((x) => cities.filter((y) => y.id > x.id).map((y) => ({
      a: x.id, b: y.id, km: num(E.laneQuote(s, 'air', x.id, y.id).km), traffic: num(book?.lastPair?.[E.pairKey(x.id, y.id)]?.[0] ?? 0), sea: link('sea', x.id, y.id), air: link('air', x.id, y.id),
    }))),
    /** What a lane earned is its owner's business. */
    lanes: (book?.lanes ?? []).map((l) => ({ ...pick(l, 'id', 'mode', 'a', 'b', 'level'), owner: refByKey(w, l.owner), room: num(l.level * TRANSPORT.lanes[l.mode].capacityCents) })),
  };
}

// --- shares and bonds --------------------------------------------------------------------------
/** The boards, without who holds what. What investors hold of a bond is what can be bought. Shares are counted in thousandths. New bonds a company has on offer are its own business until they are sold. */
export function securitiesView(w: World) {
  const s = host(w);
  return {
    shares: E.shareBoard(s).map((v) => ({ company: refByKey(w, v.key), rating: v.gradeName, price: num(Math.round(v.mid)), ...pick(v, 'shares', 'worthless', 'yearChange', 'dividendYield') })),
    bonds: E.bondBoard(s).map((b) => ({ id: b.id, issuer: refByKey(w, b.issuer), rating: b.gradeName, coupon: num(b.couponBp / 10000), yield: num(b.yieldBp / 10000), weeksLeft: b.weeksLeft, price: num(Math.round(b.price * 100)), onOffer: num(b.pool) })),
  };
}

export function publicView(world: World) {
  // The engine's reading functions may fill in settings that are missing. They do it on a copy.
  const w = E.worldOf(E.cloneWorld(host(world)));
  return { market: marketView(w), cities: citiesView(w), companies: E.companiesOf(w).map(companyView), land: landListView(w), freight: freightView(w), securities: securitiesView(w) };
}
