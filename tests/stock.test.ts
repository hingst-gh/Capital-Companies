/** Stock held to targets the player sets, the forecast beside them, and automatic stocking (src/engine/stock.ts, stockView.ts). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { STORE_RECIPES, merchOf } from '../src/data/retail.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';

const ok = (r: string | null): void => expect(r).toBeNull();
const SHELF: [ProductId, ProductId] = ['C3', 'F15'], SUPPLY: [ProductId, ProductId] = ['F18', 'F8'];
/** Every building opens in the second week from now, when its usual machines are there. */
const ready = (s: GameState): void => { for (const f of s.facilities) { f.buildTicksLeft = Math.min(f.buildTicksLeft, 1); if (f.machines) ok(E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level))); } };
/** A company with money and the buildings named, in a realm with computer-run rivals. */
function company(types: ProductId[], seed = 3, opts: { stockBySales?: boolean; rivals?: boolean } = {}): GameState {
  const s = E.newGame(seed, { personalCash: 100_000_000_00, injection: 30_000_000_00, spans: 1000, ...opts });
  for (const id of types) ok(E.build(s, id, 0));
  ready(s);
  return s;
}
const weeks = (s: GameState, n: number, before?: (s: GameState) => void): GameState => { for (let i = 0; i < n; i++) { if (s.ledger.taxesDuePriorYear < 0) E.payTaxes(s); before?.(s); E.advanceTick(s); } return s; };
const target = (s: GameState, [user, good]: [ProductId, ProductId]) => s.stockTargets![E.stockKey(user, good)];
const have = (s: GameState, good: ProductId): number => s.inv[good]?.qty ?? 0;
const sold = (s: GameState, [user, good]: [ProductId, ProductId]): number => s.stockLog![E.stockKey(user, good)].sold.at(-1)!;
const copyShown = (s: GameState): void => { for (const r of E.stockView(s).rows) ok(E.setStockTarget(s, r.user, r.good, r.suggestion)); };
const saved = (file: string): GameState => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/saves/${file}`, import.meta.url))).toString()) as GameState;
const books = (s: GameState) => ({ ledger: s.ledger, cf: s.cf, inv: s.inv, flows: s.flows, lastLocal: s.lastLocal, targets: s.stockTargets });
const played = weeks(company(['C3', 'F18']), 40, copyShown);

describe('targets a player sets', () => {
  it('start once, when a building type opens, and the Brief says so', () => {
    const s = company(['C3', 'F18']);
    weeks(s, 1);
    expect(s.stockTargets).toBeUndefined();
    // Nothing is sold yet: what is suggested is what it opens with.
    const first = E.stockView(s).rows;
    expect(first.length).toBeGreaterThan(5); for (const r of first) expect(r.suggestion, r.good).toEqual(r.target);
    const opens = new Map((['C3', 'F18'] as const).flatMap((user) => E.stockGoods(user).map((good) => [E.stockKey(user, good), E.startingTarget(s, user, good)] as const)));
    weeks(s, 1);
    for (const r of first) expect(target(s, [r.user, r.good])).toEqual(r.target);
    for (const user of ['C3', 'F18'] as const) for (const good of E.stockGoods(user)) { const t = target(s, [user, good]); expect(t).toEqual(opens.get(E.stockKey(user, good))); expect(t.min, `${user}:${good}`).toBeGreaterThan(0); expect(t.min).toBeLessThan(t.max); }
    const old = weeks(company(['C3', 'F18'], 3, { stockBySales: true }), 2);
    expect(old.stockTargets).toBeUndefined();
    const note = (x: GameState) => x.exceptions.filter((e) => e.text.startsWith('Starting stock targets set'));
    expect(note(s)).toHaveLength(1); expect(note(s)[0].note).toMatch(/do not follow sales/);
    expect(note(old)).toHaveLength(0); expect(note(weeks(s, 1))).toHaveLength(0);
  });
  it('start at four weeks of what a new building is expected to sell', () => {
    const s = weeks(company(['C3', 'F18']), 2), even = E.weeklyRoom(s, ...SHELF) / merchOf('C3').length, room = E.weeklyRoom(s, ...SUPPLY);
    const value = (x: GameState, g: ProductId): number => E.startingStock(x, 'C3', g) * E.shelfRef(g), all = (x: GameState): number => merchOf('C3').reduce((a, g) => a + value(x, g), 0);
    expect(K.stockStartWeeks).toBe(4);
    // A store: half its shelf a week, in all. Its goods share that as they shared last week's sales of all such stores.
    expect(all(s) / (4 * K.merchFloor * E.weeklyRoom(s, ...SHELF) * E.shelfRef('F15'))).toBeCloseTo(1, 3);
    const took = (g: ProductId): number => E.companiesOf(s).reduce((a, c) => a + (c.lastLocal?.[`m:C3:${g}`] ?? 0), 0) * E.shelfRef(g), [x, y] = [...merchOf('C3')].sort((a, b) => took(b) - took(a));
    expect(value(s, x) / value(s, y)).toBeCloseTo(took(x) / took(y), 2);
    // Where nobody has sold anything yet it is an even split, twice what the rule before gives a store without sales.
    const bare = { ...E.cloneWorld(s), rivals: [], lastLocal: {} } as GameState; E.linkWorld(bare);
    expect(Math.abs(E.startingStock(bare, ...SHELF) - 4 * even * K.merchFloor)).toBeLessThanOrEqual(1);
    expect(Math.abs(E.startingStock(bare, ...SHELF) - 2 * E.merchTargets(bare, s.tick + 1).get('F15')!.get('C3')!)).toBeLessThanOrEqual(2);
    // A café: its customers of the first four weeks, 10%, 22%, 36.4% and 53.7% of a full week.
    expect(E.startingStock(s, ...SUPPLY) / room).toBeCloseTo(0.1 + 0.22 + 0.364 + 0.5368, 2);
  });
  it('fill a new store for the money the build window names', () => {
    const s = company(['C3']);
    for (const store of STORE_RECIPES) {
      const t = E.newGame(3, { personalCash: 100_000_000_00, injection: 30_000_000_00, spans: 1000 });
      ok(E.build(t, store, 0)); ready(t); weeks(t, 2);
      const cost = merchOf(store).reduce((a, g) => a + (E.startingStock(t, store, g) / 1000) * RECIPES[g].referenceUnitPriceCents, 0);
      expect(cost / E.estimate(s, store).stock!, store).toBeCloseTo(1, 2);
    }
  });
  it('serve a store that sells mostly one of its goods as well as more stock would, for a year', () => {
    const w = E.newGame(1, { personalCash: 8_000_000_00, injection: 7_000_000_00 });
    E.advance(w, 60);
    ok(E.build(w, 'C4', 1)); ready(w);
    const full = E.cloneWorld(w);
    const income = (x: GameState): number => E.netIncome(x.ledger), was = income(w);
    weeks(w, 2);
    // Furniture is most of what it sells, so it is most of what it starts with.
    const worth = merchOf('C4').map((g) => target(w, ['C4', g]).max * E.shelfRef(g)), all = worth.reduce((a, n) => a + n, 0);
    expect(worth[merchOf('C4').indexOf('M21')] / all).toBeGreaterThan(0.6); expect(Math.min(...worth) / all).toBeGreaterThan(0.02);
    let out = 0;
    const count = (x: GameState): void => { if (x.stockLog?.['C4:M21']?.out.at(-1)) out++; };
    weeks(w, 46, count);
    weeks(full, 48, (x) => { x.stockTargets = Object.fromEntries(E.stockGoods('C4').map((good) => { const n = E.mostStock(x, 'C4', good) / 2; return [E.stockKey('C4', good), { min: n, max: n }]; })); });
    // With an even split it ran out of furniture nearly every week and lost money.
    expect(out).toBeLessThan(5); expect(income(w) - was).toBeGreaterThan(0);
    expect((income(w) - was) / (income(full) - was)).toBeGreaterThan(0.9);
  }, 60_000);
  it('serve a store and a café that nobody looks after through the first month', () => {
    const s = weeks(company(['C3', 'F18'], 7), 1), full = E.cloneWorld(s);
    const plenty = (x: GameState): void => { x.stockTargets = {}; for (const user of ['C3', 'F18'] as const) for (const good of E.stockGoods(user)) { const n = E.mostStock(x, user, good); x.stockTargets[E.stockKey(user, good)] = { min: n, max: n }; } };
    const got: Record<string, number> = {}, could: Record<string, number> = {};
    for (let i = 0; i < 4; i++) for (const [x, sum, act] of [[s, got, undefined], [full, could, plenty]] as const) { weeks(x, 1, act); for (const key of ['0:C3', '0:F18']) sum[key] = (sum[key] ?? 0) + (x.lastLocal?.[key] ?? 0); }
    expect(got['0:C3'] / could['0:C3']).toBeGreaterThan(0.7); expect(got['0:F18'] / could['0:F18']).toBeGreaterThan(0.99);
  });
  it('never move on their own, and not when the building grows either', () => {
    const s = weeks(company(['C3', 'F18']), 2), was = structuredClone(s.stockTargets);
    weeks(s, 30);
    ok(E.build(s, 'C3', 0)); ready(s);
    weeks(s, 30);
    expect(s.stockTargets).toEqual(was);
  });
  it('buy only below the minimum, and then up to the maximum', () => {
    const s = E.cloneWorld(played), week = Math.max(...E.stockForecast(s, ...SHELF)), min = week * 2, max = week * 4;
    ok(E.setStockTarget(s, ...SHELF, { min, max }));
    let bought = 0, still = 0;
    for (let i = 0; i < 16; i++) {
      const before = have(s, 'F15');
      weeks(s, 1);
      const inWeek = have(s, 'F15') + sold(s, SHELF);
      if (before < min) { expect(Math.abs(inWeek - max)).toBeLessThanOrEqual(2); bought++; } else { expect(inWeek).toBe(before); still++; }
    }
    expect(Math.min(bought, still)).toBeGreaterThan(2);
  });
  it('the same number for both tops up every week', () => {
    const s = E.cloneWorld(played), max = Math.max(...E.stockForecast(s, ...SHELF)) * 3;
    ok(E.setStockTarget(s, ...SHELF, { min: max, max }));
    for (let i = 0; i < 6; i++) { weeks(s, 1); expect(Math.abs(have(s, 'F15') + sold(s, SHELF) - max)).toBeLessThanOrEqual(2); }
  });
  it('at zero buy nothing, and a shelf left empty on purpose is not one that ran out', () => {
    const s = E.cloneWorld(played);
    ok(E.setStockTarget(s, ...SHELF, { min: 0, max: 0 }));
    weeks(s, 12);
    expect([have(s, 'F15'), sold(s, SHELF), s.stockLog!['C3:F15'].out.at(-1)]).toEqual([0, 0, 0]);
  });
  it('of a café keep its supplies from sale, as weeks of supplies did', () => {
    const s = E.cloneWorld(played), t = target(s, SUPPLY);
    expect(E.parTargets(s, s.tick + 1).get('F8')).toBe(t.max);
  });
  it('are refused when they make no sense', () => {
    const s = E.cloneWorld(played), was = JSON.stringify(s.stockTargets), set = (user: unknown, good: unknown, t: unknown) => E.setStockTarget(s, user as ProductId, good as ProductId, t as E.StockTarget), most = E.mostStock(s, ...SHELF);
    const bad: [unknown, unknown, unknown][] = [['C3', 'F15', { min: -1, max: 5 }], ['C3', 'F15', { min: NaN, max: 5 }], ['C3', 'F15', { min: 0, max: Infinity }], ['C3', 'F15', { min: 6, max: 5 }], ['C3', 'F15', { min: 0, max: most + 1 }], ['C3', 'F15', { max: 5 }], ['C3', 'F15', null],
      ['C3', 'T7', { min: 0, max: 5 }], ['M17', 'M4', { min: 0, max: 5 }], ['E3', 'E1', { min: 0, max: 5 }], ['nope', 'F15', { min: 0, max: 5 }], ['C3', '__proto__', { min: 0, max: 5 }], ['C3', 'E3', { min: 0, max: 5 }]];
    for (const [user, good, t] of bad) { const r = set(user, good, t); expect(r, `${String(user)} ${String(good)} ${JSON.stringify(t)}`).toBeTypeOf('string'); expect(r).not.toMatch(/tick/i); }
    expect(JSON.stringify(s.stockTargets)).toBe(was);
    ok(set('C3', 'F15', { min: 0, max: most })); ok(set('C5', 'M22', { min: 0, max: 1000 })); // no such store yet: as with buying limits, it waits
    for (const x of [1, 'on', null, undefined]) expect(E.setStockAuto(s, x as unknown as boolean)).toBeTypeOf('string');
    expect(E.setParWeeks(s, 'F18', 3)).toMatch(/target/); expect(E.setParWeeks(s, 'M17', 3)).toBeNull();
  });
});

describe('the forecast', () => {
  it('knows the company\'s own weeks only, never more than its buildings can sell', () => {
    const s = E.cloneWorld(played), all = () => E.stockView(s).rows.map((r) => [r.forecast, r.suggestion]), was = all();
    expect(s.rivals!.length).toBeGreaterThan(5);
    for (const c of s.rivals!) { c.inv = {}; c.lastLocal = { 'm:C3:F15': 9e9 }; c.ledger.cash += 1e9; c.policy = {}; c.facilities = []; c.brand = { F15: 1e9 }; }
    s.wanted = undefined; s.shelf = undefined;
    expect(all()).toEqual(was);
    for (const r of E.stockView(s).rows) for (const n of r.forecast) { expect(n).toBeGreaterThanOrEqual(0); expect(n).toBeLessThanOrEqual(E.weeklyRoom(s, r.user, r.good)); }
  });
  it('counts a week that ran out for more than it sold, and falls back to the start without any weeks', () => {
    const s = E.cloneWorld(played), log = (s.stockLog!['C3:F15'] = { sold: [1000, 1000, 1000, 1000], out: [0, 0, 0, 0] }), calm = E.stockForecast(s, ...SHELF);
    expect(calm).toEqual([1000, 1000, 1000, 1000]);
    log.out = [0, 0, 0, 1];
    expect(E.stockForecast(s, ...SHELF)[0]).toBeGreaterThan(1000);
    // The week it opened in, with nothing on the shelves yet, tells nothing.
    log.sold = [0, 1000, 1000, 1000, 1000]; log.out = [1, 0, 0, 0, 0];
    expect(E.stockForecast(s, ...SHELF)).toEqual([1000, 1000, 1000, 1000]);
    // While a building is new, it expects no less than it started with.
    log.sold = [1, 1]; log.out = [0, 0];
    expect(E.stockForecast(s, ...SHELF)[0]).toBe(Math.round(E.startingStock(s, ...SHELF) / K.stockStartWeeks));
    delete s.stockLog!['C3:F15'];
    expect(E.stockForecast(s, ...SHELF)[0]).toBe(Math.round(E.startingStock(s, ...SHELF) / K.stockStartWeeks));
  });
  it('keeps twelve weeks', () => { for (const r of E.stockView(played).rows) expect(r.history.length).toBe(12); });
  it('shows both risks of a target', () => {
    const s = E.cloneWorld(played), week = E.stockForecast(s, ...SHELF)[0], low = E.stockRisk(s, ...SHELF, 0, Math.floor(week / 2)), high = E.stockRisk(s, ...SHELF, week * 6, week * 6);
    expect(low.map((w) => w.week)).toEqual([1, 2, 3, 4]);
    expect(low.at(-1)!.missed).toBeGreaterThan(0); expect(low.at(-1)!.missedValue).toBeGreaterThan(0);
    for (const w of high) { expect(w.missed).toBe(0); expect(w.cover!).toBeGreaterThan(5); }
    expect(high[0].tied).toBeGreaterThan(low.at(-1)!.tied * 5);
    for (const w of [...low, ...high]) expect(Object.values(w).every((n) => Number.isFinite(n))).toBe(true);
  });
});

describe('automatic stocking', () => {
  it('is exactly a player who copies the suggestion every week', () => {
    const auto = weeks(company(['C3', 'F18', 'C5']), 2), hand = E.cloneWorld(auto);
    ok(E.setStockAuto(auto, true));
    for (let i = 0; i < 60; i++) { weeks(auto, 1); weeks(hand, 1, copyShown); expect(books(auto)).toEqual(books(hand)); }
  });
  it('writes over what was set by hand, and leaves the last targets when it is switched off', () => {
    const s = E.cloneWorld(played);
    ok(E.setStockAuto(s, true)); ok(E.setStockTarget(s, ...SHELF, { min: 1, max: 2 }));
    weeks(s, 1);
    const last = structuredClone(s.stockTargets);
    expect(target(s, SHELF).max).toBeGreaterThan(2);
    ok(E.setStockAuto(s, false));
    weeks(s, 5);
    expect(s.stockTargets).toEqual(last);
  });
});

describe('notes', () => {
  const kinds = (s: GameState) => s.exceptions.filter((e) => /^(Ran out, and the target|More stock than sells)/.test(e.text));
  it('say what ran out and what does not sell, one note of each kind, and nothing while it is automatic', () => {
    const s = E.cloneWorld(played);
    for (const r of E.stockView(s).rows) if (r.user === 'C3') ok(E.setStockTarget(s, r.user, r.good, r.good === 'F16' ? { min: r.most, max: r.most } : { min: 0, max: Math.floor(r.forecast[0] / 3) }));
    weeks(s, 6);
    expect(kinds(s).map((e) => e.text.split(' · ')[0]).sort()).toEqual(['More stock than sells', 'Ran out, and the target is below the forecast']);
    for (const e of kinds(s)) expect(e.amount).toBeGreaterThan(0);
    ok(E.setStockAuto(s, true));
    weeks(s, 1);
    expect(kinds(s)).toEqual([]);
  });
});

describe('a day ahead', () => {
  const soon = (s: GameState) => s.exceptions.filter((e) => e.text.startsWith('Will run out within'));
  it('warns before a target that is too low runs out, and not where the targets are what is suggested', () => {
    const s = E.cloneWorld(played), row = E.stockView(s).rows.find((r) => r.user === 'F18' && r.good === SUPPLY[1])!;
    expect(soon(weeks(E.cloneWorld(s), 6, copyShown))).toEqual([]);
    // A little over one week's use: it is bought again only once it is below the minimum, so the second or third week falls short.
    ok(E.setStockTarget(s, row.user, row.good, { min: Math.floor(row.forecast[0] * 0.3), max: Math.floor(row.forecast[0] * 1.5) }));
    let warned = 0, out = 0;
    for (let w = 1; w <= 8 && !out; w++) { weeks(s, 1); if (!warned && soon(s).length) warned = w; if (s.stockLog![E.stockKey(...SUPPLY)].out.at(-1)) out = w; }
    expect(warned).toBeGreaterThan(0);
    if (out) expect(warned).toBeLessThan(out);
    ok(E.setStockAuto(s, true)); weeks(s, 1);
    expect(soon(s)).toEqual([]);
  });
});

describe('everyone else, and old saves', () => {
  it('computer-run companies and bots keep the rule from before and have no targets', () => {
    const { state: s } = E.runBot('cafés', E.strategies.horizontal('F18'), 60, { seed: 5 });
    for (const c of E.companiesOf(s)) expect([c.stockTargets, c.stockLog, c.stockAuto]).toEqual([undefined, undefined, undefined]);
    expect(E.stockView(s).rows).toEqual([]);
    expect(s.exceptions.some((e) => /stock target/i.test(e.text))).toBe(false);
  });
  it('an old save gets what it held until now, and its first week goes the same', () => {
    const now = E.upgradeSave(saved('v10-stores.json.gz')), before = E.upgradeSave(saved('v10-stores.json.gz'));
    for (const c of E.humansOf(before)) { c.stockBySales = true; delete c.stockTargets; delete c.stockLog; }
    for (const c of E.humansOf(now)) {
      expect(c.stockAuto).toBeUndefined();
      const old = E.humansOf(before).find((x) => x.id === c.id)!, tick = now.tick + 1;
      const shelves = E.merchTargets(old, tick), parts = E.parParts(old, tick);
      expect(Object.keys(c.stockTargets!).length).toBeGreaterThan(3);
      for (const [key, t] of Object.entries(c.stockTargets!)) { const [user, good] = key.split(':') as [ProductId, ProductId]; expect(t, key).toEqual({ min: t.max, max: (E.isShelfGood(user, good) ? shelves : parts).get(good)!.get(user) }); }
    }
    E.advanceTick(now); E.advanceTick(before);
    for (const c of E.companiesOf(now)) { const o = E.companyById(before, E.keyOf(c))!; expect({ ...books(c), targets: 0 }).toEqual({ ...books(o), targets: 0 }); }
  });
  it('a player cannot be given the rule that follows sales by any order', () => {
    expect(JSON.stringify(Object.keys(E)).match(/setStockBySales/)).toBeNull();
  });
});

it('stays sound over two hundred weeks, by hand and by itself', () => {
  for (const auto of [false, true]) {
    const s = company(['C3', 'C7', 'F18', 'F19', 'E6'], 9);
    ok(E.setStockAuto(s, auto));
    for (let i = 0; i < 200; i++) {
      weeks(s, 1, auto || i % 9 ? undefined : copyShown);
      for (const c of E.companiesOf(s)) { E.assertBalanced(c.ledger); for (const h of Object.values(c.inv)) if (h!.qty < 0 || h!.cost < 0) throw new Error(`week ${i}: negative stock`); }
    }
    expect(E.findBadNumbers(s)).toEqual([]);
    E.assertCapitalConserved(s);
  }
}, 120_000);

describe('what the browser gets', () => {
  it('has the targets, the forecast and the risks, and none of the numbers the forecast is made with', () => {
    const s = E.cloneWorld(played), v = playerView(s), row = v.me.stock.rows.find((r) => r.user === 'C3' && r.good === 'F15')!;
    expect(v.me.stock).toMatchObject({ auto: false, autoAllowed: true });
    expect(row).toMatchObject({ kind: 'shelf', target: target(s, SHELF), forecast: E.stockForecast(s, ...SHELF), suggestion: E.stockSuggestion(s, ...SHELF) });
    const asked = runPreview(PREVIEWS.stockTarget, E.cloneWorld(s), { user: 'C3', good: 'F15', ...row.target }) as { refusal: null; risk: unknown };
    expect(asked.refusal).toBeNull(); expect(asked.risk).toEqual(row.risk);
    const text = JSON.stringify([v, catalogOf(E.worldOf(s))]);
    for (const k of Object.keys(K).filter((x) => /^stock(Level|Trend|Out|Cover|Reorder|Margin|Least|Over|Start|Opening|Log|Forecast)/.test(x))) expect(text).not.toContain(k);
    expect(text).not.toMatch(/stockBySales|stockLog|stockTargets/);
    // The size of them cannot be read off the catalog either: changing them changes no rule it gives.
    const tuning = K as unknown as Record<string, number>, was = tuning.stockLevelWeight, rules = JSON.stringify(catalogOf(E.worldOf(s)));
    try { tuning.stockLevelWeight = 0.123456; expect(JSON.stringify(catalogOf(E.worldOf(s)))).toBe(rules); } finally { tuning.stockLevelWeight = was; }
  });
});
