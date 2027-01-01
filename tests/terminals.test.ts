import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { LAND } from '../src/data/land.ts';
import { TRANSPORT } from '../src/data/transport.ts';
import { distanceKm } from '../src/data/cities.ts';
import {
  advance, advanceTick, assertBalanced, companiesOf, handlingAt, haulBook, isCoastal, laneLegCost, laneQuote, linkCapacity, linkEnds, linkKey, linkShares, newGame, noteHaul,
  buyPlot, closeTerminal, companyTerminalRoom, complexity, creditLimit, expandTerminal, holdingsOf, openTerminal, ownUnits, recountLand, resetCompany, resetPreview, roomOfTerminal, terminalLevels,
  terminalQuote, terminalSaleValue, terminalUnits, terminalWages, terminalsOf,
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

/** A player with money, and a long sea lane with plenty of freight waiting at both ends. */
function shipping(money = 2_000_000_000): { s: GameState; link: string } {
  const s = coast();
  s.ledger.cash += money; s.ledger.paidIn -= money; s.cf.financing += money;
  const link = lane(s, 'sea', 0, 2, 400);
  noteHaul(s, 150_000_000, 'M4', 0, 2);
  settle(s);
  haulBook(s).paid = 0; haulBook(s).linkCents = {}; haulBook(s).linkWant = {};
  return { s, link };
}
/** One week's freight on the lane, handed out. */
function ship(s: GameState, cents: number): void {
  const book = haulBook(s);
  book.paid = 0; book.linkCents = {}; book.linkWant = {}; book.pair = {};
  noteHaul(s, cents, 'M4', 0, 2);
  settle(s);
}
/** Everything a company's fixed assets and land should add up to. */
function checkBooks(s: GameState): void {
  assertBalanced(s.ledger);
  const mine = [...haulBook(s).lanes, ...haulBook(s).terminals!].filter((x) => x.owner === ownerKey(s));
  expect(s.ledger.ppe).toBe([...s.facilities, ...mine].reduce((a, x) => a + x.book, 0));
  expect(s.ledger.accumDep + [...s.facilities, ...mine].reduce((a, x) => a + x.accumDep, 0)).toBe(0);
  expect(s.ledger.land).toBe(holdingsOf(s).reduce((a, h) => a + h.land.cost, 0));
  for (const v of Object.values(s.ledger)) expect(Number.isSafeInteger(v)).toBe(true);
}

describe('company ports and airfields', () => {
  it('are built for money on harbor or airfield land, and open after the build time', () => {
    const { s } = shipping(), book = haulBook(s), t = TRANSPORT.terminals.port;
    const q = terminalQuote(s, 'port', 0, 3);
    expect(q.error).toBeUndefined();
    expect(q.works).toBe(3 * t.worksCents);
    expect(q.landUnits).toBe(terminalUnits('port', 3));
    const cash0 = s.ledger.cash;
    expect(openTerminal(s, 'port', 0, { levels: 3 })).toBeNull();
    expect(cash0 - s.ledger.cash).toBe(q.cost);
    const mine = terminalsOf(s)[0];
    expect(mine.land!.district).toBe('harbor');
    expect(mine.land!.owned).toBe(q.landUnits);
    expect(ownUnits(s, 0, 'harbor')).toBe(q.landUnits);
    checkBooks(s);
    for (let w = 0; w < K.buildTicks; w++) { expect(mine.level).toBe(0); expect(companyTerminalRoom(s, 'port', 0)).toBe(0); expect(s.ledger.wages).toBe(0); advanceTick(s); checkBooks(s); }
    expect(mine.level).toBe(3);
    expect(mine.last!.wages).toBe(terminalWages(mine));
    expect(s.ledger.wages).toBe(mine.last!.wages);
    expect(mine.last!.depreciation).toBeGreaterThan(0);
    expect(mine.last!.propertyTax).toBeGreaterThan(0);
    // The weekly recount of land finds the same units.
    const used = s.cities![0].districts!.harbor!.used;
    recountLand(s);
    expect(s.cities![0].districts!.harbor!.used).toBe(used);
    // Growing it has no limit and no effect on what is open until it is done; one per kind and city.
    expect(openTerminal(s, 'port', 0)).toMatch(/expand/);
    expect(expandTerminal(s, mine.id, 40)).toBeNull();
    expect(expandTerminal(s, mine.id)).toMatch(/construction/);
    expect(mine.level).toBe(3);
    expect(terminalLevels(mine)).toBe(43);
    advance(s, K.buildTicks);
    expect(mine.level).toBe(43);
    expect(mine.land!.owned).toBeCloseTo(terminalUnits('port', 43), 6);
    checkBooks(s);
    expect(book.terminals!.length).toBe(1);
  });

  it('are refused inland, without money, and for a level that is no whole number', () => {
    const s = coast();
    Object.assign(s.cities![1], { x: 200, y: 200 });
    expect(openTerminal(s, 'port', 1)).toMatch(/coast/);
    expect(openTerminal(s, 'airport', 9)).toMatch(/No such city/);
    expect(openTerminal(s, 'airport', 0, { levels: 500 })).toMatch(/Not enough/);
    for (const levels of [0, -1, 1.5, NaN]) expect(openTerminal(s, 'airport', 0, { levels })).toMatch(/whole number/);
    expect(terminalsOf(s).length).toBe(0);
    expect(s.ledger.ppe).toBe(0);
    LAND.allowBuy = false;
    try { expect(openTerminal(s, 'airport', 0, { tenure: 'buy' })).toMatch(/rented/); } finally { LAND.allowBuy = true; }
  });

  it('can stand on rented land or on a plot, and pay more for land the more of the harbor they hold', () => {
    const { s } = shipping(), units = terminalUnits('port', 1);
    expect(openTerminal(s, 'port', 0, { tenure: 'rent' })).toBeNull();
    expect(s.ledger.land).toBe(0);
    advanceTick(s);
    expect(terminalsOf(s)[0].last!.rent).toBeGreaterThan(0);
    expect(s.ledger.rent).toBe(terminalsOf(s)[0].last!.rent);
    // A plot too large for it: the rest goes back to the city.
    expect(buyPlot(s, 2, 'harbor', units + 5)).toBeNull();
    const id = s.plots![0].id;
    expect(openTerminal(s, 'port', 0, { plotId: id })).toMatch(/same city/);
    expect(openTerminal(s, 'port', 2, { plotId: id })).toBeNull();
    expect(s.plots!.length).toBe(0);
    expect(terminalsOf(s)[1].land!.owned).toBeCloseTo(units, 6);
    checkBooks(s);
    const small = terminalQuote(s, 'port', 0, 1), large = terminalQuote(s, 'port', 0, 100);
    expect(large.land / large.landUnits).toBeGreaterThan(1.5 * (small.land / small.landUnits));
  });

  it('work before the city\'s own, up to their room, share by size, and every cent is accounted for', () => {
    const { s } = shipping(), book = haulBook(s), t = TRANSPORT.terminals.port;
    s.rivals = [newGame(1, { rivals: false })];
    const other = s.rivals[0]; other.id = 'c2'; other.kind = 'computer'; other.name = 'Other'; other.ai = { domain: 'MANUFACTURING_LOGISTICS' }; other.haul = book;
    const at = (owner: string, level: number) => ({ id: book.nextTerminalId!++, kind: 'port' as const, city: 0, owner, level, book: 0, accumDep: 0, opened: 0 });
    book.terminals = [at(s.id, 4), at(other.id, 2)];
    // A first week, so that shippers know of the new room; then one at the base rate.
    ship(s, 100_000_000);
    book.index = 1;
    const start = cash(s), up = s.ledger.maintenance + other.ledger.maintenance;
    ship(s, 100_000_000);
    const w = book.last!, total = book.lastTermPaid!['port:0'], [a, b] = book.terminals.map((x) => x.last!.fee);
    expect(a).toBe(4 * t.capacityCents);
    expect(b).toBe(2 * t.capacityCents);
    expect(total).toBeGreaterThan(a + b);
    expect(w.terminals).toBe(a + b);
    expect(w.terminals + w.cityTerminals).toBe(book.lastTermPaid!['port:0'] + book.lastTermPaid!['port:2']);
    expect(w.carriers + w.lanes + w.terminals + w.public).toBe(w.paid);
    expect(cash(s) - start + (s.ledger.maintenance + other.ledger.maintenance - up)).toBe(w.terminals);
    // With less work than their room, the city's own port gets none of it but the odd cent.
    ship(s, 2_000_000);
    const [c, d] = book.terminals.map((x) => x.last!.fee);
    expect(c + d).toBeGreaterThanOrEqual(book.lastTermPaid!['port:0'] - 2);
    expect(Math.abs(c - 2 * d)).toBeLessThanOrEqual(2);
    assertBalanced(s.ledger); assertBalanced(other.ledger);
    // Half a crew does half the work.
    book.terminals[0].laborFill = 0.5;
    expect(roomOfTerminal(book.terminals[0])).toBe(2 * t.capacityCents);
    expect(companyTerminalRoom(s, 'port', 0)).toBe(4 * t.capacityCents);
  });

  it('add room to the lanes they serve', () => {
    const { s, link } = shipping(), book = haulBook(s);
    ship(s, 150_000_000);
    const before = book.fill[link];
    expect(before).toBeLessThan(1);
    for (const city of [0, 2]) book.terminals!.push({ id: 90 + city, kind: 'port', city, owner: s.id, level: 40, book: 0, accumDep: 0, opened: 0 });
    ship(s, 150_000_000);
    expect(book.fill[link]).toBeGreaterThan(before);
  });

  it('count toward Complexity, credit, jobs and what a reset pays, and sell for part of their cost', () => {
    const { s } = shipping(), cu = complexity(s).total, limit = creditLimit(s);
    expect(openTerminal(s, 'port', 0, { levels: 5 })).toBeNull();
    expect(creditLimit(s)).toBeGreaterThan(limit);
    advance(s, K.buildTicks);
    const t = terminalsOf(s)[0];
    // One site and its crew, a little less by now for what the founder has learned.
    const load = K.cuPerSite * (1 + 4 * K.cuPerSiteLevel) + 5 * K.cuPerFte;
    expect(complexity(s).total - cu).toBeLessThanOrEqual(load);
    expect(complexity(s).total - cu).toBeGreaterThan(0.95 * load);
    expect(s.econ![0].playerJobs[0]).toBeCloseTo(5, 6);
    s.cities!.forEach((c, i) => { const e = s.econ![i]; for (let k = 0; k < 3; k++) expect(e.companyJobs[k] + e.otherJobs[k] + e.governmentJobs[k] + e.unemployed[k]).toBeCloseTo(c.people[k], 6); });
    // Selling pays part of the works and the land, never more than was spent.
    const twin = structuredClone(s), worth = terminalSaleValue(s, t), had = s.ledger.cash;
    expect(worth).toBeGreaterThan(0.5 * t.book);
    expect(worth).toBeLessThan(t.book + t.land!.cost);
    expect(closeTerminal(s, t.id)).toBeNull();
    expect(s.ledger.cash - had).toBe(worth);
    expect([s.ledger.ppe, s.ledger.accumDep, s.ledger.land]).toEqual([0, 0, 0]);
    expect(terminalsOf(s).length).toBe(0);
    expect(closeTerminal(s, t.id)).toMatch(/No such/);
    checkBooks(s);
    advance(s, 2);
    // A reset winds it up too.
    expect(resetPreview(twin).land).toBeGreaterThan(0);
    expect(resetCompany(twin)).toBeNull();
    expect(terminalsOf(twin).length).toBe(0);
    expect(ownUnits(twin, 0, 'harbor')).toBe(0);
    checkBooks(twin);
    advance(twin, 2);
  });

  it('return about 10% a year after tax at 90% use, as a well-used lane does', () => {
    const { s } = shipping(), book = haulBook(s);
    // The usual price of freight once carriers have settled in, and the usual price of land.
    book.index = 0.9;
    for (const [kind, link] of [['port', 'sea:0:2'], ['airport', 'air:0:2']] as const) {
      const rule = TRANSPORT.terminals[kind];
      s.cities![0].districts![rule.district]!.price = LAND.districts[rule.district].ref;
      s.econ![0].wage[0] = K.weeklyWage[1];
      book.lanes = []; lane(s, link.startsWith('sea') ? 'sea' : 'air', 0, 2, 400);
      book.lastWant = { [link]: (0.9 * rule.capacityCents) / linkEnds(s, link).perEnd };
      for (const tenure of ['buy', 'rent'] as const) {
        const q = terminalQuote(s, kind, 0, 1, tenure);
        expect(q.use).toBeCloseTo(0.9, 2);
        expect(q.roic).toBeGreaterThan(0.07);
        expect(q.roic).toBeLessThan(0.13);
      }
    }
    for (const t of Object.values(TRANSPORT.lanes)) {
      const fee = t.capacityCents * 0.9 * 0.9 * K.ticksPerYear;
      const net = (fee * (1 - t.runningShare - K.sgaRevenueShare * (1 + K.aiAdminRate)) - (t.capexCents / TRANSPORT.laneLifeTicks) * K.ticksPerYear) * (1 - K.corpTaxRate);
      expect(net / t.capexCents).toBeGreaterThan(0.08);
      expect(net / t.capexCents).toBeLessThan(0.12);
    }
  });
});

describe('computer-run carriers and terminals', () => {
  it('build them within two years, keep freight as cheap as before terminals had limits, and earn on lanes and terminals', () => {
    const s = newGame(1);
    let paid = 0, byTruck = 0, laneNet = 0, laneBook = 0, termNet = 0, termBook = 0;
    const keep = 1 - K.corpTaxRate, admin = 1 + K.aiAdminRate;
    for (let w = 0; w < 10 * K.ticksPerYear; w++) {
      advanceTick(s);
      const book = haulBook(s), last = book.last!;
      expect(last.carriers + last.lanes + last.terminals + last.public).toBe(last.paid);
      paid += last.paid;
      for (const p of Object.values(book.lastPair!)) byTruck += p[0];
      if (w === 2 * K.ticksPerYear) expect(book.terminals!.reduce((a, t) => a + t.level, 0)).toBeGreaterThan(5);
      if (w % K.ticksPerMonth === 0) for (const c of companiesOf(s)) {
        assertBalanced(c.ledger);
        const own = [...c.facilities, ...book.lanes.filter((l) => l.owner === ownerKey(c)), ...terminalsOf(c)];
        expect(c.ledger.ppe).toBe(own.reduce((a, x) => a + x.book, 0));
        expect(c.ledger.accumDep + own.reduce((a, x) => a + x.accumDep, 0)).toBe(0);
      }
      if (w < 3 * K.ticksPerYear) continue;
      laneNet += last.lanes * (1 - TRANSPORT.lanes.sea.runningShare - K.sgaRevenueShare * admin);
      for (const l of book.lanes) { laneNet -= l.book / TRANSPORT.laneLifeTicks; laneBook += l.book / K.ticksPerYear; }
      for (const t of book.terminals!) {
        const x = t.last;
        if (!x) continue;
        termNet += x.fee * (1 - K.sgaRevenueShare * admin) - x.upkeep - x.wages * admin - x.depreciation - x.propertyTax - x.rent;
        termBook += t.book / K.ticksPerYear;
      }
    }
    // Paid against the truck price of the same haul: 0.826 over ten years on this seed before terminals had limits, 0.952 with the
    // cities' own terminals alone.
    expect(paid / byTruck).toBeLessThan(0.826 * 1.03);
    for (const r of [(laneNet * keep) / laneBook, (termNet * keep) / termBook]) { expect(r).toBeGreaterThan(0.08); expect(r).toBeLessThan(0.15); }
  }, 60_000);
});
