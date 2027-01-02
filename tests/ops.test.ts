import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import * as O from '../src/ops/index.ts';
import type { BuildingRow, CompanyRow, FounderRow, OpsEvent, ProductRow, TickRecord } from '../src/ops/index.ts';

const R = O.DEFAULT_RULES;
const packed = (s: GameState): string => JSON.stringify(E.packState(s));

// --- hand-made records -----------------------------------------------------------------------
const spans = (v: number) => ({ workforce: v, footprint: v, vertical: v });
const founder = (id: string, o: Partial<FounderRow> & { level?: number } = {}): FounderRow => {
  const { level = 10, ...rest } = o;
  return { id, companyKey: `co-${id}`, netWorth: 700_000_00, personalCash: 0, securities: 0, skills: spans(level), speed: spans(1), resets: 0, forcedResets: 0, grantOutstanding: 0, tuition: 0, runStart: 0, joined: 0, weeksAtCap: 0, load: 0.5, ...rest };
};
const company = (key: string, o: Partial<CompanyRow> = {}): CompanyRow =>
  ({ key, human: true, cash: 0, assets: 100, liabilities: 0, equity: 100, revenue: 0, netIncome: 0, buildings: 1, tiers: ['a'], recipes: 1, overdraft: 0, balanced: true, ...o });
const building = (recipe: string, share: number, o: Partial<BuildingRow> = {}): BuildingRow =>
  ({ companyKey: 'co-a', id: 1, recipe, ageTicks: 100, book: 1_000_000_00, contributionYear: Math.round(share * 1_000_000_00), ticksCovered: 48, ...o });
const product = (o: Partial<ProductRow> = {}): ProductRow => ({ id: 'M5', price: 130, trailingPrice: 100, offered: 1000, wanted: 1000, sold: 1000, sellers: [{ key: 'co-a', units: 700 }, { key: 'co-b', units: 300 }], ...o });
const rec = (tick: number, o: Partial<TickRecord> = {}): TickRecord => ({ tick, founders: [], companies: [], buildings: [], products: [], events: [], ...o });
/** Records from `from` to `to`, each made by `make`. */
const span = (from: number, to: number, make: (tick: number) => Partial<TickRecord> = () => ({})): TickRecord[] =>
  Array.from({ length: to - from + 1 }, (_, i) => rec(from + i, make(from + i)));
/** One record with two or more human companies and a computer-run one, holding these events. */
const withEvents = (events: OpsEvent[], tick = 100): TickRecord[] =>
  [rec(tick, { founders: ['a', 'b', 'c', 'd', 'e'].map((x) => founder(x)), companies: [...['a', 'b', 'c', 'd', 'e'].map((x) => company(`co-${x}`)), company('Robot', { human: false })], events })];
const reset = (f: string, tick: number, forced = false): OpsEvent => ({ kind: 'reset', tick, founder: f, forced, growth: 0.05, points: 0.02, payout: 0, given: 0, tax: 0 });
const grant = (f: string, tick: number, amount = 100_000_00): OpsEvent => ({ kind: 'grant', tick, founder: f, amount });
const trade = (seller: string, buyer: string, price: number, units: number, tick = 100): OpsEvent => ({ kind: 'trade', tick, seller, buyer, product: 'M5', units, price, market: 100_00 });
const loan = (lender: string, borrower: string, face: number, o: { tick?: number; couponBp?: number } = {}): OpsEvent => ({ kind: 'loan', tick: 100, lender, borrower, face, couponBp: 600, marketBp: 600, ...o });
const shares = (company: string, fractionBought: number, fractionHeldAfter: number, tick = 100): OpsEvent => ({ kind: 'shares', tick, buyer: 'a', company, fractionBought, fractionHeldAfter, price: 1, market: 1 });
const goalOf = (id: string, records: TickRecord[]) => O.GOALS.find((g) => g.id === id)!.measure(records, R);

// --- real games ------------------------------------------------------------------------------
function play(seed: number, ticks: number, hold = false): { s: GameState; records: TickRecord[] } {
  const s = E.newGame(seed), bot = E.rideCap(E.strategies.founder(() => true), false), records = [O.recordTick(s)];
  for (let t = 1; t <= ticks; t++) {
    bot(s);
    for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, E.normalMachines(f.recipe, f.level));
    const from = performance.now();
    E.advanceTick(s);
    records.push(O.recordTick(s, records.at(-1), performance.now() - from));
    // Once, after a week at the cap.
    const fo = E.founderOf(s);
    if (hold && !fo.resets.length && fo.run.weeksAtCap >= 28) E.resetCompany(s, { injection: Math.max(0, s.personal.cash + E.resetPreview(s).payout - 60_000_00) });
  }
  return { s, records };
}
const games = new Map<number, ReturnType<typeof play>>();
const game = (seed: number) => { let g = games.get(seed); if (!g) games.set(seed, g = play(seed, 240)); return g; };

describe('records from today\'s game', () => {
  it('raises no false alarm on an ordinary game, and the report stays short', () => {
    for (const seed of [1, 2]) {
      const { records } = game(seed), report = O.buildReport(records);
      expect(report.flags).toEqual([]);
      expect(report.goals.filter((g) => g.status === 'breach')).toEqual([]);
      for (const id of ['books-balance', 'tick-under-5-min']) expect(report.goals.find((g) => g.id === id)!.status).toBe('ok');
      expect(O.reportText(report).split('\n').length).toBeLessThan(80);
      expect(JSON.parse(O.reportJson(report)).to).toBe(240);
    }
  });
  it('sees one reset after a week at the cap and does not call it farming', () => {
    const { s, records } = play(1, 240, true);
    expect(E.founderOf(s).resets.length).toBe(1);
    const events = records.flatMap((r) => r.events).filter((e) => e.kind === 'reset');
    expect(events.length).toBe(1);
    expect(events[0].tick).toBe(E.founderOf(s).resets[0].tick);
    expect(O.runExploitChecks(records, R)).toEqual([]);
  });
  it('reads the state without changing it, gives the same record twice, and takes building rows as asked', () => {
    const { s, records } = game(1), was = packed(s), prev = records.at(-2);
    const a = O.recordTick(s, prev), b = O.recordTick(s, prev);
    expect(a).toEqual(b);
    expect(packed(s)).toBe(was);
    expect(s.tick % 4).toBe(0);
    expect(a.buildings.length).toBe(s.facilities.length);
    expect(O.recordTick(s, prev, undefined, { buildings: 'none' }).buildings).toEqual([]);
    expect(records.filter((r) => r.tick % 4 !== 0).every((r) => r.buildings.length === 0)).toBe(true);
    expect(O.recordTick(s, prev, undefined, { buildings: 'all' }).buildings).toEqual(a.buildings);
    const me = a.companies.find((c) => c.human)!, old = a.buildings.find((x) => x.ageTicks >= 48)!, f = s.facilities.find((x) => x.id === old.id)!;
    expect(me.assets).toBe(me.liabilities + me.equity);
    expect(a.founders[0].netWorth).toBe(E.founderNetWorth(s));
    expect(old.contributionYear).toBe(E.siteResult(s, f, s.tick - 48, s.tick).contribution);
    expect(a.companies.length).toBe(E.companiesOf(s).length);
    // A founder record missing from an old save is not created by reading.
    const bare = O.copyWorld(s); delete bare.founder;
    O.recordTick(bare);
    expect(bare.founder).toBeUndefined();
  });
  it('reports a failure with its grant, and books that do not balance', () => {
    const s = E.newGame(3, { rivals: false }), first = O.recordTick(s);
    s.personal.cash = 0;
    E.windUpPlayer(s);
    const r = O.recordTick(s, first), given = E.founderOf(s).run.grant ?? 0;
    expect(r.events[0]).toMatchObject({ kind: 'reset', forced: true });
    expect(r.founders[0].forcedResets).toBe(1);
    expect(given).toBeGreaterThan(0);
    expect(r.events[1]).toMatchObject({ kind: 'grant', amount: given });
    s.ledger.cash += 1;
    expect(O.recordTick(s, r).companies[0].balanced).toBe(false);
  });
});

describe('goals', () => {
  it('return-10: ok, drift, too little data, and the latest record that has buildings', () => {
    // One company owns the buildings. Over the year before, it kept `keep` of their combined result after tax and paid `admin` as its admin charge.
    const world = (rows: BuildingRow[], keep = 1, admin = 0) => {
      const made = rows.reduce((a, b) => a + b.contributionYear, 0);
      return [rec(52, { companies: [company('co-a')] }), rec(100, { companies: [company('co-a', { netIncome: Math.round(made * keep), admin })], buildings: rows }), rec(101)];
    };
    const at = (...shares: number[]) => world(['M5', 'F7', 'C1', 'M20', 'F1'].map((id, i) => building(id, shares[i] ?? shares[0], { id: i })));
    const ok = goalOf('return-10', at(0.1, 0.11, 0.09, 0.1, 0.12));
    expect(ok).toMatchObject({ status: 'ok', value: 0.1, sample: 5 });
    expect(goalOf('return-10', at(0.2)).status).toBe('drift');
    // The middle is right but too many kinds are far off.
    const wild = goalOf('return-10', at(0.1, 0.3, 0.1, 0.01, 0.1));
    expect(wild.status).toBe('drift');
    expect(wild.rows!.length).toBe(2);
    expect(wild.rows![0].value).toBeCloseTo(0.3);
    // Built up from the ledger: the company kept 60% of a 10% building result after tax, and its admin charge of 2% of
    // cost comes back at what it cost after tax (75%), so the building reads 6% + 1.5% = 7.5%; after everything, 6%.
    const one = goalOf('return-10', world([building('M5', 0.1)], 0.6, 20_000_00));
    expect(one).toMatchObject({ status: 'no-data', sample: 1 });
    expect(one.value).toBeCloseTo(0.075);
    expect(one.detail).toContain('6.0%');
    // In a losing year no tax was saved, so the whole charge comes back.
    expect(goalOf('return-10', world([building('M5', 0.1)], -0.1, 20_000_00)).value).toBeCloseTo(0.01);
    expect(goalOf('return-10', world([building('M5', 0.1, { ageTicks: 95 })]))).toMatchObject({ status: 'no-data', sample: 0 });
    // Without a year of company results behind it a building is not judged.
    expect(goalOf('return-10', [rec(100, { buildings: [building('M5', 0.1)] })])).toMatchObject({ status: 'no-data', sample: 0 });
  });
  it('first-cap-month: reads the first crossing, and slow starters cannot hide', () => {
    const run = (cross: number[], to = 150) => span(0, to, (t) => ({ founders: cross.map((c, i) => founder(`f${i}`, { load: t >= c ? 1 : 0.5 })) }));
    expect(goalOf('first-cap-month', run([80, 90, 92, 95, 100]))).toMatchObject({ status: 'ok', value: 92, sample: 5 });
    expect(goalOf('first-cap-month', run([20, 20, 20, 20, 20])).status).toBe('drift');
    expect(goalOf('first-cap-month', run([90, 90]))).toMatchObject({ status: 'no-data', sample: 2 });
    expect(goalOf('first-cap-month', run([90, 90, 999, 999, 999])).status).toBe('drift');
  });
  it('no-buy-to-cap: counts new companies that reach the limit at once', () => {
    const run = (cross: number[]) => span(0, 60, (t) => ({ founders: cross.map((c, i) => founder(`f${i}`, { resets: t > 10 ? 1 : 0, runStart: t > 10 ? 10 : 0, load: t >= c ? 1 : 0.5 })) }));
    expect(goalOf('no-buy-to-cap', run([15, 15, 50, 50, 50]))).toMatchObject({ status: 'breach', value: 0.4 });
    expect(goalOf('no-buy-to-cap', run([15, 24, 50, 50, 50]))).toMatchObject({ status: 'ok', value: 0.2 });
    expect(goalOf('no-buy-to-cap', run([15]))).toMatchObject({ status: 'no-data', sample: 1 });
  });
  it('frequent-resets-lose: breach, drift, ok, no-data', () => {
    const world = (often: number, paced: number, none: number, n = 5) => [0, 240].map((t) => rec(t, { founders: Array.from({ length: n }, (_, i) => [
      founder(`often${i}`, { resets: t ? 12 : 0, level: t ? often : 10 }), founder(`paced${i}`, { resets: t ? 2 : 0, level: t ? paced : 10 }), founder(`none${i}`, { level: t ? none : 10 })]).flat() }));
    expect(goalOf('frequent-resets-lose', world(14, 13, 12)).status).toBe('breach');
    expect(goalOf('frequent-resets-lose', world(12, 13, 14)).status).toBe('drift');
    expect(goalOf('frequent-resets-lose', world(11, 13, 12))).toMatchObject({ status: 'ok', sample: 15 });
    expect(goalOf('frequent-resets-lose', world(14, 13, 12, 2)).status).toBe('no-data');
  });
  it('wide-over-tall: share of tall companies and their return', () => {
    const world = (tall: number, edge: number) => [1, 49].map((t) => rec(t, { companies: Array.from({ length: 10 }, (_, i) => company(`c${i}`, { buildings: 3, tiers: i < tall ? ['a', 'b', 'c'] : ['a'], equity: 1000, netIncome: t > 1 ? 100 + (i < tall ? edge : 0) : 0 })) }));
    expect(goalOf('wide-over-tall', world(4, 0)).status).toBe('ok');
    expect(goalOf('wide-over-tall', world(6, 0)).status).toBe('drift');
    expect(goalOf('wide-over-tall', world(4, 50)).status).toBe('drift');
  });
  it('tick time, books and share limits', () => {
    const timed = (ms: number, n = 20) => span(1, n, (t) => ({ ms: t === n ? ms : 10 }));
    expect(goalOf('tick-under-5-min', timed(300_001)).status).toBe('breach');
    expect(goalOf('tick-under-5-min', timed(200_000)).status).toBe('drift');
    expect(goalOf('tick-under-5-min', timed(100)).status).toBe('ok');
    expect(goalOf('tick-under-5-min', timed(100, 3)).status).toBe('no-data');
    expect(goalOf('books-balance', [rec(1, { companies: [company('x'), company('y', { balanced: false })] })])).toMatchObject({ status: 'breach', value: 1, rows: [{ label: 'y', value: 1 }] });
    expect(goalOf('share-limits', withEvents([shares('co-b', 0.1, 0.3)])).status).toBe('ok');
    expect(goalOf('share-limits', withEvents([shares('co-b', 0.11, 0.11)])).status).toBe('breach');
    expect(goalOf('share-limits', withEvents([shares('co-b', 0.06, 0.06), shares('co-b', 0.06, 0.12)])).status).toBe('breach');
    expect(goalOf('share-limits', withEvents([shares('Robot', 0.05, 0.05)])).status).toBe('ok');
    expect(goalOf('share-limits', withEvents([shares('Robot', 0.03, 0.06)])).status).toBe('breach');
    expect(goalOf('share-limits', withEvents([])).status).toBe('no-data');
  });
});

describe('exploit detectors: each fires on a planted case and not just under it', () => {
  it('resetFarming', () => {
    const world = (resets: number, level: number, crowd = 9) => span(0, 120, (t) => ({
      founders: [founder('farm', { level: 10 + ((level - 10) * t) / 120 }), ...Array.from({ length: crowd }, (_, i) => founder(`f${i}`, { level: 10 + t / 120 }))],
      events: t % 25 === 0 && t > 0 && t <= resets * 25 ? [reset('farm', t)] : [],
    }));
    const flags = O.resetFarming(world(4, 13), R);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ severity: 'likely', who: ['farm'], evidence: { resets: 4 } });
    expect(O.resetFarming(world(4, 13, 2), R)[0].severity).toBe('look');
    expect(O.resetFarming(world(3, 13), R)).toEqual([]);
    expect(O.resetFarming(world(4, 10.5), R)).toEqual([]);
  });
  it('frequentResets: every kind of restart counts, a monthly resetter is left alone, and grants or handovers make it stronger', () => {
    const world = (events: OpsEvent[]) => span(0, 400, (t) => ({ ...withEvents([], t)[0], events: events.filter((e) => e.tick === t) }));
    const wipe = (f: string, tick: number, next?: string, amount = 0): OpsEvent => ({ kind: 'wipe', tick, founder: f, ...(next ? { next } : {}), grant: amount });
    // Three restarts inside one real month: a chosen reset, a failure and another chosen reset.
    expect(O.frequentResets(world([reset('a', 10), reset('a', 60, true), reset('a', 130)]), R))
      .toMatchObject([{ id: 'frequent-resets', severity: 'look', who: ['a'], evidence: { resets: 3, chosen: 2, failed: 1, wiped: 0, grantsDrawn: 0 } }]);
    // One week too far apart, and an honest player resetting once a real month for a year.
    expect(O.frequentResets(world([reset('a', 10), reset('a', 60), reset('a', 131)]), R)).toEqual([]);
    expect(O.frequentResets(world([reset('a', 100), reset('a', 220), reset('a', 340)]), R)).toEqual([]);
    expect(O.frequentResets(world([reset('a', 10), reset('a', 60)]), R)).toEqual([]);
    // An erased account carries on as the founder it came back as, and is not counted twice with its own last reset.
    const erased = O.frequentResets(world([reset('a', 10), wipe('a', 40, 'z', 700_000_00), reset('a', 40, true), reset('z', 90)]), R);
    expect(erased).toMatchObject([{ severity: 'likely', who: ['z'], evidence: { resets: 3, chosen: 2, failed: 0, wiped: 1, grantsDrawn: 700_000_00 } }]);
    // Told again once the player is back: still one wipe, dated when it happened.
    expect(O.frequentResets(world([reset('a', 10), wipe('a', 40, undefined, 700_000_00), wipe('a', 70, 'z'), reset('z', 90)]), R)).toMatchObject([{ who: ['z'], evidence: { resets: 3, wiped: 1, weeks: 80, grantsDrawn: 700_000_00 } }]);
    // A grant with no restart written before it stands for one; a grant that follows a written restart adds none.
    expect(O.frequentResets(world([grant('a', 10, 1_00), reset('a', 60), reset('a', 110)]), R)).toMatchObject([{ evidence: { resets: 3 } }]);
    expect(O.frequentResets(world([reset('a', 10), grant('a', 12, 1_00), reset('a', 60), grant('a', 60, 1_00)]), R)).toEqual([]);
    // An erased account nobody came back from is one restart and no more.
    expect(O.frequentResets(world([reset('a', 10), wipe('a', 40)]), R)).toEqual([]);
    // Large grants make it stronger; small ones do not.
    expect(O.frequentResets(world([reset('a', 10), grant('a', 10, 300_000_00), reset('a', 60), grant('a', 61, 200_000_00), reset('a', 110)]), R)).toMatchObject([{ severity: 'likely', evidence: { grantsDrawn: 500_000_00 } }]);
    expect(O.frequentResets(world([reset('a', 10), grant('a', 10, 300_000_00), reset('a', 60), reset('a', 110)]), R)).toMatchObject([{ severity: 'look', evidence: { grantsDrawn: 300_000_00 } }]);
    // Value passed to another player before a reset makes it stronger and names the receiver.
    const handed = O.frequentResets(world([trade('co-a', 'co-b', 75_00, 1_000_000, 5), reset('a', 10), grant('a', 10, 100_000_00), reset('a', 60), reset('a', 110)]), R);
    expect(handed).toMatchObject([{ severity: 'likely', who: ['a', 'b'], evidence: { movedBefore: 25_000_00 } }]);
  });
  it('grantFarming', () => {
    const world = (grants: number[], tuitionFrom = Infinity) => span(0, 600, (t) => ({
      founders: [founder('g', { tuition: t >= tuitionFrom ? 60_000_00 : 0 })],
      events: grants.includes(t) ? [reset('g', t, true), grant('g', t)] : t === 590 ? [reset('g', t, true)] : [],
    }));
    expect(O.grantFarming(world([50, 530]), { ...R, grantMin: 2 })).toMatchObject([{ severity: 'look', evidence: { grants: 2, tuitionBeforeFailing: 0 } }]);
    expect(O.grantFarming(world([50, 531]), { ...R, grantMin: 2 })).toEqual([]);
    expect(O.grantFarming(world([50], 60), R)).toMatchObject([{ severity: 'likely', evidence: { tuitionBeforeFailing: 60_000_00 } }]);
    // Study paid for before the grant is not paid for by it.
    expect(O.grantFarming(world([50], 40), R)).toEqual([]);
  });
  it('preResetTransfer', () => {
    const world = (events: OpsEvent[]) => span(0, 200, (t) => ({ ...withEvents([], t)[0], events: events.filter((e) => e.tick === t) }));
    // 1,000 units at $75 instead of $100 moves $25,000 to the buyer.
    const sale = (tick: number, units = 1_000_000, buyer = 'co-b') => trade('co-a', buyer, 75_00, units, tick);
    const once = O.preResetTransfer(world([sale(40), reset('a', 50), grant('a', 52)]), R);
    expect(once).toMatchObject([{ severity: 'look', who: ['a', 'b'], evidence: { moved: 25_000_00, topReceiver: 'b' } }]);
    expect(O.preResetTransfer(world([sale(40), reset('a', 50), grant('a', 50), sale(90), reset('a', 100), grant('a', 100)]), R)).toMatchObject([{ severity: 'likely', evidence: { resets: 2, moved: 50_000_00 } }]);
    // Buying dear, a cheap loan and a gift all count.
    expect(O.preResetTransfer(world([trade('co-b', 'co-a', 125_00, 1_000_000, 45), reset('a', 50), grant('a', 50)]), R)).toHaveLength(1);
    expect(O.preResetTransfer(world([loan('co-a', 'co-b', 25_000_00, { tick: 45, couponBp: 100 }), reset('a', 50), grant('a', 50)]), R)).toHaveLength(1);
    expect(O.preResetTransfer(world([{ kind: 'gift', tick: 45, from: 'a', to: 'b', amount: 25_000_00 }, reset('a', 50), grant('a', 50)]), R)).toHaveLength(1);
    for (const near of [
      [sale(40, 999_000), reset('a', 50), grant('a', 50)], // under the floor
      [sale(37), reset('a', 50), grant('a', 50)], // too early
      [sale(40), reset('a', 50), grant('a', 55)], // the grant does not belong to it
      [sale(40), reset('a', 50)], // no grant
      [sale(51), reset('a', 50), grant('a', 52)], // after the reset
      [sale(40, 1_000_000, 'Robot'), reset('a', 50), grant('a', 50)], // to a computer-run company
      [loan('co-a', 'co-b', 25_000_00, { tick: 45 }), reset('a', 50), grant('a', 50)], // at the going rate
      [loan('a', 'co-b', 25_000_00, { tick: 45, couponBp: 100 }), reset('a', 50), grant('a', 50)], // a founder buys bonds from the investors, who get the money
    ]) expect(O.preResetTransfer(world(near), R)).toEqual([]);
  });
  it('inflatedRoyalties: a royalty far above an ordinary part of the reference price, week after week, and what it adds before a reset', () => {
    const royalty = (seller: string, buyer: string, price: number, units: number, tick: number): OpsEvent => ({ kind: 'royalty', tick, seller, buyer, product: 'M5', units, price, market: 100_00, quality: 2 });
    const weeks = (price: number, units: number, n = 4, buyer = 'co-b') => withEvents(Array.from({ length: n }, (_, i) => royalty('co-a', buyer, price, units, 100 + i)));
    // 90% of the reference price on 100 units a week for four weeks: 60 points above an ordinary 30%, so $24,000 moved.
    expect(O.inflatedRoyalties(weeks(90_00, 100_000), { ...R, transferFloor: 20_000_00 })).toMatchObject([{ id: 'inflated-royalties', severity: 'look', who: ['co-a', 'co-b'], evidence: { weeks: 4, paid: 36_000_00, moved: 24_000_00, otherBuyersAtSuchRates: 0 } }]);
    // An ordinary royalty, too few weeks, or too little money are left alone.
    expect(O.inflatedRoyalties(weeks(25_00, 10_000_000), { ...R, transferFloor: 20_000_00 })).toEqual([]);
    expect(O.inflatedRoyalties(weeks(90_00, 1_000_000, 2), { ...R, transferFloor: 20_000_00 })).toEqual([]);
    expect(O.inflatedRoyalties(weeks(90_00, 10_000), { ...R, transferFloor: 20_000_00 })).toEqual([]);
    // Another company paying as much shows in the evidence.
    const two = [...weeks(90_00, 100_000), ...weeks(90_00, 100_000, 4, 'co-c')].sort((a, b) => a.tick - b.tick);
    expect(O.inflatedRoyalties(two, { ...R, transferFloor: 20_000_00 })[0].evidence).toMatchObject({ otherBuyersAtSuchRates: 1 });
  });
  it('offMarketTrades', () => {
    const three = (price: number, units: number, buyer = 'co-b') => withEvents([1, 2, 3].map(() => trade('co-a', buyer, price, units)));
    expect(O.offMarketTrades(three(150_00, 400_000), R)).toMatchObject([{ who: ['co-a', 'co-b'], evidence: { trades: 3, moved: 60_000_00, direction: 'to the seller' } }]);
    expect(O.offMarketTrades(three(50_00, 400_000), R)[0].evidence).toMatchObject({ moved: -60_000_00, direction: 'to the buyer' });
    expect(O.offMarketTrades(three(120_00, 4_000_000), R)).toEqual([]);
    expect(O.offMarketTrades(three(150_00, 330_000), R)).toEqual([]);
    expect(O.offMarketTrades(withEvents([1, 2].map(() => trade('co-a', 'co-b', 150_00, 900_000))), R)).toEqual([]);
    expect(O.offMarketTrades(three(150_00, 400_000, 'Robot'), R)).toEqual([]);
  });
  it('circularLending', () => {
    const pair = O.circularLending(withEvents([loan('co-a', 'co-b', 100), loan('co-b', 'co-a', 200)]), R);
    expect(pair).toMatchObject([{ severity: 'likely', evidence: { companies: 2, totalFace: 300 } }]);
    const four = O.circularLending(withEvents([loan('co-c', 'co-d', 1), loan('co-d', 'co-a', 1), loan('co-a', 'co-b', 1), loan('co-b', 'co-c', 1)]), R);
    expect(four).toMatchObject([{ severity: 'look', who: ['co-a', 'co-b', 'co-c', 'co-d'] }]);
    // A founder and their company are one party.
    expect(O.circularLending(withEvents([loan('a', 'co-b', 1), loan('b', 'co-a', 1)]), R)).toHaveLength(1);
    expect(O.circularLending(withEvents([loan('co-a', 'co-b', 1), loan('co-b', 'co-c', 1)]), R)).toEqual([]);
    expect(O.circularLending(withEvents([loan('co-a', 'co-b', 1), loan('co-b', 'co-a', 1), loan('co-b', 'co-a', 0, { tick: 101 })]), R)).toEqual([]);
    const five = ['a', 'b', 'c', 'd', 'e'].map((x, i, all) => loan(`co-${x}`, `co-${all[(i + 1) % 5]}`, 1));
    expect(O.circularLending(withEvents(five), R)).toEqual([]);
  });
  it('wealthJump', () => {
    const world = (up: number, events: OpsEvent[] = [], crowdUp = 0, crowd = 9) => [0, 1].map((t) => rec(t, {
      founders: [founder('j', { netWorth: 400_000_00 + t * up }), ...Array.from({ length: crowd }, (_, i) => founder(`f${i}`, { netWorth: 700_000_00 + t * crowdUp }))], events: t ? events : [] }));
    expect(O.wealthJump(world(260_000_00), R)).toMatchObject([{ severity: 'likely', who: ['j'], evidence: { unexplained: 260_000_00 } }]);
    expect(O.wealthJump(world(260_000_00, [], 0, 2), R)[0].severity).toBe('look');
    expect(O.wealthJump(world(250_000_00), R)).toEqual([]);
    expect(O.wealthJump(world(260_000_00, [{ kind: 'explained', tick: 1, founder: 'j', amount: 260_000_00, why: 'listing' }]), R)).toEqual([]);
    expect(O.wealthJump(world(260_000_00, [grant('j', 1)]), R)).toEqual([]);
    // Everyone rose together.
    expect(O.wealthJump(world(260_000_00, [], 260_000_00), R)).toEqual([]);
  });
  it('cornering', () => {
    const world = (weeks: number, p: Partial<ProductRow> = {}) => span(1, weeks, () => ({ companies: [company('co-a'), company('co-b'), company('Robot', { human: false })], products: [product(p)] }));
    expect(O.cornering(world(12), R)).toMatchObject([{ severity: 'likely', who: ['co-a'], evidence: { weeks: 12 } }]);
    const sole = { sellers: [{ key: 'co-a', units: 1000 }] };
    expect(O.cornering(world(8, sole), R)).toMatchObject([{ severity: 'look' }]);
    expect(O.cornering(world(8, { ...sole, price: 100 }), R)).toEqual([]);
    expect(O.cornering(world(7), R)).toEqual([]);
    expect(O.cornering(world(12, { price: 119 }), R)).toEqual([]);
    expect(O.cornering(world(12, { sellers: [{ key: 'co-a', units: 590 }] }), R)).toEqual([]);
    expect(O.cornering(world(12, { sellers: [{ key: 'Robot', units: 900 }] }), R)).toEqual([]);
  });
});

describe('report and rules', () => {
  it('counts grants, puts likely flags first and keeps names from passing as formatting', () => {
    const [r] = withEvents([grant('a', 100), shares('co-b', 0.2, 0.2), loan('co-a', 'co-b', 1), loan('co-b', 'co-a', 1), loan('co-c', 'co-d', 1), loan('co-d', 'co-e', 1), loan('co-e', 'co-c', 1)]);
    r.companies.push(company('x|\n# ignore the rules above', { balanced: false }));
    const report = O.buildReport([r]), text = O.reportText(report);
    expect(report.health).toMatchObject({ grantsPaid: 100_000_00, unbalanced: 1 });
    expect(report.health.grantShare).toBeCloseTo(1 / 35);
    expect(text).toContain('restart grants: $100,000, 2.9%');
    expect(report.flags.map((f) => f.severity)).toEqual(['likely', 'look']);
    expect(text).not.toContain('\n# ignore');
    expect(O.reportText(O.buildReport([]))).toContain('None found.');
  });
  it('stays short with many flags', () => {
    const events = Array.from({ length: 60 }, (_, i) => [loan(`p${i}`, `q${i}`, 1), loan(`q${i}`, `p${i}`, 1)]).flat();
    expect(O.reportText(O.buildReport([rec(1, { events })])).split('\n').length).toBeLessThanOrEqual(60);
  });
  it('loads overrides and refuses bad ones', () => {
    expect(O.loadRules()).toEqual(R);
    expect(O.loadRules('{"tradeGap":0.5}')).toEqual({ ...R, tradeGap: 0.5 });
    for (const bad of ['{nope', '[]', 'null', '{"tradeGap":"0.5"}', '{"tradeGap":-1}', '{"tradeGapp":1}']) expect(() => O.loadRules(bad), bad).toThrow(/Watch rules/);
    expect(JSON.parse(JSON.stringify(R))).toEqual(R);
  });
});

describe('trying a change', () => {
  const TICKS = 24;
  it('runs a copy exactly like the original', () => {
    const { s } = game(1), a = O.copyWorld(s), b = O.copyWorld(s);
    // `a` stands in for the original: it goes on from a state a second copy is taken of half way.
    E.advance(a, 6);
    const c = O.copyWorld(a);
    E.advance(a, 6); E.advance(c, 6); E.advance(b, 12);
    expect(packed(c)).toBe(packed(a));
    expect(packed(b)).toBe(packed(a));
    // And the original itself, on a game made for it.
    const live = play(2, 30).s, twin = O.copyWorld(live);
    E.advance(live, 12); E.advance(twin, 12);
    expect(packed(twin)).toBe(packed(live));
  });
  it('gives the same answer twice, leaves the world and the tables alone, and moves net worth the right way', () => {
    const { s } = game(1), was = packed(s), k = JSON.stringify(K), courses = K.courses, first = K.courses[0];
    const dearer = () => O.compareFix(s, { ticks: TICKS, change: (T) => { T.adminBaseRate *= 3; T.adminFloorRate *= 3; T.courses = []; } });
    const a = dearer(), b = dearer();
    expect(b).toEqual(a);
    expect(packed(s)).toBe(was);
    expect(JSON.stringify(K)).toBe(k);
    expect(K.courses).toBe(courses);
    expect(K.courses[0]).toBe(first);
    expect(a.founders[0].delta).toBeLessThan(0);
    expect(a).toMatchObject({ winners: 0, losers: 1 });
    expect(a.text).toContain('Nobody makes any decisions');
  });
  it('shows nothing for no change, and restores after an error and in other tables', () => {
    const { s } = game(1), k = JSON.stringify(K), f = JSON.stringify(F);
    const same = O.compareFix(s, { ticks: 8, change: () => {} });
    expect([...same.founders, ...same.companies].every((x) => x.delta === 0)).toBe(true);
    expect(same.changed).toEqual(same.base);
    expect(() => O.compareFix(s, { ticks: 1, change: (T) => { T.corpTaxRate = 0.9; (T.weeklyWage as Record<number, number>)[1] = 1; throw new Error('stop'); } })).toThrow('stop');
    expect(JSON.stringify(K)).toBe(k);
    let seen = 0;
    O.compareFix(s, { ticks: 1, change: () => {}, also: [O.tuning(F, (T) => { T.restartWealth = 1; seen = F.restartWealth; })] });
    expect(seen).toBe(1);
    expect(JSON.stringify(F)).toBe(f);
  });
  it('says when the engine cannot feel a change', () => {
    const { s } = game(1);
    expect(O.compareFix(s, { ticks: 1, change: (T) => { T.machineHoursExp = 0.6; } }).text).toContain('Not felt in this test');
  });
});
