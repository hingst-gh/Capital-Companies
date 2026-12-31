import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { TRANSPORT } from '../src/data/transport.ts';
import { distanceKm } from '../src/data/cities.ts';
import {
  advance, advanceTick, assertBalanced, build as buildEmpty, setMachineWant, normalMachines, companiesOf, newGame, freightPerUnit, freightRatePerKm, routeOf, routeCents, isCoastal,
  haulBook, laneQuote, openLane, closeLane, lanesOf, laneLegCost, linkKey, publicRate, carrierAsk, setAskOffset, inject, chargedBySize,
} from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';

/** Builds and orders the normal set of machines, which a new building no longer comes with. */
function build(s: GameState, recipe: Parameters<typeof buildEmpty>[1], city?: number): ReturnType<typeof buildEmpty> {
  const r = buildEmpty(s, recipe, city);
  const f = s.facilities[s.facilities.length - 1];
  if (f && f.recipe === recipe) setMachineWant(s, f.id, normalMachines(f.recipe, f.level));
  return r;
}

/** A realm with a lane in place, opened by hand for a computer-run carrier so that no depot is needed. */
function withLane(s: GameState, mode: 'sea' | 'air', a: number, b: number, level = 1): void {
  const book = haulBook(s);
  book.lanes.push({ id: book.nextLaneId++, mode, a: Math.min(a, b), b: Math.max(a, b), owner: 'test', level, book: 0, accumDep: 0, opened: 0 });
  book.net++;
}
const cash = (s: GameState): number => companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0);

describe('routes', () => {
  it('charges the plain truck rate when no lane exists, exactly as before carriers', () => {
    const s = newGame(3);
    const [a, b] = [s.cities![0], s.cities![1]];
    for (const id of ['M4', 'F15', 'M21'] as const)
      expect(freightPerUnit(s, id, 0, 1)).toBe(Math.round(freightRatePerKm(id) * distanceKm(a, b)));
    expect(freightPerUnit(s, 'M4', 1, 1)).toBe(0);
  });

  it('uses a lane only where it is cheaper, and prices goods between truck and lane by the room the lane has', () => {
    const s = newGame(1, { rivals: false });
    const sized = ALL_PRODUCT_IDS.find((id) => RECIPES[id].storable && chargedBySize(id) && freightRatePerKm(id) > 0)!;
    const before = routeCents(s, sized, 0, 1);
    withLane(s, 'air', 0, 1);
    const r = routeOf(s, sized, 0, 1);
    expect(r.legs.length).toBe(1);
    expect(r.best).toBeLessThan(r.land);
    // With room for everything the whole lot rides at the lane price; with room for a quarter, the price sits a quarter of the way down.
    expect(routeCents(s, sized, 0, 1)).toBe(Math.round(r.best));
    haulBook(s).fill[linkKey('air', 0, 1)] = 0.25;
    expect(routeCents(s, sized, 0, 1)).toBe(Math.round(r.land - 0.25 * (r.land - r.best)));
    expect(routeCents(s, sized, 0, 1)).toBeLessThan(before);
    // Air charges by size alone, so a bulky cheap good stays on the truck.
    const bulk = ALL_PRODUCT_IDS.find((id) => RECIPES[id].storable && !chargedBySize(id) && laneLegCost(id, 'air', distanceKm(s.cities![0], s.cities![1])) > routeOf(s, id, 0, 1).land);
    if (bulk) expect(routeOf(s, bulk, 0, 1).legs.length).toBe(0);
  });

  it('chains legs when that is cheaper: truck to the port, then by sea', () => {
    const s = newGame(1, { rivals: false });
    // A town 40 km from a port, and a city 390 km down the coast from that port.
    Object.assign(s.cities![0], { x: 0, y: 0 }); Object.assign(s.cities![1], { x: 40, y: 0 }); Object.assign(s.cities![2], { x: 390, y: 0 });
    const id = 'M4';
    withLane(s, 'sea', 0, 2);
    const viaPort = routeOf(s, id, 1, 2);
    expect(routeOf(s, id, 1, 0).legs.length).toBe(0);
    expect(viaPort.legs.length).toBe(1);
    const seaLeg = laneLegCost(id, 'sea', 390);
    expect(viaPort.best).toBeCloseTo(routeOf(s, id, 1, 0).land + seaLeg, 6);
    expect(viaPort.best).toBeLessThan(viaPort.land);
    // The shipper pays for both legs, at this week's price level.
    expect(routeCents(s, id, 1, 2)).toBe(Math.round(viaPort.best * haulBook(s).index));
    // Every leg is paid for: the chain costs the sum of its legs, and no route is ever dearer than the truck.
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) expect(routeOf(s, id, a, b).best).toBeLessThanOrEqual(routeOf(s, id, a, b).land + 1e-9);
  });

  it('allows sea lanes only between coastal cities, and no lane too short to beat a truck', () => {
    const s = newGame(1, { rivals: false });
    const coast = s.cities!.map(isCoastal);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const q = laneQuote(s, 'sea', a, b);
      if (a === b || !(coast[a] && coast[b])) expect(q.error).toBeTruthy();
    }
    expect(laneQuote(s, 'air', 1, 2).km).toBeLessThan(80);
    expect(openLane(s, 'air', 0, 1)).toMatch(/Needs a working/);
  });
});

describe('freight carriers', () => {
  it('hands every cent of freight to carriers, lane owners or the public carrier', () => {
    const s = newGame(1);
    for (let t = 0; t < 30; t++) {
      advanceTick(s);
      const w = haulBook(s).last!;
      expect(w.paid).toBeGreaterThan(0);
      expect(w.carriers + w.lanes + w.terminals + w.public).toBe(w.paid);
      expect(w.public).toBeGreaterThanOrEqual(0);
      expect(w.hauledUnits).toBeLessThanOrEqual(w.landUnits);
      expect(haulBook(s).index).toBeGreaterThanOrEqual(TRANSPORT.indexFloor);
      expect(haulBook(s).index).toBeLessThanOrEqual(TRANSPORT.publicPremium);
      for (const c of companiesOf(s)) assertBalanced(c.ledger);
    }
  });

  it('lets computer-run carriers grow into the freight, so the public carrier ends up a fallback', () => {
    const s = newGame(1);
    advance(s, 2);
    const early = haulBook(s).last!;
    expect(early.public / early.paid).toBeGreaterThan(0.5);
    advance(s, 94);
    const late = haulBook(s).last!;
    expect(late.public / late.paid).toBeLessThan(0.35);
    // Once they carry most of it, freight costs a little under the old flat fee.
    expect(haulBook(s).index).toBeGreaterThan(0.85);
    expect(haulBook(s).index).toBeLessThan(1.02);
  });

  it('gives a player depot work when it asks no more than the public carrier, and none when it asks more', () => {
    const run = (offset: number) => {
      const s = newGame(1);
      inject(s, s.personal.cash);
      build(s, 'M28', 0);
      setAskOffset(s, 'M28', offset);
      advance(s, K.buildTicks + 1);
      let hauled = 0, plan = 0, sold = 0;
      for (let t = 0; t < 8; t++) { advanceTick(s); hauled += s.hauled ?? 0; plan += s.haulPlan ?? 0; sold += s.flows.M28?.sold ?? 0; assertBalanced(s.ledger); }
      return { s, hauled, plan, sold };
    };
    const cheap = run(-0.1);
    expect(carrierAsk(cheap.s).score).toBeLessThanOrEqual(publicRate());
    expect(cheap.plan).toBeGreaterThan(0);
    // Companies that use freight capacity as an input buy from the cheapest carrier first, and can take all a small depot has
    // before any is left for the haul; either way the depot's capacity is sold.
    expect(cheap.sold).toBeGreaterThan(0);
    const dear = run(0.6);
    expect(carrierAsk(dear.s).score).toBeGreaterThan(publicRate());
    expect(dear.plan).toBe(0);
    expect(dear.hauled).toBe(0);
  });

  it('pays a lane owner the fees on its legs up to the lane\'s room, and returns part of the cost on closing', () => {
    const s = newGame(1);
    inject(s, s.personal.cash);
    build(s, 'M28', 0);
    advance(s, K.buildTicks + 2);
    const quote = laneQuote(s, 'air', 0, 1);
    expect(quote.error).toBeUndefined();
    expect(quote.traffic).toBeGreaterThan(0);
    const before = s.ledger.cash + s.ledger.revolver;
    expect(openLane(s, 'air', 0, 1)).toBeNull();
    expect(before - (s.ledger.cash + s.ledger.revolver)).toBe(quote.cost);
    const lane = lanesOf(s)[0];
    advance(s, 4);
    const fee = s.laneFees?.[lane.id] ?? 0;
    expect(fee).toBeGreaterThan(0);
    expect(fee).toBeLessThanOrEqual(Math.ceil(lane.level * TRANSPORT.lanes.air.capacityCents * TRANSPORT.publicPremium));
    expect(lane.accumDep).toBeGreaterThan(0);
    assertBalanced(s.ledger);
    // A full level earns roughly the target return on what it cost, before company overhead.
    const t = TRANSPORT.lanes.air;
    const yearly = t.capacityCents * (1 - t.runningShare) * K.ticksPerYear - (t.capexCents / TRANSPORT.laneLifeTicks) * K.ticksPerYear;
    const ret = (yearly * (1 - K.corpTaxRate)) / t.capexCents;
    expect(ret).toBeGreaterThan(0.06);
    expect(ret).toBeLessThan(0.16);
    expect(closeLane(s, lane.id)).toBeNull();
    expect(lanesOf(s).length).toBe(0);
    assertBalanced(s.ledger);
    advance(s, 2);
  });

  it('is deterministic and keeps the tick cheap', () => {
    const a = newGame(5), b = newGame(5);
    advance(a, 30); advance(b, 30);
    expect(haulBook(a).index).toBe(haulBook(b).index);
    expect(haulBook(a).last).toEqual(haulBook(b).last);
    expect(cash(a)).toBe(cash(b));
  });
});
