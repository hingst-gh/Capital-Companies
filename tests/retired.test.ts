/** Luxury fashion (`M19`) was merged into apparel: what an old save held of it keeps its value, and nothing names it any more. */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import { merchOf } from '../src/data/retail.ts';
import { RETIRED } from '../src/data/retired.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { mergeRetired } from '../src/engine/retired.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { applyOrder, ORDER_TYPES } from '../src/server/orders/registry.ts';
import { PREVIEWS } from '../src/server/previews.ts';
import { fresh, named, ORDERS } from './orderCases.ts';

const OLD = 'M19' as ProductId, U = RETIRED.M19.units;
const DIR = new URL('./fixtures/saves/', import.meta.url), FILES = readdirSync(DIR), LAST = 'v22-apparel.json.gz';
const read = (file = LAST): GameState => JSON.parse(gunzipSync(readFileSync(new URL(file, DIR))).toString()) as GameState;
const all = (s: GameState): GameState[] => [s, ...(s.rivals ?? [])];
const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const stock = (c: GameState): number => [c.inv, c.wip ?? {}].reduce((a, b) => a + Object.values(b).reduce((x, h) => x + h.cost, 0), 0);
const held = (c: GameState, id: ProductId): { qty: number; cost: number } => ({ qty: c.inv[id]?.qty ?? 0, cost: c.inv[id]?.cost ?? 0 });
const book = (c: GameState): number[] => [c.facilities.reduce((a, f) => a + f.book, 0), c.facilities.reduce((a, f) => a + f.accumDep, 0)];
const make = (c: GameState, id: ProductId) => c.facilities.filter((f) => f.recipe === id);

describe('a product that is gone', () => {
  it('is in no list of the catalog', () => {
    expect(ALL_PRODUCT_IDS).not.toContain(OLD);
    expect([RECIPES.M18.name, RECIPES.M18.facilityName]).toEqual(['Apparel', 'Garment Factory']);
    for (const id of ALL_PRODUCT_IDS) if (RECIPES[id].merchandisedGoods) expect(merchOf(id)).not.toContain(OLD);
    for (const r of Object.values(RETIRED)) expect(RECIPES[r.now]).toBeDefined();
  });

  it.each(FILES)('leaves no trace in %s once that is up to date', (file) => {
    const s = read(file);
    expect(JSON.stringify(s)).toContain(file === 'v0-before-land.json.gz' ? '' : 'M19');
    E.upgradeSave(s);
    expect(packed(s)).not.toMatch(/M19|Luxury Fashion|Atelier/);
    E.assertSound(s);
  }, 120_000);

  it.each(FILES)('moves no money and no value in %s', (file) => {
    const s = read(file), old = all(s).map((c) => ({ books: JSON.stringify([c.ledger, c.cf, c.personal, c.tax]), stock: stock(c), book: book(c), months: JSON.stringify(c.history.map((h) => Object.values(h.sales ?? {}).reduce((a, x) => a + x.revenue, 0))) }));
    const goods = all(s).map((c) => ({ ahead: !!c.ahead, was: held(c, OLD), has: held(c, 'M18') })), spent = (s.econ ?? []).map((e) => Object.values(e.spent).reduce((a, n) => a + n, 0));
    mergeRetired(s);
    all(s).forEach((c, i) => {
      expect({ books: JSON.stringify([c.ledger, c.cf, c.personal, c.tax]), stock: stock(c), book: book(c), months: JSON.stringify(c.history.map((h) => Object.values(h.sales ?? {}).reduce((a, x) => a + x.revenue, 0))) }).toEqual(old[i]);
      const { ahead, was, has } = goods[i], now = held(c, 'M18'), row = c.invAt?.M18;
      if (!ahead) { expect(now.cost).toBe(was.cost + has.cost); expect(Math.abs(now.qty - has.qty - was.qty * U)).toBeLessThanOrEqual(1); }
      if (row) expect(row.reduce((a, n) => a + n, 0)).toBe(now.qty);
      // One block a city, as computer-run companies have it.
      if (c.ai) expect(new Set(make(c, 'M18').map((f) => f.city ?? 0)).size).toBe(make(c, 'M18').length);
    });
    expect((s.econ ?? []).map((e) => Object.values(e.spent).reduce((a, n) => a + n, 0))).toEqual(spent);
    const text = JSON.stringify(s);
    expect(mergeRetired(s)).toEqual([]);
    expect(JSON.stringify(s)).toBe(text);
  });
});

describe('two players with ateliers and a store owner', () => {
  const load = (): { s: GameState; a: GameState; b: GameState; c: GameState } => { const s = E.upgradeSave(read()), [a, b, c] = E.humansOf(s); return { s, a, b, c }; };

  it('have garment factories of the nearest level that take premium inputs, and as much of a machine set as before', () => {
    const raw = read(), [x, y] = E.humansOf(raw).map((c) => make(c, OLD)), { a, b } = load();
    expect(x.map((f) => f.level)).toEqual([1, 2]);
    expect(make(a, 'M18').map((f) => [f.level, f.useOptional])).toEqual([[2, true], [3, true], [1, false]]);
    expect(make(b, 'M18').map((f) => [f.level, f.useOptional])).toEqual([[2, true]]);
    expect(make(a, 'M18')[0].features).toEqual(x[0].features); // the dedicated line stays
    expect(make(a, 'M18')[0].land).toEqual(x[0].land);
    const share = (f: E.Facility, normal: number): number => E.machineCount(f) / normal;
    expect(share(make(b, 'M18')[0], E.normalMachines('M18', 2))).toBeCloseTo(share(y[0], RETIRED.M19.machines[0]), 9);
    // The set stands at what it did.
    const worth = (f: E.Facility): number => f.machines!.reduce((n, m) => n + m.n * (m.v ?? 0), 0);
    expect(worth(make(b, 'M18')[0]) / worth(y[0])).toBeCloseTo(1, 6);
  });
  it('finish or call off a change between the two', () => {
    const { c } = load();
    expect(c.facilities.filter((f) => f.recipe === 'M17').map((f) => f.retool)).toEqual([{ to: 'M18', level: expect.any(Number), left: expect.any(Number) }]);
    expect(make(c, 'M18').map((f) => f.retool)).toEqual([undefined]);
  });
  it('keep their settings, restated by value, and apparel\'s own where both had one', () => {
    const raw = E.humansOf(read()), { a, b, c } = load(), each = (n: number): number => Math.round(n / U);
    expect(a.policy.M18).toMatchObject({ sell: true, askOffset: 0.03, shelfPrice: each(raw[0].policy[OLD]!.shelfPrice!), royalty: each(9000) });
    expect(b.policy.M18).toMatchObject({ askPrice: each(raw[1].policy[OLD]!.askPrice!), pendingAskPrice: each(5000_00), direct: true, directMarkup: 0.2, stockWeeks: 5, adBudget: 900_00, maxRoyalty: each(200_00), minResearch: 20 });
    expect(c.policy.M18!.shelfMarkup).toBe(0.4);
    expect(a.buyLimits).toEqual({ 'M18:M13': { maxPrice: 3000_00, minQ: 20 }, 'C4:M18': { maxPrice: each(9000_00), minQ: 30 } });
    expect(c.buyLimits).toEqual({ 'C7:M18': { maxPrice: 5000_00 } });
    const was = raw[2].stockTargets!, now = c.stockTargets!;
    for (const k of ['min', 'max'] as const) expect(now['C7:M18'][k]).toBe(was['C7:M18'][k] + Math.floor(was['C7:M19'][k] * U));
  });
  it('keep the higher research of the two and the licence between them', () => {
    const raw = E.humansOf(read()), { s, a, b } = load();
    expect([a.research!.M18, b.research!.M18]).toEqual([1, raw[1].research![OLD]]);
    for (const x of [a, b]) expect(x.facilities.find((f) => f.recipe === 'T14')!.researching).toBe('M18');
    E.advance(s, 1);
    expect(b.licences!.M18!.used[0]).toMatchObject({ from: E.keyOf(a), royalty: Math.round(9000 / U) });
    expect(a.royalties!.M18!.income).toBeGreaterThan(raw[0].royalties![OLD]!.income);
  });
  it('keep what they ask, paid and spent for research, and a lot of it goes on as one of apparel', () => {
    const s = read('v24-apparel.json.gz'), [a, b, c] = E.humansOf(s), NEW: ProductId = 'M18';
    a.research = { [OLD]: 0.9, [NEW]: 0.4 }; a.researchOffers = { [OLD]: 700_00, [NEW]: 300_00 }; a.researchSpent = { [OLD]: 1000_01, [NEW]: 200_02 };
    a.researchBook = { [OLD]: { cost: 480_00, book: 100_01 }, [NEW]: { cost: 96_00, book: 50_02 } };
    b.research = { [OLD]: 0.2, [NEW]: 0.8 }; b.researchOffers = { [OLD]: 100_00 }; // for what is less than it knows of the other
    c.research = { [OLD]: 0.5 }; c.researchOffers = { [OLD]: 250_00 }; c.researchBids = { 7: { cash: 900_00, at: 3 } }; c.researchNews = [{ level: 'info', role: 'CTO', product: OLD, text: `Research on ${RETIRED.M19.name} is up for auction`, note: '' }];
    s.researchLots = [{ id: 7, product: OLD, level: 0.9, least: 800_00, closes: s.tick + 3 }]; a.facilities[0].researching = OLD;
    mergeRetired(s);
    expect([a.research, a.researchOffers, a.researchSpent, a.researchBook]).toEqual([{ [NEW]: 0.9 }, { [NEW]: 700_00 }, { [NEW]: 1200_03 }, { [NEW]: { cost: 576_00, book: 150_03 } }]);
    expect([b.research, b.researchOffers]).toEqual([{ [NEW]: 0.8 }, undefined]);
    expect([c.researchOffers, c.researchBids, c.researchNews![0].product, c.researchNews![0].text]).toEqual([{ [NEW]: 250_00 }, { 7: { cash: 900_00, at: 3 } }, NEW, 'Research on Apparel is up for auction']);
    expect(s.researchLots).toEqual([{ id: 7, product: NEW, level: 0.9, least: 800_00, closes: s.tick + 3 }]); expect(a.facilities[0].researching).toBe(NEW);
  });
  it('keep the count of what was ever made under licences', () => {
    const s = read('v24-apparel.json.gz'), b = E.humansOf(s)[1], was = structuredClone(b.licensedIn![OLD]!), many = (n: number): number => Math.floor(n * U);
    b.licensedIn!.M18 = { units: 1000, paid: 500, last: { ...was.last, units: 400, paid: 200 } };
    E.upgradeSave(s);
    expect(b.licensedIn).toEqual({ M18: { units: 1000 + many(was.units), paid: 500 + was.paid, last: { tick: was.last.tick, units: 400 + many(was.last.units), paid: 200 + was.last.paid } } });
  });
  it('turn tires they held into rubber in a save from before rubber', () => {
    const s = read(), b = E.humansOf(s)[1], cost = 50_000_00;
    b.inv.M7 = { qty: 20_000, cost, quality: 55 };
    E.post(b.ledger, { inventory: cost, paidIn: -cost }, b.cf, 'financing');
    b.buyLimits = { 'M19:M13': { maxPrice: 3000_00 }, 'M19:M12': { maxPrice: 900_00 } };
    E.upgradeSave(s); E.assertSound(s);
    expect(b.inv.M7).toBeUndefined();
    expect(b.inv.M33).toMatchObject({ cost, quality: 55 });
    expect(b.buyLimits).toEqual({ 'M18:M13': { maxPrice: 3000_00 }, 'M18:M12': { maxPrice: 900_00 } });
    E.advance(s, 1); E.assertSound(s);
    expect(make(b, 'M18')[0].lastUtil).toBeGreaterThan(0.9);
    expect(b.inv.M33!.qty).toBeGreaterThan(0);
  }, 60_000);
  it('work on the week after, with better goods, and stores still sell apparel', () => {
    const { s, a, b, c } = load(), was = E.humansOf(read())[1].facilities[0], weeks = new Map([a, c].map((x) => [x, 0]));
    for (let i = 0; i < 6; i++) { E.advanceTick(s); E.assertSound(s); for (const x of [a, c]) if (Object.entries(x.lastLocal!).some(([k, n]) => /^m:C[47]:M18$/.test(k) && n > 0)) weeks.set(x, weeks.get(x)! + 1); if (!i) expect(make(b, 'M18')[0].premium!.lift).toBeGreaterThan(5); }
    const f = make(b, 'M18')[0];
    expect(f.lastUtil).toBeGreaterThan(0.9);
    expect(f.lastQuality).toBeGreaterThan(was.lastQuality + 5);
    // As much by value as the atelier made, or more.
    expect(b.flows.M18!.produced).toBeGreaterThan(E.humansOf(read())[1].flows[OLD]!.produced * U * 0.95);
    // Their owner sells to other companies as well, so a store can be out of it in a single week.
    for (const n of weeks.values()) expect(n).toBeGreaterThanOrEqual(2);
  }, 60_000);
  it('play on the same way every time, through the rows of the database too', () => {
    const { s } = load(), rows = fromRows(toRows(s)), again = load().s;
    for (const x of [s, rows, again]) E.advance(x, 8);
    expect(packed(again)).toBe(packed(s));
    expect(packed(rows)).toBe(packed(s));
  }, 60_000);
});

describe('goods made ahead of their week', () => {
  it('go back into what they were made of first', () => {
    const s = read(), [, b] = E.humansOf(s);
    expect(b.ahead?.map((x) => x.product)).toContain(OLD);
    const total = stock(b);
    mergeRetired(s);
    expect([b.ahead, stock(b)]).toEqual([undefined, total]);
  });
});

describe('the better and the plainer computer-run maker', () => {
  it('is the smaller one, in a new world and in an old save, for everything it makes', () => {
    for (const s of [E.newWorld(3), E.upgradeSave(read('v21-late.json.gz'))]) {
      const makers = E.computersOf(s).filter((c) => make(c, 'M18').length), sites = (c: GameState): number => make(c, 'M18').reduce((a, f) => a + E.countOf(f), 0), better = makers.filter((c) => c.ai!.premium);
      expect([makers.length, better.length]).toEqual([2, 1]);
      expect(sites(better[0])).toBe(Math.min(...makers.map(sites)));
      for (const c of E.computersOf(s)) for (const f of c.facilities) if (E.takesPremium(f.recipe)) expect(f.useOptional).toBe(c === better[0]);
      E.advance(s, 12);
      const q = (c: GameState): number => make(c, 'M18')[0].lastQuality;
      expect(q(better[0])).toBeGreaterThan(q(makers.find((c) => c !== better[0])!) + 8);
      for (const c of E.computersOf(s)) for (const f of c.facilities) expect(f.premium).toBeUndefined();
    }
  }, 120_000);
});

describe('an order that still names it', () => {
  // Whatever takes a product: the world has one that exists in its place, so only the retired id can be what is wrong.
  const cases = Object.entries(ORDERS).flatMap(([name, o]) => [o].flat().flatMap((x) => {
    const args = x.args(fresh(x));
    return args.flatMap((v, i) => (typeof v === 'string' && Object.hasOwn(RECIPES, v) ? [[name, i, x] as const] : []));
  }));
  it('is refused when its turn comes, and changes nothing', () => {
    expect(new Set(cases.map(([name]) => name)).size).toBeGreaterThan(10);
    for (const [name, i, x] of cases) {
      const s = fresh(x), args = x.args(s), before = JSON.stringify(s);
      args[i] = OLD;
      const type = ORDER_TYPES[name];
      if (type.when === 'immediate') continue;
      expect(applyOrder(s, { type: name, args: named(type, args) }), `${name} ${i}`).toMatch(/^No such|does not|cannot|only|^Research|Choose/);
      expect(JSON.stringify(s)).toBe(before);
    }
  });
  it('has no preview either', () => {
    const s = fresh({ args: () => [] });
    expect(PREVIEWS.build.checks!.recipe(OLD, s)).toBe('No such product');
    expect(PREVIEWS.switchPreview.checks!.product(OLD, s)).toBe('No such product');
  });
});
