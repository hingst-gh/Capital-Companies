/** Deals between players on their way to the operator's report: written down by the engine, kept by the server, flagged by the detectors, and seen by nobody who plays. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { lifeMark, submitOrder } from '../src/db/orders.ts';
import { dealsBefore, KEEP_WEEKS, keepDeals, lastRecords, saveRecord } from '../src/db/records.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { Deal, GameState } from '../src/engine/index.ts';
import { buildReport, recordTick, reportText, runExploitChecks, DEFAULT_RULES } from '../src/ops/index.ts';
import { eventsOf } from '../src/ops/stats.ts';
import type { OpsEvent, OpsEventOf, TickRecord } from '../src/ops/index.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { Refused, runCommand } from '../src/server/operator/commands.ts';
import { tradeNow } from '../src/server/orders/trade.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { runTick } from '../src/server/tick/run.ts';
import { playerView } from '../src/server/views/index.ts';
import { peopleAtPlay } from './manyPeople.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GRAIN = 'F1', MILL = 'F10';
const deals = (s: GameState): Deal[] => s.deals?.list ?? [];

/** Two people: Ash, whose farm asks ten times the price for good grain, and Bee, whose mill takes nothing but the best and who is nearly broke. */
function ashAndBee(): GameState {
  const s = E.newGame(3, { rivals: false }), joined = E.joinWorld(s, { name: 'Bee' });
  if (typeof joined === 'string') throw new Error(joined);
  const [ash, bee] = E.humansOf(s);
  E.addBlock(ash, GRAIN, 0, 1);
  ash.facilities[0].paused = true;
  ash.inv[GRAIN] = { qty: 900_000_000, cost: 0, quality: 95 };
  Object.assign(E.policyOf(ash, GRAIN), { sell: true, askPrice: 10 * E.priceOf(s, GRAIN) });
  E.post(ash.ledger, { cash: 400_000_000, paidIn: -400_000_000 }, ash.cf, 'financing');
  E.listingOf(ash)!.public = true;
  E.addBlock(bee, MILL, 0, 1);
  expect(E.setBuyLimit(bee, MILL, GRAIN, { minQ: 90 })).toBeNull();
  E.post(bee.ledger, { cash: 25_000_000 - bee.ledger.cash, paidIn: bee.ledger.cash - 25_000_000 }, bee.cf, 'financing');
  E.post(bee.ledger, { paidIn: 15_000_000, revolver: -15_000_000 });
  bee.personal.cash = 40_000_000;
  E.assertSound(s);
  return s;
}

describe('the way from a deal to the report', () => {
  let lite: PGlite, db: Db, dir: string;
  const clock = Date.parse('2030-01-01T00:00:00Z'), now = (): Date => new Date(clock);
  const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
  const week = async (): Promise<void> => { const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null }); expect(r).toMatchObject({ status: 'published', rejected: [], notes: [] }); };
  const order = (c: GameState, type: string, args: Args) => ({ worldId: 1, founderId: c.founder!.id, companyId: E.keyOf(c), clientId: randomUUID(), type, args });
  beforeAll(async () => {
    lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'records-'));
    await migrate(db);
    await createWorld(db, 1, ashAndBee());
    await openFirstTick(db, 1, { cutoffAt: new Date(clock + 3_600_000), resolvesAt: new Date(clock + 7_200_000) });
  }, 120_000);
  afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });

  it('goods at ten times the price, shares under their worth and a restart grant are on record and flagged', async () => {
    for (let n = 0; n < 3; n++) await week();
    const [ash, bee] = E.humansOf(await world()), a = E.keyOf(ash), b = E.keyOf(bee), fa = ash.founder!.id, fb = bee.founder!.id, shares = E.listingOf(ash)!.shares;
    expect(await submitOrder(db, order(ash, 'sellFounderShares', { n: shares * 0.45 }), now())).toMatchObject({ ok: true });
    await week();
    // At once, between two weeks: no state holds this deal any more when the week is resolved.
    expect(await tradeNow(db, order(bee, 'buyShares', { key: a, n: shares * 0.1 }), now)).toMatchObject({ ok: true });
    expect(deals(await world())).toEqual([]);
    expect(await dealsBefore(db, 1, 5)).toEqual([expect.objectContaining({ kind: 'security', buyer: fb, issuer: a })]);
    expect(await submitOrder(db, order(bee, 'resetCompany', { injection: 0, life: lifeMark(bee) }), now())).toMatchObject({ ok: true });
    await week();
    expect(await dealsBefore(db, 1, 99)).toEqual([]);

    const records = await lastRecords(db, 1), of = <T extends OpsEvent['kind']>(kind: T) => eventsOf(records, kind);
    expect(records.map((r) => r.tick)).toEqual([1, 2, 3, 4, 5]);
    expect(records.every((r) => r.ms !== undefined)).toBe(true);
    const sold = of('trade');
    expect(sold.length).toBeGreaterThanOrEqual(4);
    for (const t of sold) {
      expect(t).toMatchObject({ seller: a, buyer: b, product: GRAIN });
      expect(t.units).toBeGreaterThan(0);
      expect(t.price / t.market).toBeGreaterThan(5); // ten times the standard price of the first week, for a better quality
    }
    const [sale, buy] = of('security');
    expect(of('security')).toHaveLength(2);
    expect(sale).toMatchObject({ tick: 3, what: 'shares', issuer: a, seller: fa, units: shares * 0.45, fraction: 0.45 });
    expect(buy).toMatchObject({ tick: 4, what: 'shares', issuer: a, buyer: fb, units: shares * 0.1, fraction: 0.1, heldAfter: 0.1 });
    expect([sale.buyer, buy.seller]).toEqual([undefined, undefined]); // the investors
    for (const d of [sale, buy]) { expect(Number.isInteger(d.price) && Number.isInteger(d.market)).toBe(true); expect(d.price / d.market).toBeLessThan(0.9); }
    expect(of('shares')).toEqual([{ kind: 'shares', tick: 4, buyer: fb, company: a, fractionBought: 0.1, fractionHeldAfter: 0.1, price: buy.price, market: buy.market }]);
    const grant = E.humansOf(await world())[1].founder!.run.grant!;
    expect(grant).toBeGreaterThan(0);
    expect(of('grant')).toEqual([{ kind: 'grant', tick: 4, founder: fb, amount: grant }]);

    const report = buildReport(records), flag = (id: string) => report.flags.find((f) => f.id === id);
    expect(report.health.grantsPaid).toBe(grant);
    expect(flag('off-market-trades')).toMatchObject({ who: [a, b], evidence: { trades: sold.length, direction: 'to the seller' } });
    expect(flag('off-market-assets')).toMatchObject({ who: [fa, fb], severity: 'look', evidence: { deals: 1, direct: 0, what: 'shares' } });
    // Bee paid Ash too much, and the grant filled the hole.
    expect(flag('pre-reset-transfer')).toMatchObject({ who: [fb, fa], evidence: { topReceiver: fa } });

    const said = await runCommand(db, { do: 'report' }, { worldId: 1 });
    expect(said).toEqual({ done: false, text: reportText(report) });
    expect(JSON.parse((await runCommand(db, { do: 'report', weeks: 2, json: true }, { worldId: 1 })).text)).toMatchObject({ from: 4, to: 5 });
    await expect(runCommand(db, { do: 'report', weeks: 0 }, { worldId: 1 })).rejects.toThrow(Refused);
  });

  it('a refused order and a trade sent twice leave no second deal', async () => {
    const [ash, bee] = E.humansOf(await world()), o = order(bee, 'buyShares', { key: E.keyOf(ash), n: 1_000 });
    for (let n = 0; n < 2; n++) expect(await tradeNow(db, o, now)).toMatchObject({ ok: true });
    expect(await tradeNow(db, order(bee, 'buyShares', { key: E.keyOf(ash), n: 9e14 }), now)).toMatchObject({ ok: false });
    expect(await dealsBefore(db, 1, 6)).toHaveLength(1);
  });

  it('keeps as many weeks as the detectors look back, and a world made anew starts with none', async () => {
    expect(KEEP_WEEKS).toBeGreaterThanOrEqual(DEFAULT_RULES.grantWindow);
    const last = (await lastRecords(db, 1, 1))[0];
    await saveRecord(db, 1, { ...last, tick: KEEP_WEEKS + 3 });
    expect((await lastRecords(db, 1)).map((r) => r.tick)).toEqual([4, 5, KEEP_WEEKS + 3]);
    await keepDeals(db, 1, 9, [{ kind: 'grant', tick: 8, founder: 'f1', amount: 1 }]);
    await runCommand(db, { do: 'reset world' }, { worldId: 1, confirm: 'world-1', now });
    expect([await lastRecords(db, 1), await dealsBefore(db, 1, 1e6)]).toEqual([[], []]);
    await expect(runCommand(db, { do: 'report' }, { worldId: 1 })).rejects.toThrow(/No week/);
  });
});

describe('what the engine writes down', () => {
  it('has a wipe in the shape the report reads, with the founder who came after at once', () => {
    const s = E.newGame(1, { rivals: false }), { id } = s.founder!, before = recordTick(s);
    s.personal.cash -= 20_000_00; // what the player gives up is short by this, so the reserve adds it
    expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull();
    const event: OpsEventOf<'wipe'> = { kind: 'wipe', tick: 0, founder: id, next: s.founder!.id, grant: 20_000_00 };
    expect(s.founder!.id).not.toBe(id);
    expect(deals(s)).toEqual([event]);
    E.advanceTick(s);
    expect(recordTick(s, before).events.filter((e) => ['wipe', 'grant', 'reset'].includes(e.kind))).toEqual([event]);
  });

  it('has every kind of deal between three people who play for years, with who, how much and both prices', () => {
    const seen: Deal[] = [], records: TickRecord[] = [];
    const human = new Set<string>(), founders = new Set<string>(); // all there ever were: a wipe or a failure takes its seller out of the world
    let week = 0;
    const { s, done } = peopleAtPlay(200, (w) => {
      if (w.deals?.open !== false || w.tick === week) return;
      week = w.tick;
      for (const c of E.humansOf(w)) { human.add(E.keyOf(c)); founders.add(c.founder!.id); }
      const before = JSON.stringify(E.packState(w));
      for (const d of deals(w)) {
        seen.push(d);
        if (d.kind === 'grant' || d.kind === 'wipe') continue;
        expect([w.tick - 1, w.tick]).toContain(d.tick);
        if (d.kind !== 'research') expect(d.units).toBeGreaterThan(0);
        for (const n of [d.price, d.market]) expect(Number.isSafeInteger(n) && n >= 0).toBe(true);
        for (const who of [d.seller, d.buyer]) if (who !== undefined) expect(human.has(who) || founders.has(who), who).toBe(true);
        expect(d.seller ?? d.buyer).toBeDefined();
        expect(d.seller).not.toBe(d.buyer);
      }
      // Only what moved between people counts here: the week's list of trades has those of computer-run companies as well.
      const goods = w.trades!.filter((t) => human.has(t.seller) && human.has(t.buyer));
      expect(deals(w).filter((d) => d.kind === 'trade').map((d) => [d.seller, d.buyer, d.product, d.units, d.price])).toEqual(goods.map((t) => [t.seller, t.buyer, t.product, t.units, t.price]));
      records.push(recordTick(w, records.at(-1)));
      expect(JSON.stringify(E.packState(w))).toBe(before);
      expect(before).not.toContain('"deals"');
    });
    const count = (test: (d: Deal) => boolean): number => seen.filter(test).length, security = (what: string, sells: boolean, buys: boolean) => (d: Deal) => d.kind === 'security' && d.what === what && (d.seller !== undefined) === sells && (d.buyer !== undefined) === buys;
    expect(count((d) => d.kind === 'land')).toBe(done.soldLand);
    expect(count(security('bond', false, true))).toBe(done.buyBond);
    expect(count(security('shares', true, false))).toBeGreaterThanOrEqual(done.ownShares);
    expect(count(security('shares', false, true))).toBeGreaterThanOrEqual(done.shares);
    expect(eventsOf(records, 'grant').length + eventsOf(records, 'takeover').length).toBeGreaterThan(0);
    expect(eventsOf(records, 'loan').some((e) => e.face > 0)).toBe(true);
    // Nothing in the game waits for the list: without it the same weeks come out.
    const t = JSON.parse(JSON.stringify(E.packState(s))) as GameState, u = structuredClone(s);
    E.linkRealm(t); E.linkWorld(u);
    E.advanceTick(t); E.advanceTick(u);
    expect(JSON.stringify(E.packState(t))).toBe(JSON.stringify(E.packState(u)));
  }, 240_000);

  it('a tender offer names the company and each founder who hands shares in', () => {
    const s = ashAndBee(), [ash, bee] = E.humansOf(s), key = E.keyOf(ash), n = E.listingOf(ash)!.shares / 10;
    bee.personal.cash = 100_000_000;
    expect(E.sellFounderShares(ash, 2 * n)).toBeNull();
    expect(E.buyShares(bee, key, n)).toBeNull();
    s.tick += 12; bee.tick += 12;
    expect(E.buyback(ash, 2 * n, 0.5)).toBeNull();
    const d = deals(s).at(-1)!;
    expect(d).toMatchObject({ kind: 'security', what: 'shares', issuer: key, seller: bee.founder!.id, buyer: key });
    if (d.kind === 'security') expect(d.price / d.market).toBeGreaterThan(1.4);
  });

  it('what is only tried out is no deal', () => {
    const s = ashAndBee(), [ash, bee] = E.humansOf(s), key = E.keyOf(ash);
    expect(E.buyPlot(ash, 0, 'outskirts', 20)).toBeNull();
    expect(E.askForPlot(ash, ash.plots![0].id, 1_000_00)).toBeNull();
    expect(E.sellFounderShares(ash, E.listingOf(ash)!.shares / 10)).toBeNull();
    const had = deals(s).length, id = ash.plots![0].offerId!;
    expect(had).toBe(1);
    expect(E.offerRefusal(bee, id)).toBeNull();
    E.takeoverPreview(bee, key, 1_000);
    expect(deals(s)).toHaveLength(had);
    expect(E.buyOffer(bee, id)).toBeNull();
    expect(deals(s).at(-1)).toMatchObject({ kind: 'land', seller: key, buyer: E.keyOf(bee), district: 'outskirts', units: 20, price: 1_000_00 });
    // Under a sealed world too, where an order is tried on a light copy first.
    const world = E.cloneWorld(s);
    world.deals = undefined;
    E.sealWorld(world);
    const after = E.tryOn(E.humansOf(world)[1], (c) => { expect(E.buyShares(c, key, 1_000)).toBeNull(); return E.worldOf(c) as GameState; });
    expect([deals(after).length, deals(world).length]).toEqual([1, 0]);
  });
});

describe('the detector for land, shares and bonds', () => {
  const at = (events: OpsEvent[]): TickRecord[] => [{ tick: 10, companies: [], buildings: [], products: [], events, founders: [] }];
  const flags = (events: OpsEvent[]) => runExploitChecks(at(events), DEFAULT_RULES).filter((f) => f.id === 'off-market-assets');
  const machine = (price: number): OpsEvent => ({ kind: 'trade', tick: 9, seller: 'c1', buyer: 'c2', product: 'M26', units: 2_000, price, market: 50_000_00, used: true });
  const land = (price: number, market: number): OpsEvent => ({ kind: 'land', tick: 9, seller: 'c1', buyer: 'c2', city: 0, district: 'outskirts', units: 20, price, market });
  const security = (o: { seller?: string; buyer?: string; price: number; tick?: number }): OpsEvent => ({ kind: 'security', tick: 9, what: 'bond', issuer: 'c9', bond: 1, units: 1_000, market: 1_000_000_00, fraction: 0.1, ...o });
  it('names who lost and who gained', () => {
    expect(flags([land(900_000_00, 100_000_00)])).toMatchObject([{ severity: 'likely', who: ['c2', 'c1'], evidence: { moved: 800_000_00 } }]);
    expect(flags([land(1, 100_000_00)])).toMatchObject([{ who: ['c1', 'c2'] }]);
    expect(flags([land(110_000_00, 100_000_00), land(1, 100_00)])).toEqual([]); // near enough, and too little
  });
  it('has one sale of used machines far from their price, which is no sale of goods', () => {
    expect(flags([machine(400_000_00)])).toMatchObject([{ severity: 'likely', who: ['c2', 'c1'], evidence: { deals: 1, direct: 1, moved: 700_000_00, what: 'used machines' } }]);
    expect(flags([machine(1_00)])).toMatchObject([{ who: ['c1', 'c2'] }]);
    expect(flags([machine(50_000_00)])).toEqual([]);
    expect(runExploitChecks(at([machine(400_000_00), machine(400_000_00), machine(400_000_00)]), DEFAULT_RULES).map((f) => f.id)).toEqual(['off-market-assets']);
  });
  it('follows value by way of the investors in either direction, and only in that order, soon after, and between two people', () => {
    const cheap = [security({ seller: 'f1', price: 850_000_00 }), security({ buyer: 'f2', price: 800_000_00, tick: 10 })], dear = [security({ buyer: 'f1', price: 1_200_000_00 }), security({ seller: 'f2', price: 1_100_000_00 })];
    expect(flags(cheap)).toMatchObject([{ severity: 'look', who: ['f1', 'f2'], evidence: { moved: 150_000_00, direct: 0 } }]);
    expect(flags(dear)).toMatchObject([{ who: ['f1', 'f2'], evidence: { moved: 100_000_00 } }]);
    expect(flags([...cheap].reverse())).toEqual([]);
    expect(flags([cheap[0], security({ buyer: 'f2', price: 800_000_00, tick: 20 })])).toEqual([]);
    expect(flags([cheap[0], security({ buyer: 'f1', price: 800_000_00 })])).toEqual([]);
  });
});

/** Bee buys one thing of Ash's far over its worth with everything the mill has, and starts over at once. */
function dearBuyThenReset(sell: (ash: GameState, bee: GameState) => void): { s: GameState; report: ReturnType<typeof buildReport>; records: TickRecord[] } {
  const s = ashAndBee(), [ash, bee] = E.humansOf(s);
  E.advanceTick(s);
  const first = recordTick(s);
  E.post(bee.ledger, { cash: 70_000_000, revolver: -70_000_000 }, bee.cf, 'financing');
  bee.personal.cash = 0;
  sell(ash, bee);
  expect(E.resetCompany(bee, { injection: 0 })).toBeNull();
  E.assertSound(s);
  E.advanceTick(s);
  const records = [first, recordTick(s, first)];
  return { s, records, report: buildReport(records) };
}

describe('a thing sold for a wild price just before its buyer starts over', () => {
  it('is flagged when it is a tiny plot', () => {
    const { s, records, report } = dearBuyThenReset((ash, bee) => {
      expect(E.buyPlot(ash, 0, 'outskirts', 1)).toBeNull();
      const plot = ash.plots!.at(-1)!;
      expect(E.askForPlot(ash, plot.id, 700_000_00)).toBeNull();
      expect(E.buyOffer(bee, plot.offerId!)).toBeNull();
    }), [a, b] = E.humansOf(s), [sale] = eventsOf(records, 'land');
    expect(sale).toMatchObject({ seller: E.keyOf(a), buyer: E.keyOf(b), units: 1, price: 700_000_00 });
    expect(sale.market).toBeLessThan(50_000_00);
    for (const id of ['off-market-assets', 'pre-reset-transfer']) expect(report.flags.find((f) => f.id === id), id).toMatchObject({ who: [b.founder!.id, a.founder!.id] });
  });
});

describe('nobody who plays', () => {
  it('sees a deal in any view, with the list still in the world', () => {
    const s = ashAndBee(), [ash, bee] = E.humansOf(s);
    E.advanceTick(s);
    expect(E.sellFounderShares(ash, 1_000_000)).toBeNull();
    expect(deals(s).length).toBeGreaterThan(0);
    const bare = (): string => JSON.stringify([ash, bee].map((c) => playerView(c)).concat(catalogOf(s) as never));
    const with_ = bare(), had = s.deals;
    s.deals = undefined;
    const without = bare();
    s.deals = had;
    expect(with_).toBe(without);
    expect(with_).not.toMatch(/"deals"/);
  });
  it('is answered by code that reads the records', () => {
    const files = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
    const users = files('src').filter((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/from '(\.[^']+)'/g)].some(([, p]) => resolve(ROOT, dirname(f), p) === join(ROOT, 'src/db/records.ts')));
    expect(users.sort()).toEqual(['src/server/operator/commands.ts', 'src/server/operator/copies.ts', 'src/server/orders/trade.ts', 'src/server/tick/run.ts']);
    expect(readFileSync(join(ROOT, 'src/server/orders/trade.ts'), 'utf8')).toContain("import { keepDeals } from '../../db/records.ts'"); // it writes and reads nothing
    for (const f of [...files('src/server/views'), ...files('src/server/http'), ...files('src/live')]) expect(readFileSync(join(ROOT, f), 'utf8'), f).not.toMatch(/week_records|game\.deals|\.deals\b|src\/ops|\/ops\//);
  });
});
