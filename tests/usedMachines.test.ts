/** Machines on the market: listing them, who buys them and for what, taking them back, selling them at once (src/engine/usedMachines.ts). */
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { Facility, GameState } from '../src/engine/index.ts';
import { orderEffect } from '../src/server/previews.ts';
import { ORDER_TYPES, carryOut } from '../src/server/orders/registry.ts';

const rich = { personalCash: 60_000_000_00, injection: 40_000_000_00, spans: 1000 };
/** Puts up a building that is open, with a full set of machines at this quality, part of their cost written off. */
function put(s: GameState, id: ProductId, { city = 0, q = 50, n = E.normalMachines(id, 1), dep = 0.25 } = {}): Facility {
  expect(E.build(s, id, city, { tenure: 'rent' })).toBeNull();
  const f = s.facilities.at(-1)!;
  f.buildTicksLeft = 0;
  if (n > 0 && f.machines) {
    const v = E.machineUnitCost(s, f), d = Math.round(v * n * dep);
    E.post(s.ledger, { ppe: v * n, accumDep: -d, cash: d - v * n }, s.cf, 'investing');
    f.book += v * n; f.accumDep += d;
    f.machines = [{ n, q, v, d }]; f.machineWant = n; E.poolMachines(f);
  }
  return f;
}
const world = (rivals = false): GameState => E.newGame(1, { ...rich, rivals });
/** Two people in one world. */
function two(rivals = false): [GameState, GameState] {
  const s = world(rivals), r = E.joinWorld(s, { name: 'Beth Co' }) as E.Joined, c = E.companyById(s, r.companyId)!;
  E.post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  return [s, c];
}
const sound = (s: GameState): void => { E.assertSound(s); for (const c of E.companiesOf(s)) expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing); expect(E.findBadNumbers(s)).toEqual([]); };
const copy = (s: GameState): GameState => E.upgradeSave(JSON.parse(JSON.stringify(E.packState(s))) as GameState);
const text = (x: unknown): string => JSON.stringify(x);
const net = (f: Facility): number => f.book - f.accumDep;
const oem = (f: Facility): ProductId => RECIPES[f.recipe].maintenanceOemId;
const freightOf = (s: GameState): number => E.haulBook(E.worldOf(s) as GameState).early?.paid ?? 0;
/** No imports, and a limit just over what machines of this quality cost delivered: new ones are dearer, so an offer of used ones stands alone. */
const onlyUsed = (c: GameState, f: Facility, q = 45): void => {
  const id = oem(f), most = Math.round(E.usedAsk(c, id, q) * 1.03) + E.freightPerUnit(c, id, 0, f.city ?? 0);
  expect(E.setAllowImport(c, id, false)).toBeNull(); expect(E.setMachineLimits(c, f.id, { maxPrice: most })).toBeNull();
  expect(E.inputOffers(c, id, f.city ?? 0, f).filter((o) => !o.used && E.offerPasses(id, o, { maxPrice: most }))).toEqual([]);
};

describe('putting machines on the market', () => {
  it('takes the most worn out of the building at once, at what they stand at, and books no gain or loss', () => {
    const s = world(), f = put(s, 'M22'), all = E.machineCount(f);
    f.machines = [{ n: 7, q: 50, v: f.machines![0].v, d: Math.round(f.machines![0].d! * (7 / all)) }, { n: all - 7, q: 31, v: f.machines![0].v, d: f.machines![0].d! - Math.round(f.machines![0].d! * (7 / all)) }];
    E.poolMachines(f);
    const was = { ...s.ledger }, hours = E.machineHoursCap(f), cap = E.capacityOf(f, 1), worth = net(f), sale = E.machineSale(s, f, 5);
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    sound(s);
    expect(E.machineCount(f)).toBeCloseTo(all - 5); expect(f.machineWant).toBe(Math.round(all) - 5);
    expect(E.machineHoursCap(f)).toBeLessThan(hours); expect(E.capacityOf(f, 1)).toBeLessThan(cap);
    const [a, b] = s.usedMachines!;
    expect(s.usedMachines!.map((x) => [x.product, Math.round(x.q), E.usedCount(x), x.since, x.from, x.city])).toEqual([['M26', 31, all - 7, 0, f.id, 0], ['M26', 50, 5 - (all - 7), 0, f.id, 0]]);
    expect(s.ledger.inventory - was.inventory).toBe(a.cost + b.cost);
    expect(worth - net(f)).toBe(a.cost + b.cost); expect(sale.book).toBe(a.cost + b.cost);
    expect([s.ledger.cash, s.ledger.disposal, E.totalAssets(s.ledger)]).toEqual([was.cash, was.disposal, was.inventory + was.ppe + was.accumDep + was.cash + was.land + was.surveys + was.goodwill + was.bondsHeld]);
    expect(s.inv).toEqual({}); // they are not mixed with goods
    // Another one of the same building, week and quality joins the offer.
    expect(E.listMachines(s, f.id, 1)).toBeNull();
    expect(s.usedMachines!.map((x) => E.usedCount(x))).toEqual([all - 7, 6 - (all - 7)]);
  });
  it('does not change what the company is worth to lenders beyond the lower share they lend on stock', () => {
    const s = world(), f = put(s, 'M22', { dep: 0 }), worth = E.creditAssets(s), clear = E.clearance(s).total + E.stockClearance(s), failed = E.clearance(s, true).total + E.stockClearance(s, true);
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    expect(Math.abs(E.creditAssets(s) - worth) / worth).toBeLessThan(1e-3);
    expect(Math.abs(E.clearance(s).total + E.stockClearance(s) - clear) / clear).toBeLessThan(1e-3);
    expect(Math.abs(E.clearance(s, true).total + E.stockClearance(s, true) - failed) / failed).toBeLessThan(1e-3);
  });
  it('neither wears them nor writes them down while nobody buys', () => {
    const s = world(), f = put(s, 'M22');
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    const was = structuredClone(s.usedMachines);
    for (let i = 0; i < 20; i++) { E.advanceTick(s); sound(s); }
    expect(s.usedMachines).toEqual(was);
    expect(f.machineQ).toBeLessThan(50);
    expect(E.machineCount(f)).toBe(6); // and the building has not bought them back
  });
  it('refuses what cannot be done and changes nothing', () => {
    const s = world(), f = put(s, 'M22'), farm = put(s, 'F1'), empty = put(s, 'M17', { n: 0 });
    const no = (act: (c: GameState) => string | null, why: RegExp): void => { const was = text(E.packState(s)); expect(act(s)).toMatch(why); expect(text(E.packState(s))).toBe(was); };
    no((c) => E.listMachines(c, 999, 1), /No such/);
    for (const n of [0, 1.5, -1, NaN]) { no((c) => E.listMachines(c, f.id, n), /1 or more/); no((c) => E.sellMachine(c, f.id, n), /1 or more/); }
    no((c) => E.listMachines(c, f.id, 12), /only 11 machines/); no((c) => E.sellMachine(c, f.id, 12), /only 11 machines/);
    no((c) => E.listMachines(c, empty.id, 1), /No machine/);
    f.buildTicksLeft = 2; no((c) => E.listMachines(c, f.id, 1), /under construction/); f.buildTicksLeft = 0;
    f.count = 3; no((c) => E.listMachines(c, f.id, 1), /takeover/); delete f.count;
    f.retool = { to: 'M23', level: 1, left: 2 }; no((c) => E.listMachines(c, f.id, 1), /retooling/); no((c) => E.sellMachine(c, f.id, 2), /retooling/); delete f.retool;
    if (!E.usesMachines('F1')) no((c) => E.listMachines(c, farm.id, 1), /farm/);
    no((c) => E.sellListedNow(c, 1), /no longer/); no((c) => E.unlistMachines(c, 1, f.id), /no longer/);
    expect(E.listMachines(s, f.id, 2)).toBeNull();
    no((c) => E.unlistMachines(c, 1, 999), /No such/);
    no((c) => E.unlistMachines(c, 1, put(E.cloneWorld(c), 'T11').id), /No such/);
    const office = put(s, 'T11');
    no((c) => E.unlistMachines(c, 1, office.id), /does not run on/);
    empty.retool = { to: 'M18', level: 1, left: 2 }; no((c) => E.unlistMachines(c, 1, empty.id), /retooling/); delete empty.retool;
    empty.buildTicksLeft = 1; no((c) => E.unlistMachines(c, 1, empty.id), /under construction/); empty.buildTicksLeft = 0;
  });
});

describe('selling at once', () => {
  it('pays for several machines what it pays for them one by one, and for a listing the same', () => {
    const s = world(), f = put(s, 'M22', { q: 42 }), one = E.cloneWorld(s), listed = E.cloneWorld(s), cash = s.ledger.cash, pays = E.machineSale(s, f, 5).dealer;
    expect(E.sellMachine(s, f.id, 5)).toBeNull(); sound(s);
    for (let i = 0; i < 5; i++) expect(E.sellMachine(one, f.id)).toBeNull();
    for (const k of Object.keys(s.ledger) as (keyof typeof s.ledger)[]) expect(Math.abs(one.ledger[k] - s.ledger[k]), k).toBeLessThanOrEqual(5); // each machine's part is rounded
    expect(s.ledger.cash - cash).toBe(pays);
    expect(E.listMachines(listed, f.id, 5)).toBeNull();
    const x = listed.usedMachines![0], ask = E.valueOf(x.units, E.usedAsk(listed, x.product, x.q));
    expect(E.sellListedNow(listed, x.id)).toBeNull(); sound(listed);
    // A building counts parts of a unit of the product; an offer is in thousandths of one.
    expect(Math.abs((listed.ledger.cash - cash) / pays - 1)).toBeLessThan(5e-4);
    expect(pays / ask).toBeCloseTo(1 - K.machineTradeInFee, 3);
    expect(listed.ledger.disposal + listed.ledger.cash).toBe(s.ledger.disposal + s.ledger.cash);
    expect([listed.ledger.inventory, listed.usedMachines]).toEqual([0, undefined]);
  });
});

describe('who buys them', () => {
  it("another player's building, within its own limits, and the money adds up with the freight", () => {
    const [s, c] = two(), f = put(s, 'M22', { q: 45 }), g = put(c, 'M17', { city: 1, n: 0 }), { id } = g;
    onlyUsed(c, g); E.linkRealm(s);
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    g.machineWant = 3;
    const x = s.usedMachines![0], ask = E.usedAsk(s, x.product, x.q), freight = E.freightPerUnit(s, x.product, 0, 1), stood = x.cost;
    const offer = E.inputOffers(c, x.product, 1, g).find((o) => o.used)!;
    expect(offer).toMatchObject({ kind: 'company', seller: E.keyOf(s), city: 0, unit: ask, freight, quality: x.q, left: x.units });
    expect(freight).toBeGreaterThan(0);
    expect(E.inputOffers(c, x.product, 1).some((o) => o.used)).toBe(false); // not as an input or a part
    // Too good for its min Q, or too dear delivered: it stays.
    for (const limits of [{ minQ: 46 }, { minQ: null, maxPrice: ask + freight - 1 }]) { expect(E.setMachineLimits(c, id, limits)).toBeNull(); const t = E.cloneWorld(s); E.advanceTick(t); expect(t.usedMachines![0].units).toBe(x.units); }
    expect(E.setMachineLimits(c, id, { minQ: 45, maxPrice: Math.ceil((ask + freight) * 1.05) })).toBeNull();
    // At the coming tick the price is the new week's, which is the one on show now.
    E.advanceTick(s); sound(s);
    const each = E.milliPerMachine(g), sold = 3 * each, left = s.usedMachines![0], sale = s.trades!.find((t) => t.product === x.product)!;
    expect(E.machineCount(g)).toBeCloseTo(3); expect(g.machineQ).toBeCloseTo(45, 0);
    expect(left.units).toBe(5 * E.milliPerMachine(f) - sold); expect(left.cost).toBe(stood - Math.round((stood * sold) / (5 * E.milliPerMachine(f))));
    expect(sale).toMatchObject({ seller: E.keyOf(s), buyer: E.keyOf(c), units: sold, price: ask });
    // The operator's report hears of it, with who, which machine and both prices.
    expect(s.deals!.list).toEqual([{ kind: 'trade', tick: s.tick, seller: E.keyOf(s), buyer: E.keyOf(c), product: x.product, units: sold, price: ask, market: ask, used: true }]);
    const paid = E.valueOf(sold, ask), hauled = E.valueOf(sold, freight);
    expect(Math.abs(g.machines![0].v! * 3 - paid - hauled)).toBeLessThanOrEqual(2);
    expect(s.ledger.disposal).toBe(stood - left.cost - paid); // the seller's cash less what they stood at
    expect(s.ledger.revenue).toBe(0);
    expect(c.flows[x.product]).toMatchObject({ bought: sold, direct: sold, used: sold });
    // The rest goes once more are wanted.
    g.machineWant = 5; E.advanceTick(s); sound(s);
    expect(E.machineCount(g)).toBeCloseTo((5 * E.milliPerMachine(f)) / each, 2); expect(s.usedMachines).toBeUndefined();
  });
  it('moves cash from buyer to seller to the cent, with freight on top, when bought between two weeks', () => {
    const [s, c] = two(), f = put(s, 'M22', { q: 45, n: 60 }), g = put(c, 'M17', { city: 1, n: 0 });
    onlyUsed(c, g); E.linkRealm(s); c.founder!.welcomeUntil = 99;
    expect(E.listMachines(s, f.id, 50)).toBeNull();
    g.machineWant = 2;
    // As with any seller's goods, one company may take a tenth of what is about before the tick.
    const was = [s.ledger.cash, c.ledger.cash], x = s.usedMachines![0], units = x.units, p = E.sourceNowPreview(c);
    expect(s.usedMachines![0].units).toBe(units);
    expect(p.lines[0]).toMatchObject({ product: 'M26', facility: g.id, got: 2 * E.milliPerMachine(g) });
    expect(E.sourceNow(c)).toBeNull(); sound(s);
    const [got, paid] = [s.ledger.cash - was[0], was[1] - c.ledger.cash];
    expect(paid).toBe(p.total); const [o] = p.lines[0].offers;
    expect(p.lines[0].offers).toEqual([o]); expect(o.seller).toBe(E.keyOf(s)); expect(o.freightCost).toBeGreaterThan(0);
    expect(got).toBe(o.cost - o.freightCost); expect(got).toBe(E.valueOf(p.lines[0].got, o.unit));
    expect(units - x.units).toBe(p.lines[0].got);
    expect(s.deals!.list).toEqual([expect.objectContaining({ kind: 'trade', tick: s.tick, seller: E.keyOf(s), buyer: E.keyOf(c), product: 'M26', units: p.lines[0].got, price: o.unit, used: true })]);
    // The seller's gain or loss waits for the week's tax, though no goods were sold.
    expect(s.early!.pretax).toBe(-s.ledger.disposal);
    E.advanceTick(s); sound(s);
    expect([s, c].map((y) => y.early)).toEqual([undefined, undefined]);
  });
  it("the company's own building, at what they stand at, for the freight alone", () => {
    const s = world(), f = put(s, 'M22', { q: 45 }), g = put(s, 'M17', { city: 1, n: 0 });
    onlyUsed(s, g);
    expect(E.listMachines(s, f.id, 8)).toBeNull();
    const total = net(f) + net(g) + s.ledger.inventory, x = { ...s.usedMachines![0] };
    g.machineWant = 4; s.founder!.welcomeUntil = 99;
    expect(E.machineQuote(s, g)).toEqual({ cost: E.valueOf(E.milliPerMachine(g), E.freightPerUnit(s, x.product, 0, 1)), quality: x.q });
    const cash = s.ledger.cash, gross = f.book + g.book + x.cost + x.dep, p = E.sourceNowPreview(s), goods = p.total - p.lines[0].cost;
    expect(E.sourceNow(s)).toBeNull(); sound(s);
    const freight = E.valueOf(4 * E.milliPerMachine(g), E.freightPerUnit(s, x.product, 0, 1));
    expect(E.machineCount(g)).toBeCloseTo(4);
    expect(net(f) + net(g) + s.usedMachines![0].cost).toBe(total); // nothing gained or lost
    expect(f.book + g.book + s.usedMachines![0].cost + s.usedMachines![0].dep).toBe(gross); // nor is the clock of depreciation set back
    expect([s.ledger.disposal, cash - s.ledger.cash - goods, s.ledger.freight, p.lines[0].cost]).toEqual([0, freight, freight, freight]);
    expect([s.trades ?? [], s.early?.trades]).toEqual([[], []]);
    // The same at the tick, and a building may buy back what it listed itself.
    f.machineWant = E.machineCount(f) + 1; E.advanceTick(s); sound(s);
    expect(s.ledger.disposal).toBe(0); expect(E.machineCount(f)).toBeCloseTo(4);
    expect(s.trades!.filter((t) => t.product === 'M26')).toEqual([]);
  });
  it('no building that would trade them in again at once, nor one that is replacing a worn machine', () => {
    const [s, c] = two(), f = put(s, 'M22', { q: 28 }), g = put(c, 'M17', { n: 2, q: 25 });
    onlyUsed(c, g, 28); E.linkRealm(s); f.replaceBelowQ = 0;
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    g.machineWant = 5;
    E.advanceTick(s); expect(E.machineCount(g)).toBe(2);
    expect(E.setReplaceBelow(c, g.id, 27)).toBeNull(); // now Q28 will do for the three it lacks, and the two at Q25 wait for new ones
    E.advanceTick(s); sound(s);
    expect(E.machineCount(g)).toBeCloseTo(5); expect(g.machines!.filter((m) => m.q < 27).reduce((a, m) => a + m.n, 0)).toBe(2);
    expect(g.traded).toBeUndefined();
  });
  it('no computer-run company, and no part of a repair', () => {
    const [s] = two(true), f = put(s, 'M22', { q: 45 });
    for (let i = 0; i < 4; i++) E.advanceTick(s);
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    const units = s.usedMachines!.map((x) => x.units);
    for (let i = 0; i < 10; i++) { E.advanceTick(s); sound(s); }
    expect(s.usedMachines!.map((x) => x.units)).toEqual(units);
    for (const r of E.computersOf(s)) { expect(r.usedMachines).toBeUndefined(); expect(E.listMachines(r, r.facilities[0].id, 1)).toMatch(/Only a player/); }
  });
});

describe('taking them back', () => {
  it('puts them in another building of ours in its own number of machines, as far as it has room', () => {
    const s = world(), f = put(s, 'M22', { q: 45 }), g = put(s, 'M17', { city: 1, n: 1 }), was = { disposal: s.ledger.disposal, gross: f.book + g.book, net: net(f) + net(g) };
    expect(E.listMachines(s, f.id, 6)).toBeNull();
    const x = { ...s.usedMachines![0] }, cash = s.ledger.cash, ytd = s.tax.ytdPretax;
    expect(E.unlistMachines(s, x.id, g.id)).toBeNull(); sound(s);
    const freight = E.valueOf(x.units, E.freightPerUnit(s, x.product, 0, 1)), n = x.units / E.milliPerMachine(g);
    expect(E.machineCount(g)).toBeCloseTo(1 + n); expect(n).toBeLessThan(6); // its machines are larger
    expect([s.usedMachines, s.ledger.inventory, s.ledger.disposal]).toEqual([undefined, 0, was.disposal]);
    expect([f.book + g.book, net(f) + net(g)]).toEqual([was.gross, was.net]);
    expect([cash - s.ledger.cash, s.ledger.freight, ytd - s.tax.ytdPretax, freightOf(s)]).toEqual([freight, freight, freight, freight]);
    expect(g.machineWant).toBe(Math.floor(1 + n));
    E.advanceTick(s); sound(s);
    // Little room: the rest stays on offer.
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    const room = E.machineRoom(g), most = room - E.machineCount(g); g.machines!.push({ n: most - 1, q: 50, v: 0, d: 0 }); E.poolMachines(g);
    const y = s.usedMachines![0], units = y.units;
    expect(E.unlistMachines(s, y.id, g.id)).toBeNull(); sound(s);
    expect(units - y.units).toBe(E.milliPerMachine(g)); expect(E.machineCount(g)).toBeCloseTo(room);
    expect(E.unlistMachines(s, y.id, g.id)).toMatch(/no room/);
  });
  it('asks for credit when cash does not cover the freight', () => {
    const s = world(), f = put(s, 'M22'), g = put(s, 'M17', { city: 1, n: 1 });
    expect(E.listMachines(s, f.id, 3)).toBeNull();
    E.post(s.ledger, { paidIn: s.ledger.cash, cash: -s.ledger.cash }, s.cf, 'financing');
    expect(E.unlistMachines(s, 1, g.id)).toMatch(/Short/);
    expect(E.unlistMachines(s, 1, g.id, E.wholeLine(s))).toBeNull(); sound(s);
  });
});

describe('the note from the COO', () => {
  it('comes after 13 weeks without selling out, stands until then, and sells nothing by itself', () => {
    const s = world(), f = put(s, 'M22', { q: 45 });
    E.advance(s, 2);
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    const note = () => s.exceptions.filter((e) => e.listing !== undefined);
    for (let i = 1; i < K.usedMachines.nudgeTicks; i++) { E.advanceTick(s); expect(note(), `week ${i}`).toEqual([]); }
    E.advanceTick(s);
    const x = s.usedMachines![0];
    expect(note()).toEqual([{ level: 'info', role: 'COO', product: 'M26', listing: x.id, amount: E.usedTradeIn(s, x), text: '5 used machines at Q45 unsold for 13 wk', note: expect.stringMatching(/A dealer pays 30% less at once/) }]);
    const cash = s.ledger.cash;
    expect(E.sellListedNow(E.cloneWorld(s), x.id)).toBeNull();
    expect([s.ledger.cash, s.usedMachines!.length]).toEqual([cash, 1]);
    E.advanceTick(s); expect(note()[0].text).toMatch(/14 wk/);
    expect(E.sellListedNow(s, x.id)).toBeNull(); E.advanceTick(s); expect(note()).toEqual([]);
  });
});

describe('what becomes of them when the company changes hands or ends', () => {
  let A: GameState, x0: E.UsedMachines;
  beforeAll(() => { const [s] = two(); const f = put(s, 'M22', { q: 45 }); E.advance(s, 1); expect(E.listMachines(s, f.id, 5)).toBeNull(); A = s; x0 = { ...s.usedMachines![0] }; });
  it('a takeover moves them over, and the books of both balance', () => {
    const s = E.cloneWorld(A), c = E.humansOf(s)[1], g = put(c, 'M22');
    c.nextUsedId = 7; expect(E.listMachines(c, g.id, 1)).toBeNull();
    E.listingOf(s, c.id)!.public = true; E.takeOver(s, c, s); E.assertBalanced(c.ledger); E.assertBalanced(s.ledger);
    expect(s.usedMachines).toBeUndefined();
    expect(c.usedMachines!.map((x) => x.id)).toEqual([7, 8]);
    const moved = c.usedMachines![1], home = c.facilities.find((f) => f.id === moved.from)!;
    expect(moved).toMatchObject({ units: x0.units, q: x0.q, since: x0.since }); expect([home.recipe, home === g]).toEqual(['M22', false]);
    expect(moved.cost).toBeLessThanOrEqual(x0.cost);
    expect(c.ledger.inventory).toBe(c.usedMachines!.reduce((a, x) => a + x.cost, 0) + Object.values(c.inv).reduce((a, h) => a + h!.cost, 0));
    expect(E.sellListedNow(c, 8)).toBeNull(); E.assertBalanced(c.ledger);
  });
  it('a computer-run buyer lets a dealer have them', () => {
    const s = world(true); E.advance(s, 1);
    const f = put(s, 'M22', { q: 45 }), buyer = E.computersOf(s)[0];
    expect(E.listMachines(s, f.id, 5)).toBeNull();
    const pays = E.usedTradeIn(s, s.usedMachines![0]), cash = s.ledger.cash, deal = E.takeOver(s, buyer, s);
    expect(deal.cashGained).toBe(cash + pays); expect([buyer.usedMachines, s.usedMachines]).toEqual([undefined, undefined]);
    E.assertBalanced(buyer.ledger);
  });
  it('a reset sells them at trade-in, and a failure or a wipe for what machines fetch in one', () => {
    const s = E.cloneWorld(A), pays = E.usedTradeIn(s, x0), cost = x0.cost;
    expect(E.resetPreview(s).stock).toBe(Math.round((s.ledger.inventory - cost) * K.resetInventoryFloor) + Math.min(pays, cost + x0.dep));
    expect(E.resetPreview(s, 0, {}, true).stock).toBeLessThan(E.resetPreview(s).stock);
    for (const end of [(c: GameState) => E.resetCompany(c), (c: GameState) => E.windUpPlayer(c), (c: GameState) => E.wipeAccount(c, { confirmName: E.nameOf(c) })]) {
      const t = E.cloneWorld(A); end(t); E.assertSound(t);
      expect(t.usedMachines).toBeUndefined(); expect(t.ledger.inventory).toBe(0);
      E.advance(t, 3); E.assertSound(t);
    }
  });
  it('a company that stands still keeps them off the market, and the weeks do not count', () => {
    const s = E.cloneWorld(A), c = E.humansOf(s)[1], g = put(c, 'M17', { n: 0 });
    onlyUsed(c, g); g.machineWant = 5;
    expect(E.freezeCompany(s, E.keyOf(s))).toBeNull();
    expect(E.inputOffers(c, 'M26', 0, g).some((o) => o.used)).toBe(false);
    E.advance(s, 20); E.assertSound(s);
    expect(E.machineCount(g)).toBe(0); expect(s.usedMachines![0].units).toBe(x0.units); expect(E.weeksListed(s, s.usedMachines![0])).toBe(0);
    expect(E.wakeCompany(s, E.keyOf(s))).toBeNull();
    onlyUsed(c, g); E.advance(s, 1); expect(E.machineCount(g)).toBeCloseTo(4.38, 1);
  });
});

describe('saves and the server', () => {
  it('a save from the shape before gets the new number and nothing else', () => {
    const s = world(); put(s, 'M22'); s.schema = E.SAVE_SCHEMA - 1;
    const was = JSON.parse(text(E.packState(s))) as GameState, now = copy(s);
    expect(now.schema).toBe(E.SAVE_SCHEMA); expect(now).not.toHaveProperty('usedMachines');
    expect(text(E.packState({ ...now, schema: was.schema }))).toBe(text(was));
  });
  it('a save with machines on the market plays on as the game does', () => {
    const [s, c] = two(true), f = put(s, 'M22', { q: 45 }), g = put(c, 'M17', { n: 0 });
    expect(E.listMachines(s, f.id, 5)).toBeNull(); g.machineWant = 2;
    const back = E.importSave(E.exportSave(s)) as GameState;
    expect(back.usedMachines).toEqual(s.usedMachines);
    E.advance(s, 5); E.advance(back, 5);
    expect(text(E.packState(back))).toBe(text(E.packState(s)));
  });
  it('a preview in the published world writes nothing and says what the order does', () => {
    const [s, c] = two(), f = put(s, 'M22', { q: 45, n: 60 }), g = put(s, 'M17', { city: 1, n: 1 }), h = put(c, 'M17', { city: 1, n: 0 });
    onlyUsed(c, h); h.machineWant = 2; c.founder!.welcomeUntil = 99; E.linkRealm(s);
    expect(E.listMachines(s, f.id, 50)).toBeNull();
    const was = text(E.packState(s)), cash = s.ledger.cash, plain = E.sourceNowPreview(c); E.sealWorld(s);
    for (const [name, args] of [['listMachines', { id: f.id, count: 2 }], ['sellMachine', { id: f.id, count: 2 }], ['unlistMachines', { listing: 1, id: g.id }], ['sellListedNow', { listing: 1 }]] as const) {
      const p = E.tryOn(s, (x) => orderEffect(ORDER_TYPES[name], x, args));
      const twin = E.cloneWorld(s); expect(carryOut(ORDER_TYPES[name], twin, args)).toBeNull();
      expect(p.refusal, name).toBeNull(); expect(p.before.companyCash).toBe(cash); expect(p.after!.companyCash, name).toBe(twin.ledger.cash);
    }
    E.machineSale(s, s.facilities[0], 3); E.machineQuote(c, c.facilities[0]); E.inputOffers(c, 'M26', 1, c.facilities[0]);
    expect(E.sourceNowPreview(c)).toEqual(plain); expect(plain.lines[0].got).toBeGreaterThan(0);
    expect(text(E.packState(s))).toBe(was);
  });
});

describe('trading machines in on the player\'s word', () => {
  const WHY = E.NO_BETTER_MACHINE, notes = (s: GameState) => s.exceptions.filter((x) => / replaced$/.test(x.text));
  it('is refused, with the reason, while nothing more than a point better is on offer within the limits', () => {
    const s = world(true), f = put(s, 'M22', { q: 20 }), fresh = E.machineQuote(s, f, false)!.quality, same = (n: number): string | null => carryOut(ORDER_TYPES.replaceMachines, s, { id: f.id, count: n });
    const at = (q: number): void => { for (const m of f.machines!) m.q = q; E.poolMachines(f); };
    at(fresh - 1);
    expect([E.replaceMachines(s, f.id, 1), same(1), orderEffect(ORDER_TYPES.replaceMachines, E.cloneWorld(s), { id: f.id, count: 1 }).refusal]).toEqual([WHY, WHY, WHY]);
    expect(f.replaceNow).toBeUndefined();
    at(fresh - 1.01); expect(E.replaceMachines(s, f.id, 1)).toBeNull(); expect(f.replaceNow).toBe(1);
    // Taking an order back is never refused, and a building that is closed for longer than a week is not judged by today's offers.
    at(fresh); expect(E.replaceMachines(s, f.id, 0)).toBeNull(); f.buildTicksLeft = 2; expect(E.replaceMachines(s, f.id, 1)).toBeNull(); f.buildTicksLeft = 0;
    at(20); expect(E.setMachineLimits(s, f.id, { maxPrice: 1 })).toBeNull(); expect(E.replaceMachines(s, f.id, 1)).toBe(WHY);
  });
  it('leaves a note when that turns out as the week ends, and the order lapses', () => {
    const s = world(true), f = put(s, 'M22', { q: 20 }), n = E.machineCount(f);
    f.replaceBelowQ = 0;
    expect(E.replaceMachines(s, f.id, 2)).toBeNull(); expect(E.setMachineLimits(s, f.id, { maxPrice: 1 })).toBeNull();
    E.advance(s, 1);
    expect(notes(s)).toEqual([{ level: 'warn', role: 'COO', facilityId: f.id, text: `${RECIPES.M22.facilityName} · no machine was replaced`, note: `${WHY}. The order has lapsed: give it again, or change the limits first.` }]);
    expect([f.replaceNow, f.traded ?? 0, E.machineCount(f)]).toEqual([undefined, 0, expect.closeTo(n, 6)]);
    // Without an order nothing is said, and nothing is left of it a week later.
    E.advance(s, 1); expect(notes(s)).toEqual([]);
    // One that is carried out says nothing either.
    expect(E.setMachineLimits(s, f.id, { maxPrice: null })).toBeNull(); expect(E.replaceMachines(s, f.id, 2)).toBeNull(); E.advance(s, 1);
    expect([notes(s), f.traded]).toEqual([[], expect.closeTo(2, 6)]); E.assertSound(s);
  });
});
