/** A company whose player is away: one government loan for its debts, its holdings sold, lanes that work on, and the way back (`src/engine/freeze.ts`, `absence.ts`). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { recordTick } from '../src/ops/record.ts';
import { meView } from '../src/server/views/index.ts';
import type { AbsenceView } from '../src/shared/api.ts';
import { readFrozen } from '../src/live/frozen.ts';
import { byName, copy, packed, pair, week } from './freezeWorld.ts';

let start: GameState;
beforeAll(() => { start = pair(); }, 60_000);
const fresh = (): { s: GameState; ben: GameState } => { const s = copy(start); return { s, ben: byName(s, 'Ben') }; };
const freeze = (s: GameState, c = s): void => { expect(E.freezeCompany(s, E.keyOf(c))).toBeNull(); E.assertSound(s); };
const wake = (s: GameState, c = s): void => { expect(E.wakeCompany(s, E.keyOf(c))).toBeNull(); E.assertSound(s); };
/** Takes cash away, as a loss nobody else gains from. */
const broke = (c: GameState, left = 0): void => E.post(c.ledger, { paidIn: c.ledger.cash - left, cash: left - c.ledger.cash }, c.cf, 'financing');
/** Takes the work from Ann's airfields: what they cost is then more than they bring. */
const idleField = (s: GameState): void => { s.haul!.terminals!.find((t) => t.id === 1)!.city = 1; };
const owed = (c: GameState): number => 0 - c.ledger.absenceLoan;

describe('the loan', () => {
  it('pays every lender in full at once, and leaves the company\'s own cash alone', () => {
    const { s, ben } = fresh(), l = s.ledger, cash = l.cash, debts = E.debtOf(s), b = s.capital!.bonds.find((x) => x.issuer === 'c1')!;
    expect([l.revolver, l.taxLoan, l.bonds, l.bondInterest, l.acquisitionLoan].every((n) => n < 0)).toBe(true);
    const due = (face: number): number => Math.floor((b.accrued * face) / b.face) + face;
    const before = { purse: ben.personal.cash, company: ben.ledger.cash, pool: s.capital!.pool.cash, mine: ben.personal.portfolio!.bonds[b.id].face, his: ben.bondsOwned![b.id].face };
    freeze(s);
    expect([l.revolver, l.overdraft, l.taxLoan, l.bonds, l.bondInterest, l.acquisitionLoan]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(l.cash).toBe(cash);
    expect(owed(s)).toBe(debts);
    expect(ben.personal.cash - before.purse).toBe(due(before.mine));
    expect(ben.ledger.cash - before.company).toBe(due(before.his));
    expect(s.capital!.pool.cash - before.pool).toBe(b.face + b.accrued - due(before.mine) - due(before.his));
    expect(s.capital!.bonds.some((x) => x.issuer === 'c1')).toBe(false);
    expect([s.takeoverLoan, s.taxLoan]).toEqual([undefined, { ticksLeft: 0, rate: 0 }]);
    // Once, and never again.
    const after = [ben.personal.cash, ben.ledger.cash];
    E.assertSound(s);
    expect([ben.personal.cash, ben.ledger.cash]).toEqual(after);
  });
  it('costs in a year what the debts did, to the cent', () => {
    const { s } = fresh(), year = E.debtsToReplace(s).reduce((a, d) => a + d.amount * d.rate, 0);
    freeze(s);
    expect(owed(s) * s.absenceLoan!.rate).toBeCloseTo(year, 3);
    expect(s.absence!.replaced.reduce((a, d) => a + d.amount, 0)).toBe(owed(s));
  });
  it('carries no interest while the company stands still, and takes in what its lanes and its tax cost beyond its cash', () => {
    const { s } = fresh();
    broke(s);
    idleField(s);
    freeze(s);
    const first = owed(s);
    let paid = 0;
    for (let i = 0; i < 80; i++) {
      week(s);
      paid += E.advancesOf(s).filter((a) => a.why !== 'debts').reduce((a, x) => a + x.amount, 0);
      expect(s.ledger.cash).toBeGreaterThanOrEqual(0);
      expect(owed(s)).toBe(first + paid);
    }
    expect(s.gov!.absence!.interest).toBe(0);
    expect(s.absence!.paid.terminals).toBeGreaterThan(0);
    expect(s.absence!.paid.lanes + s.absence!.paid.terminals + s.absence!.paid.tax).toBe(paid);
    expect(s.ledger.taxesDuePriorYear).toBe(0);
    expect(s.credit!.grade).not.toBe(7);
  });
  it('starts again with the company: interest from the first week, four weeks without a payment, then 96 payments', () => {
    const { s } = fresh();
    freeze(s); week(s, 80); wake(s);
    const rate = s.absenceLoan!.rate, was = owed(s);
    expect(s.absenceLoan).toMatchObject({ graceLeft: K.absenceGraceTicks, ticksLeft: K.absenceLoanTicks });
    week(s);
    expect(owed(s)).toBe(was + Math.round((was * rate) / 48));
    week(s, 3);
    const top = owed(s);
    expect(top).toBeGreaterThan(was);
    week(s);
    expect(owed(s)).toBe(top - Math.round(top / 96));
    week(s, 94);
    expect(owed(s)).toBeGreaterThan(0);
    week(s);
    expect([owed(s), s.absenceLoan]).toEqual([0, undefined]);
    const book = s.gov!.absence!;
    expect(book.repaid).toBe(Object.values(book.lent).reduce((a, n) => a + n, 0) + book.interest);
  });
  it('can be paid back early, from cash only', () => {
    const { s } = fresh();
    freeze(s); week(s, 2); wake(s); week(s);
    expect(E.repayAbsenceLoan(s, NaN)).not.toBeNull();
    expect(E.repayAbsenceLoan(s, 0)).toBe('Nothing to repay');
    const all = owed(s);
    expect(E.repayAbsenceLoan(s, 100_000_00)).toBeNull();
    expect(owed(s)).toBe(all - 100_000_00);
    E.assertSound(s);
    expect(E.repayAbsenceLoan(s, 1e15)).toBeNull();
    expect(s.absenceLoan).toBeUndefined();
    week(s, 2);
    expect(E.repayAbsenceLoan(s, 1)).toBe('Nothing to repay');
    broke(s, 10_00);
  });
  it('counts as debt: in the statements, the room to borrow, the value and the funding screen', () => {
    const { s } = fresh(), room = E.debtRoom(s), fair = E.equityValue(s), tax = -s.ledger.taxLoan, interest = -s.ledger.bondInterest;
    freeze(s);
    expect(E.statementsBetween(s.history[0], { tick: s.tick, ledger: s.ledger, cf: s.cf }).balance.absenceLoan).toBe(owed(s));
    expect(E.debtRoom(s)).toBe(room - tax - interest); // those two never counted against it
    expect(E.equityValue(s)).toBe(fair);
    expect(E.fundingView(s).borrowed.find((b) => b.kind === 'absenceLoan')).toMatchObject({ owed: owed(s), rate: s.absenceLoan!.rate });
  });
  it('goes with the company when it is closed: what it does not cover is written off on the record', () => {
    const { s } = fresh();
    broke(s);
    freeze(s); week(s, 2); wake(s);
    expect(E.resetCompany(s)).toBeNull();
    E.assertSound(s);
    expect(s.gov!.absence!.writtenOff).toBeGreaterThan(0);
    expect([s.absence, s.absenceLoan, s.rests]).toEqual([undefined, undefined, undefined]);
    week(s, 5);
  });
});

describe('what was held of others', () => {
  it('is sold to the government at what the same sale brings in the market', () => {
    const { s, ben } = fresh(), p = s.personal.portfolio!, own = E.listingOf(s)!.held.founder;
    const keys = Object.keys(p.shares), bond = Number(Object.keys(p.bonds)[0]);
    freeze(s);
    const twin = copy(s), get = keys.map((k) => E.shareTradeQuote(twin, k, p.shares[k].n, 'sell').cash), value = E.bondTradeQuote(twin, bond, p.bonds[bond].face, 'sell').cash, purse = s.personal.cash;
    E.sellHoldingsOfFrozen(s);
    E.assertSound(s);
    const sold = s.absence!.sold!;
    expect(sold.personal.filter((x) => x.kind === 'share').map((x) => x.proceeds).sort()).toEqual([...get].sort());
    expect(sold.personal.find((x) => x.kind === 'bond')!.proceeds).toBe(value);
    expect(s.personal.cash - purse).toBe(sold.personal.reduce((a, x) => a + x.proceeds, 0));
    expect([p.shares, p.bonds]).toEqual([{}, {}]);
    expect(E.listingOf(s)!.held.founder).toBe(own);
    expect(E.listingOf(s, E.keyOf(ben))!.held.gov).toBe(5_000_000);
  });
  it('gives no more for a large holding than its own weight leaves of the price', () => {
    const { s, ben } = fresh(), x = E.listingOf(s, E.keyOf(ben))!, big = Math.floor(x.shares * 0.4), fair = E.fairValue(ben);
    const p = E.portfolioOf(s), more = big - p.shares[x.key].n;
    x.held.founder -= more; x.held.personal += more; p.shares[x.key].n = big;
    freeze(s); E.sellHoldingsOfFrozen(s);
    E.assertSound(s);
    const got = s.absence!.sold!.personal.find((y) => y.companyId === x.key && y.kind === 'share')!;
    expect(got.units).toBe(big);
    expect(got.proceeds).toBeLessThan((big / x.shares) * fair * (1 - 0.1 + 0.001) * (1 - F.shareHalfSpread));
  });
  it('leaves the company\'s bonds with the government too, and its cash in the company; with the switch off they stay', () => {
    for (const on of [true, false]) {
      const { s, ben } = fresh(), id = Number(Object.keys(ben.bondsOwned!)[0]), was = K.freezeSellsCompanyHoldings;
      (K as { freezeSellsCompanyHoldings: boolean }).freezeSellsCompanyHoldings = on;
      try {
        ben.bondOrder = { minCouponBp: 0, worstGrade: 5, minFace: 0, maxFace: 1e9, maxTerm: 240, limit: 1e9, perIssuer: 1e9, spent: 0 };
        freeze(s, ben);
        const cash = ben.ledger.cash;
        week(s, 30);
        expect(!!ben.bondsOwned?.[id]).toBe(!on);
        expect(!!ben.bondOrder).toBe(!on);
        expect(ben.absence!.sold!.company.map((x) => x.companyId)).toEqual(on ? ['c1'] : []);
        expect(ben.ledger.cash).toBeGreaterThan(cash);
      } finally { (K as { freezeSellsCompanyHoldings: boolean }).freezeSellsCompanyHoldings = was; }
    }
  });
  it('reaches the investors over twenty weeks, at the price anybody gets, and bonds wait for their end', () => {
    const { s, ben } = fresh(), key = E.keyOf(ben);
    freeze(s); week(s);
    const held = (): number => E.listingOf(s, key)!.held.gov ?? 0;
    expect(held()).toBe(5_000_000 - 250_000);
    week(s, 19);
    expect(held()).toBe(0);
    expect(s.gov!.absence!.shares).toEqual({});
    const bond = Object.values(s.gov!.absence!.bonds);
    expect(bond.map((b) => b.face)).toEqual([100_000_00]);
    expect(s.gov!.absence!.income).toBeGreaterThan(0);
    // Dividends go to the government for its part, and nobody can buy from it.
    wake(s);
    expect(s.personal.portfolio!.shares).toEqual({});
  });
  it('gives nobody control, and no vote or offer counts the government', () => {
    const { s, ben } = fresh(), x = E.listingOf(s, E.keyOf(ben))!, half = Math.floor(x.shares * 0.49);
    const p = E.portfolioOf(s), more = half - p.shares[x.key].n;
    x.held.founder -= more; x.held.personal += more; p.shares[x.key].n = half;
    freeze(s); E.sellHoldingsOfFrozen(s);
    E.joinWorld(s, { name: 'Cleo' });
    const cleo = byName(s, 'Cleo');
    cleo.personal.cash = 1e13;
    // Only what the investors hold is for sale, whoever asks, and half of ALL shares is still what it takes.
    expect(E.shareTradeQuote(cleo, x.key, x.held.pool + 1, 'buy').error).toMatch(/Investors do not hold/);
    expect(E.tenderedAt(x, 0.5)).toEqual({ pool: x.held.pool, holder: x.held.personal });
    for (let i = 0; i < 25; i++) {
      const room = Math.min(x.held.pool, E.roomThisWeek(cleo, x)), q = E.shareTradeQuote(cleo, x.key, room, 'buy');
      if (room > 0 && !q.error && !q.takeover) {
        expect(q.cash).toBeGreaterThanOrEqual(Math.floor((E.fairValue(ben) / x.shares) * room * (1 + x.pressure) * 1.01)); // never under the market
        expect(E.buyShares(cleo, x.key, room)).toBeNull();
      }
      week(s);
    }
    expect(s.capital!.takeovers ?? []).toEqual([]);
  });
});

describe('standing still', () => {
  it('keeps lanes and airfields at work for the others, as if the player were there', () => {
    const { s } = fresh(), twin = copy(s);
    for (const f of twin.facilities) f.paused = true;
    for (const f of s.facilities) f.paused = true;
    freeze(s);
    week(s); week(twin);
    for (const k of ['lanes', 'terminals', 'cityTerminals', 'public'] as const) expect(s.haul!.last![k], k).toBe(twin.haul!.last![k]);
    // From then on the two worlds drift apart a little: a founder's shares are sold, and nobody draws its land, people and prices. The room never does, and nor do fees by much.
    const own = (w: GameState): number => [...Object.values(w.laneFees ?? {}), ...E.terminalsOf(w).map((t) => t.last?.fee ?? 0)].reduce((a, x) => a + x, 0), room = (w: GameState): number[] => [...E.lanesOf(w).map((l) => l.level), ...E.terminalsOf(w).map(E.roomOfTerminal)];
    const paid = (w: GameState): number => w.haul!.last!.lanes + w.haul!.last!.terminals, sums = [0, 0];
    for (let i = 0; i < 79; i++) {
      week(s); week(twin);
      expect(room(s)).toEqual(room(twin));
      expect(Math.abs(paid(s) / paid(twin) - 1)).toBeLessThan(0.01);
      sums[0] += own(s); sums[1] += own(twin);
    }
    expect(Math.abs(sums[0] / sums[1] - 1)).toBeLessThan(0.001);
    expect(E.lanesOf(s).length + E.terminalsOf(s).length).toBe(3);
    expect(E.terminalsOf(s).every((t) => (t.last?.wages ?? 0) > 0)).toBe(true);
  });
  it('wears, decays, sells and closes nothing, however long it lasts and however bad it stood', () => {
    const { s } = fresh(), l = s.ledger;
    broke(s);
    E.post(l, { overdraft: -50_000_000_00, paidIn: 50_000_000_00 }, s.cf, 'financing');
    s.credit = { ...s.credit!, grade: 7, overdraftWeeks: 20, defaultWeeks: F.windUpWeeks - 1 };
    const was = { facilities: structuredClone(s.facilities), policy: structuredClone(s.policy), skills: structuredClone(s.founder!.skills), plots: structuredClone(s.plots), resets: s.founder!.resets.length };
    freeze(s);
    week(s, 200);
    expect({ facilities: s.facilities, policy: s.policy, skills: s.founder!.skills, resets: s.founder!.resets.length }).toEqual({ facilities: was.facilities, policy: was.policy, skills: was.skills, resets: was.resets });
    expect(l.overdraft).toBe(0);
    expect(s.frozen).toBe(true);
  });
  it('does not change the rating by itself', () => {
    const { s } = fresh();
    const before = E.working(s, 48), score = E.scoreOf(s), young = E.weeksOnBooks(s);
    freeze(s); week(s, 80);
    const grade = s.credit!.grade, now = E.working(s, 48);
    expect(now.income).toEqual(before.income);
    expect(now.toTick - now.fromTick).toBe(before.toTick - before.fromTick);
    expect(E.weeksOnBooks(s)).toBe(young);
    expect(E.scoreOf(s).inputs.coverage).toBe(score.inputs.coverage);
    expect(E.scoreOf(s).score).toBeCloseTo(score.score, 0);
    expect(grade).toBe(start.credit!.grade);
    wake(s);
    expect(E.working(s, 48).income).toEqual(before.income);
    E.rerate(s, s.tick);
    const stayed = copy(start);
    E.rerate(stayed, stayed.tick);
    expect(s.credit!.grade).toBeLessThanOrEqual(stayed.credit!.grade);
  });
  it('counts a year of work, not of the calendar, across two absences', () => {
    const { s } = fresh();
    freeze(s); week(s, 10); wake(s); week(s, 20); freeze(s); week(s, 30); wake(s); week(s, 8);
    const t = E.working(s, 48);
    expect(t.toTick - t.fromTick).toBeGreaterThanOrEqual(48);
    expect(t.toTick - t.fromTick).toBeLessThan(54);
    expect(E.restWeeks(s)).toBe(40);
    expect(E.weeksOnBooks(s)).toBe(s.tick - 40);
  });
  it('lets wages follow the jobs of a company that is back over four weeks, and its people work from the first', () => {
    const { s, ben } = fresh(), f = ben.facilities[0];
    expect(E.backShare(ben)).toBe(1);
    freeze(s, ben); week(s, 3); wake(s, ben);
    expect([0, 1, 2, 3, 4].map(() => { const x = E.backShare(ben); week(s); return x; })).toEqual([0.25, 0.5, 0.75, 1, 1]);
    // With a crew that the city feels.
    const now = E.cloneWorld(s), ben2 = byName(now, 'Ben'), at = f.city ?? 0, shop = ben2.facilities.find((x) => x.recipe === 'F18')!;
    shop.count = 300;
    shop.machines &&= [{ ...(shop.machines[0] ?? { n: 1, q: 50 }), n: 3000 } as never];
    const seen = [0, 1, 2, 3, 10].map((n) => { ben2.rests!.at(-1)!.to = ben2.tick - n; E.refreshEconomy(now, false); return { wage: now.econ![at].wage.reduce((a, x) => a + x, 0), jobs: now.econ![at].companyJobs.join() }; });
    expect(seen.map((x) => x.jobs)).toEqual(Array(5).fill(seen[0].jobs));
    for (const n of [1, 2, 3]) expect(seen[n].wage).toBeGreaterThan(seen[n - 1].wage);
    expect(seen[4].wage).toBe(seen[3].wage);
  });
  it('leaves its land out of the realm\'s until it goes on', () => {
    const { s, ben } = fresh(), id = ben.facilities[0].land!.district, city = ben.facilities[0].city ?? 0, used = (): number => E.districtOf(s, city, id)!.used;
    const was = used(), his = E.ownUnits(ben, city, id);
    expect(his).toBeGreaterThan(0);
    freeze(s, ben);
    expect(used()).toBeCloseTo(was - his, 6);
    const people = E.populationTarget(s);
    wake(s, ben);
    expect(used()).toBeCloseTo(was, 6);
    expect(E.populationTarget(s)).toBeGreaterThan(people);
  });
});

describe('two at once, records and saves', () => {
  it('comes out the same whoever is frozen first, with each holding the other\'s paper', () => {
    const play = (order: string[]): GameState => { const { s } = fresh(); for (const n of order) freeze(s, byName(s, n)); week(s, 30); return s; };
    const a = play(['Ann', 'Ben']), b = play(['Ben', 'Ann']);
    // Only the lists of what was lent and closed keep the order in which it was done, and whether Ben had the last interest of Ann's bond before the absence or in it. The server always goes in the order of the realm.
    for (const s of [a, b]) { s.capital!.closed.sort((x, y) => x.id - y.id); s.gov!.absence!.week!.advances.sort((x, y) => x.amount - y.amount); for (const c of E.humansOf(s)) delete c.rests; }
    expect(packed(a)).toBe(packed(b));
    expect(packed(play(['Ann', 'Ben']))).toBe(packed(play(['Ann', 'Ben'])));
    expect(a.capital!.bonds.some((x) => ['c1', E.keyOf(byName(a, 'Ben'))].includes(x.issuer))).toBe(false);
    for (const c of [a, byName(a, 'Ben')]) expect(c.absence!.sold!.personal.every((x) => x.kind === 'share')).toBe(true);
  }, 60_000);
  it('tells the operations report each payment, and the player what happened', () => {
    const { s } = fresh();
    broke(s); idleField(s);
    freeze(s); week(s);
    const events = recordTick(s).events.filter((e) => e.kind === 'advance');
    expect(events).toContainEqual({ kind: 'advance', tick: s.tick, company: 'c1', why: 'debts', amount: s.absence!.replaced.reduce((a, d) => a + d.amount, 0) });
    expect(events.some((e) => e.kind === 'advance' && e.why === 'terminals')).toBe(true);
    const v = meView(s).company as AbsenceView;
    expect(v).toMatchObject({ frozenSinceWeek: s.tick, resumesInWeek: s.tick + 1, govLoan: { balance: owed(s), firstPaymentWeek: s.tick + 5 } });
    expect(v.debtsReplaced.total! + v.paidWhileAway.total!).toBe(owed(s));
    expect(v.holdingsSold.personal.items).toHaveLength(3);
    // The browser app finds all of it under these names.
    expect(readFrozen(v)).toMatchObject({ mode: 'frozen', sinceWeek: s.tick, debts: { total: v.debtsReplaced.total }, paid: { total: v.paidWhileAway.total }, loan: { balance: owed(s), firstWeek: s.tick + 5 }, sold: { personal: { total: v.holdingsSold.personal.total } } });
    expect([Object.keys(v).filter((k) => !['frozen', 'id', 'load', 'name', 'rating', 'rejoining'].includes(k)), Object.keys(v.paidWhileAway), Object.keys(v.govLoan!), Object.keys(v.holdingsSold.personal.items[0]), Object.keys(v.debtsReplaced.items[0])].map((k) => k.sort().join(' '))).toEqual([
      'debtsReplaced findsReleased frozenSinceWeek govLoan holdingsSold paidWhileAway resumesInWeek', 'lanes tax terminals total', 'balance firstPaymentWeek rate weeklyPayment', 'companyId kind name price proceeds units', 'amount kind rate']);
    wake(s);
    const back = s.tick;
    week(s);
    expect(meView(s).company).toMatchObject({ resumesInWeek: back + 1, govLoan: { firstPaymentWeek: back + 5 } });
    week(s);
    expect(Object.keys(meView(s).company).sort()).toEqual(['frozen', 'id', 'load', 'name', 'rating', 'rejoining']);
    week(s, 2);
    const due = owed(s);
    week(s);
    expect(s.tick).toBe(back + 5);
    expect(owed(s)).toBeLessThan(due);
  });
  it('is saved and read back in the middle of it', () => {
    const { s } = fresh();
    freeze(s); week(s, 3);
    const back = copy(s);
    week(s, 5); week(back, 5);
    expect(packed(back)).toBe(packed(s));
  });
  it('brings a company that a save from before had frozen into the same rules', () => {
    const s = E.upgradeSave(JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v8-late.json.gz', import.meta.url))).toString()) as GameState);
    const c = E.humansOf(s).find((x) => x.frozen)!;
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    for (const x of E.companiesOf(s)) expect([x.ledger, ...x.history.map((h) => h.ledger)].every((l) => l.absenceLoan === 0)).toBe(true);
    expect(c.absence).toMatchObject({ since: s.tick, replaced: [] });
    week(s, 45);
    expect(c.absence!.sold).toEqual({ personal: [], company: [] });
    wake(s, c); week(s, 3);
    expect(c.absence).toBeUndefined();
  });
});
