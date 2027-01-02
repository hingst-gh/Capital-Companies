/**
 * What something would do before it is ordered: the engine's own previews, on a copy that is thrown away. Named and described like the orders,
 * with the arguments read by the same function. Every answer is put together from named fields. Never in one: what another company keeps to
 * itself, and how a roll of the dice will come out (the copies they run on do not know: see `dice` in `stagedView`).
 */
import { K } from '../data/constants.ts';
import { EXEC_ROLES } from '../data/executives.ts';
import type { ExecRole } from '../data/executives.ts';
import { DISTRICT_IDS } from '../data/land.ts';
import { ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import { landUnits } from '../data/land.ts';
import { buildingTypeOf } from '../data/shells.ts';
import type { DistrictId } from '../data/cities.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { badChoice, badCents, badCity, badCredit, badNumber, badProduct, badTenure } from '../engine/validate.ts';
import type { ArgsOf } from './orders/args.ts';
import type { Kind } from './orders/handles.ts';
import { argList, carryOut, ORDER_TYPES } from './orders/registry.ts';
import { lifeMark } from '../db/orders.ts';
import type { Arg, Args, OrderType } from './orders/registry.ts';
import { closingView, finishNowView, reserveView, stockWeekView, studyView } from './views/me.ts';
import { num, pick, shown } from './views/plain.ts';
import { needsOf, quoteFor, supplyFor } from './views/room.ts';
import { statementsShown } from './views/rules.ts';
import { booksEnd } from './views/shares.ts';
import { worded } from './words.ts';

type Tenure = 'buy' | 'rent';
type Side = 'buy' | 'sell';
type Check = (x: unknown, c: GameState) => string | null;
export interface PreviewType {
  /** Which world it is read from: with the company's waiting orders carried out, or as published, for what happens at once and so before them. */
  on: 'staged' | 'published';
  args: Arg[];
  run: (c: GameState, ...args: never[]) => unknown;
  /** Checks on single arguments that the engine's preview would take on trust. One that is left out passes. */
  checks?: Readonly<Record<string, Check>>;
  refers?: OrderType['refers'];
  /** The orders that may not be waiting, as on the order it is for. */
  notAfter?: OrderType['notAfter'];
  /** The answer has `life` as well, which the order it is for sends back (`lifeMark`). */
  life?: true;
}
type Run = PreviewType['run'];
type Typed<F extends Run, A extends Arg[]> = PreviewType & { sent?: ArgsOf<F, A>; gives?: ReturnType<F> };
const staged = <F extends Run, const A extends Arg[]>(run: F, ...args: A): Typed<F, A> => ({ on: 'staged', run, args });
const published = <F extends Run, const A extends Arg[]>(run: F, ...args: A): Typed<F, A> => ({ on: 'published', run, args });
const checked = <T extends PreviewType>(checks: Record<string, Check>, type: T): T => ({ ...type, checks });
const about = <T extends PreviewType>(refers: Record<string, Kind>, type: T): T => ({ ...type, refers });

const endsCompany = <T extends PreviewType & { gives?: unknown }>(type: T) => ({ ...type, life: true }) as Omit<T, 'gives' | 'life'> & { life: true; gives?: NonNullable<T['gives']> & { life: string } };

const researching: Check = (x) => badProduct(x) ?? (E.canResearch(x as ProductId) ? null : 'There is nothing to research about it');
const side = badChoice(['buy', 'sell']), level: Check = (x) => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 1000 ? null : 'Enter a whole number of levels'), city: Check = (x, c) => badCity(c, x);
/** What a purchase needs beyond cash, and what there is to cover it. */
const fundsOf = (v: E.Funds) => pick(v, 'cashShort', 'creditAvailable', 'canIssueBond');
/** Money that the engine reckons in parts of a cent, in whole cents. Money goes out of a preview no other way: a test looks for parts of a cent in all of them. */
const cents = (n: number | null | undefined): number | null => num(typeof n === 'number' ? Math.round(n) : n);
const pickCents = <T extends object, K extends { [F in keyof T]-?: T[F] extends number ? F : never }[keyof T]>(from: T, ...keys: K[]): Pick<T, K> => Object.fromEntries(keys.map((k) => [k, cents(from[k] as number)])) as Pick<T, K>;
const terms = (v: E.LandQuote) => pick(v, 'units', 'price', 'cost', 'rent', 'weekly');

/** The company with plenty of cash, so that an order it cannot pay yet can still be tried out. */
const rich = (c: GameState): GameState => { const x = E.trialWorld(c); x.ledger.cash += 1e13; return x; };
/** What admin overhead costs a week: its rate on the payroll, as the sandbox reckons it for a takeover. */
const adminOf = (c: GameState): number | null => num(Math.round(E.complexity(c).adminRate * c.facilities.reduce((a, f) => a + E.weeklyWages(f), 0)));
/** A building open with its whole crew. One without machines hires nobody, so it is given the normal number to be staffed for. */
function staffUp(f: E.Facility): void {
  f.buildTicksLeft = 0; f.laborFill = 1;
  if (f.machines && E.machineCount(f) <= 0) f.machines = [{ n: E.normalMachines(f.recipe, f.level) * E.countOf(f), q: K.marketQuality }];
}
/**
 * The Complexity load before an order, while what it builds is under way, and once that is open. A building has no crew while it is under way, so
 * `after` counts the whole crew, its machines bought, at the staffing the player has set, and that of what else opens by then. Null where the order would be refused for
 * another reason than cash. `limit` is the cap once open: it goes by the shape of the company. `admin` is cents a week, `drag` its rate.
 */
function complexityAfter(c: GameState, order: (x: GameState) => string | null, built: (x: GameState) => E.Facility | undefined) {
  const x = rich(c), now = E.complexity(c);
  if (order(x) !== null) return null;
  const underWay = E.complexity(x), weeks = built(x)?.buildTicksLeft ?? 0;
  for (const f of x.facilities) if (f.buildTicksLeft > 0 && f.buildTicksLeft <= weeks) staffUp(f);
  const open = E.complexity(x);
  return { before: num(now.total), underWay: num(underWay.total), after: num(open.total), limit: num(open.cap), over: open.ratio > 1, dragBefore: num(now.adminRate), dragAfter: num(open.adminRate), adminBefore: adminOf(c), adminAfter: adminOf(x) };
}

// --- buildings and land -------------------------------------------------------------------------
/** The return on a building: none for a lab, which only costs. */
const returnOf = (e: E.Estimate): number | null => (e.lab ? null : num(e.roic));
const estimateOf = (e: E.Estimate) => ({
  ...pick(e, 'machineQ', 'landUnits', 'district', 'tenure', 'demandLimited'), ...pickCents(e, 'capex', 'machines', 'land', 'rent', 'weeklyRevenue', 'materials', 'wages', 'freight', 'afterTax'),
  stock: cents(e.stock), /** While nobody else makes it: the share over the going price it can ask, and the return a year at that. */ early: e.early ? pick(e.early, 'premium', 'roic') : null, runningCosts: cents(e.maintenance + e.depreciation + e.overhead + e.propertyTax),
  roic: returnOf(e),
  /** A lab: what it costs a week, and what a week of its work adds to our own research on the product asked about, as a share of the bar; null when none was named. */ ...(e.lab ? { lab: { cost: cents(e.lab.cost), research: num(e.lab.research) } } : {}),
  /** How many weeks a new one takes to gain its customers; not there for what sells in full at once. */ ...(e.opening ? { opening: pick(e.opening, 'weeks') } : {}),
});
const at = (c: GameState, recipe: ProductId, where: number, site: { district?: DistrictId; tenure?: Tenure; researching?: ProductId }) => E.estimate(c, recipe, 1, 100, true, 0, where, undefined, site);
const firstWeeksOf = (x: E.OpeningCash) => ({ weeks: x.weeks, ...pickCents(x, 'cashLeft', 'credit', 'machines', 'cost', 'short') });
/** The build sheet: what one building would cost and bring in at today's prices with a normal crew, and how the other cities and districts compare. */
function build(c: GameState, recipe: ProductId, city?: number, site: { district?: DistrictId; tenure?: Tenure; plotId?: number; /** For a lab: what it would research. */ researching?: ProductId } & E.Paying = {}) {
  const plot = site.plotId === undefined ? undefined : c.plots?.find((p) => p.id === site.plotId), where = plot?.city ?? city ?? E.bestCityFor(c, recipe);
  const district = plot?.district ?? site.district, tenure = site.tenure ?? E.defaultTenure(), spot = { district, tenure }, e = at(c, recipe, where, { ...spot, researching: site.researching }), brief = E.buildBrief(c, recipe), supply = supplyFor(c, recipe, brief), need = landUnits(recipe, 1), then = E.trialWorld(c);
  const shell = E.shellCost(recipe, 1, c.facilities.length + 1, e.district), refusal = E.build(then, recipe, where, site);
  const payNow = plot ? shell + E.plotShortfall(c, plot, need, tenure) : E.nextBuildCost(c, recipe, where, spot), fits = (at: number): boolean => !!E.districtOf(c, at, e.district);
  return {
    refusal, ...fundsOf(E.payCheck(c, payNow)), city: where, payNow: num(payNow), shell: num(shell), landNow: num(payNow - shell), funds: num(c.ledger.cash + E.creditAvailable(c)), estimate: estimateOf(e), weeks: K.buildTicks,
    /** The company's cash after the build against its machines and its first weeks of inputs and wages; null while it would be refused. */ firstWeeks: refusal === null ? firstWeeksOf(E.openingCash(then, e)) : null,
    complexity: complexityAfter(c, (x) => E.build(x, recipe, where, { ...site, credit: undefined }), (x) => x.facilities.at(-1)),
    /** Quantities a week in milli-units. `room`: the part of what is wanted that today's makers cannot make; below zero they make too much. With `rough` what one private company can make is in quarters of what is wanted, and never more than all of it: see `views/room.ts`. */
    market: { ...pick(brief, 'local', 'tier', 'households'), /** With `roughNeed` what one private company uses is in quarters of what the exchange deals in a week, and every `room` here goes by that. */ ...pick(supply, 'business', 'roughNeed'), ...supply.all },
    cities: brief.cities.map((x, i) => ({ ...pick(x, 'city', 'demand', 'price', 'wage', 'free'), ...supply.cities[i], roic: returnOf(at(c, recipe, x.city, { district: fits(x.city) ? e.district : undefined, tenure })) })),
    districts: DISTRICT_IDS.filter((id) => E.districtOf(c, where, id)).map((id) => ({ id, land: terms(E.quoteLand(c, where, id, need)), roic: returnOf(at(c, recipe, where, { district: id, tenure })) })),
  };
}
/** A building made one level larger, or automated by one more level: the bill, the weeks it is closed for and the load afterwards. */
const works = (order: typeof E.upgrade, cost: (c: GameState, f: E.Facility) => number, weeks: number) => (c: GameState, id: number, opts: E.Paying = {}) => {
  const f = c.facilities.find((x) => x.id === id);
  if (!f) return { refusal: 'No such facility' };
  const due = cost(c, f);
  return { refusal: order(E.trialWorld(c), id, opts), ...fundsOf(E.payCheck(c, due, opts.credit)), cost: num(due), weeks, complexity: complexityAfter(c, (x) => order(x, id), (x) => x.facilities.find((y) => y.id === id)) };
};
const expand = works(E.upgrade, (c, f) => E.upgradeCost(c, f) + E.upgradeLandCost(c, f), K.upgradeTicks);
const automate = works(E.automate, (_, f) => E.automationCost(f.recipe, f.level), K.automationTicks);
/** What a building could make instead, by specialization, and the building type that decides it. */
const switchOptions = (c: GameState, id: number) => {
  const f = c.facilities.find((x) => x.id === id), none: { refusal: string } = { refusal: 'No such facility' };
  if (!f) return none;
  return {
    refusal: null, buildingType: E.productTree().find((t) => t.type === buildingTypeOf(f.recipe))?.name ?? '',
    groups: E.switchOptions(c, id).map((g) => ({ ...pick(g, 'specialization', 'name', 'current'), products: g.products.map((p) => pick(p, 'product', 'name', 'ok', 'reason')) })),
  };
};
/** What changing a building to another product takes by either way, what is lost, and a week at full use: as it runs now, and the present and the new product at prices that last. What it does to the money is asked of the order, with the way chosen. */
const switchPreview = (c: GameState, id: number, product: ProductId) => {
  const v = E.switchPreview(c, id, product);
  if (!v.ok) return { refusal: v.reason };
  return {
    refusal: null, ...pick(v, 'sameSpecialization'), level: pick(v.level, 'from', 'to'), topUp: cents(v.topUp), land: { units: num(v.land.units), ...pickCents(v.land, 'cost', 'rentPerWeek') },
    pay: pickCents(v.pay, 'charge', 'machineSet', 'cashNeeded'), close: { weeks: v.close.weeks, ...pickCents(v.close, 'cashNeeded', 'wagesWhileClosed', 'profitForgone', 'cost') },
    lost: { features: v.lost.features.map((x) => pick(x, 'id', 'name')), notes: [...v.lost.notes] }, before: estimateOf(v.before), like: estimateOf(v.like), after: estimateOf(v.after),
  };
};
/** All products by building type and specialization. The same for every player. */
const productTree = () => E.productTree().map((t) => ({ ...pick(t, 'type', 'name'), specializations: t.specializations.map((x) => ({ ...pick(x, 'specialization', 'name'), products: x.products.map((p) => pick(p, 'product', 'name')) })) }));
/** Every kind of building in its best city, or in one: what it costs and returns. */
const buildList = (c: GameState, city?: number) => { const needs = needsOf(E.worldOf(c)); return ALL_PRODUCT_IDS.map((id) => {
  const b = E.buildBrief(c, id), supply = supplyFor(c, id, b, needs), where = city ?? b.cities.reduce((a, x) => (x.roic > a.roic + 1e-12 ? x : a), b.cities[0]).city, e = at(c, id, where, {});
  const of = b.local ? supply.cities[where] : supply.all;
  return { recipe: id, city: where, capex: num(e.capex), roic: returnOf(e), /** A lab: what it costs a week. */ ...(e.lab ? { lab: { cost: cents(e.lab.cost) } } : {}), room: of.room, /** What is made or what is used is rounded, and so `room`. */ rough: of.rough || supply.roughNeed };
}); };
const land = (c: GameState, where: number, district: DistrictId, units: number, tenure?: Tenure, opts: E.Paying = {}) => {
  const q = E.quoteLand(c, where, district, units);
  return { refusal: E.buyPlot(E.trialWorld(c), where, district, units, tenure, opts), ...fundsOf(E.payCheck(c, tenure === 'rent' ? 0 : q.cost)), ...terms(q) };
};
const askForPlot = (c: GameState, id: number, price: number) => {
  const p = c.plots?.find((x) => x.id === id);
  return { ...pick(E.askPreview(c, id, price), 'refusal', 'paid', 'fee', 'gain'), cityPays: p ? num(E.saleProceeds(E.landValue(c, p.city, p))) : null };
};
const survey = (c: GameState, where: number, product: ProductId, plots?: number, opts: E.Paying = {}) => {
  const v = E.surveyPreview(c, where, product, plots, opts);
  return { ...fundsOf(v), ...pick(v, 'refusal', 'companyCashAfter', 'cost', 'weeks', 'size', 'average', 'bigOdds', 'climate'), /** One more plot in the round. Null at the most this founder may order. */ next: num(v.next), grade: v.grade.map(num), reserve: v.reserve?.map(num) ?? null, land: terms(v.land) };
};
const review = (c: GameState, takes: { id: number; tenure: Tenure }[] = [], opts: E.Paying = {}) => pick(E.reviewPreview(c, takes, opts), 'cashShort', 'creditAvailable', 'canIssueBond', 'refusal', 'cost', 'weekly', 'tax', 'kept', 'lost', 'passed', 'companyCashAfter');

/** A stock target tried out: why it would be refused, and how the next weeks go with it if nobody changes it again. `auto`: the coming week replaces it, as automatic stocking is on. */
const stockTarget = (c: GameState, user: ProductId, good: ProductId, min: number, max: number) => {
  const refusal = E.setStockTarget(c, user, good, { min, max });
  return refusal === null ? { refusal, auto: E.autoStockOn(c), risk: E.stockRisk(c, user, good, Math.round(min), Math.round(max)).map(stockWeekView) } : { refusal };
};

// --- freight ------------------------------------------------------------------------------------
/**
 * New levels of a port or airfield. On a plot of ours (`plotId`, for a new one only) `cost` and `land` are what is still to be paid, and `rent` is that of all
 * its land. From `use` (a part of 1) to `roic` it is the week the new levels should have, as the sandbox's quote gives it: with all the land at today's price, as
 * in the estimate of `build`. `profit` is after tax, `otherCosts` are all but the crew. These are null where nothing can be built.
 */
const terminal = (c: GameState, kind: TerminalKind, where: number, levels = 1, tenure?: Tenure, opts: { plotId?: number } & E.Paying = {}) => {
  const q = quoteFor(c, kind, where, levels, tenure), plot = opts.plotId === undefined ? undefined : c.plots?.find((p) => p.id === opts.plotId);
  let wrong: string | null = q.error ?? null, { land, rent } = q;
  if (opts.plotId !== undefined && !wrong) {
    const x = rich(c);
    wrong = E.openTerminal(x, kind, where, { levels, tenure, plotId: opts.plotId });
    const under = wrong === null ? E.terminalsOf(x).find((t) => t.kind === kind && t.city === where)?.land : undefined;
    if (plot && under) { land = E.plotShortfall(c, plot, q.landUnits, q.tenure); rent = E.weeklyRent(under.rented, under.rent); }
  }
  const week = (x: number): number | null => (q.error ? null : cents(x)), part = (x: number): number | null => (q.error ? null : num(x)), cost = q.works + land, funds = E.payCheck(c, cost, opts.credit);
  return {
    refusal: wrong ?? funds.refusal, ...fundsOf(funds), weeks: K.buildTicks, cost: cents(cost), works: cents(q.works), land: cents(land), rent: cents(rent), ...pick(q, 'landUnits', 'crew'), ...pickCents(q, 'capacity', 'traffic', 'publicRoom', 'companyRoom'), /** The room of the one private company there is in quarters of the city's own, and the week goes by that. */ rough: q.rough,
    use: part(q.use), fee: week(q.fee), wages: week(q.wages), otherCosts: week(q.upkeep + q.depreciation + q.propertyTax + q.rent + q.overhead), profit: week(q.afterTax), roic: part(q.roic),
  };
};
/** `traffic` is what this lane's traffic would pay in fees a week. */
const lane = (c: GameState, mode: LaneMode, a: number, b: number, opts: E.Paying = {}) => {
  const q = E.laneQuote(c, mode, a, b), refusal = E.openLane(E.trialWorld(c), mode, a, b, opts);
  return { refusal, ...fundsOf(E.payCheck(c, q.cost)), ...pick(q, 'km', 'priceRatio'), ...pickCents(q, 'cost', 'capacity', 'traffic', 'reach', 'room') };
};

// --- money --------------------------------------------------------------------------------------
const dividend = (c: GameState, amount: number) => { const v = E.dividendPreview(c, amount); return { ...pick(v, 'amount', 'refusal', 'toFounder', 'outside', 'companyCashAfter', 'ownCashAfter', 'most', 'limit', 'taxOwed'), ...pickCents(v, 'perShare') }; };
const inject = (c: GameState, amount: number) => pick(E.injectPreview(c, amount), 'amount', 'refusal', 'newShares', 'partBefore', 'partAfter', 'companyCashAfter', 'ownCashAfter', 'tax', 'reaches', 'freeLeft', 'putIn', 'taxPaid');
/** Last year's tax, paid in full. `due` is 0 when there is none, and then the order is refused. */
const payTaxes = (c: GameState, opts: E.Paying = {}) => {
  const due = -c.ledger.taxesDuePriorYear || 0, funds = E.payCheck(c, due, opts.credit);
  return { refusal: E.payTaxes(E.trialWorld(c), opts), ...fundsOf(funds), due: num(due), fromCredit: num(funds.creditUsed), companyCashAfter: num(c.ledger.cash + funds.creditUsed - due) };
};
const debt = (c: GameState, kind: E.DebtMove['kind'], amount: number) => pick(E.debtMovePreview(c, kind, amount), 'kind', 'amount', 'refusal', 'most', 'owed', 'owedAfter', 'unusedAfter', 'companyCashAfter', 'weekly', 'weeklyAfter', 'accepted', 'interestSaved');
const bondIssue = (c: GameState, amount: number, years: number, coupon: number, mode: 'all' | 'partial') => {
  const v = E.bondIssuePreview(c, amount, years, coupon, mode), q = E.bondQuote(c, v.order);
  return {
    /** The limit that `why` is about, and the face in cents it leaves room for: `demand` (what investors hold of one company), `debtCap` (what the rating allows), `poolWeek` (their money for the week) or `poolShare` (their part in one issue). */
    limit: q.binding, limitRoom: cents(q.limits[q.binding]),
    order: pick(v.order, 'face', 'termTicks', 'couponBp', 'mode'), repaidOn: pick(v.repaidOn, 'year', 'month', 'week'),
    ...pick(v, 'shows', 'refusal', 'leastCoupon', 'mostCoupon', 'canTake', 'buys', 'soldInFull', 'why', 'sells', 'fee', 'cash', 'perPayment', 'perYear', 'paymentWeeks', 'repaidTick', 'debtBefore', 'debtAfter', 'debtCapAfter', 'creditBefore', 'creditAfter', 'scoreBefore', 'scoreAfter', 'grade', 'nextWithout', 'nextWith', 'gradeFloor'),
  };
};
const bondCall = (c: GameState, id: number, opts: E.Paying = {}) => { const v = E.bondCallPreview(c, id, opts); return v ? pick(v, 'cashShort', 'creditAvailable', 'canIssueBond', 'refusal', 'principal', 'interest', 'premium', 'total', 'companyCashAfter', 'fromCredit') : { refusal: 'No such bond' }; };
const heldBondSale = (c: GameState, id: number, face: number) => { const q = E.heldBondQuote(c, id, face); return { refusal: q.error, cash: num(q.cash), companyCashAfter: num(c.ledger.cash + q.cash) }; };
const deal = (q: E.ShareDeal) => ({ refusal: q.error, ...pickCents(q, 'price', 'cash', 'fee'), ...pick(q, 'founderAfter', 'most', 'controlAtRisk', 'warning') });
/** All shares there are once `more` have been added. Null for a company without a listing. */
const sharesAfter = (c: GameState, more: number) => { const x = E.listingOf(c); return { sharesAfter: x?.public ? num(x.shares + more) : null }; };
const newShares = (c: GameState, n: number) => { const q = E.newSharesPreview(c, n); return { ...deal(q), ...sharesAfter(c, n), companyCashAfter: num(q.companyCashAfter) }; };
const ownShareSale = (c: GameState, n: number) => { const q = E.founderSaleQuote(c, n); return { ...deal(q), ...sharesAfter(c, 0), ownCashAfter: num(c.personal.cash + q.cash) }; };
const tender = (c: GameState, n: number, premium = 0, opts: E.Paying = {}) => { const q = E.tenderPreview(c, n, premium, opts); return { ...deal(q), ...sharesAfter(c, -q.taken), ...fundsOf(q), ...pick(q, 'premium', 'offered', 'taken', 'companyCashAfter', 'taxOwed'), ...pickCents(q, 'market') }; };
const listing = (c: GameState, plan: { newShares: number; founderShares: number }) => {
  const v = E.ipoPreview(c, plan);
  return {
    refusal: v.error, gates: v.gates.map((g) => pick(g, 'id', 'ok', 'text')),
    ...pickCents(v, 'fair', 'price', 'companyGross', 'founderGross', 'fee', 'companyNet', 'founderNet', 'poolLeft'), ...pick(v, 'shares', 'discount', 'float', 'founderAfter', 'leastNew', 'mostNew', 'keepNew', 'controlAtRisk', 'warning', 'quarters'),
  };
};

// --- the founder's trades -------------------------------------------------------------------------
/**
 * An order for a public company's shares. Of a takeover it gives what the other holders get, in shares or in cash, and how the bill is paid. `stopped` says why an order ends at half. Left out is what would come
 * with the company (buildings, cash, debts) and the load, rating and debt afterwards, from which that can be worked out: it is from books that
 * are still running, and others only see closed ones. The `warning` is worked out without them: of the other company it knows the closed books that everybody can read.
 */
function shareOrder(c: GameState, key: string, n: number, side: Side, opts: E.Paying = {}) {
  const target = E.companyById(E.worldOf(c), key);
  if (!target || (target !== c && !E.isPublic(target))) return { refusal: target ? 'The company is not public' : 'No such company' };
  const v = E.shareOrderPreview(c, key, n, side), t = v.takeover;
  const end = statementsShown(E.isPublic(target)) ? booksEnd(target) : -1, warning = t && E.publishedWarning(c, target, { cash: t.fromCash, credit: t.fromCredit, loan: t.loan, rate: t.loanRate }, end);
  /** The cash in its last published books, and what is left of that once its executives have left with their severance. Null without such books. */
  const books = target.history.find((h) => h.tick === end), held = books ? books.ledger.cash : null, comes = { cashInBooks: num(held), cashLeft: t && held !== null ? num(Math.max(0, held - t.severance - t.severanceOwed)) : null };
  return {
    ...pick(v, 'key', 'name', 'side', 'shares', 'trades', 'cash', 'ownCashAfter', 'tradingCost', 'priceMove', 'most', 'mostCash', 'weekLimit', 'weekLeft', 'held', 'heldAfter', 'partBefore', 'partAfter', 'capRoom', 'fresh', 'toControl', 'crossesControl'), ...pickCents(v, 'average'),
    refusal: v.refusal ?? (t ? E.takeoverCreditRefusal(t.fromCredit, t.loan, opts.credit) : null),
    stopped: v.stopped && pick(v.stopped, 'cost', 'funds', 'short', 'listing', 'entryTax', 'ownShort', 'why'),
    takeover: t && { severance: num(t.severance + t.severanceOwed), ...comes, ...pick(t, 'path', 'cashShort', 'creditAvailable', 'canIssueBond', 'price', 'buyerPrice', 'bill', 'premium', 'premiumRate', 'toFounder', 'toOthers', 'newForYou', 'newForOthers', 'counted', 'entryTax', 'total', 'fromCash', 'fromCredit', 'loan', 'loanRate', 'loanWeeks', 'loanWeekly', 'loadBefore', 'gradeBefore', 'ownPartBefore', 'ownPartAfter') },
    /** Why the company may not be able to carry the takeover, or null. It stops nothing. */
    warning: warning && {
      reasons: warning.reasons.map((r) => pick(r, 'id', 'text')), ...pick(warning, 'assumes', 'basis', 'interest', 'repayments', 'profit', 'funds', 'weeks'),
      debt: pick(warning.debt, 'before', 'after', 'added'), rating: pick(warning.rating, 'before', 'after'), load: pick(warning.load, 'before', 'after'),
    },
  };
}
/** How many shares an amount of money buys, or has to be sold for it. */
const sharesFor = (c: GameState, key: string, cents: number, side: Side) => {
  const target = E.companyById(E.worldOf(c), key);
  return target && E.isPublic(target) ? { refusal: null, shares: num(E.sharesForMoney(c, key, cents, side)) } : { refusal: 'The company is not public' };
};
const bondOrder = (c: GameState, id: number, face: number, side: Side) => pick(E.bondOrderPreview(c, id, face, side), 'id', 'side', 'face', 'refusal', 'cash', 'per100', 'tradingCost', 'priceMove', 'ownCashAfter', 'held', 'heldAfter', 'perPayment', 'paymentWeeks', 'lot', 'most');

// --- between two weeks ------------------------------------------------------------------------------
type Early = Pick<E.SourcePreview, 'lines' | 'batches' | 'goods' | 'premium' | 'freight' | 'total' | 'fullCost' | 'cashShort' | 'creditUsed' | 'cashAfter' | 'debtAfter'>;
type Limit<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null } & { /** The figures are the most it can be. Those that would tell more are null. */ upTo: boolean };
type SourceLine = Limit<E.SourceLine, 'got'>;
type Batch = Limit<E.BatchPreview, 'quality' | 'cost' | 'unitCost'>;
type Bounded = Omit<Early, 'lines' | 'batches'> & { upTo: boolean; lines: SourceLine[]; batches: Batch[] };
const exactly = <T>(x: T): T & { upTo: boolean } => ({ ...x, upTo: false });
/**
 * The same preview without what would tell how much a seller has in stock: each offer names its seller. An order that stays the same when sellers never run out
 * keeps its figures. Any other shows how much it gets only when that is all of it, and the most it can cost: all that is wanted, at the dearest offer used. Whether cash covers it goes by that
 * too, never by the true cost: with one `credit` after another that could be found out. So nothing here depends on the stock but which
 * orders and sellers are in it.
 */
function boundedSource(c: GameState, v: E.SourcePreview, credit: number): Bounded {
  const named = (o: E.SourceOffer): boolean => o.seller !== undefined && !o.own, plain = (): Bounded => ({ ...v, upTo: false, lines: v.lines.map(exactly), batches: v.batches.map(exactly) });
  if (!v.lines.some((l) => l.offers.some(named) || l.short.some((x) => x.reason === 'cash'))) return plain();
  const { real, plenty } = E.sourceBothWays(c), key = (l: E.SourceLine): string => `${l.product} ${l.recipe} ${l.facility ?? ''}`, found = new Map(real.lines.map((l) => [key(l), l]));
  const parts = { goods: 0, premium: 0, freight: 0 }, add = (goods: number, premium: number, freight: number): number => { parts.goods += goods; parts.premium += premium; parts.freight += freight; return goods + premium + freight; };
  let lines = plenty.lines.map((most): SourceLine => {
    const l = found.get(key(most)), same = !!l && l.wanted === most.wanted && (!l.offers.some(named) || (l.got === most.got && l.cost === most.cost));
    if (same) { const premium = l.offers.reduce((a, o) => a + o.premiumCost, 0), freight = l.offers.reduce((a, o) => a + o.freightCost, 0); add(l.cost - premium - freight, premium, freight); return exactly(l); }
    const { offers, scarce, short } = l ?? most, each = (o: E.SourceOffer): number => o.unit + o.premium + o.freight, worst = offers.length ? offers.reduce((a, o) => (each(o) > each(a) ? o : a)) : null, of = (unit: number): number => Math.ceil((most.wanted * unit) / 1000);
    return { ...most, offers, scarce, short: short.map((x) => ({ ...x, text: E.withoutAmount(x.text) })), got: l && l.wanted === most.wanted && l.got === l.wanted ? l.got : null, cost: worst ? add(of(worst.unit), of(worst.premium), of(worst.freight)) : 0, upTo: true };
  });
  if (lines.every((l) => !l.upTo)) return plain();
  const fullCost = parts.goods + parts.premium + parts.freight, cash = Math.max(0, v.cash), drawn = Math.min(Math.max(0, credit), v.creditAvailable), total = Math.min(fullCost, cash + drawn), part = fullCost ? total / fullCost : 1;
  const premium = Math.round(parts.premium * part), freight = Math.round(parts.freight * part), creditUsed = Math.max(0, total - cash), broke = total < fullCost;
  // With too little money any of them may be the one that goes short, and which one it is would tell what the others came to.
  if (broke) lines = lines.map((l) => ({ ...l, got: null, upTo: true, short: [...l.short, { reason: 'cash', text: credit > 0 ? 'Not enough cash for all of it, even with the credit allowed for this order' : 'Not enough cash for all of it' }] }));
  const started = new Map(real.batches.map((b) => [b.facility, b])), asOne = (a: E.BatchPreview, b: E.BatchPreview): boolean => a.units === b.units && a.quality === b.quality && a.cost === b.cost;
  return {
    upTo: true, lines, batches: plenty.batches.map((b) => { const x = started.get(b.facility); return !broke && x && asOne(x, b) ? exactly(b) : { ...b, quality: null, cost: null, unitCost: null, upTo: true }; }),
    goods: total - premium - freight, premium, freight, total, fullCost, cashShort: Math.max(0, fullCost - cash), creditUsed, cashAfter: v.cash - total + creditUsed, debtAfter: v.debt + creditUsed,
  };
}
/** What each line buys and from whom, at what price. How much comes from which seller is left out, and where `upTo` is set the figures are limits: one that runs out would show its stock (`offerStock`). */
function sourceNow(c: GameState, opts: { credit?: number } = {}) {
  const v = E.sourceNowPreview(c, opts), x = boundedSource(c, v, opts.credit ?? 0), w = E.worldOf(c);
  return {
    ...pick(v, 'refusal', 'available', 'wait', 'welcome', 'cash', 'creditAvailable', 'debt'), ...pick(x, 'upTo', 'goods', 'premium', 'freight', 'total', 'fullCost', 'cashShort', 'creditUsed', 'cashAfter', 'debtAfter'),
    lines: x.lines.map((l) => ({
      ...pick(l, 'product', 'recipe', 'wanted', 'got', 'cost', 'scarce', 'upTo'), facility: l.facility ?? null, short: l.short.map((s) => pick(s, 'reason', 'text')),
      offers: l.offers.map((o) => { const by = o.seller === undefined ? undefined : E.companyById(w, o.seller); return { kind: o.kind, seller: by ? { id: E.keyOf(by), name: E.nameOf(by) } : null, city: o.city ?? null, ...pick(o, 'unit', 'premium', 'freight'), quality: shown(o.quality, 1) }; }),
    })),
    atTick: v.atTick.map((a) => pick(a, 'product', 'text')), batches: x.batches.map((b) => pick(b, 'facility', 'recipe', 'units', 'already', 'quality', 'cost', 'unitCost', 'upTo')),
  };
}

// --- the founder ------------------------------------------------------------------------------------
/**
 * Which refusal a close or a wipe got, for a page that writes its own sentence: `reserve` and `between` have their weeks in `waitReserve` and `waitBetween`; `waiting`: another close or wipe waits already;
 * `life`: the order is for a company the player no longer has. Null without a refusal, and with one that has no kind, for which there is only the text.
 */
export type RefusalKind = NonNullable<E.WipePreview['refusalKind']> | 'waiting' | 'life';
const reset = (c: GameState, opts: { give?: number; weights?: Partial<E.Spans> } = {}) => ({ refusal: E.resetCompany(E.trialWorld(c), opts), refusalKind: null as RefusalKind | null, ...closingView(c, opts.give, opts.weights) });
const course = (c: GameState, domain: IndustryDomain, level?: number) => {
  const v = E.courseView(c, domain, level);
  return {
    ...pick(v, 'domain', 'industry', 'level', 'ownCash', 'weeksUntilFree'), study: studyView(v.study), next: v.next && pick(v.next, 'level', 'name', 'levelBefore', 'levelAfter', 'skillBefore', 'skillAfter', 'reliefBefore', 'reliefAfter'),
    courses: v.courses.map((k) => ({ ...pick(k, 'level', 'name', 'cost', 'weeks', 'levels', 'state', 'refusal', 'reason'), rounds: num(k.rounds) })),
  };
};
function wipe(c: GameState) {
  const v = E.wipePreview(c), w = v.windUp;
  return {
    ...pick(v, 'refusal', 'wait', 'possibleTick', 'waitReserve', 'waitBetween', 'short', 'company', 'buildings', 'cash', 'investments', 'discarded', 'clearances', 'resets', 'history'), windUp: pick(w, 'assets', 'land', 'stock', 'cash', 'debts', 'shortfall', 'proceeds', 'outside', 'founderPart', 'grantBack', 'tax', 'payout'),
    refusalKind: v.refusalKind as RefusalKind | null,
    /**
     * Weeks there have to be from one wipe to the next. `waitBetween` is how many of them are left, `waitReserve` how many until the full start is covered, and `wait` the larger; `possibleTick` is the tick then, and `short`
     * what the start lacks now. `start`, `grant` and the `after` of the reserve are always those of `possibleTick`.
     */ weeksBetweenWipes: num(K.wipeEveryTicks),
    skills: pick(v.skills, 'workforce', 'footprint', 'vertical'), speed: pick(v.speed, 'workforce', 'footprint', 'vertical'), expertise: Object.entries(v.expertise).map(([domain, level]) => ({ domain, level: num(level) })),
    education: Object.entries(v.education).map(([domain, e]) => ({ domain, held: (e?.held ?? []).map(num), continuing: num(e?.continuing ?? 0) })), studying: !!v.study, start: pick(v.start, 'company', 'personal', 'welcome'), /** The part of that start which comes from the government. */ grant: num(v.grant), reserve: reserveView(v.reserve),
  };
}

/** What raising or lowering an executive by one level would change. With the orders that wait carried out, so a raise that waits counts. */
const executive = (c: GameState, role: ExecRole, level: number) => { const v = E.execPreview(c, role, level); return { ...pick(v, 'refusal', 'cost', 'cash', 'cashAfter', 'payBefore', 'payAfter', 'adminBefore', 'adminAfter'), load: shown(v.load, 2), capBefore: shown(v.capBefore, 2), capAfter: shown(v.capAfter, 2) }; };

const PREVIEW_LIST = {
  build: about({ plotId: 'plot' }, checked({ recipe: badProduct, city, district: badChoice(DISTRICT_IDS), tenure: badTenure, researching }, staged(build, 'recipe', 'city?', ['district?', 'tenure?', 'plotId?', 'credit?', 'researching?']))),
  expand: about({ id: 'building' }, staged(expand, 'id', ['credit?'])),
  automate: about({ id: 'building' }, staged(automate, 'id', ['credit?'])),
  buildList: checked({ city }, staged(buildList, 'city?')),
  productTree: published(productTree),
  switchOptions: about({ id: 'building' }, staged(switchOptions, 'id')),
  switchPreview: about({ id: 'building' }, checked({ product: badProduct }, staged(switchPreview, 'id', 'product'))),
  stockTarget: staged(stockTarget, 'user', 'good', 'min', 'max'),
  land: checked({ city, district: badChoice(DISTRICT_IDS), units: badNumber, tenure: badTenure }, staged(land, 'city', 'district', 'units', 'tenure?', ['credit?'])),
  askForPlot: about({ id: 'plot' }, checked({ price: badCents }, staged(askForPlot, 'id', 'price'))),
  survey: checked({ city, product: (x) => badProduct(x) ?? (E.canSurvey(x as ProductId) ? null : 'There is nothing to look for'), plots: (x) => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 100 ? null : 'Enter how many plots') }, staged(survey, 'city', 'product', 'plots?', ['credit?'])),
  review: staged(review, { is: 'list', name: 'takes?', fields: ['id', 'tenure'] }, ['credit?']),
  takeListed: checked({ tenure: badTenure }, staged((c: GameState, id: number, tenure?: Tenure, opts: E.Paying = {}) => ({ refusal: E.listedRefusal(c, id, tenure ?? E.defaultTenure(), opts) }), 'id', 'tenure?', ['credit?'])),
  buyOffer: staged((c: GameState, id: string, opts: E.Paying = {}) => ({ refusal: E.offerRefusal(c, id, opts) }), 'id', ['credit?']),
  terminal: about({ plotId: 'plot' }, checked({ kind: badChoice(['port', 'airport']), city, levels: level, tenure: badTenure }, staged(terminal, 'kind', 'city', 'levels?', 'tenure?', ['plotId?', 'credit?']))),
  lane: checked({ mode: badChoice(['sea', 'air']), a: city, b: city }, staged(lane, 'mode', 'a', 'b', ['credit?'])),
  dividend: checked({ amount: badCents }, staged(dividend, 'amount')),
  inject: checked({ amount: badCents }, staged(inject, 'amount')),
  debt: checked({ kind: badChoice(['borrow', 'repay', 'repayTakeoverLoan', 'repayAbsenceLoan']), amount: badCents }, staged(debt, 'kind', 'amount')),
  payTaxes: staged(payTaxes, ['credit?']),
  bondIssue: checked({ amount: badCents, years: badNumber, coupon: badNumber, mode: badChoice(['all', 'partial']) }, staged(bondIssue, 'amount', 'years', 'coupon', 'mode')),
  bondCall: staged(bondCall, 'id', ['credit?']),
  heldBondSale: checked({ face: badCents }, staged(heldBondSale, 'id', 'face')),
  newShares: checked({ n: badNumber }, staged(newShares, 'n')),
  ownShareSale: checked({ n: badNumber }, staged(ownShareSale, 'n')),
  tender: checked({ n: badNumber, premium: badNumber }, staged(tender, 'n', 'premium?', ['credit?'])),
  listing: checked({ newShares: badNumber, founderShares: badNumber }, staged(listing, ['newShares', 'founderShares'])),
  shareOrder: checked({ n: badNumber, side }, published(shareOrder, 'key', 'n', 'side', ['credit?'])),
  sharesFor: checked({ cents: badCents, side }, published(sharesFor, 'key', 'cents', 'side')),
  bondOrder: checked({ face: badCents, side }, published(bondOrder, 'id', 'face', 'side')),
  finishNow: published(finishNowView),
  sourceNow: published(sourceNow, ['credit?']),
  reset: endsCompany({ ...checked({ give: badNumber }, staged(reset, ['give?', { name: 'weights?', fields: ['workforce?', 'footprint?', 'vertical?'] }])), notAfter: ORDER_TYPES.resetCompany.notAfter }),
  executive: checked({ role: badChoice(EXEC_ROLES), level: badNumber }, staged(executive, 'role', 'level')),
  course: checked({ domain: badChoice(Object.keys(E.INDUSTRY_NAMES)), level: badNumber }, staged(course, 'domain', 'level?')),
  wipe: endsCompany({ ...staged(wipe), notAfter: ORDER_TYPES.wipeAccount.notAfter }),
} satisfies Record<string, PreviewType>;
export const PREVIEWS: Readonly<Record<string, PreviewType>> = PREVIEW_LIST;
type List = typeof PREVIEW_LIST;
/** What each preview takes and gives, by its name. */
export type PreviewArgs = { [N in keyof List]: List[N] extends { sent?: infer S } ? NonNullable<S> : never };
export type PreviewResults = { [N in keyof List]: List[N] extends { gives?: infer R } ? NonNullable<R> : never };

/** What an argument is wrong about, or null. */
export function wrongArgs(type: PreviewType, c: GameState, args: Args): string | null {
  const credit = args.credit === undefined ? null : badCredit(args.credit);
  if (credit) return credit;
  for (const [name, check] of Object.entries(type.checks ?? {})) { const bad = args[name] === undefined ? null : check(args[name], c); if (bad) return bad; }
  return null;
}

/** The answer to a preview. `c` is a copy: some of the engine's reading functions fill in settings that are missing. `published` is the same company without its waiting orders. */
export const runPreview = (type: PreviewType, c: GameState, args: Args, published = c): unknown => {
  const life = type.life && { life: lifeMark(published) }, said = worded((type.run as (c: GameState, ...args: unknown[]) => unknown)(c, ...argList(type, args)));
  return life ? { ...(said as object), ...life } : said;
};

/** What any order would do to the money, for those that have no preview of their own. `c` is a copy, which is changed. */
export function orderEffect(type: OrderType, c: GameState, args: Args) {
  const money = () => ({ companyCash: num(c.ledger.cash), ownCash: num(c.personal.cash), debt: num(E.debtOf(c) || 0), creditLeft: num(E.creditAvailable(c)) });
  // What is paid in Source Now can tell a seller's stock: then its own preview has the limits, and nothing is given here.
  const limited = type === ORDER_TYPES.sourceNow && sourceNow(c, args).upTo;
  const w = E.worldOf(c), companies = E.companiesOf(w).length, id = E.keyOf(c), before = money(), refusal = carryOut(type, c, args);
  // After a takeover the company's money would tell what was in the other one's books, and after a wipe it is another founder's.
  const same = E.companiesOf(w).length === companies && E.keyOf(c) === id;
  return { refusal, before, after: refusal === null && same && !limited ? money() : null };
}
export type OrderEffect = ReturnType<typeof orderEffect>;
