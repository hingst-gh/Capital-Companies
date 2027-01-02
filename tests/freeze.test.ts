/** A company whose player is away: one government loan for its debts, its holdings sold, lanes that work on, and the way back (`src/engine/freeze.ts`, `absence.ts`). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { normalMachines } from '../src/engine/company.ts';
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
/** Changes a rule for one test. */
const RULES = { freezeKeepsCompanyWeeks: K.freezeKeepsCompanyWeeks, freezeKeepsPersonal: K.freezeKeepsPersonal, freezeInjectionPaysEntryTax: K.freezeInjectionPaysEntryTax };
const rules = (r: Partial<typeof RULES>): void => { Object.assign(K, r); };
// Ann and her company are rich enough to pay all of its debts. Most tests here are about what the government does, so there their own cash stays out of it.
beforeEach(() => rules({ freezeKeepsPersonal: 1e15, freezeKeepsCompanyWeeks: 1e9 }));
afterEach(() => rules(RULES));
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
  it('starts again with the company: interest from the first week, four weeks without a payment, then the interest and a part of the profit', () => {
    const { s } = fresh();
    freeze(s); week(s, 80); wake(s);
    const rate = s.absenceLoan!.rate, was = owed(s);
    expect(s.absenceLoan).toEqual({ rate, graceLeft: K.absenceGraceTicks });
    week(s);
    expect(owed(s)).toBe(was + Math.round((was * rate) / 48));
    week(s, 3);
    for (let i = 0; i < 12; i++) {
      const top = owed(s), repaid = s.gov!.absence!.repaid, back = E.absencePrincipal(s, top);
      week(s);
      expect(top - owed(s)).toBe(back);
      expect(s.gov!.absence!.repaid - repaid).toBe(back + Math.round((top * rate) / 48));
    }
    const book = s.gov!.absence!;
    expect(owed(s)).toBe(book.lent.debts + book.lent.lanes + book.lent.terminals + book.lent.tax + book.interest - book.repaid);
  });
  it('asks for a quarter of last month\'s profit, for nothing without one, and never counts weeks it stood still', () => {
    const { s } = fresh();
    const earn = (c: GameState, weekly: number, n = 4): void => { for (let i = 0; i < n; i++) { E.post(c.ledger, { cash: weekly, revenue: -weekly }, c.cf, 'operating'); week(c); } };
    const month = (c: GameState): number => { const [a, b] = c.history.slice(-2), i = E.statementsBetween(a, b).income; return (i.ebit - i.disposal - i.interest) / (b.tick - a.tick); };
    while (s.tick % 4) week(s);
    earn(s, 90_000_00);
    expect(month(s)).toBeGreaterThan(0);
    const back = Math.round(month(s) * K.absenceLoanProfitShare);
    expect(E.absencePrincipal(s, 1e12)).toBe(back);
    expect(E.absencePrincipal(s, 5_00)).toBe(5_00);
    week(s); freeze(s); week(s, 21);
    expect(E.absencePrincipal(s, 1e12)).toBe(back);
    wake(s); week(s);
    expect(E.absencePrincipal(s, 1e12)).toBe(back);
    while (s.tick % 4) week(s);
    E.post(s.ledger, { cash: -900_000_00, sga: 900_000_00 }, s.cf, 'operating'); week(s, 4);
    expect(month(s)).toBeLessThan(0);
    expect(E.absencePrincipal(s, 1e12)).toBe(0);
  });
  it('goes the way of any other debt when it cannot be paid: the credit line, the overdraft, default and the end of the company', () => {
    const { s } = fresh();
    freeze(s); week(s, 2); wake(s);
    E.post(s.ledger, { cash: 400_000_000_00, absenceLoan: -400_000_000_00 }, s.cf, 'financing'); s.gov!.absence!.lent.debts += 400_000_000_00;
    broke(s);
    let worst = 0;
    for (let i = 0; i < 60 && !s.founder!.resets.length; i++) { week(s); worst = Math.max(worst, s.credit?.grade ?? 0); }
    expect(worst).toBe(7);
    expect(s.founder!.resets.at(-1)).toMatchObject({ forced: true });
    expect(s.gov!.absence!.writtenOff).toBeGreaterThan(0);
    expect(s.absenceLoan).toBeUndefined();
  });
  it('tells the first payment, to the cent from the last month close before it, and what paying early saves in a year', () => {
    const { s } = fresh(), told = (): number => (meView(s).company as AbsenceView).govLoan!.weeklyPayment!;
    while (s.tick % 4 !== 3) week(s);
    freeze(s); week(s, 4);
    const first = told();
    expect(first).toBe(E.loanAhead(owed(s), { rate: s.absenceLoan!.rate, graceLeft: 4 }, E.absencePrincipal(s, owed(s))).first);
    wake(s); week(s);
    expect(s.tick % 4).toBe(0);
    const now = told();
    expect(E.fundingView(s).borrowed.find((b) => b.kind === 'absenceLoan')).toMatchObject({ next: { amount: now, weeks: 4 }, weeksLeft: null });
    week(s, 3);
    expect(owed(s)).toBeGreaterThan(0);
    const repaid = s.gov!.absence!.repaid;
    expect(E.loanAhead(owed(s), s.absenceLoan!, E.absencePrincipal(s, owed(s))).first).toBe(now);
    week(s);
    expect(s.gov!.absence!.repaid - repaid).toBe(now);
    const twin = copy(s), p = E.debtMovePreview(s, 'repayAbsenceLoan', 400_000_00), part = E.absencePrincipal(s, owed(s));
    expect(p).toMatchObject({ accepted: 400_000_00, owedAfter: owed(s) - 400_000_00, refusal: null });
    expect(E.debtMovePreview(s, 'repayAbsenceLoan', 1e13)).toMatchObject({ accepted: owed(s), owedAfter: 0 });
    expect(E.debtMovePreview(s, 'repayAbsenceLoan', 0)).toMatchObject({ accepted: 0, interestSaved: 0 });
    expect(E.debtMovePreview(s, 'repay', 100_00).interestSaved).toBeNull();
    expect(E.repayAbsenceLoan(twin, 400_000_00)).toBeNull();
    expect(p.interestSaved).toBe(E.loanAhead(owed(s), s.absenceLoan!, part).interest - E.loanAhead(owed(twin), twin.absenceLoan!, part).interest);
    expect(p.interestSaved! / (400_000_00 * s.absenceLoan!.rate)).toBeCloseTo(1, 1);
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
    const { s } = fresh();
    s.credit!.notches = { overdraft: 0, taxDue: 0, taxLoan: 0 }; // at the same grade before and after
    const room = E.debtRoom(s), fair = E.equityValue(s), tax = -s.ledger.taxLoan, interest = -s.ledger.bondInterest;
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

describe('the founder\'s own cash', () => {
  beforeEach(() => rules({ ...RULES, freezeKeepsCompanyWeeks: 1e9 })); // the company's own cash has its tests below
  const KEEP = RULES.freezeKeepsPersonal, book = (s: GameState) => s.gov!.absence!;
  /** Freezes Ann with so much cash of her own, up to the start of the first frozen week. */
  const leave = (s: GameState, cash: number): number => { s.personal.cash = cash; freeze(s); E.sellHoldingsOfFrozen(s); E.assertSound(s); return cash + s.absence!.sold!.personal.reduce((a, x) => a + x.proceeds, 0); };
  it('pays the debts before the government lends anything, for no shares and nothing owed back', () => {
    const { s } = fresh(), l = s.ledger, debts = E.debtOf(s), was = { cash: l.cash, paidIn: l.paidIn, invested: s.personal.invested, putIn: s.founder!.run.putIn!, listing: structuredClone(E.listingOf(s)!) };
    s.founder!.run.freeIn = 1e13;
    const had = leave(s, 50_000_000_00);
    expect([owed(s), s.absenceLoan, 0 + E.debtOf(s)]).toEqual([0, undefined, 0]);
    expect(s.absence!.personal).toEqual({ toDebts: debts, entryTax: 0 });
    expect(s.personal.cash).toBe(had - debts);
    expect([l.cash, l.paidIn, s.personal.invested, s.founder!.run.putIn]).toEqual([was.cash, was.paidIn - debts, was.invested + debts, was.putIn]);
    expect([E.listingOf(s)!.shares, E.listingOf(s)!.held]).toEqual([was.listing.shares, was.listing.held]);
    expect([book(s).lent.debts, book(s).repaid, book(s).week.advances]).toEqual([0, 0, []]);
  });
  it('counts what its holdings brought, pays the highest rate first, and leaves the rest to the loan at the rates of the rest', () => {
    const { s } = fresh(), debts = E.debtOf(s);
    s.founder!.run.freeIn = 1e13;
    const had = leave(s, KEEP + 400_000_00), paid = had - KEEP, a = s.absence!;
    expect(had).toBeGreaterThan(KEEP + 500_000_00); // the credit line and the takeover loan, and a part of the tax loan
    expect([a.personal!.toDebts, s.personal.cash, owed(s)]).toEqual([paid, KEEP, debts - paid]);
    const [line, takeover, tax, bond, interest] = a.replaced, left = line.amount + takeover.amount + tax.amount - paid;
    expect([line.kind, takeover.kind, tax.kind, bond.kind, interest.kind]).toEqual(['creditLine', 'takeoverLoan', 'taxLoan', 'bond', 'bondInterest']);
    expect(left).toBeGreaterThan(0);
    expect(s.absenceLoan!.rate).toBeCloseTo((left * tax.rate + bond.amount * bond.rate) / (debts - paid), 12);
    expect(book(s).week.advances).toEqual([{ company: 'c1', why: 'debts', amount: debts - paid }]);
  });
  it('is not taxed, and leaves the tax on what the founder puts in later as it was', () => {
    expect(RULES.freezeInjectionPaysEntryTax).toBe(false);
    const { s } = fresh(), run = s.founder!.run;
    run.putIn = 650_000_00; delete run.freeIn; s.founder!.skills = { workforce: 10, footprint: 10, vertical: 10 };
    const taxes = [10_000_00, 300_000_00, 2_000_000_00].map((n) => E.entryTax(s, n)), twin = copy(s), putIn = 2_000_000_00;
    expect([taxes[0], taxes[2] > 0]).toEqual([0, true]);
    leave(s, 20_000_000_00);
    expect(s.absence!.personal!.toDebts).toBeGreaterThan(1_000_000_00);
    expect(s.absence!.personal!.entryTax).toBe(0);
    wake(s); week(s); week(twin);
    expect([10_000_00, 300_000_00, 2_000_000_00].map((n) => E.entryTax(s, n))).toEqual(taxes);
    expect('entryTaxPaid' in meView(s).company).toBe(false);
    for (const c of [s, twin]) { const gov = c.gov!.taxesReceived; expect(E.inject(c, putIn)).toBeNull(); expect([c.gov!.taxesReceived - gov, c.founder!.run.putIn, c.founder!.run.entryTaxPaid]).toEqual([taxes[2], 650_000_00 + putIn, taxes[2]]); }
  });
  it('pays the entry tax out of the same cash with the switch on, and with it off none', () => {
    for (const on of [true, false]) for (const cash of [1_500_000_00, 300_000_000_00]) {
      rules({ freezeInjectionPaysEntryTax: on });
      const { s } = fresh(), debts = E.debtOf(s), run = s.founder!.run;
      run.putIn = 5_000_000_00; run.freeIn = 0; s.founder!.skills = { ...byName(s, 'Ben').founder!.skills, workforce: 10, footprint: 10, vertical: 10 };
      s.personal.cash = cash; freeze(s);
      const gov = s.gov!.taxesReceived;
      E.sellHoldingsOfFrozen(s); E.assertSound(s);
      const had = cash + s.absence!.sold!.personal.reduce((a, x) => a + x.proceeds, 0), { toDebts, entryTax } = s.absence!.personal!;
      expect(s.personal.cash).toBe(had - toDebts - entryTax);
      expect(s.personal.cash).toBeGreaterThanOrEqual(KEEP);
      expect(toDebts === debts || s.personal.cash === KEEP).toBe(true);
      expect(toDebts).toBeLessThanOrEqual(debts);
      expect(owed(s)).toBe(debts - toDebts);
      expect(s.gov!.taxesReceived - gov).toBe(entryTax);
      expect([run.putIn, run.entryTaxPaid ?? 0]).toEqual([5_000_000_00 + (on ? toDebts + entryTax : 0), entryTax]);
      expect(entryTax > 0).toBe(on);
    }
  });
  it('is never taken below what is kept for courses, and only once', () => {
    const poor = copy(start); poor.personal.cash = 0;
    expect(E.foundersPart(poor, 1e9)).toEqual({ toDebts: 0, entryTax: 0 });
    poor.personal.cash = KEEP;
    expect(E.foundersPart(poor, 1e9)).toEqual({ toDebts: 0, entryTax: 0 });
    const t = copy(start);
    broke(t); idleField(t);
    leave(t, 50_000_000_00);
    const cash = t.personal.cash;
    week(t, 60);
    expect(t.personal.cash).toBe(cash);
    expect(owed(t)).toBe(t.absence!.paid.terminals + t.absence!.paid.lanes + t.absence!.paid.tax);
    expect(owed(t)).toBeGreaterThan(0);
  });
  it('pays a tax bill that waits, and what is left of the loan for an earlier absence', () => {
    const { s } = fresh();
    s.founder!.run.freeIn = 1e13;
    leave(s, 0);
    week(s, 2); wake(s); week(s);
    const old = owed(s);
    expect(old).toBeGreaterThan(0);
    E.post(s.ledger, { cash: 70_000_00, taxesDuePriorYear: -70_000_00 }, s.cf, 'operating');
    s.personal.cash = KEEP + old + 20_000_00;
    freeze(s);
    expect(s.absence!.replaced).toEqual([{ kind: 'taxBill', amount: 70_000_00, rate: E.taxLoanRate() }]);
    E.sellHoldingsOfFrozen(s); E.assertSound(s);
    expect(owed(s)).toBe(50_000_00);
    expect([s.personal.cash, s.ledger.taxesDuePriorYear]).toEqual([KEEP, 0]);
    // Of the two, the old loan may cost more or less than the tax bill: between them they were paid all but $50,000. The earlier absence may have borrowed for its airfields too.
    const { debts, lanes, terminals, tax } = book(s).lent;
    expect(debts + lanes + terminals + tax + book(s).interest - book(s).repaid).toBe(50_000_00);
  });
  it('comes out the same whoever of two is frozen first', () => {
    const play = (order: string[]): GameState => {
      const { s } = fresh();
      for (const c of E.humansOf(s)) c.personal.cash = KEEP + 200_000_00;
      for (const n of order) freeze(s, byName(s, n));
      week(s, 10);
      s.capital!.closed.sort((x, y) => x.id - y.id); s.gov!.absence!.week.advances.sort((x, y) => x.amount - y.amount); for (const c of E.humansOf(s)) delete c.rests;
      return s;
    };
    const a = play(['Ann', 'Ben']), b = play(['Ben', 'Ann']);
    expect(packed(a)).toBe(packed(b));
    for (const c of E.humansOf(a)) expect([c.personal.cash === KEEP, c.absence!.personal!.toDebts > 200_000_00, owed(c) > 0]).toEqual([true, true, true]);
  }, 60_000);
  it('is told to the player, while frozen and in the first week back', () => {
    rules({ freezeInjectionPaysEntryTax: true });
    const { s } = fresh(), run = s.founder!.run;
    run.putIn = 5_000_000_00; run.freeIn = 0; s.founder!.skills = { ...s.founder!.skills, workforce: 10, footprint: 10, vertical: 10 };
    leave(s, 1_500_000_00);
    week(s);
    const told = (): AbsenceView => meView(s).company as AbsenceView, { toDebts, entryTax } = s.absence!.personal!;
    expect(told()).toMatchObject({ paidFromPersonal: toDebts, entryTaxPaid: entryTax, govLoan: { balance: told().debtsReplaced.total! + told().paidWhileAway.total! - toDebts } });
    wake(s); week(s);
    expect(told()).toMatchObject({ paidFromPersonal: toDebts, entryTaxPaid: entryTax });
    week(s);
    expect(told().paidFromPersonal).toBeUndefined();
  });
  it('asks nothing of a founder whose company a save from before had frozen', () => {
    const s = E.upgradeSave(JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v9-late.json.gz', import.meta.url))).toString()) as GameState), cash = s.personal.cash;
    expect([s.frozen, owed(s)]).toEqual([true, 500_000_00]);
    week(s, 3);
    expect([s.personal.cash, owed(s), s.absence!.personal]).toEqual([cash, 500_000_00, undefined]);
  });
});

describe('the company\'s own cash', () => {
  beforeEach(() => rules(RULES));
  const WEEKS = RULES.freezeKeepsCompanyWeeks, KEEP = RULES.freezeKeepsPersonal, kept = (c: GameState): number => WEEKS * E.weeklyRunningCosts(c);
  /** Freezes Ann with so much cash in the company, and of her own, up to the start of the first frozen week. */
  const leave = (s: GameState, company: number, own = 0): void => { broke(s, company); s.personal.cash = own; freeze(s); E.sellHoldingsOfFrozen(s); E.assertSound(s); };
  /** Without holdings, so that cash is all there is. */
  const plain = (): GameState => { const { s } = fresh(); freeze(s, byName(s, 'Ben')); E.sellHoldingsOfFrozen(s); freeze(s); rules({ freezeKeepsPersonal: 1e15, freezeKeepsCompanyWeeks: 1e9 }); E.sellHoldingsOfFrozen(s); rules(RULES); wake(s); week(s, 2); return s; };
  it('pays all debts when it can, and then neither the founder nor the government pays', () => {
    const { s } = fresh(), debts = E.debtOf(s), paidIn = (): number => s.ledger.paidIn;
    broke(s, 30_000_000_00);
    const was = paidIn(), purse = s.personal.cash;
    freeze(s); E.sellHoldingsOfFrozen(s); E.assertSound(s);
    expect(s.absence!.company).toEqual({ toDebts: debts, kept: kept(s) });
    expect([s.ledger.cash, owed(s), s.absenceLoan, s.absence!.personal, paidIn()]).toEqual([30_000_000_00 - debts, 0, undefined, undefined, was]);
    expect(s.personal.cash).toBe(purse + s.absence!.sold!.personal.reduce((a, x) => a + x.proceeds, 0));
    expect([s.gov!.absence!.lent.debts, s.gov!.absence!.repaid, s.gov!.absence!.week.advances]).toEqual([0, 0, []]);
    expect(E.debtOf(s)).toBeCloseTo(0, 9);
  });
  it('comes before the founder\'s, which comes before the loan, and the dearest debts go first', () => {
    const { s } = fresh(), debts = E.debtOf(s);
    leave(s, kept(s) + 250_000_00, KEEP);
    const a = s.absence!, own = a.sold!.personal.reduce((x, y) => x + y.proceeds, 0), [line, takeover, tax, bond] = a.replaced;
    expect(a.company).toEqual({ toDebts: 250_000_00, kept: kept(s) });
    expect(a.personal!.toDebts).toBe(Math.min(own, debts - 250_000_00));
    expect([s.ledger.cash, s.personal.cash, owed(s)]).toEqual([kept(s), KEEP, debts - 250_000_00 - own]);
    let left = 250_000_00 + own, year = 0;
    for (const d of [line, takeover, tax, bond]) { const part = Math.min(left, d.amount); left -= part; year += (d.amount - part) * d.rate; }
    expect(s.absenceLoan!.rate).toBeCloseTo(year / owed(s), 12);
    expect(s.gov!.absence!.week.advances).toEqual([{ company: 'c1', why: 'debts', amount: owed(s) }]);
  });
  it('never goes below twelve weeks of running costs, nor pays anything when there is less than that', () => {
    for (const cash of [0, 1, 5_000_00]) {
      const { s } = fresh(), debts = E.debtOf(s);
      expect(kept(s)).toBeGreaterThan(5_000_00);
      leave(s, cash);
      expect(s.absence!.company).toEqual({ toDebts: 0, kept: cash });
      expect([s.ledger.cash, owed(s) + (s.absence!.personal?.toDebts ?? 0)]).toEqual([cash, debts]);
    }
  });
  it('counts what the company\'s own bonds brought, and keeps its buildings, land and stock', () => {
    const { s, ben } = fresh(), l = ben.ledger, assets = { ppe: l.ppe, land: l.land, inventory: l.inventory };
    broke(ben, kept(ben)); ben.personal.cash = 0;
    freeze(s, ben); E.sellHoldingsOfFrozen(s); E.assertSound(s);
    const sale = ben.absence!.sold!.company.reduce((a, x) => a + x.proceeds, 0);
    expect(sale).toBeGreaterThan(100_000_00);
    expect(ben.absence!.company).toEqual({ toDebts: sale, kept: kept(ben) });
    expect({ ppe: l.ppe, land: l.land, inventory: l.inventory }).toEqual(assets);
  });
  it('measures a week by what was paid in the last ones, with the goods used, and by the payroll when that is more', () => {
    const { s } = fresh();
    // What left the company's cash in those weeks or its stock, but for interest, tax and the property tax, which is paid later.
    while (s.tick % 4) week(s);
    const at = { ...s.ledger }, flow = s.cf.operating;
    week(s, 4);
    const d = (k: keyof typeof at): number => s.ledger[k] - at[k];
    const taxPaid = d('incomeTax') + d('propertyTax') + d('taxesPayable') + d('taxesDuePriorYear');
    const paid = -d('revenue') - (s.cf.operating - flow) - (d('interest') + d('bondInterest')) - d('bondIncome') - taxPaid;
    expect(paid).toBeGreaterThan(0);
    expect(E.weeklyRunningCosts(s)).toBe(Math.ceil((paid - d('inventory') + d('propertyTax')) / 4));
    for (const f of s.facilities) delete f.machines; // now they have a crew
    const crews = s.facilities.reduce((a, f) => a + E.weeklyWages(f), 0);
    expect(crews).toBeGreaterThan(0);
    E.post(s.ledger, { wages: -9_000_000_00, cash: 9_000_000_00 }); // as if next to nothing had been paid
    expect(E.weeklyRunningCosts(s)).toBe(crews + E.terminalsOf(s).reduce((a, t) => a + E.terminalWages(t), 0));
  });
  it('is the same for a café that buys for many weeks at once, whose targets wait for the return', () => {
    const s = E.newGame(42, { personalCash: 100_000_000_00, injection: 50_000_000_00, spans: 1000 });
    expect(E.build(s, 'F18', 0)).toBeNull();
    const weeks = (n: number, look: () => void = () => {}): void => { for (let i = 0; i < n; i++) { for (const f of s.facilities) if (f.machines) f.machineWant = normalMachines(f.recipe, f.level); week(s); look(); } };
    weeks(40);
    for (const key of Object.keys(s.stockTargets!)) {
      const [store, good] = key.split(':') as [ProductId, ProductId], most = E.mostStock(s, store, good);
      expect(E.setStockTarget(s, store, good, { min: Math.floor(most * 0.05), max: Math.floor(most * 0.5) })).toBeNull();
    }
    weeks(20); // it sells more with more in stock, until its customers have found it
    const costs: number[] = [], stock: number[] = [];
    weeks(16, () => { costs.push(E.weeklyRunningCosts(s)); stock.push(s.ledger.inventory); });
    expect(Math.max(...stock) / Math.min(...stock)).toBeGreaterThan(3);
    expect(Math.max(...costs) / Math.min(...costs)).toBeLessThan(1.1);
    expect(E.setStockAuto(s, true)).toBeNull();
    const was = structuredClone([s.stockTargets, s.stockLog, s.inv]);
    freeze(s); week(s, 60);
    expect([s.stockTargets, s.stockLog, s.inv]).toEqual(was);
    wake(s); week(s);
    expect([s.stockTargets, s.stockLog]).not.toEqual(was.slice(0, 2));
  });
  it('is still there on the return: lanes, airfields and tax are lent for beyond it, and paid from cash above it', () => {
    const { s } = fresh();
    idleField(s);
    leave(s, kept(s));
    const keeps = s.ledger.cash, was = owed(s);
    week(s, 60);
    expect(s.ledger.cash).toBe(keeps);
    expect(s.absence!.paid.terminals).toBeGreaterThan(0);
    expect(owed(s) - was).toBe(s.absence!.paid.lanes + s.absence!.paid.terminals + s.absence!.paid.tax);
    wake(s);
    expect(s.ledger.cash).toBe(keeps);
    // A rich one pays for them, and the tax of the year, itself.
    const rich = fresh().s;
    idleField(rich); leave(rich, 30_000_000_00);
    E.post(rich.ledger, { incomeTax: 300_000_00, taxesPayable: -300_000_00 });
    const cash = rich.ledger.cash;
    week(rich, 60);
    expect([owed(rich), rich.absence!.paid]).toEqual([0, { lanes: 0, terminals: 0, tax: 0 }]);
    expect(cash - rich.ledger.cash).toBeGreaterThan(300_000_00);
    // And one with a part of the tax above what is kept pays that part.
    const part = fresh().s;
    leave(part, kept(part) + E.debtOf(part) + 100_000_00);
    E.post(part.ledger, { incomeTax: 9_000_000_00, taxesPayable: -9_000_000_00 });
    week(part, 60);
    expect(part.ledger.cash).toBeGreaterThanOrEqual(part.absence!.company!.kept);
    expect(part.absence!.paid.tax).toBeGreaterThan(8_000_000_00);
    // Its airfield is paid from the same money, in a week when it costs more than it earns.
    const { tax, lanes, terminals } = part.absence!.spent!;
    expect(tax).toBeGreaterThan(0);
    expect(tax + lanes + terminals).toBeGreaterThan(99_000_00);
    expect(part.absence!.paid.tax).toBeLessThan(9_000_000_00);
  });
  it('pays back what is left of an earlier absence too', () => {
    const s = plain(), old = owed(s);
    expect(old).toBeGreaterThan(0);
    broke(s, 50_000_000_00); s.personal.cash = 0;
    freeze(s); E.sellHoldingsOfFrozen(s); E.assertSound(s);
    expect([owed(s), s.absenceLoan, s.absence!.company!.toDebts]).toEqual([0, undefined, old + s.absence!.replaced.reduce((a, d) => a + d.amount, 0)]);
  });
  it('comes out the same whoever of two is frozen first', () => {
    const play = (order: string[]): GameState => {
      const { s } = fresh();
      for (const c of E.humansOf(s)) { broke(c, kept(c) + 120_000_00); c.personal.cash = KEEP; }
      for (const n of order) freeze(s, byName(s, n));
      week(s, 10);
      s.capital!.closed.sort((x, y) => x.id - y.id); s.gov!.absence!.week.advances.sort((x, y) => x.amount - y.amount); for (const c of E.humansOf(s)) delete c.rests;
      return s;
    };
    const a = play(['Ann', 'Ben']);
    expect(packed(a)).toBe(packed(play(['Ben', 'Ann'])));
    for (const c of E.humansOf(a)) expect(c.absence!.company!.toDebts).toBeGreaterThanOrEqual(120_000_00);
  }, 60_000);
  it('adds up in what the player is told, with an earlier loan and with what its cash paid while away', () => {
    const debt = (c: GameState, n: number): void => E.post(c.ledger, { cash: n, revolver: -n }, c.cf, 'financing');
    for (const [old, fresh, beyond, own] of [[0, 0, 50_000_00, 0], [1, 0, 300_000_00, 0], [1, 0, 0, 0], [1, 200_000_00, 300_000_00, 0], [1, 200_000_00, 300_000_00, KEEP + 90_000_00], [1, 200_000_00, 50_000_000_00, 0], [0, 200_000_00, 120_000_00, KEEP + 10_000_01], [0, 200_000_00, 0, 0]]) {
      const s = plain();
      if (!old) expect(E.repayAbsenceLoan(s, 1e15)).toBeNull();
      if (fresh) debt(s, fresh);
      const owes = old ? owed(s) : 0;
      broke(s, kept(s) + beyond); s.personal.cash = own; idleField(s);
      freeze(s); E.sellHoldingsOfFrozen(s);
      const lent = owed(s), cash = s.ledger.cash;
      let more = 0;
      for (let i = 0; i < 60; i++) {
        const before = s.ledger.cash, { lanes, terminals, tax } = s.absence!.spent;
        week(s);
        const now = s.absence!.spent, spent = now.lanes + now.terminals + now.tax - lanes - terminals - tax;
        more += Math.max(0, s.ledger.cash - before + spent); // a week that brought more than it cost
        if (i % 20 > 0) continue;
        const c = meView(s).company as AbsenceView, away = c.paidWhileAway, say = `${old} ${fresh} ${beyond} ${own} week ${i}`;
        expect([c.earlierLoan, c.debtsReplaced.total], say).toEqual([owes, fresh]);
        expect(c.debtsReplaced.total! + c.earlierLoan!, say).toBe(c.paidFromCompany! + c.paidFromPersonal! + (c.govLoan?.balance ?? 0) - away.total!);
        expect((c.govLoan?.balance ?? 0) - away.total!, say).toBe(lent);
        expect(away.fromCash.total, say).toBe(away.fromCash.lanes! + away.fromCash.terminals! + away.fromCash.tax!);
        expect(cash - away.fromCash.total! + more, say).toBe(s.ledger.cash);
        if (!beyond) expect(away.fromCash.total, say).toBeLessThanOrEqual(more); // its reserve is not touched
      }
      if (!fresh && !old) expect(s.absence!.spent.terminals).toBeGreaterThan(0);
    }
  }, 120_000);
  it('is told to the player, while frozen and in the first week back', () => {
    const { s } = fresh(), told = (): AbsenceView => meView(s).company as AbsenceView;
    leave(s, kept(s) + 250_000_00);
    week(s);
    expect(told()).toMatchObject({ paidFromCompany: 250_000_00, paidFromPersonal: s.absence!.personal!.toDebts, govLoan: { balance: told().debtsReplaced.total! + told().paidWhileAway.total! - 250_000_00 - told().paidFromPersonal! } });
    wake(s); week(s);
    expect(told().paidFromCompany).toBe(250_000_00);
    week(s);
    expect(told().paidFromCompany).toBeUndefined();
  });
  it('asks nothing of a company that a save from before had frozen', () => {
    for (const file of ['v9-late', 'v11-late']) {
      const s = E.upgradeSave(JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/saves/${file}.json.gz`, import.meta.url))).toString()) as GameState), was = owed(s), cash = s.ledger.cash;
      expect([s.frozen, was > 0, cash > 0]).toEqual([true, true, true]);
      week(s, 3);
      expect([owed(s), s.ledger.cash, s.absence!.company, meView(s).company.paidFromCompany]).toEqual([was, cash, { toDebts: 0, kept: 0 }, 0]);
    }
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
      if (room > 0 && !q.error && !q.takeover && !q.stopped) {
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
    const own = (w: GameState): number => [...Object.values(w.laneFees ?? {}), ...E.terminalsOf(w).map((t) => t.last?.fee ?? 0)].reduce((a, x) => a + x, 0), room = (w: GameState): number[] => [...E.lanesOf(w).map((l) => l.level), ...E.terminalsOf(w).map(E.roomOfTerminal)];
    week(s); week(twin);
    // The room is the same and so is the fee of every lane and airfield of the player. What carriers get for all freight is not to the cent: a paused
    // company still has its crews' people to house, who are not there in the frozen world, so homes buy a ten-thousandth less and a few units in
    // 255,000 are not hauled (measured 2027-01-02: 8 units, $29 of $454,000 in lane fees). Until then those units happened to cross no lane.
    for (const k of ['lanes', 'terminals', 'cityTerminals', 'public'] as const) expect(Math.abs(s.haul!.last![k] / twin.haul!.last![k] - 1), k).toBeLessThan(0.0003);
    expect(room(s)).toEqual(room(twin)); expect(own(s)).toBe(own(twin)); expect(own(s)).toBeGreaterThan(0);
    // From then on the two worlds drift apart a little: a founder's shares are sold, and nobody draws its land, people and prices. The room never does, and nor do fees by much.
    const paid = (w: GameState): number => w.haul!.last!.lanes + w.haul!.last!.terminals, sums = [0, 0];
    for (let i = 0; i < 79; i++) {
      week(s); week(twin);
      expect(room(s)).toEqual(room(twin));
      expect(Math.abs(paid(s) / paid(twin) - 1)).toBeLessThan(0.03);
      sums[0] += own(s); sums[1] += own(twin);
    }
    // Measured 2027-01-02: the totals differ by 1.6%. All of it is one season (about weeks 36 to 47) in which the player's airfield carries an eighth less traffic in the frozen world than in its twin, because shippers route differently once the two worlds have drifted; before and after, the weekly fees agree within 0.1%. Fees follow traffic, so nothing is lost.
    expect(Math.abs(sums[0] / sums[1] - 1)).toBeLessThan(0.03);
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
    s.credit!.notches = { overdraft: 0, taxDue: 0, taxLoan: 0 }; // the next test is about these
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
  it('ends what was taken off the rating for debts that the freeze paid, and tax that comes due meanwhile takes nothing off', () => {
    const { s } = fresh(), file = s.credit!;
    E.post(s.ledger, { cash: 4_000_000_00, taxLoan: -4_000_000_00 }, s.cf, 'financing');
    s.taxLoan = { ticksLeft: 48, rate: 0.075 };
    E.rerate(s, s.tick);
    const marked = file.grade, off = file.notches.taxLoan;
    expect(off).toBeGreaterThan(0);
    expect(E.creditView(s).notches.map((n) => n.id)).toContain('taxLoan');
    freeze(s);
    expect([E.creditView(s).notches, file.grade]).toEqual([[], Math.max(file.target!, marked - off)]);
    const grade = file.grade;
    E.post(s.ledger, { incomeTax: 300_000_00, taxesPayable: -300_000_00 });
    broke(s);
    week(s, 48);
    expect(s.absence!.paid.tax).toBeGreaterThan(0);
    wake(s);
    for (let i = 0; i < 5; i++) { expect([E.creditView(s).notches, file.grade <= Math.max(grade, file.target!)]).toEqual([[], true]); week(s); }
    // A company in default stays there until it has put things right.
    const d = copy(start);
    d.credit = { ...d.credit!, grade: 7, notches: { overdraft: 1, taxDue: 0, taxLoan: 2 } };
    freeze(d);
    expect([d.credit.grade, d.credit.notches.taxLoan]).toEqual([7, 0]);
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
    expect(v.govLoan).toMatchObject({ graceWeeks: K.absenceGraceTicks, profitShare: K.absenceLoanProfitShare });
    expect(v.govLoan!.firstPaymentWeek! - v.resumesInWeek!).toBe(v.govLoan!.graceWeeks);
    // The browser app finds all of it under these names.
    expect(readFrozen(v)).toMatchObject({ mode: 'frozen', sinceWeek: s.tick, debts: { total: v.debtsReplaced.total }, paid: { total: v.paidWhileAway.total }, loan: { balance: owed(s), firstWeek: s.tick + 5 }, sold: { personal: { total: v.holdingsSold.personal.total } } });
    expect([Object.keys(v).filter((k) => !['frozen', 'id', 'life', 'load', 'name', 'rating', 'rejoining'].includes(k)), Object.keys(v.paidWhileAway), Object.keys(v.govLoan!), Object.keys(v.holdingsSold.personal.items[0]), Object.keys(v.debtsReplaced.items[0])].map((k) => k.sort().join(' '))).toEqual([
      'debtsReplaced earlierLoan findsReleased frozenSinceWeek govLoan holdingsSold paidFromCompany paidFromPersonal paidWhileAway resumesInWeek', 'fromCash lanes tax terminals total', 'balance firstPaymentWeek graceWeeks profitShare rate weeklyPayment', 'companyId kind name price proceeds units', 'amount kind rate']);
    wake(s);
    const back = s.tick;
    week(s);
    expect(meView(s).company).toMatchObject({ resumesInWeek: back + 1, govLoan: { firstPaymentWeek: back + 5 } });
    week(s);
    expect(Object.keys(meView(s).company).sort()).toEqual(['frozen', 'id', 'life', 'load', 'name', 'rating', 'rejoining']);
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
