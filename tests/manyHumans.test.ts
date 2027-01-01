/** Several people in one world: everything they own, pay and do to each other adds up, and each sees only what is theirs. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F, SHARE } from '../src/data/finance.ts';
import { pgliteDb } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { submitOrder } from '../src/db/orders.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, saveWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { PREVIEWS, runPreview, wrongArgs } from '../src/server/previews.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { runTick, WEEK_MS } from '../src/server/tick/run.ts';
import { playerView } from '../src/server/views/index.ts';
import { peopleAtPlay, threePeople } from './manyPeople.ts';
import type { Played } from './manyPeople.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
/** All the cash and securities that money between people, companies and investors can be in: no deal among them may change it. */
const purse = (s: GameState): number => E.companiesOf(s).reduce((a, c) => a + c.personal.cash + c.ledger.cash, 0) + s.capital!.pool.cash + (s.capital!.others ?? 0);
/** Birch's company is public: Ash and Cedar hold some of it, investors the rest. Three founders with money, nothing else going on. */
function threeOwners(part = [0.2, 0.1, 0.55]): { s: GameState; a: GameState; b: GameState; c: GameState; key: string } {
  const s = threePeople(), [a, b, c] = E.humansOf(s), key = E.keyOf(b), x = E.listingOf(b)!;
  for (const p of [a, b, c]) { p.personal.cash += 900_000_000_00; E.post(p.ledger, { cash: 40_000_000_00, paidIn: -40_000_000_00 }, p.cf, 'financing'); }
  const shares = 1_000_003 * SHARE + 7, [n, m, own] = part.map((q) => Math.floor(q * shares));
  Object.assign(x, { public: true, shares, held: { founder: own, pool: shares - own - n - m, personal: n + m }, poolCost: 0 });
  for (const [h, k] of [[a, n], [c, m]] as const) if (k) h.personal.portfolio!.shares[key] = { n: k, cost: 0 };
  for (const p of [a, b, c]) E.reprice(p, E.listingOf(p)!);
  E.assertSound(s);
  return { s, a, b, c, key };
}

describe('joining a world', () => {
  it('gives a new person the start everybody has, under a new id', () => {
    const s = E.newWorld(1);
    E.advance(s, 3);
    const first = E.newGame(1), people = structuredClone(s.cities!.map((c) => c.people));
    expect(E.joinWorld(s, { name: ' Birch ' })).toEqual({ companyId: 'c14', founderId: 'f2' });
    const c = E.companyById(s, 'c14')!;
    expect(E.humansOf(s)).toEqual([s, c]);
    expect([E.nameOf(c), c.ledger, c.personal, c.tick]).toEqual(['Birch', first.ledger, first.personal, 3]);
    expect(c.founder).toEqual({ ...first.founder, id: 'f2', welcomeUntil: 3 + K.welcomeTicks, run: { ...first.founder!.run, startTick: 3 } });
    expect(c.rng).not.toBe(s.rng);
    expect(E.listingOf(c)).toMatchObject({ public: false, shares: F.privateShares });
    expect(s.cities!.map((x) => x.people)).toEqual(people); // they come as the company grows
    E.assertIds(s); E.assertSound(s);
    expect(E.build(c, 'F18')).toBeNull();
    E.advance(s, 2);
    E.assertSound(s);
  });
  it('refuses a name another person has, and then changes nothing', () => {
    const s = E.newWorld(1), before = packed(s);
    expect(E.joinWorld(s, { name: E.DEFAULT_COMPANY_NAME.toUpperCase() })).toMatch(/already has this name/);
    expect(E.joinWorld(s, { name: '' })).toEqual(expect.any(String));
    expect(E.joinWorld(s, { name: 5 as unknown as string })).toBe('Enter a name');
    expect(packed(s)).toBe(before);
    expect(E.joinWorld(s, { name: E.nameOf(E.computersOf(s)[0]) })).toEqual(expect.any(Object));
  });
  it('a world grows with every company in it', () => {
    const s = threePeople(), [a, b] = E.humansOf(s);
    for (const c of [a, b]) expect(E.build(c, 'F18')).toBeNull();
    E.advance(s, 12);
    const each = E.humansOf(s).map((c) => { const x = E.complexity(c); return K.popPerCu * x.cap * Math.min(1, x.ratio); });
    expect(each[1]).toBeGreaterThan(0);
    expect(E.populationTarget(s)).toBeCloseTo(each[0] + each[1] + each[2], 6);
  });
});

describe('payments to several holders', () => {
  it('a dividend reaches each of them by their shares, to the cent', () => {
    const { s, a, b, c, key } = threeOwners(), x = E.listingOf(b)!;
    for (const amount of [1, 2, 99, 1_000_003, 77_777_777]) {
      const was = purse(s), cash = [a, b, c].map((p) => p.personal.cash);
      expect(E.payDividend(b, amount)).toBeNull();
      expect(purse(s)).toBe(was);
      [a, b, c].forEach((p, i) => { const part = (amount * (p === b ? x.held.founder : E.sharesHeldBy(p, key))) / x.shares; expect(Math.abs(p.personal.cash - cash[i] - part)).toBeLessThan(3); });
      E.assertSound(s);
    }
    expect(a.personal.portfolio!.dividends).toBeGreaterThan(c.personal.portfolio!.dividends);
  });
  it('a tender offer takes from each of them in proportion', () => {
    const { s, a, b, c, key } = threeOwners(), had = [a, c].map((p) => E.sharesHeldBy(p, key)), was = purse(s), n = 250_001 * SHARE + 1;
    const q = E.buybackQuote(b, n, F.tenderHolderPremium);
    expect(E.buyback(b, n, F.tenderHolderPremium)).toBeNull();
    expect(purse(s)).toBe(was);
    const sold = [a, c].map((p, i) => had[i] - E.sharesHeldBy(p, key));
    expect(sold[0] + sold[1]).toBe(q.fromHolder);
    expect(sold[0] / sold[1]).toBeCloseTo(2, 4);
    E.assertSound(s);
  });
  it.each(['a reset', 'a failure', 'a wipe'])('%s of the company pays them all out', (how) => {
    const { s, a, b, c, key } = threeOwners(), cash = [a, c].map((p) => p.personal.cash), held = [a, c].map((p) => E.sharesHeldBy(p, key)), p = E.resetPreview(b, 0, {}, how !== 'a reset');
    b.account!.lastWipeTick = undefined;
    if (how === 'a reset') expect(E.resetCompany(b)).toBeNull(); else if (how === 'a failure') E.windUpPlayer(b); else expect(E.wipeAccount(b, { confirmName: E.nameOf(b) })).toBeNull();
    const got = [a, c].map((x, i) => x.personal.cash - cash[i]);
    got.forEach((n, i) => { expect(n).toBeGreaterThan(0); expect(Math.abs(n - (p.proceeds * held[i]) / (1_000_003 * SHARE + 7))).toBeLessThan(3); });
    for (const x of [a, c]) expect(x.personal.portfolio!.shares).toEqual({});
    E.assertIds(s); E.assertSound(s);
    E.advance(s, 2);
    E.assertSound(s);
  });
  it('a bond pays every founder who holds some of it', () => {
    const { s, a, b, c } = threeOwners(), was = [a, c].map((p) => p.personal.cash);
    const bond = { id: 1, issuer: E.keyOf(b), face: 1_000_000_00, couponBp: 700, issued: s.tick, matures: s.tick + 240, gradeAtIssue: 3 as const, accrued: 0, overdue: 0, held: { pool: 1_000_000_00, personal: 0 }, poolCost: 0, pressure: 0 };
    E.post(b.ledger, { cash: bond.face, bonds: -bond.face }, b.cf, 'financing');
    s.capital!.bonds.push(bond); s.capital!.nextBondId = 2;
    expect(E.buyBond(a, 1, 30_000_00)).toBeNull(); expect(E.buyBond(c, 1, 10_000_00)).toBeNull();
    expect(E.buyBond(b, 1, 10_000_00)).toMatch(/own company/);
    expect(E.sellBond(c, 1, 11_000_00)).toMatch(/do not hold/);
    expect(E.bondBoard(a)[0].mine).toBe(30_000_00); expect(E.bondBoard(c)[0].mine).toBe(10_000_00); expect(E.bondBoard(b)[0].mine).toBe(0);
    E.advance(s, 12);
    E.assertSound(s);
    expect([a, c].map((p) => p.personal.portfolio!.coupons)).toEqual([52_500, 17_500]);
    const before = [a, c].map((p) => p.personal.cash);
    expect(E.callBond(b, 1)).toBeNull();
    expect([a, c].map((p, i) => p.personal.cash - before[i]).map((n, i) => n >= [30_000_00, 10_000_00][i])).toEqual([true, true]);
    expect([a, c].map((p) => p.personal.portfolio!.bonds)).toEqual([{}, {}]);
    expect(was.every((n) => n > 0)).toBe(true);
    E.assertSound(s);
  });
});

describe('limits that are each person\'s own', () => {
  it('everyone may own a part of a computer-run company, whatever the others own', () => {
    const { s, a, c } = threeOwners(), r = E.computersOf(s)[0], key = E.keyOf(r), x = E.listingOf(r)!, cap = Math.floor(F.aiOwnershipCap * x.shares);
    expect(E.buyShares(a, key, cap)).toBeNull();
    expect(E.ownershipRoom(a, x)).toBe(0);
    expect(E.ownershipRoom(c, x)).toBe(cap);
    expect(E.buyShares(a, key, 1_000)).toMatch(/at most/);
    expect(E.buyShares(c, key, 5_000)).toBeNull();
    expect([a, c].map((p) => E.shareView(p, key)!.mine)).toEqual([cap, 5_000]);
    expect(E.sellShares(c, key, 5_001)).toMatch(/do not hold/);
    E.assertSound(s);
  });
  it('a preview for one person changes nobody else', () => {
    const { s, a, b, c } = threeOwners(), before = packed(s);
    for (const p of [a, b, c]) { E.dividendPreview(p, 1_000_00); E.injectPreview(p, 1_000_00); E.wealthView(p); E.brokerageView(p); E.resetView(p); E.landView(p, 0); E.surveyPreview(p, 0, 'M1'); }
    expect(E.dividendPreview(b, 1_000_00).refusal).toBeNull();
    expect(packed(s)).toBe(before);
  });
});

describe('credit is each company\'s own', () => {
  const order = (c: GameState, type: string, args: Args): string | null => applyOrder(c, { type, args });
  /** What of a company the credit of another must not touch. */
  const books = (c: GameState): string => JSON.stringify([c.ledger, c.cf, c.autoCredit, c.creditWeek, c.facilities]);

  it('everyone starts with none for their automations, and the sandbox and computer-run companies are as they were', () => {
    const s = threePeople();
    expect(E.humansOf(s).map((c) => c.autoCredit)).toEqual([K.autoCreditStart, K.autoCreditStart, K.autoCreditStart]);
    expect(E.computersOf(s).every((c) => c.autoCredit === undefined && c.creditWeek === undefined)).toBe(true);
    expect(E.newGame(1).autoCredit).toBeUndefined();
  });

  it('a second person buys with as much as they allow, and it is their line that is drawn', () => {
    const s = threePeople(), [a, b, c] = E.humansOf(s), others = [books(a), books(c)];
    const rent = { recipe: 'F18', city: 0, tenure: 'rent' }, { payNow } = runPreview(PREVIEWS.build, E.cloneWorld(b), rent) as { payNow: number }, kept = payNow - 100_000_00;
    E.post(b.ledger, { cash: kept - b.ledger.cash, inventory: b.ledger.cash - kept }); // the rest of the money is in goods
    const ask = (credit?: unknown) => runPreview(PREVIEWS.build, E.cloneWorld(b), credit === undefined ? rent : { ...rent, credit }) as { refusal: string | null; cashShort: number };
    expect(ask()).toMatchObject({ refusal: expect.stringMatching(/^Short \$100,000 of cash/), cashShort: 100_000_00 });
    expect(ask(100_000_00).refusal).toBeNull();
    expect(wrongArgs(PREVIEWS.build, b, { ...rent, credit: 0.5 })).toMatch(/whole cents/);
    const before = packed(s);
    for (const credit of [undefined, 100_000_00 - 1, -1, 0.5]) expect(order(b, 'build', credit === undefined ? rent : { ...rent, credit })).toEqual(expect.any(String));
    expect(packed(s)).toBe(before);
    expect(order(b, 'build', { ...rent, credit: 300_000_00 })).toBeNull();
    expect([b.ledger.cash, b.ledger.revolver, b.facilities.length]).toEqual([0, -100_000_00, 1]); // only what was short
    expect([books(a), books(c)]).toEqual(others);
    E.assertSound(s);
  });

  it('a second person\'s limit holds their automations back, and nobody else\'s', () => {
    const play = (cents: number | null): { s: GameState; people: GameState[] } => {
      const s = threePeople(), people = E.humansOf(s);
      // Each has a steel mill with its machines, nothing in stock and little cash.
      for (const c of people) {
        expect(E.build(c, 'M4', 0)).toBeNull();
        Object.assign(c.facilities[0], { buildTicksLeft: 0, machines: [{ n: 3, q: 50, v: 0, d: 0 }], machineWant: 3, maintFloor: 0 });
        E.post(c.ledger, { paidIn: c.ledger.cash - 1000_00, cash: 1000_00 - c.ledger.cash });
      }
      expect(order(people[1], 'setAutoCredit', { cents })).toBeNull();
      E.advanceTick(s); E.assertSound(s);
      return { s, people };
    };
    const none = play(0).people, some = play(3000_00).people, all = play(null).people;
    expect(none.map((c) => c.creditWeek!.auto)).toEqual([0, 0, 0]);
    for (const c of none) expect(c.creditWeek!.short).toBeGreaterThan(0);
    expect(some[1].creditWeek!.auto).toBeGreaterThan(0);
    expect(some[1].creditWeek!.owed).toBeLessThanOrEqual(3000_00);
    expect([some[0], some[2]].map((c) => [c.autoCredit, c.creditWeek!.auto])).toEqual([[0, 0], [0, 0]]);
    expect([all[1].autoCredit, all[1].creditWeek]).toEqual([undefined, undefined]);
    // Each reads their own, and it stands in nobody else's view.
    const [mine, theirs] = [some[1], some[0]].map((c) => playerView(c));
    expect(mine.me.funding.autoCredit).toEqual({ ...E.autoCreditView(some[1]) });
    expect(theirs.me.funding.autoCredit.allowed).toBe(0);
    expect(JSON.stringify({ ...theirs, me: null })).not.toMatch(/autoCredit|creditWeek/);
  });

  it('a look at a repayment leaves the week\'s count of credit as it is', () => {
    const s = threePeople(), b = E.humansOf(s)[1];
    E.post(b.ledger, { cash: 50_000_00, revolver: -50_000_00 }, b.cf, 'financing');
    b.creditWeek = { short: 0, auto: 50_000_00, fixed: 0, owed: 50_000_00 };
    expect(E.debtMovePreview(b, 'repay', 40_000_00).refusal).toBeNull();
    expect(b.creditWeek.owed).toBe(50_000_00);
    expect(order(b, 'repay', { amount: 40_000_00 })).toBeNull();
    expect(b.creditWeek.owed).toBe(10_000_00);
  });
});

describe('land between people', () => {
  it('one sells a plot to another: the cents that leave the one reach the other', () => {
    const { s, a, b, c } = threeOwners(), used = () => s.cities![0].districts!.outskirts!.used;
    expect(E.buyPlot(b, 0, 'outskirts', 25)).toBeNull();
    expect(E.askForPlot(b, b.plots![0].id, 50_000_00)).toBeNull();
    const id = b.plots![0].offerId!, was = purse(s), units = used();
    expect(E.landView(c, 0).offers.map((o) => o.id)).toEqual([id]); expect(E.landView(b, 0).offers).toEqual([]);
    expect(E.offerRefusal(c, id)).toBeNull();
    expect(E.buyOffer(c, id)).toBeNull();
    expect(E.buyOffer(a, id)).toBe('No longer for sale');
    expect(purse(s)).toBe(was);
    expect([b.plots!.length, c.plots!.length, c.plots![0].from]).toEqual([0, 1, E.keyOf(b)]);
    E.recountLand(c);
    expect(used()).toBe(units);
    E.assertSound(s);
  });
  it('a find one passes on can be taken by another, once', () => {
    const { s, a, b, c } = threeOwners();
    E.listFind(c, { city: 0, recipe: 'M1', grade: 0.7, reserve: 1000 });
    expect(s.listed).toHaveLength(1); expect(c.listed).toBeUndefined();
    const id = s.listed![0].id;
    expect(E.landView(b, 0).listed.map((x) => x.id)).toEqual([id]);
    expect(E.listedRefusal(b, id, 'rent')).toBeNull();
    expect(s.listed).toHaveLength(1);
    expect(E.takeListed(b, id, 'rent')).toBeNull();
    expect(E.takeListed(a, id, 'rent')).toBe('No longer on the list');
    expect(s.listed).toEqual([]);
  });
  it('idle land of everybody goes back to the city, and all of it counts as used', () => {
    const { s, a, b, c } = threeOwners();
    E.recountLand(s);
    const was = s.cities![0].districts!.outskirts!.used;
    for (const p of [a, b, c]) expect(E.buyPlot(p, 0, 'outskirts', 10)).toBeNull();
    E.recountLand(s);
    expect(s.cities![0].districts!.outskirts!.used).toBe(was + 30);
    E.advance(s, 53);
    for (const p of [a, b, c]) expect(p.plots).toEqual([]);
    E.assertSound(s);
  }, 30_000);
});

describe('one person\'s company takes over another\'s', () => {
  it('once its founder holds more than half: the other is paid, told, and starts again', () => {
    const { s, a, b, c, key } = threeOwners([0.48, 0.05, 0.3]);
    E.listingOf(a)!.public = true; // it can pay in shares
    const cash = b.personal.cash, founder = b.founder!.id, cost = a.personal.portfolio!.shares[key];
    const plan = E.takeoverPreview(a, key, 30_000 * SHARE), before = packed(s);
    expect(plan.error).toBeNull();
    expect(E.buyShares(a, key, 30_000 * SHARE)).toMatch(/Confirm the takeover/);
    expect(packed(s)).toBe(before);
    expect(E.buyShares(a, key, 30_000 * SHARE, { confirmTakeover: true })).toBeNull();
    E.assertSound(s); E.assertIds(s);
    const deal = s.capital!.takeovers!.at(-1)!;
    expect(deal).toEqual(plan.deal);
    expect(deal).toMatchObject({ buyer: E.keyOf(a), target: key });
    // Birch got the price with the premium, less the exit tax and the new founding deposit, and keeps their id and company.
    expect(cost).toBeDefined(); expect(deal.toFounder).toBeGreaterThan(0);
    expect(b.personal.cash).toBeLessThan(cash + deal.toFounder);
    expect([E.keyOf(b), b.founder!.id, b.facilities.length, E.isPublic(b)]).toEqual([key, founder, 0, false]);
    expect(b.founder!.resets.at(-1)!.soldTo).toBe(E.keyOf(a));
    expect(b.exceptions.at(-1)!.text).toBe('Ash took over your company');
    // Cedar's shares became shares of Ash's company.
    expect(E.sharesHeldBy(c, key)).toBe(0);
    expect(deal.newShares.personal).toBeGreaterThan(0);
    expect(E.sharesHeldBy(c, E.keyOf(a))).toBe(deal.newShares.personal);
    expect(E.sharesHeldBy(a, E.keyOf(a))).toBe(0);
    E.advance(s, 3);
    E.assertSound(s);
  });
  it('never while the founder keeps more than half, nor while the company is frozen', () => {
    const { s, a, b, key } = threeOwners([0.3, 0.1, 0.55]), x = E.listingOf(b)!;
    expect(E.buyShares(a, key, x.held.pool + 1)).toEqual(expect.any(String));
    const t = threeOwners([0.48, 0.05, 0.3]);
    t.b.frozen = true;
    expect(E.buyShares(t.a, t.key, 30_000 * SHARE, { confirmTakeover: true })).toMatch(/stands still/);
    E.assertSound(s); E.assertSound(t.s);
  });
});

describe('three people for 200 weeks', () => {
  let one: Played, end: string, halfway: string;
  const weeks: number[] = [];
  beforeAll(() => {
    one = peopleAtPlay(200, (s) => {
      E.assertSound(s); E.assertIds(s);
      for (const c of E.companiesOf(s)) for (const [id, h] of Object.entries(c.inv)) if (h!.qty < 0 || h!.cost < 0) throw new Error(`Week ${s.tick}: ${E.nameOf(c)} has ${h!.qty} of ${id}`);
      if (weeks.at(-1) !== s.tick) weeks.push(s.tick);
      if (s.tick === 112) halfway = packed(s); // Birch is public, with Ash and Cedar among its holders
    });
    end = packed(one.s);
  }, 180_000);

  it('do everything there is to do, and the books balance after each week and each deal', () => {
    expect(weeks).toHaveLength(199);
    for (const k of ['sourced', 'bond', 'buyBond', 'shares', 'sell', 'soldLand', 'survey', 'passed', 'bondOrder', 'call', 'ipo', 'ownShares', 'ashBuys', 'cedarBuys', 'takeover', 'dividend', 'birchBuys', 'buyback', 'reset', 'wipe', 'failed']) expect(one.done[k], k).toBeGreaterThan(0);
  });
  it('come out the same to the byte when played again', () => { expect(packed(peopleAtPlay(200).s) === end).toBe(true); }, 180_000);
  it('come out the same under other names: a name decides nothing', () => {
    const short = (names?: string[]) => { const { s } = peopleAtPlay(60, undefined, 5, names); return E.companiesOf(s).map((c) => [c.ledger, c.personal, c.inv]); };
    expect(short(['Zinc', 'Yew', 'Xenon'])).toEqual(short());
  }, 120_000);
  it('a saved game goes on as if it had never been saved', () => {
    const s = E.upgradeSave(JSON.parse(halfway) as GameState), t = E.upgradeSave(JSON.parse(halfway) as GameState);
    expect(packed(s) === halfway).toBe(true);
    const back = E.importSave(E.exportSave(s));
    if (typeof back === 'string') throw new Error(back);
    E.advance(back, 5); E.advance(t, 5);
    expect(packed(back) === packed(t)).toBe(true);
    const noFounder = JSON.parse(E.exportSave(s));
    delete noFounder.state.rivals.find((c: GameState) => !c.ai).founder;
    expect(E.importSave(JSON.stringify(noFounder))).toEqual(expect.any(String));
  }, 30_000);

  it('each sees their own holdings and never another\'s', () => {
    const s = E.upgradeSave(JSON.parse(halfway) as GameState), people = E.humansOf(s), key = E.keyOf(people[1]);
    const seen = people.map((c) => playerView(c));
    people.forEach((c, i) => {
      const { investing, wealth } = seen[i].me.founder, p = c.personal.portfolio!;
      expect(seen[i].me.company.id).toBe(E.keyOf(c));
      expect(Object.fromEntries(investing.companies.filter((x) => x.mine && x.key !== E.keyOf(c)).map((x) => [x.key, x.mine]))).toEqual(Object.fromEntries(Object.entries(p.shares).map(([k, x]) => [k, x.n])));
      expect(Object.fromEntries(investing.bonds.filter((x) => x.mine).map((x) => [x.id, x.mine]))).toEqual(Object.fromEntries(Object.entries(p.bonds).map(([k, x]) => [k, x.face])));
      expect(wealth.ownCash).toBe(c.personal.cash);
      expect(seen[i].me.company.name).toBe(E.nameOf(c));
    });
    const [ash, , cedar] = people.map((c) => E.sharesHeldBy(c, key));
    expect(Math.min(ash, cedar)).toBeGreaterThan(0); expect(ash).not.toBe(cedar);
    // Another founder's whole purse and portfolio can change without a trace in one's own view.
    for (const [i, c] of people.entries()) for (const other of people.filter((x) => x !== c)) {
      const w = E.cloneWorld(s), asker = E.companyById(w, E.keyOf(c))!, o = E.companyById(w, E.keyOf(other))!;
      o.personal.cash = 91827364001; o.personal.invested = 91827364002; o.personal.dividends = 91827364003;
      for (const x of [...Object.values(o.personal.portfolio!.shares), ...Object.values(o.personal.portfolio!.bonds)]) { x.cost = 91827364004; if ('n' in x) x.n = 91827364005; else x.face = 91827364006; }
      expect(JSON.stringify(playerView(asker)) === JSON.stringify(seen[i])).toBe(true);
    }
  }, 60_000);

  it('go to the database and back to the byte', async () => {
    const lite = await PGlite.create(), db = pgliteDb(lite);
    try {
      await migrate(db);
      const s = E.upgradeSave(JSON.parse(halfway) as GameState), { saved } = await createWorld(db, 1, s);
      const first = await loadWorld(db, 1);
      expect(packed(first.state) === halfway).toBe(true);
      // A week, a takeover's worth of changes and a wipe later.
      const c = E.humansOf(s)[2]; c.account!.lastWipeTick = undefined;
      E.advanceTick(s);
      expect(E.wipeAccount(c, { confirmName: E.nameOf(c) })).toBeNull();
      expect(E.joinWorld(s, { name: 'Dogwood' })).toEqual(expect.any(Object));
      const { written } = await saveWorld(db, s, saved), again = (await loadWorld(db, 1)).state;
      expect(packed(again) === packed(s)).toBe(true);
      expect(written.founders).toEqual(expect.arrayContaining(E.humansOf(s).map((x) => x.founder!.id)));
      E.advance(again, 3); E.advance(s, 3);
      expect(packed(again) === packed(s)).toBe(true);
    } finally { await lite.close(); }
  }, 60_000);

  it('their orders make the same weeks through the tick job as in memory', async () => {
    const lite = await PGlite.create(), db = pgliteDb(lite), dir = mkdtempSync(join(tmpdir(), 'many-')), T0 = Date.parse('2030-01-01T00:00:00Z');
    let clock = T0 - 5 * 60_000;
    try {
      await migrate(db);
      const s = E.upgradeSave(JSON.parse(halfway) as GameState), twin = E.upgradeSave(JSON.parse(halfway) as GameState), ids = E.humansOf(s).map((c) => [E.keyOf(c), c.founder!.id]);
      await createWorld(db, 1, s);
      await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
      const plan: [number, string, Args, (c: GameState) => string | null][] = [
        [0, 'build', { recipe: 'F18', city: 0, tenure: 'rent' }, (c) => E.build(c, 'F18', 0, { tenure: 'rent' })],
        [1, 'setAskOffset', { product: 'F18', offset: 0.05 }, (c) => E.setAskOffset(c, 'F18', 0.05)],
        [2, 'renameCompany', { name: 'Cedar & Co' }, (c) => E.renameCompany(c, 'Cedar & Co')],
        [2, 'repay', { amount: 5 }, (c) => E.repay(c, 5)],
      ];
      for (let n = 0; n < 4; n++) {
        for (const [who, type, args] of plan) { const r = await submitOrder(db, { worldId: 1, founderId: ids[who][1], companyId: ids[who][0], clientId: randomUUID(), type, args }, new Date(clock)); if (!r.ok) throw new Error(r.error); }
        // One company after the other, and another one first each week.
        const sorted = E.humansOf(twin).map(E.keyOf), at = (twin.tick + 1) % sorted.length;
        for (const key of [...sorted.slice(at), ...sorted.slice(0, at)]) for (const [who, , , act] of plan) if (ids[who][0] === key) act(E.companyById(twin, key)!);
        E.advanceTick(twin);
        const r = await runTick(db, () => new Date(clock), { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } });
        if (r.status !== 'published') throw new Error(JSON.stringify(r));
        expect(r.applied.length).toBeGreaterThan(0);
        clock = T0 + (n + 1) * WEEK_MS - 5 * 60_000;
      }
      expect(packed((await loadWorld(db, 1)).state) === packed(twin)).toBe(true);
    } finally { await lite.close(); rmSync(dir, { recursive: true }); }
  }, 60_000);
});
