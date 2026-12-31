import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { BBB, F, GRADE_NAMES, gradeFrom, ltvMult, revolverSpread } from '../src/data/finance.ts';
import type { Grade } from '../src/data/finance.ts';
import {
  advance, advanceTick, assertBalanced, blankCompany, borrow, build, companiesOf, creditAssets, creditAvailable, creditLimit, creditView, keyOf, linkRealm,
  marketValue, netPpe, newCreditFile, newGame, newLedger, notchesOf, packState, payTaxes, post, ratingOf, rerate, resetCompany, scoreOf,
} from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

function checkBooks(s: GameState): void {
  for (const c of companiesOf(s)) {
    assertBalanced(c.ledger);
    expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing);
  }
}
const alone = (o: Parameters<typeof newGame>[1] = {}) => newGame(1, { rivals: false, ...o });
const idx = (name: (typeof GRADE_NAMES)[number]) => GRADE_NAMES.indexOf(name) as Grade;

/** A company two years old whose last year earned exactly these figures, in dollars. */
function firm(o: { cash?: number; ppe?: number; revolver?: number; overdraft?: number; taxLoan?: number; bill?: number; grace?: number; profit?: number; costs?: number; interest?: number } = {}): GameState {
  const { cash = 1_000_000, ppe = 5_000_000, revolver = 0, overdraft = 0, taxLoan = 0, bill = 0, grace = 0, profit = 300_000, costs = 2_000_000, interest = 0 } = o;
  const c = blankCompany(newGame(1, { rivals: false }), 'Test Co', 'MANUFACTURING_LOGISTICS');
  c.history = [-48, 0].map((tick) => ({ tick, ledger: newLedger(), cf: { operating: 0, investing: 0, financing: 0 } }));
  c.tick = 48;
  const l = { cash, ppe, revolver: -revolver, overdraft: -overdraft, taxLoan: -taxLoan, taxesDuePriorYear: -bill, wages: costs, interest, revenue: -(costs + profit) };
  const sum = Object.values(l).reduce((a, b) => a + b, 0);
  post(c.ledger, Object.fromEntries(Object.entries({ ...l, paidIn: -sum }).map(([k, v]) => [k, v * 100])));
  c.tax.graceTicksLeft = grace;
  return c;
}

describe('stage A: ratings and borrowing terms', () => {
  it('A1 leaves the limit and the interest of an unrated or BBB company as they were, to the cent', () => {
    expect(revolverSpread(undefined)).toBe(K.revolverSpread);
    expect(revolverSpread(BBB)).toBe(K.revolverSpread);
    expect(ltvMult(BBB)).toBe(1);
    const s = alone();
    expect(build(s, 'F18')).toBeNull();
    advance(s, 6);
    expect(borrow(s, Math.floor(creditAvailable(s) / 2))).toBeNull();
    const old = Math.max(0, Math.round(K.ltvPpe * s.facilities.reduce((a, f) => a + marketValue(s, f).total, 0) + K.ltvInventory * s.ledger.inventory));
    expect(s.credit!.grade).toBe(BBB);
    expect(creditLimit(s)).toBe(old);
    s.credit = undefined;
    expect(creditLimit(s)).toBe(old);
    const before = s.ledger.interest, drawn = -s.ledger.revolver;
    expect(drawn).toBeGreaterThan(1000_00);
    advanceTick(s);
    expect(s.ledger.interest - before).toBe(Math.round((drawn * (K.baseRate + K.revolverSpread)) / K.ticksPerYear));
    const r = newGame(1).rivals![0];
    expect(creditLimit(r)).toBe(Math.round(K.ltvPpe * netPpe(r) + K.ltvInventory * r.ledger.inventory));
  });

  it('A1b charges and lends by the rating', () => {
    const s = alone();
    build(s, 'F18');
    advance(s, 6);
    expect(borrow(s, Math.floor(creditAvailable(s) / 2))).toBeNull();
    const base = creditLimit(s);
    s.credit!.grade = idx('BB');
    expect(creditLimit(s) / base).toBeCloseTo(0.85, 5);
    const before = s.ledger.interest, drawn = -s.ledger.revolver;
    expect(drawn).toBeGreaterThan(1000_00);
    advanceTick(s);
    expect(s.ledger.interest - before).toBe(Math.round((drawn * (K.baseRate + 0.0425)) / K.ticksPerYear));
    checkBooks(s);
  });

  it('A2 makes every step down dearer and tighter, and keeps the debt cap clear of the credit line', () => {
    expect(F.grades.length).toBe(GRADE_NAMES.length);
    F.grades.forEach((g, i) => {
      expect(g.debtCap).toBeGreaterThanOrEqual(g.ltvMult * K.ltvPpe);
      if (!i) return;
      const up = F.grades[i - 1];
      expect(g.revolverBp).toBeGreaterThan(up.revolverBp);
      expect(g.bondBp).toBeGreaterThan(up.bondBp);
      expect(g.returnBp).toBeGreaterThan(up.returnBp);
      expect(g.ltvMult).toBeLessThan(up.ltvMult);
      expect(g.debtCap).toBeLessThan(up.debtCap);
      expect(g.appetite).toBeLessThan(up.appetite);
    });
    expect([100, 90, 89, 50, 49, 0].map((x) => GRADE_NAMES[gradeFrom(x)])).toEqual(['AAA', 'AAA', 'AA', 'BBB', 'BB', 'CCC']);
  });

  it('A3 keeps a clean new company at a provisional BBB for two years, and a small one at BBB at best', () => {
    const s = alone();
    for (let i = 0; i < F.provisionalWeeks - 1; i++) { advanceTick(s); expect(s.credit).toMatchObject({ grade: BBB, provisional: true }); }
    advanceTick(s);
    expect(s.credit!.provisional).toBe(false);
    const small = firm({ cash: 400_000, ppe: 500_000, profit: 300_000 });
    expect(scoreOf(small).score).toBeGreaterThan(90);
    for (let t = 48; t < 72; t += 4) rerate(small, t);
    expect(small.credit!.grade).toBe(BBB);
    const big = firm({ cash: 5_000_000, ppe: 20_000_000, profit: 5_000_000 });
    const seen = [48, 52, 56, 60].map((t) => { rerate(big, t); return GRADE_NAMES[big.credit!.grade]; });
    expect(seen).toEqual(['A', 'AA', 'AAA', 'AAA']);
  });

  it('A4 marks an unpaid tax bill down as the grace weeks run out, and climbs one grade a month once it is paid', () => {
    const s = firm({ cash: 800_000, ppe: 1_500_000, profit: 400_000, bill: 100_000, grace: 12 });
    const at = (tick: number, grace: number) => { s.tax.graceTicksLeft = grace; rerate(s, tick); return s.credit!; };
    s.credit = { ...newCreditFile(0), grade: idx('A') };
    expect(at(48, 12)).toMatchObject({ grade: idx('A'), notches: { taxDue: 0 } });
    expect(at(52, 8)).toMatchObject({ grade: idx('BBB'), notches: { taxDue: 1 } });
    expect(at(56, 4)).toMatchObject({ grade: idx('BB'), notches: { taxDue: 2 } });
    // The bill becomes a loan.
    post(s.ledger, { taxesDuePriorYear: 100_000_00, taxLoan: -100_000_00 });
    expect(at(60, 0).grade).toBeGreaterThanOrEqual(idx('BB'));
    expect(s.credit!.notches).toMatchObject({ taxDue: 0, taxLoan: 2 });
    // A larger loan costs more.
    expect(notchesOf(firm({ taxLoan: 500_000 })).taxLoan).toBe(3);
    expect(notchesOf(firm({ taxLoan: 1_500_000 })).taxLoan).toBe(4);
    post(s.ledger, { taxLoan: 100_000_00, cash: -100_000_00 });
    expect([64, 68, 72].map((t) => GRADE_NAMES[at(t, 0).grade])).toEqual(['BBB', 'A', 'A']);
    // A bill that cash and credit cannot cover counts at once.
    expect(notchesOf(firm({ cash: 10_000, ppe: 100_000, bill: 200_000, grace: 12 })).taxDue).toBe(1);
  });

  it('A4b shows tax owed as a growing line, warns the player of the cut, and lets go once it is paid', () => {
    const s = alone();
    build(s, 'F18');
    advance(s, 48);
    const owed = s.credit!.history.filter((h) => h.tick >= 8 && h.tick <= 48).map((h) => h.taxOwed);
    for (let i = 1; i < owed.length; i++) expect(owed[i]).toBeGreaterThan(owed[i - 1]);
    // A bill this small costs nothing yet; one worth a twentieth of the company does.
    const small = JSON.parse(JSON.stringify(s)) as GameState;
    expect(-small.ledger.taxesDuePriorYear).toBeLessThan(F.notches.taxDueFromShare * creditAssets(small));
    advance(small, 4);
    expect(small.credit!.notches.taxDue).toBe(0);
    const more = Math.round(creditAssets(s) * 0.05);
    post(s.ledger, { incomeTax: more, taxesDuePriorYear: -more });
    const before = s.credit!.grade;
    advance(s, 4);
    expect(s.credit!.notches.taxDue).toBeGreaterThan(0);
    expect(s.credit!.grade).toBeGreaterThan(before);
    expect(s.exceptions.some((e) => e.role === 'CFO' && e.level === 'bad' && /Credit rating cut/.test(e.text) && /tax bill/.test(e.note))).toBe(true);
    const view = creditView(s);
    expect(view.taxOwed.total).toBe(view.taxOwed.accrued + view.taxOwed.bill + view.taxOwed.loan);
    expect(view.taxOwed.bill).toBe(-s.ledger.taxesDuePriorYear);
    expect(view.notches.map((n) => n.id)).toContain('taxDue');
    expect(view.limit).toBe(creditLimit(s));
    expect(payTaxes(s)).toBeNull();
    advance(s, 4);
    expect(s.credit!.grade).toBe(before);
    expect(s.exceptions.some((e) => /Credit rating raised/.test(e.text))).toBe(true);
    checkBooks(s);
  });

  it('A5 never raises the score for more debt, less profit or less cash, and cuts the grade for an overdraft', () => {
    const falls = (list: GameState[]) => { const x = list.map((c) => scoreOf(c).score); for (let i = 1; i < x.length; i++) expect(x[i]).toBeLessThanOrEqual(x[i - 1]); expect(x[x.length - 1]).toBeLessThan(x[0]); };
    falls([0, 1, 2, 3, 4, 6].map((m) => firm({ revolver: m * 1e6, interest: m * 70_000 })));
    falls([2e6, 1e6, 3e5, 1e5, 0, -1e5, -1e6].map((profit) => firm({ profit, revolver: 1e6, interest: 70_000 })));
    falls([1e6, 6e5, 3e5, 1e5, 0].map((cash) => firm({ cash, ppe: 100_000, profit: 0 })));
    const ok = firm(), small = firm({ overdraft: 100_000 }), large = firm({ overdraft: 1_000_000 });
    for (const c of [ok, small, large]) for (const t of [48, 52]) rerate(c, t);
    expect(small.credit!.notches.overdraft).toBe(1);
    expect(large.credit!.notches.overdraft).toBe(2);
    expect(small.credit!.grade).toBeGreaterThan(ok.credit!.grade);
    expect(large.credit!.grade).toBeGreaterThan(small.credit!.grade);
    // An empty or stripped company still gets a number.
    for (const c of [firm({ cash: 0, ppe: 0, costs: 0, profit: 0 }), firm({ cash: 0, ppe: 0, revolver: 1000 })]) { rerate(c, 48); expect(Number.isFinite(c.credit!.score)).toBe(true); }
  });

  it('A6 rates every rival monthly, and their yearly tax bill never costs them a grade', () => {
    const s = newGame(1);
    let billed = 0;
    for (let t = 1; t <= 108; t++) {
      advanceTick(s);
      if (t === 48) billed = s.rivals!.filter((r) => r.ledger.taxesDuePriorYear < 0).length;
      if (t % 4) continue;
      for (const r of s.rivals!) {
        expect(r.credit!.history.at(-1)!.tick).toBe(t);
        expect(r.credit!.notches, keyOf(r)).toMatchObject({ taxDue: 0, taxLoan: 0 });
      }
    }
    expect(billed).toBeGreaterThan(0);
    for (const r of s.rivals!) expect(ratingOf(s, keyOf(r))).toMatchObject({ grade: r.credit!.grade, provisional: false });
    expect(ratingOf(s)).toMatchObject({ key: 'you' });
    expect(ratingOf(s, 'nobody')).toBeNull();
    checkBooks(s);
  });

  it('starts a company fresh after a reset, whatever the old one was rated', () => {
    const s = alone();
    advance(s, 28);
    s.credit!.grade = idx('CCC');
    expect(resetCompany(s)).toBeNull();
    expect(creditView(s)).toMatchObject({ grade: BBB, provisional: true, limit: creditLimit(s) });
    advance(s, 4);
    expect(s.credit).toMatchObject({ grade: BBB, provisional: true });
  });

  it('heals old saves, and a saved and reloaded realm plays on the same', () => {
    const a = newGame(3);
    advance(a, 26);
    const b = JSON.parse(JSON.stringify(packState(a))) as GameState;
    linkRealm(b);
    advance(a, 6); advance(b, 6);
    expect(JSON.stringify(packState(b))).toBe(JSON.stringify(packState(a)));
    for (const c of companiesOf(b)) delete c.credit;
    linkRealm(b);
    for (const c of companiesOf(b)) expect(c.credit!.grade).toBe(BBB);
    advance(b, 4);
    checkBooks(b);
  });

  it('reads the company without changing it', () => {
    const s = newGame(1);
    build(s, 'F18');
    advance(s, 9);
    const before = JSON.stringify(s);
    creditView(s); scoreOf(s); notchesOf(s); ratingOf(s); creditAssets(s);
    expect(JSON.stringify(s)).toBe(before);
  });
});
