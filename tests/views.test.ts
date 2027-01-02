/** What a player may see of a world, and above all what they may not. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import type { GameState } from '../src/engine/index.ts';
import { applyOrder, ORDER_TYPES } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { orderEffect, PREVIEWS, runPreview, wrongArgs } from '../src/server/previews.ts';
import type { PreviewArgs, PreviewResults } from '../src/server/previews.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { companyStatements, companyView, meView, playerView, publicView } from '../src/server/views/index.ts';
import { byProduct, pick } from '../src/server/views/plain.ts';
import { OTHER_BOOKS } from '../src/server/views/rules.ts';
import { freezeBooks } from './frozenBooks.ts';
import { QUIET, at, fresh } from './orderCases.ts';

const text = (v: unknown): string => JSON.stringify(v);
type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => v as Bag;

let played: GameState;
beforeAll(() => { played = E.runBot('Manager', E.strategies.manager(true), 104, { seed: 1 }).state; }, 120_000);
const world = (): GameState => E.cloneWorld(played);
/** Two weeks into a month. */
const midMonth = (): GameState => { const s = world(); E.advanceTick(s); E.advanceTick(s); return s; };
/** What a player gets on opening a company's statements. */
const opened = (s: GameState, c: GameState) => companyStatements(E.worldOf(s), s, E.keyOf(c));
const statementsOf = (s: GameState, c: GameState) => { const r = opened(s, c); if (!r.statements) throw new Error(r.refusal); return r.statements; };
const listing = (c: GameState) => E.listingOf(c)!;

// --- planting ---------------------------------------------------------------------------------
/** Eight digits that no figure of the test worlds holds. A number keeps them when it is shown in dollars, thousands or with the sign turned. */
const MARK = '91827364';
interface Planted { count: number }
/** Puts a value of its own in every number and text of an object, except where `keep` says that the path is public or that the world would not hold together. */
function plant(o: unknown, keep: (path: string) => boolean, done: Planted, path = ''): void {
  if (typeof o !== 'object' || o === null) return;
  for (const [k, v] of Object.entries(o)) {
    const here = path ? `${path}.${k}` : k;
    if (keep(here)) continue;
    if (typeof v === 'number') bag(o)[k] = Number(`${MARK}${String(done.count++).padStart(5, '0')}`);
    else if (typeof v === 'string') bag(o)[k] = `S${MARK}-${done.count++}`;
    else plant(v, keep, done, here);
  }
}
/** What all companies share. The compiler asks for every field of `World`. */
const SHARED: Record<keyof E.World, true> = {
  schema: true, nextCompanyId: true, nextFounderId: true, nextLandOfferId: true, gone: true, tick: true, cities: true, econ: true, gov: true, market: true, capital: true, haul: true, shelf: true, adLift: true, wanted: true, offered: true, realmNeeds: true,
  realmMakers: true, realmSites: true, researched: true, firstSale: true, orphaned: true, trades: true, deals: true, otherJobs: true, researchLots: true, nextResearchLotId: true, basketGap: true, popBase: true, popExtra: true, standIns: true,
  owners: true, ground: true, listed: true, nextListedId: true, usualIdle: true, monthTraded: true,
};
/**
 * The paths of a company that others may read something from. Everything else in it is private, whatever is added later:
 * a new field gets a mark by itself.
 */
const PUBLIC = [
  /^(id|name|kind)$/, // its id and name, and who runs it
  /^facilities\.\d+\.(recipe|city|buildTicksLeft)$/, // its industry, and for a listed company products and cities, once a building is finished
  /^facilities\.\d+\.prestige\.(now|std)$/, // the standard and prestige of a store, as its shoppers see them: the city's list gives them for all, without a name for a private company
  /^credit\.grade$/, // an index, shown as the rating of a listed company and of a bond
  /^history\.0\.tick$/, // when its books began: its age
  /^history\.\d+\.(tick|sales\.\w+\.(revenue|units))$/, // its part of the sales of a closed month, the units and the average price: with a row of its own for a listed company only
  /^policy\.\w+\.(askPrice|askOffset|cityAsk\.\d+|cityOffset\.\d+)$/, /^inv\.\w+\.quality$/, // the offers it makes this week
  /^plots\.0\.(city|district|owned|since|ask|offerId|find\.(recipe|grade|reserve))$/, // the land `privateDealings` puts up for sale
];
const isShared = (path: string): boolean => Object.hasOwn(SHARED, path.split('.')[0]) || path === 'rivals';
/** The month-end closes of a listed company. Its running books (`ledger`, `cf`) are not among them, nor what its closes say of each building. */
const CLOSES = /^(history\.\d+\.(tick|ledger|cf)|credit\.history\.\d+\.(tick|grade))/;

/** Gives a company what most have none of: bonds of others and on offer, a standing order, a survey, empty land. The first plot is for sale, the second is not. */
function privateDealings(c: GameState): void {
  const w = E.worldOf(c), key = E.keyOf(c), land = { city: 0, district: 'outskirts' as const, owned: 5, cost: 1, rented: 0, rent: 0, since: w.tick };
  c.bondsOwned = { 999: { face: 1, cost: 1 } };
  c.bondOrder = { minCouponBp: 1, worstGrade: 6, minFace: 0, maxFace: 1, maxTerm: 1, limit: 1, perIssuer: 1, spent: 0 };
  c.surveys = [{ id: 1, city: 0, recipe: 'M1', fee: 1, ticksLeft: 1, grade: 0.5, reserve: 1 }]; c.surveyLimit = 2; c.nextSurveyId = 2;
  const find = { recipe: 'M1' as const, grade: 0.5, reserve: 1000, fee: 1 };
  c.plots = [{ ...land, id: 1, ask: 1000_00, offerId: E.takeLandOfferId(w), from: 'x', paid: 1, find }, { ...land, id: 2, from: 'x', paid: 1, find: { ...find } }]; c.nextPlotId = 3;
  (w.capital!.offers ??= []).push({ id: 999, issuer: key, size: 1, face: 1, couponBp: 1, termTicks: 1, mode: 'all', posted: 1 });
  for (const b of w.capital!.bonds) if (b.issuer === key) b.held.companies = { somebody: 1 };
  listing(c).held.others = 1;
  // Its licences: what it pays and accepts, what its own brought and what it used.
  Object.assign(E.policyOf(c, 'M17'), { royalty: 700, pendingRoyalty: 1, maxRoyalty: 1, minResearch: 1 });
  c.royalties = { M17: { units: 1, income: 1, week: { tick: w.tick, cover: 1, used: 1, units: 1, income: 1 } } };
  c.licences = { M17: { tick: w.tick, made: 1, quality: 1, used: [{ from: 'x', units: 1, quality: 1, royalty: 1, paid: 1 }] } };
  // What it asks, paid, spent and bids for research, and what it is about to be told.
  c.researchOffers = { M17: 1 }; c.researchBook = { M17: { cost: 2, book: 1 } }; c.researchSpent = { M17: 1 }; c.researchBids = { 1: { cash: 1, at: 1 } }; c.researchNews = [{ level: 'info', role: 'CTO', text: 'x', note: 'x' }];
  // What it sells, and what it means to hold of it.
  c.stockTargets = { 'F18:F8': { min: 1000, max: 2000 } }; c.stockLog = { 'F18:F8': { sold: [1000, 1200], out: [0, 1] } }; c.stockAuto = true;
}
/** Marks all that is private about a company, in its own state and in the books it shares with others. */
function plantAll(c: GameState): Planted {
  privateDealings(c);
  const done = { count: 0 }, listed = E.isPublic(c), key = E.keyOf(c), w = E.worldOf(c);
  plant(c, (p) => isShared(p) || PUBLIC.some((r) => r.test(p)) || (listed && CLOSES.test(p)), done);
  const x = listing(c);
  plant(x, (p) => ['key', 'shares', 'held.pool', 'held.personal', 'pressure', 'fair'].includes(p) || (listed && /^history\./.test(p)), done);
  for (const b of w.capital!.bonds) if (b.issuer === key) plant(b, (p) => !['gradeAtIssue', 'accrued', 'overdue', 'poolCost', 'held.personal', 'held.companies.somebody'].includes(p), done);
  for (const o of w.capital!.offers!) if (o.issuer === key) plant(o, (p) => p === 'issuer', done);
  for (const l of w.haul!.lanes) if (l.owner === key) plant(l, (p) => !['book', 'accumDep', 'opened'].includes(p), done);
  for (const t of w.haul!.terminals ?? []) if (t.owner === key) plant(t, (p) => ['id', 'kind', 'city', 'owner', 'level', 'adding.levels'].includes(p), done);
  w.trades = [{ tick: w.tick, seller: key, buyer: key, product: 'F1', units: 1, price: 1, quality: 1, market: 1 }];
  plant(w.trades, (p) => /seller|buyer|product/.test(p), done);
  return done;
}
const expectClean = (view: unknown): void => { const s = text(view), i = s.indexOf(MARK); expect(i < 0 ? '' : s.slice(Math.max(0, i - 200), i + 20)).toBe(''); };

describe('what is private about another company', () => {
  it('starts from views in which the mark means something', () => {
    for (const s of [played, fresh({ args: () => [] })]) expectClean(playerView(s));
    const s = world();
    s.ledger.cash = Number(`${MARK}00000`);
    expect(text(playerView(s))).toContain(MARK);
  });

  it.each(['listed', 'private'] as const)('is nowhere in the part that all players share, whoever\'s it is, when the company is %s', (how) => {
    const start = world();
    expect(E.joinWorld(start, { name: 'Second Street' })).toEqual(expect.any(Object));
    E.advance(start, 6);
    for (let i = 0; i < E.companiesOf(start).length; i++) {
      const s = E.cloneWorld(start), c = E.companiesOf(s)[i];
      listing(c).public = how === 'listed';
      expect(plantAll(c).count).toBeGreaterThan(100);
      const shared = publicView(s);
      expectClean(shared);
      expect(Object.keys(shared)).not.toContain('me');
    }
  });

  it.each(['listed', 'private'] as const)('is nowhere in the view of any player, when the company is %s', (how) => {
    // A second person plays too. Each looks and each is looked at, with shares and bonds of their own.
    const start = world();
    expect(E.joinWorld(start, { name: 'Second Street' })).toEqual(expect.any(Object));
    // The first has spent what it had on its chain, so its founder puts in what the building takes.
    start.personal.cash += 150_000_00; expect(E.inject(start, 150_000_00)).toBeNull();
    for (const c of E.humansOf(start)) expect(E.build(c, 'F18', undefined, E.wholeLine(c))).toBeNull();
    E.advance(start, 6);
    const later = start, third = E.computersOf(start)[3], people = E.humansOf(start).length, all = E.companiesOf(start).length;
    expect([people, all]).toEqual([2, E.companiesOf(played).length + 1]);
    for (const [n, c] of E.humansOf(start).entries()) { c.personal.cash += 1_000_000_00; expect(E.buyShares(c, E.keyOf(third), 1_000 * (n + 2))).toBeNull(); }
    for (let a = 0; a < people; a++) for (let i = 0; i < all; i++) {
      if (i === a) continue; // people come first in the list of companies
      const s = E.cloneWorld(later), asker = E.humansOf(s)[a], other = E.companiesOf(s)[i];
      listing(other).public = how === 'listed';
      expect(plantAll(other).count).toBeGreaterThan(other.ai || i === 0 ? 500 : 200); // a young company has less to hide
      const view = playerView(asker);
      expectClean(view);
      expectClean(opened(asker, other));
      expect(view.companies.find((c) => c.name === E.nameOf(other))!.listed).toBe(how === 'listed');
      expect(view.land.offers).toEqual([expect.objectContaining({ ask: 1000_00, units: 5, product: 'M1', grade: 0.5 })]);
    }
  });

  it('a person\'s company is as well kept as a computer-run one: their purse, skills, finds and waiting prices too', () => {
    const s = fresh({ args: () => [] }), done = plantAll(s);
    expect(s.founder!.skills.workforce).toBeGreaterThan(1e12);
    expect(s.personal.cash).toBeGreaterThan(1e12);
    expect(done.count).toBeGreaterThan(500);
    expectClean(publicView(E.worldOf(s)));
  });

  it('changes nothing in the view, not even a sum it is part of', () => {
    const start = world();
    for (const c of start.rivals!) { privateDealings(c); delete c.plots![0].ask; }
    const base = text(playerView(start)), names = new Set(start.rivals!.flatMap((c) => Object.keys(c)).filter((k) => !isShared(k)));
    // What others do see something of, or what the price of its shares follows from. Everything else must leave no trace at all.
    const seen = ['ai', 'facilities', 'policy', 'inv', 'flows', 'credit', 'ledger', 'history', 'tick', 'merged'];
    // Where its stock is and what it keeps for itself or for homes decide which offers it makes.
    const offers = ['invAt', 'lastLocal', 'parTicks', 'parByType', 'nextFacilityId'];
    const quiet = [...names].filter((k) => !seen.includes(k) && !offers.includes(k));
    expect(quiet).toEqual(expect.arrayContaining(['rng', 'personal', 'exceptions', 'tax', 'bondsOwned', 'bondOrder', 'surveys', 'surveyLimit', 'plots', 'stockTargets', 'stockLog', 'stockAuto']));
    for (const k of quiet) {
      const s = E.cloneWorld(start);
      // An asking price is what makes land public: these plots have none.
      for (const c of s.rivals!) plant({ [k]: bag(c)[k] }, () => false, { count: 0 });
      for (const c of s.rivals!) if (typeof bag(c)[k] === 'number') bag(c)[k] = 12345;
      expect(text(playerView(s)) === base, k).toBe(true);
    }
  });

  it('a price waiting for next week, and a building still going up, are not seen before their time', () => {
    const base = text(playerView(world())), s = world();
    for (const c of s.rivals!) for (const p of Object.values(c.policy)) {
      p!.pendingAskOffset = 0.5; p!.pendingAskPrice = 777; p!.pendingCityOffset = { 0: 0.5 }; p!.pendingRetail = { shelfPrice: 777, direct: false }; p!.adBudget = 777;
    }
    expect(text(playerView(s)) === base).toBe(true);
    const food = s.rivals!.find((c) => c.name === 'Ironvale Foods')!;
    food.facilities.push({ ...structuredClone(food.facilities[0]), id: 9999, recipe: 'M1', city: 0, buildTicksLeft: 3 });
    expect(companyView(food).products).not.toContain('M1');
  });

  it('once it is listed, its statements to the last closed month open for all, line for line as its owner has them', () => {
    const s = midMonth(), c = s.rivals![0], end = c.history.at(-1)!, start = c.history.at(-2)!;
    expect([s.tick, end.tick, start.tick]).toEqual([106, 104, 100]);
    expect(E.isPublic(c)).toBe(true);
    expect(c.ledger.cash).not.toBe(end.ledger.cash);
    const { month, quarter, year } = statementsOf(s, c), now = month!.current!;
    expect(now).toMatchObject({ fromTick: 100, toTick: 104 });
    expect(now.balance).toMatchObject({ cash: end.ledger.cash, inventory: end.ledger.inventory, revolver: 0 - end.ledger.revolver, bonds: 0 - end.ledger.bonds, surveys: end.ledger.surveys, bondsHeld: end.ledger.bondsHeld });
    expect(now.income).toMatchObject({ revenue: start.ledger.revenue - end.ledger.revenue, wages: end.ledger.wages - start.ledger.wages, disposal: end.ledger.disposal - start.ledger.disposal });
    expect(now.cashFlow.net).toBe(end.ledger.cash - start.ledger.cash);
    expect(now.balance.totalAssets).toBe(now.balance.totalLiabilities + now.balance.equity);
    // A computer-run company keeps 15 month ends: a whole year and the same month a year before, but not the year before.
    expect([quarter!.current!.fromTick, year!.current!.fromTick, month!.yearAgo!.toTick, year!.prior]).toEqual([92, 56, 56, null]);
    listing(s).public = true;
    const { toDate, ...own } = playerView(s).me.money.statements;
    expect(toDate.toTick).toBe(106);
    expect(statementsOf(s, s)).toEqual(own);
    expect(text(playerView(s).companies)).not.toContain('"cashFlow"');
  });

  it('its summary adds up to its closed statements, and only its shares and their price are today\'s', () => {
    const s = midMonth(), c = s.rivals![0], x = listing(c), end = c.history.at(-1)!, sum = companyView(c).summary!;
    const { month, year } = statementsOf(s, c), m = month!.current!, y = year!.current!, last = sum.months.at(-1)!;
    expect(sum.current).toMatchObject({
      toTick: 104, monthsCovered: 12, revenue: y.income.revenue, ebitda: y.income.ebit + y.income.depreciation, netIncome: y.income.netIncome,
      dividends: end.ledger.dividends - c.history.find((h) => h.tick === 56)!.ledger.dividends,
      cash: end.ledger.cash, totalAssets: y.balance.totalAssets, equity: y.balance.equity, price: x.history.find((h) => h.tick === 104)!.mid,
    });
    expect(sum.prior).toMatchObject({ toTick: 100, monthsCovered: 12, cash: month!.prior!.balance.cash });
    expect(sum.months.map((r) => r.toTick)).toEqual(Array.from({ length: 12 }, (_, i) => 60 + i * 4));
    expect(last).toMatchObject({ revenue: m.income.revenue, ebitda: m.income.ebit + m.income.depreciation, netIncome: m.income.netIncome, cash: end.ledger.cash });
    for (const k of ['revenue', 'ebitda', 'netIncome', 'dividends'] as const) expect(sum.months.reduce((a, r) => a + r[k]!, 0)).toBe(sum.current![k]);
    const at104 = world();
    expect(sum.current!.debt).toBe(E.debtOf(at104.rivals![0]));
    const board = playerView(s).securities.shares.find((r) => r.company!.id === E.keyOf(c))!;
    expect([sum.sharesNow, sum.priceNow, sum.worthless]).toEqual([board.shares, board.price, board.worthless]);
  });

  it('nothing of the running month is in them, and nothing of a private company\'s books is', () => {
    const s = midMonth();
    for (const c of s.rivals!) for (const listed of [true, false]) {
      const w = E.cloneWorld(s), x = E.companyById(E.worldOf(w), E.keyOf(c))!, done = { count: 0 };
      listing(x).public = listed;
      // Today's price of its shares does follow its running books. It is public.
      const seen = () => { const { summary, ...rest } = companyView(x); return text([rest, summary && { ...summary, priceNow: 0, worthless: false }, opened(w, x)]); };
      const base = seen();
      if (!listed) {
        expect(companyView(x).summary).toBeNull();
        expect(opened(w, x)).toEqual({ refusal: expect.stringMatching(/private/), code: 'statements_private' });
        plant(x.history, (p) => /^\d+\.(tick|sales\.\w+\.(revenue|units))$/.test(p), done); // its age, and its share of the market
        plant(x.credit!.history, () => false, done); plant(listing(x).history, () => false, done);
      }
      // The books and sales of the running week, and a close in the middle of a month, should the engine ever keep one.
      plant(x.ledger, () => false, done); plant(x.cf, () => false, done); plant(x.flows, () => false, done); plant(x.monthSales, () => false, done);
      if (listed) x.history.push({ tick: 106, ledger: x.ledger, cf: x.cf });
      expect(done.count).toBeGreaterThan(30);
      expect(seen()).not.toContain(MARK);
      expect(seen() === base).toBe(true);
    }
  });

  it('a company that has not closed a month has no figures yet, rather than its running books', () => {
    const s = E.newGame(3), c = s.rivals![0];
    E.advanceTick(s);
    expect(E.isPublic(c)).toBe(true);
    const none = { current: null, prior: null, yearAgo: null };
    expect(statementsOf(s, c)).toEqual({ month: none, quarter: none, year: none });
    expect(companyView(c)).toMatchObject({ ageWeeks: 1, summary: { current: null, prior: null, months: [] } });
  });

  it('a private company shows who it is and no figures', () => {
    const s = midMonth(), c = s.rivals![0], domain = c.ai!.domain;
    listing(c).public = false;
    expect(s.capital!.bonds.some((b) => b.issuer === E.keyOf(c))).toBe(true); // that is why its rating shows
    expect(companyView(c)).toMatchObject({ listed: false, name: E.nameOf(c), kind: 'computer', rating: { grade: expect.any(String) }, products: null, cities: null, industry: domain, mainCity: null, marketShare: null, marketShareBefore: null, unitShare: null, ageWeeks: 106, summary: null });
    expect(companyView(s)).toMatchObject({ kind: 'human', summary: null });
    expect(opened(s, s)).toHaveProperty('refusal');
    expect(companyStatements(E.worldOf(s), s, 'nobody')).toEqual({ refusal: 'There is no such company', code: 'no_such_company' });
    expect(() => companyStatements(E.worldOf(s), c, E.keyOf(s))).toThrow(/Only a person/);
  });

  describe('its market share', () => {
    // With everybody listed there is nobody to protect: `privacy.test.ts` has the rest.
    const shares = (s: GameState) => E.companiesOf(s).map((c) => { listing(c).public = true; return companyView(c); }).map((_, i) => companyView(E.companiesOf(s)[i]).marketShare);
    it('is its part of the closed month\'s sales, and the parts of all make a whole', () => {
      const s = midMonth(), all = shares(s), sold = new Set(all.flatMap((m) => Object.keys(m!)) as ProductId[]);
      expect(sold.size).toBeGreaterThan(20);
      for (const id of sold) expect(all.reduce((a, m) => a + (m![id] ?? 0), 0), id).toBeCloseTo(1, 9);
      const c = s.rivals![0], end = c.history.at(-1)!, [id, mine] = Object.entries(end.sales!).find(([, x]) => x!.revenue > 0) as [ProductId, { units: number; revenue: number }];
      const total = E.companiesOf(s).reduce((a, x) => a + (x.history.at(-1)!.sales![id]?.revenue ?? 0), 0);
      expect(companyView(c).marketShare![id]).toBeCloseTo(mine.revenue / total, 12);
      expect(playerView(s).companies.find((x) => x.id === c.id)!.marketShare).toEqual(companyView(c).marketShare);
      listing(c).public = false; expect(companyView(c).marketShare).toBeNull();
    });
    it('is not there before the first close, and after a new start not before the next one', () => {
      const s = E.newGame(3);
      for (let t = 0; t < 4; t++) { expect(shares(s).every((m) => m === null)).toBe(true); E.advanceTick(s); }
      expect(shares(s).every((m) => m !== null)).toBe(true);
      expect(companyView(s).marketShare).toEqual({});
      expect(E.resetCompany(s)).toBeNull();
      expect(companyView(s).marketShare).toBeNull();
    });
    it('shows nothing of the running month', () => {
      const s = midMonth(), base = text(shares(s)), done = { count: 0 };
      for (const c of E.companiesOf(s)) { plant(c.monthSales, () => false, done); plant(c.flows, () => false, done); }
      expect(done.count).toBeGreaterThan(100);
      expect(text(shares(s)) === base).toBe(true);
      expectClean(shares(s));
    });
    it('follows the switch for how late books are shown', () => {
      const s = midMonth(), was = { ...OTHER_BOOKS }, at = (tick: number) => { const c = s.rivals![0]; return Object.keys(c.history.find((h) => h.tick === tick)!.sales!).sort(); };
      try { OTHER_BOOKS.monthsLate = 1; expect(Object.keys(companyView(s.rivals![0]).marketShare!).sort()).toEqual(at(100)); } finally { Object.assign(OTHER_BOOKS, was); }
    });
  });

  it('each ruling on its books is one switch', () => {
    const s = midMonth(), c = s.rivals![0], was = { ...OTHER_BOOKS };
    try {
      Object.assign(OTHER_BOOKS, { monthsLate: 1, periods: ['month'], summaryMonths: 3 });
      expect(statementsOf(s, c)).toEqual({ month: expect.objectContaining({ current: expect.objectContaining({ toTick: 100 }) }) });
      expect(companyView(c).summary!.months.map((m) => m.toTick)).toEqual([92, 96, 100]);
      Object.assign(OTHER_BOOKS, { listedStatements: false, listedSummary: false });
      expect(opened(s, c)).toHaveProperty('refusal');
      expect(companyView(c).summary).toBeNull();
      listing(c).public = false;
      Object.assign(OTHER_BOOKS, { privateStatements: true, privateSummary: true });
      expect(opened(s, c)).toHaveProperty('statements');
      expect(companyView(c).summary).toMatchObject({ sharesNow: null, priceNow: null, current: { toTick: 100 } });
    } finally { Object.assign(OTHER_BOOKS, was); }
  });

  it('a standing order for bonds does not show, not even in what a bond on offer is likely to sell', () => {
    const s = fresh({ args: () => [] }), other = s.rivals![0];
    const couponBp = E.bondQuote(s, { face: 200_000_00, termTicks: 240, couponBp: 0, mode: 'partial' }).floorBp + 25;
    expect(E.issueBond(s, { face: 1_000_000_000_00, termTicks: 240, couponBp, mode: 'partial' })).toBeNull();
    other.kind = 'human';
    const base = playerView(s), likely = E.offersOf(s)[0].likely;
    expect(base.me.funding.offers).toEqual([expect.objectContaining({ couponBp, fundBuys: likely })]);
    // The quiet company's own bond is partly held by the asker's company, so that link has to go before it may lend.
    s.capital!.bonds = s.capital!.bonds.filter((b) => b.issuer !== E.keyOf(other)); delete s.bondsOwned;
    const without = playerView(s), before = E.offersOf(s)[0].likely;
    expect(E.setBondOrder(other, { minCouponBp: 0, worstGrade: 6, minFace: 0, maxFace: 1_000_000_000_00, maxTerm: 480, limit: 1_000_000_00, perIssuer: 1_000_000_00 })).toBeNull();
    expect(E.offersOf(s)[0].likely).toBeGreaterThan(before); // the engine counts it
    expect(text(playerView(s)) === text(without)).toBe(true);
  });

  it('an offer tells its price, quality and city, not how much there is', () => {
    const offers = playerView(world()).me.buying.flatMap((b) => b.inputs.flatMap((i) => i.offers));
    const theirs = offers.filter((o) => o.kind === 'company');
    expect(theirs.length).toBeGreaterThan(0);
    for (const o of theirs) expect(o).toMatchObject({ left: null, seller: { name: expect.any(String) }, unit: expect.any(Number), quality: expect.any(Number) });
  });

  /** What in a preview may have decimals: shares and rates, points and levels, quality and grades, land, distance, people. Whatever else has them is money in parts of a cent. */
  const PARTS = new Set(['before', 'underWay', 'after', 'dragBefore', 'dragAfter', 'machineQ', 'landUnits', 'units', 'roic', 'free', 'bigOdds', 'grade', 'climate', 'size', 'use', 'km', 'priceRatio', 'partBefore', 'partAfter', 'part',
    'leastCoupon', 'mostCoupon', 'scoreBefore', 'scoreAfter', 'discount', 'float', 'founderAfter', 'priceMove', 'quality', 'growth', 'points', 'stockAt', 'pointsWhenReady', 'workforce', 'footprint', 'vertical', 'cleared', 'paceNow', 'paceAfter', 'giveLift',
    'premiumRate', 'level', 'levelBefore', 'levelAfter', 'skillBefore', 'skillAfter', 'reliefBefore', 'reliefAfter', 'cover', 'loanRate', 'load', 'capBefore', 'capAfter', 'loadBefore', 'ownPartBefore', 'ownPartAfter',
    // Names that stand for money elsewhere.
    'build.complexity.limit', 'expand.complexity.limit', 'automate.complexity.limit', 'build.market.room', 'build.cities.room', 'buildList.room', 'survey.average', 'tender.premium', 'build.estimate.early.premium', 'switchPreview.before.early.premium', 'switchPreview.like.early.premium', 'switchPreview.after.early.premium']);
  const partCents = (v: unknown, path: string): string[] => Array.isArray(v) ? v.flatMap((x) => partCents(x, path)) : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => partCents(x, `${path}.${k}`))
    : typeof v === 'number' && !Number.isInteger(v) && !PARTS.has(path) && !PARTS.has(path.split('.').at(-1)!) ? [`${path} ${v}`] : [];

  describe('is in no preview', () => {
    /** What to ask about in the small world. A name that is missing here fails the test. */
    const ASK: { [N in keyof PreviewArgs]: (s: GameState) => PreviewArgs[N][] } = {
      expand: (s) => [...s.facilities.slice(0, 3).map((f) => ({ id: f.id })), { id: 99_999 }], automate: (s) => s.facilities.slice(0, 3).map((f) => ({ id: f.id })),
      productTree: () => [{}], switchOptions: (s) => [...s.facilities.map((f) => ({ id: f.id })), { id: 99_999 }],
      switchPreview: (s) => [...s.facilities.flatMap((f) => E.switchOptions(s, f.id).flatMap((g) => g.products).slice(0, 4).map((p) => ({ id: f.id, product: p.product }))), { id: s.facilities[0].id, product: 'E3' }, { id: 99_999, product: 'M18' }],
      build: (s) => [{ recipe: 'M17' }, { recipe: 'F18', city: 0, district: 'downtown', tenure: 'rent' }, { recipe: 'F18', plotId: s.plots![0].id }], buildList: () => [{}, { city: 1 }],
      land: () => [{ city: 0, district: 'downtown', units: 5 }], askForPlot: (s) => [{ id: s.plots![0].id, price: 50_000_00 }, { id: 99, price: 1 }],
      survey: () => [{ city: 0, product: 'M1', plots: 2 }, { city: 0, product: 'F1' }], review: (s) => [{}, { takes: s.surveys!.map((x) => ({ id: x.id, tenure: 'rent' as const })) }], takeListed: () => [{ id: 1 }], buyOffer: () => [{ id: 'x' }],
      terminal: (s) => [{ kind: 'airport', city: 1 }, { kind: 'port', city: 0, plotId: s.plots![0].id }], lane: () => [{ mode: 'air', a: 0, b: 2 }, { mode: 'sea', a: 0, b: 0 }],
      executive: () => [{ role: 'COO', level: 1 }, { role: 'CFO', level: 1 }, { role: 'CPO', level: 2 }],
      dividend: () => [{ amount: 1000_00 }], inject: () => [{ amount: 1000_00 }], debt: () => [{ kind: 'borrow', amount: 1000_00 }, { kind: 'repayTakeoverLoan', amount: 1000_00 }, { kind: 'repayAbsenceLoan', amount: 1000_00 }],
      bondIssue: () => [{ amount: 200_000_00, years: 5, coupon: 8, mode: 'partial' }], bondCall: (s) => [{ id: s.capital!.bonds[1].id }, { id: 12345 }], heldBondSale: (s) => [{ id: s.capital!.bonds[0].id, face: 1000_00 }],
      payTaxes: () => [{}, { credit: 1000_00 }], newShares: () => [{ n: 1000 }], ownShareSale: () => [{ n: 1000 }], tender: () => [{ n: 100, premium: 0.2 }], listing: () => [{ newShares: 1000, founderShares: 0 }],
      shareOrder: () => [{ key: QUIET, n: 100, side: 'buy' }, { key: QUIET, n: 1e9, side: 'buy' }, { key: QUIET, n: 50, side: 'sell' }, { key: 'nobody', n: 1, side: 'buy' }], sharesFor: () => [{ key: QUIET, cents: 1000_00, side: 'buy' }],
      bondOrder: (s) => [{ id: s.capital!.bonds[0].id, face: 1000_00, side: 'buy' }], finishNow: () => [{}], sourceNow: () => [{}, { credit: 1000_00 }],
      reset: () => [{}, { give: 0.5, weights: { workforce: 1, footprint: 2, vertical: 3 } }], course: () => [{ domain: 'MANUFACTURING_LOGISTICS' }, { domain: 'MANUFACTURING_LOGISTICS', level: 1 }], wipe: () => [{}],
      stockTarget: () => [{ user: 'C5', good: 'M22', min: 1000, max: 20_000 }, { user: 'F18', good: 'F8', min: 0, max: 1000 }, { user: 'F18', good: 'M1', min: 0, max: 1 }, { user: 'C5', good: 'M22', min: 9, max: 1 }],
    };
    it.each(Object.keys(PREVIEWS) as (keyof PreviewArgs)[])('%s: plain JSON, every number a number, and nothing of another company\'s', (name) => {
      for (const listed of [true, false]) {
        const s = fresh({ args: () => [] }), other = s.rivals![0];
        s.founder!.welcomeUntil = s.tick + 5; at(s, 'M17').machineWant = 4;
        const args = ASK[name](s);
        listing(other).public = listed;
        plantAll(other);
        for (const x of s.surveys!) { x.grade = Number(`${MARK}1`); x.reserve = Number(`${MARK}2`); x.ticksLeft = Math.max(1, x.ticksLeft); }
        s.rng = Number(MARK); s.credit!.target = Number(MARK) as 0;
        for (const a of args) {
          const c = E.cloneWorld(s);
          expect(wrongArgs(PREVIEWS[name], c, a as Args)).toBeNull();
          const r = runPreview(PREVIEWS[name], c, a as Args);
          expect(JSON.parse(text(r)), text(a)).toStrictEqual(r);
          expectClean(r);
        }
      }
    });
    it('money is in whole cents in every one of them', () => {
      const wrong = new Set<string>(), sweep = (s: GameState) => { for (const [name, questions] of Object.entries(ASK)) for (const a of questions(s as never)) for (const x of partCents(runPreview(PREVIEWS[name], E.cloneWorld(s), a as Args), name)) wrong.add(x); };
      const quiet = fresh({ args: () => [] }), busy = fresh({ args: () => [], listed: true });
      for (const s of [quiet, busy]) {
        // Traffic for the new airfield, at a freight price that does not come out in whole cents.
        const h = s.haul!; h.index = 1.0371; h.lanes.push({ ...h.lanes[0], id: 999, mode: 'air', a: 1, b: 2, owner: 'x', level: 1 } as (typeof h.lanes)[number]); h.lastWant = { ...h.lastWant, [E.linkKey('air', 1, 2)]: 200_001.3 };
        expect(E.terminalQuote(s, 'airport', 1).fee % 1).not.toBe(0);
        sweep(s);
      }
      expect([...wrong]).toEqual([]);
    });
    it('and none writes to the books of closed months, which its copy of the world shares with the published one', () => {
      for (const listed of [false, true]) for (const away of [false, true]) {
        const s = fresh({ args: () => [], listed }), all = Object.entries(ASK).map(([name, ask]) => [name as keyof PreviewArgs, ask(s as never)] as const);
        expect(E.joinWorld(s, { name: 'Second Street' })).toEqual(expect.any(Object));
        expect(E.freezeCompany(s, E.keyOf(E.humansOf(s)[away ? 0 : 1]))).toBeNull();
        freezeBooks(s);
        const before = text(E.packState(s));
        for (const [name, args] of all) for (const a of args) expect(text(runPreview(PREVIEWS[name], E.trialWorld(s), a as Args)), name).toBe(text(runPreview(PREVIEWS[name], E.cloneWorld(s), a as Args)));
        // As the server has them: on a copy that shares all but the player's own company with the sealed world. A full copy is the way out for those that need one.
        const sealed = E.cloneWorld(s), whole = E.cloneWorld(s);
        E.sealWorld(sealed);
        for (const [name, args] of all) for (const a of args) expect(text(E.tryOn(sealed, (c) => runPreview(PREVIEWS[name], c, a as Args))), name).toBe(text(runPreview(PREVIEWS[name], E.cloneWorld(whole), a as Args)));
        expect(text(E.packState(sealed))).toBe(before);
        expect(text(E.packState(s))).toBe(before);
      }
    });
    it('and every one of them answers a player whose company is frozen', () => {
      const s = fresh({ args: () => [] }); // the questions are about things it has before the freeze: some are gone afterwards, which is an answer too
      const all = Object.entries(ASK).map(([name, ask]) => [name as keyof PreviewArgs, ask(s as never)] as const);
      expect(E.freezeCompany(E.worldOf(s), E.keyOf(s))).toBeNull();
      for (const [name, args] of all) for (const a of args) {
        const r = runPreview(PREVIEWS[name], E.cloneWorld(s), a as Args);
        expect(JSON.parse(text(r)), name).toStrictEqual(r);
        expect(r, name).toEqual(expect.anything());
      }
      const loan = -s.ledger.absenceLoan;
      expect(loan).toBeGreaterThan(0);
      expect(runPreview(PREVIEWS.debt, E.cloneWorld(s), { kind: 'repayAbsenceLoan', amount: 1000_00 })).toMatchObject({ kind: 'repayAbsenceLoan', owed: loan });
    });
    it('nor is when a computer-run company will start to make something, in any view, catalog or preview', () => {
      /** Everything a player can be told of a world, with the rule for new makers and the first sales it counts from set to something else. */
      const told = (s: GameState, delay: number, first: number | null): string => {
        const tuning = K as unknown as Record<string, number>, was = tuning.aiEntryDelayTicks, w = E.worldOf(s);
        try {
          tuning.aiEntryDelayTicks = delay;
          w.firstSale = first === null ? undefined : Object.fromEntries(ALL_PRODUCT_IDS.map((id) => [id, first]));
          return text([playerView(s), publicView(w), catalogOf(w), opened(s, s.rivals![0]), Object.entries(ASK).map(([name, ask]) => ask(s as never).map((a) => runPreview(PREVIEWS[name], E.cloneWorld(s), a as Args)))]);
        } finally { tuning.aiEntryDelayTicks = was; }
      };
      const small = fresh({ args: () => [] }), big = world();
      for (const s of [small, big]) {
        // The big world has computer-run companies, the small one everything to ask about.
        if (s === big) { s.plots = structuredClone(small.plots); s.surveys = []; }
        const base = told(s, K.aiEntryDelayTicks, null);
        for (const [delay, first] of [[K.aiEntryDelayTicks, s.tick - 1], [K.aiEntryDelayTicks, s.tick - 90], [Number(MARK), s.tick - 1], [1, 0]] as const) expect(told(s, delay, first) === base).toBe(true);
        expect(base).not.toMatch(/newcomer|countdown|entersIn|entry(Delay|Weeks|In)|rivalIn/i);
        expect(Object.values(playerView(s).market.products).every((p) => text(Object.keys(p.computerMakers)) === '["made"]')).toBe(true);
      }
      expect(big.rivals!.some((c) => c.ai)).toBe(true);
      expect(Object.values(catalogOf(E.worldOf(small)).rules).flatMap((r) => Object.values(r))).not.toContain(K.aiEntryDelayTicks);
    });
    it('nor does a takeover, in its preview or as an order, tell what comes with the company', () => {
      const s = fresh({ args: () => [] }), other = s.rivals![0], x = listing(other), half = Math.floor(x.shares / 2), from = half - x.held.personal;
      other.kind = 'human'; // computer-run companies cannot be taken over
      const pool = Math.min(from, x.held.pool); x.held.pool -= pool; x.held.founder -= from - pool; x.held.personal = half;
      s.personal.portfolio!.shares[QUIET].n = half;
      const args = { key: QUIET, n: 1000, side: 'buy' }, r = runPreview(PREVIEWS.shareOrder, E.cloneWorld(s), args) as PreviewResults['shareOrder'];
      expect(partCents(r, 'shareOrder')).toEqual([]);
      expect(r).toMatchObject({ refusal: null, crossesControl: true, takeover: { bill: expect.any(Number), fromCash: expect.any(Number) } });
      // But what its executives get as they leave, and what that leaves of the cash in its last published books.
      expect(r).toHaveProperty('takeover.severance', 0); expect((r as { takeover: object }).takeover).toMatchObject({ cashInBooks: expect.any(Number), cashLeft: expect.any(Number) });
      expect(text(r)).not.toMatch(/cashGained|debtsAssumed|buildings|After":[^,]*"?(grade|debt|load)|loadAfter|debtAfter|gradeAfter/);
      const effect = orderEffect(ORDER_TYPES.buyShares, E.cloneWorld(s), { key: QUIET, n: 1000, confirmTakeover: true });
      expect(effect).toMatchObject({ refusal: null, after: null });
      expect(orderEffect(ORDER_TYPES.borrow, E.cloneWorld(s), { amount: 1000_00 }).after).toMatchObject({ companyCash: s.ledger.cash + 1000_00 });
    });
  });

  it('tells two companies of the same name apart by their ids, and is refused only when two have the same id', () => {
    const s = world(), [a, b] = s.rivals!;
    a.name = b.name = E.nameOf(s);
    const v = playerView(s), same = v.companies.filter((c) => c.name === E.nameOf(s));
    expect(same.map((c) => c.id)).toEqual([s.id, a.id, b.id]);
    expect(v.me.company.id).toBe(s.id);
    expect(() => meView(b)).toThrow(/Only a person/);
    b.id = s.id;
    expect(() => playerView(s)).toThrow(/does not belong to one company/);
  });
});

describe('what the engine knows about a player\'s own company and the player does not', () => {
  const small = (): GameState => fresh({ args: () => [] });

  it('the result of a survey and of a search for a deposit stays hidden until it is in', () => {
    const s = small();
    expect(E.reviewSurvey(s)).toBeNull();
    expect(E.surveyLand(s, 0, 'M1')).toBeNull();
    expect(E.prospect(s, at(s, 'M1').id)).toBeNull();
    const survey = s.surveys!.at(-1)!, search = at(s, 'M1').prospect!;
    survey.grade = Number(`${MARK}1`); survey.reserve = Number(`${MARK}2`);
    search.site = Number(`${MARK}3`); search.reserve = Number(`${MARK}4`);
    s.rng = Number(`${MARK}`);
    s.credit!.target = Number(`${MARK}`) as 0;
    const v = playerView(s);
    expectClean(v);
    expect(v.me.land.searching.at(-1)).toMatchObject({ id: survey.id, weeksLeft: survey.ticksLeft });
    expect(v.me.facilities.find((f) => f.id === at(s, 'M1').id)!.search).toEqual({ weeksLeft: search.ticksLeft });
    survey.ticksLeft = 0; survey.grade = 0.625;
    expect(playerView(s).me.land.found.find((f) => f.id === survey.id)!.grade).toBe(0.625);
  });

  it('waiting orders show nothing that hangs on the dice they throw', () => {
    const stage = (rng: number): { view: string; rolls: string } => {
      const s = small(), staged = E.cloneWorld(s), mine = at(s, 'M1').id;
      staged.rng = rng;
      for (const o of [
        { type: 'build', args: { recipe: 'M1', city: 1 } }, { type: 'build', args: { recipe: 'F1', city: 0 } }, { type: 'reviewSurvey', args: {} },
        { type: 'surveyLand', args: { city: 1, id: 'M1', plots: 2 } }, { type: 'prospect', args: { id: mine } }, { type: 'setAskOffset', args: { product: 'F18', offset: 0.07 } },
      ]) expect(applyOrder(staged, o)).toBeNull();
      const view = playerView(s, staged), built = view.me.facilities.filter((f) => !s.facilities.some((x) => x.id === f.id));
      expect(built.map((f) => f.ground)).toEqual([null, null]);
      expect(view.me.facilities.find((f) => f.id === mine)!.ground!.found).toBe(at(s, 'M1').site);
      expect(Object.keys(view.me.products.F18!.settings).filter((k) => k.startsWith('pending'))).toEqual([]); // what waits is in `me.waiting`
      return { view: text(view), rolls: text([staged.facilities.slice(-2), staged.surveys]) };
    };
    const one = stage(1), two = stage(987654321);
    expect(one.rolls).not.toBe(two.rolls);
    expect(one.view === two.view).toBe(true);
  });

  it('waiting orders are seen in the player\'s own part only', () => {
    const s = small(), staged = E.cloneWorld(s);
    for (const o of [{ type: 'buyPlot', args: { city: 0, district: 'downtown', units: 5 } }, { type: 'openLane', args: { mode: 'air', a: 0, b: 2 } }, { type: 'renameCompany', args: { name: 'New Name' } }]) expect(applyOrder(staged, o)).toBeNull();
    const { me, ...rest } = playerView(s, staged), { me: before, ...asBefore } = playerView(s);
    expect(text(rest) === text(asBefore)).toBe(true);
    expect(me.company.name).toBe('New Name');
    expect(me.freight.lanes).toHaveLength(before.freight.lanes.length + 1);
  });
});

// --- shape ------------------------------------------------------------------------------------
const keys = (o: unknown): string[] => Object.keys(o as object).sort();
const list = (s: string): string[] => s.split(' ').sort();
describe('the shape of a view', () => {
  it('has the keys written down here and no others: add one only after deciding who may see it', () => {
    const v = playerView(fresh({ args: () => [], listed: true })), big = playerView(world()), them = big.companies[1], f = v.me.facilities[0], made = v.me.facilities.find((x) => x.recipe === 'M17')!;
    const s = world(), books = opened(s, s.rivals![0]), month = books.statements!.month!.current!;
    const sold = Object.values(big.market.products).find((p) => p.lastMonth?.rows.length)!.lastMonth;
    const shapes: [unknown, string][] = [
      [v, 'tick date me market cities companies land freight securities'],
      [v.me, 'company about waiting notices money quickStart facilities usedMachines products buying research licences researchSale stock execs land freight funding founder'],
      [v.me.company, 'id name rating life load frozen rejoining'],
      [v.me.about, 'mainCity marketShare marketShareBefore unitShare rough roughBefore'],
      [v.me.money, 'cash inventory cashLastWeek returnOnCapital tax creditLimit statements'],
      [f, 'prestige clearBelow lab id recipe level stance paused buildTicksLeft book accumDep machineWant lastUtil lastQuality lastNote laborValue maintFloor useOptional premium saasLive aiLive compLive winterFallow resting soilFloor chemCap autoProspect city count staffPct waitsForMachines automation normalCrew employees hours wages upgrades upgradeSlots ground crop search peaker machines retool value land costs results nextSlotAt hoursPerUnit space staffHint seatCost climate seasonDemand'],
      [f.hoursPerUnit, 'now normal'],
      [f.space, 'floor employees hours'],
      [v.me.facilities.find((x) => x.climate)!.climate, 'suits penalty'],
      [f.results.month, 'spent output materials wages maintenance depreciation propertyTax rent directCost contribution margin returnOnBook ticks'],
      [f.costs, 'upgrade automate features search sale'],
      [f.ground, 'found now soil soilCare deposit capacity unitCost'],
      [v.me.facilities.find((x) => x.ground?.soilCare)!.ground!.soilCare, 'wearYear yieldLost holdCost'],
      [made.ground!.unitCost, 'inputs materials royalty labor total price left'],
      [made.ground!.unitCost!.inputs[0], 'product qty bid cost'],
      [made.ground!.unitCost!.labor, 'hours perHour cost'],
      [made.machines, 'count groups hours normal offers product quality quote quoteNew ratedHours replaceBelow resale room unitsEach wear wearUndone working'],
      [Object.values(v.me.products)[0], 'stock stockByCity inWork lastWeek soldDirect boughtShare price priceByCity shelfPrice directPrice goingShelf ask shelf shipsHome bid settings sales marketing'],
      [v.me.products.M17!.ask, 'quality now'],
      [Object.values(v.me.products).find((p) => p.shelf)!.shelf, 'basis basisOf markup'],
      [v.me.buying[0], 'building parWeeks stockBy deliveredTo inputs'],
      [keys(Object.assign({}, ...v.me.buying.flatMap((b) => b.inputs))).reduce((a, k) => ({ ...a, [k]: 1 }), {}), 'product need needOfAll floor offers'],
      [v.me.facilities.find((x) => x.recipe === 'C5')!.prestige, 'kind now standard lowest room history clearance'],
      [v.me.facilities.find((x) => x.recipe === 'C5')!.prestige!.history[0], 'tick now standard'],
      [v.me.facilities.find((x) => x.recipe === 'C5')!.prestige!.clearance, 'below goods'],
      [big.cities[0].stores[0], 'store company standard prestige'],
      [v.me.stock, 'auto autoAllowed rows'],
      [v.me.stock.rows[0], 'user good kind target most onHand history forecast suggestion risk'],
      [v.me.stock.rows[0].target, 'min max'], [v.me.stock.rows[0].suggestion, 'min max'],
      [v.me.stock.rows[0].history[0], 'units ranOut'],
      [v.me.stock.rows[0].risk[0], 'week stock forecast missed missedValue tied cover'],
      [v.me.execs, 'pay seats'], [v.me.execs.seats[0], 'role title level pay nextPay lessPay fee severance wait lift effects'], [v.me.execs.seats[0].lift, 'span now next less'], [v.me.execs.seats[0].effects[0], 'id now soon next less'],
      [v.me.licences, 'offered taken'],
      [v.me.licences.taken.M17, 'why last total maxRoyalty minQuality most quality made units paid from offers'],
      [v.me.researchSale, 'own offers lots'],
      [v.me.quickStart, 'welcomeLeft finishNow sourceNow'],
      [v.me.quickStart.finishNow, 'refusal left items'],
      [v.me.quickStart.sourceNow, 'available wait free'],
      [v.me.land, 'units cities worth weekly idleUnits idleWeeksLeft holdings found listed offers searching survey'],
      [v.me.land.holdings.find((r) => r.empty)!.empty, 'cost cityPays refund fee deposit'],
      [v.me.land.survey, 'weeks from limit blocked options'],
      [v.land, 'finds offers'],
      [v.me.freight, 'carrier lanes terminals'],
      [v.me.funding, 'gradeName provisional score ratedScore rate baseRate spread unused limit debt debtCap room allDebt sizeCap borrowed standing autoCredit offers bondsHeld bondOrder shares drivers up down notches lineOn savingsLeft'],
      [v.me.funding.lineOn, 'assets stock'],
      [v.me.funding.autoCredit, 'allowed drawn used left owed lineFree lastWeek'],
      [v.me.funding.standing, 'inDefault missed overdraftWeeks defaultWeeks cureWeeks'],
      [v.me.founder, 'wealth investing skills closing closed paidIn takenOut'],
      [v.me.founder.wealth, 'companyValue ownStakeAt total income ownCash cashShare companyCash gain gainPct grantOwed dividendsHere entry rows moves'],
      [v.me.founder.wealth.entry, 'putIn paid free left'],
      [v.me.founder.investing.held.shares[0], 'key cost worth'],
      [v.me.founder.investing.held.bonds[0], 'id cost worth'],
      [v.me.funding.bondsHeld[0], 'id issuer gradeName couponBp weeksLeft face cost worth quarterly'],
      [big.market, 'phase baseRate finds products'],
      [Object.values(big.market.products)[0], 'price reference history cityPrices cityRange volume businessNeed shelfPrice adLift computerMakers lastMonth'],
      [sold, 'toTick units rough roughBefore rows'],
      [sold!.rows[0], 'company units share was avgPrice'],
      [big.cities[0], 'id name kind climate x y people coastal economy capacity districts stores terminals'],
      [big.cities[0].economy, 'wage unemployed companyJobs otherJobs governmentJobs basketGap benefit income ownerIncome owners spending demand governmentBought'],
      [them, 'id listed name kind products cities rating industry mainCity ageWeeks marketShare marketShareBefore unitShare summary'],
      [them.summary!, 'sharesNow priceNow worthless current prior opening months'],
      [them.summary!.current!, 'toTick monthsCovered revenue ebitda netIncome dividends debt cash totalAssets equity rating price'],
      [them.summary!.months[0], 'toTick revenue ebitda netIncome dividends debt cash totalAssets equity'],
      [books, 'company toTick statements soFar'],
      [books.soFar, 'monthsCovered sinceFounding statement openingBalance dividends changes'],
      [books.statements!, 'month quarter year'],
      [books.statements!.month!, 'current prior yearAgo'],
      [month, 'fromTick toTick income balance cashFlow'],
      [month.income, 'revenue cogs grossProfit wages maintenance sga freight rent depreciation execPay hiring severance ebit interest propertyTax disposal bondIncome pretax incomeTax netIncome'],
      [month.balance, 'cash inventory netPpe land surveys research goodwill bondsHeld totalAssets revolver overdraft taxLoan taxesPayable taxesDuePriorYear bonds bondInterest acquisitionLoan absenceLoan totalLiabilities paidIn retained equity'],
      [month.cashFlow, 'operating investing financing net'],
      [big.freight, 'index publicPrice lastWeek routes lanes'],
      [big.freight.lanes[0], 'id mode a b level owner room'],
      [big.securities, 'shares bonds'],
      [big.securities.shares[0], 'company rating price shares worthless yearChange dividendYield'],
      [big.securities.bonds[0], 'id issuer rating coupon yield weeksLeft price onOffer'],
    ];
    for (const [part, names] of shapes) {
      // Settings that are not set are left out of a building.
      if (part === f) expect(keys(part).filter((k) => !list(names).includes(k))).toEqual([]);
      else expect(keys(part)).toEqual(list(names));
    }
  });

  it('a field that is new in the engine does not show', () => {
    const s = world(), base = text(playerView(s));
    const add = (o: unknown, depth: number): void => {
      if (typeof o !== 'object' || o === null || depth > 3) return;
      for (const v of Object.values(o)) add(v, depth + 1);
      if (!Array.isArray(o) && Object.keys(o).some((k) => ['id', 'ledger', 'ticksLeft', 'wage', 'price', 'level', 'key'].includes(k))) bag(o).somethingNew = MARK;
    };
    add(s, 0);
    expect(bag(s).somethingNew).toBe(MARK);
    expect(bag(s.facilities[0]).somethingNew).toBe(MARK);
    expect(text(playerView(s)) === base).toBe(true);
  });

  it('gives the land prices of the land screen', () => {
    const s = world();
    for (const c of playerView(s).cities) expect(c.districts).toEqual(E.landView(s, c.id).districts.map((d) => ({ ...d, full: Number(d.full.toFixed(2)) })));
  });

  it('is plain JSON', () => {
    for (const s of [world(), E.newGame(3), fresh({ args: () => [], listed: true })]) { const v = playerView(s); expect(JSON.parse(text(v))).toStrictEqual(v); }
    const whole = { a: 1, b: { c: 2 } };
    expect(() => (pick as (o: object, ...k: string[]) => unknown)(whole, 'b')).toThrow(/plain values/);
    expect(pick({ a: Infinity, b: [NaN, -0] }, 'a', 'b')).toStrictEqual({ a: null, b: [null, 0] });
    expect(Object.keys(byProduct({ M1: 1, F1: 2, junk: 3 } as object, (n) => n))).not.toContain('junk');
  });

  it('is the same bytes for the same world and asker, and leaves the world as it was', () => {
    const s = world(), before = text(E.packState(s)), one = text(playerView(s));
    expect(text(playerView(s)) === one).toBe(true);
    expect(text(E.packState(s)) === before).toBe(true);
    expect(text(playerView(E.upgradeSave(JSON.parse(before) as GameState))) === one).toBe(true);
  });
});
