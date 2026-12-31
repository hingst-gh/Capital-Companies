/** What a player may see of a world, and above all what they may not. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import { companyView, meView, playerView, publicView } from '../src/server/views/index.ts';
import { byProduct, pick } from '../src/server/views/plain.ts';
import { OTHER_COMPANY } from '../src/server/views/rules.ts';
import { at, fresh } from './orderCases.ts';

const text = (v: unknown): string => JSON.stringify(v);
type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => v as Bag;

let played: GameState;
beforeAll(() => { played = E.runBot('Manager', E.strategies.manager(true), 104, { seed: 1 }).state; }, 120_000);
const world = (): GameState => E.cloneWorld(played);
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
  schema: true, tick: true, cities: true, econ: true, gov: true, market: true, capital: true, haul: true, shelf: true, adLift: true, wanted: true, offered: true, realmNeeds: true,
  realmMakers: true, realmSites: true, firstSale: true, orphaned: true, trades: true, otherJobs: true, basketGap: true, popBase: true, popExtra: true, standIns: true,
  owners: true, ground: true, listed: true, nextListedId: true, usualIdle: true,
};
/**
 * The paths of a company that others may read something from. Everything else in it is private, whatever is added later:
 * a new field gets a mark by itself.
 */
const PUBLIC = [
  /^companyName$/, /^ai\.name$/, // its name
  /^facilities\.\d+\.(recipe|city|buildTicksLeft)$/, // products and cities, once a building is finished
  /^credit\.grade$/, // an index, shown as the rating
  /^policy\.\w+\.(askPrice|askOffset|cityAsk\.\d+|cityOffset\.\d+)$/, /^inv\.\w+\.quality$/, // the offers it makes this week
  /^flows\.\w+\.avgPrice$/, // what its goods went for last week
  /^plots\.0\.(city|district|owned|since|ask|find\.(recipe|grade|reserve))$/, // the land `privateDealings` puts up for sale
];
const isShared = (path: string): boolean => Object.hasOwn(SHARED, path.split('.')[0]) || path === 'rivals';
const STATEMENTS = /^history\.\d+\.(tick|ledger|cf)/;

/** Gives a company what most have none of: bonds of others and on offer, a standing order, a survey, empty land. The first plot is for sale, the second is not. */
function privateDealings(c: GameState): void {
  const w = E.worldOf(c), key = E.keyOf(c), land = { city: 0, district: 'outskirts' as const, owned: 5, cost: 1, rented: 0, rent: 0, since: w.tick };
  c.bondsOwned = { 999: { face: 1, cost: 1 } };
  c.bondOrder = { minCouponBp: 1, worstGrade: 6, minFace: 0, maxFace: 1, maxTerm: 1, limit: 1, perIssuer: 1, spent: 0 };
  c.surveys = [{ id: 1, city: 0, recipe: 'M1', fee: 1, ticksLeft: 1, grade: 0.5, reserve: 1 }]; c.surveyLimit = 2; c.nextSurveyId = 2;
  const find = { recipe: 'M1' as const, grade: 0.5, reserve: 1000, fee: 1 };
  c.plots = [{ ...land, id: 1, ask: 1000_00, from: 'x', paid: 1, find }, { ...land, id: 2, from: 'x', paid: 1, find: { ...find } }]; c.nextPlotId = 3;
  (w.capital!.offers ??= []).push({ id: 999, issuer: key, size: 1, face: 1, couponBp: 1, termTicks: 1, mode: 'all', posted: 1 });
  for (const b of w.capital!.bonds) if (b.issuer === key) b.held.companies = { somebody: 1 };
  listing(c).held.others = 1;
}
/** Marks all that is private about a company, in its own state and in the books it shares with others. */
function plantAll(c: GameState): Planted {
  privateDealings(c);
  const done = { count: 0 }, listed = E.isPublic(c), key = E.keyOf(c), w = E.worldOf(c);
  plant(c, (p) => isShared(p) || PUBLIC.some((r) => r.test(p)) || (listed && STATEMENTS.test(p)), done);
  const x = listing(c);
  plant(x, (p) => ['key', 'shares', 'held.pool', 'held.personal', 'pressure', 'fair'].includes(p) || /^history\./.test(p), done);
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

  it.each(['listed', 'private'] as const)('is nowhere in the view of any player, when the company is %s', (how) => {
    // Today one person plays in a world. Once there can be more, each looks and each is looked at.
    for (let a = 0; a < E.humansOf(played).length; a++) for (let i = 0; i < E.companiesOf(played).length; i++) {
      if (E.companiesOf(played)[i] === E.humansOf(played)[a]) continue;
      const s = world(), asker = E.humansOf(s)[a], other = E.companiesOf(s)[i];
      listing(other).public = how === 'listed';
      expect(plantAll(other).count).toBeGreaterThan(500);
      const view = playerView(asker);
      expectClean(view);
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
    expect(quiet).toEqual(expect.arrayContaining(['rng', 'personal', 'exceptions', 'tax', 'bondsOwned', 'bondOrder', 'surveys', 'surveyLimit', 'plots']));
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
    const food = s.rivals!.find((c) => c.ai!.name === 'Ironvale Foods')!;
    food.facilities.push({ ...structuredClone(food.facilities[0]), id: 9999, recipe: 'M1', city: 0, buildTicksLeft: 3 });
    expect(companyView(food).products).not.toContain('M1');
  });

  it('its statements are for all once it is listed, without its cash', () => {
    const s = world(), c = s.rivals![0], x = listing(c);
    expect(x.public).toBe(true);
    const shown = companyView(c).statements!;
    expect(shown.length).toBeGreaterThanOrEqual(3);
    expect(shown[0].income.revenue).toBeGreaterThan(0);
    expect(shown.every((q) => q.toTick - q.fromTick === 12 && q.toTick % 12 === 0)).toBe(true);
    expect(Object.keys(shown[0])).toEqual(['fromTick', 'toTick', 'income', 'balance']);
    expect(shown[0].balance).not.toHaveProperty('cash');
    x.public = false;
    expect(companyView(c)).toMatchObject({ listed: false, statements: null, name: c.ai!.name, kind: 'computer', rating: { grade: expect.any(String) } });
    expect(companyView(s)).toMatchObject({ kind: 'human', statements: null });
    const rules = OTHER_COMPANY as Record<string, string>;
    try { rules.statementCash = 'listed'; x.public = true; expect(companyView(c).statements![0].balance).toHaveProperty('cash'); } finally { rules.statementCash = 'never'; }
  });

  it('what a listed company has in surveys, in bonds and from them does not show in its statements', () => {
    const s = world(), c = s.rivals![0], base = text(companyView(c));
    for (const h of c.history) { h.ledger.cash -= 700; h.ledger.surveys += 300; h.ledger.bondsHeld += 400; }
    const last = c.history.at(-1)!.ledger;
    expect(last.bondsHeld).toBeGreaterThanOrEqual(400);
    expect(text(companyView(c)) === base).toBe(true);
    c.history.forEach((h, i) => { h.ledger.bondIncome -= i * 50; h.ledger.disposal += i * 50; });
    expect(text(companyView(c)) === base).toBe(true);
  });

  it('a standing order for bonds does not show, not even in what a bond on offer is likely to sell', () => {
    const s = fresh({ args: () => [] }), other = s.rivals![0];
    const couponBp = E.bondQuote(s, { face: 200_000_00, termTicks: 240, couponBp: 0, mode: 'partial' }).floorBp + 25;
    expect(E.issueBond(s, { face: 1_000_000_000_00, termTicks: 240, couponBp, mode: 'partial' })).toBeNull();
    other.ai!.player = true;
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

  it('is refused when two companies answer to one name, since the books could not tell them apart', () => {
    const s = world();
    s.rivals![1].ai!.name = E.nameOf(s.rivals![0]);
    expect(() => playerView(s)).not.toThrow();
    delete s.rivals![0].ai; // a second person: until ids are stable, both are 'you'
    if (E.keyOf(s.rivals![0]) === E.keyOf(s)) expect(() => playerView(s)).toThrow(/does not belong to one company/);
    expect(() => meView(s.rivals![1])).toThrow(/Only a person/);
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
      expect(view.me.products.F18!.settings.pendingAskOffset).toBe(0.07);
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
    const v = playerView(fresh({ args: () => [], listed: true })), big = playerView(world()), them = big.companies[1], f = v.me.facilities[0];
    const shapes: [unknown, string][] = [
      [v, 'tick date me market cities companies land freight securities'],
      [v.me, 'company notices money facilities products buying land freight funding founder'],
      [v.me.company, 'id name rating load'],
      [v.me.money, 'cash inventory cashLastWeek returnOnCapital tax creditLimit statements'],
      [f, 'id recipe level stance paused buildTicksLeft book accumDep machineWant lastUtil lastQuality lastNote laborValue maintFloor useOptional saasLive aiLive compLive winterFallow resting soilFloor chemCap autoProspect city count staffPct automation normalCrew employees hours wages upgrades upgradeSlots ground crop search peaker machines value land results'],
      [f.ground, 'found now soil deposit capacity'],
      [Object.values(v.me.products)[0], 'stock stockByCity inWork lastWeek soldDirect price priceByCity shelfPrice directPrice shipsHome bid settings sales marketing'],
      [v.me.buying[0], 'building parWeeks deliveredTo inputs'],
      [v.me.land, 'units cities worth weekly idleUnits idleWeeksLeft holdings found listed searching survey'],
      [v.me.land.survey, 'weeks from limit blocked options'],
      [v.land, 'finds offers'],
      [v.me.freight, 'carrier lanes terminals'],
      [v.me.funding, 'gradeName provisional score ratedScore rate baseRate spread unused limit debt debtCap room allDebt sizeCap borrowed offers bondsHeld bondOrder shares drivers up down notches'],
      [v.me.founder, 'wealth investing skills closing paidIn takenOut'],
      [v.me.funding.bondsHeld[0], 'id issuer gradeName couponBp weeksLeft face cost worth quarterly'],
      [big.market, 'phase baseRate finds products'],
      [Object.values(big.market.products)[0], 'price history cityPrices volume businessNeed shelfPrice adLift computerMakers sellers'],
      [big.cities[0], 'id name kind climate x y people coastal economy capacity districts terminals'],
      [big.cities[0].economy, 'wage unemployed companyJobs otherJobs governmentJobs basketGap benefit income ownerIncome owners spending demand governmentBought'],
      [them, 'id listed name kind products cities rating statements'],
      [them.statements![0], 'fromTick toTick income balance'],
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
    for (const c of playerView(s).cities) expect(c.districts).toEqual(E.landView(s, c.id).districts);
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
