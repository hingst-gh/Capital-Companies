import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { BBB, D, F, GRADE_NAMES, gradeFrom, ltvMult, revolverSpread } from '../src/data/finance.ts';
import type { Grade } from '../src/data/finance.ts';
import {
  advance, advanceTick, assertBalanced, assertCapitalConserved, blankCompany, bondBoard, bondQuote, bondTradeQuote, bondsOf, buyBond, callBond, callQuote, debtRoom, ensureCapital,
  founderNetWorth, issueBond, payDividend, poolView, portfolioView, recoveryShare, repay, requiredBp, resetPreview, sellBond, statementsBetween, waterfallOf,
  borrow, build, companiesOf, creditAssets, creditAvailable, creditLimit, creditView, keyOf, linkRealm,
  marketValue, netPpe, newCreditFile, newGame, newLedger, notchesOf, packState, payTaxes, post, ratingOf, rerate, resetCompany, scoreOf,
} from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

function checkBooks(s: GameState): void {
  for (const c of companiesOf(s)) {
    assertBalanced(c.ledger);
    expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing);
  }
  assertCapitalConserved(s);
}
/** All cash in the capital markets: no capital action may change it. Savings paid into the pool come from outside. */
function money(s: GameState): number {
  const pool = s.capital!.pool;
  return companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0) + s.personal.cash + pool.cash + pool.distributed - pool.contributed;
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

/** A founder with money to invest and a sound company large enough to sell bonds. */
const rich = (rivals = false) => newGame(1, { rivals, personalCash: 30_000_000_00, injection: 10_000_000_00 });
const order = (face: number, couponBp: number, mode: 'all' | 'partial' = 'all', termTicks = 240) => ({ face: face * 100, couponBp, mode, termTicks });
/** Runs an action and checks that it moved money without making or losing any. */
function keeps(s: GameState, act: () => string | null): void {
  const before = money(s);
  expect(act()).toBeNull();
  expect(money(s)).toBe(before);
  checkBooks(s);
}
/** The realm with an outside company that has sold one bond, for trading tests. */
function withIssuer(couponBp = 625, face = 2_000_000): { s: GameState; c: GameState; id: number } {
  const s = rich();
  const c = blankCompany(s, 'Issuer Co', 'MANUFACTURING_LOGISTICS');
  post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  ensureCapital(s);
  expect(issueBond(c, order(face, couponBp))).toBeNull();
  return { s, c, id: s.capital!.bonds.at(-1)!.id };
}

describe('stage B: bonds and the investor pool', () => {
  it('B1 prices a bond at the floor coupon at par on issue, for every rating and both terms', () => {
    for (let g = 0; g < 6; g++) for (const term of F.bondTerms) {
      const { s, c } = withIssuer(625, 100_000);
      c.history[0].tick = -100;
      c.credit!.grade = g as Grade;
      const { floorBp } = bondQuote(c, order(100_000, 0, 'all', term));
      expect(floorBp).toBe(Math.ceil(requiredBp(g as Grade, term)));
      expect(issueBond(c, order(100_000, floorBp, 'all', term))).toBeNull();
      const b = bondsOf(s, 'Issuer Co').at(-1)!;
      expect(Math.abs(b.price - 100)).toBeLessThan(0.01);
      expect(Math.abs(b.yieldBp - floorBp)).toBeLessThan(1);
    }
    expect(requiredBp(BBB, 240)).toBeCloseTo(625, 6);
    expect(requiredBp(BBB, 480)).toBeCloseTo(675, 6);
  });

  it('B2 sells more for a higher coupon, a better rating and a larger company', () => {
    const s = rich();
    const at = (o = order(9_000_000, 625)) => bondQuote(s, o);
    const base = at();
    expect(base).toMatchObject({ floorBp: 625, binding: 'demand', taxHit: false });
    expect(base.most).toBe(2_600_000_00);
    expect(at(order(9_000_000, 725)).most).toBe(3_900_000_00);
    // The coupon helps only so far: twice the ordinary demand.
    expect(at(order(9_000_000, 1625)).most).toBe(5_200_000_00);
    let last = Infinity;
    for (let g = 0; g < 6; g++) {
      s.credit!.grade = g as Grade;
      const { most, floorBp } = at(order(9_000_000, 400 + F.grades[g].bondBp + 50));
      expect(floorBp).toBe(400 + F.grades[g].bondBp + 50);
      expect(most).toBeLessThan(last);
      last = most;
    }
    for (const g of [6, 7]) { s.credit!.grade = g as Grade; expect(issueBond(s, order(100_000, 2000))).toMatch(/rated CCC|default/); }
    s.credit!.grade = BBB;
    // Refusals change nothing.
    const before = JSON.stringify(s);
    expect(issueBond(s, order(9_000_000, 625))).toMatch(/would buy \$2,600,000/);
    expect(issueBond(s, order(49_000, 625))).toMatch(/at least \$50,000/);
    expect(issueBond(s, order(100_500, 625))).toMatch(/steps of/);
    expect(issueBond(s, order(100_000, 624))).toMatch(/6\.25%/);
    expect(issueBond(s, order(100_000, 1626))).toMatch(/at most 16\.25%/);
    expect(issueBond(s, order(100_000, 700, 'all', 480))).toMatch(/year of books/);
    expect(issueBond(s, order(100_000, 700, 'all', 100))).toMatch(/five or ten/);
    expect(issueBond(s, order(NaN, 700))).toMatch(/steps of/);
    expect(JSON.stringify(s)).toBe(before);
    keeps(s, () => issueBond(s, order(9_000_000, 625, 'partial')));
    expect(-s.ledger.bonds).toBe(2_600_000_00);
    expect(s.ledger.cash).toBe(10_000_000_00 + 2_600_000_00 - 39_000_00);
    // What is out already counts against the next issue.
    expect(at().most).toBeLessThan(700_000_00);
  });

  it('B2b makes unpaid tax raise the coupon floor and cut what investors buy', () => {
    const s = rich();
    s.history = [{ tick: -48, ledger: newLedger(), cf: { ...s.cf } }];
    const clean = bondQuote(s, order(5_000_000, 700, 'partial'));
    // Last year's bill is locked in: from the first week investors hold half as much.
    post(s.ledger, { incomeTax: 500_000_00, taxesDuePriorYear: -500_000_00 });
    s.tax.graceTicksLeft = 12;
    const billed = bondQuote(s, order(5_000_000, 700, 'partial'));
    expect(billed.taxHit).toBe(true);
    expect(billed.sold / clean.sold).toBeCloseTo(F.taxAppetite, 2);
    // As the grace weeks run out the rating falls and the floor rises with it.
    const floors = [billed.floorBp], sold = [billed.sold];
    for (const [tick, grace] of [[48, 8], [52, 4]]) {
      s.tax.graceTicksLeft = grace;
      rerate(s, tick);
      const q = bondQuote(s, order(5_000_000, 700, 'partial'));
      floors.push(q.floorBp);
      sold.push(bondQuote(s, order(5_000_000, q.floorBp, 'partial')).sold);
    }
    expect(floors).toEqual([625, 775, 975]);
    expect(sold[1]).toBeLessThan(sold[0]);
    expect(sold[2]).toBeLessThan(sold[1]);
    expect(issueBond(s, order(100_000, 700))).toMatch(/at least 9\.75%/);
    // Paying it brings the demand back at once and the floor back month by month.
    expect(payTaxes(s)).toBeNull();
    expect(bondQuote(s, order(5_000_000, 975, 'partial')).taxHit).toBe(false);
    rerate(s, 56); rerate(s, 60);
    expect(bondQuote(s, order(5_000_000, 700, 'partial')).floorBp).toBe(625);
  });

  it('B3 keeps every cent through issue, interest, coupons, early repayment and maturity', () => {
    const s = rich();
    keeps(s, () => issueBond(s, order(1_000_000, 650)));
    const b = s.capital!.bonds[0], quarter = 16_250_00;
    const taxable = s.tax.ytdPretax;
    expect(taxable).toBe(-15_000_00);
    expect(founderNetWorth(s)).toBe(30_000_000_00 - 15_000_00);
    const before = s.ledger.interest, held = money(s);
    for (let i = 1; i < 12; i++) { advanceTick(s); checkBooks(s); expect(b.accrued).toBe(Math.floor((quarter * i) / 12)); }
    const cash = s.ledger.cash;
    advanceTick(s);
    checkBooks(s);
    expect(s.ledger.interest - before).toBe(quarter);
    expect(cash - s.ledger.cash).toBe(quarter);
    expect(b.accrued).toBe(0);
    // The company did nothing else, so no cash left the realm.
    expect(money(s)).toBe(held);
    // Early repayment: the premium falls with each third of the term.
    advance(s, 3);
    const q = callQuote(s, b.id)!;
    expect(q).toMatchObject({ principal: 1_000_000_00, premium: 30_000_00, interest: Math.floor((quarter * 3) / 12) });
    keeps(s, () => callBond(s, b.id));
    expect(s.ledger).toMatchObject({ bonds: 0, bondInterest: 0 });
    expect(s.capital!.closed.at(-1)).toMatchObject({ id: b.id, how: 'called' });
    expect(callBond(s, b.id)).toBe('No such bond');
    // To maturity.
    keeps(s, () => issueBond(s, order(500_000, 650)));
    const last = s.capital!.bonds[0], total = money(s);
    advance(s, 228);
    expect(callQuote(s, last.id)!.premium).toBe(0);
    advance(s, 11);
    expect(-s.ledger.bonds).toBe(500_000_00);
    advanceTick(s);
    expect(s.ledger).toMatchObject({ bonds: 0, bondInterest: 0 });
    expect(s.capital!.closed.at(-1)).toMatchObject({ id: last.id, how: 'repaid', lossFace: 0 });
    // Only taxes the company paid could have moved it, and it paid none.
    expect(money(s)).toBe(total);
    checkBooks(s);
    const st = statementsBetween(s.history[0], s.history.at(-1)!);
    expect(st.balance.totalAssets).toBe(st.balance.totalLiabilities + st.balance.equity);
  });

  it('B4 gives no profit for buying just before a coupon', () => {
    const { s, id } = withIssuer();
    advance(s, 11);
    const start = s.personal.cash;
    keeps(s, () => buyBond(s, id, 1_000_000_00));
    advance(s, 2);
    expect(s.personal.portfolio!.coupons).toBe(15_625_00);
    keeps(s, () => sellBond(s, id, 1_000_000_00));
    expect(s.personal.cash - start).toBeLessThan(0);
  });

  it('B5 loses money on every round trip, at any size and split, now or after a wait', () => {
    for (const face of [1_000, 100_000, 1_000_000, 2_000_000]) for (const wait of [0, 1, 4, 12]) {
      const { s, id } = withIssuer(650);
      const start = s.personal.cash;
      keeps(s, () => buyBond(s, id, face * 100));
      advance(s, wait);
      keeps(s, () => sellBond(s, id, face * 100));
      const gain = s.personal.cash - start;
      expect(gain, `${face} for ${wait}`).toBeLessThan((face * 100 * 0.0625 * wait) / 48);
      if (wait <= 4) expect(gain).toBeLessThan(0);
      expect(s.personal.portfolio!.bonds).toEqual({});
      expect(s.capital!.bonds[0].held).toEqual({ pool: 2_000_000_00, personal: 0 });
    }
    // Ten small orders cost what one large one does.
    const one = withIssuer(), ten = withIssuer();
    buyBond(one.s, one.id, 1_000_000_00);
    for (let i = 0; i < 10; i++) buyBond(ten.s, ten.id, 100_000_00);
    expect(Math.abs(one.s.personal.cash - ten.s.personal.cash)).toBeLessThanOrEqual(10);
  });

  it('B5b refuses own bonds, short sales, odd lots and what nobody can pay for, and changes nothing', () => {
    const { s, id } = withIssuer();
    expect(issueBond(s, order(200_000, 625))).toBeNull();
    const own = bondsOf(s)[0].id, before = JSON.stringify(s);
    expect(buyBond(s, own, 100_000_00)).toMatch(/own company/);
    expect(sellBond(s, id, 1_000_00)).toMatch(/do not hold/);
    expect(buyBond(s, id, 500_00)).toMatch(/steps/);
    expect(buyBond(s, id, -1_000_00)).toMatch(/steps/);
    expect(buyBond(s, id, 2_001_000_00)).toMatch(/do not hold that much/);
    expect(buyBond(s, 99, 1_000_00)).toMatch(/No such/);
    expect(bondTradeQuote(s, id, 1_000_00, 'buy').error).toBeNull();
    expect(JSON.stringify(s)).toBe(before);
    s.personal.cash = 500_00;
    expect(buyBond(s, id, 1_000_00)).toMatch(/personal cash/);
    expect(buyBond(s.rivals![0], id, 1_000_00)).toMatch(/founder/);
  });

  it('B6 leaves the credit line of a company without bonds alone, and caps both together for one with them', () => {
    const s = alone();
    build(s, 'F18');
    advance(s, 6);
    expect(creditAvailable(s)).toBe(Math.max(0, creditLimit(s) + s.ledger.revolver));
    s.credit!.grade = idx('B');
    expect(borrow(s, creditAvailable(s))).toBeNull();
    s.credit!.grade = BBB;
    expect(issueBond(s, order(90_000, 625))).toBeNull();
    expect(creditAvailable(s)).toBe(Math.max(0, Math.min(creditLimit(s) + s.ledger.revolver, debtRoom(s))));
    const cap = F.grades[BBB].debtCap * creditAssets(s);
    borrow(s, creditAvailable(s));
    expect(-(s.ledger.revolver + s.ledger.bonds)).toBeLessThanOrEqual(cap);
    expect(creditView(s).room).toBe(Math.max(0, debtRoom(s)));
    checkBooks(s);
  });

  it('B7 keeps owners from taking the money bondholders count on, and rates a missed coupon D without an overdraft', () => {
    const s = rich();
    expect(issueBond(s, order(2_500_000, 625))).toBeNull();
    expect(payDividend(s, 9_000_000_00)).toMatch(/Bondholders/);
    keeps(s, () => payDividend(s, 1_000_000_00));
    s.credit!.grade = idx('B');
    expect(payDividend(s, 1_00)).toMatch(/at a B rating/);
    s.credit!.grade = BBB;
    advance(s, 11);
    // The money is gone, say in a venture that failed: nothing is left to pay the coupon with.
    const gone = s.ledger.cash - 10_000_00;
    post(s.ledger, { disposal: gone, cash: -gone }, s.cf, 'operating');
    advanceTick(s);
    checkBooks(s);
    const b = s.capital!.bonds[0], coupon = 39_062_50;
    expect(s.credit).toMatchObject({ grade: D, missed: { bond: b.id, tick: 12 } });
    expect(s.exceptions.some((e) => e.level === 'bad' && /in default/.test(e.text))).toBe(true);
    expect(b).toMatchObject({ accrued: coupon, overdue: coupon });
    expect(s.ledger).toMatchObject({ overdraft: 0, revolver: 0, cash: 10_000_00 });
    expect(creditAvailable(s)).toBe(0);
    expect(payDividend(s, 1_00)).toMatch(/default/);
    expect(issueBond(s, order(100_000, 2000))).toMatch(/default/);
    // Investors now price it on what they would get back.
    expect(recoveryShare(s)).toBeLessThan(0.01);
    expect(bondsOf(s)[0].price).toBeCloseTo(recoveryShare(s) * 100, 6);
    // The money owed earns extra, is paid as soon as there is cash, and four clean weeks end the default.
    advanceTick(s);
    expect(b.overdue).toBe(coupon + Math.round((coupon * 0.02) / 48));
    post(s.ledger, { cash: 5_000_000_00, paidIn: -5_000_000_00 }, s.cf, 'financing');
    advanceTick(s);
    expect(b.overdue).toBe(0);
    expect(s.credit!.missed).toBeUndefined();
    expect(s.credit!.grade).toBe(D);
    advance(s, 3);
    expect(s.credit!.grade).toBe(idx('CCC'));
    advance(s, 4);
    expect(s.credit!.grade).toBeLessThan(idx('CCC'));
    checkBooks(s);
  });

  it('B7b warns of a large overdraft for eight weeks before it is a default, and forgets a short one', () => {
    const s = rich();
    const lose = s.ledger.cash;
    post(s.ledger, { disposal: lose + 1_000_000_00, cash: -lose, overdraft: -1_000_000_00 }, s.cf, 'operating');
    for (let i = 1; i < F.defaultWeeks; i++) {
      advanceTick(s);
      expect(s.credit!.overdraftWeeks).toBe(i);
      expect(s.credit!.grade).not.toBe(D);
      expect(s.exceptions.some((e) => e.text.startsWith(`Default in ${F.defaultWeeks - i} wk`))).toBe(true);
    }
    const saved = JSON.parse(JSON.stringify(s)) as GameState;
    advanceTick(s);
    expect(s.credit!.grade).toBe(D);
    post(saved.ledger, { cash: 9_000_000_00, paidIn: -9_000_000_00 }, saved.cf, 'financing');
    advanceTick(saved);
    expect(saved.credit).toMatchObject({ overdraftWeeks: 0 });
    expect(saved.credit!.grade).not.toBe(D);
  });

  it('B8 lets computer-run companies sell bonds within two years, and the player buy, hold and sell one', () => {
    const s = newGame(1, { personalCash: 5_000_000_00 });
    while (s.tick < 96 && !s.capital!.bonds.length) { advanceTick(s); checkBooks(s); }
    const b = bondBoard(s)[0];
    expect(b.issuer).not.toBe('you');
    expect(-s.rivals!.find((r) => keyOf(r) === b.issuer)!.ledger.bonds).toBeGreaterThanOrEqual(b.face);
    const wealth = founderNetWorth(s);
    keeps(s, () => buyBond(s, b.id, 1_000_000_00));
    expect(wealth - founderNetWorth(s)).toBeGreaterThan(0);
    expect(wealth - founderNetWorth(s)).toBeLessThan(15_000_00);
    advance(s, 12);
    expect(s.personal.portfolio!.coupons).toBe(Math.floor(b.couponBp * 25_00));
    expect(portfolioView(s).bonds[0]).toMatchObject({ id: b.id, mine: 1_000_000_00 });
    keeps(s, () => sellBond(s, b.id, 1_000_000_00));
    expect(portfolioView(s).bonds).toEqual([]);
  });

  it('B9 pays each class in full before the next, and bondholders share what is left at a reset', () => {
    const s = rich();
    expect(issueBond(s, order(1_000_000, 650))).toBeNull();
    expect(issueBond(s, order(500_000, 700))).toBeNull();
    advance(s, 5);
    const gone = s.ledger.cash - 900_000_00;
    post(s.ledger, { disposal: gone, cash: -gone }, s.cf, 'operating');
    post(s.ledger, { incomeTax: 300_000_00, taxesPayable: -300_000_00 });
    const w = waterfallOf(s), owed = -(s.ledger.bonds + s.ledger.bondInterest);
    expect(w).toMatchObject({ pot: 900_000_00, left: 0, paid: { taxesPayable: 300_000_00 } });
    expect(w.paid.bonds! + w.paid.bondInterest!).toBe(600_000_00);
    expect(recoveryShare(s)).toBeCloseTo(600_000_00 / owed, 9);
    const p = resetPreview(s);
    expect(p).toMatchObject({ bonds: owed, bondsPaid: 600_000_00, proceeds: 0, shortfall: owed - 600_000_00 });
    const poolCash = s.capital!.pool.cash;
    expect(resetCompany(s, { injection: 1_000_000_00 })).toBeNull();
    checkBooks(s);
    expect(s.capital!.pool.cash - poolCash).toBe(600_000_00);
    expect(s.capital!.bonds).toEqual([]);
    expect(s.capital!.closed.map((x) => x.how)).toEqual(['defaulted', 'defaulted']);
    advance(s, 4);
    checkBooks(s);
    // With enough money holders are paid in full and the founder keeps the rest.
    expect(issueBond(s, order(200_000, 625))).toBeNull();
    advance(s, 5);
    const full = resetPreview(s);
    expect(full.bondsPaid).toBe(full.bonds);
    keeps(s, () => { const tax = resetPreview(s).tax; s.personal.cash += tax; return resetCompany(s); });
    expect(s.capital!.closed.at(-1)!.how).toBe('repaid');
  });

  it('B10 funds the pool from household savings, returns what is over, and limits what one week can raise', () => {
    const s = alone();
    const saved = () => s.econ!.reduce((a, e) => a + e.spending.saved, 0);
    const { pool } = s.capital!;
    expect(pool.cash).toBe(Math.floor(F.poolEndowmentWeeks * saved()));
    const before = pool.contributed;
    advanceTick(s);
    expect(pool.contributed - before).toBe(Math.floor(F.poolSavingsShare * saved()));
    pool.cash += 1e12; pool.contributed += 1e12;
    advance(s, 11);
    expect(pool.distributed).toBeGreaterThan(0);
    expect(pool.cash).toBeLessThanOrEqual(F.poolTargetWeeks * saved());
    expect(pool.weekLeft).toBe(Math.floor(F.poolWeeklyShare * pool.cash));
    pool.weekLeft = 60_000_00;
    expect(bondQuote(s, order(100_000, 625, 'partial'))).toMatchObject({ sold: 60_000_00, binding: 'poolWeek' });
    expect(poolView(s)).toMatchObject({ cash: pool.cash, bondsAtCost: 0 });
    expect(bondQuote(rich(), order(1_000_000, 625)).error).toBeNull();
    checkBooks(s);
  });

  it('B11 conserves money through five years of a player and computer-run companies borrowing and trading', () => {
    const run = (weeks: number, reload = -1) => {
      let s = newGame(2, { personalCash: 20_000_000_00, injection: 8_000_000_00 });
      expect(build(s, 'F18')).toBeNull();
      let trades = 0, both = 0;
      for (let t = 1; t <= weeks; t++) {
        advanceTick(s);
        checkBooks(s);
        if (t === reload) { s = JSON.parse(JSON.stringify(packState(s))) as GameState; linkRealm(s); }
        const act = (f: () => string | null) => { const m = money(s); const e = f(); expect(money(s)).toBe(m); checkBooks(s); if (e === null) trades++; };
        if (s.ledger.taxesDuePriorYear < 0) payTaxes(s);
        if (t % 12 === 2) act(() => issueBond(s, { face: 200_000_00, termTicks: t % 24 === 2 ? 240 : 480, couponBp: bondQuote(s, order(0, 0, 'all', t % 24 === 2 ? 240 : 480)).floorBp + 25, mode: 'partial' }));
        if (t % 48 === 30) act(() => callBond(s, bondsOf(s)[0]?.id ?? 0));
        if (t % 4 === 3) for (const b of bondBoard(s).filter((x) => x.issuer !== 'you').slice(-3)) {
          if (b.pool >= 100_000_00) act(() => buyBond(s, b.id, 100_000_00));
          if (b.mine >= 200_000_00) act(() => sellBond(s, b.id, 150_000_00));
        }
        // The credit line is not the pool's money, so only the books are checked.
        if (t % 16 === 5) borrow(s, Math.min(50_000_00, creditAvailable(s)));
        if (t % 16 === 13) repay(s, 50_000_00);
        checkBooks(s);
        if (t % 20 === 7) act(() => payDividend(s, 10_000_00));
        if (s.ledger.bonds < 0 && s.rivals!.some((r) => r.ledger.bonds < 0)) both++;
      }
      return { s, trades, both };
    };
    const a = run(252);
    expect(a.trades).toBeGreaterThan(80);
    expect(a.both).toBeGreaterThan(200);
    expect(a.s.capital!.closed.some((x) => x.issuer !== 'you' && x.how === 'repaid')).toBe(true);
    // The same actions give the same realm, also through a save halfway.
    expect(JSON.stringify(packState(run(120, 60).s))).toBe(JSON.stringify(packState(run(120).s)));
  });

  it('B12 gives an old save its bond accounts and a pool', () => {
    const s = newGame(1);
    advance(s, 5);
    for (const c of companiesOf(s)) {
      delete c.capital; delete c.personal.portfolio;
      for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) for (const k of ['bonds', 'bondInterest'] as const) delete (l as Partial<typeof l>)[k];
    }
    linkRealm(s);
    checkBooks(s);
    expect(s.capital!.pool.cash).toBeGreaterThan(0);
    for (const c of companiesOf(s)) { expect(c.capital).toBe(s.capital); expect(c.history[0].ledger.bonds).toBe(0); }
    advance(s, 4);
    checkBooks(s);
  });
});
