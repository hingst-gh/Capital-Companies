/** Goods already made keep their place on the scale of research: as the bar moves on they fall behind, and when it falls back they gain. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { isStore, merchOf } from '../src/data/retail.ts';
import { mergeRetired } from '../src/engine/retired.ts';
import * as E from '../src/engine/index.ts';
import type { GameState, Holding } from '../src/engine/index.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { playerView, publicView } from '../src/server/views/index.ts';
import { byName, packed } from './freezeWorld.ts';

const GOOD: ProductId = 'M17', STORE: ProductId = 'C5', WELL: ProductId = 'M1', LAB: ProductId = 'T14', W = E.researchWeightOf(GOOD);
const ok = (r: unknown): void => { if (typeof r === 'string') throw new Error(r); };
const siteOf = (c: GameState, id: ProductId) => c.facilities.find((f) => f.recipe === id)!;
/** Hands out levels as they are, with the bar set afterwards. */
function give(s: GameState, id: ProductId, levels: Record<string, number>): void {
  for (const [name, level] of Object.entries(levels)) { const c = byName(s, name); c.research = { ...c.research, [id]: level }; }
  E.resettleResearch(E.worldOf(s));
}
/** A week of lab work on the good: what each has added, as a share of the bar. */
const work = (s: GameState, add: Record<string, number>, id: ProductId = GOOD): void => E.settleResearch(E.worldOf(s), id, new Map(Object.entries(add).map(([n, x]) => [byName(s, n), x])));
/** Puts a lot in a company's stock that the books know of. */
function stock(c: GameState, id: ProductId, qty: number, quality: number, rp?: number): void {
  const cost = Math.round(qty / 10), was = c.inv[id]?.cost ?? 0;
  c.inv[id] = { qty, cost, quality, ...(rp ? { rp } : {}) };
  (c.invAt ??= {})[id] = [qty, ...new Array<number>(c.cities!.length - 1).fill(0)];
  E.post(c.ledger, { inventory: cost - was, paidIn: was - cost });
}
/** Keeps its factory going however much is unsold. */
const pileUp = (c: GameState): void => { E.policyOf(c, GOOD).stockWeeks = 1e9; };
const books = (s: GameState): string => JSON.stringify(E.companiesOf(s).map((c) => [c.ledger, c.cf, c.personal, Object.values(c.inv).map((h) => [h.qty, h.cost]), Object.values(c.wip ?? {}).map((h) => [h.qty, h.cost]), c.invAt]));
const lotsOf = (c: GameState): Holding[] => [...Object.values(c.inv), ...Object.values(c.wip ?? {}), ...c.facilities.flatMap((f) => f.crop ?? [])];
/** What every lot has to be: research points from above 0 to 100 or none at all, and a quality on the scale. */
function graded(s: GameState): void {
  for (const c of E.companiesOf(s)) for (const h of lotsOf(c)) {
    expect(Number.isFinite(h.quality) && h.quality >= 0 && h.quality <= 100).toBe(true);
    if ('rp' in h) expect(h.rp! > 0 && h.rp! <= 100).toBe(true);
  }
}

/** Ann, Ben and Cat, each with a factory, a store, a mine and a lab at work, among computer-run companies. Nobody researches yet. */
let PLAYED: GameState;
beforeAll(() => {
  const s = E.newGame(4, { personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 1000 });
  s.name = 'Ann';
  for (const name of ['Ben', 'Cat']) { ok(E.joinWorld(s, { name })); E.post(byName(s, name).ledger, { cash: 90_000_000_00, paidIn: -90_000_000_00 }, byName(s, name).cf, 'financing'); }
  for (const c of E.humansOf(s)) for (const id of [GOOD, STORE, WELL, LAB]) { ok(E.build(c, id, 0)); const f = siteOf(c, id); ok(E.setMachineWant(c, f.id, Math.min(E.machineRoom(f), Math.round(E.normalMachines(id, 1))))); }
  E.advance(s, 24);
  PLAYED = s;
}, 120_000);
const world = (): GameState => E.cloneWorld(PLAYED);

describe('goods in stock when the bar moves', () => {
  it('fall behind by the weight of research times the points they lose, as a leader\'s lab works, and nothing else changes', () => {
    const on = world(), off = world();
    for (const s of [on, off]) { give(s, GOOD, { Ann: 1, Ben: 0.5 }); stock(byName(s, 'Ben'), GOOD, 90_000_000, 70, 30); pileUp(byName(s, 'Ben')); E.advance(s, 2); }
    ok(E.setResearch(on, siteOf(on, LAB).id, GOOD));
    E.advanceTick(on); E.advanceTick(off);
    const factor = 0.5 / byName(on, 'Ben').research![GOOD]!; // how far the bar went on
    expect(factor).toBeGreaterThan(1.004);
    let seen = 0;
    for (const was of E.companiesOf(off)) {
      const now = E.companyById(on, was.id!)!, a = was.inv[GOOD], b = now.inv[GOOD];
      if (!a?.rp) { expect(b).toEqual(a); continue; }
      seen++;
      expect([b!.qty, b!.cost]).toEqual([a.qty, a.cost]);
      expect(b!.rp).toBeCloseTo(a.rp / factor, 9);
      expect(b!.quality).toBeCloseTo(a.quality - W * (a.rp - a.rp / factor), 9);
    }
    expect([seen > 0, byName(off, 'Ben').inv[GOOD]!.rp! > 30]).toEqual([true, true]); // his own, which the week's goods have joined
    E.assertSound(on);
  });
  it('end where goods of the same make made today start, within the rounding of whole points', () => {
    const s = world(), ben = byName(s, 'Ben'), others = 60, made = (): Holding => ({ qty: 1000, cost: 100, quality: E.withResearch(ben, GOOD, others), rp: E.agingResearch(ben, GOOD) });
    give(s, GOOD, { Ann: 1, Ben: 0.8 });
    const first = made(); stock(ben, GOOD, 1000, first.quality, first.rp);
    for (let week = 1; week <= 20; week++) {
      const before = { ...ben.inv[GOOD]! };
      work(s, { Ann: 0.03 });
      const old = ben.inv[GOOD]!, fresh = made();
      expect(before.quality - old.quality).toBeCloseTo(W * (before.rp! - before.rp! / 1.03), 12);
      expect(Math.abs(old.rp! - fresh.rp!)).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(Math.abs(old.quality - fresh.quality)).toBeLessThanOrEqual(W * 0.5 + 1e-9);
    }
    expect(ben.inv[GOOD]!.rp).toBeCloseTo(80 / 1.03 ** 20, 9);
  });
  it('age whoever holds them: what the leader made before its own advance is behind too, and what it makes now is at the top', () => {
    const s = world(); give(s, GOOD, { Ann: 1, Ben: 0.5 }); stock(s, GOOD, 1000, 80, 100); stock(byName(s, 'Cat'), GOOD, 1000, 80, 100);
    const before = books(s);
    work(s, {});
    expect(s.inv[GOOD]).toMatchObject({ quality: 80, rp: 100 }); // nobody advanced
    work(s, { Ben: 0.3 }); // he came closer, which moves no bar
    expect(s.inv[GOOD]).toMatchObject({ quality: 80, rp: 100 });
    work(s, { Ann: 0.25 });
    expect(E.agingResearch(s, GOOD)).toBe(100);
    for (const n of ['Ann', 'Cat']) expect(byName(s, n).inv[GOOD]).toEqual({ qty: 1000, cost: 100, quality: expect.closeTo(80 - W * 20, 9), rp: expect.closeTo(80, 9) });
    expect(books(s)).toBe(before);
  });
  it('do not age when the computer made them, and by half when half of a lot is theirs', () => {
    const s = world(), cat = byName(s, 'Cat'); give(s, GOOD, { Ann: 1, Ben: 0.5 });
    const maker = E.computersOf(s).find((c) => (c.inv[GOOD]?.qty ?? 0) > 0)!; E.advance(s, 3);
    expect(maker.inv[GOOD]).not.toHaveProperty('rp');
    const was = { ...maker.inv[GOOD]! };
    stock(cat, GOOD, 1000, 70); E.addLot(cat.inv[GOOD]!, { qty: 1000, cost: 0, quality: 80, rp: 60 });
    expect(cat.inv[GOOD]).toEqual({ qty: 2000, cost: 100, quality: 75, rp: 30 });
    work(s, { Ann: 0.5 });
    expect(maker.inv[GOOD]).toEqual(was);
    expect(cat.inv[GOOD]).toEqual({ qty: 2000, cost: 100, quality: expect.closeTo(75 - (W * (60 - 40)) / 2, 9), rp: expect.closeTo(20, 9) });
  });
  it('gain when the leader freezes, up to the top of the scale, hold when it is back, and fall again as it goes on', () => {
    const s = world(), ann = byName(s, 'Ann'), cat = byName(s, 'Cat'), ben = byName(s, 'Ben'); give(s, GOOD, { Ann: 1, Ben: 0.5 });
    stock(cat, GOOD, 1000, 70, 40); stock(ben, GOOD, 1000, 80, 90); stock(ann, WELL, 1000, 60, 50);
    ok(E.freezeCompany(s, E.keyOf(ann)));
    expect(cat.inv[GOOD]).toMatchObject({ rp: 80, quality: expect.closeTo(70 + W * 40, 9) });
    expect(ben.inv[GOOD]).toMatchObject({ rp: 100, quality: expect.closeTo(80 + W * 10, 9) });
    expect(ann.inv[WELL]).toMatchObject({ rp: 50, quality: 60 }); // another product
    // Its return lowers nobody's quality (`levelOnReturn`): it goes on from the bar as it stands.
    ok(E.wakeCompany(s, E.keyOf(ann)));
    expect([ann.research![GOOD], ben.research![GOOD], cat.inv[GOOD]!.rp]).toEqual([1, 1, 80]);
    work(s, { Ann: 0.6 });
    expect(cat.inv[GOOD]).toMatchObject({ rp: expect.closeTo(50, 9), quality: expect.closeTo(70 + W * 10, 9) });
    expect(ben.inv[GOOD]!.rp).toBeCloseTo(62.5, 9);
  });
  it('stay as they are when nobody is left who has researched them, and go on ageing once somebody has', () => {
    const s = world(), cat = byName(s, 'Cat'); give(s, GOOD, { Ann: 1 }); stock(cat, GOOD, 1000, 70, 40);
    ok(E.freezeCompany(s, E.keyOf(byName(s, 'Ann'))));
    expect([E.researchShare(cat, GOOD), cat.inv[GOOD]]).toEqual([0, { qty: 1000, cost: 100, quality: 70, rp: 40 }]);
    ok(E.wakeCompany(s, E.keyOf(byName(s, 'Ann')))); work(s, { Ann: 1 });
    expect(cat.inv[GOOD]).toMatchObject({ rp: 20, quality: expect.closeTo(70 - W * 20, 9) });
  });
  it('never fall below nothing, and carry no points once they have none', () => {
    expect(E.agedLot({ quality: 1, rp: 100 }, 0.3, 2)).toEqual({ quality: 0, rp: 50 });
    const plain = { quality: 50 }, top = { quality: 90, rp: 100 };
    expect(E.agedLot(plain, 0.3, 2)).toBe(plain); expect(E.agedLot(top, 0.3, 0.5)).toBe(top);
  });
});

describe('the research in goods goes with them', () => {
  const near = (h: Holding | undefined, parts: [number, number][]): void => {
    const n = parts.reduce((a, [q]) => a + q, 0);
    expect(h!.rp ?? 0).toBeCloseTo(parts.reduce((a, [q, rp]) => a + q * rp, 0) / n, 6);
  };
  it('from the building into stock, and into the stock of the store and the company that buy it', () => {
    const s = world(), ben = byName(s, 'Ben'), cat = byName(s, 'Cat'); give(s, GOOD, { Ann: 1, Ben: 0.6 });
    // Cat sells it in a store and makes none; Ben makes some and asks little for it.
    siteOf(cat, GOOD).paused = true; siteOf(s, GOOD).paused = true; ok(E.setAskOffset(ben, GOOD, -0.3));
    stock(ben, GOOD, 300_000_000, 70, 30); pileUp(ben); stock(cat, GOOD, 1000, 60, 90);
    const made = (): number => ben.flows[GOOD]!.produced;
    // The store that sells this good.
    const shop = ALL_PRODUCT_IDS.find((id) => isStore(id) && merchOf(id).includes(GOOD))!;
    ok(E.build(cat, shop, 0)); const f = siteOf(cat, shop); f.buildTicksLeft = 0; if (f.machines) f.machineWant = Math.round(E.normalMachines(shop, 1));
    let bought = 0;
    for (let i = 0; i < 4 && !bought; i++) {
      const had = { ...cat.inv[GOOD]! }, was = { ...ben.inv[GOOD]! };
      E.advanceTick(s);
      expect(made()).toBeGreaterThan(0);
      near(ben.inv[GOOD], [[was.qty, was.rp!], [made(), 60]]);
      const deals = s.trades!.filter((t) => t.buyer === cat.id && t.product === GOOD), mine = deals.filter((t) => t.seller === ben.id).reduce((a, t) => a + t.units, 0), all = (cat.flows[GOOD]?.bought ?? 0) + (cat.flows[GOOD]?.imported ?? 0);
      if (mine > 0) { near(cat.inv[GOOD], [[had.qty, had.rp!], [mine, ben.inv[GOOD]!.rp!], [all - mine, 0]]); bought = mine; }
    }
    expect(bought).toBeGreaterThan(0);
    graded(s); E.assertSound(s);
  });
  it('from another city to where it is used, as units that leave take their part along', () => {
    const s = world(), ben = byName(s, 'Ben'); give(s, GOOD, { Ann: 1 });
    // All of it lies in another city than the one where it was made.
    stock(ben, GOOD, 300_000_000, 70, 33); ben.invAt![GOOD] = [0, 300_000_000, ...ben.invAt![GOOD]!.slice(2)]; siteOf(ben, GOOD).paused = true;
    E.advanceTick(s);
    const sold = 300_000_000 - ben.inv[GOOD]!.qty;
    expect(sold).toBeGreaterThan(0);
    expect(ben.inv[GOOD]).toMatchObject({ quality: 70, rp: 33 });
  });
  it('through a batch made ahead of the week, which goes back to the last bit, also when the bar moved in between', () => {
    const s = world(), ben = byName(s, 'Ben'); give(s, GOOD, { Ann: 1, Ben: 0.6 }); give(s, 'M8', { Ann: 1 });
    stock(ben, GOOD, 50_000, 70, 30); pileUp(ben);
    for (const i of RECIPES[GOOD].inputs) if (RECIPES[i.productId].storable) stock(ben, i.productId, 900_000_000, 66, i.productId === 'M8' ? 50 : undefined);
    const plain = E.cloneWorld(s), twin = byName(plain, 'Ben'), before = packed(s);
    E.startProduction(ben);
    const batch = ben.ahead!.find((b) => b.product === GOOD)!;
    expect([batch.goods.rp, batch.was!.rp, batch.used.find((u) => u.id === 'M8')!.lot.rp]).toEqual([60, 30, 50]);
    near(ben.inv[GOOD], [[50_000, 30], [batch.goods.qty, 60]]);
    const moved = E.cloneWorld(s);
    E.takeBackBatches(ben);
    expect(packed(s)).toBe(before);
    for (const x of [moved, plain]) { work(x, { Ann: 0.4 }); work(x, { Ann: 0.2 }, 'M8'); }
    expect(byName(moved, 'Ben').ahead!.find((b) => b.product === GOOD)!.goods.rp).toBeCloseTo(60 / 1.4, 9);
    E.takeBackBatches(byName(moved, 'Ben'));
    expect(packed(moved)).toBe(packed(plain));
    expect(twin.inv[GOOD]!.rp).toBeCloseTo(30 / 1.4, 9);
    // More of it bought meanwhile: the goods made ahead leave what was there and what came.
    const c = byName(E.cloneWorld(s), 'Ben'); E.startProduction(c); E.addLot(c.inv[GOOD]!, { qty: 25_000, cost: 0, quality: 40 }); c.invAt![GOOD]![0] += 25_000;
    E.takeBackBatches(c);
    near(c.inv[GOOD], [[50_000, 30], [25_000, 0]]); expect(c.inv[GOOD]!.quality).toBeCloseTo(60, 6);
  });
  it('through work carried over to the next week', () => {
    const s = world(), T: ProductId = 'T13'; ok(E.build(s, T, 0)); const f = siteOf(s, T); f.buildTicksLeft = 0; f.machineWant = Math.round(E.normalMachines(T, 1)); E.advance(s, 2);
    give(s, T, { Ann: 1, Ben: 0.5 });
    // Nobody pays this much, so what it makes is carried over.
    ok(E.setAskPrice(s, T, 9_999_999_00)); E.advance(s, 2);
    const w = s.wip![T]!;
    expect(w.qty).toBeGreaterThan(0); expect(w.rp!).toBeGreaterThan(50); // the last of what was made before is still in it
    s.wip = { ...s.wip, [T]: { ...w, rp: 40 } };
    E.advanceTick(s);
    // The week's work is what was carried, at its points, and new work at the top.
    const now = s.wip![T]!, cap = now.qty;
    expect(now.rp).toBeCloseTo((40 * Math.min(w.qty, cap) + 100 * (cap - Math.min(w.qty, cap))) / cap, 6);
    const q = now.quality, rp = now.rp!; work(s, { Ann: 0.25 }, T);
    expect(s.wip![T]).toMatchObject({ rp: expect.closeTo(rp / 1.25, 9), quality: expect.closeTo(q - E.researchWeightOf(T) * (rp - rp / 1.25), 9) });
  });
  it('through the fields of a farm', () => {
    const s = world(), C: ProductId = 'F1'; ok(E.build(s, C, 0)); const f = siteOf(s, C); f.buildTicksLeft = 0; f.machineWant = Math.round(E.normalMachines(C, 1)); give(s, C, { Ann: 1, Ben: 0.5 });
    for (let i = 0; i < 30 && !siteOf(s, C).crop?.length; i++) E.advanceTick(s);
    const lot = { ...siteOf(s, C).crop![0] }; expect(lot.rp).toBe(100);
    work(s, { Ann: 0.25 }, C);
    expect(siteOf(s, C).crop![0]).toEqual({ ...lot, rp: expect.closeTo(80, 9), quality: expect.closeTo(lot.quality - E.researchWeightOf(C) * 20, 9) });
    const g = structuredClone(siteOf(s, C)); let out: Holding | null = null;
    for (let i = 0; i < 60 && !out; i++) out = E.growCrop(g, { qty: lot.qty, cost: 0, quality: 50 });
    expect(out!.rp!).toBeGreaterThan(0); expect(out!.rp!).toBeLessThan(80);
  });
  it('through a takeover, in stock and in work, and ages once when that moves the bar', () => {
    const rich = (c: GameState): void => E.post(c.ledger, { cash: 900_000_000_00, paidIn: -900_000_000_00 }, c.cf, 'financing');
    const s = world(), ben = byName(s, 'Ben'), T: ProductId = 'T13'; give(s, GOOD, { Ann: 1, Ben: 0.5 }); rich(s);
    stock(s, GOOD, 3000, 60, 20); stock(ben, GOOD, 1000, 80, 60);
    for (const [c, qty, rp] of [[s, 1000, 10], [ben, 3000, 50]] as const) { c.wip = { [T]: { qty, cost: 0, quality: 50, rp } }; }
    E.takeOver(s, s, ben);
    near(s.inv[GOOD], [[3000, 20], [1000, 60]]); expect(s.inv[GOOD]!.quality).toBeCloseTo(65, 9); near(s.wip![T], [[1000, 10], [3000, 50]]);
    // The only ones who know of a product are away: who takes one of them over sets a lower bar than stood before.
    const t = world(); rich(t); const cat = byName(t, 'Cat'), C: ProductId = 'F1'; ok(E.build(byName(t, 'Ben'), C, 0)); give(t, C, { Cat: 1, Ben: 0.5 });
    siteOf(byName(t, 'Ben'), C).crop = [{ qty: 1000, cost: 0, quality: 50, rp: 20 }]; stock(t, C, 1000, 60, 30);
    for (const c of [cat, byName(t, 'Ben')]) { c.frozen = true; } E.resettleResearch(t);
    byName(t, 'Ben').frozen = false; byName(t, 'Ben').research = { [C]: 0.5 }; cat.research = { [C]: 1 }; byName(t, 'Ben').frozen = true;
    E.takeOver(t, t, byName(t, 'Ben'));
    expect([t.research![C], siteOf(t, C).crop![0].rp, t.inv[C]!.rp]).toEqual([1, 40, 60]);
  });
  it('through a save, as database rows, and on a light copy, where nothing is written to what it shares', () => {
    const s = world(), cat = byName(s, 'Cat'), ben = byName(s, 'Ben'); give(s, GOOD, { Ann: 1, Ben: 0.5 }); give(s, 'F1', { Ann: 1, Ben: 0.5 });
    stock(cat, GOOD, 1000, 70, 40); cat.wip = { [GOOD]: { qty: 1000, cost: 0, quality: 70, rp: 40 } }; E.startProduction(ben); ok(E.build(cat, 'F1', 0)); siteOf(cat, 'F1').crop = [{ qty: 1, cost: 0, quality: 40, rp: 50 }];
    expect(packed(fromRows(toRows(s)))).toBe(packed(s));
    expect(packed(E.importSave(E.exportSave(s)) as GameState)).toBe(packed(s));
    const full = E.cloneWorld(s), sealed = E.cloneWorld(s), before = packed(s); E.sealWorld(sealed);
    const does = (x: GameState): string => { ok(E.resetCompany(x)); E.assertSound(x); return packed(x); };
    const light = E.tried.light, got = E.tryOn(sealed, does);
    expect(got).toBe(does(full)); expect(E.tried.light).toBe(light + 1); expect(packed(sealed)).toBe(before);
    expect(byName(full, 'Cat').inv[GOOD]!.rp).toBe(80); expect(byName(full, 'Cat').wip![GOOD]!.rp).toBe(80); expect(siteOf(byName(full, 'Cat'), 'F1').crop![0].rp).toBe(100); // the leader is gone
  });
  it('and no player is told', () => {
    const s = world(); give(s, GOOD, { Ann: 1, Ben: 0.5 }); ok(E.setAskPrice(s, GOOD, 9_999_00)); E.advance(s, 2);
    expect(lotsOf(s).some((h) => h.rp)).toBe(true);
    for (const v of [playerView(s), playerView(byName(s, 'Ben')), publicView(s)]) expect(JSON.stringify(v)).not.toMatch(/"rp"/);
  });
});

describe('a long game', () => {
  it('keeps its books whole with two labs, stores and a chain of factories, and moves no money by ageing', () => {
    const s = world(), ben = byName(s, 'Ben');
    for (const id of ['M8', 'M6'] as ProductId[]) { ok(E.build(s, id, 0)); ok(E.setMachineWant(s, siteOf(s, id).id, Math.round(E.normalMachines(id, 1)))); }
    ok(E.setResearch(s, siteOf(s, LAB).id, GOOD)); ok(E.setResearch(ben, siteOf(ben, LAB).id, 'M8'));
    let aged = 0;
    for (let i = 0; i < 60; i++) {
      for (const c of [s, ben]) E.payTaxes(c);
      if (i === 30) ok(E.setResearch(ben, siteOf(ben, LAB).id, GOOD));
      E.advanceTick(s); E.assertSound(s); graded(s);
      const t = E.cloneWorld(s), before = books(t), quality = JSON.stringify(E.companiesOf(t).map((c) => lotsOf(c).map((h) => h.quality)));
      work(t, { Ann: 0.1, Ben: 0.02 });
      expect(books(t)).toBe(before); E.assertSound(t);
      if (JSON.stringify(E.companiesOf(t).map((c) => lotsOf(c).map((h) => h.quality))) !== quality) aged++;
    }
    expect(aged).toBeGreaterThan(50);
  }, 240_000);
  it('leaves no mark while nobody does research', () => {
    const s = world(); E.advance(s, 5);
    expect(packed(s)).not.toMatch(/"rp"/);
  });
});

describe('a save from when goods did not age', () => {
  it('loads with its stock as it was, and what is made from then on ages', () => {
    const read = (): GameState => JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v19-research.json.gz', import.meta.url))).toString()) as GameState;
    const was = read(), s = E.upgradeSave(read());
    expect([was.ahead!.length > 0, Object.keys(was.research!), was.schema]).toEqual([true, [GOOD], 19]);
    mergeRetired(was); // the stock of a product that is gone has joined another's (retired.test.ts)
    [was, ...was.rivals!].forEach((c, i) => { const now = [s, ...s.rivals!][i]; const { M33: rubber, ...inv } = now.inv; expect([inv, now.wip, now.ahead]).toEqual([c.inv, c.wip, c.ahead]); if (rubber) expect(now.ai).toBeTruthy(); }); // rubber is new with the plants that make it
    ok(E.setAskPrice(s, GOOD, 9_999_00)); E.advance(s, 3); E.assertSound(s); graded(s);
    const h = s.inv[GOOD]!;
    expect([h.rp! > 0, h.rp! < 100]).toEqual([true, true]); // some old, some new
  });
});
