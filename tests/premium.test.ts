/** Premium inputs: what a maker can do without, and what makes its goods better. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { byName, packed } from './freezeWorld.ts';

const GOOD: ProductId = 'M18', LEATHER: ProductId = 'M13', METAL: ProductId = 'M3', W = E.researchWeightOf(GOOD);
const ok = (r: unknown): void => { if (typeof r === 'string') throw new Error(r); };
const siteOf = (c: GameState, id: ProductId = GOOD) => c.facilities.find((f) => f.recipe === id)!;
const premiumOf = (id: ProductId) => tunedRecipes()[id].inputs.filter((i) => i.premium !== undefined);
const cash = (s: GameState): number => E.companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0);

/** Ann makes apparel, furniture and cars, Ben apparel alone, among computer-run companies. Nobody uses premium inputs yet. */
let PLAYED: GameState;
beforeAll(() => {
  const s = E.newGame(5, { personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 1000 });
  s.name = 'Ann';
  ok(E.joinWorld(s, { name: 'Ben' })); E.post(byName(s, 'Ben').ledger, { cash: 60_000_000_00, paidIn: -60_000_000_00 }, byName(s, 'Ben').cf, 'financing');
  for (const [name, ids] of Object.entries({ Ann: [GOOD, 'M21', 'M23'], Ben: [GOOD] }) as [string, ProductId[]][]) for (const id of ids) {
    const c = byName(s, name); ok(E.build(c, id, 0)); const f = siteOf(c, id); ok(E.setMachineWant(c, f.id, Math.round(E.normalMachines(id, 1))));
    E.policyOf(c, id).sell = false; // all of it stays in stock, where it can be looked at
  }
  E.advance(s, 20);
  PLAYED = s;
}, 120_000);
const world = (): GameState => E.cloneWorld(PLAYED);
const on = (s: GameState, name = 'Ann', id: ProductId = GOOD): void => ok(E.configure(byName(s, name), siteOf(byName(s, name), id).id, { useOptional: true }));
const tick = (s: GameState, n = 1): void => { for (let i = 0; i < n; i++) { E.advanceTick(s); E.assertSound(s); } };
/** Puts goods into a company's stock in the city of its first building, paid for at the going price. */
const stock = (c: GameState, id: ProductId, qty: number, quality: number): void => {
  const cost = E.valueOf(qty, E.priceOf(c, id));
  c.inv[id] = { qty, cost, quality }; c.invAt = { ...c.invAt, [id]: (c.cities ?? []).map((_, i) => (i === (siteOf(c).city ?? 0) ? qty : 0)) };
  E.post(c.ledger, { inventory: cost, cash: -cost }, c.cf, 'operating');
};

describe('the rule', () => {
  it('is on three products, and every premium input is optional', () => {
    expect(ALL_PRODUCT_IDS.filter(E.takesPremium)).toEqual(['M18', 'M21', 'M23']);
    for (const id of ALL_PRODUCT_IDS) for (const i of RECIPES[id].inputs) if (i.premium !== undefined) expect([i.optional, i.premium > 0, RECIPES[i.productId].storable]).toEqual([true, true, true]);
    // The amounts are those of the catalog: nothing scales them.
    for (const id of ['M18', 'M21', 'M23'] as const) for (const i of premiumOf(id)) expect(i.qty).toBe(RECIPES[id].inputs.find((x) => x.productId === i.productId)!.quantity);
  });
  it('adds points to the units it reaches, to no more than 100', () => {
    expect(E.premiumLift(60, [])).toBe(0);
    expect(E.premiumLift(60, [{ cover: 1, points: 12 }, { cover: 1, points: 5 }])).toBeCloseTo(17);
    expect(E.premiumLift(60, [{ cover: 0.5, points: 12 }, { cover: 0, points: 5 }])).toBeCloseTo(6);
    expect(E.premiumLift(60, [{ cover: 1, points: 12 }, { cover: 0.5, points: 5 }])).toBeCloseTo(14.5);
    // Half the units at 100 and half plain: what is over 100 is lost in the half that got it.
    expect(E.premiumLift(95, [{ cover: 0.5, points: 20 }])).toBeCloseTo(2.5);
    expect(E.premiumLift(95, [{ cover: 1, points: 20 }, { cover: 1, points: 20 }])).toBeCloseTo(5);
    expect(E.premiumPoints(10, 100)).toBe(10); expect(E.premiumPoints(10, 80)).toBeGreaterThan(E.premiumPoints(10, 50));
  });
  it('is worth a little more than it costs at the slope of quality, and less than it costs to buyers who look at the price first', () => {
    const s = world();
    for (const id of ['M18', 'M21', 'M23'] as const) {
      let cost = 0, points = 0;
      for (const i of premiumOf(id)) { const o = E.inputOffers(byName(s, 'Ann'), i.productId, 0).find((x) => x.left > 0)!; cost += i.qty * (o.unit + o.freight); points += E.premiumPoints(i.premium!, o.quality); }
      const ratio = (E.priceOf(s, id) * (K.qualitySlope.households / 50) * points) / cost;
      expect(ratio, id).toBeGreaterThan(1); expect(ratio, id).toBeLessThan(1.4); expect(ratio * 0.6, id).toBeLessThan(1);
    }
  });
});

describe('a week', () => {
  it('without the switch nothing of it is bought, and with it the goods are better and cost more', () => {
    const plain = world(), fine = world();
    for (const id of [GOOD, 'M21', 'M23'] as const) on(fine, 'Ann', id);
    tick(plain, 3); tick(fine, 3);
    const a = byName(plain, 'Ann'), b = byName(fine, 'Ann');
    expect(a.flows[LEATHER]).toBeUndefined(); expect(a.inv[LEATHER]).toBeUndefined();
    for (const id of [GOOD, 'M21', 'M23'] as const) {
      const f = siteOf(b, id), p = f.premium!;
      expect(f.lastUtil, id).toBeGreaterThan(0.9);
      expect(siteOf(a, id).premium).toBeUndefined();
      expect(p.cover, id).toBeCloseTo(1, 1); expect(p.lift, id).toBeGreaterThan(8); expect(p.cost).toBeGreaterThan(0);
      expect(f.lastQuality - siteOf(a, id).lastQuality, id).toBeCloseTo(p.lift, 0);
      const unit = (c: GameState): number => c.inv[id]!.cost / c.inv[id]!.qty;
      expect(unit(b), id).toBeGreaterThan(unit(a)); // stock carries it, so it is cost of goods when sold
    }
    // Ben did not switch it on.
    expect(siteOf(byName(fine, 'Ben')).premium).toBeUndefined();
  });
  it('applies at the next tick, and uses exactly what the recipe says', () => {
    const s = world(), c = byName(s, 'Ann'); ok(E.setParWeeks(c, GOOD, 1));
    stock(c, LEATHER, 50_000, 80); stock(c, METAL, 50_000, 80);
    on(s); ok(E.setBuyLimit(c, GOOD, LEATHER, { maxPrice: 1 })); ok(E.setBuyLimit(c, GOOD, METAL, { maxPrice: 1 }));
    const before = c.inv[LEATHER]!.cost + c.inv[METAL]!.cost;
    tick(s);
    const made = c.flows[GOOD]!.produced, [l, m] = premiumOf(GOOD);
    expect(50_000 - c.inv[LEATHER]!.qty).toBe(Math.round(made * l.qty)); expect(50_000 - c.inv[METAL]!.qty).toBe(Math.round(made * m.qty));
    expect(siteOf(c).premium!.lift).toBeCloseTo(l.premium! * 0.9 + m.premium! * 0.9, 6);
    expect(siteOf(c).premium!.cost).toBe(before - c.inv[LEATHER]!.cost - c.inv[METAL]!.cost);
  });
  it('a better hide adds more', () => {
    const q = [20, 90].map((quality) => { const s = world(), c = byName(s, 'Ann'); stock(c, LEATHER, 50_000, quality); ok(E.setBuyLimit(c, GOOD, LEATHER, { maxPrice: 1 })); on(s); tick(s); return siteOf(c).lastQuality; });
    expect(q[1] - q[0]).toBeCloseTo(premiumOf(GOOD)[0].premium! * 0.35, 1);
  });
  it('limits rule one of them out, and the line goes on', () => {
    const s = world(), c = byName(s, 'Ann'); on(s); ok(E.setBuyLimit(c, GOOD, LEATHER, { minQ: 100 })); ok(E.setBuyLimit(c, GOOD, METAL, { maxPrice: 1 }));
    const plain = world(); tick(s, 2); tick(plain, 2);
    expect(c.inv[LEATHER]?.qty ?? 0).toBe(0); expect(c.inv[METAL]?.qty ?? 0).toBe(0);
    expect(siteOf(c).premium).toEqual({ lift: 0, cost: 0, cover: 0 });
    expect([siteOf(c).lastUtil, siteOf(c).lastQuality]).toEqual([siteOf(byName(plain, 'Ann')).lastUtil, siteOf(byName(plain, 'Ann')).lastQuality]);
    ok(E.setBuyLimit(c, GOOD, LEATHER, { minQ: null })); tick(s, 2);
    expect(siteOf(c).premium!.cover).toBeCloseTo(0.5, 1);
  });
  it('short of it, the units it does not reach are plain', () => {
    const run = (share: number): number => {
      const s = world(), c = byName(s, 'Ann'), f = siteOf(c); on(s);
      for (const id of [LEATHER, METAL]) ok(E.setBuyLimit(c, GOOD, id, { maxPrice: 1 }));
      const week = (E.capacityOf(f, s.tick + 1) * premiumOf(GOOD)[0].qty);
      if (share > 0) stock(c, LEATHER, Math.round(week * share), 60);
      tick(s); return f.lastQuality;
    };
    const [none, half, all] = [run(0), run(0.5), run(1)];
    expect(all).toBeGreaterThan(none + 5); expect(half).toBeCloseTo((none + all) / 2, 1);
  });
  it('is never taken from under a building of ours that cannot do without it', () => {
    const s = world(), c = byName(s, 'Ann'); ok(E.build(c, 'M20', 0)); const jewels = siteOf(c, 'M20');
    jewels.buildTicksLeft = 0; jewels.machines = [{ n: E.normalMachines('M20', 1), q: 60 }]; E.poolMachines(jewels);
    for (const user of [GOOD, 'M20'] as const) for (const id of [LEATHER, METAL]) ok(E.setBuyLimit(c, user, id, { maxPrice: 1 }));
    stock(c, LEATHER, 1_000_000, 60); stock(c, METAL, Math.ceil(E.capacityOf(jewels, s.tick + 1) * tunedRecipes().M20.inputs.find((i) => i.productId === METAL)!.qty), 60);
    on(s); tick(s);
    expect(jewels.lastNote).not.toContain('Short of Precious'); expect(siteOf(c).premium!.cover).toBeCloseTo(0.5, 2);
  });
  it('research is still its own part of the whole', () => {
    const quality = (level: number | null, premium: boolean): number => {
      const s = world(), c = byName(s, 'Ann');
      if (level !== null) { c.research = { [GOOD]: level }; byName(s, 'Ben').research = { [GOOD]: 1 }; E.resettleResearch(s); c.research = { [GOOD]: level }; }
      if (premium) on(s); tick(s); return siteOf(c).lastQuality;
    };
    const plain = quality(null, false), fine = quality(null, true);
    expect(quality(0.5, false)).toBeCloseTo((1 - W) * plain + W * 50, 1);
    expect(quality(0.5, true)).toBeCloseTo((1 - W) * fine + W * 50, 1);
  });
  it('plain and fine goods of one company are one lot at the average quality', () => {
    const s = world(), c = byName(s, 'Ann'); tick(s);
    const was = { ...c.inv[GOOD]! }; on(s); tick(s);
    const made = c.flows[GOOD]!.produced, now = c.inv[GOOD]!;
    expect(now.qty).toBe(was.qty + made);
    expect(now.quality).toBeCloseTo((was.quality * was.qty + siteOf(c).lastQuality * made) / now.qty, 6);
  });
  it('sixty weeks keep the books balanced, and the same orders give the same world', () => {
    const play = (): GameState => {
      const s = world(); for (const id of [GOOD, 'M21', 'M23'] as const) on(s, 'Ann', id); on(s, 'Ben');
      for (let i = 0; i < 60; i++) { for (const c of E.humansOf(s)) if (c.ledger.taxesDuePriorYear < 0) E.payTaxes(c); tick(s); }
      return s;
    };
    const a = play();
    expect(E.findBadNumbers(a)).toEqual([]); expect(packed(play())).toBe(packed(a));
  }, 120_000);
  it('conserves cash: what the buyer pays is what sellers get, freight and imports', () => {
    const s = world(), c = byName(s, 'Ann'), before = cash(s), mine = c.ledger.cash; on(s);
    const r = E.sourceNowPreview(c); ok(E.sourceNow(c));
    const lines = r.lines.filter((l) => l.product === LEATHER || l.product === METAL), all = r.lines.flatMap((l) => l.offers);
    expect(lines.length).toBe(2); for (const l of lines) expect(l.got).toBeGreaterThan(0);
    const paid = all.reduce((a, o) => a + o.cost, 0), leaves = all.reduce((a, o) => a + (o.seller === undefined ? o.cost : o.freightCost), 0);
    expect(mine - c.ledger.cash).toBe(paid); expect(before - cash(s)).toBe(leaves); E.assertSound(s);
  });
});

describe('around it', () => {
  it('the order is refused at a building without such inputs, and only a switch off is taken', () => {
    const s = world(), c = byName(s, 'Ann'); ok(E.build(c, 'M17', 0)); const f = siteOf(c, 'M17');
    expect(E.configure(c, f.id, { useOptional: true })).toMatch(/no optional inputs/); expect(E.configure(c, f.id, { useOptional: false })).toBeNull();
    expect(E.configure(c, siteOf(c).id, { useOptional: 1 as unknown as boolean })).toBeTypeOf('string');
  });
  it('a building that changes its product makes the plain one', () => {
    const s = world(), c = byName(s, 'Ann'); on(s); tick(s);
    ok(E.switchProduct(c, siteOf(c).id, 'M17', 'pay')); const f = c.facilities[0];
    expect([f.recipe, f.useOptional, f.premium]).toEqual(['M17', false, undefined]);
    ok(E.switchProduct(c, f.id, GOOD, 'pay')); expect(f.useOptional).toBe(false);
  });
  it('the estimate shows the plain product unless asked', () => {
    const s = byName(world(), 'Ann'), at = (premium?: boolean) => E.estimate(s, GOOD, 1, 100, true, 0, 0, undefined, { premium }), plain = at(), fine = at(true);
    expect(at(false)).toEqual(plain); expect(fine.quality).toBeGreaterThan(plain.quality + 8); expect(fine.materials).toBeGreaterThan(plain.materials);
    expect(fine.weeklyRevenue).toBeGreaterThan(plain.weeklyRevenue);
  });
  it('the owner sees it, nobody else does, and the catalog names them without the points', () => {
    const s = world(); tick(s); const off = playerView(byName(s, 'Ann')).me.facilities.find((f) => f.recipe === GOOD)!;
    expect(off.premium).toMatchObject({ inputs: [LEATHER, METAL], lastWeek: null }); expect(off.premium!.perUnit).toBeGreaterThan(0);
    on(s); tick(s, 2);
    const c = byName(s, 'Ann'), v = playerView(c), f = v.me.facilities.find((x) => x.recipe === GOOD)!, p = siteOf(c).premium!;
    expect(f.useOptional).toBe(true); expect(f.premium!.lastWeek).toEqual({ points: Number(p.lift.toFixed(1)), cost: p.cost, covered: Number(p.cover.toFixed(2)) });
    expect(f.ground!.unitCost!.inputs.map((i) => i.product)).toEqual(tunedRecipes()[GOOD].inputs.map((i) => i.productId));
    expect(JSON.stringify(playerView(byName(s, 'Ben')).companies)).not.toMatch(/premium|useOptional/);
    const lines = catalogOf(s).products.find((x) => x.id === GOOD)!.inputs;
    expect(lines.filter((i) => i.premium).map((i) => [i.product, i.optional])).toEqual([[LEATHER, true], [METAL, true]]);
    expect(Object.keys(lines.at(-1)!).sort()).toEqual(['optional', 'premium', 'product', 'qty']);
  });
  it('previews write nothing', () => {
    const s = world(); on(s); tick(s); const before = packed(s);
    for (const [name, args] of [['build', { recipe: GOOD }], ['switchOptions', { id: siteOf(byName(s, 'Ann')).id }], ['switchPreview', { id: siteOf(byName(s, 'Ann')).id, product: 'M21' }], ['sourceNow', {}]] as const) runPreview(PREVIEWS[name], byName(s, 'Ann'), args);
    playerView(byName(s, 'Ann')); expect(packed(s)).toBe(before);
  });
  it('a save from before keeps the switch on its farms and puts it off where it did nothing', () => {
    const raw = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v22-optional.json.gz', import.meta.url))).toString()) as GameState, was = E.companiesOf(raw).flatMap((c) => c.facilities).filter((f) => f.useOptional).map((f) => f.recipe);
    expect(was).toEqual(expect.arrayContaining(['F1', 'M18', 'M21']));
    const s = E.upgradeSave(raw);
    expect(s.schema).toBe(E.SAVE_SCHEMA); E.assertSound(s);
    // The garment factory that is on was a luxury maker until products were merged (retired.test.ts).
    const on = E.humansOf(s).flatMap((c) => c.facilities).filter((f) => f.useOptional);
    expect(on.map((f) => [f.recipe, f.level])).toEqual([['F1', 1], ['M18', 2]]);
    tick(s, 4); for (const c of E.humansOf(s)) for (const f of c.facilities) if (!on.includes(f) || f.recipe === 'F1') expect(f.premium).toBeUndefined();
  });
});
