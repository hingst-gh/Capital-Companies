import { describe, expect, it } from 'vitest';
import { TRANSPORT } from '../src/data/transport.ts';
import { distanceKm } from '../src/data/cities.ts';
import {
  advance, advanceTick, assertBalanced, companiesOf, handlingAt, haulBook, isCoastal, laneLegCost, laneQuote, linkCapacity, linkEnds, linkKey, linkShares, newGame, noteHaul,
  ownerKey, planHaul, publicTerminalRoom, routeCents, routeOf, settleHaul, terminalKey, terminalRoom,
} from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const PER_LEVEL = TRANSPORT.lanes.sea.capacityCents;

/** Three coastal cities in a row, far enough apart for sea lanes to pay. */
function coast(rivals = false): GameState {
  const s = newGame(1, { rivals });
  Object.assign(s.cities![0], { x: 0, y: 0 }); Object.assign(s.cities![1], { x: 200, y: 0 }); Object.assign(s.cities![2], { x: 400, y: 0 });
  haulBook(s);
  return s;
}
function lane(s: GameState, mode: 'sea' | 'air', a: number, b: number, level: number, owner = 'test'): string {
  const book = haulBook(s);
  book.lanes.push({ id: book.nextLaneId++, mode, a, b, owner, level, book: 0, accumDep: 0, opened: 0 });
  book.net++;
  return linkKey(mode, a, b);
}
const cash = (s: GameState): number => companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0);
const settle = (s: GameState): void => settleHaul(s, companiesOf(s).map((c) => ({ c, pool: new Map(), revenue: 0 })));

describe('port and airfield fees', () => {
  it('splits handling out of the lane price without changing what a shipper pays when there is room for all', () => {
    const s = coast();
    lane(s, 'sea', 0, 2, 10);
    const r = routeOf(s, 'M4', 0, 2), km = distanceKm(s.cities![0], s.cities![2]), t = TRANSPORT.lanes.sea;
    expect(r.legs.length).toBe(1);
    expect(r.best).toBeCloseTo(laneLegCost('M4', 'sea', km), 6);
    expect(r.legs[0].handle / r.legs[0].cents).toBeCloseTo(t.terminalKm / (t.perKm * km + t.terminalKm), 9);
    expect(routeCents(s, 'M4', 0, 2)).toBe(Math.round(r.best));
    // The lane is owed its haul only; both ports together are owed the rest of the leg.
    noteHaul(s, 1_000_000, 'M4', 0, 2);
    const book = haulBook(s), at = handlingAt(s, book.linkCents);
    expect(at['port:0']).toBeCloseTo(at['port:2'], 6);
    expect(book.linkCents['sea:0:2'] + at['port:0'] + at['port:2']).toBeCloseTo(1_000_000, 3);
  });

  it('gives every coastal city a port and every city an airfield, sized to its people', () => {
    for (const seed of [1, 2, 3]) {
      const s = newGame(seed, { rivals: false, cities: 6 });
      s.cities!.forEach((c, i) => {
        const people = c.people.reduce((a, b) => a + b, 0), t = TRANSPORT.terminals;
        expect(publicTerminalRoom(s, 'port', i)).toBe(isCoastal(c) ? Math.max(t.port.publicMinCents, people * t.port.publicPerPersonCents) : 0);
        expect(publicTerminalRoom(s, 'airport', i)).toBe(Math.max(t.airport.publicMinCents, people * t.airport.publicPerPersonCents));
      });
    }
  });

  it('halves what a link can carry when the room at one end is halved, and sends the rest by truck', () => {
    const run = (room: number) => {
      const s = coast(), book = haulBook(s);
      const link = lane(s, 'sea', 0, 2, 500);
      book.publicRoom = { 'port:0': 100_000_000, 'port:2': room };
      noteHaul(s, 120_000_000, 'M4', 0, 2);
      settle(s);
      return { s, fill: book.fill[link], w: book.last!, paid: book.lastTermPaid! };
    };
    const whole = run(11_200_000), half = run(5_600_000);
    expect(whole.fill).toBeLessThan(1);
    expect(half.fill).toBeCloseTo(whole.fill / 2, 9);
    expect(half.w.landUnits).toBeGreaterThan(whole.w.landUnits);
    expect(half.w.cityTerminals).toBeCloseTo(whole.w.cityTerminals / 2, -1);
    for (const [r, room] of [[whole, 11_200_000], [half, 5_600_000]] as const) {
      expect(r.paid['port:2']).toBeLessThanOrEqual(room);
      expect(r.paid['port:2']).toBeGreaterThan(room - 10);
      expect(r.w.carriers + r.w.lanes + r.w.terminals + r.w.public).toBe(120_000_000);
    }
    // Next week the shipper is quoted a price between truck and lane, by the same share.
    const r = routeOf(half.s, 'M4', 0, 2);
    expect(routeCents(half.s, 'M4', 0, 2)).toBe(Math.round((r.land - half.fill * (r.land - r.best)) * haulBook(half.s).index));
  });

  it('shares a full port evenly, but leaves to others what a small lane cannot use', () => {
    const s = coast(), book = haulBook(s);
    const big = lane(s, 'sea', 0, 2, 500), small = lane(s, 'sea', 0, 1, 10);
    const want = { [big]: 400 * PER_LEVEL, [small]: 400 * PER_LEVEL };
    const load = handlingAt(s, want)['port:0'];
    book.publicRoom = { 'port:0': Math.round(load / 4), 'port:1': load * 2, 'port:2': load * 2 };
    const share = linkShares(s, want, linkCapacity(book));
    expect(share[small]).toBeCloseTo(1 / 40, 9);
    expect(share[big]).toBeGreaterThan(0.5);
    const used = handlingAt(s, { [big]: want[big] * share[big], [small]: want[small] * share[small] })['port:0'];
    expect(used).toBeCloseTo(terminalRoom(s, 'port', 0), 3);
    // With lanes for everything, both get the same quarter.
    const even = linkShares(s, want, { [big]: Infinity, [small]: Infinity });
    expect(even[big]).toBeCloseTo(0.25, 5);
    expect(even[small]).toBeCloseTo(0.25, 5);
    // No traffic, and no room at all, still give plain numbers.
    book.publicRoom = {};
    for (const x of Object.values(linkShares(s, { [big]: 0, [small]: 0 }, linkCapacity(book)))) expect(x).toBe(1);
    Object.assign(s.cities![0], { x: 200, y: 200 });
    for (const x of Object.values(linkShares(s, want, linkCapacity(book)))) expect(x).toBe(0);
  });

  it('conserves cash: what shippers paid is what companies took in plus what left the realm', () => {
    const s = coast(true), book = haulBook(s);
    const owner = s.rivals![0];
    lane(s, 'sea', 0, 2, 40, ownerKey(owner)); lane(s, 'air', 0, 1, 40, ownerKey(owner));
    for (const [cents, from, to] of [[7_654_321, 0, 2], [3_333_333, 2, 0], [2_222_227, 0, 1]] as const) noteHaul(s, cents, 'M4', from, to);
    const before = cash(s), upkeep = owner.ledger.maintenance;
    settle(s);
    const w = book.last!;
    expect(w.paid).toBe(7_654_321 + 3_333_333 + 2_222_227);
    expect(w.lanes).toBeGreaterThan(0);
    expect(w.cityTerminals).toBeGreaterThan(0);
    expect(w.cityTerminals).toBe(Object.values(book.lastTermPaid!).reduce((a, b) => a + b, 0));
    expect(cash(s) - before + (owner.ledger.maintenance - upkeep) + w.public).toBe(w.paid);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
  });

  it('holds every week of two years: whole cents, no terminal over its room, books balanced', () => {
    const s = newGame(1);
    let used = 0;
    for (let t = 0; t < 96; t++) {
      advanceTick(s);
      const book = haulBook(s), w = book.last!;
      expect(w.carriers + w.lanes + w.terminals + w.public).toBe(w.paid);
      expect(w.public).toBeGreaterThanOrEqual(w.cityTerminals);
      used += w.cityTerminals;
      for (const [k, fee] of Object.entries(book.lastTermPaid!)) {
        const [kind, city] = k.split(':') as ['port' | 'airport', string];
        expect(Number.isInteger(fee)).toBe(true);
        expect(fee).toBeLessThanOrEqual(terminalRoom(s, kind, +city) * TRANSPORT.publicPremium + 1);
      }
      for (const f of Object.values(book.fill)) { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThanOrEqual(1); }
      for (const c of companiesOf(s)) assertBalanced(c.ledger);
    }
    expect(used).toBeGreaterThan(0);
  });
});

describe('lanes and terminals together', () => {
  it('quotes how much of a lane\'s traffic the terminals can take, and expects none on a lane goods have left', () => {
    const s = coast(), book = haulBook(s);
    noteHaul(s, 80_000_000, 'M4', 0, 2);
    settle(s);
    const q = laneQuote(s, 'sea', 0, 2), e = linkEnds(s, linkKey('sea', 0, 2));
    expect(q.reach).toBeLessThan(q.traffic);
    expect(q.reach * e.perEnd).toBeCloseTo(Math.min(terminalRoom(s, 'port', 0), terminalRoom(s, 'port', 2)), -1);
    // A lane that ran a week with nothing routed over it is not judged on the pair's traffic by other means.
    const idle = lane(s, 'air', 0, 2, 1);
    lane(s, 'sea', 0, 2, 1);
    noteHaul(s, 80_000_000, 'M4', 0, 2);
    settle(s);
    expect(book.linkWant[idle]).toBeUndefined();
    expect(laneQuote(s, 'air', 0, 2).traffic).toBe(0);
  });

  it('keeps the room lanes were using in a save from before terminals', () => {
    const s = coast(), book = haulBook(s);
    const link = lane(s, 'sea', 0, 2, 300);
    const e = linkEnds(s, link), whole = 600 * PER_LEVEL, laneShare = 1 / (1 + 2 * e.perEnd);
    // The old book counted handling as lane fees and knew nothing of terminals.
    delete book.publicRoom; delete book.lastTermWant; delete book.lastTermPaid;
    book.lastWant = { [link]: whole };
    planHaul(s, companiesOf(s), s.tick);
    expect(book.lastWant![link]).toBeCloseTo(whole * laneShare, 3);
    const moving = 300 * PER_LEVEL * laneShare;
    for (const c of [0, 2]) expect(terminalRoom(s, 'port', c)).toBe(Math.round(moving * e.perEnd * TRANSPORT.publicKeepRoom));
    expect(book.publicRoom![terminalKey('port', 1)]).toBeUndefined();
    // It happens once.
    const kept = structuredClone(book.publicRoom), want = structuredClone(book.lastWant);
    planHaul(s, companiesOf(s), s.tick);
    expect(book.publicRoom).toEqual(kept);
    expect(book.lastWant).toEqual(want);
  });

  it('gives the same realm twice, and the same after a save and load', () => {
    const a = newGame(7), b = newGame(7);
    advance(a, 40); advance(b, 40);
    expect(haulBook(a)).toEqual(haulBook(b));
    const c = JSON.parse(JSON.stringify(a)) as GameState;
    advance(a, 8); advance(c, 8);
    expect(haulBook(c).last).toEqual(haulBook(a).last);
    expect(haulBook(c).lastTermPaid).toEqual(haulBook(a).lastTermPaid);
  });
});
