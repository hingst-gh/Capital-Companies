/** Store standard, store prestige, price room and clearance: the engine's rules. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { careOf, isStore, merchOf, prestigeDraw, priceCurveOf, priceRoom, willingAt } from '../src/data/retail.ts';
import * as E from '../src/engine/index.ts';
import type { Facility, GameState } from '../src/engine/index.ts';
import { playerView } from '../src/server/views/index.ts';
import { seat } from './executives.fixture.ts';

const P = K.prestige, STORE: ProductId = 'C5', GOODS = merchOf(STORE), BAD = GOODS[0];
const ok = (x: string | null): void => expect(x).toBeNull();
const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const at = (c: GameState, id: ProductId): Facility => c.facilities.find((f) => f.recipe === id)!;
/** Puts stock of one quality in a company's hands, or takes all of it away. */
function put(c: GameState, id: ProductId, quality: number, qty = 400_000): void {
  const was = c.inv[id]?.cost ?? 0, cost = qty > 0 ? Math.round((qty / 1000) * E.priceOf(c, id) * 0.5) : 0;
  E.post(c.ledger, { inventory: cost - was, cash: was - cost }, c.cf, 'operating');
  c.inv[id] = { qty, cost, quality }; if (c.invAt) delete c.invAt[id];
}
/** A company with these buildings open, which buys nothing by itself: what is on the shelf is what the test puts there. */
function world(ids: ProductId[] = [STORE], opts: { seed?: number; idle?: boolean } = {}): GameState {
  const s = E.newGame(opts.seed ?? 1, { personalCash: 60_000_000_00, injection: 50_000_000_00, spans: 1000 });
  for (const id of ids) ok(E.build(s, id, 0));
  for (const f of s.facilities) { f.buildTicksLeft = 0; if (f.machines) { f.machines = [{ n: E.normalMachines(f.recipe, 1), q: 60 }]; E.poolMachines(f); } }
  if (opts.idle !== false) for (const f of s.facilities) if (isStore(f.recipe)) for (const g of merchOf(f.recipe)) ok(E.setStockTarget(s, f.recipe, g, { min: 0, max: 0 }));
  return s;
}
/** The same with every good of the store on its shelf at one quality. */
function stocked(quality = 70, prestige?: number, store = STORE): GameState {
  const s = world([store]);
  for (const i of RECIPES[store].inputs) if (RECIPES[i.productId].storable) put(s, i.productId, 50);
  for (const g of merchOf(store)) put(s, g, quality);
  if (prestige !== undefined) at(s, store).prestige = { now: prestige };
  return s;
}
const week = (s: GameState): void => { E.advanceTick(s); E.assertSound(s); };
afterEach(() => vi.restoreAllMocks());

describe('store standard', () => {
  it('is the lowest quality on the shelf, and names the product', () => {
    const s = stocked(70); put(s, GOODS[1], 42); put(s, GOODS[2], 90); week(s);
    expect(at(s, STORE).prestige).toMatchObject({ std: 42, low: GOODS[1] });
  });
  it('does not count what has nothing on the shelf, and an empty store has none', () => {
    const s = stocked(70); put(s, GOODS[1], 5, 0); week(s);
    expect(at(s, STORE).prestige!.std).toBe(70);
    const bare = stocked(70, 50); for (const g of GOODS) put(bare, g, 70, 0); week(bare);
    expect(at(bare, STORE).prestige).not.toHaveProperty('std'); expect(at(bare, STORE).prestige!.log!.at(-1)!.std).toBeNull();
  });
  it('is what was sold for a building that serves households, and for one that ships to homes', () => {
    const s = world(['F18', 'M17'], { idle: false }); at(s, 'M17').features = [{ id: 'shipHome', ticksLeft: 0, v: 0 }];
    put(s, 'M17', 58); for (let i = 0; i < 6; i++) week(s);
    expect(at(s, 'F18').prestige!.std).toBeCloseTo(at(s, 'F18').lastQuality, 0);
    expect(at(s, 'M17').prestige!.now).toBeGreaterThan(0); expect(at(s, 'M17').prestige!.std).toBeGreaterThan(50);
  });
});

describe('store prestige', () => {
  it('closes the set share of the gap each week, and never passes its ceiling', () => {
    const s = stocked(70); let now: number = P.start;
    for (let i = 0; i < 5; i++) { for (const g of GOODS) put(s, g, 70); week(s); now += (70 - now) * P.rise; expect(at(s, STORE).prestige!.now).toBeCloseTo(now, 2); }
    at(s, STORE).prestige = { now: 69.9999 }; week(s); expect(at(s, STORE).prestige!.now).toBeLessThanOrEqual(70);
    expect(E.prestigeAfter(s, 70, 1)).toBeCloseTo(P.start + (70 - P.start) * P.rise, 6); expect(E.prestigeAfter(s, 70, 5000)).toBeLessThanOrEqual(70); expect(E.prestigeAfter(s, 50, 3, 80)).toBe(50);
  });
  it('drops at once to a lower standard, before anybody shops, and the price room with it (the cheap-stock trick)', () => {
    const store: ProductId = 'C6', [dear, other] = merchOf(store), over = 1 + priceCurveOf(dear).hard * 1.05;
    const sell = (cheap: boolean): number => {
      const s = stocked(85, 85, store);
      E.policyOf(s, dear).shelfPrice = Math.round(E.shelfWorth(s, dear, 85) * over);
      if (cheap) put(s, other, 20, 1000);
      week(s);
      expect(at(s, store).prestige!.now).toBe(cheap ? 20 : 85);
      return s.flows[dear]?.retail ?? 0;
    };
    expect(priceRoom(85) * priceCurveOf(dear).hard).toBeGreaterThan(over - 1);
    expect(sell(false)).toBeGreaterThan(0); expect(sell(true)).toBe(0);
  });
  it('fades without sales', () => {
    const s = stocked(70, 60); ok(E.configure(s, at(s, STORE).id, { paused: true })); week(s);
    expect(at(s, STORE).prestige!.now).toBeCloseTo(60 * (1 - P.fade), 3); week(s); expect(at(s, STORE).prestige!.now).toBeCloseTo(60 * (1 - P.fade) ** 2, 3);
  });
  it('has a focus factor that changes nothing yet, and a marketing pace that is 1 for a clerk and for the climb alone', () => {
    const focus = vi.spyOn(E.PRESTIGE_HOOKS, 'focus'), pace = vi.spyOn(E.PRESTIGE_HOOKS, 'pace'), s = stocked(70); week(s);
    for (const hook of [focus, pace]) { expect(hook).toHaveBeenCalled(); expect(new Set(hook.mock.results.map((r) => r.value))).toEqual(new Set([1])); }
    focus.mockReturnValue(0.5); pace.mockReturnValue(2);
    const up = stocked(70, 10); week(up); expect(at(up, STORE).prestige!.now).toBeCloseTo(10 + 25 * P.rise * 2, 3);
    const down = stocked(70, 90); week(down); expect(at(down, STORE).prestige!.now).toBe(35);
  });
  it('climbs faster with a marketing chief, and neither goes higher nor falls more softly', () => {
    const faster = 1 + E.effectAt('CMO', 'storePrestige', 5), led = (quality: number, prestige: number): GameState => { const s = stocked(quality, prestige); seat(s, 'CMO', 5); return s; };
    expect(faster).toBeGreaterThan(1.2);
    const up = led(70, 10); expect(E.prestigeAfter(up, 70, 1, 10)).toBeCloseTo(10 + 60 * P.rise * faster, 6); week(up); expect(at(up, STORE).prestige!.now).toBeCloseTo(10 + 60 * P.rise * faster, 3);
    const top = led(70, 69.9999); week(top); expect(at(top, STORE).prestige!.now).toBeLessThanOrEqual(70);
    const full = [stocked(70, 70), led(70, 70)]; for (const s of full) { week(s); expect(at(s, STORE).prestige!.now).toBe(70); }
    const down = led(40, 90); week(down); expect(at(down, STORE).prestige!.now).toBe(40);
    const shut = led(70, 60); ok(E.configure(shut, at(shut, STORE).id, { paused: true })); week(shut); expect(at(shut, STORE).prestige!.now).toBeCloseTo(60 * (1 - P.fade), 3);
    // A raise helps from the week after: until then the pace is that of a clerk.
    const fresh = stocked(70, 10); ok(E.setExecLevel(fresh, 'CMO', 1)); expect(E.PRESTIGE_HOOKS.pace(fresh)).toBe(1); week(fresh); expect(E.PRESTIGE_HOOKS.pace(fresh)).toBeGreaterThan(1);
  });
  it('keeps a short history for players and none for the computer, whose stores follow the same rules', () => {
    const s = world([STORE], { idle: false }); E.advance(s, P.historyWeeks + 6); E.assertSound(s);
    const log = at(s, STORE).prestige!.log!; expect(log).toHaveLength(P.historyWeeks); expect(log.at(-1)).toMatchObject({ tick: s.tick, now: at(s, STORE).prestige!.now });
    for (const c of E.computersOf(s)) for (const f of c.facilities) if (isStore(f.recipe) && f.lastUtil > 0) {
      expect(f.prestige!.log).toBeUndefined(); expect(f.prestige!.now).toBeGreaterThan(0); expect(f.prestige!.now).toBeLessThanOrEqual(f.prestige!.std! + 1e-4); expect(merchOf(f.recipe)).toContain(f.prestige!.low);
    }
  });
  it('is each store\'s own: one that opened later has less, and a copy of a building does not share its record', () => {
    const s = world([STORE, STORE]); for (const g of GOODS) put(s, g, 70);
    for (const i of RECIPES[STORE].inputs) if (RECIPES[i.productId].storable) put(s, i.productId, 50);
    const [a, b] = s.facilities; a.prestige = { now: 60 }; week(s);
    expect(a.prestige!.now).toBeCloseTo(60 + 10 * P.rise, 2); expect(b.prestige!.now).toBeCloseTo(P.start + (70 - P.start) * P.rise, 2);
  });
});

describe('what prestige does', () => {
  it('is nothing at the neutral prestige', () => {
    expect(priceRoom(P.neutral)).toBe(1); for (const w of [0.5, 1, 3, 12]) expect(prestigeDraw(P.neutral, w)).toBe(1);
    expect(priceRoom(100)).toBeCloseTo(1 + P.room, 9); expect(priceRoom(0)).toBeLessThan(1); expect(priceRoom(0)).toBeGreaterThan(1 - P.room);
  });
  it('widens the limit step by step, and leaves what quality is worth alone', () => {
    const over = priceCurveOf(BAD).hard * 0.95;
    for (let p = 0; p < 100; p += 10) { expect(priceRoom(p + 10)).toBeGreaterThan(priceRoom(p)); expect(willingAt(BAD, over, 0, priceRoom(p + 10))).toBeGreaterThanOrEqual(willingAt(BAD, over, 0, priceRoom(p))); }
    expect(willingAt(BAD, priceCurveOf(BAD).hard, 0, priceRoom(100))).toBeGreaterThan(0);
    const worth = E.worthOf(BAD, 80, 1), was = P.room; P.room = 5; try { expect(E.worthOf(BAD, 80, 1)).toBe(worth); expect(E.qualityMult(BAD, 80)).toBeGreaterThan(1); } finally { P.room = was; }
  });
  it('draws richer households more, and leaves the poorest cold', () => {
    const pull = [0.5, 1, 2, 4, 8, 30].map((w) => prestigeDraw(90, w)); expect(pull.slice(0, 2)).toEqual([1, 1]);
    for (let i = 2; i < 5; i++) expect(pull[i]).toBeGreaterThan(pull[i - 1]);
    expect(pull[5]).toBeCloseTo(1 + (P.draw * (90 - P.neutral)) / 100, 9); expect(careOf(30)).toBe(K.qualityCare.max);
    const share = (wealth: number): number => {
      const g = { wealth, budget: { [BAD]: 1_000_000 } }, got = [0, 0], offer = (r: number, prestige: number) => ({ r, store: STORE, home: 0, everywhere: false, unit: 1000, quality: 60, relief: 0, reach: 1, weight: 1, basis: 0, prestige });
      E.shopAround(BAD, 1000, [offer(0, 90), offer(1, 40)], g, 0, 1_000_000, [0, 0], (o, money) => { const m = Math.min(money, g.budget[BAD]); g.budget[BAD] -= m; got[o.r] += m; return m; });
      return got[0] / (got[0] + got[1]);
    };
    expect(share(0.8)).toBeCloseTo(0.5, 9); expect(share(3)).toBeGreaterThan(0.5); expect(share(10)).toBeGreaterThan(share(3));
    const served = [0, 0], g = { wealth: 10, budget: { F18: 1_000_00 } };
    E.shopForService('F18', [90, 40].map((prestige, r) => ({ r, unit: 1000, quality: 60, left: 1e9, draw: 1, prestige })), g, (o, want) => { const q = Math.min(want, Math.floor((g.budget.F18 * 1000) / o.unit)); served[o.r] += q; g.budget.F18 -= (q * o.unit) / 1000; });
    expect(served[0]).toBeGreaterThan(served[1]);
  });
  it('leaves shopping among sellers at the neutral prestige as it is without any', () => {
    const buy = (prestige?: number): number[] => [0.7, 2, 9].flatMap((wealth) => {
      const g = { wealth, budget: { [BAD]: 1_000_000, F18: 1_000_000 } }, got = [0, 0, 0, 0];
      const offers = [900, 1100, 1300].map((unit, r) => ({ r, store: r ? STORE : undefined, home: 0, everywhere: false, unit, quality: 50 + 10 * r, relief: 0.1, reach: r ? 1 : K.directReach, weight: 1 + r, basis: 0, prestige }));
      E.shopAround(BAD, 1000, offers, g, 0, 1_000_000, [0, 0.2, 0], (o, money) => { const m = Math.min(money, g.budget[BAD]); g.budget[BAD] -= m; got[o.r] += m; return m; });
      E.shopForService('F18', [1000, 1005].map((unit, r) => ({ r, unit, quality: 60, left: 1e9, draw: 1 + r, prestige })), g, (o, want) => { const q = Math.min(want, Math.floor((g.budget.F18 * 1000) / o.unit)); got[2 + o.r] += q; g.budget.F18 -= (q * o.unit) / 1000; });
      return got;
    });
    expect(buy(P.neutral)).toEqual(buy()); expect(buy(95)).not.toEqual(buy());
  });
});

describe('clearance', () => {
  const clearing = (quality = 40, line = 50): GameState => { const s = stocked(80, 70); put(s, BAD, quality); ok(E.setClearance(s, at(s, STORE).id, line)); return s; };
  it('takes a good off the shelf: it counts for nothing in the standard and sells at the clearance price', () => {
    const s = clearing(), f = at(s, STORE), unit = E.clearanceUnitPrice(s, f, BAD, 40), worth = E.shelfWorth(s, BAD, 40); week(s);
    expect(f.prestige).toMatchObject({ std: 80 }); expect(f.prestige!.low).not.toBe(BAD); expect(f.prestige!.now).toBeGreaterThan(70);
    const sold = f.prestige!.cleared![BAD]!; expect(sold.units).toBeGreaterThan(0); expect((sold.revenue * 1000) / sold.units).toBeCloseTo(unit, 0); expect(unit).toBe(Math.floor(worth * P.clearance));
    expect(f.prestige!.sold![BAD]).toBeUndefined();
  });
  it('goes by the whole lot, and brings goods back to the shelf once their quality is over the line', () => {
    const s = clearing(50, 50); week(s); expect(at(s, STORE).prestige).toMatchObject({ std: 50, low: BAD }); expect(at(s, STORE).prestige!.cleared).toBeUndefined();
  });
  it('is each store\'s own choice: what one clears another may have on its shelf', () => {
    const s = world([STORE, STORE]); for (const g of GOODS) put(s, g, g === BAD ? 40 : 80);
    for (const i of RECIPES[STORE].inputs) if (RECIPES[i.productId].storable) put(s, i.productId, 50);
    const [a, b] = s.facilities; ok(E.setClearance(s, a.id, 60)); week(s);
    expect([a.prestige!.std, b.prestige!.std]).toEqual([80, 40]); expect(b.prestige!.cleared).toBeUndefined(); expect(E.clearanceLine(s, STORE)).toBe(60);
  });
  it('lets a store with nothing else go without a standard, and fade', () => {
    const s = clearing(); for (const g of GOODS) put(s, g, 30); week(s);
    expect(at(s, STORE).prestige).not.toHaveProperty('std'); expect(at(s, STORE).prestige!.now).toBeCloseTo(70 * (1 - P.fade), 3); expect(Object.keys(at(s, STORE).prestige!.cleared!).length).toBeGreaterThan(0);
  });
  it('asks a share of what the store really got lately, by units', () => {
    const s = clearing(), f = at(s, STORE), worth = E.shelfWorth(s, BAD, 40), low = Math.round(worth * 0.8);
    f.prestige = { now: 70, sold: { [BAD]: [[3000, 3 * low], [1000, low]] } };
    expect(E.lastSoldAt(f, BAD)).toBe(low); expect(E.clearanceUnitPrice(s, f, BAD, 40)).toBe(Math.floor(low * P.clearance));
    for (let i = 0; i < P.clearanceWeeks + 3; i++) E.noteShelfSales(f, { [BAD]: [1000, i] }, {});
    expect(f.prestige!.sold![BAD]).toHaveLength(P.clearanceWeeks);
  });
  it('is not raised by one unit sold high to a friend, nor by a high price on the shelf', () => {
    const s = clearing(), f = at(s, STORE), worth = E.shelfWorth(s, BAD, 40), plain = E.clearanceUnitPrice(s, f, BAD, 40);
    f.prestige = { now: 70, sold: { [BAD]: [[1, 1e9]] } }; expect(E.clearanceUnitPrice(s, f, BAD, 40)).toBeLessThanOrEqual(worth);
    f.prestige = { now: 70 }; ok(E.setShelf(s, BAD, { price: Math.round(worth * 50) })); E.policyOf(s, BAD).shelfPrice = Math.round(worth * 50);
    expect(E.clearanceUnitPrice(s, f, BAD, 40)).toBe(plain);
    for (const q of [1, 20, 49]) for (const sold of [1, 1e4, 1e12]) { f.prestige = { now: 70, sold: { [BAD]: [[1000, sold]] } }; expect(E.clearanceUnitPrice(s, f, BAD, q)).toBeLessThanOrEqual(E.shelfWorth(s, BAD, q)); }
  });
  it('need not lose money where the goods cost little', () => {
    const s = clearing(), f = at(s, STORE), h = s.inv[BAD]!, cheap = Math.round(h.cost * 0.4); E.post(s.ledger, { inventory: cheap - h.cost, cash: h.cost - cheap }, s.cf, 'operating'); h.cost = cheap;
    const each = (h.cost * 1000) / h.qty; week(s); const sold = f.prestige!.cleared![BAD]!; expect(sold.revenue).toBeGreaterThan((sold.units * each) / 1000);
  });
  it('draws nobody by prestige, traffic or campaigns', () => {
    const sold = (change: (s: GameState, f: Facility) => void): number => { const s = clearing(); for (const g of GOODS) if (g !== BAD) put(s, g, 80, 0); change(s, at(s, STORE)); week(s); return at(s, STORE).prestige!.cleared![BAD]!.units; }, plain = sold(() => {});
    expect(sold((_, f) => { f.prestige = { now: 20 }; })).toBe(plain); expect(sold((_, f) => { f.features = [{ id: 'signage', ticksLeft: 0, v: 0 }]; })).toBe(plain); expect(sold((s) => { s.brand = { [BAD]: 1e9 }; })).toBe(plain);
  });
  it('keeps the store from buying below its line', () => {
    const s = world([STORE], { idle: false }), f = at(s, STORE); expect(E.buyLimitOf(s, STORE, BAD)).toEqual({});
    ok(E.setBuyLimit(s, STORE, BAD, { minQ: 20, maxPrice: 1e9 })); ok(E.setClearance(s, f.id, 60)); expect(E.buyLimitOf(s, STORE, BAD)).toEqual({ minQ: 60, maxPrice: 1e9 });
    ok(E.setBuyLimit(s, STORE, BAD, { minQ: 75 })); expect(E.buyLimitOf(s, STORE, BAD).minQ).toBe(75);
    const box = RECIPES[STORE].inputs[0].productId; expect(E.buyLimitOf(s, STORE, box)).toEqual({});
    ok(E.setClearance(s, f.id, 99)); E.advance(s, 2); expect(GOODS.every((g) => !(s.inv[g]?.qty))).toBe(true);
    ok(E.setClearance(s, f.id, null)); expect(E.clearanceLine(s, STORE)).toBeUndefined(); expect(f).not.toHaveProperty('clearBelow'); E.advance(s, 2); expect(GOODS.some((g) => (s.inv[g]?.qty ?? 0) > 0)).toBe(true);
  });
  it('has on clearance only what the week would sell: a good held only as supplies is not, in the view either', () => {
    const good = GOODS.find((g) => ALL_PRODUCT_IDS.some((id) => id !== STORE && !isStore(id) && RECIPES[id].inputs.some((i) => i.productId === g && !i.optional)))!, user = ALL_PRODUCT_IDS.find((id) => id !== STORE && !isStore(id) && RECIPES[id].inputs.some((i) => i.productId === good && !i.optional))!;
    const s = world([STORE, user]), f = at(s, STORE); for (const g of GOODS) put(s, g, 80); ok(E.setClearance(s, f.id, 50));
    const kept = E.parTargets(s, s.tick + 1).get(good)!; expect(kept).toBeGreaterThan(0);
    const listed = (): unknown => playerView(s).me.facilities.find((x) => x.id === f.id)!.prestige!.clearance!.goods;
    put(s, good, 40, kept); expect(E.clears(f, good, 40)).toBe(true); expect(E.clearsNow(s, f)).toEqual([]); expect(listed()).toEqual([]);
    put(s, good, 40, kept + 1000); expect(E.clearsNow(s, f)).toEqual([good]); expect(listed()).toMatchObject([{ product: good, quality: 40, units: 0 }]);
    f.paused = true; expect(E.clearsNow(s, f)).toEqual([]); f.paused = false;
    put(s, good, 40, kept); f.prestige = { now: 70, cleared: { [good]: { units: 1000, revenue: 500 } } }; expect(listed()).toMatchObject([{ product: good, quality: null, units: 1000 }]);
  });
  it('says what suppliers offer by the offers the store buys from: at the best quality it still buys, over it nothing', () => {
    const s = world([STORE], { idle: false }), f = at(s, STORE), best = E.shelfSupply(s, STORE); expect(best.map((x) => x.product)).toEqual(GOODS); expect(GOODS.every(E.hasQuality)).toBe(true);
    for (const x of best) { expect(x.made).toBeNull(); for (const [line, some] of [[Math.floor(x.best!), true], [Math.floor(x.best!) + 1, false]] as const) { ok(E.setClearance(s, f.id, line)); expect(!!E.bandQuote(s, x.product, 0, E.buyLimitOf(s, STORE, x.product))).toBe(some); } }
    ok(E.setBuyLimit(s, STORE, BAD, { maxPrice: 1 })); expect(E.shelfSupply(s, STORE)[0]).toMatchObject({ best: null, dear: best[0].dear });
  });
  it('refuses what is no setting', () => {
    const s = world([STORE, 'F18']), id = at(s, STORE).id; for (const bad of [-1, 101, NaN, '5', undefined, {}] as number[]) expect(E.setClearance(s, id, bad)).toEqual(expect.any(String));
    expect(E.setClearance(s, at(s, 'F18').id, 40)).toBe('Only a store has shelves to clear'); expect(E.setClearance(s, 999, 40)).toBe('No such facility'); expect(at(s, STORE)).not.toHaveProperty('clearBelow');
  });
});

describe('the world with prestige', () => {
  it('stays sound for 60 weeks with two players\' stores and clearance in use, and plays the same twice', () => {
    const play = (): GameState => {
      const s = world([STORE, 'C3', 'C7'], { seed: 7, idle: false }); expect(E.joinWorld(s, { name: 'Ben' })).toBeTypeOf('object');
      const ben = E.humansOf(s)[1]; ben.personal.cash += 20_000_000_00; E.post(ben.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, ben.cf, 'financing');
      ok(E.build(ben, STORE, 0)); ok(E.build(ben, 'C4', 1)); let cleared = 0;
      for (let t = 0; t < 60; t++) {
        for (const c of [s, ben]) if (c.ledger.taxesDuePriorYear < 0) E.payTaxes(c, E.wholeLine(c));
        if (t === 15) for (const c of [s, ben]) for (const f of c.facilities) ok(E.setClearance(c, f.id, 62)); if (t === 40) ok(E.setClearance(s, at(s, STORE).id, null));
        week(s); for (const c of [s, ben]) for (const f of c.facilities) cleared += Object.keys(f.prestige?.cleared ?? {}).length;
      }
      expect(cleared).toBeGreaterThan(0); return s;
    };
    expect(packed(play())).toBe(packed(play()));
  }, 240_000);
  it('previews a new store without writing anything, by the prestige it will have', () => {
    const s = world([STORE], { idle: false }); E.advance(s, 8); E.sealWorld(s); const was = packed(s), now = E.tryOn(s, (c) => { E.estimate(c, STORE, 1, 100, false, 0, 0); return E.estimate(c, STORE, 1, 100, true, 0, 1); }); expect(now.capex).toBeGreaterThan(0);
    E.tryOn(s, (c) => { expect(E.setClearance(c, at(c, STORE).id, 70)).toBeNull(); }); expect(packed(s)).toBe(was);
  }, 60_000);
  it('starts every building of an old save at the ceiling of what it sells', () => {
    const old = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v22-late.json.gz', import.meta.url))).toString()) as GameState; expect(old.schema).toBe(22);
    const s = E.upgradeSave(old); E.assertSound(s);
    for (const c of E.companiesOf(s)) for (const f of c.facilities) {
      if (f.buildTicksLeft > 0) { expect(f.prestige).toBeUndefined(); continue; }
      if (isStore(f.recipe)) { const q = merchOf(f.recipe).filter((g) => (c.inv[g]?.qty ?? 0) > 0).map((g) => c.inv[g]!.quality); if (q.length === merchOf(f.recipe).length) expect(f.prestige!.now).toBeCloseTo(Math.min(...q), 3); else expect(f.prestige!.now).toBeGreaterThan(0); }
      expect(f).not.toHaveProperty('clearBelow'); expect(!!f.prestige).toBe(E.homeSeller(f) !== null);
    }
    week(s);
  }, 60_000);
});
