/**
 * What something would do before it is ordered: the engine's own previews, on a copy that is thrown away. Named and described like the orders,
 * with the arguments read by the same function. Every answer is put together from named fields. Never in one: what another company keeps to
 * itself, and how a roll of the dice will come out (the copies they run on do not know: see `dice` in `stagedView`).
 */
import { DISTRICT_IDS } from '../data/land.ts';
import { ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import { landUnits } from '../data/land.ts';
import type { DistrictId } from '../data/cities.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { badChoice, badCents, badCity, badNumber, badProduct, badTenure } from '../engine/validate.ts';
import type { ArgsOf } from './orders/args.ts';
import type { Kind } from './orders/handles.ts';
import { argList, carryOut } from './orders/registry.ts';
import type { Arg, Args, OrderType } from './orders/registry.ts';
import { closingView, studyView } from './views/me.ts';
import { num, pick } from './views/plain.ts';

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
}
type Run = PreviewType['run'];
type Typed<F extends Run, A extends Arg[]> = PreviewType & { sent?: ArgsOf<F, A>; gives?: ReturnType<F> };
const staged = <F extends Run, const A extends Arg[]>(run: F, ...args: A): Typed<F, A> => ({ on: 'staged', run, args });
const published = <F extends Run, const A extends Arg[]>(run: F, ...args: A): Typed<F, A> => ({ on: 'published', run, args });
const checked = <T extends PreviewType>(checks: Record<string, Check>, type: T): T => ({ ...type, checks });
const about = <T extends PreviewType>(refers: Record<string, Kind>, type: T): T => ({ ...type, refers });

const side = badChoice(['buy', 'sell']), level: Check = (x) => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 1000 ? null : 'Enter a whole number of levels'), city: Check = (x, c) => badCity(c, x);
const terms = (v: E.LandQuote) => pick(v, 'units', 'price', 'cost', 'rent', 'weekly');

// --- buildings and land -------------------------------------------------------------------------
const estimateOf = (e: E.Estimate) => ({
  ...pick(e, 'capex', 'machines', 'machineQ', 'landUnits', 'district', 'tenure', 'land', 'rent', 'weeklyRevenue', 'materials', 'wages', 'freight', 'afterTax', 'roic', 'demandLimited'),
  stock: num(e.stock), earlyPremium: num(e.earlyPremium), runningCosts: num(e.maintenance + e.depreciation + e.overhead + e.propertyTax),
});
const at = (c: GameState, recipe: ProductId, where: number, site: { district?: DistrictId; tenure?: Tenure }) => E.estimate(c, recipe, 1, 100, true, 0, where, undefined, site);
/** The build sheet: what one building would cost and bring in at today's prices with a normal crew, and how the other cities and districts compare. */
function build(c: GameState, recipe: ProductId, city?: number, site: { district?: DistrictId; tenure?: Tenure; plotId?: number } = {}) {
  const plot = site.plotId === undefined ? undefined : c.plots?.find((p) => p.id === site.plotId), where = plot?.city ?? city ?? E.bestCityFor(c, recipe);
  const district = plot?.district ?? site.district, tenure = site.tenure ?? E.defaultTenure(), spot = { district, tenure }, e = at(c, recipe, where, spot), brief = E.buildBrief(c, recipe), need = landUnits(recipe, 1);
  const shell = E.shellCost(recipe, 1, c.facilities.length + 1, e.district), refusal = E.build(E.cloneWorld(c), recipe, where, site);
  const payNow = plot ? shell + E.plotShortfall(c, plot, need, tenure) : E.nextBuildCost(c, recipe, where, spot), fits = (at: number): boolean => !!E.districtOf(c, at, e.district);
  return {
    refusal, city: where, payNow: num(payNow), shell: num(shell), landNow: num(payNow - shell), funds: num(c.ledger.cash + E.creditAvailable(c)), estimate: estimateOf(e),
    /** Quantities a week in milli-units. `room`: the part of what is wanted that today's makers cannot make; below zero they make too much. */
    market: pick(brief, 'local', 'tier', 'households', 'business', 'capacity', 'room'),
    cities: brief.cities.map((x, i) => ({ ...pick(x, 'city', 'demand', 'capacity', 'price', 'wage', 'free'), room: num(brief.roomByCity[i]), roic: num(at(c, recipe, x.city, { district: fits(x.city) ? e.district : undefined, tenure }).roic) })),
    districts: DISTRICT_IDS.filter((id) => E.districtOf(c, where, id)).map((id) => ({ id, land: terms(E.quoteLand(c, where, id, need)), roic: num(at(c, recipe, where, { district: id, tenure }).roic) })),
  };
}
/** Every kind of building in its best city, or in one: what it costs and returns. */
const buildList = (c: GameState, city?: number) => ALL_PRODUCT_IDS.map((id) => {
  const b = E.buildBrief(c, id), where = city ?? b.cities.reduce((a, x) => (x.roic > a.roic + 1e-12 ? x : a), b.cities[0]).city, e = at(c, id, where, {});
  return { recipe: id, city: where, capex: num(e.capex), roic: num(e.roic), room: num(b.local ? b.roomByCity[where] : b.room) };
});
const land = (c: GameState, where: number, district: DistrictId, units: number, tenure?: Tenure) => ({ refusal: E.buyPlot(E.cloneWorld(c), where, district, units, tenure), ...terms(E.quoteLand(c, where, district, units)) });
const askForPlot = (c: GameState, id: number, price: number) => {
  const p = c.plots?.find((x) => x.id === id);
  return { ...pick(E.askPreview(c, id, price), 'refusal', 'paid', 'fee', 'gain'), cityPays: p ? num(E.saleProceeds(E.landValue(c, p.city, p))) : null };
};
const survey = (c: GameState, where: number, product: ProductId, plots?: number) => {
  const v = E.surveyPreview(c, where, product, plots);
  return { ...pick(v, 'refusal', 'companyCashAfter', 'cost', 'weeks', 'size', 'average', 'bigOdds', 'climate'), grade: v.grade.map(num), reserve: v.reserve?.map(num) ?? null, land: terms(v.land) };
};
const review = (c: GameState, takes: { id: number; tenure: Tenure }[] = []) => pick(E.reviewPreview(c, takes), 'refusal', 'cost', 'weekly', 'tax', 'kept', 'lost', 'passed', 'companyCashAfter');

// --- freight ------------------------------------------------------------------------------------
const terminal = (c: GameState, kind: TerminalKind, where: number, levels = 1, tenure?: Tenure) => {
  const q = E.terminalQuote(c, kind, where, levels, tenure);
  return { refusal: q.error ?? null, ...pick(q, 'cost', 'works', 'land', 'rent', 'landUnits', 'capacity', 'crew', 'traffic', 'publicRoom', 'companyRoom') };
};
const lane = (c: GameState, mode: LaneMode, a: number, b: number) => {
  const q = E.laneQuote(c, mode, a, b), refusal = E.openLane(E.cloneWorld(c), mode, a, b);
  return { refusal, ...pick(q, 'km', 'cost', 'capacity', 'traffic', 'reach', 'room', 'priceRatio') };
};

// --- money --------------------------------------------------------------------------------------
const dividend = (c: GameState, amount: number) => pick(E.dividendPreview(c, amount), 'amount', 'refusal', 'toFounder', 'outside', 'perShare', 'companyCashAfter', 'ownCashAfter', 'most', 'limit');
const inject = (c: GameState, amount: number) => pick(E.injectPreview(c, amount), 'amount', 'refusal', 'newShares', 'partBefore', 'partAfter', 'companyCashAfter', 'ownCashAfter', 'tax', 'reaches', 'freeLeft', 'putIn', 'taxPaid');
const debt = (c: GameState, kind: E.DebtMove['kind'], amount: number) => pick(E.debtMovePreview(c, kind, amount), 'kind', 'amount', 'refusal', 'most', 'owed', 'owedAfter', 'unusedAfter', 'companyCashAfter', 'weekly', 'weeklyAfter');
const bondIssue = (c: GameState, amount: number, years: number, coupon: number, mode: 'all' | 'partial') => {
  const v = E.bondIssuePreview(c, amount, years, coupon, mode);
  return {
    order: pick(v.order, 'face', 'termTicks', 'couponBp', 'mode'), repaidOn: pick(v.repaidOn, 'year', 'month', 'week'),
    ...pick(v, 'refusal', 'leastCoupon', 'mostCoupon', 'canTake', 'buys', 'soldInFull', 'why', 'sells', 'fee', 'cash', 'perPayment', 'perYear', 'paymentWeeks', 'repaidTick', 'debtBefore', 'debtAfter', 'debtCapAfter', 'creditBefore', 'creditAfter', 'scoreBefore', 'scoreAfter', 'grade', 'nextWithout', 'nextWith', 'gradeFloor'),
  };
};
const bondCall = (c: GameState, id: number) => { const v = E.bondCallPreview(c, id); return v ? pick(v, 'refusal', 'principal', 'interest', 'premium', 'total', 'companyCashAfter', 'fromCredit') : { refusal: 'No such bond' }; };
const heldBondSale = (c: GameState, id: number, face: number) => { const q = E.heldBondQuote(c, id, face); return { refusal: q.error, cash: num(q.cash), companyCashAfter: num(c.ledger.cash + q.cash) }; };
const deal = (q: E.ShareDeal) => ({ refusal: q.error, ...pick(q, 'price', 'cash', 'fee', 'founderAfter', 'most', 'controlAtRisk', 'warning') });
const newShares = (c: GameState, n: number) => { const q = E.newSharesPreview(c, n); return { ...deal(q), companyCashAfter: num(q.companyCashAfter) }; };
const ownShareSale = (c: GameState, n: number) => { const q = E.founderSaleQuote(c, n); return { ...deal(q), ownCashAfter: num(c.personal.cash + q.cash) }; };
const tender = (c: GameState, n: number, premium = 0) => { const q = E.tenderPreview(c, n, premium); return { ...deal(q), ...pick(q, 'premium', 'market', 'offered', 'taken', 'companyCashAfter') }; };
const listing = (c: GameState, plan: { newShares: number; founderShares: number }) => {
  const v = E.ipoPreview(c, plan);
  return {
    refusal: v.error, gates: v.gates.map((g) => pick(g, 'id', 'ok', 'text')),
    ...pick(v, 'fair', 'shares', 'price', 'discount', 'float', 'companyGross', 'founderGross', 'fee', 'companyNet', 'founderNet', 'founderAfter', 'leastNew', 'mostNew', 'poolLeft', 'keepNew', 'controlAtRisk', 'warning', 'quarters'),
  };
};

// --- the founder's trades -------------------------------------------------------------------------
/**
 * An order for a public company's shares. Of a takeover it gives the exchange of shares and how the bill is paid. Left out is what would come
 * with the company (buildings, cash, debts) and the load, rating and debt afterwards, from which that can be worked out: it is from books that
 * are still running, and others only see closed ones.
 */
function shareOrder(c: GameState, key: string, n: number, side: Side) {
  const target = E.companyById(E.worldOf(c), key);
  if (!target || (target !== c && !E.isPublic(target))) return { refusal: target ? 'The company is not public' : 'No such company' };
  const v = E.shareOrderPreview(c, key, n, side), t = v.takeover;
  return {
    ...pick(v, 'key', 'name', 'side', 'shares', 'refusal', 'cash', 'average', 'ownCashAfter', 'tradingCost', 'priceMove', 'most', 'mostCash', 'weekLimit', 'weekLeft', 'held', 'heldAfter', 'partBefore', 'partAfter', 'capRoom', 'fresh', 'toControl', 'crossesControl'),
    takeover: t && pick(t, 'price', 'buyerPrice', 'bill', 'premium', 'newForYou', 'newForOthers', 'lists', 'fromCash', 'fromCredit', 'loan', 'loanRate', 'loanWeeks', 'loanWeekly', 'loadBefore', 'gradeBefore', 'ownPartBefore', 'ownPartAfter'),
  };
}
/** How many shares an amount of money buys, or has to be sold for it. */
const sharesFor = (c: GameState, key: string, cents: number, side: Side) => {
  const target = E.companyById(E.worldOf(c), key);
  return target && E.isPublic(target) ? { refusal: null, shares: num(E.sharesForMoney(c, key, cents, side)) } : { refusal: 'The company is not public' };
};
const bondOrder = (c: GameState, id: number, face: number, side: Side) => pick(E.bondOrderPreview(c, id, face, side), 'id', 'side', 'face', 'refusal', 'cash', 'per100', 'tradingCost', 'priceMove', 'ownCashAfter', 'held', 'heldAfter', 'perPayment', 'paymentWeeks', 'lot', 'most');

// --- between two weeks ------------------------------------------------------------------------------
const finishNow = (c: GameState) => { const v = E.finishNowPreview(c); return { ...pick(v, 'refusal', 'left'), items: v.items.map((x) => ({ target: { ...pick(x.target, 'kind', 'id'), feature: x.target.kind === 'feature' ? x.target.feature : null }, recipe: x.recipe ?? null, ...pick(x, 'city', 'weeksLeft') })) }; };
/** What each line buys and from whom, at what price. How much comes from which seller is left out: one that runs out would show its stock (`offerStock`). */
function sourceNow(c: GameState, opts: { credit?: number } = {}) {
  const v = E.sourceNowPreview(c, opts), w = E.worldOf(c);
  return {
    ...pick(v, 'refusal', 'available', 'wait', 'welcome', 'goods', 'premium', 'freight', 'total', 'cash', 'fullCost', 'cashShort', 'creditAvailable', 'creditUsed', 'cashAfter', 'debt', 'debtAfter'),
    lines: v.lines.map((l) => ({
      ...pick(l, 'product', 'recipe', 'wanted', 'got', 'cost', 'scarce'), facility: l.facility ?? null, short: l.short.map((x) => pick(x, 'reason', 'text')),
      offers: l.offers.map((o) => { const by = o.seller === undefined ? undefined : E.companyById(w, o.seller); return { kind: o.kind, seller: by ? { id: E.keyOf(by), name: E.nameOf(by) } : null, city: o.city ?? null, ...pick(o, 'unit', 'premium', 'freight', 'quality') }; }),
    })),
    atTick: v.atTick.map((x) => pick(x, 'product', 'text')), batches: v.batches.map((b) => pick(b, 'facility', 'recipe', 'units', 'already', 'quality', 'cost', 'unitCost')),
  };
}

// --- the founder ------------------------------------------------------------------------------------
const reset = (c: GameState, opts: { give?: number; weights?: Partial<E.Spans> } = {}) => ({ refusal: E.resetCompany(E.cloneWorld(c), opts), ...closingView(c, opts.give, opts.weights) });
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
    ...pick(v, 'refusal', 'wait', 'company', 'buildings', 'cash', 'investments', 'discarded', 'clearances', 'resets', 'history'), windUp: pick(w, 'assets', 'land', 'stock', 'cash', 'debts', 'shortfall', 'proceeds', 'outside', 'founderPart', 'grantBack', 'tax', 'payout'),
    skills: pick(v.skills, 'workforce', 'footprint', 'vertical'), speed: pick(v.speed, 'workforce', 'footprint', 'vertical'), expertise: Object.entries(v.expertise).map(([domain, level]) => ({ domain, level: num(level) })),
    education: Object.entries(v.education).map(([domain, e]) => ({ domain, held: (e?.held ?? []).map(num), continuing: num(e?.continuing ?? 0) })), studying: !!v.study, start: pick(v.start, 'company', 'personal', 'welcome'),
  };
}

const PREVIEW_LIST = {
  build: about({ plotId: 'plot' }, checked({ recipe: badProduct, city, district: badChoice(DISTRICT_IDS), tenure: badTenure }, staged(build, 'recipe', 'city?', ['district?', 'tenure?', 'plotId?']))),
  buildList: checked({ city }, staged(buildList, 'city?')),
  land: checked({ city, district: badChoice(DISTRICT_IDS), units: badNumber, tenure: badTenure }, staged(land, 'city', 'district', 'units', 'tenure?')),
  askForPlot: about({ id: 'plot' }, checked({ price: badCents }, staged(askForPlot, 'id', 'price'))),
  survey: checked({ city, product: (x) => badProduct(x) ?? (E.canSurvey(x as ProductId) ? null : 'There is nothing to look for'), plots: (x) => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 100 ? null : 'Enter how many plots') }, staged(survey, 'city', 'product', 'plots?')),
  review: staged(review, { is: 'list', name: 'takes?', fields: ['id', 'tenure'] }),
  takeListed: checked({ tenure: badTenure }, staged((c: GameState, id: number, tenure?: Tenure) => ({ refusal: E.listedRefusal(c, id, tenure ?? E.defaultTenure()) }), 'id', 'tenure?')),
  buyOffer: staged((c: GameState, id: string) => ({ refusal: E.offerRefusal(c, id) }), 'id'),
  terminal: checked({ kind: badChoice(['port', 'airport']), city, levels: level, tenure: badTenure }, staged(terminal, 'kind', 'city', 'levels?', 'tenure?')),
  lane: checked({ mode: badChoice(['sea', 'air']), a: city, b: city }, staged(lane, 'mode', 'a', 'b')),
  dividend: checked({ amount: badCents }, staged(dividend, 'amount')),
  inject: checked({ amount: badCents }, staged(inject, 'amount')),
  debt: checked({ kind: badChoice(['borrow', 'repay', 'repayTakeoverLoan']), amount: badCents }, staged(debt, 'kind', 'amount')),
  bondIssue: checked({ amount: badCents, years: badNumber, coupon: badNumber, mode: badChoice(['all', 'partial']) }, staged(bondIssue, 'amount', 'years', 'coupon', 'mode')),
  bondCall: staged(bondCall, 'id'),
  heldBondSale: checked({ face: badCents }, staged(heldBondSale, 'id', 'face')),
  newShares: checked({ n: badNumber }, staged(newShares, 'n')),
  ownShareSale: checked({ n: badNumber }, staged(ownShareSale, 'n')),
  tender: checked({ n: badNumber, premium: badNumber }, staged(tender, 'n', 'premium?')),
  listing: checked({ newShares: badNumber, founderShares: badNumber }, staged(listing, ['newShares', 'founderShares'])),
  shareOrder: checked({ n: badNumber, side }, published(shareOrder, 'key', 'n', 'side')),
  sharesFor: checked({ cents: badCents, side }, published(sharesFor, 'key', 'cents', 'side')),
  bondOrder: checked({ face: badCents, side }, published(bondOrder, 'id', 'face', 'side')),
  finishNow: published(finishNow),
  sourceNow: published(sourceNow, ['credit?']),
  reset: checked({ give: badNumber }, staged(reset, ['give?', { name: 'weights?', fields: ['workforce?', 'footprint?', 'vertical?'] }])),
  course: checked({ domain: badChoice(Object.keys(E.INDUSTRY_NAMES)), level: badNumber }, staged(course, 'domain', 'level?')),
  wipe: staged(wipe),
} satisfies Record<string, PreviewType>;
export const PREVIEWS: Readonly<Record<string, PreviewType>> = PREVIEW_LIST;
type List = typeof PREVIEW_LIST;
/** What each preview takes and gives, by its name. */
export type PreviewArgs = { [N in keyof List]: List[N] extends { sent?: infer S } ? NonNullable<S> : never };
export type PreviewResults = { [N in keyof List]: List[N] extends { gives?: infer R } ? NonNullable<R> : never };

/** What an argument is wrong about, or null. */
export function wrongArgs(type: PreviewType, c: GameState, args: Args): string | null {
  for (const [name, check] of Object.entries(type.checks ?? {})) { const bad = args[name] === undefined ? null : check(args[name], c); if (bad) return bad; }
  return null;
}

/** The answer to a preview. `c` is a copy: some of the engine's reading functions fill in settings that are missing. */
export const runPreview = (type: PreviewType, c: GameState, args: Args): unknown => (type.run as (c: GameState, ...args: unknown[]) => unknown)(c, ...argList(type, args));

/** What any order would do to the money, for those that have no preview of their own. `c` is a copy, which is changed. */
export function orderEffect(type: OrderType, c: GameState, args: Args) {
  const money = () => ({ companyCash: num(c.ledger.cash), ownCash: num(c.personal.cash), debt: num(E.debtOf(c) || 0), creditLeft: num(E.creditAvailable(c)) });
  const w = E.worldOf(c), companies = E.companiesOf(w).length, id = E.keyOf(c), before = money(), refusal = carryOut(type, c, args);
  // After a takeover the company's money would tell what was in the other one's books, and after a wipe it is another founder's.
  const same = E.companiesOf(w).length === companies && E.keyOf(c) === id;
  return { refusal, before, after: refusal === null && same ? money() : null };
}
export type OrderEffect = ReturnType<typeof orderEffect>;
