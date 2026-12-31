import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { BBB, D, F, GRADE_NAMES, gradeFrom, ltvMult, revolverSpread } from '../src/data/finance.ts';
import type { Grade } from '../src/data/finance.ts';
import {
  advance, advanceTick, assertBalanced, assertCapitalConserved, blankCompany, bondBoard, bondQuote, bondTradeQuote, bondsOf, buyBond, callBond, callQuote, debtRoom, ensureCapital,
  founderNetWorth, issueBond, payDividend, poolView, portfolioView, recoveryShare, repay, requiredBp, resetPreview, sellBond, statementsBetween, waterfallOf,
  borrow, build, companiesOf, creditAssets, creditAvailable, creditLimit, creditView, keyOf, linkRealm,
  marketValue, netPpe, newCreditFile, newGame, newLedger, notchesOf, packState, payTaxes, post, ratingOf, rerate, resetCompany, scoreOf,
  SECURITIES, bookRights, buyShares, buyback, buybackQuote, coursesOpen, enroll, equity, equityValue, exitTax, restartAllowance, fairValue, followOn, followOnQuote, founderSaleQuote, goPublic, holdersOf, inject,
  ipoGates, ipoPreview, listingOf, ownersWillFund, plannedEbit, realmSitesOf, realizedOf, rivalStep, runBot, sellFounderShares, sellShares, shareBoard, shareQuote,
  shareTradeQuote, acquisitionWeek, bidRefusal, complexity, countOf, debtOf, divest, repayTakeoverLoan, restartGrant, sellToBidder, takeoverPreview, takeoverPrice, tenderedAt, totalAssets, tuitionPaid, upgrade, saleProceeds, siteWorth, buyPlot, isCoastal, openTerminal, strategies, studyStep, successorName, windUpRival,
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
  return companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0) + s.personal.cash + pool.cash + pool.distributed - pool.contributed - (s.gov?.grantsPaid ?? 0) + (s.founder?.run.entryTaxPaid ?? 0);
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
      for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) for (const k of ['bonds', 'bondInterest', 'goodwill', 'acquisitionLoan'] as const) delete (l as Partial<typeof l>)[k];
    }
    linkRealm(s);
    checkBooks(s);
    expect(s.capital!.pool.cash).toBeGreaterThan(0);
    for (const c of companiesOf(s)) { expect(c.capital).toBe(s.capital); expect(c.history[0].ledger.bonds).toBe(0); }
    advance(s, 4);
    checkBooks(s);
  });
});

/** Repaying a lender outside the capital markets takes money out of them; the books still have to agree. */
function keepsButDebt(s: GameState, act: () => string | null): void { expect(act()).toBeNull(); checkBooks(s); }
const copy = (s: GameState): GameState => { const c = JSON.parse(JSON.stringify(packState(s))) as GameState; linkRealm(c); return c; };
/** Runs an action that must be refused and change nothing. */
function refuses(s: GameState, act: () => string | null, why: RegExp): void {
  const before = JSON.stringify(s);
  expect(act()).toMatch(why);
  expect(JSON.stringify(s)).toBe(before);
}
let soundCompany: GameState | null = null;
/** A company with two years of steady profit from outside customers, ready to list but for the course. */
function sound(): GameState {
  if (!soundCompany) {
    const s = newGame(1, { rivals: false, personalCash: 6_000_000_00, injection: 5_000_000_00 });
    for (let t = 1; t <= 108; t++) {
      advanceTick(s);
      post(s.ledger, { cash: 10_000_00, revenue: -10_000_00 }, s.cf, 'operating');
      if (t % 4 === 0) s.history.at(-1)!.ledger = { ...s.ledger };
    }
    rerate(s, 108);
    soundCompany = s;
  }
  return copy(soundCompany);
}
/** The same company, listed with about a fifth of it sold. */
function listed(newShares = 100_000, founderShares = 0): GameState {
  const s = sound();
  s.founder!.clearances = ['ipo'];
  expect(goPublic(s, { newShares, founderShares })).toBeNull();
  checkBooks(s);
  return s;
}
/** A small realm of one steady computer-run company the pool owns, for trading tests. Nothing it earns changes. */
function withShares(): { s: GameState; c: GameState; key: string } {
  const s = rich(), c = blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
  post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  ensureCapital(s);
  checkBooks(s);
  return { s, c, key: 'Quiet Co' };
}

/** Buys `n` shares as fast as the weekly limit lets a buyer. */
function buyUp(s: GameState, key: string, n: number): void {
  for (let left = n; left > 0;) { const now = Math.min(left, shareQuote(s, key, 1)!.roomToBuy); if (now > 0) keeps(s, () => buyShares(s, key, now)); left -= now; if (left > 0) advance(s, 1); }
}

const WEEKS = 576, ROUND_TRIP = 2 * F.shareHalfSpread;
const yearly = (growth: number, weeks: number): number => growth ** (48 / weeks) - 1;
let runs: { rivals: number[][]; market: number[] }[] | null = null;
/** Twelve years of weekly returns, dividends included, of every computer-run company and of all of them together, for three realms nobody trades in. */
function histories(): { rivals: number[][]; market: number[] }[] {
  return (runs ??= [1, 2, 3].map((seed) => {
    const s = newGame(seed), rs = s.rivals!, rivals: number[][] = rs.map(() => []), market: number[] = [];
    const now = () => rs.map((r) => ({ worth: fairValue(r) / listingOf(s, keyOf(r))!.shares, paid: r.ledger.dividends, shares: listingOf(s, keyOf(r))!.shares }));
    let was = now();
    for (let t = 1; t <= WEEKS; t++) {
      advanceTick(s);
      const is = now();
      const ends = is.map((x, i) => x.worth + (x.paid - was[i].paid) / was[i].shares);
      ends.forEach((x, i) => rivals[i].push(x / was[i].worth));
      market.push(ends.reduce((a, x, i) => a + x * was[i].shares, 0) / was.reduce((a, x) => a + x.worth * x.shares, 0));
      was = is;
    }
    return { rivals, market };
  }));
}

describe('stage C: shares, brokerage, failure and reset', () => {
  it('C1 keeps every cent through ten years of a listed player with bonds and a portfolio, trading every month', () => {
    const run = (weeks: number, reload = -1) => {
      let s = newGame(2, { personalCash: 20_000_000_00, injection: 8_000_000_00 });
      s.founder!.clearances = ['ipo'];
      expect(build(s, 'F18')).toBeNull();
      const done: Record<string, number> = {};
      const act = (name: string, f: () => string | null) => { const m = money(s), e = f(); expect(money(s), name).toBe(m); checkBooks(s); if (e === null) done[name] = (done[name] ?? 0) + 1; };
      let all = 0;
      for (let t = 1; t <= weeks; t++) {
        advanceTick(s);
        checkBooks(s);
        if (t === reload) s = copy(s);
        if (s.ledger.taxesDuePriorYear < 0) payTaxes(s);
        // Steady custom from outside, so that the company has the record to list on.
        post(s.ledger, { cash: 20_000_00, revenue: -20_000_00 }, s.cf, 'operating');
        if (t % 48 === 2) act('bond', () => issueBond(s, { face: 300_000_00, termTicks: 240, couponBp: bondQuote(s, order(0, 0)).floorBp + 25, mode: 'partial' }));
        if (!listingOf(s)!.public && t >= 97) act('ipo', () => goPublic(s, { newShares: 120_000, founderShares: 30_000 }));
        else if (listingOf(s)!.public) {
          if (t % 48 === 20) act('followOn', () => followOn(s, 20_000));
          if (t % 48 === 35) act('sale', () => sellFounderShares(s, 10_000));
          if (t % 48 === 7) act('buyback', () => buyback(s, 5_000, 0.2));
          if (t % 48 === 40) act('inject', () => inject(s, 50_000_00));
        }
        if (t % 12 === 9) act('dividend', () => payDividend(s, 30_000_00));
        if (t % 4 === 3) {
          const r = shareBoard(s).filter((v) => v.key !== 'you'), v = r[(t >> 2) % r.length];
          act('buyShares', () => buyShares(s, v.key, Math.min(v.roomToBuy, Math.floor(300_000_00 / v.ask))));
          for (const h of portfolioView(s).shares) if (h.mine > 10 && (t >> 2) % 3 === 0) act('sellShares', () => sellShares(s, h.key, Math.ceil(h.mine / 3)));
          for (const b of bondBoard(s).filter((x) => x.issuer !== 'you').slice(-2)) {
            if (b.pool >= 100_000_00) act('buyBond', () => buyBond(s, b.id, 100_000_00));
            if (b.mine >= 200_000_00) act('sellBond', () => sellBond(s, b.id, 150_000_00));
          }
        }
        if (s.ledger.bonds < 0 && listingOf(s)!.public && portfolioView(s).shares.length && portfolioView(s).bonds.length) all++;
      }
      return { s, done, all };
    };
    const a = run(480);
    for (const k of ['bond', 'ipo', 'followOn', 'sale', 'buyback', 'inject', 'dividend', 'buyShares', 'sellShares', 'buyBond', 'sellBond']) expect(a.done[k], k).toBeGreaterThan(0);
    expect(a.all).toBeGreaterThan(200);
    expect(a.s.personal.portfolio!.dividends).toBeGreaterThan(0);
    expect(a.s.founder!.resets).toEqual([]);
    // C13: the same actions give the same realm, also through a save halfway.
    expect(JSON.stringify(packState(run(132, 101).s))).toBe(JSON.stringify(packState(run(132).s)));
  }, 240_000);

  it('C2 moves money without making or losing any, in every share action', () => {
    const s = sound();
    s.founder!.clearances = ['ipo'];
    const pre = fairValue(s), plan = { newShares: 100_000, founderShares: 50_000 }, q = ipoPreview(s, plan), cash = s.personal.cash;
    expect(q.error).toBeNull();
    keeps(s, () => goPublic(s, plan));
    expect(fairValue(s)).toBe(pre + q.companyNet);
    expect(s.personal.cash - cash).toBe(q.founderNet);
    expect(s.personal.portfolio!.ownSales).toBe(q.founderNet);
    expect(q.discount).toBeCloseTo(F.issueDiscount + F.issueDiscountFloat * q.float, 12);
    expect(q.price).toBeCloseTo((pre / q.shares) * (1 - q.discount), 6);
    expect(Math.abs(pre / q.shares - F.ipoPrice)).toBeLessThan(1);
    expect(holdersOf(s)).toEqual({ shares: q.shares + 100_000, founder: q.shares - 50_000, pool: 150_000, personal: 0, public: true });
    refuses(s, () => goPublic(s, plan), /already public/);
    refuses(s, () => followOn(s, 10_000), /wait 12 weeks/);
    refuses(s, () => buyback(s, 1_000), /wait 12 weeks/);
    advance(s, 12);
    keeps(s, () => followOn(s, 10_000));
    keeps(s, () => sellFounderShares(s, 10_000));
    keeps(s, () => inject(s, 100_000_00));
    keeps(s, () => payDividend(s, 100_000_00));
    advance(s, 12);
    const before = { n: holdersOf(s)!, cash: s.ledger.cash }, b = buybackQuote(s, 20_000, 0.3);
    keeps(s, () => buyback(s, 20_000, 0.3));
    expect(before.cash - s.ledger.cash).toBe(b.cash);
    expect(holdersOf(s)).toMatchObject({ shares: before.n.shares - 20_000, pool: before.n.pool - 20_000, founder: before.n.founder });
    refuses(s, () => sellFounderShares(s, 1_000), /wait 12 weeks/);
    refuses(s, () => buyback(s, 40_000, 0.5), /next offer has to wait 12 weeks/);
    // The last outside share bought back makes it private.
    advance(s, 12);
    keeps(s, () => buyback(s, holdersOf(s)!.pool, 0.5));
    expect(holdersOf(s)).toMatchObject({ public: false, pool: 0 });
    keeps(s, () => payDividend(s, 1_000_00));
  });

  it('C3 loses money on every round trip and pump in shares, at any size, split and wait', () => {
    const total = listingOf(withShares().s, 'Quiet Co')!.shares;
    for (const n of [1, Math.round(total * 0.01), Math.round(total * 0.1), Math.round(total * 0.2)]) for (const parts of n > 1 ? [1, 10] : [1]) for (const wait of [0, 1, 4, 12]) {
      const { s, c, key } = withShares(), start = s.personal.cash, value = fairValue(c);
      const trade = (f: typeof buyShares) => { for (let i = 0; i < parts; i++) keeps(s, () => f(s, key, i ? Math.floor(n / parts) : n - (parts - 1) * Math.floor(n / parts))); };
      if (n > total * F.buyPerTick) buyUp(s, key, n); else trade(buyShares);
      expect(fairValue(c)).toBe(value);
      advance(s, wait);
      expect(fairValue(c)).toBe(value);
      trade(sellShares);
      expect(s.personal.cash - start, `${n} in ${parts} after ${wait}`).toBeLessThan(0);
      expect(s.personal.portfolio!.shares).toEqual({});
      expect(realizedOf(s)).toBe(s.personal.cash - start);
    }
    // Pump in one go, sell off slowly while the price fades; and sell first, then buy the dip.
    const { s, key } = withShares(), start = s.personal.cash, big = Math.round(total * 0.2);
    for (let round = 0; round < 3; round++) {
      buyUp(s, key, big);
      for (let i = 0; i < 10; i++) { keeps(s, () => sellShares(s, key, i ? Math.floor(big / 10) : big - 9 * Math.floor(big / 10))); advance(s, 2); }
    }
    expect(s.personal.cash).toBeLessThan(start);
  });

  it('C4 lets one buyer buy at most a tenth of a company a week, however small the orders, and refuses what cannot be', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!, room = Math.floor(F.buyPerTick * x.shares), step = Math.ceil(room / 7);
    let bought = 0;
    for (let i = 0; i < 20; i++) if (buyShares(s, key, step) === null) bought += step;
    expect(bought).toBe(6 * step);
    expect(shareQuote(s, key, 1)!.roomToBuy).toBe(room - bought);
    refuses(s, () => buyShares(s, key, room - bought + 1), /at most 10% of a company a week/);
    keeps(s, () => buyShares(s, key, room - bought));
    refuses(s, () => buyShares(s, key, 1), /at most 10%/);
    // Selling some again does not make new room, and selling itself is not limited. The next week does make room.
    keeps(s, () => sellShares(s, key, room));
    refuses(s, () => buyShares(s, key, 1), /at most 10%/);
    advance(s, 1);
    expect(shareQuote(s, key, 1)!.roomToBuy).toBe(room);
    keeps(s, () => buyShares(s, key, room));
    advance(s, 1);
    keeps(s, () => buyShares(s, key, room));
    bought = 2 * room;
    refuses(s, () => sellShares(s, key, bought + 1), /do not hold/);
    refuses(s, () => buyShares(s, 'you', 1), /own company/);
    refuses(s, () => buyShares(s, 'Nobody', 1), /No such company/);
    refuses(s, () => buyShares(s, key, 1.5), /whole number/);
    refuses(s, () => sellShares(s, key, -5), /whole number/);
    expect(buyShares(c, 'you', 1)).toMatch(/Only a founder/);
    // Holdings are the person's: no Complexity, no company ledger.
    expect(shareQuote(s, key, 1)).toMatchObject({ mine: bought, public: true, sell: { error: null } });
    expect(s.ledger.cash).toBe(10_000_000_00);
    keeps(s, () => sellShares(s, key, 10));
    checkBooks(s);
    advance(s, 1);
    s.personal.cash = 0;
    expect(shareTradeQuote(s, key, 1, 'buy').error).toMatch(/personal cash/);
  });

  it('C5 lets the founder sell past half on every path, and says plainly what that risks', () => {
    const s = sound();
    s.founder!.clearances = ['ipo'];
    s.capital!.pool.weekLeft = s.capital!.pool.cash;
    const { shares, keepNew } = ipoPreview(s, { newShares: 0, founderShares: 0 });
    expect(keepNew).toBe(shares - 1);
    expect(ipoPreview(s, { newShares: keepNew, founderShares: 0 })).toMatchObject({ error: null, controlAtRisk: false, warning: null });
    expect(ipoPreview(s, { newShares: keepNew + 1, founderShares: 0 })).toMatchObject({ error: null, controlAtRisk: true });
    expect(ipoPreview(s, { newShares: keepNew + 1, founderShares: 0 }).warning).toMatch(/hold 50\.0%.*takes the whole company over/);
    refuses(s, () => goPublic(s, { newShares: 10, founderShares: 0 }), /At least 10%/);
    refuses(s, () => goPublic(s, { newShares: 0, founderShares: shares }), /at least one share/);
    const x = listingOf(s)!;
    keeps(s, () => goPublic(s, { newShares: keepNew, founderShares: 0 }));
    expect(x.held.founder * 2 - x.shares).toBe(1);
    advance(s, 12);
    s.capital!.pool.weekLeft = s.capital!.pool.cash;
    expect(followOnQuote(s, 1000)).toMatchObject({ error: null, controlAtRisk: true });
    expect(founderSaleQuote(s, 1000)).toMatchObject({ error: null, controlAtRisk: true });
    keeps(s, () => sellFounderShares(s, 1000));
    expect(x.held.founder * 2).toBeLessThan(x.shares);
    // Selling is not limited to a part of the company; only the price and what the founder holds are in the way.
    keeps(s, () => sellFounderShares(s, Math.floor(x.shares * 0.2)));
    refuses(s, () => sellFounderShares(s, x.held.founder + 1), /do not hold that many/);
    // The pool is many savers, never one holder: nothing happens to the company by itself.
    advance(s, 12);
    checkBooks(s);
    expect(holdersOf(s)!.public).toBe(true);
    // One issue adds at most a quarter, and only investors get the shares.
    s.capital!.pool.weekLeft = s.capital!.pool.cash;
    const before = holdersOf(s)!, most = followOnQuote(s, 1).most;
    expect(most).toBe(Math.floor(F.followOnShare * before.shares));
    refuses(s, () => followOn(s, most + 1), /at most 25%/);
    keeps(s, () => followOn(s, most));
    expect(holdersOf(s)).toMatchObject({ founder: before.founder, pool: before.pool + most });
    refuses(s, () => followOn(s, 1), /wait 12 weeks/);
  });

  it('C6 drops the price by exactly the dividend per share, and pays every holder the same', () => {
    const s = listed(), x = listingOf(s)!, before = fairValue(s), cash = s.personal.cash, paid = s.personal.dividends;
    keeps(s, () => payDividend(s, 250_000_00));
    expect(before - fairValue(s)).toBe(250_000_00);
    const mine = 250_000_00 - Math.floor((250_000_00 * x.held.pool) / x.shares);
    expect(s.personal.cash - cash).toBe(mine);
    expect(s.personal.dividends - paid).toBe(mine);
    // A promise to bondholders still counts.
    expect(issueBond(s, order(1_000_000, 625))).toBeNull();
    s.credit!.grade = idx('B');
    refuses(s, () => payDividend(s, 1_00), /Bondholders/);
    s.credit!.grade = BBB;
    advance(s, 12);
    s.credit!.grade = idx('B');
    refuses(s, () => buyback(s, 100), /Bondholders/);
  });

  it('C7 asks for the paid course and the track record before a listing, one by one', () => {
    const s = sound(), plan = { newShares: 100_000, founderShares: 0 };
    refuses(s, () => goPublic(s, plan), /securities course \(\$25,000, 12 weeks/);
    // The course: found, paid from the founder's own cash, finished, and kept through a reset.
    expect(coursesOpen(s, 'FOOD_BEV_HOSPITALITY').some((c) => c.level === SECURITIES)).toBe(false);
    expect(coursesOpen(s, 'FINANCIAL_SERVICES').find((c) => c.level === SECURITIES)).toMatchObject({ tuition: K.securitiesCourse.tuition });
    const cash = s.personal.cash, xp = { ...s.founder!.expertise };
    expect(enroll(s, 'FOOD_BEV_HOSPITALITY', SECURITIES)).toBe('No such course');
    expect(enroll(s, 'FINANCIAL_SERVICES', SECURITIES)).toBeNull();
    expect(cash - s.personal.cash).toBe(K.securitiesCourse.tuition);
    expect(enroll(s, 'FINANCIAL_SERVICES', SECURITIES)).toBe('Already taking a course');
    for (let i = 1; i < K.securitiesCourse.ticks; i++) studyStep(s);
    expect(ipoGates(s).filter((g) => !g.ok).map((g) => g.id)).toEqual(['course']);
    studyStep(s);
    expect(s.founder!.expertise).toEqual(xp);
    expect(enroll(s, 'FINANCIAL_SERVICES', SECURITIES)).toBe('That course is already held');
    expect(ipoGates(s).every((g) => g.ok)).toBe(true);
    // Each other condition stops it by itself.
    const without = (id: string, spoil: (c: GameState) => void) => { const c = copy(s); spoil(c); expect(ipoGates(c).filter((g) => !g.ok).map((g) => g.id)).toContain(id); expect(goPublic(c, plan)).toMatch(/Not ready/); };
    without('grade', (c) => { c.credit!.grade = idx('BB'); });
    without('record', (c) => { c.credit!.provisional = true; });
    without('value', (c) => { const x = c.ledger.cash - 100_000_00; post(c.ledger, { disposal: x, cash: -x }, c.cf); });
    without('profit', (c) => { const h = c.history.filter((y) => y.tick % 12 === 0).at(-2)!; h.ledger = { ...h.ledger, revenue: h.ledger.revenue - 1_000_000_00 }; });
    without('standing', (c) => { post(c.ledger, { interest: 100_00, taxLoan: -100_00 }); });
    const poor = copy(s);
    poor.capital!.pool.weekLeft = 10_000_00;
    expect(goPublic(poor, plan)).toMatch(/left for new issues this week/);
    keeps(s, () => goPublic(s, plan));
    resetCompany(s);
    expect(s.founder!.clearances).toEqual(['ipo']);
    const free = sound();
    F.ipoNeedsCourse = false;
    try {
      expect(coursesOpen(free, 'FINANCIAL_SERVICES').some((c) => c.level === SECURITIES)).toBe(false);
      expect(goPublic(free, plan)).toBeNull();
    } finally { F.ipoNeedsCourse = true; }
  });

  it('C7b lets a well-run small company list within two to four years of the ordinary start', () => {
    let week = 0, raised = 0;
    const inner = strategies.standalone('E3');
    runBot('founder', (s) => {
      if (s.tick === 0) expect(enroll(s, 'FINANCIAL_SERVICES', SECURITIES)).toBeNull();
      inner(s);
      if (week || !ipoGates(s).every((g) => g.ok)) return;
      const newShares = Math.floor(ipoPreview(s, { newShares: 0, founderShares: 0 }).mostNew / 2), q = ipoPreview(s, { newShares, founderShares: 0 });
      expect(goPublic(s, { newShares, founderShares: 0 })).toBeNull();
      week = s.tick; raised = q.companyNet;
    }, 192);
    expect(week).toBeGreaterThanOrEqual(96);
    expect(raised).toBeGreaterThan(200_000_00);
  }, 60_000);

  it('C8 books an owner refinancing as a rights issue: same cash, others diluted at fair value, no third time in two years', () => {
    const s = newGame(1, { personalCash: 50_000_000_00 });
    advance(s, 5);
    const r = s.rivals![0], key = keyOf(r), x = listingOf(s, key)!;
    keeps(s, () => buyShares(s, key, 100_000));
    const sink = () => { const gone = r.ledger.cash; post(r.ledger, { disposal: gone + 5_000_000_00, cash: -gone, overdraft: -5_000_000_00 }, r.cf, 'operating'); };
    sink();
    const bare = copy(s).rivals![0];
    delete bare.capital;
    rivalStep(bare);
    const was = { shares: x.shares, price: fairValue(r) / x.shares, worth: portfolioView(s).worth, called: s.capital!.pool.contributed };
    rivalStep(r);
    expect(r.ledger).toEqual(bare.ledger);
    expect(r.ledger.overdraft).toBe(0);
    const paid = s.capital!.pool.contributed - was.called;
    expect(paid).toBeGreaterThan(5_000_000_00);
    expect(Math.abs(x.shares - was.shares - paid / was.price)).toBeLessThanOrEqual(1);
    expect(x.held.personal).toBe(100_000);
    expect(x.rights.length).toBe(1);
    checkBooks(s);
    sink(); rivalStep(r);
    expect(r.ledger.overdraft).toBe(0);
    sink();
    expect(ownersWillFund(r)).toBe(false);
    rivalStep(r);
    expect(r.ledger.overdraft).toBe(-5_000_000_00);
    x.rights = [-200, -100];
    expect(ownersWillFund(r)).toBe(true);
    r.credit!.grade = D;
    expect(ownersWillFund(r)).toBe(false);
    // A company worth nothing gives its owners nearly all of it, never without limit.
    const { s: q, c } = withShares();
    c.capital = q.capital;
    const y = listingOf(q, 'Quiet Co')!, n = y.shares;
    post(c.ledger, { disposal: 30_000_000_00, cash: -20_000_000_00, revolver: -10_000_000_00 }, c.cf, 'operating');
    post(c.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, c.cf, 'financing');
    bookRights(c, 1_000_000_00);
    expect(y.shares).toBe(10 * n);
  });

  /** A realm in which the player holds shares and a bond of a computer-run company that then loses nearly everything. */
  const doomed = () => {
    const s = newGame(1, { personalCash: 50_000_000_00 });
    while (!s.capital!.bonds.length) advanceTick(s);
    const b = s.capital!.bonds[0], c = s.rivals!.find((r) => keyOf(r) === b.issuer)!, key = b.issuer;
    keeps(s, () => buyBond(s, b.id, 500_000_00));
    keeps(s, () => buyShares(s, key, 10_000));
    return { s, b, c, key };
  };

  it('C9 winds up a computer-run company that misses a payment: paid in order, losses to holders, a successor in its place', () => {
    const { s, b, c, key } = doomed();
    // The issue falls due in a quarter, far more than a week's takings.
    b.matures = s.tick + 12;
    advance(s, 11);
    // Lenders are owed far more than everything would fetch: the interest eats every week's takings and nothing is left for those after them.
    const gone = c.ledger.cash, more = Math.round(siteWorth(c) * 3) + c.ledger.revolver;
    post(c.ledger, { disposal: gone + more, cash: -gone, revolver: -more }, c.cf, 'operating');
    const others = s.rivals!.filter((r) => r !== c).map(keyOf), holding = { ...s.personal.portfolio!.bonds[b.id] }, stake = s.personal.portfolio!.shares[key].cost;
    let weeks = 0, inDefault = 0;
    const gains = s.personal.portfolio!.gains;
    while (keyOf(c) === key && weeks < 30) { advanceTick(s); checkBooks(s); weeks++; if (keyOf(c) === key && c.credit!.grade === D) inDefault++; }
    expect(inDefault).toBe(F.windUpWeeks);
    expect(keyOf(c)).toBe(`${key} II`);
    expect(s.exceptions.some((e) => e.text === `${key} failed`)).toBe(true);
    // Whatever the bond did not pay back is a realised loss, and the shares are worth nothing.
    expect(s.personal.portfolio!.bonds[b.id]).toBeUndefined();
    expect(s.personal.portfolio!.shares).toEqual({});
    expect(s.personal.portfolio!.gains - gains).toBe(-holding.cost - stake);
    expect(s.capital!.closed.find((x) => x.id === b.id)).toMatchObject({ how: 'defaulted', lossFace: b.face });
    expect(s.rivals!.filter((r) => r !== c).map(keyOf)).toEqual(others);
    expect(holdersOf(s, `${key} II`)).toMatchObject({ personal: 0, founder: 0, public: true });
    expect(c.ledger).toMatchObject({ revolver: 0, overdraft: 0, bonds: 0, bondInterest: 0, taxLoan: 0 });
    advance(s, 60);
    checkBooks(s);
    expect(keyOf(c)).toBe(`${key} II`);
    expect(c.ledger.overdraft).toBe(0);
    expect([successorName('Arden Tech'), successorName('Arden Tech II'), successorName('Arden Tech IX'), successorName('Arden Tech X'), successorName('Arden Tech 11')]).toEqual(['Arden Tech II', 'Arden Tech III', 'Arden Tech X', 'Arden Tech 11', 'Arden Tech 12']);
  });

  it('C9b shares what is left of a sound company by the waterfall, and hands its plants and stock on whole', () => {
    const { s, b, c, key } = doomed();
    post(c.ledger, { incomeTax: 40_000_00, taxesDuePriorYear: -40_000_00 });
    const w = waterfallOf(c), claims = -(c.ledger.revolver + c.ledger.overdraft + c.ledger.taxLoan + c.ledger.taxesDuePriorYear + c.ledger.taxesPayable + c.ledger.bonds + c.ledger.bondInterest);
    expect(w.left).toBe(w.pot - claims);
    const x = listingOf(s, key)!, mine = Math.floor(Number((BigInt(w.left) * 10_000n) / BigInt(x.shares)));
    const sites = JSON.stringify(realmSitesOf([c], 3)), counts = c.facilities.map((f) => f.count), cash = s.personal.cash, taxes = s.gov!.taxesReceived;
    const p = s.personal.portfolio!, cost = p.bonds[b.id].cost + p.shares[key].cost, coupons = p.coupons, taxOwed = w.paid.taxesDuePriorYear! + w.paid.taxesPayable!;
    const secured = -(c.ledger.revolver + c.ledger.overdraft), total = money(s);
    windUpRival(s, c, s.tick);
    checkBooks(s);
    expect(money(s)).toBe(total - secured - taxOwed);
    expect(s.gov!.taxesReceived - taxes).toBe(taxOwed);
    expect(s.personal.cash - cash).toBe(500_000_00 + (p.coupons - coupons) + mine);
    expect(p.gains).toBe(500_000_00 + mine - cost);
    // The successor: same plants, new books, and the checks every company has to pass.
    expect(JSON.stringify(realmSitesOf([c], 3))).toBe(sites);
    expect(c.facilities.map((f) => f.count)).toEqual(counts);
    const hauls = [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])], lanes = hauls.filter((l) => l.owner === keyOf(c));
    expect(hauls.some((l) => l.owner === key)).toBe(false);
    expect(c.ledger.ppe).toBe([...c.facilities, ...lanes].reduce((a, f) => a + f.book, 0));
    expect(c.ledger.ppe).toBe(w.buildings);
    const stock = Object.values(c.inv).reduce((a, h) => a + h!.cost, 0) + Object.values(c.wip ?? {}).reduce((a, h) => a + h!.cost, 0)
      + c.facilities.flatMap((f) => f.crop ?? []).reduce((a, h) => a + h.cost, 0);
    expect(c.ledger.inventory).toBe(stock);
    expect(c.ledger.cash).toBeGreaterThan(0);
    advance(s, 24);
    checkBooks(s);
  });

  it('C10 settles a public company at a reset: lenders, tax, bonds at par, then every shareholder, and taxes only the founder\'s part', () => {
    const s = listed(150_000, 50_000);
    expect(issueBond(s, order(1_000_000, 625))).toBeNull();
    advance(s, 5);
    const x = listingOf(s)!, l = s.ledger, r = s.founder!.run;
    const p = resetPreview(s), left = l.cash - p.debts, outside = Number((BigInt(left) * BigInt(x.held.pool)) / BigInt(x.shares));
    expect(p).toMatchObject({ proceeds: left, outside, founderPart: left - outside, bondsPaid: 1_000_000_00 - l.bondInterest, shortfall: 0, securities: s.personal.portfolio!.ownSales });
    // The tax falls on the cash the founder would hold, their own included, above what their skills let them keep.
    expect(r.grant ?? 0).toBe(0);
    expect(p.tax).toBe(exitTax(Math.max(0, s.personal.cash) + left - outside, restartAllowance(s.founder!.skills), s.founder!.taxedCash ?? 0));
    const pool = s.capital!.pool.cash, cash = s.personal.cash, bonds = p.bonds;
    expect(resetCompany(s, { injection: 0 })).toBeNull();
    checkBooks(s);
    expect(s.capital!.pool.cash - pool).toBe(outside + bonds);
    expect(s.personal.cash - cash).toBe(p.payout);
    expect(s.capital!.closed.at(-1)).toMatchObject({ how: 'repaid', lossFace: 0 });
    expect(holdersOf(s)).toEqual({ shares: F.privateShares, founder: F.privateShares, pool: 0, personal: 0, public: false });
    // Income from the last run is not taxed twice.
    expect(resetPreview(s).tax).toBe(0);
  });

  it('C10b taxes realised securities income at the exit even with an empty company, keeps the portfolio, and lets holders lose at a shortfall', () => {
    const { s, key } = withShares();
    keeps(s, () => buyShares(s, key, 80_000));
    const p = s.personal.portfolio!;
    // A dividend and a gain, as a good year would bring.
    p.dividends += 2_000_000_00; s.personal.cash += 2_000_000_00;
    const held = JSON.stringify(p.shares);
    const first = resetPreview(s);
    const taxOn = (cash: number) => exitTax(cash, restartAllowance(s.founder!.skills), s.founder!.taxedCash ?? 0);
    expect(first).toMatchObject({ securities: 2_000_000_00, tax: taxOn(s.personal.cash + first.founderPart - first.grantBack) });
    expect(first.tax).toBeGreaterThan(0);
    const gov = s.gov!.taxesReceived;
    expect(resetCompany(s, { injection: 0 })).toBeNull();
    expect(s.gov!.taxesReceived - gov).toBe(first.tax);
    expect(JSON.stringify(s.personal.portfolio!.shares)).toBe(held);
    expect(resetPreview(s)).toMatchObject({ securities: 0, tax: 0 });
    checkBooks(s);
    p.dividends += 500_000_00; s.personal.cash += 500_000_00;
    expect(taxOn(s.personal.cash)).toBeGreaterThan(0);
    expect(resetPreview(s)).toMatchObject({ proceeds: 0, tax: taxOn(s.personal.cash), payout: -taxOn(s.personal.cash) });
    // A public company that owes more than it has: bondholders share what is left, shareholders get nothing.
    const t = listed();
    expect(issueBond(t, order(1_000_000, 625))).toBeNull();
    const gone = t.ledger.cash - 600_000_00;
    post(t.ledger, { disposal: gone, cash: -gone }, t.cf, 'operating');
    const q = resetPreview(t), owed = -t.ledger.taxesPayable - t.ledger.taxesDuePriorYear - t.ledger.revolver;
    expect(q).toMatchObject({ proceeds: 0, outside: 0, bondsPaid: 600_000_00 - owed });
    expect(resetCompany(t)).toBeNull();
    checkBooks(t);
    expect(t.capital!.closed.at(-1)!.how).toBe('defaulted');
  });

  it('C10c sells the player\'s freight lanes with the company, so the next one does not carry them', () => {
    const s = rich(), cost = 1_000_000_00;
    advance(s, 1);
    post(s.ledger, { ppe: cost, cash: -cost }, s.cf, 'investing');
    s.haul!.lanes.push({ id: s.haul!.nextLaneId++, mode: 'air', a: 0, b: 1, owner: 'you', level: 1, book: cost, accumDep: 0, opened: s.tick });
    s.haul!.net++;
    advance(s, 8);
    const worth = siteWorth(s), p = resetPreview(s);
    expect(worth).toBeGreaterThan(0);
    expect(p.assets).toBe(worth);
    expect(resetCompany(s)).toBeNull();
    expect(s.haul!.lanes).toEqual([]);
    advance(s, 2);
    expect(s.ledger).toMatchObject({ ppe: 0, accumDep: 0 });
    checkBooks(s);
  });

  it('C10d counts land and terminals: in the credit base, in a wind-up, and in what a successor takes over', () => {
    const s = rich(true);
    advance(s, 1);
    const base = siteWorth(s), port = s.cities!.findIndex((_, i) => isCoastal(s.cities![i]));
    expect(buyPlot(s, 0, 'industrial', 30)).toBeNull();
    expect(siteWorth(s)).toBeGreaterThan(base);
    const plot = siteWorth(s);
    expect(openTerminal(s, port >= 0 ? 'port' : 'airport', Math.max(0, port), { tenure: 'buy' })).toBeNull();
    expect(siteWorth(s)).toBeGreaterThan(plot);
    const p = resetPreview(s, 0, {}, true);
    expect(p.land).toBeGreaterThan(0);
    expect(waterfallOf(s).buildings).toBe(p.assets);
    expect(p.assets).toBeLessThan(resetPreview(s).assets);
    expect(p.land).toBe(resetPreview(s).land);
    // A computer-run carrier's port goes to its successor.
    const c = s.rivals![0], old = keyOf(c), cost = 1_000_000_00;
    post(c.ledger, { ppe: cost, paidIn: -cost }, c.cf, 'financing');
    s.haul!.terminals = [...(s.haul!.terminals ?? []), { id: 999, kind: 'airport', city: 0, owner: old, level: 1, book: cost, accumDep: 0, opened: s.tick }];
    windUpRival(s, c, s.tick);
    const t = s.haul!.terminals.find((x) => x.id === 999)!;
    expect(t.owner).toBe(keyOf(c));
    expect(t.owner).not.toBe(old);
    expect(t.book).toBeLessThan(cost);
    advance(s, 2);
    checkBooks(s);
  });

  it('C11 leaves a private company without bonds, lanes or securities exactly as it was', () => {
    runBot('private', (s) => {
      strategies.horizontal('F18', true)(s);
      if (s.tick % 6) return;
      const l = s.ledger, fo = s.founder!;
      const net = s.personal.cash + l.cash + l.inventory + netPpe(s) + l.land + l.revolver + l.overdraft + l.taxLoan + l.taxesPayable + l.taxesDuePriorYear;
      expect(founderNetWorth(s)).toBe(net);
      const values = s.facilities.map((f) => marketValue(s, f)), land = values.reduce((a, v) => a + saleProceeds(v.land), 0);
      const assets = Math.round(values.reduce((a, v) => a + v.shell + v.machines, 0) * K.resetAssetFloor) + land, stock = Math.round(l.inventory * K.resetInventoryFloor);
      const debts = -(l.revolver + l.overdraft + l.taxLoan + l.taxesDuePriorYear + l.taxesPayable), proceeds = Math.max(0, assets + stock + l.cash - debts), given = Math.round(proceeds * 0.3);
      const tax = exitTax(Math.max(0, s.personal.cash) + proceeds - given, restartAllowance(fo.skills), fo.taxedCash ?? 0);
      expect(resetPreview(s, 0.3)).toMatchObject({ assets, land, stock, cash: l.cash, debts, proceeds, given, tax, payout: proceeds - given - tax, outside: 0, founderPart: proceeds, grantBack: 0 });
      const c = copy(s);
      if (c.ledger.cash > 200_00) {
        expect(payDividend(c, 100_00)).toBeNull();
        expect([c.personal.cash - s.personal.cash, c.personal.dividends - s.personal.dividends, s.ledger.cash - c.ledger.cash]).toEqual([100_00, 100_00, 100_00]);
      }
      if (c.personal.cash >= 100_00) { const was = c.personal.invested; expect(inject(c, 100_00)).toBeNull(); expect(c.personal.invested - was).toBe(100_00); expect(holdersOf(c)).toMatchObject({ founder: F.privateShares, public: false }); }
      checkBooks(c);
    }, 96);
  }, 60_000);

  /** Puts the player's company deep into an overdraft it cannot leave. */
  const sinkPlayer = (s: GameState, overdraft: number) => { const c = s.ledger.cash; post(s.ledger, { disposal: c + overdraft, cash: -c, overdraft: -overdraft }, s.cf, 'operating'); };

  it('C12 winds up a player company that stays in default, without a bonus, and gives a broke founder what everyone starts with', () => {
    const s = alone({ personalCash: 640_000_00 });
    advance(s, 2);
    sinkPlayer(s, 500_000_00);
    s.founder!.run.weeksAtCap = 500; s.founder!.skills.workforce *= 1.5;
    const speed = { ...s.founder!.speed }, skills = { ...s.founder!.skills }, warned: string[] = [];
    let weeks = 0;
    while (!s.founder!.resets.length && weeks < 40) { advanceTick(s); checkBooks(s); weeks++; warned.push(...s.exceptions.map((e) => e.text).filter((e) => /^(Default|Wound up) in/.test(e))); }
    expect(weeks).toBe(F.defaultWeeks + F.windUpWeeks);
    expect(warned.length).toBe(F.defaultWeeks - 1 + F.windUpWeeks - 1);
    expect(s.founder!.resets[0]).toMatchObject({ points: 0, forced: true, payout: 0 });
    expect(s.founder!.speed).toEqual(speed);
    expect(s.founder!.skills.workforce).toBeGreaterThanOrEqual(skills.workforce);
    expect(s.exceptions.some((e) => /failed and was wound up/.test(e.text))).toBe(true);
    expect(s.ledger).toMatchObject({ cash: K.startingPersonalCash, paidIn: -K.startingPersonalCash, overdraft: 0 });
    expect(s.gov!.grantsPaid).toBe(K.startingPersonalCash);
    expect(s.personal.cash).toBe(0);
    expect(s.credit).toBeUndefined();
    // The grant stays in the company: not as a dividend, and not through another reset.
    refuses(s, () => payDividend(s, 1_00), /grant/);
    expect(resetPreview(s)).toMatchObject({ proceeds: K.startingPersonalCash, grantBack: K.startingPersonalCash, payout: 0, tax: 0 });
    advance(s, 4);
    checkBooks(s);
    const back = resetPreview(s).grantBack;
    keeps(s, () => resetCompany(s));
    expect(s.personal.cash).toBe(0);
    // A reset of the founder's own choosing hands the old grant back as far as the company can, and a new one tops them up again.
    expect(s.founder!.run.grant).toBe(K.startingPersonalCash);
    expect(s.ledger.cash).toBe(K.startingPersonalCash);
    expect(s.gov!.grantsPaid).toBe(2 * K.startingPersonalCash - back);
  });

  it('C12b gives no grant to a founder with money, and keeps a failed company going when set to rate only', () => {
    const s = alone({ personalCash: 2_000_000_00 }), own = s.personal.cash;
    sinkPlayer(s, 500_000_00);
    advance(s, F.defaultWeeks + F.windUpWeeks);
    expect(s.founder!.resets.length).toBe(1);
    expect(s.gov!.grantsPaid ?? 0).toBe(0);
    expect(s.ledger.cash).toBe(K.startingInjection);
    // A failure is an exit like any other: cash above the allowance is taxed.
    const paid = s.founder!.resets[0].tax;
    expect(paid).toBe(exitTax(own, restartAllowance(s.founder!.run.startSkills)));
    expect(paid).toBeGreaterThan(0);
    expect(s.personal.cash).toBe(own - paid - K.startingInjection);
    F.insolvency.player = 'rateOnly';
    try {
      const r = rich();
      sinkPlayer(r, 1_000_000_00);
      advance(r, 30);
      expect(r.founder!.resets).toEqual([]);
      expect(r.credit!.grade).toBe(D);
      r.founder!.run.freeIn = Number.MAX_SAFE_INTEGER; // the entry tax has its own tests
      expect(inject(r, 9_000_000_00)).toBeNull();
      advance(r, 6);
      expect(r.credit!.grade).toBeLessThan(D);
      checkBooks(r);
    } finally { F.insolvency.player = 'windUp'; }
  });

  it('C12c winds up a public player company over a missed coupon in the order of the waterfall', () => {
    const s = listed();
    expect(issueBond(s, order(1_000_000, 625))).toBeNull();
    build(s, 'F18');
    advance(s, 11);
    const gone = s.ledger.cash - 5_000_00;
    post(s.ledger, { disposal: gone, cash: -gone }, s.cf, 'operating');
    s.credit!.grade = idx('CCC');
    // Drained of cash and at its worst rating it cannot raise the coupon.
    post(s.ledger, { disposal: 400_000_00, revolver: -400_000_00 }, s.cf, 'operating');
    const taxes = -(s.ledger.taxesPayable + s.ledger.taxesDuePriorYear);
    expect(taxes).toBeGreaterThanOrEqual(0);
    let w = waterfallOf(s), p = resetPreview(s, 0, {}, true), weeks = 0;
    while (!s.founder!.resets.length && weeks < 30) { w = waterfallOf(s); p = resetPreview(s, 0, {}, true); advanceTick(s); checkBooks(s); weeks++; }
    expect(weeks).toBeLessThanOrEqual(1 + F.windUpWeeks);
    expect(p.assets).toBe(w.buildings);
    expect(p.proceeds).toBe(w.left);
    expect(p.bondsPaid).toBe((w.paid.bonds ?? 0) + (w.paid.bondInterest ?? 0));
    expect(s.capital!.bonds).toEqual([]);
    expect(holdersOf(s)).toMatchObject({ public: false, pool: 0 });
    expect(s.founder!.resets[0]).toMatchObject({ forced: true, points: 0 });
  });

  it('C14 runs ten years without a player: no rival fails, the cash hoard stays under half, and growth holds', () => {
    const run = (on: boolean, owners: number) => {
      F.rivalDividends = on; F.rivalBonds = on ? 'grow' : 'off'; F.poolToOwners = owners;
      try {
        const s = newGame(1), names = s.rivals!.map(keyOf);
        for (let t = 1; t <= 480; t++) { advanceTick(s); if (t % 48 === 0) for (const r of s.rivals!) expect(r.ledger.overdraft, `${keyOf(r)} week ${t}`).toBe(0); }
        checkBooks(s);
        expect(s.rivals!.map(keyOf)).toEqual(names);
        for (const r of s.rivals!) expect(r.ai!.rescues ?? 0).toBeLessThanOrEqual(2);
        return { cash: s.rivals!.reduce((a, r) => a + r.ledger.cash, 0), ppe: s.rivals!.reduce((a, r) => a + netPpe(r), 0) };
      } finally { F.rivalDividends = true; F.rivalBonds = 'grow'; F.poolToOwners = 1; }
    };
    expect(run(true, 1).cash).toBeLessThan(3_600_000_000_00);
    // Growth is compared with nobody spending the dividends: owner households buy more once they are paid, and companies build for it.
    const on = run(true, 0), off = run(false, 0);
    expect(on.cash).toBeLessThan(3_600_000_000_00);
    // Was 10%. A few high-turnover products are now priced lower by computer-run makers, which leaves them less to grow on
    // once they also pay dividends: 12% apart after ten years.
    expect(Math.abs(on.ppe / off.ppe - 1)).toBeLessThan(0.15);
  }, 120_000);

  it('C15 rates computer-run companies on their figures from the start, so buying their bonds before the first scored rating is no free gain', () => {
    for (const seed of [1, 2]) {
      const s = newGame(seed, { personalCash: 40_000_000_00 }), start: { id: number; cost: number; week: number; bp: number }[] = [];
      const lot = 100_000_00;
      for (let t = 1; t <= 120; t++) {
        advanceTick(s);
        if (t < F.provisionalWeeks) for (const b of s.capital!.bonds) if (b.issued === t && b.held.pool >= lot) {
          const cash = s.personal.cash;
          expect(buyBond(s, b.id, lot)).toBeNull();
          start.push({ id: b.id, cost: cash - s.personal.cash, week: t, bp: b.couponBp });
        }
      }
      expect(start.length).toBeGreaterThan(5);
      for (const x of start) {
        const coupon = Math.round((lot * x.bp) / 40000), paid = coupon * Math.floor((s.tick - s.capital!.bonds.find((b) => b.id === x.id)!.issued) / 12);
        const gain = bondTradeQuote(s, x.id, lot, 'sell').cash + paid - x.cost;
        expect(gain, `bond ${x.id} of seed ${seed}`).toBeLessThan((lot * x.bp * (s.tick - x.week)) / 10000 / 48 + lot * 0.01);
      }
      for (const r of s.rivals!) expect(r.credit!.provisional).toBe(false);
    }
    const r = newGame(1).rivals![0];
    expect(plannedEbit(r)).toBeGreaterThan(0);
    expect(plannedEbit(newGame(1))).toBe(0);
  });

  it('C16 gives a save from before shares its listings, and its views change nothing', () => {
    const s = newGame(1);
    advance(s, 15);
    const book = s.capital!, costs = book.listings.reduce((a, x) => a + x.poolCost, 0);
    book.listings = []; book.pool.contributed -= costs;
    linkRealm(s);
    checkBooks(s);
    advance(s, 2);
    expect(s.capital!.listings.map((x) => x.key)).toEqual(companiesOf(s).map(keyOf));
    const before = JSON.stringify(s), key = keyOf(s.rivals![0]);
    shareBoard(s); shareQuote(s, key, 100); shareTradeQuote(s, key, 100, 'buy'); ipoPreview(s, { newShares: 1, founderShares: 0 }); buybackQuote(s, 1); followOnQuote(s, 1); founderSaleQuote(s, 1);
    portfolioView(s); poolView(s); holdersOf(s, key); creditView(s); resetPreview(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(shareBoard(s).length).toBe(s.rivals!.length);
    const pool = poolView(s)!;
    expect(pool.assets).toBe(pool.cash + pool.bondsAtCost + pool.sharesAtCost);
    expect(equity(s.rivals![0].ledger)).toBeGreaterThan(0);
    expect(equityValue(s.rivals![0])).toBe(listingOf(s, key)!.fair);
  });

  it('C17 returns 6% to 11% a year on a typical rival share held for five or ten years, and asks more of shares than of bonds and of weak companies than of strong', () => {
    const all = histories(), hold = (weeks: number) => {
      const xs: number[] = [];
      for (const { rivals } of all) for (const r of rivals) for (let from = 0; from + weeks <= WEEKS; from += 48) xs.push(yearly(r.slice(from, from + weeks).reduce((a, g) => a * g, 1) * (1 - ROUND_TRIP), weeks));
      return xs.sort((a, b) => a - b)[xs.length >> 1];
    };
    for (const weeks of [240, 480]) { expect(hold(weeks), `${weeks} weeks`).toBeGreaterThan(0.08); expect(hold(weeks), `${weeks} weeks`).toBeLessThan(0.11); }
    // The same for all rivals together, each at its size.
    for (const { market } of all) { const y = yearly(market.reduce((a, g) => a * g, 1), WEEKS); expect(y).toBeGreaterThan(0.04); expect(y).toBeLessThan(0.11); }
    F.grades.slice(0, 6).forEach((g, i) => { for (const term of F.bondTerms) expect(requiredBp(i as Grade, term)).toBeLessThan(g.returnBp); });
    for (const term of F.bondTerms) { expect(requiredBp(0, term)).toBeGreaterThanOrEqual(500); expect(requiredBp(idx('BB'), term)).toBeLessThanOrEqual(850); }
    // The same company costs less with a weaker rating, so what it earns is a higher return.
    const r = copy(newGame(1)).rivals![0], price = (grade: Grade) => { r.credit!.grade = grade; delete r.credit!.target; return fairValue(r); };
    for (let g = 1; g <= 6; g++) expect(price(g as Grade)).toBeLessThan(price((g - 1) as Grade));
  }, 120_000);

  it('C18 gives no calendar strategy an edge over holding: not dividends, tax season, the year or the business cycle', () => {
    const all = histories(), TOLERANCE = 0.005;
    // The average log return of the whole market in each week; week w runs from close w to close w + 1.
    const market = Array.from({ length: WEEKS }, (_, w) => all.reduce((a, h) => a + Math.log(h.market[w]), 0) / all.length);
    /** Yearly gain over holding from owning shares only in some weeks of a cycle, paying the spread each time; the money waits idle or in the safest bond. */
    const edge = (cycle: number, from: number, weeks: number, park: number) => {
      const used = Math.floor(WEEKS / cycle) * cycle;
      let own = 0, hold = 0;
      for (let w = 0; w < used; w++) { const inside = (w - from + cycle) % cycle < weeks; hold += market[w]; own += inside ? market[w] : Math.log(1 + park) / 48; }
      own += (used / cycle) * Math.log(1 - ROUND_TRIP - (park ? 2 * F.bondHalfSpread : 0));
      return Math.exp((own * 48) / used) - Math.exp((hold * 48) / used);
    };
    for (const park of [0, requiredBp(0, 240) / 10000]) {
      // Buy the week before the quarterly dividends and sell the week after them.
      expect(edge(12, 10, 2, park), 'dividends').toBeLessThan(TOLERANCE);
      // Sell before the year's tax bill locks and buy back once it is paid.
      expect(edge(48, 4, 42, park), 'tax season').toBeLessThan(TOLERANCE);
      // Own shares only while the economy is rising.
      expect(edge(K.macroPeriodTicks, 108, 72, park), 'business cycle').toBeLessThan(TOLERANCE);
      // Even the best window anyone could pick with hindsight.
      for (const cycle of [12, 48, K.macroPeriodTicks]) for (let from = 0; from < cycle; from += 2) for (let weeks = 1; weeks < cycle; weeks += 2)
        expect(edge(cycle, from, weeks, park), `buy in week ${from} of ${cycle}, hold ${weeks}`).toBeLessThan(TOLERANCE);
    }
  }, 120_000);
});

describe('stage T: takeovers, tender offers and the restart grant', () => {
  /** Buys up to exactly half of a company, a tenth a week. */
  const toHalf = (s: GameState, key: string) => { const x = listingOf(s, key)!; buyUp(s, key, Math.floor(x.shares / 2) - x.held.personal); advance(s, 1); };
  /** A realm with every computer-run company and a player with this much money, in dollars. */
  const tycoon = (personal: number, company: number, seed = 1, spans?: number) => newGame(seed, { personalCash: (personal + company) * 100, injection: company * 100, spans });

  it('T1 sets off a takeover exactly past half, only when it is confirmed, and does what the preview said', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!;
    toHalf(s, key);
    expect(x.held.personal * 2 === x.shares || x.held.personal * 2 === x.shares - 1).toBe(true);
    checkBooks(s);
    expect(s.rivals).toContain(c);
    const n = 1;
    expect(shareTradeQuote(s, key, n, 'buy')).toMatchObject({ takeover: true, error: null });
    refuses(s, () => buyShares(s, key, n), /Confirm the takeover/);
    const frozen = JSON.stringify(s), v = takeoverPreview(s, key, n);
    expect(JSON.stringify(s)).toBe(frozen);
    expect(v.error).toBeNull();
    const before = money(s), equityBefore = equity(s.ledger), invested = s.personal.invested, price = v.deal!.price;
    expect(price).toBeGreaterThanOrEqual((fairValue(c) / x.shares) * (1 + F.shareHalfSpread));
    expect(buyShares(s, key, n, { confirmTakeover: true })).toBeNull();
    checkBooks(s);
    const deal = s.capital!.takeovers![0];
    expect(deal).toEqual(v.deal);
    // Everyone else is paid the same per share; the founder's own shares go into the company at that price.
    expect(deal.toPool).toBe(Math.ceil(price * (x.shares - x.held.personal)));
    expect(deal.cash + deal.credit + deal.loan).toBe(deal.toPool);
    expect(money(s) - before).toBe(deal.credit + deal.loan);
    expect(equity(s.ledger) - equityBefore).toBe(deal.contributed);
    expect(s.personal.invested - invested).toBe(deal.contributed);
    expect(s.personal.portfolio!.shares).toEqual({});
    // The company is gone.
    expect(s.rivals).toEqual([]);
    expect(s.capital!.listings.map((y) => y.key)).toEqual(['you']);
    advance(s, 60);
    checkBooks(s);
  });

  it('T2 finances what cash cannot pay, and marks down a buyer who borrows too much', () => {
    const s = tycoon(100_000_000, 2_000_000), key = keyOf(s.rivals!.at(-3)!), target = s.rivals!.at(-3)!;
    expect(key).toBe('Vantage Property');
    advance(s, 4);
    // The company also has a bond out, which the buyer takes over.
    expect(issueBond(target, { face: 1_000_000_00, termTicks: 240, couponBp: bondQuote(target, order(0, 0)).floorBp, mode: 'partial' })).toBeNull();
    const bond = bondsOf(s, key).at(-1)!;
    keeps(s, () => buyBond(s, bond.id, 100_000_00));
    toHalf(s, key);
    expect(s.credit).toMatchObject({ grade: BBB, provisional: true });
    const was = { ...target.ledger }, count = target.facilities.reduce((a, f) => a + countOf(f), 0), v = takeoverPreview(s, key, 10);
    expect(buyShares(s, key, 10, { confirmTakeover: true })).toBeNull();
    checkBooks(s);
    const deal = s.capital!.takeovers![0], l = s.ledger;
    expect(deal.loan).toBeGreaterThan(10_000_000_00);
    expect(deal.rate).toBeCloseTo(K.baseRate + K.revolverSpread, 10);
    expect(-l.acquisitionLoan).toBe(deal.loan);
    expect(debtOf(s)).toBe(v.debtAfter);
    // The debt counts at once, provisional or not.
    expect(s.credit!.provisional).toBe(false);
    expect(s.credit!.grade).toBeGreaterThan(BBB);
    expect(v.gradeAfter).toBe(s.credit!.grade);
    expect(creditAvailable(s)).toBe(0);
    refuses(s, () => payDividend(s, 100_00), /do not allow/);
    // Everything came across: buildings, bonds, taxes. Assets stand at what was paid for them.
    expect(s.facilities.reduce((a, f) => a + countOf(f), 0)).toBe(count);
    expect(l.bonds).toBe(was.bonds);
    expect(bondsOf(s).map((b) => b.id)).toContain(bond.id);
    expect(l.taxesPayable + l.taxesDuePriorYear).toBe(was.taxesPayable + was.taxesDuePriorYear);
    expect(l.ppe + l.accumDep).toBe(s.facilities.reduce((a, f) => a + f.book - f.accumDep, 0));
    expect(l.ppe + l.inventory + l.goodwill + was.cash - deal.assumed).toBe(deal.toPool + deal.contributed);
    // Own bonds can be sold, not bought.
    refuses(s, () => buyBond(s, bond.id, 1_000_00), /own company/);
    keeps(s, () => sellBond(s, bond.id, 100_000_00));
    // Bought buildings run as a block: they can be sold in part and not rebuilt one by one.
    const f = s.facilities.reduce((a, b) => (countOf(b) > countOf(a) ? b : a)), n = countOf(f);
    refuses(s, () => upgrade(s, f.id), /run as one/);
    refuses(s, () => divest(s, f.id, n + 1), /how many/);
    const load = complexity(s).ratio;
    expect(divest(s, f.id, Math.floor(n / 2))).toBeNull();
    checkBooks(s);
    expect(countOf(f)).toBe(n - Math.floor(n / 2));
    expect(complexity(s).ratio).toBeLessThan(load);
    expect(l.ppe + l.accumDep).toBe(s.facilities.reduce((a, g) => a + g.book - g.accumDep, 0));
    // Paying the loan down, by hand and week by week.
    const owed = -l.acquisitionLoan, spare = Math.min(l.cash, 1_000_000_00);
    keepsButDebt(s, () => repayTakeoverLoan(s, spare));
    expect(-l.acquisitionLoan).toBe(owed - spare);
    advanceTick(s);
    checkBooks(s);
    expect(-l.acquisitionLoan).toBe(owed - spare - Math.round((owed - spare) / F.acquisitionTicks));
    // A company in default cannot buy another.
    s.credit!.grade = D;
    const other = keyOf(s.rivals![0]), y = listingOf(s, other)!;
    y.held.personal = Math.floor(y.shares / 2); y.held.pool -= y.held.personal;
    s.personal.cash = 1e13;
    expect(shareTradeQuote(s, other, 10, 'buy')).toMatchObject({ takeover: true, error: expect.stringMatching(/in default/) });
  }, 60_000);

  it('T3 lets the buyer make the deal no cheaper by selling first', () => {
    const price = (sellFirst: boolean) => {
      const { s, c, key } = withShares(), x = listingOf(s, key)!;
      toHalf(s, key);
      advance(s, 12);
      if (sellFirst) { keeps(s, () => sellShares(s, key, Math.floor(x.shares * 0.3))); expect(x.mid).toBeLessThan(fairValue(c) / x.shares); }
      return { price: takeoverPrice(s, key), fair: (fairValue(c) / x.shares) * (1 + F.shareHalfSpread) };
    };
    const calm = price(false), pushed = price(true);
    expect(pushed.price).toBe(calm.price);
    expect(pushed.price).toBeGreaterThanOrEqual(pushed.fair);
  });

  it('T4 lets a player take over a real company and the realm go on for five years, to the cent and the same every time', () => {
    const run = (weeks: number, reload = -1) => {
      let s = tycoon(120_000_000, 40_000_000, 1, 600);
      advance(s, 8);
      toHalf(s, 'Vantage Property');
      expect(buyShares(s, 'Vantage Property', 5, { confirmTakeover: true })).toBeNull();
      expect(s.rivals!.length).toBe(11);
      for (let t = 1; t <= weeks; t++) {
        advanceTick(s);
        checkBooks(s);
        for (const c of companiesOf(s)) for (const h of Object.values(c.inv)) expect(h!.qty >= 0 && Number.isFinite(h!.cost)).toBe(true);
        if (t === reload) s = copy(s);
        if (s.ledger.taxesDuePriorYear < 0) payTaxes(s);
      }
      return s;
    };
    const s = run(240);
    // The bought buildings really work for the new owner.
    expect(s.founder!.resets).toEqual([]);
    expect(s.facilities.length).toBeGreaterThan(0);
    expect(statementsBetween(s.history[0], s.history.at(-1)!).income.revenue).toBeGreaterThan(10_000_000_00);
    expect(JSON.stringify(packState(run(60, 20)))).toBe(JSON.stringify(packState(run(60))));
  }, 240_000);

  it('T5 opens a product to new makers once its last computer-run one is taken over', () => {
    const s = tycoon(900_000_000, 200_000_000), made = () => new Set(s.rivals!.flatMap((c) => c.facilities.map((f) => f.recipe)));
    const before = made();
    advance(s, 2);
    for (const key of ['Vantage Property', 'Lumen Property']) { toHalf(s, key); expect(buyShares(s, key, 5, { confirmTakeover: true })).toBeNull(); checkBooks(s); }
    const lost = [...before].filter((id) => !made().has(id));
    expect(lost.length).toBeGreaterThan(0);
    for (const id of lost) { expect(s.realmMakers![id]).toBeUndefined(); expect(s.orphaned![id]).toBe(s.tick); }
    // The new owner closes them all: nobody makes these goods until a rival steps in.
    for (const f of [...s.facilities]) expect(divest(s, f.id)).toBeNull();
    checkBooks(s);
    for (let t = 0; t < K.aiEntryDelayTicks + 12; t++) { advanceTick(s); checkBooks(s); }
    const now = made();
    expect(lost.some((id) => now.has(id))).toBe(true);
    // A realm with no computer-run company left still runs.
    s.rivals = []; s.capital!.listings = s.capital!.listings.filter((x) => x.key === 'you'); s.capital!.bonds = s.capital!.bonds.filter((b) => b.issuer === 'you');
    F.checks = false;
    try { advance(s, 8); } finally { F.checks = true; }
  }, 120_000);

  it('T6 pays a founder whose company is taken over, and starts them again by the ordinary reset', () => {
    const build2 = () => {
      const s = listed(150_000, 100_000), r = blankCompany(s, 'Bidder Co', 'MANUFACTURING_LOGISTICS');
      post(r.ledger, { cash: 3_000_000_00, paidIn: -3_000_000_00 }, r.cf, 'financing');
      r.history.push({ tick: s.tick, ledger: { ...r.ledger }, cf: { ...r.cf } });
      r.tick = s.tick;
      s.rivals = [r];
      ensureCapital(s);
      return { s, r };
    };
    const { s, r } = build2();
    expect(bidRefusal(s, 'Bidder Co')).toMatch(/do not take over/);
    F.aiTakeovers = true;
    try {
      refuses(s, () => sellToBidder(s, 'Bidder Co'), /still holds more than half/);
      advance(s, 12);
      expect(build(s, 'F18', 0, { tenure: 'buy' })).toBeNull();
      const x = listingOf(s)!;
      keeps(s, () => sellFounderShares(s, Math.floor(x.held.founder * 0.4)));
      expect(x.held.founder * 2).toBeLessThan(x.shares);
      const cash = s.personal.cash, price = takeoverPrice(s, 'you'), founder = x.held.founder, pool = s.capital!.pool.cash, toPool = Math.ceil(price * x.held.pool), was = { ...s.ledger }, sites = s.facilities.length;
      const invested = s.personal.invested - s.founder!.run.startInvested, taken = s.personal.dividends - s.founder!.run.startDividends;
      expect(sellToBidder(s, 'Bidder Co')).toBeNull();
      checkBooks(s);
      const deal = s.capital!.takeovers!.at(-1)!, reset = s.founder!.resets.at(-1)!;
      expect(deal).toMatchObject({ buyer: 'Bidder Co', target: 'you', toFounder: Math.ceil(price * founder), toPool });
      expect(s.capital!.pool.cash - pool).toBe(toPool);
      expect(deal.loan).toBeGreaterThan(0);
      const tax = exitTax(cash + deal.toFounder, restartAllowance(s.founder!.run.startSkills));
      expect(invested + taken).toBeGreaterThanOrEqual(0);
      expect(reset).toMatchObject({ soldTo: 'Bidder Co', eligible: true, tax });
      expect(reset.points).toBeCloseTo(K.resetConversion * reset.growth, 12);
      expect(reset.forced).toBeUndefined();
      expect(s.personal.cash + s.ledger.cash).toBe(cash + deal.toFounder - tax);
      expect(s.ledger).toMatchObject({ cash: K.startingInjection, paidIn: -K.startingInjection });
      expect(holdersOf(s)).toMatchObject({ public: false, founder: F.privateShares, pool: 0 });
      // The bidder has the buildings, on leased land, and carries on.
      expect(r.facilities.reduce((a, f) => a + countOf(f), 0)).toBeGreaterThanOrEqual(sites);
      expect(r.facilities.every((f) => f.land === undefined && f.machines === undefined)).toBe(true);
      expect(r.ledger.land).toBe(0);
      expect(r.ledger.taxesPayable + r.ledger.taxesDuePriorYear).toBe(was.taxesPayable + was.taxesDuePriorYear);
      advance(s, 60);
      checkBooks(s);
    } finally { F.aiTakeovers = false; }
  });

  it('T7 takes more shares in a tender offer the more it pays, never above what was asked, and moves every cent', () => {
    const got = [0, 0.05, 0.1, 0.2, 0.3, 0.5].map((premium) => {
      const s = listed();
      advance(s, 12);
      const h = holdersOf(s)!, q = buybackQuote(s, h.pool, premium), cash = s.ledger.cash;
      expect(q.price / q.market).toBeCloseTo(1 + premium, 9);
      keeps(s, () => buyback(s, h.pool, premium));
      expect(cash - s.ledger.cash).toBe(q.cash);
      expect(h.shares - holdersOf(s)!.shares).toBe(q.taken);
      return q.taken / h.pool;
    });
    for (let i = 1; i < got.length; i++) expect(got[i]).toBeGreaterThan(got[i - 1]);
    expect(got[0]).toBeCloseTo(0.05, 2);
    expect(got.at(-1)).toBe(1);
    // Fewer asked for than handed in; a premium that cannot be; and a founder back over half.
    const s = listed(150_000, 150_000);
    advance(s, 12);
    keeps(s, () => sellFounderShares(s, 160_000));
    advance(s, 12);
    const x = listingOf(s)!;
    expect(x.held.founder * 2).toBeLessThan(x.shares);
    refuses(s, () => buyback(s, 1_000, 0.6), /premium/);
    refuses(s, () => buyback(s, 1_000, -0.1), /premium/);
    expect(buybackQuote(s, 1_000, 0.5).taken).toBe(1_000);
    keeps(s, () => buyback(s, 200_000, 0.5));
    expect(x.held.founder * 2).toBeGreaterThan(x.shares);
  });

  it('T8 hands in another founder\'s shares from a tenth over the market, and never leaves them with a majority by accident', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!;
    buyUp(s, key, Math.floor(x.shares * 0.3));
    advance(s, 1);
    expect(tenderedAt(x, 0.09).holder).toBe(0);
    expect(tenderedAt(x, 0.1).holder).toBe(x.held.personal);
    const n = Math.floor(x.shares * 0.1), q = buybackQuote(c, n, 0.1), cash = s.personal.cash, mine = x.held.personal;
    expect(q.fromHolder).toBe(Math.floor((n * mine) / q.offered));
    keeps(s, () => buyback(c, n, 0.1, s));
    expect(s.personal.cash - cash).toBe(q.holderCash);
    expect(mine - x.held.personal).toBe(q.fromHolder);
    // Held at 49%, cancelling other people's shares would make a majority: refused.
    buyUp(s, key, Math.floor(x.shares * 0.49) - x.held.personal);
    advance(s, 12);
    refuses(s, () => buyback(c, x.shares, 0.09, s), /more than half/);
  });

  it('T9 grants a failed founder what everyone starts with less cash, securities and all tuition', () => {
    const grant = (o: { cash?: number; study?: boolean; shares?: boolean }) => {
      const s = o.shares ? withShares().s : alone();
      if (o.study) {
        s.personal.cash = 1_000_000_00;
        expect(enroll(s, 'TECH_SOFTWARE')).toBeNull();
        s.founder!.study!.ticksLeft = 1; studyStep(s);
        expect(enroll(s, 'FINANCIAL_SERVICES', SECURITIES)).toBeNull();
        expect(tuitionPaid(s)).toBe(40_000_00);
        // A save from before the total was kept works out the same figure.
        const old = copy(s); delete old.founder!.tuition;
        expect(tuitionPaid(old)).toBe(40_000_00);
      }
      if (o.shares) keeps(s, () => buyShares(s, 'Quiet Co', 10_000));
      s.personal.cash = o.cash ?? 0;
      post(s.ledger, { disposal: s.ledger.cash, cash: -s.ledger.cash }, s.cf, 'operating'); // the company is left with nothing
      const held = portfolioView(s).worth, due = restartGrant(s);
      expect(due).toBe(Math.max(0, K.startingPersonalCash - (o.cash ?? 0) - held - tuitionPaid(s)));
      expect(resetCompany(s, { forced: true })).toBeNull();
      expect(s.founder!.run.grant ?? 0).toBe(due);
      expect(s.ledger.cash + s.personal.cash).toBe(due + (o.cash ?? 0) - s.founder!.resets.at(-1)!.tax);
      checkBooks(s);
      return due / 100;
    };
    expect(grant({})).toBe(700_000);
    expect(grant({ cash: 100_000_00, study: true })).toBe(560_000);
    const withStock = grant({ cash: 50_000_00, shares: true });
    expect(withStock).toBeGreaterThan(0);
    expect(withStock).toBeLessThan(650_000);
    expect(grant({ cash: 900_000_00 })).toBe(0);
  });

  it('T10 writes goodwill off and pays the loan back in full on time', () => {
    const c = firm({ cash: 10_000_000 });
    post(c.ledger, { goodwill: 1_000_001, acquisitionLoan: -1_000_001 });
    c.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: 0.07 };
    c.goodwillWeekly = Math.ceil(1_000_001 / F.goodwillTicks);
    const assets = totalAssets(c.ledger);
    for (let t = 0; t < F.goodwillTicks; t++) { acquisitionWeek(c); assertBalanced(c.ledger); }
    expect(c.ledger).toMatchObject({ goodwill: 0, acquisitionLoan: 0 });
    expect(c.takeoverLoan).toBeUndefined();
    expect(totalAssets(c.ledger)).toBeLessThan(assets - 2_000_002);
  });
});
