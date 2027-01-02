/** What a private company keeps to itself although it trades with everybody: its stock, its part of the market, its lanes and whether its player is away. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { tunedRecipes } from '../src/data/balance.ts';
import { LAND } from '../src/data/land.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { orderEffect, PREVIEWS, runPreview } from '../src/server/previews.ts';
import type { PreviewResults } from '../src/server/previews.ts';
import { demandText } from '../src/live/physical.ts';
import { Freight, Prices } from '../src/live/screens/Mkts.tsx';
import { setCatalog } from '../src/live/catalog.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { fullRanks, playerView, publicView, ranksFor } from '../src/server/views/index.ts';
import { books, players } from './rankWorld.ts';

type Source = PreviewResults['sourceNow'];
const ok = (r: string | null): void => expect(r).toBeNull();
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const cash = (c: GameState, n: number): void => E.post(c.ledger, { cash: n, paidIn: -n }, c.cf, 'financing');
const source = (c: GameState, credit?: number): Source => plain(runPreview(PREVIEWS.sourceNow, E.cloneWorld(c), credit ? { credit } : {}) as Source);
const lineOf = (p: Source, id: string) => p.lines.find((l) => l.product === id)!;
const named = (w: GameState, name: string): GameState => E.humansOf(w).find((c) => E.nameOf(c) === name)!;

/** Ann sells, Ben asks, Cleo is a third. Ann and Cleo are private. */
let base: GameState;
function people(): { ann: GameState; ben: GameState; cleo: GameState } { const w = E.cloneWorld(base); return { ann: E.humansOf(w)[0], ben: named(w, 'Ben'), cleo: named(w, 'Cleo') }; }
beforeAll(() => {
  base = E.newGame(5, { personalCash: 1_000_000_00, injection: 40_000_000_00, spans: 1000 });
  for (const name of ['Ben', 'Cleo']) expect(E.joinWorld(base, { name })).not.toBeTypeOf('string');
  for (const c of E.humansOf(base)) if (c !== base) cash(c, 40_000_000_00);
  const ben = named(base, 'Ben');
  ok(E.build(ben, 'F18', 0)); ben.facilities[0].machineWant = Math.round(E.normalMachines('F18', 1));
  for (let t = 0; t < 12; t++) E.advanceTick(base);
  ben.founder!.welcomeUntil = 0;
});
/** Gives a company goods that it sells at a part of the market price. */
function sells(c: GameState, id: ProductId, units: number, at: number) {
  const h = E.holdingOf(c, id), cost = E.valueOf(units, 100), p = E.policyOf(c, id);
  h.qty += units; h.cost += cost; h.quality = 60; E.placeOf(c, id)[0] += units;
  E.post(c.ledger, { inventory: cost, paidIn: -cost });
  p.sell = true; p.askPrice = Math.max(1, Math.round(E.priceOf(c, id) * at));
  return p;
}
/** Gives Ann something to sell at a price nobody beats, and makes Ben want a lot of it. */
function offered(id: ProductId, units: number, want: number, only = true): { ann: GameState; ben: GameState; cleo: GameState } {
  const { ann, ben, cleo } = people(), p = sells(ann, id, units, 0.5);
  const mine = E.holdingOf(ben, id); E.post(ben.ledger, { inventory: -mine.cost, paidIn: mine.cost }); mine.qty = 0; mine.cost = 0; E.placeOf(ben, id).fill(0);
  ben.stockTargets = { ...ben.stockTargets, [`F18:${id}`]: { min: want, max: want } };
  if (only) ok(E.setBuyLimit(ben, 'F18', id, { maxPrice: Math.round(p.askPrice! * 1.3) }));
  return { ann, ben, cleo };
}

describe('Source Now and the stock of a seller we know by name', () => {
  const id: ProductId = 'F8', WANT = 60_000_000;
  const at = (stock: number, credit?: number, poor = false, only = true): Source => {
    const { ann, ben } = offered(id, stock, WANT, only);
    if (poor) cash(ben, 50_000_00 - ben.ledger.cash);
    const real = E.sourceNowPreview(ben, credit ? { credit } : {}).lines.find((l) => l.product === id)!, got = real.offers.find((o) => o.seller === E.keyOf(ann));
    if (!poor) { expect(got!.qty, 'the attack works on the engine').toBeGreaterThan(0); expect(got!.qty).toBeLessThan(WANT); }
    return source(ben, credit);
  };
  it('cannot be asked for it with a limit that only that seller meets', () => {
    const [a, ...more] = [40_000_000, 47_123_456, 90_000_000, 183_218_430].map((n) => at(n)), l = lineOf(a, id);
    expect(l.offers.map((o) => o.seller?.name)).toEqual([E.nameOf(base)]);
    expect(l).toMatchObject({ wanted: WANT, got: null, upTo: true }); expect(a.upTo).toBe(true);
    for (const b of more) expect(b).toEqual(a);
  });
  it('nor by what the next seller adds to the bill once that seller runs out', () => {
    const [a, b] = [4_000_000, 7_654_321].map((n) => {
      const { ben, cleo } = offered(id, n, 10_000_000, false); sells(cleo, id, 300_000_000, 0.7);
      const real = E.sourceNowPreview(ben).lines.find((l) => l.product === id)!; expect(real.got).toBe(real.wanted); expect(real.offers[0].qty).toBe(n);
      return source(ben);
    });
    expect(lineOf(a, id).offers.map((o) => o.seller?.name)).toEqual([E.nameOf(base), 'Cleo']);
    expect(lineOf(a, id)).toMatchObject({ upTo: true, got: 10_000_000, wanted: 10_000_000, short: [] }); // that all of it is had is no secret: nothing is short
    expect(b).toEqual(a);
  });
  it('nor by trying one amount of credit after another', () => {
    for (const credit of [undefined, 1_000_00, 20_000_00, 300_000_00]) expect(at(90_000_000, credit, true)).toEqual(at(41_000_000, credit, true));
  });
  it('nor by asking what the order does to the money', () => {
    for (const n of [40_000_000, 90_000_000]) {
      const { ben } = offered(id, n, WANT), r = orderEffect(ORDER_TYPES.sourceNow, ben, {});
      expect(r.refusal).toBeNull(); expect(r.after).toBeNull();
    }
  });
  it('and the offers to our buildings do not say how much there is', () => {
    const offers = [40_000_000, 90_000_000].map((n) => plain(playerView(offered(id, n, WANT).ben).me.buying));
    expect(offers[0]).toEqual(offers[1]); expect(JSON.stringify(offers[0])).toContain(E.nameOf(base));
  });
  it('the figures are never less than it costs, and add up', () => {
    for (const poor of [false, true]) for (const only of [false, true]) {
      const { ben } = offered(id, 90_000_000, WANT, only);
      if (poor) cash(ben, 50_000_00 - ben.ledger.cash);
      const real = E.sourceNowPreview(ben), p = source(ben);
      expect(p.goods! + p.premium! + p.freight!).toBe(p.total); expect(p.cashAfter).toBe(p.cash! - p.total! + p.creditUsed!);
      expect(p.total).toBeGreaterThanOrEqual(real.total); expect(p.fullCost).toBeGreaterThanOrEqual(real.fullCost); expect(p.cashAfter).toBeLessThanOrEqual(real.cashAfter);
      expect(p.refusal).toBe(real.refusal);
      for (const l of real.lines) expect(lineOf(p, l.product).cost).toBeGreaterThanOrEqual(l.cost);
    }
  });
  it('gives plain figures where the seller has more than enough', () => {
    const { ben } = offered(id, 2_000_000_000, 1_000_000), real = E.sourceNowPreview(ben).lines.find((l) => l.product === id)!, l = lineOf(source(ben), id);
    expect(l).toMatchObject({ upTo: false, got: real.got, wanted: real.wanted, cost: real.cost }); expect(l.got).toBe(l.wanted);
  });
  it('holds for a used machine too: the seller is named, and how many there are is not told', () => {
    const shown = [1, 2].map((n) => {
      const { ann, ben, cleo } = people(), f = ben.facilities[0], oem = RECIPES[f.recipe].maintenanceOemId, each = Math.round(E.unitsPerMachine(f.recipe, 1) * 1000);
      f.buildTicksLeft = 0; f.machines = []; f.machineWant = 6;
      ann.usedMachines = [{ id: 1, product: oem, units: n * each, each, q: 45, cost: 1000_00 * n, since: ann.tick, from: 1, city: 0 } as never];
      sells(cleo, oem, 1_000_000, 3); // one company may take only a part of all that is for sale
      ok(E.setMachineLimits(ben, f.id, { maxPrice: Math.round(E.usedAsk(ann, oem, 45) * 1.1) + E.freightPerUnit(ann, oem, 0, 0) })); ok(E.setAllowImport(ben, oem, false));
      expect(E.sourceNowPreview(ben).lines.find((l) => l.facility === f.id)!.got).toBe(n * each);
      return { source: source(ben), machines: plain(playerView(ben).me.facilities[0].machines) };
    });
    expect(shown[0]).toEqual(shown[1]);
    const l = shown[0].source.lines.find((x) => x.facility !== null)!;
    expect(l).toMatchObject({ got: null, upTo: true }); expect(l.offers[0].seller).toEqual({ id: E.keyOf(base), name: E.nameOf(base) });
  });
});

describe('who sold what', () => {
  const id: ProductId = 'M1', END = 12;
  /** Writes what each company sold of one product in the closed month, and lists the companies named. */
  function month(sold: Record<string, number>, listed: string[]): GameState {
    const w = E.cloneWorld(base), all = E.companiesOf(w), price = 200; let units = 0;
    for (const c of all) {
      const n = sold[E.nameOf(c)] ?? 0, close = c.history.find((h) => h.tick === END)!;
      close.sales = { ...close.sales }; delete close.sales[id];
      if (n) close.sales[id] = { ...Object.values(close.sales)[0], units: n, revenue: E.valueOf(n, price) } as never;
      units += n;
      const x = E.listingOf(c); if (x) x.public = listed.includes(E.nameOf(c));
    }
    w.monthTraded!.closes.find((x) => x.tick === END)!.units[id] = units;
    return w;
  }
  let c1: string, c2: string;
  beforeAll(() => { const ai = E.companiesOf(base).filter((c) => c.ai); [c1, c2] = ai.map(E.nameOf); });
  const rowsOf = (w: GameState) => plain(publicView(E.worldOf(w)).market.products[id].lastMonth)!;

  it('names the listed companies and puts all private ones in one row', () => {
    const last = rowsOf(month({ [c1]: 500_000, Ben: 200_000, Cleo: 100_000, [c2]: 200_000 }, [c1]));
    expect(last).toMatchObject({ toTick: END, rough: false, units: 1_000_000 });
    expect(last.rows.map((r) => [r.company?.name ?? null, r.units, r.share])).toEqual([[c1, 500_000, 0.5], [null, 500_000, 0.5]]);
  });
  it('gives tenths and no units while only one or two private companies sold it', () => {
    for (const sold of [{ [c1]: 430_000, Ben: 570_000 }, { [c1]: 430_000, Ben: 333_000, Cleo: 237_000 }]) {
      const last = rowsOf(month(sold, [c1]));
      expect(last).toMatchObject({ rough: true, units: null }); expect(last.rows.map((r) => [r.company?.name ?? null, r.units, r.share])).toEqual([[c1, null, 0.4], [null, null, 0.6]]);
      expect(last.rows[1].avgPrice).toBeNull();
    }
  });
  it('a seller or buyer cannot work out the sales of a private rival from its own and the shares', () => {
    // Cleo's sales differ by a tenth, ours do not: everything Ben is sent stays the same.
    const seen = (cleo: number) => { const w = month({ [c1]: 300_000, Ben: 300_000, Cleo: cleo }, [c1]), v = plain(playerView(named(w, 'Ben'))); return { last: v.market.products[id].lastMonth, about: v.me.about, companies: v.companies.map((c) => ({ ...c, summary: null })) }; };
    expect(seen(400_000)).toEqual(seen(440_000));
    const own = seen(400_000).about; expect(own.unitShare![id]!.share).toBe(0.3); expect(own.rough).toContain(id);
    // Bought goods next to their exact part of the market would give it away as well.
    const bought = (cleo: number) => { const w = month({ Cleo: cleo }, []), ben = named(w, 'Ben'), close = ben.history.find((h) => h.tick === END)!; close.bought = { ...close.bought, [id]: 100_000 }; return playerView(ben).me.products[id]?.boughtShare; };
    expect(bought(400_000)).toMatchObject({ share: 0.3, rough: true }); expect(bought(390_000)).toEqual(bought(400_000));
  });
  it('a company sees its own part exactly when there is no single private rival to protect', () => {
    for (const sold of [{ [c1]: 430_000, Ben: 570_000 }, { [c1]: 230_000, Ben: 570_000, Cleo: 100_000, [c2]: 100_000 }]) {
      const v = playerView(named(month(sold, [c1]), 'Ben'));
      expect(v.me.about.unitShare![id]!.share).toBeCloseTo(0.57, 12); expect(v.me.about.marketShare![id]).toBeCloseTo(0.57, 12); expect(v.me.about.rough).not.toContain(id);
      expect(v.companies.find((c) => c.name === 'Ben')).toMatchObject({ marketShare: null, marketShareBefore: null, unitShare: null });
    }
  });
  it('says of each month whether its parts are in tenths', () => {
    const w = month({ [c1]: 400_000, Ben: 100_000, Cleo: 200_000, [c2]: 300_000 }, [c1]), BEFORE = END - 4, then: Record<string, number> = { [c1]: 630_000, Ben: 100_000, Cleo: 270_000 };
    for (const c of E.companiesOf(w)) {
      const close = c.history.find((h) => h.tick === BEFORE)!, n = then[E.nameOf(c)]; close.sales = { ...close.sales }; delete close.sales[id];
      if (n) close.sales[id] = { units: n, revenue: E.valueOf(n, 200) } as never;
    }
    const ben = named(w, 'Ben'); w.monthTraded!.closes.find((x) => x.tick === BEFORE)!.units[id] = 1_000_000;
    for (const t of [BEFORE, END]) { const close = ben.history.find((h) => h.tick === t)!; close.bought = { ...close.bought, [id]: 50_000 }; }
    const v = plain(playerView(ben)), last = v.market.products[id].lastMonth!, rival = v.companies.find((c) => c.name === c1)!;
    expect(last).toMatchObject({ rough: false, roughBefore: true }); expect(last.rows[0]).toMatchObject({ share: 0.4, was: 0.6 });
    expect(rival.unitShare![id]).toEqual({ share: 0.4, was: 0.6 }); expect(rival.marketShareBefore![id]).toBe(0.6);
    expect(v.me.about.rough).not.toContain(id); expect(v.me.about.roughBefore).toContain(id);
    expect(v.me.products[id]!.boughtShare).toEqual({ share: 0.05, was: 0.1, rough: false, roughBefore: true });
  });
  it('the list of companies follows the same rule for the listed ones', () => {
    const of = (sold: Record<string, number>) => publicView(E.worldOf(month(sold, [c1]))).companies.find((c) => c.name === c1)!;
    expect(of({ [c1]: 430_000, Ben: 570_000 })).toMatchObject({ marketShare: { [id]: 0.4 }, unitShare: { [id]: { share: 0.4 } } });
    expect(of({ [c1]: 430_000 }).marketShare![id]).toBe(1);
  });
});

describe('what one private company can make, and its ports and airfields', () => {
  /** Every company holds what all share. */
  const made = (w: GameState, sites: GameState['realmSites']): void => { for (const c of E.companiesOf(w)) c.realmSites = sites; };
  /** Who has how many levels of a building for a product in city 0. Nobody else makes it. */
  function makers(id: ProductId, levels: Record<string, number>, listed: string[] = []): { ben: GameState; w: GameState } {
    const w = E.cloneWorld(base);
    for (const c of E.companiesOf(w)) {
      const like = E.humansOf(w).flatMap((x) => x.facilities)[0], n = levels[E.nameOf(c)];
      c.facilities = c.facilities.filter((f) => f.recipe !== id);
      if (n) c.facilities.push({ ...structuredClone(like), id: 9_000, recipe: id, city: 0, level: n, count: 1 });
      if (listed.includes(E.nameOf(c))) E.listingOf(c)!.public = true;
    }
    made(w, E.realmSitesOf(E.runningOf(w), w.cities!.length));
    return { ben: named(w, 'Ben'), w };
  }
  const builds = (c: GameState, id: ProductId) => {
    const b = plain(runPreview(PREVIEWS.build, E.cloneWorld(c), { recipe: id, city: 0 })) as PreviewResults['build'], row = (plain(runPreview(PREVIEWS.buildList, E.cloneWorld(c), { city: 0 })) as PreviewResults['buildList']).find((r) => r.recipe === id)!;
    return { market: b.market, cities: b.cities.map(({ city, capacity, room, rough }) => ({ city, capacity, room, rough })), room: row.room, rough: row.rough };
  };
  const wanted = (id: ProductId): number => { const b = E.buildBrief(named(base, 'Ben'), id); return b.local ? b.cities[0].demand + (b.households ? (b.business * b.cities[0].demand) / b.households : 0) : b.households + b.business; };
  const oneLevel = (id: ProductId): number => E.realmSitesOf([named(makers(id, { Cleo: 1 }).w, 'Cleo')], 1)[id]![0], levelsFor = (id: ProductId, part: number): number => (part * wanted(id)) / oneLevel(id);
  /** Something that sells only where it is made, and that many buildings are needed for. */
  const local = (): ProductId => (Object.keys(RECIPES) as ProductId[]).find((id) => E.sellsLocally(id) && wanted(id) > 5 * oneLevel(id))!;

  it('what a city can make is the same to others however much its one private maker has', () => {
    for (const id of ['M1', local()] as ProductId[]) {
      const seen = (part: number, own = 0) => { const { ben } = makers(id, { Cleo: levelsFor(id, part), Ben: own }); return { all: plain(playerView(ben)).cities.map((c) => c.capacity), ...builds(ben, id) }; };
      const few = seen(0.45); expect(few).toEqual(seen(0.55)); expect(few.all[0][id]).toBeNull();
      expect(few.cities[0]).toMatchObject({ rough: true }); expect(few.rough).toBe(true); expect(few.room).toBeCloseTo(0.5, 6); expect(few.market.rough).toBe(true);
      // Past all that is wanted nothing more is told, and our own buildings do not help to take the rest away.
      expect(seen(1.1)).toEqual(seen(3)); expect(seen(0.45, 2)).toEqual(seen(0.55, 2));
      // Nor do buildings we have ordered and could take back: they move what we see only by what they can make.
      const at = (own: number) => { const { ben, w } = makers(id, { Cleo: levelsFor(id, 0.45), Ben: own }); made(w, makers(id, { Cleo: levelsFor(id, 0.45) }).w.realmSites); return builds(ben, id).cities[0].capacity; };
      expect(at(5)).toBe(at(0));
    }
  });
  it('and is exact where no single private company can be traced', () => {
    const id: ProductId = 'M1', some = { Cleo: 7, Ben: 3 }, exact = (levels: Record<string, number>, listed: string[] = []) => { const { ben, w } = makers(id, levels, listed), b = builds(ben, id), real = w.realmSites![id]![0]; return { told: publicView(E.worldOf(w)).cities[0].capacity[id] === real, asked: b.cities[0].capacity === real && !b.market.rough && !b.cities[0].rough }; };
    const first = E.nameOf(E.humansOf(base)[0]), robot = E.nameOf(E.computersOf(base)[0]);
    expect(exact(some)).toEqual({ told: false, asked: false });
    expect(exact({ Ben: 3 })).toEqual({ told: false, asked: true });
    expect(exact({ Cleo: 7, [first]: 2 })).toEqual({ told: false, asked: true });
    expect(exact({ Cleo: 7, Ben: 3, [first]: 2 })).toEqual({ told: true, asked: true });
    expect(exact({ [robot]: 7 }, [robot])).toEqual({ told: true, asked: true });
  });

  /** Who runs how large a building that uses a good. Nobody else uses it. Written as the week's end counts it. */
  const GOOD: ProductId = 'M4', USER: ProductId = 'M15';
  function users(levels: Record<string, number>, listed: string[] = [], change?: (ben: GameState) => void): { ben: GameState; w: GameState; need: number } {
    const w = E.cloneWorld(base), like = named(base, 'Ben').facilities[0];
    for (const c of E.companiesOf(w)) {
      c.facilities = c.facilities.filter((f) => !E.inputsOf(f).some((i) => i.productId === GOOD));
      const n = levels[E.nameOf(c)]; if (n) c.facilities.push({ ...structuredClone(like), id: 9_100, recipe: USER, city: 0, level: 1, count: n, laborFill: 1, machines: [{ n: n * E.normalMachines(USER, 1), q: 60 }] });
      if (listed.includes(E.nameOf(c))) E.listingOf(c)!.public = true;
    }
    const needs: Record<string, number> = {}; for (const c of E.runningOf(w)) for (const [id, n] of E.weeklyNeeds(c, w.tick)) needs[id] = (needs[id] ?? 0) + n;
    for (const c of E.companiesOf(w)) c.realmNeeds = needs;
    const ben = named(w, 'Ben'); change?.(ben); return { ben, w, need: needs[GOOD] ?? 0 };
  }
  it('what companies use is the same to others however much its one private user needs', () => {
    const unit = users({ Cleo: 100 }).need / 100, count = (part: number): number => Math.round((part * tunedRecipes()[GOOD].depthMilli) / unit);
    expect(unit).toBeGreaterThan(0);
    const seen = (part: number, own = 0, change?: (ben: GameState) => void) => { const { ben } = users({ Cleo: count(part), Ben: own }, [], change); return { told: plain(playerView(ben)).market.products[GOOD], ...builds(ben, GOOD) }; };
    const some = seen(0.45); expect(some).toEqual(seen(0.55)); expect(some.told.businessNeed).toBeNull();
    expect(some.market).toMatchObject({ business: tunedRecipes()[GOOD].depthMilli / 2, roughNeed: true }); expect(some.rough).toBe(true);
    // A small user is next to nothing, and then there is nothing to measure what is made by.
    const few = seen(0.02); expect(few).toEqual(seen(0.1)); expect(few.market).toMatchObject({ business: 0, roughNeed: true, room: null });
    // Our own need is exact, and does not help to take the rest away. Nor does a building of ours that we stop for a moment.
    const both = seen(0.45, 3); expect(both).toEqual(seen(0.55, 3)); expect(both.market.business! - some.market.business!).toBeCloseTo(3 * unit, -1);
    expect(seen(0.45, 3, (ben) => { ben.facilities.at(-1)!.paused = true; }).market).toEqual({ ...some.market });
    // Nor does stopping it move the steps in which its one other user's own output is told.
    const makes = (paused: boolean) => {
      const { ben, w } = users({ Cleo: count(0.5), Ben: count(0.3) }), cleo = named(w, 'Cleo'); for (const c of E.companiesOf(w)) c.facilities = c.facilities.filter((f) => f.recipe !== GOOD);
      cleo.facilities.push({ ...structuredClone(cleo.facilities.at(-1)!), id: 9_200, recipe: GOOD, count: Math.round((0.18 * tunedRecipes()[GOOD].depthMilli) / tunedRecipes()[GOOD].capacityMilli) });
      made(w, E.realmSitesOf(E.runningOf(w), w.cities!.length)); ben.facilities.at(-1)!.paused = paused; return builds(ben, GOOD);
    };
    expect(makes(true).market.capacity).toBeGreaterThan(0); expect(makes(true).market.capacity).toBe(makes(false).market.capacity); expect(makes(true).market.room).not.toBe(makes(false).market.room);
  });
  it('and is exact where no single private user can be traced', () => {
    const first = E.nameOf(E.humansOf(base)[0]), robot = E.nameOf(E.computersOf(base)[0]), exact = (levels: Record<string, number>, listed: string[] = []) => { const { ben, w, need } = users(levels, listed), b = builds(ben, GOOD).market; return { told: publicView(E.worldOf(w)).market.products[GOOD].businessNeed === need, asked: b.business === need && !b.roughNeed }; };
    expect(exact({})).toEqual({ told: true, asked: true });
    expect(exact({ Ben: 3 })).toEqual({ told: false, asked: true });
    expect(exact({ Cleo: 700, Ben: 3 })).toEqual({ told: false, asked: false });
    expect(exact({ Cleo: 7, [first]: 2 })).toEqual({ told: false, asked: true });
    expect(exact({ Cleo: 7, Ben: 3, [first]: 2 })).toEqual({ told: true, asked: true });
    expect(exact({ [robot]: 7 }, [robot])).toEqual({ told: true, asked: true });
    expect(exact({ Cleo: 7, [robot]: 7 }, [robot])).toEqual({ told: false, asked: true });
  });
  it('the build window says that what companies use is about right', () => {
    setCatalog(plain(catalogOf(base)));
    const unit = users({ Cleo: 100 }).need / 100, says = (part: number): string => demandText(plain(runPreview(PREVIEWS.build, E.cloneWorld(users({ Cleo: Math.round((part * tunedRecipes()[GOOD].depthMilli) / unit) }).ben), { recipe: GOOD, city: 0 })) as PreviewResults['build'], 'X');
    expect(says(0.5)).toMatch(/companies use ~\S+\. .*~ means about\. Where the only other user is a private company/); expect(says(0.01)).toMatch(/companies use little\. All makers together can make [\d,.KM]+\. ~ means about/);
  });

  /** An airfield in city 0 for each of these, by levels, with all lanes bringing it as much as last week. */
  function airfields(levels: Record<string, number>, building = 0): GameState {
    const w = E.cloneWorld(base), book = w.haul!; book.terminals = (book.terminals ?? []).filter((t) => t.kind !== 'airport' || t.city !== 0);
    for (const [name, level] of Object.entries(levels)) book.terminals.push({ id: 900 + book.terminals.length, kind: 'airport', city: 0, owner: E.keyOf(E.companiesOf(w).find((c) => E.nameOf(c) === name)!), level, book: 0, accumDep: 0, opened: 1, ...(building ? { adding: { levels: building, ticksLeft: 2 } } : {}) });
    book.lastTermPaid = { ...book.lastTermPaid, 'airport:0': E.publicTerminalRoom(w, 'airport', 0) * 0.5 * (book.index || 1) };
    return named(w, 'Ben');
  }
  const ports = (c: GameState) => ({ view: plain(playerView(c)).cities[0].terminals.airport, quote: plain(runPreview(PREVIEWS.terminal, E.cloneWorld(c), { kind: 'airport', city: 0 })) as PreviewResults['terminal'] });
  it('the room of the one private airfield in a city is not told, nor does the quote for another give it away', () => {
    const few = ports(airfields({ Cleo: 1 })); expect(few).toEqual(ports(airfields({ Cleo: 2 }))); expect(few.quote).toEqual(ports(airfields({ Cleo: 1 }, 1)).quote);
    expect(few.view).toMatchObject({ companyRoom: null, companyUsed: null, rough: true }); expect(few.quote.rough).toBe(true); expect(few.quote.companyRoom).toBeGreaterThan(0);
    const mine = ports(airfields({ Cleo: 1, Ben: 2 })); expect(mine).toEqual(ports(airfields({ Cleo: 2, Ben: 2 }))); expect(mine.view.rough).toBe(true);
  });
  it('the screens say that these are about right, or that there are some', () => {
    setCatalog(plain(catalogOf(base)));
    const v = plain(playerView(airfields({ Cleo: 1 }))), page = renderToStaticMarkup(createElement(Freight, { v, open: () => {} })).replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
    expect(page).toContain('|some|private|'); expect(page).toContain('~50% full');
    const id: ProductId = 'M1', says = (part: number): string => demandText(plain(runPreview(PREVIEWS.build, E.cloneWorld(makers(id, { Cleo: levelsFor(id, part) }).ben), { recipe: id, city: 0 })) as PreviewResults['build'], 'X');
    expect(says(0.45)).toMatch(/can make ~\S+: ~50% short\. ~ means about/); expect(says(0.01)).toContain('can make little: ~100% short'); expect(says(3)).toContain('enough made');
  });
  it('nor in a small city, where a quarter of its own room is about one level', () => {
    const small = (level: number) => { const c = airfields({ Cleo: level }); for (const x of E.companiesOf(E.worldOf(c))) { x.cities![0].people = [300, 200, 100] as never; x.haul!.publicRoom = {}; x.haul!.lastTermPaid = { 'airport:0': 300_000 }; } return ports(c); };
    const one = small(1); expect(one.view.cityRoom).toBe(1_200_000); expect(one.quote.companyRoom).toBe(750_000);
    for (const n of [2, 3, 4]) expect(small(n), String(n)).toEqual(one);
  });
  it('with two others, one of them private, the quote is as rough as what everybody sees', () => {
    const robot = E.nameOf(E.computersOf(base)[0]), two = (levels: Record<string, number>) => { const c = airfields(levels); E.listingOf(E.companiesOf(E.worldOf(c)).find((x) => E.nameOf(x) === robot)!)!.public = true; return ports(c); };
    // One level each could be read off a sum of two.
    const few = two({ Cleo: 2, [robot]: 1 }); expect(few).toEqual(two({ Cleo: 3, [robot]: 1 })); expect(two({ Cleo: 1, [robot]: 1 }).quote).toEqual(few.quote);
    expect(few.view).toMatchObject({ companyRoom: null, rough: true }); expect(few.quote.rough).toBe(true);
    // Our own room stays exact on top, and nothing is held back where only listed ones are there.
    const all = airfields({ [robot]: 1 }); E.listingOf(E.companiesOf(E.worldOf(all)).find((x) => E.nameOf(x) === robot)!)!.public = true;
    expect(ports(all)).toMatchObject({ view: { rough: false }, quote: { rough: false, companyRoom: E.companyTerminalRoom(all, 'airport', 0) } });
  });
  it('what companies were paid for freight does not tell what the one private one took', () => {
    const first = E.nameOf(E.humansOf(base)[0]), PAID = 10_000_000;
    /** A week in which these took so much with their ports, lanes and depots, and the public carrier and the cities the rest. */
    const week = (terminals: Record<string, number>, lanes: Record<string, number> = {}, carriers: Record<string, number> = {}) => {
      const c = airfields(Object.fromEntries(Object.keys(terminals).map((k) => [k, 1]))), w = E.worldOf(c), sum = (x: Record<string, number>): number => Object.values(x).reduce((a, n) => a + n, 0);
      for (const x of E.companiesOf(w)) {
        const n = E.nameOf(x); delete x.hauled; x.laneFees = lanes[n] ? { 1: lanes[n] } : {}; if (carriers[n]) x.hauled = carriers[n];
        for (const t of E.terminalsOf(x)) t.last = { fee: t.kind === 'airport' && t.city === 0 ? terminals[n] ?? 0 : 0, upkeep: 0, wages: 0, depreciation: 0, propertyTax: 0, rent: 0 };
      }
      const t = sum(terminals), l = sum(lanes), k = sum(carriers), city = 1_500_000 - t;
      w.haul!.last = { paid: PAID, carriers: k, lanes: l, terminals: t, public: PAID - k - l - t, cityTerminals: city, landUnits: 0, hauledUnits: 0 };
      return { c, last: plain(playerView(c)).freight.lastWeek! };
    };
    const few = week({ Cleo: 400_000 }); expect(few.last).toEqual(week({ Cleo: 700_000 }).last); expect(few.last).toMatchObject({ paid: PAID, rough: ['terminals', 'public', 'cityTerminals'] });
    expect(week({}, { Cleo: 400_000 }).last).toEqual(week({}, { Cleo: 700_000 }).last); expect(week({}, {}, { Cleo: 400_000, Ben: 100_000 }).last).toEqual(week({}, {}, { Cleo: 700_000, Ben: 100_000 }).last);
    const many = week({ Cleo: 400_000, Ben: 100_000, [first]: 200_000 }); expect(many.last).toMatchObject({ terminals: 700_000, cityTerminals: 800_000, public: PAID - 700_000, rough: [] });
    setCatalog(plain(catalogOf(base))); const page = (c: GameState): string => renderToStaticMarkup(createElement(Freight, { v: plain(playerView(c)), open: () => {} }));
    expect(page(few.c)).toContain('little'); expect(page(few.c)).toContain('what it took is not public'); expect(page(many.c)).not.toContain('what it took is not public');
  });
  it('the owner sees its own exactly, and so does everybody where there are more', () => {
    const first = E.nameOf(E.humansOf(base)[0]), own = airfields({ Ben: 2 }), x = ports(own);
    expect(playerView(own).me.freight.terminals).toMatchObject([{ kind: 'airport', city: 0, level: 2 }]); expect(x.view.rough).toBe(true); expect(x.quote).toMatchObject({ rough: false, companyRoom: E.companyTerminalRoom(own, 'airport', 0) });
    const three = airfields({ Ben: 2, Cleo: 1, [first]: 1 }), y = ports(three);
    expect(y.view).toMatchObject({ rough: false, companyRoom: E.companyTerminalRoom(three, 'airport', 0) }); expect(y.quote).toMatchObject({ rough: false, companyRoom: y.view.companyRoom });
  });
});

describe('what else would name a private company', () => {
  it('a lane says it is there, not whose it is, and a listed company\'s says both', () => {
    const { ann } = people(); cash(ann, 50_000_000_00);
    for (const city of [0, 1]) ok(E.openTerminal(ann, 'airport', city));
    for (let t = 0; t < 30; t++) { E.advanceTick(ann); if (ann.ledger.taxesDuePriorYear < 0) E.payTaxes(ann); }
    if (!ann.facilities.some((f) => f.recipe === 'M28')) { ok(E.build(ann, 'M28', 0)); for (let t = 0; t < 12; t++) E.advanceTick(ann); }
    ok(E.openLane(ann, 'air', 0, 1));
    const seen = playerView(named(ann, 'Ben')).freight.lanes, own = playerView(ann), ours = own.me.freight.lanes.map((l) => l.id);
    expect(ours).toHaveLength(1);
    for (const lanes of [seen, own.freight.lanes]) { expect(lanes.length).toBeGreaterThan(1); for (const l of lanes) ours.includes(l.id) ? expect(l).toMatchObject({ owner: null, mode: 'air' }) : expect(l.owner).toMatchObject({ name: expect.any(String) }); }
  });
  it('the age goes on while a company stands still, and its rating, products and home city are not told', () => {
    const { ann, cleo } = people(), w = ann, age = () => publicView(E.worldOf(w)).companies.filter((c) => c.kind === 'human').map((c) => c.ageWeeks);
    E.freezeCompany(w, E.keyOf(cleo)); expect(cleo.frozen).toBeTruthy();
    const [a, , c] = age(); for (let t = 0; t < 5; t++) E.advanceTick(w);
    expect(age()[2]).toBe(c! + 5); expect(age()[0]).toBe(a! + 5); expect(E.weeksOnBooks(cleo)).toBeLessThan(c! + 5);
    expect(publicView(E.worldOf(w)).companies.find((x) => x.name === 'Ben')).toMatchObject({ rating: null, products: null, cities: null, mainCity: null, industry: expect.any(String) });
  });
  it('a private company\'s rating is told while it has bonds on offer or outstanding, and not otherwise', () => {
    const { ann, ben, cleo } = people(), rated = (c: GameState) => publicView(E.worldOf(ann)).companies.find((x) => x.id === E.keyOf(c))!.rating, book = ann.capital!;
    expect([ann, ben, cleo].map(rated)).toEqual([null, null, null]);
    for (const c of publicView(E.worldOf(ann)).companies) if (c.listed) expect(c.rating).toMatchObject({ grade: expect.any(String) });
    for (const c of [ben, cleo]) { c.credit = { ...c.credit!, grade: 3, provisional: false }; ok(E.issueBond(c, { face: 1_000_000_00, termTicks: 240, couponBp: E.floorBpOf(c, 240) + 50, mode: 'partial' })); }
    expect(book.offers!.map((o) => o.issuer)).toEqual(expect.arrayContaining([ben, cleo].map((c) => E.keyOf(c))));
    for (const c of [ben, cleo]) expect(rated(c)).toMatchObject({ grade: 'BBB' });
    ok(E.withdrawOffer(cleo, book.offers!.find((o) => o.issuer === E.keyOf(cleo))!.id)); expect(rated(cleo)).toBeNull();
    E.advanceTick(ann); // the offer sells
    expect(book.bonds.some((b) => b.issuer === E.keyOf(ben))).toBe(true); book.offers = [];
    expect(rated(ben)).toMatchObject({ grade: expect.any(String) }); expect(rated(ann)).toBeNull();
  });
  it('the stores of a city show standard and prestige, without a name for a private company, its number of stores, or anything else of them', () => {
    const { ann, ben } = people(); for (let n = 0; n < 2; n++) ok(E.build(ben, 'C5', 0));
    const shops = ben.facilities.filter((f) => f.recipe === 'C5'), stores = () => publicView(E.worldOf(ann)).cities[0].stores.filter((x) => x.company === null);
    shops.forEach((f, n) => { f.buildTicksLeft = 0; f.prestige = { now: 50.4, std: 61.7 + n, low: 'M22', log: [{ tick: 1, now: 1, std: 2 }], sold: { M22: [[1, 2]] }, cleared: { M22: { units: 777_001, revenue: 777_002 } } }; f.clearBelow = 37; });
    expect(stores()).toEqual([{ store: 'C5', company: null, standard: 62, prestige: 50 }]);
    shops[1].buildTicksLeft = 3; expect(stores()).toEqual([{ store: 'C5', company: null, standard: 62, prestige: 50 }]); // two of them, or one
    for (const x of publicView(E.worldOf(ann)).cities.flatMap((c) => c.stores)) { expect(Object.keys(x)).toEqual(['store', 'company', 'standard', 'prestige']); if (x.company) expect(publicView(E.worldOf(ann)).companies.find((c) => c.id === x.company!.id)!.listed).toBe(true); }
    const { me: _, ...others } = playerView(ann); for (const secret of ['77700', 'clearBelow', 'lowest']) expect(JSON.stringify(others)).not.toContain(secret);
  });
  it('districts are full in whole percent', () => {
    const { ann } = people();
    for (const c of publicView(E.worldOf(ann)).cities) for (const d of c.districts) expect(d.full).toBe(Number(d.full!.toFixed(2)));
    expect(LAND.cityUse).toBeGreaterThan(0);
  });
  it('land sold to somebody cannot be bought back for less, without a word on what was paid', () => {
    const { ann, ben } = people(); cash(ann, 10_000_000_00);
    ok(E.buyPlot(ann, 0, 'outskirts', 10, 'buy')); const p = ann.plots!.at(-1)!; ok(E.askForPlot(ann, p.id, 777_777_00)); ok(E.buyOffer(ben, ann.plots!.at(-1)!.offerId!));
    const q = ben.plots!.at(-1)!; ok(E.askForPlot(ben, q.id, 1_000_00));
    const said = E.offerRefusal(ann, ben.plots!.at(-1)!.offerId!); expect(said).toBe('This land cannot be bought back for less than was paid for it');
  });
  it('the screens say so in words', () => {
    setCatalog(plain(catalogOf(base)));
    const v = plain(playerView(named(E.cloneWorld(base), 'Ben'))), id = Object.keys(v.market.products).find((x) => v.market.products[x as 'M1'].shelfPrice !== null)!, draw = (what: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(what).replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
    Object.assign(v.market.products[id as 'M1'], { lastMonth: { toTick: 12, units: null, rough: true, rows: [{ company: { id: 'c9', name: 'Acme' }, units: null, share: 0.6, was: 0.6, avgPrice: 100 }, { company: null, units: null, share: 0.4, was: null, avgPrice: null }] } });
    Object.assign(v.me.about, { unitShare: { [id]: { share: 0, was: 0 } }, rough: [id] });
    const prices = draw(createElement(Prices, { v, open: () => {}, first: id }));
    for (const words of ['|Acme|', '~60%', 'Private companies', 'with us among them', '|Us|', 'under 5%', 'few private companies sell this']) expect(prices).toContain(words);
    v.freight.lanes = [{ id: 77, mode: 'air', a: 0, b: 1, level: 2, owner: null, room: 5 }];
    expect(draw(createElement(Freight, { v, open: () => {} }))).toContain('privately owned · level 2');
  });
});

describe('a licence on research', () => {
  const id: ProductId = 'M17', lab: ProductId = 'T14';
  /** Ann offers a licence, Cleo makes the product and uses it, and Ben makes the product too. */
  function licensed(): { ann: GameState; ben: GameState; cleo: GameState } {
    const all = people(), { ann, ben, cleo } = all;
    for (const [c, recipe] of [[ann, lab], [cleo, lab], [ben, id], [cleo, id]] as const) { ok(E.build(c, recipe, 0)); const f = c.facilities.at(-1)!; f.buildTicksLeft = 0; f.machines = [{ n: E.normalMachines(recipe, 1), q: 50 }]; E.poolMachines(f); f.laborFill = 1; f.lastUtil = 1; if (recipe === lab) f.researching = id; }
    ann.research = { [id]: 1 }; cleo.research = { [id]: 0.5 }; E.resettleResearch(E.worldOf(ann));
    E.policyOf(ann, id).royalty = 700; ok(E.setLicenceLimits(cleo, id, { maxRoyalty: 900, minQuality: 20 }));
    return all;
  }
  it('shows a maker the company, the research quality and the royalty, and no more', () => {
    const { ann, ben } = licensed(), { taken, offered: mine } = plain(playerView(ben).me.licences);
    expect(taken[id].offers).toEqual([{ company: { id: E.keyOf(ann), name: E.nameOf(ann) }, quality: 100, royalty: 700 }]);
    expect(mine).toEqual({});
  });
  it('does not show how much it still covers, who uses it, a price that waits, anybody\'s limits, or the level of a company that offers none', () => {
    const { ann, ben, cleo } = licensed(), look = (): string => JSON.stringify([playerView(ben), publicView(E.worldOf(ben))]), before = look();
    ann.facilities.at(-1)!.lastUtil = 0.37; E.policyOf(ann, id).pendingRoyalty = 12345;
    ann.royalties = { [id]: { units: 777, income: 888, week: { tick: ann.tick, cover: 999, used: 555, units: 444, income: 333 } } };
    cleo.licences = { [id]: { tick: cleo.tick, made: 444, quality: 99, used: [{ from: E.keyOf(ann), units: 444, quality: 100, royalty: 700, paid: 311 }] } };
    ok(E.setLicenceLimits(cleo, id, { maxRoyalty: 123, minQuality: 77 })); cleo.research = { [id]: 0.81 };
    expect(look()).toBe(before);
  });
  it('tells its owner what it brought and how much is used, and not who uses it', () => {
    const { ann, cleo } = licensed(); ann.royalties = { [id]: { units: 777, income: 888, week: { tick: ann.tick, cover: 999, used: 555, units: 444, income: 333 } } };
    const view = plain(playerView(ann).me.licences), before = JSON.stringify(view);
    expect(Object.keys(view.offered[id]).sort().join(' ')).toBe('coverage lastWeek most ready royalty total why');
    expect(view.offered[id].lastWeek).toEqual({ coverage: 999, used: 555, units: 444, income: 333 });
    cleo.licences = { [id]: { tick: cleo.tick, made: 444, quality: 99, used: [{ from: E.keyOf(ann), units: 444, quality: 100, royalty: 700, paid: 311 }] } };
    expect(JSON.stringify(playerView(ann).me.licences)).toBe(before); expect(before).not.toContain('Cleo');
  });
});

describe('research for sale', () => {
  const id: ProductId = 'M17';
  /** Ann sells her research, and Ben and Cleo make the product. Another company of Ann's ended, and its research is up for auction. */
  function selling(): { ann: GameState; ben: GameState; cleo: GameState } {
    const all = people(), { ann, ben, cleo } = all, w = E.worldOf(ann);
    for (const c of [ben, cleo]) { ok(E.build(c, id, 0)); c.facilities.at(-1)!.buildTicksLeft = 0; }
    cleo.research = { [id]: 0.7 }; ann.research = { [id]: 1 }; E.resettleResearch(w); E.auctionResearch(cleo, true);
    ok(E.offerResearch(ann, id, 777_777_00)); ann.research = { [id]: 0.853 };
    return all;
  }
  it('shows a maker the product, the seller, the research quality in whole points and the price, and of an auction no seller', () => {
    const { ann, ben } = selling(), { offers, lots } = plain(playerView(ben).me.researchSale);
    expect(offers).toEqual([{ product: id, company: { id: E.keyOf(ann), name: E.nameOf(ann) }, quality: 85, price: 777_777_00 }]);
    expect(lots).toEqual([{ id: 1, product: id, quality: 70, least: expect.any(Number), weeksLeft: 4, bid: null }]);
    expect(JSON.stringify(publicView(E.worldOf(ben)))).not.toMatch(/researchSale|researchLots|researchOffers|77777700/);
  });
  it('does not show others a bid, what was spent or paid, or the exact level, nor the seller who bids or looks', () => {
    const { ann, ben, cleo } = selling(), look = (): string => JSON.stringify([ann, ben].map((c) => playerView(c))), before = look(), least = E.worldOf(ann).researchLots![0].least;
    ok(E.bidResearch(cleo, 1, least + 12_345)); cleo.researchSpent = { [id]: 9_999_999 }; cleo.researchBook = { [id]: { cost: 8, book: 7 } };
    expect(look()).toBe(before);
    const others = (): string => JSON.stringify(playerView(ben)), was = others();
    ann.researchSpent = { [id]: 8_888_888 }; ann.researchBook = { [id]: { cost: 8, book: 7 } }; ann.research = { [id]: 0.8549 }; expect(others()).toBe(was);
    expect(playerView(cleo).me.researchSale.lots[0].bid).toBe(least + 12_345);
  });
  it('is shown only to those who make or research the product', () => {
    const { ann, ben } = selling(); ben.facilities = ben.facilities.filter((f) => f.recipe !== id);
    expect(playerView(ben).me.researchSale).toEqual({ own: {}, offers: [], lots: [] }); expect(playerView(ann).me.researchSale.lots).toHaveLength(1);
  });
});

describe('the leaderboards', () => {
  const COMPANY = ['largest', 'profit', 'growth', 'research'];
  /** Ann is private, as is Cleo; Ben and Dora are listed. Ann's books, research and founder's cash are as given. */
  function stage(ann: { sales: number; later: number; profit: number; equity: number; leads: number; cash: number }) {
    const [w, a, ben, cleo, dora] = players('Ann', 'Ben', 'Cleo', 'Dora'), months = (sales: number, later: number, profit: number, equity: number) => Array.from({ length: 6 }, (_, n) => ({ sales: n < 3 ? sales : later, profit, equity }));
    for (const c of [ben, dora]) E.listingOf(c)!.public = true;
    books(a, months(ann.sales, ann.later, ann.profit, ann.equity)); books(ben, months(700_00, 900_00, 90_00, 1_000_00)); books(cleo, months(500_00, 600_00, 50_00, 1_000_00)); books(dora, months(300_00, 300_00, 10_00, 1_000_00));
    const ids = ['F8', 'M17', 'F18', 'M1', 'M4'];
    a.research = Object.fromEntries(ids.slice(0, ann.leads).map((id) => [id, 1])); ben.research = { M28: 1, M5: 1 }; dora.research = { M28: 1 };
    a.personal.cash = ann.cash;
    return { w, a, ben, cleo, dora };
  }
  const said = (w: GameState, by: GameState | null) => plain(ranksFor(fullRanks(w), by && E.keyOf(by)));
  const MANY = [
    { sales: 1_00, later: 2_00, profit: -5_00, equity: 9_000_00, leads: 0, cash: 612_345_67 },
    { sales: 400_00, later: 450_00, profit: 60_00, equity: 1_000_00, leads: 1, cash: 612_345_67 },
    { sales: 700_00, later: 900_00, profit: 90_00, equity: 1_000_00, leads: 2, cash: 612_345_67 },
    { sales: 9_876_543_21, later: 99_876_543_21, profit: 5_000_000_00, equity: 7_000_000_00, leads: 5, cash: 612_345_67 },
  ];
  it('say nothing of a private rival\'s sales, profit, equity, growth or research: whatever its books, the answer is the same', () => {
    const answers = MANY.map((x) => { const { w, ben, cleo, dora } = stage(x); return [ben, cleo, dora, null].map((by) => said(w, by)); });
    for (const a of answers.slice(1)) expect(a).toEqual(answers[0]);
    // The owner does see the difference.
    const own = MANY.map((x) => { const { w, a } = stage(x); return said(w, a).boards.find((b) => b.id === 'largest')!.mine; });
    expect(own.map((r) => [r!.rank, r!.value])).toEqual([[3, 9_00], [2, 2_550_00], [1, 4_800_00], [1, 3 * (9_876_543_21 + 99_876_543_21)]]);
  });
  it('do not even say that it is there: no row, no gap in the ranks, and the same total as without it', () => {
    for (const x of MANY) {
      const { w, a, ben, cleo } = stage(x), without = stage(x); without.a.frozen = true;
      for (const by of [ben, cleo, null]) {
        const boards = said(w, by).boards.filter((b) => COMPANY.includes(b.id)), other = said(without.w, by).boards.filter((b) => COMPANY.includes(b.id));
        expect(boards).toHaveLength(4); expect(boards).toEqual(other); expect(JSON.stringify(boards)).not.toMatch(/"Ann"/);
        for (const b of boards) { expect(b.total).toBe(b.top.length); expect(b.top.map((r) => r.companyId)).not.toContain(E.keyOf(a)); b.top.forEach((r, n) => expect(r.rank === n + 1 || r.rank === b.top[n - 1].rank).toBe(true)); }
      }
    }
  });
  it('give what another founder owns in two digits, and never the rest', () => {
    const { w, a, ben } = stage(MANY[0]), row = (by: GameState | null) => said(w, by).boards.find((b) => b.id === 'wealth')!.top.find((r) => r.companyId === E.keyOf(a))!;
    for (const by of [ben, null]) expect(row(by)).toMatchObject({ value: 610_000_00, rough: true, me: false });
    expect(JSON.stringify(said(w, ben))).not.toContain('61234567');
    expect(row(a)).toMatchObject({ value: 612_345_67, rough: false, me: true });
    const near = stage({ ...MANY[0], cash: 608_111_11 });
    expect(said(near.w, near.ben)).toEqual(said(w, ben));
  });
});
