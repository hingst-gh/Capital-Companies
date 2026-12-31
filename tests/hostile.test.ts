/** What a player sends over the network can be anything. No order may break the books, leave a bad number, or make a later week throw. */
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import type { ProductId } from '../src/data/recipes.ts';

type Act = (s: GameState, ...args: unknown[]) => unknown;
const engine = E as unknown as Record<string, Act>;

function checkBooks(s: GameState): void {
  for (const c of E.companiesOf(s)) {
    E.assertBalanced(c.ledger);
    if (c.ledger.cash !== c.cf.operating + c.cf.investing + c.cf.financing) throw new Error('Cash and cash flows differ');
  }
  E.assertCapitalConserved(s);
}
/** What is wrong with a state now and over the next weeks, or null. */
function trouble(s: GameState, weeks: number): string | null {
  try {
    for (let w = 0; ; w++) {
      const bad = E.findBadNumbers(s);
      if (bad.length) return `week ${w}: ${bad.slice(0, 3).join('; ')}`;
      checkBooks(s);
      if (w === weeks) return null;
      E.advanceTick(s);
    }
  } catch (e) { return `throws: ${(e as Error).message}`; }
}
/** A good week: outside income on top of the week's own, and any tax bill paid. */
const goodWeeks = (s: GameState, n: number): void => {
  for (let i = 0; i < n; i++) {
    E.advanceTick(s);
    E.post(s.ledger, { cash: 1_500_000_00, revenue: -1_500_000_00 }, s.cf, 'operating');
    E.payTaxes(s);
  }
};

const rated = (s: GameState): void => { s.credit = { ...s.credit!, grade: 3, provisional: false }; };

const KINDS: ProductId[] = ['F1', 'M1', 'E3', 'C5', 'M17', 'T11', 'F18', 'M28'];
/**
 * A founder with a building of every sort that has settings, two years of profit, land, a terminal, a lane, a loan and bonds, next to one
 * quiet company that is for sale. One small realm: a week takes about a millisecond.
 */
function makeWorld(): GameState {
  const s = E.newGame(1, { rivals: false, personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 });
  const c = E.blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
  E.post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  E.linkRealm(s);
  for (const id of KINDS) expect(E.build(s, id, 0)).toBeNull();
  for (const f of s.facilities) if (f.machines) expect(E.setMachineWant(s, f.id, Math.min(2, E.machineRoom(f)))).toBeNull();
  goodWeeks(s, 112);
  s.founder!.clearances = ['ipo'];
  rated(s);
  expect(E.issueBond(c, bond(c))).toBeNull();
  expect(E.issueBond(s, bond(s))).toBeNull();
  goodWeeks(s, 1); // an offer sells in the week after
  expect(s.capital!.bonds.map((b) => b.issuer)).toEqual(['Quiet Co', 'you']);
  // The company holds a part of the quiet company's bond, bought from the investors at par.
  const lent = s.capital!.bonds[0], part = 50_000_00;
  E.post(s.ledger, { bondsHeld: part, cash: -part }, s.cf, 'investing');
  lent.held.pool -= part; lent.poolCost -= part; lent.held.companies = { you: part }; s.capital!.pool.cash += part;
  s.bondsOwned = { [lent.id]: { face: part, cost: part } };
  expect(E.buyBond(s, s.capital!.bonds[0].id, 100_000_00)).toBeNull();
  expect(E.buyShares(s, 'Quiet Co', 100)).toBeNull();
  expect(E.surveyLand(s, 0, 'F1')).toBeNull();
  goodWeeks(s, 4);
  expect(E.buyPlot(s, 0, 'downtown', 5)).toBeNull();
  expect(E.openTerminal(s, 'airport', 0)).toBeNull();
  goodWeeks(s, 4);
  expect(E.openLane(s, 'air', 0, 1)).toBeNull();
  expect(E.addFeature(s, at(s, 'M17').id, 'shipHome')).toBeNull();
  expect(E.borrow(s, 100_000_00)).toBeNull();
  E.post(s.ledger, { cash: 200_000_00, acquisitionLoan: -200_000_00 }, s.cf, 'financing');
  s.takeoverLoan = { ticksLeft: 100, rate: 0.05 };
  rated(s);
  expect(trouble(E.cloneWorld(s), 6)).toBeNull();
  return s;
}
/** The same founder after going public, with the waiting time between share deals over. */
function makeListed(from: GameState): GameState {
  const s = E.cloneWorld(from), shares = E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew + 1000;
  expect(E.goPublic(s, { newShares: shares, founderShares: 0 })).toBeNull();
  goodWeeks(s, F.shareGapWeeks);
  rated(s);
  return s;
}
const bond = (c: GameState) => { const o = { face: 200_000_00, termTicks: F.bondTerms[0], couponBp: 0, mode: 'partial' as const }; return { ...o, couponBp: E.bondQuote(c, o).floorBp + 25 }; };
const at = (s: GameState, id: ProductId) => s.facilities.find((f) => f.recipe === id)!;

interface Order {
  /** Arguments that work, so that a bad one put in place of any of them gets as far as it can. */
  args: (s: GameState) => unknown[];
  listed?: boolean;
  /** What the world lacks for the order to work. */
  prepare?: (s: GameState) => void;
  /** Any text will do. */
  text?: boolean;
}
const on = (id: ProductId, ...rest: unknown[]): Order => ({ args: (s) => [at(s, id).id, ...rest] });
const plain = (...args: unknown[]): Order => ({ args: () => args });
/**
 * Every order a player can give. Left out on purpose are arguments that are not the player's to send: `realm` of `callBond` and `sellHeldBond`, `owner` of
 * `buyback` and `forced` of `resetCompany`. A server must not pass those on.
 */
const ORDERS: Record<string, Order | Order[]> = {
  build: [plain('F18', 0, { district: 'downtown', tenure: 'rent' }), { args: (s) => ['F18', 0, { plotId: s.plots![0].id }] }],
  upgrade: on('F18'), automate: on('M17'), addFeature: [on('F18', 'computerization'), on('M17', 'machineRoom', 'shipHome')], removeFeature: on('M17', 'shipHome'),
  setMachineWant: on('M17', 1), setMachineLimits: on('M17', { minQ: 20, maxPrice: 5_000_000_00 }), setReplaceBelow: on('M17', 30), replaceMachines: on('M17', 1), sellMachine: on('M17'),
  divest: on('F18', 1), setSoilCare: on('F1', { floor: 0.5, cap: 1000_00, winterFallow: true }), prospect: [on('M1'), on('M1', true)], setPeaker: on('E3', true, 5000),
  configure: ['F18', 'M17', 'F1', 'C5'].map((id) => on(id as ProductId, { staffPct: 90, stance: 'elite', paused: false, maintFloor: 0.8, useOptional: true })),
  setSaas: on('T11', 20), setCityAskOffset: plain('F18', 0, 0.05),
  setAskPrice: [plain('F18', 5000), plain('M17', 5000)], setAskOffset: [plain('F18', 0.02), plain('M17', 0.02)], setParWeeks: plain('M17', 3),
  setBuyLimit: [plain('M17', 'M4', { maxPrice: 1000, minQ: 20 }), plain('C5', 'M17', { maxPrice: 1000, minQ: 20 })], setStockWeeks: plain('M17', 3),
  setShelf: [plain('M17', { markup: 0.3 }), plain('M17', { price: 9000 })], setMarketing: plain('M17', 500_00), setDirect: plain('M17', { on: true, markup: 0.3 }),
  setSell: plain('M17', true), setAllowImport: plain('M17', true),
  borrow: plain(1000_00), repay: plain(1000_00), inject: [plain(1000_00), { args: () => [100_000_00], listed: true }], payDividend: [plain(1000_00), { args: () => [1000_00], listed: true }],
  payTaxes: { args: () => [], prepare: (s) => { E.post(s.ledger, { incomeTax: 1000_00, taxesDuePriorYear: -1000_00 }); } },
  renameCompany: { args: () => ['Some Name'], text: true },
  buyPlot: [plain(0, 'downtown', 5, 'buy'), plain(0, 'downtown', 5, 'rent')], sellPlot: { args: (s) => [s.plots![0].id] },
  // The world has a round that waits for its review, which has to be closed before the next.
  surveyLand: { args: () => [0, 'M1', 2], prepare: (s) => { E.reviewSurvey(s); } },
  reviewSurvey: (['buy', 'rent'] as const).map((tenure) => ({ args: (s) => [s.surveys!.map((x) => ({ id: x.id, tenure }))] })),
  takeListed: (['buy', 'rent'] as const).map((tenure) => ({ args: (s) => [s.listed![0].id, tenure], prepare: (s) => { E.reviewSurvey(s); } })),
  askForPlot: { args: (s) => [s.plots![0].id, 50_000_00] },
  buyOffer: { args: (s) => [1, s.rivals![0].plots![0].id], prepare: (s) => { const c = s.rivals![0]; expect(E.buyPlot(c, 0, 'outskirts', 20)).toBeNull(); expect(E.askForPlot(c, c.plots![0].id, 40_000_00)).toBeNull(); } },
  openTerminal: [plain('airport', 1, { levels: 2, tenure: 'rent' }), plain('airport', 1, { levels: 2, tenure: 'buy' })],
  expandTerminal: { args: (s) => [E.terminalsOf(s)[0].id, 2, 'rent'] }, closeTerminal: { args: (s) => [E.terminalsOf(s)[0].id] },
  openLane: plain('air', 0, 2), closeLane: { args: (s) => [E.lanesOf(s)[0].id] },
  issueBond: { args: (s) => [bond(s)] }, callBond: { args: (s) => [s.capital!.bonds[1].id] },
  setBondOrder: { args: () => [{ minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 1_000_000_00, maxTerm: F.bondTerms[1], limit: 500_000_00, perIssuer: 200_000_00 }] },
  withdrawOffer: { args: (s) => [s.capital!.offers![0].id], prepare: (s) => { expect(E.issueBond(s, bond(s))).toBeNull(); } },
  sellHeldBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] },
  buyBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] }, sellBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] },
  buyShares: plain('Quiet Co', 100, { confirmTakeover: true }), sellShares: plain('Quiet Co', 50),
  goPublic: { args: (s) => [{ newShares: E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew + 1000, founderShares: 10 }] },
  followOn: { args: () => [1000], listed: true }, sellFounderShares: { args: () => [1000], listed: true }, buyback: { args: () => [100, 0.2], listed: true },
  enroll: plain('MANUFACTURING_LOGISTICS', 1), repayTakeoverLoan: plain(1000_00),
  resetCompany: plain({ give: 0.5, weights: { workforce: 1, footprint: 2, vertical: 3 }, injection: 100_000_00 }),
};
/** Exports with the shape of an order that only other engine code calls, or that only answer a question. */
const NOT_ORDERS = [
  'companyNameRefusal', 'landError', 'takeoverRefusal', 'dividendRefusal', 'bidRefusal', 'bondOrderRefusal', 'offerRefusal', 'surveyBlock',
  'buyFromCompany', // the sale itself, between two companies the engine has looked up; a player names the seller by number in `buyOffer`
  'injectForShares', 'payDividendProRata', // steps of `inject` and `payDividend`, which check the amount
  'sellToBidder', // off (`F.aiTakeovers`); tested by itself below
];

const NUMBERS = [NaN, Infinity, -Infinity, -1, 0, 1e308, -1e308, 1.5, Number.MAX_SAFE_INTEGER, 1e13, 1e11];
const HOSTILE: unknown[] = [...NUMBERS, '5', '0', '', 'zzz', 'constructor', '__proto__', 'length', null, undefined, {}, [], [1], true];
const show = (x: unknown): string => (typeof x === 'number' || x === undefined ? String(x) : JSON.stringify(x, (_, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)));
/** Every way to put a hostile value in place of one argument, or of one field of a settings object. `good` is the value it replaces. */
function variants(args: unknown[]): { args: unknown[]; good: unknown; bad: unknown }[] {
  const out: { args: unknown[]; good: unknown; bad: unknown }[] = [];
  const spots = (x: unknown, rebuild: (v: unknown) => unknown[]): void => {
    for (const bad of HOSTILE) out.push({ args: rebuild(bad), good: x, bad });
    if (typeof x === 'object' && x !== null) for (const [k, v] of Object.entries(x)) spots(v, (y) => rebuild(Array.isArray(x) ? x.map((z, i) => (String(i) === k ? y : z)) : { ...x, [k]: y }));
  };
  args.forEach((x, i) => spots(x, (v) => args.map((a, j) => (j === i ? v : a))));
  return out;
}
/** A value no order may take here: the wrong type, or a number that is none. Leaving something out, null, and an empty list in place of a list may be fine. */
const mustRefuse = (good: unknown, bad: unknown, text?: boolean): boolean => bad !== undefined && bad !== null
  && (typeof bad !== typeof good || (Array.isArray(bad) && !(Array.isArray(good) && !bad.length)) || (typeof bad === 'number' && !Number.isFinite(bad)) || (typeof bad === 'string' && !text));

let world: GameState | null = null, listed: GameState | null = null;
const fresh = (o: Order): GameState => {
  world ??= makeWorld();
  if (o.listed) listed ??= makeListed(world);
  const s = E.cloneWorld(o.listed ? listed! : world);
  o.prepare?.(s);
  return s;
};

describe('orders that broke the realm before', () => {
  const cases: [string, (s: GameState) => unknown][] = [
    ['setAskOffset NaN', (s) => E.setAskOffset(s, 'F18', NaN)],
    ['setAskPrice as text', (s) => E.setAskPrice(s, 'F18', 'x' as unknown as number)],
    ['configure staffPct NaN', (s) => E.configure(s, at(s, 'F18').id, { staffPct: NaN })],
    ['configure unknown stance', (s) => E.configure(s, at(s, 'F18').id, { stance: 'zzz' as 'elite' })],
    ['inject NaN', (s) => E.inject(s, NaN)],
    ['build an unknown product', (s) => E.build(s, 'ZZ' as ProductId)],
    ['rent land without end', (s) => E.buyPlot(s, 0, 'downtown', 1e15, 'rent')],
  ];
  it.each(cases)('%s is refused and changes nothing', (_, act) => {
    const s = fresh({ args: () => [] }), before = E.cloneWorld(s);
    expect(act(s)).toEqual(expect.any(String));
    expect(s).toEqual(before);
    expect(trouble(s, 4)).toBeNull();
  });
});

describe('hostile orders', () => {
  it('lists every order the engine has', () => {
    const dir = new URL('../src/engine/', import.meta.url), found: string[] = [];
    for (const file of readdirSync(dir)) for (const m of readFileSync(new URL(file, dir), 'utf8').matchAll(/^export function (\w+)\(.*\): (?:Result|string \| null) \{/gm)) found.push(m[1]);
    expect(found.length).toBeGreaterThan(50);
    expect(found.filter((x) => x in engine && !(x in ORDERS) && !NOT_ORDERS.includes(x))).toEqual([]);
    expect([...Object.keys(ORDERS), ...NOT_ORDERS].filter((x) => !found.includes(x))).toEqual([]);
  });

  it.each(Object.keys(ORDERS))('%s', (name) => {
    const wrong: string[] = [];
    for (const o of [ORDERS[name]].flat()) {
      const start = fresh(o), good = o.args(start), ok = E.cloneWorld(start);
      expect(engine[name](ok, ...good), `${name} with good arguments`).toBeNull();
      expect(trouble(ok, 6)).toBeNull();
      for (const v of variants(good)) {
        const s = E.cloneWorld(start), call = `${name}(${v.args.map(show).join(', ')})`;
        let r: unknown;
        try { r = engine[name](s, ...v.args); } catch (e) { wrong.push(`${call} throws ${(e as Error).message}`); continue; }
        if (typeof r === 'string') { if (!r || !isDeepStrictEqual(s, start)) wrong.push(`${call} was refused (${r}) and changed the state`); continue; }
        if (r !== null) { wrong.push(`${call} returned ${String(r)}`); continue; }
        if (mustRefuse(v.good, v.bad, o.text)) { wrong.push(`${call} was taken`); continue; }
        const t = trouble(s, 6);
        if (t) wrong.push(`${call} was taken: ${t}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses a sale to a bidder with bad terms before anything changes hands', () => {
    const s = fresh({ args: () => [], listed: true }), before = E.cloneWorld(s);
    for (const opts of [null, 5, { injection: NaN }, { weights: { vertical: 'x' } }]) expect(engine.sellToBidder(s, 'Quiet Co', opts)).toEqual(expect.any(String));
    expect(s).toEqual(before);
  });

  it('keeps a whole realm running when every order it takes is as extreme as it can be', () => {
    const start = E.newGame(1, { personalCash: 60_000_000_00, injection: 30_000_000_00 });
    for (const id of KINDS) E.build(start, id, 0);
    for (const f of start.facilities) if (f.machines) E.setMachineWant(start, f.id, Math.min(2, E.machineRoom(f)));
    E.advance(start, 8);
    const settings = Object.keys(ORDERS).filter((n) => n.startsWith('set') || n === 'configure');
    for (const x of [-1, 0, 1.5, 1e11, 1e13]) {
      const s = E.cloneWorld(start);
      for (const name of settings) for (const o of [ORDERS[name]].flat()) for (const v of variants(o.args(s))) if (v.bad === x) engine[name](s, ...v.args);
      expect(trouble(s, 8), `every setting at ${x}`).toBeNull();
    }
  });
});

describe('the guarded tick', () => {
  it('gives the same week as the plain tick and leaves the state it was given alone', () => {
    const s = E.newGame(3);
    E.build(s, 'F18');
    E.advance(s, 2);
    const before = E.cloneWorld(s), plain = E.cloneWorld(s), r = E.tryAdvanceTick(s);
    E.advanceTick(plain);
    expect(r.ok && isDeepStrictEqual(r.state, plain)).toBe(true);
    expect(isDeepStrictEqual(s, before)).toBe(true);
    expect(r.ok && E.tryAdvanceTick(r.state).ok).toBe(true);
  });

  const spoil: [string, (s: GameState) => void, RegExp][] = [
    ['a price that is no number', (s) => { s.policy.F18!.askOffset = NaN; }, /NaN/],
    ['a crew that is no number', (s) => { at(s, 'F18').staffPct = NaN; }, /NaN/],
    ['personal cash that is no number, which the tick itself does not notice', (s) => { s.personal.cash = NaN; }, /personal\.cash is NaN/],
    ['half a cent', (s) => { s.personal.cash += 0.5; }, /personal\.cash/],
    ['a ledger that does not balance', (s) => { s.ledger.cash += 1; }, /out of balance/],
    ['a computer-run company out of balance', (s) => { s.rivals![0].ledger.cash += 1; }, /out of balance/],
    ['shares nobody holds', (s) => { s.capital!.listings[0].shares += 1; }, /not fully held/],
    ['a building of an unknown kind', (s) => { at(s, 'M1').recipe = 'ZZ' as ProductId; }, /./],
  ];
  it.each(spoil)('refuses a week with %s and keeps the week before', (_, act, why) => {
    const s = fresh({ args: () => [] });
    act(s);
    const before = E.cloneWorld(s), r = E.tryAdvanceTick(s);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(why) });
    expect(isDeepStrictEqual(s, before)).toBe(true);
    // A week that failed leaves nothing behind that could spoil another realm's.
    expect(E.tryAdvanceTick(fresh({ args: () => [] })).ok).toBe(true);
  });
});
