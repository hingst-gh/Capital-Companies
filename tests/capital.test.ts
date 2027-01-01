import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { BBB, D, F, GRADE_NAMES, SHARE as SH, gradeFrom, ltvMult, revolverSpread } from '../src/data/finance.ts';
import type { Grade } from '../src/data/finance.ts';
import {
  advance, advanceTick, assertBalanced, assertCapitalConserved, blankCompany, bondBoard, bondQuote, bondTradeQuote, bondsOf, buyBond, callBond, callQuote, debtRoom, ensureCapital,
  founderNetWorth, issueBond as offerBond, payDividend, poolView, portfolioView, recoveryShare, repay, requiredBp, resetPreview, sellBond, statementsBetween, waterfallOf,
  borrow, build, companiesOf, creditAssets, creditAvailable, creditLimit, creditView, keyOf, linkRealm, upgradeSave,
  marketValue, netPpe, newCreditFile, newGame, newLedger, notchesOf, packState, payTaxes, post, ratingOf, rerate, resetCompany, scoreOf,
  SECURITIES, bookRights, buyShares, buyback, buybackQuote, coursesOpen, enroll, equity, equityValue, exitTax, restartAllowance, fairValue, followOn, followOnQuote, founderSaleQuote, goPublic, holdersOf, inject,
  ipoGates, ipoPreview, listingOf, ownersWillFund, plannedEbit, realmSitesOf, realizedOf, rivalStep, runBot, sellFounderShares, sellShares, shareBoard, shareQuote,
  shareTradeQuote, computerRun, takeOver, takeoverRefusal, acquisitionWeek, bidRefusal, complexity, countOf, debtOf, divest, repayTakeoverLoan, restartGrant, sellToBidder, takeoverPreview, takeoverPrice, tenderedAt, totalAssets, tuitionPaid, upgrade, saleProceeds, siteWorth, buyPlot, isCoastal, openTerminal, strategies, studyStep, successorName, windUpRival,
} from '../src/engine/index.ts';
import { blockedGrowth, cashUse, forSale, reserveOf, rivalPayouts, sharesForMoney, splitPayment } from '../src/engine/index.ts';
import { heldBondQuote, heldBondsOf, heldBondsWorth, lendsTo, offersOf, quarterCoupon, sellHeldBond, setBondOrder, settleOffers, shareOut, withdrawOffer } from '../src/engine/index.ts';
import { entryTax, founderOf, nameOf, nameOfId, shareOrderPreview } from '../src/engine/index.ts';
import * as E from '../src/engine/index.ts';
import type { BondOrder, BondStandingOrder, Facility, GameState, LandHolding, Plot, World } from '../src/engine/index.ts';
import { LAND, homeDistrict } from '../src/data/land.ts';
import type { DistrictId } from '../src/data/cities.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';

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
  return companiesOf(s).reduce((a, c) => a + c.ledger.cash, 0) + s.personal.cash + pool.cash + pool.distributed - pool.contributed - (s.gov?.grantsPaid ?? 0) + (s.founder?.run.entryTaxPaid ?? 0)
    + (s.capital!.others ?? 0) + (s.rivals ?? []).reduce((a, r) => a + r.personal.cash, 0);
}
/** The id of the first company with this name. */
const idOf = (s: GameState, name: string): string => keyOf(companiesOf(s).find((c) => nameOf(c) === name)!);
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
    expect(ratingOf(s)).toMatchObject({ key: keyOf(s) });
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
/** Offers a bond and sells it at once, for tests of what comes after a sale. In the game it sells in the next week (stage O). What nobody buys is withdrawn. */
function issueBond(s: GameState, o: BondOrder, realm = s): string | null {
  const refused = offerBond(s, o);
  if (refused) return refused;
  const id = s.capital!.offers!.at(-1)!.id, bonds = s.capital!.bonds.length;
  settleOffers(realm, realm.tick);
  withdrawOffer(s, id);
  return s.capital!.bonds.length > bonds ? null : 'Nobody bought it';
}
/** The realm with an outside company that has sold one bond, for trading tests. */
function withIssuer(couponBp = 625, face = 2_000_000): { s: GameState; c: GameState; id: number } {
  const s = rich();
  const c = blankCompany(s, 'Issuer Co', 'MANUFACTURING_LOGISTICS');
  post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  ensureCapital(s);
  expect(issueBond(c, order(face, couponBp), s)).toBeNull();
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
      expect(issueBond(c, order(100_000, floorBp, 'all', term), s)).toBeNull();
      const b = bondsOf(s, idOf(s, 'Issuer Co')).at(-1)!;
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
    expect(at()).toMatchObject({ error: null, note: expect.stringMatching(/would buy \$2,600,000/) });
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
    expect(b.issuer).not.toBe(keyOf(s));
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
        if (t % 12 === 2) act(() => offerBond(s, { face: 200_000_00, termTicks: t % 24 === 2 ? 240 : 480, couponBp: bondQuote(s, order(0, 0, 'all', t % 24 === 2 ? 240 : 480)).floorBp + 25, mode: 'partial' }));
        if (t % 48 === 30) act(() => callBond(s, bondsOf(s)[0]?.id ?? 0));
        if (t % 4 === 3) for (const b of bondBoard(s).filter((x) => x.issuer !== keyOf(s)).slice(-3)) {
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
    const a = run(253); // the first ones are sold in week 13, the week after they are offered
    expect(a.trades).toBeGreaterThan(80);
    expect(a.both).toBeGreaterThan(200);
    expect(a.s.capital!.closed.some((x) => x.issuer !== keyOf(a.s) && x.how === 'repaid')).toBe(true);
    // The same actions give the same realm, also through a save halfway.
    expect(JSON.stringify(packState(run(120, 60).s))).toBe(JSON.stringify(packState(run(120).s)));
  });

  it('B12 gives an old save its bond accounts and a pool', () => {
    const s = newGame(1);
    advance(s, 5);
    for (const c of companiesOf(s)) {
      delete c.capital; delete c.personal.portfolio;
      for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) for (const k of ['bonds', 'bondInterest', 'goodwill', 'acquisitionLoan', 'bondsHeld', 'bondIncome'] as const) delete (l as Partial<typeof l>)[k];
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
function listed(newShares = 100_000 * SH, founderShares = 0): GameState {
  const s = sound();
  s.founder!.clearances = ['ipo'];
  expect(goPublic(s, { newShares, founderShares })).toBeNull();
  checkBooks(s);
  return s;
}
/** Lets a company of the realm stand for another player's, which has no ownership limit and can be taken over. */
const asPlayers = (c: GameState): GameState => { c.kind = 'human'; return c; };
/** Puts the player's own company on the market with no share sold, so that it can pay for a takeover in shares (plan, section 18). */
const openUp = (s: GameState): GameState => { listingOf(s)!.public = true; return s; };
/** A small realm of one steady company the pool owns, for trading tests, run by the computer or standing for another player's. Nothing it earns changes. */
function withShares(player = false): { s: GameState; c: GameState; key: string } {
  const s = rich(), c = blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
  post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  if (player) asPlayers(c);
  s.rivals = [c];
  ensureCapital(s);
  checkBooks(s);
  return { s, c, key: keyOf(c) };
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
        if (t % 48 === 2) act('bond', () => offerBond(s, { face: 300_000_00, termTicks: 240, couponBp: bondQuote(s, order(0, 0)).floorBp + 25, mode: 'partial' }));
        if (!listingOf(s)!.public && t >= 97) act('ipo', () => goPublic(s, { newShares: 120_000 * SH, founderShares: 30_000 * SH }));
        else if (listingOf(s)!.public) {
          if (t % 48 === 20) act('followOn', () => followOn(s, 20_000 * SH));
          if (t % 48 === 35) act('sale', () => sellFounderShares(s, 10_000 * SH));
          if (t % 48 === 7) act('buyback', () => buyback(s, 5_000 * SH, 0.2));
          if (t % 48 === 40) act('inject', () => inject(s, 50_000_00));
        }
        if (t % 12 === 9) act('dividend', () => payDividend(s, 30_000_00));
        if (t % 4 === 3) {
          const r = shareBoard(s).filter((v) => v.key !== keyOf(s)), v = r[(t >> 2) % r.length];
          act('buyShares', () => buyShares(s, v.key, Math.min(v.roomToBuy, sharesForMoney(s, v.key, 300_000_00, 'buy'))));
          for (const h of portfolioView(s).shares) if (h.mine > 10 && (t >> 2) % 3 === 0) act('sellShares', () => sellShares(s, h.key, Math.ceil(h.mine / 3)));
          for (const b of bondBoard(s).filter((x) => x.issuer !== keyOf(s)).slice(-2)) {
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
    const pre = fairValue(s), plan = { newShares: 100_000 * SH, founderShares: 50_000 * SH }, q = ipoPreview(s, plan), cash = s.personal.cash;
    expect(q.error).toBeNull();
    keeps(s, () => goPublic(s, plan));
    expect(fairValue(s)).toBe(pre + q.companyNet);
    expect(s.personal.cash - cash).toBe(q.founderNet);
    expect(s.personal.portfolio!.ownSales).toBe(q.founderNet);
    expect(q.discount).toBeCloseTo(F.issueDiscount + F.issueDiscountFloat * q.float, 12);
    expect(q.price).toBeCloseTo((pre / q.shares) * SH * (1 - q.discount), 6);
    expect(Math.abs((pre / q.shares) * SH - F.ipoPrice)).toBeLessThan(1);
    expect(holdersOf(s)).toEqual({ shares: q.shares + 100_000 * SH, founder: q.shares - 50_000 * SH, pool: 150_000 * SH, personal: 0, public: true });
    refuses(s, () => goPublic(s, plan), /already public/);
    refuses(s, () => followOn(s, 10_000 * SH), /wait 12 weeks/);
    refuses(s, () => buyback(s, 1_000 * SH), /wait 12 weeks/);
    advance(s, 12);
    keeps(s, () => followOn(s, 10_000 * SH));
    keeps(s, () => sellFounderShares(s, 10_000 * SH));
    keeps(s, () => inject(s, 100_000_00));
    keeps(s, () => payDividend(s, 100_000_00));
    advance(s, 12);
    const before = { n: holdersOf(s)!, cash: s.ledger.cash }, b = buybackQuote(s, 20_000 * SH, 0.3);
    keeps(s, () => buyback(s, 20_000 * SH, 0.3));
    expect(before.cash - s.ledger.cash).toBe(b.cash);
    expect(holdersOf(s)).toMatchObject({ shares: before.n.shares - 20_000 * SH, pool: before.n.pool - 20_000 * SH, founder: before.n.founder });
    refuses(s, () => sellFounderShares(s, 1_000 * SH), /wait 12 weeks/);
    refuses(s, () => buyback(s, 40_000 * SH, 0.5), /next offer has to wait 12 weeks/);
    // The last outside share bought back makes it private.
    advance(s, 12);
    keeps(s, () => buyback(s, holdersOf(s)!.pool, 0.5));
    expect(holdersOf(s)).toMatchObject({ public: false, pool: 0 });
    keeps(s, () => payDividend(s, 1_000_00));
  });

  it('C3 loses money on every round trip and pump in shares, at any size, split and wait', () => {
    const first = withShares(), total = listingOf(first.s, first.key)!.shares;
    for (const n of [1, Math.round(total * 0.01), Math.round(total * 0.1), Math.round(total * 0.2)]) for (const parts of n > 1 ? [1, 10] : [1]) for (const wait of [0, 1, 4, 12]) {
      const { s, c, key } = withShares(true), start = s.personal.cash, value = fairValue(c);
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
    const { s, key } = withShares(true), start = s.personal.cash, big = Math.round(total * 0.2);
    for (let round = 0; round < 3; round++) {
      buyUp(s, key, big);
      for (let i = 0; i < 10; i++) { keeps(s, () => sellShares(s, key, i ? Math.floor(big / 10) : big - 9 * Math.floor(big / 10))); advance(s, 2); }
    }
    expect(s.personal.cash).toBeLessThan(start);
  });

  it('C4 lets one buyer buy at most a tenth of a company run by a player a week, with no limit on the whole holding, however small the orders, and refuses what cannot be', () => {
    const { s, c, key } = withShares(true), x = listingOf(s, key)!, room = Math.floor(F.buyPerTick * x.shares), step = Math.ceil(room / 7);
    let bought = 0;
    for (let i = 0; i < 20; i++) if (buyShares(s, key, step) === null) bought += step;
    expect(bought).toBe(6 * step);
    expect(shareQuote(s, key, 1)).toMatchObject({ roomToBuy: room - bought, capRoom: null, buy: { capRoom: null } });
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
    refuses(s, () => buyShares(s, keyOf(s), 1), /own company/);
    refuses(s, () => buyShares(s, 'Nobody', 1), /No such company/);
    refuses(s, () => buyShares(s, key, 1.5), /thousandth/);
    refuses(s, () => sellShares(s, key, -5), /thousandth/);
    expect(buyShares(c, keyOf(s), 1)).toMatch(/Only a founder/);
    // Holdings are the person's: no Complexity, no company ledger.
    expect(shareQuote(s, key, 1)).toMatchObject({ mine: bought, public: true, sell: { error: null } });
    expect(s.ledger.cash).toBe(10_000_000_00);
    keeps(s, () => sellShares(s, key, 10));
    checkBooks(s);
    advance(s, 1);
    s.personal.cash = 0;
    expect(shareTradeQuote(s, key, 1, 'buy').error).toMatch(/personal cash/);
  });

  it('C4b lets one player own at most a twentieth of a computer-run company, and never force-sells a holding that ends up above it', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!, cap = Math.floor(F.aiOwnershipCap * x.shares);
    expect(F.aiOwnershipCap).toBe(0.05);
    expect(shareQuote(s, key, 1)).toMatchObject({ capRoom: cap, roomToBuy: cap, buy: { capRoom: cap, error: null } });
    refuses(s, () => buyShares(s, key, cap + 1), /at most 5% of a computer-run company.*you can buy 40,000 more/);
    keeps(s, () => buyShares(s, key, cap - 10));
    expect(shareQuote(s, key, 1)).toMatchObject({ capRoom: 10, roomToBuy: 10 });
    keeps(s, () => buyShares(s, key, 10));
    refuses(s, () => buyShares(s, key, 1), /cannot buy more/);
    // A new week opens the weekly allowance, not the limit.
    advance(s, 1);
    refuses(s, () => buyShares(s, key, 1), /cannot buy more/);
    // The weekly limit still counts on its own: selling opens room under the 5%, not in the week.
    for (let i = 0; i < 2; i++) { keeps(s, () => sellShares(s, key, cap)); keeps(s, () => buyShares(s, key, cap)); }
    keeps(s, () => sellShares(s, key, cap));
    expect(shareQuote(s, key, 1)).toMatchObject({ capRoom: cap, roomToBuy: 0, buy: { error: expect.stringMatching(/at most 10% of a company a week/) } });
    advance(s, 12);
    keeps(s, () => buyShares(s, key, cap));
    // The company buys back other people's shares: the founder's part passes 5% and stays as it is.
    keeps(s, () => buyback(c, 30_000 * SH, 0.05));
    expect(x.held.personal).toBe(cap);
    expect(x.held.personal / x.shares).toBeGreaterThan(F.aiOwnershipCap);
    advance(s, 4);
    checkBooks(s);
    expect(x.held.personal).toBe(cap);
    expect(shareQuote(s, key, 1)).toMatchObject({ capRoom: 0, roomToBuy: 0 });
    refuses(s, () => buyShares(s, key, 1), /cannot buy more/);
    const over = cap - Math.floor(F.aiOwnershipCap * x.shares);
    keeps(s, () => sellShares(s, key, over + 5));
    expect(shareQuote(s, key, 1)!.capRoom).toBe(5);
    keeps(s, () => buyShares(s, key, 5));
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
    const s = sound(), plan = { newShares: 100_000 * SH, founderShares: 0 };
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
    keeps(s, () => buyShares(s, key, 100_000 * SH));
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
    expect(x.held.personal).toBe(100_000 * SH);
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
    const y = listingOf(q, keyOf(c))!, n = y.shares;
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
    keeps(s, () => buyShares(s, key, 10_000 * SH));
    return { s, b, c, key };
  };

  it('C9 winds up a computer-run company that misses a payment: paid in order, losses to holders, a successor in its place', () => {
    const { s, b, c, key } = doomed(), name = nameOf(c);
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
    expect(nameOf(c)).toBe(`${name} II`);
    expect(nameOfId(s, key)).toBe(name); // the old company keeps its id and its name in the records
    expect(s.exceptions.some((e) => e.text === `${name} failed`)).toBe(true);
    // Whatever the bond did not pay back is a realised loss, and the shares are worth nothing.
    expect(s.personal.portfolio!.bonds[b.id]).toBeUndefined();
    expect(s.personal.portfolio!.shares).toEqual({});
    expect(s.personal.portfolio!.gains - gains).toBe(-holding.cost - stake);
    expect(s.capital!.closed.find((x) => x.id === b.id)).toMatchObject({ how: 'defaulted', lossFace: b.face });
    expect(s.rivals!.filter((r) => r !== c).map(keyOf)).toEqual(others);
    expect(holdersOf(s, keyOf(c))).toMatchObject({ personal: 0, founder: 0, public: true });
    expect(c.ledger).toMatchObject({ revolver: 0, overdraft: 0, bonds: 0, bondInterest: 0, taxLoan: 0 });
    advance(s, 60);
    checkBooks(s);
    expect(nameOf(c)).toBe(`${name} II`);
    expect(c.ledger.overdraft).toBe(0);
    expect([successorName('Arden Tech'), successorName('Arden Tech II'), successorName('Arden Tech IX'), successorName('Arden Tech X'), successorName('Arden Tech 11')]).toEqual(['Arden Tech II', 'Arden Tech III', 'Arden Tech X', 'Arden Tech 11', 'Arden Tech 12']);
  });

  it('C9b shares what is left of a sound company by the waterfall, and hands its plants and stock on whole', () => {
    const { s, b, c, key } = doomed();
    post(c.ledger, { incomeTax: 40_000_00, taxesDuePriorYear: -40_000_00 });
    const w = waterfallOf(c), claims = -(c.ledger.revolver + c.ledger.overdraft + c.ledger.taxLoan + c.ledger.taxesDuePriorYear + c.ledger.taxesPayable + c.ledger.bonds + c.ledger.bondInterest);
    expect(w.left).toBe(w.pot - claims);
    const x = listingOf(s, key)!, mine = Math.floor(Number((BigInt(w.left) * 10_000_000n) / BigInt(x.shares)));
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
    const s = listed(150_000 * SH, 50_000 * SH);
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
    const { s, key } = withShares(true);
    keeps(s, () => buyShares(s, key, 80_000 * SH));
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
    s.haul!.lanes.push({ id: s.haul!.nextLaneId++, mode: 'air', a: 0, b: 1, owner: keyOf(s), level: 1, book: cost, accumDep: 0, opened: s.tick });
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
      const debts = -(l.revolver + l.overdraft + l.taxLoan + l.taxesDuePriorYear + l.taxesPayable) || 0, proceeds = Math.max(0, assets + stock + l.cash - debts), given = Math.round(proceeds * 0.3);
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

  it('C17 returns 8% to 11% a year on a typical rival share held for five or ten years, and asks more of shares than of bonds and of weak companies than of strong', () => {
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

  it('C19 lets only the investor pool and the player\'s own account hold shares and bonds, through ten years', () => {
    const s = newGame(1, { personalCash: 20_000_000_00 });
    let bonds = 0;
    for (let t = 1; t <= 480; t++) {
      advanceTick(s);
      if (t % 12 === 6) {
        const v = shareBoard(s).filter((x) => x.key !== keyOf(s))[(t / 6) % s.rivals!.length], b = bondBoard(s).find((x) => x.issuer !== keyOf(s) && x.pool >= 100_000_00);
        if (v.roomToBuy >= 1_000 * SH) keeps(s, () => buyShares(s, v.key, 1_000 * SH));
        if (b && s.personal.cash > 200_000_00) keeps(s, () => buyBond(s, b.id, 100_000_00));
      }
      const book = s.capital!, mine = s.personal.portfolio;
      for (const x of book.listings) {
        const { founder, pool, personal, ...others } = x.held;
        expect(others).toEqual({});
        expect(pool + personal + founder).toBe(x.shares);
        if (x.key !== keyOf(s)) { expect(founder).toBe(0); expect(personal).toBe(mine?.shares[x.key]?.n ?? 0); expect(Object.keys(x.bought?.by ?? {}).every((k) => k === keyOf(s))).toBe(true); }
      }
      for (const b of book.bonds) {
        const { pool, personal, ...others } = b.held;
        expect(others).toEqual({});
        expect(pool + personal).toBe(b.face);
        expect(personal).toBe(mine?.bonds[b.id]?.face ?? 0);
        bonds++;
      }
      for (const c of s.rivals!) { expect(computerRun(c)).toBe(true); expect(c.personal.portfolio).toBeUndefined(); }
    }
    expect(bonds).toBeGreaterThan(0);
    expect(Object.keys(s.personal.portfolio!.shares).length).toBeGreaterThan(0);
    // Nor can one be made to.
    const [a, b] = s.rivals!;
    expect(buyShares(a, keyOf(b), 1)).toMatch(/Only a founder/);
    expect(buyBond(a, s.capital!.bonds[0]?.id ?? 0, F.bondLot)).toMatch(/Only a founder/);
    checkBooks(s);
  }, 240_000);
});

describe('stage T: takeovers, tender offers and the restart grant', () => {
  /** Buys up to exactly half of a company, a tenth a week. */
  const toHalf = (s: GameState, key: string) => { const x = listingOf(s, key)!; buyUp(s, key, Math.floor(x.shares / 2) - x.held.personal); advance(s, 1); };
  /** A realm with every computer-run company and a player with this much money, in dollars. */
  const tycoon = (personal: number, company: number, seed = 1, spans?: number) => newGame(seed, { personalCash: (personal + company) * 100, injection: company * 100, spans });

  it('T1 sets off a takeover exactly past half, only when it is confirmed, and does what the preview said', () => {
    const { s, c, key } = withShares(true), x = listingOf(openUp(s), key)!;
    s.personal.cash += 20_000_000_00; // for the entry tax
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
    const before = money(s), equityBefore = equity(s.ledger), invested = s.personal.invested, cost = s.personal.portfolio!.shares[key].cost, price = v.deal!.price;
    expect(price).toBeGreaterThanOrEqual((fairValue(c) / x.shares) * SH);
    expect(buyShares(s, key, n, { confirmTakeover: true })).toBeNull();
    checkBooks(s);
    const deal = s.capital!.takeovers![0];
    expect(deal).toEqual(v.deal);
    // The bought company has no founder with shares, so no cash is paid and nothing is borrowed: everyone's shares are exchanged at that price.
    expect(deal).toMatchObject({ toFounder: 0, cash: 0, credit: 0, loan: 0, exchanged: Math.round((price * x.shares) / SH) });
    expect(money(s)).toBe(before);
    expect(equity(s.ledger) - equityBefore).toBe(deal.exchanged);
    expect(s.personal.invested - invested).toBe(cost + v.order);
    expect(s.personal.portfolio!.shares).toEqual({});
    const own = listingOf(s)!;
    expect(own.held.pool).toBe(deal.newShares.pool);
    expect(own.held.pool / deal.newShares.founder).toBeCloseTo(1, 3);
    // The company is gone.
    expect(s.rivals).toEqual([]);
    expect(s.capital!.listings.map((y) => y.key)).toEqual([keyOf(s)]);
    advance(s, 60);
    checkBooks(s);
  });

  it('T1a taxes what the founder paid for the shares like a deposit, from their own cash, and refuses an order they cannot pay it on', () => {
    const { s, key } = withShares(true), fo = founderOf(s);
    openUp(s);
    s.personal.cash += 20_000_000_00;
    toHalf(s, key);
    const paid = s.personal.portfolio!.shares[key].cost, putIn = fo.run.putIn ?? 0, before = fo.run.entryTaxPaid ?? 0, n = 1_000 * SH;
    expect(shareTradeQuote(s, key, n, 'sell').entryTax).toBe(0);
    const q = shareTradeQuote(s, key, n, 'buy'), v = takeoverPreview(s, key, n), due = entryTax(s, paid + q.cash);
    expect(due).toBeGreaterThan(0);
    expect(q.entryTax).toBe(due);
    expect(v).toMatchObject({ error: null, counted: paid + q.cash, entryTax: due });
    const shown = shareOrderPreview(s, key, n, 'buy');
    expect(shown.takeover).toMatchObject({ counted: paid + q.cash, entryTax: due });
    expect(shown.ownCashAfter).toBe(s.personal.cash - q.cash - due);
    // A cent short: refused, and nothing is charged to the company instead.
    const poor = copy(s);
    poor.personal.cash = q.cash + due - 1;
    refuses(poor, () => buyShares(poor, key, n, { confirmTakeover: true }), /entry tax on it is/);
    poor.personal.cash = q.cash + due;
    expect(buyShares(poor, key, n, { confirmTakeover: true })).toBeNull();
    expect(poor.personal.cash).toBe(0);
    const all = money(s), taxes = s.gov!.taxesReceived;
    expect(buyShares(s, key, n, { confirmTakeover: true })).toBeNull();
    checkBooks(s);
    expect(s.personal.cash).toBe(shown.ownCashAfter);
    expect(fo.run.putIn).toBe(putIn + paid + q.cash);
    expect(fo.run.entryTaxPaid).toBe(before + due);
    expect(s.gov!.taxesReceived).toBe(taxes + due);
    expect(money(s)).toBe(all);
  });

  it('T1c takes no entry tax within the allowance, nor on what the company pays', () => {
    const { s, c, key } = withShares(true), x = listingOf(s, key)!, fo = founderOf(s);
    // A cheap company, half of which was bought for little, whose own founder holds the other half: the company pays that one, and no tax falls on it.
    const half = Math.floor(x.shares / 2), rest = x.shares - half;
    x.held = { founder: rest - 2 * SH, pool: 2 * SH, personal: half };
    s.personal.portfolio = { ...s.personal.portfolio!, shares: { [key]: { n: half, cost: 10_000_00 } } };
    fo.run.putIn = 100_000_00;
    const q = shareTradeQuote(s, key, SH, 'buy'), v = takeoverPreview(s, key, SH);
    expect(q).toMatchObject({ takeover: true, entryTax: 0, error: null });
    expect(v.bill).toBeGreaterThan(1_000_000_00);
    const own = s.personal.cash, taxes = s.gov!.taxesReceived, was = fo.run.entryTaxPaid ?? 0;
    expect(buyShares(s, key, SH, { confirmTakeover: true, credit: 1e13 })).toBeNull();
    expect(s.personal.cash).toBe(own - q.cash);
    expect(fo.run.entryTaxPaid ?? 0).toBe(was);
    expect(fo.run.putIn).toBe(100_000_00 + 10_000_00 + q.cash);
    expect(s.gov!.taxesReceived).toBe(taxes);
    expect(s.rivals).not.toContain(c);
  });

  it('T1b never lets a player take over a computer-run company, not even from a holding of half', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!;
    expect(takeoverRefusal(s, s, c)).toMatch(/Computer-run companies cannot be taken over/);
    // An older save could hold this much.
    const half = Math.floor(x.shares / 2);
    x.held.personal = half; x.held.pool -= half;
    s.personal.portfolio!.shares[key] = { n: half, cost: 0 };
    checkBooks(s);
    refuses(s, () => buyShares(s, key, 1, { confirmTakeover: true }), /cannot be taken over/);
    expect(takeoverPreview(s, key, 1)).toMatchObject({ error: expect.stringMatching(/cannot be taken over/), deal: null });
    expect(() => takeOver(s, s, c)).toThrow(/cannot be taken over/);
    advance(s, 8);
    checkBooks(s);
    expect(x.held.personal).toBe(half);
    keeps(s, () => sellShares(s, key, 1_000));
  });

  it('T2 finances what cash cannot pay, and marks down a buyer who borrows too much', () => {
    const s = tycoon(100_000_000, 2_000_000), target = asPlayers(s.rivals!.at(-3)!), key = keyOf(target);
    expect(nameOf(target)).toBe('Vantage Property');
    advance(s, 4);
    // The company also has a bond out, which the buyer takes over.
    expect(issueBond(target, { face: 1_000_000_00, termTicks: 240, couponBp: bondQuote(target, order(0, 0)).floorBp, mode: 'partial' }, s)).toBeNull();
    const bond = bondsOf(s, key).at(-1)!;
    keeps(s, () => buyBond(s, bond.id, 100_000_00));
    // Its founder kept 45%, which has to be paid in cash.
    const x = listingOf(s, key)!, founder = Math.floor(x.shares * 0.45);
    x.held.founder = founder; x.held.pool -= founder;
    openUp(s);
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
    expect(creditAvailable(s)).toBeLessThan(deal.loan / 4);
    // One step further down the lenders stop payments to owners.
    const after = s.credit!.grade;
    s.credit!.grade = idx('B');
    refuses(s, () => payDividend(s, 100_00), /do not allow/);
    s.credit!.grade = after;
    // Everything came across: buildings, bonds, taxes. Assets stand at what was paid for them.
    expect(s.facilities.reduce((a, f) => a + countOf(f), 0)).toBe(count);
    expect(l.bonds).toBe(was.bonds);
    expect(bondsOf(s).map((b) => b.id)).toContain(bond.id);
    expect(l.taxesPayable + l.taxesDuePriorYear).toBe(was.taxesPayable + was.taxesDuePriorYear);
    expect(l.ppe + l.accumDep).toBe(s.facilities.reduce((a, f) => a + f.book - f.accumDep, 0));
    expect(l.ppe + l.inventory + l.goodwill + was.cash - deal.assumed).toBe(deal.toFounder + deal.exchanged);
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
    const other = keyOf(asPlayers(s.rivals![0])), y = listingOf(s, other)!;
    y.held.personal = Math.floor(y.shares / 2); y.held.pool -= y.held.personal;
    s.personal.portfolio!.shares[other] = { n: y.held.personal, cost: 0 };
    s.personal.cash = 1e13;
    expect(shareTradeQuote(s, other, 10, 'buy')).toMatchObject({ takeover: true, error: expect.stringMatching(/in default/) });
  }, 60_000);

  it('T3 lets the buyer make the deal no cheaper by selling first', () => {
    const price = (sellFirst: boolean) => {
      const { s, c, key } = withShares(true), x = listingOf(s, key)!;
      toHalf(s, key);
      advance(s, 12);
      if (sellFirst) { keeps(s, () => sellShares(s, key, Math.floor(x.shares * 0.3))); expect(x.mid).toBeLessThan((fairValue(c) / x.shares) * SH); }
      return { price: takeoverPrice(s, key), fair: (fairValue(c) / x.shares) * SH };
    };
    const calm = price(false), pushed = price(true);
    expect(pushed.price).toBe(calm.price);
    expect(pushed.price).toBeGreaterThanOrEqual(pushed.fair);
  });

  it('T4 lets a player take over a full-size company of another player and the realm go on for five years, to the cent and the same every time', () => {
    const run = (weeks: number, reload = -1) => {
      let s = tycoon(120_000_000, 40_000_000, 1, 600);
      asPlayers(s.rivals!.find((c) => nameOf(c) === 'Vantage Property')!);
      advance(s, 8);
      const key = idOf(s, 'Vantage Property');
      toHalf(s, key);
      expect(buyShares(s, key, 5, { confirmTakeover: true })).toBeNull();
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

  it('T5 opens a product to new makers once its last maker is taken over', () => {
    const s = tycoon(900_000_000, 200_000_000), made = () => new Set(s.rivals!.flatMap((c) => c.facilities.map((f) => f.recipe)));
    const before = made();
    advance(s, 2);
    for (const name of ['Vantage Property', 'Lumen Property']) { const key = idOf(s, name); asPlayers(s.rivals!.find((c) => keyOf(c) === key)!); toHalf(s, key); expect(buyShares(s, key, 5, { confirmTakeover: true })).toBeNull(); checkBooks(s); for (const f of [...s.facilities]) expect(divest(s, f.id)).toBeNull(); }
    const lost = [...before].filter((id) => !made().has(id));
    expect(lost.length).toBeGreaterThan(0);
    for (const id of lost) { expect(s.realmMakers![id]).toBeUndefined(); expect(s.orphaned![id]).toBe(s.tick); }
    // The new owner has closed them all: nobody makes these goods until a rival steps in.
    checkBooks(s);
    for (let t = 0; t < K.aiEntryDelayTicks + 12; t++) { advanceTick(s); checkBooks(s); }
    const now = made();
    expect(lost.some((id) => now.has(id))).toBe(true);
    // A realm with no computer-run company left still runs.
    s.rivals = []; s.capital!.listings = s.capital!.listings.filter((x) => x.key === keyOf(s)); s.capital!.bonds = s.capital!.bonds.filter((b) => b.issuer === keyOf(s)); s.capital!.offers = [];
    F.checks = false;
    try { advance(s, 8); } finally { F.checks = true; }
  }, 120_000);

  it('T6 pays a founder whose company is taken over, and starts them again by the ordinary reset', () => {
    const build2 = () => {
      const s = listed(150_000 * SH, 100_000 * SH), r = blankCompany(s, 'Bidder Co', 'MANUFACTURING_LOGISTICS');
      post(r.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, r.cf, 'financing');
      r.history.push({ tick: s.tick, ledger: { ...r.ledger }, cf: { ...r.cf } });
      r.tick = s.tick;
      s.rivals = [r];
      ensureCapital(s);
      return { s, r };
    };
    const { s, r } = build2();
    expect(bidRefusal(s, keyOf(r))).toMatch(/do not take over/);
    F.aiTakeovers = true;
    try {
      refuses(s, () => sellToBidder(s, keyOf(r)), /still holds more than half/);
      advance(s, 12);
      expect(build(s, 'F18', 0, { tenure: 'buy' })).toBeNull();
      const x = listingOf(s)!;
      keeps(s, () => sellFounderShares(s, Math.floor(x.held.founder * 0.4)));
      expect(x.held.founder * 2).toBeLessThan(x.shares);
      const cash = s.personal.cash, price = takeoverPrice(s, keyOf(s)), founder = x.held.founder, pool = s.capital!.pool.cash, theirs = x.held.pool, was = { ...s.ledger }, sites = s.facilities.length;
      const invested = s.personal.invested - s.founder!.run.startInvested, taken = s.personal.dividends - s.founder!.run.startDividends;
      expect(sellToBidder(s, keyOf(r))).toBeNull();
      checkBooks(s);
      const deal = s.capital!.takeovers!.at(-1)!, reset = s.founder!.resets.at(-1)!;
      expect(deal).toMatchObject({ buyer: keyOf(r), target: keyOf(s), toFounder: Math.round((price * founder) / SH) + deal.premium, premium: Math.round(Math.round((price * founder) / SH) * F.controlPremium) });
      // The investors get shares of the bidder, not cash.
      expect(deal.newShares).toEqual({ founder: 0, pool: Math.floor((theirs * price) / deal.buyerPrice + 1e-6), personal: 0, others: 0 });
      expect(s.capital!.pool.cash).toBe(pool);
      expect(deal.loan).toBeGreaterThan(0);
      const tax = exitTax(cash + deal.toFounder, restartAllowance(s.founder!.run.startSkills));
      expect(invested + taken).toBeGreaterThanOrEqual(0);
      expect(reset).toMatchObject({ soldTo: keyOf(r), eligible: true, tax });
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

  /** The owner's example: a company worth $10M with 1,000,000 shares, and one worth $4M held 40% by its founder, 49% by the player and 11% by investors. */
  const example = () => {
    const s = newGame(1, { rivals: false, personalCash: 20_000_000_00 }), c = blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS'), l = s.ledger;
    post(c.ledger, { cash: 4_000_000_00, paidIn: -4_000_000_00 }, c.cf, 'financing');
    c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
    asPlayers(c); s.rivals = [c]; ensureCapital(s);
    // Goods that are worth $10M at what operating assets ordinarily earn, against the return a BBB company is asked for.
    const goods = Math.round((10_000_000_00 * F.grades[idx('BBB')].returnBp) / 10_000 / F.assetReturn);
    post(l, { cash: -l.cash, inventory: goods, paidIn: l.cash - goods }, s.cf, 'financing');
    const y = listingOf(s)!, x = listingOf(s, idOf(s, 'Quiet Co'))!, N = 1_000_000 * SH;
    Object.assign(y, { public: true, shares: N, held: { founder: 600_000 * SH, pool: 400_000 * SH, personal: 0 } });
    Object.assign(x, { shares: N, held: { founder: 400_000 * SH, pool: 110_000 * SH, personal: 490_000 * SH } });
    Object.assign(s.personal.portfolio!, { bought: 1_500_000_00, shares: { [keyOf(c)]: { n: 490_000 * SH, cost: 1_500_000_00 } } });
    s.capital!.pool.contributed += 3_000_000_00 + 440_000_00 - x.poolCost - y.poolCost;
    y.poolCost = 3_000_000_00; x.poolCost = 440_000_00;
    checkBooks(s);
    return { s, c, x, y };
  };

  it('V1 closes the owner\'s example to the cent: the founder in cash with a 15% premium, everyone else in shares', () => {
    const { s, c, y } = example();
    expect([fairValue(s), fairValue(c)]).toEqual([10_000_000_00, 4_000_000_00]);
    const before = money(s), debt = debtOf(s), share = y.held.founder / y.shares;
    expect(share).toBeGreaterThan(0.5);
    expect(buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(s) })).toBeNull();
    checkBooks(s);
    const deal = s.capital!.takeovers![0];
    expect(deal).toMatchObject({ toFounder: 1_840_000_00, premium: 240_000_00, exchanged: 2_400_000_00, newShares: { founder: 204_000 * SH, pool: 36_000 * SH, personal: 0, others: 0 }, listed: false });
    expect(deal.price).toBeCloseTo(4_00, 9);
    expect(deal.buyerPrice).toBeCloseTo(10_00, 9);
    expect(deal.cash + deal.credit + deal.loan).toBe(1_840_000_00);
    expect(debtOf(s) - debt).toBe(1_840_000_00);
    expect(money(s) - before).toBe(1_840_000_00);
    expect(s.capital!.others).toBe(1_840_000_00);
    expect(y.shares).toBe(1_240_000 * SH);
    // $14M of value less $1.84M of debt, at the rating both had before the deal.
    const l = s.ledger, value = Math.round(((l.inventory + l.ppe + l.accumDep) * F.assetReturn * 10_000) / F.grades[idx('BBB')].returnBp) + l.cash;
    expect(value).toBe(14_000_000_00);
    expect(value - debtOf(s)).toBe(12_160_000_00);
    // The premium is all that the deal costs the holders: $240,000 over 1,240,000 shares.
    expect((value - debtOf(s)) / (y.shares / SH)).toBeCloseTo(10_00 - 240_000_00 / 1_240_000, 9);
    // Without the premium the deal is even, and the same new shares are issued.
    const { s: t, y: z } = example();
    F.controlPremium = 0;
    try { expect(buyShares(t, idOf(t, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(t) })).toBeNull(); } finally { F.controlPremium = 0.15; }
    const plain = t.capital!.takeovers![0];
    expect(plain).toMatchObject({ toFounder: 1_600_000_00, premium: 0, exchanged: deal.exchanged, newShares: deal.newShares });
    expect(z.shares).toBe(y.shares);
    // Every cent of it is goodwill: the bought company was all cash, so its shares cost nothing above what came with them.
    expect([plain.goodwill, deal.goodwill]).toEqual([0, 240_000_00]);
    // The founder still has more than half of their company.
    expect(y.held.founder).toBe(804_000 * SH);
    expect(y.held.founder * 2).toBeGreaterThan(y.shares);
  });

  it('V2 carries over what everyone paid for their shares, with no gain and no loss', () => {
    const { s, c, y } = example(), order = shareTradeQuote(s, idOf(s, 'Quiet Co'), 20_000 * SH, 'buy').cash;
    const p = s.personal.portfolio!, invested = s.personal.invested, gains = p.gains, sold = p.sold;
    expect(buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(s) })).toBeNull();
    expect(s.personal.invested - invested).toBe(1_500_000_00 + order);
    expect(p.sold - sold).toBe(1_500_000_00 + order);
    expect(p.gains).toBe(gains);
    expect(p.shares).toEqual({});
    expect(y.poolCost).toBe(3_000_000_00 + 360_000_00);
    expect(s.rivals).not.toContain(c);
    // Someone else's company buys: the player's holding becomes a holding of that company.
    const { s: t, c: buyer } = example(), other = blankCompany(t, 'Third Co', 'MANUFACTURING_LOGISTICS');
    post(other.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, other.cf, 'financing');
    other.history.push({ tick: 0, ledger: { ...other.ledger }, cf: { ...other.cf } });
    asPlayers(other); t.rivals!.push(other); ensureCapital(t);
    const z = listingOf(t, idOf(t, 'Third Co'))!, n = Math.floor(z.shares * 0.2);
    z.held.pool -= n; z.held.personal = n; t.personal.portfolio!.shares[other.id] = { n, cost: 123_456_00 }; t.personal.portfolio!.bought += 123_456_00;
    const cost = t.personal.portfolio!.shares[idOf(t, 'Quiet Co')].cost, had = t.personal.portfolio!.shares[idOf(t, 'Quiet Co')].n;
    const deal = takeOver(t, buyer, other);
    checkBooks(t);
    expect(t.personal.portfolio!.shares).toEqual({ [buyer.id]: { n: had + deal.newShares.personal, cost: cost + 123_456_00 } });
    expect(deal.newShares.personal).toBeGreaterThan(0);
  });

  /** The example with a private company of the player's. */
  const unlisted = () => { const e = example(); e.s.capital!.pool.contributed -= e.y.poolCost; Object.assign(e.y, { public: false, shares: F.privateShares, held: { founder: F.privateShares, pool: 0, personal: 0 }, poolCost: 0 }); checkBooks(e.s); return e; };
  it('V3 lets a private buyer buy everybody out for cash, and lists nobody', () => {
    const { s, y } = unlisted(), debt = debtOf(s), before = money(s), pool = s.capital!.pool.cash, order = shareTradeQuote(s, idOf(s, 'Quiet Co'), 20_000 * SH, 'buy').cash;
    // $4 a share: the founder's 400,000 and the 90,000 that investors have left, each with 15% on top.
    const v = takeoverPreview(s, idOf(s, 'Quiet Co'), 20_000 * SH);
    expect(v.deal).toMatchObject({ listed: false, toFounder: 1_840_000_00, toOthers: 414_000_00, premium: 294_000_00, exchanged: 2_040_000_00, newShares: { founder: 0, pool: 0, personal: 0, others: 0 } });
    expect(v.bill).toBe(2_254_000_00);
    expect(buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(s) })).toBeNull();
    checkBooks(s);
    expect(s.capital!.takeovers).toEqual([v.deal]);
    expect(y).toMatchObject({ public: false, shares: F.privateShares, held: { founder: F.privateShares, pool: 0, personal: 0 }, poolCost: 0 });
    expect(s.capital!.pool.cash).toBe(pool + order + 414_000_00);
    expect([debtOf(s) - debt, money(s) - before]).toEqual([2_254_000_00, 2_254_000_00]);
    // Everything paid above what the company held, which was all cash, is the premium.
    expect(v.deal!.goodwill).toBe(294_000_00);
    advance(s, 4);
    checkBooks(s);
    // With nobody but the founder to buy out it is the same deal without the rest.
    const { s: t, x, y: mine } = unlisted();
    x.held.founder += 90_000 * SH; x.held.pool = 20_000 * SH;
    expect(buyShares(t, idOf(t, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(t) })).toBeNull();
    checkBooks(t);
    expect(mine).toMatchObject({ public: false, shares: F.privateShares });
    expect(t.capital!.takeovers![0]).toMatchObject({ listed: false, toFounder: 2_254_000_00, toOthers: 0, newShares: { founder: 0, pool: 0 } });
  });

  it('V3b leaves a company that an earlier version listed through a takeover as it is: it loads, balances and trades', () => {
    // What the old rule left of this deal, to the byte: the private buyer's shares restated to $10 each, and its company public from then on.
    const { s, y } = unlisted();
    Object.assign(y, { public: true, shares: 1_000_000 * SH, held: { founder: 1_000_000 * SH, pool: 0, personal: 0 } });
    expect(buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(s) })).toBeNull();
    s.capital!.takeovers![0].listed = true;
    const r = E.importSave(E.exportSave(s));
    if (typeof r === 'string') throw new Error(r);
    expect(r.schema).toBe(E.SAVE_SCHEMA);
    expect(JSON.stringify(packState(r))).toBe(JSON.stringify(packState(s)));
    expect(listingOf(r)).toMatchObject({ public: true, shares: 1_240_000 * SH, held: { founder: 1_204_000 * SH, pool: 36_000 * SH } });
    expect(r.capital!.takeovers![0].listed).toBe(true);
    checkBooks(r);
    advance(r, 5);
    checkBooks(r);
    expect(listingOf(r)!.public).toBe(true);
    keeps(r, () => sellFounderShares(r, 50_000 * SH));
    expect(E.joinWorld(r, { name: 'Newcomer' })).toEqual(expect.any(Object));
    const other = E.humansOf(r).at(-1)!;
    keeps(r, () => buyShares(other, keyOf(r), 1_000 * SH));
    keeps(r, () => sellShares(other, keyOf(r), 400 * SH));
    advance(r, 5);
    checkBooks(r);
    expect(E.sharesHeldBy(other, keyOf(r))).toBe(600 * SH);
  });

  it('V4 leaves a later issue and the early repayment of the loan to the founder', () => {
    const raise = (s: GameState) => { listingOf(s)!.lastIssue = -100_000; keeps(s, () => followOn(s, 100_000 * SH)); };
    const plain = example(), before = example();
    // Both have paid out all their credit line would give, so the deal needs a loan.
    for (const { s } of [plain, before]) { const n = creditAvailable(s); expect(n).toBeGreaterThan(0); post(s.ledger, { revolver: -n, paidIn: n }, s.cf, 'financing'); }
    raise(before.s);
    for (const { s } of [plain, before]) expect(buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true, ...E.wholeLine(s) })).toBeNull();
    const [a, b] = [plain, before].map(({ s }) => s.capital!.takeovers![0]);
    // Cash raised first means less to borrow.
    expect(b.cash).toBeGreaterThan(a.cash);
    expect(b.loan).toBeLessThan(a.loan);
    // Raised afterwards it pays the debt back early.
    const s = plain.s, owed = debtOf(s);
    expect(a.loan).toBeGreaterThan(0);
    raise(s);
    const pay = Math.floor(Math.min(s.ledger.cash, a.loan) / 2);
    expect(pay).toBeGreaterThan(0);
    keepsButDebt(s, () => repayTakeoverLoan(s, pay));
    expect(debtOf(s)).toBe(owed - pay);
    expect(-s.ledger.acquisitionLoan).toBe(a.loan - pay);
    s.personal.cash += a.loan;
    keeps(s, () => inject(s, a.loan));
    keepsButDebt(s, () => repayTakeoverLoan(s, a.loan));
    expect(s.ledger.acquisitionLoan).toBe(0);
    expect(s.takeoverLoan).toBeUndefined();
  });

  it('V5 refuses an exchange that cannot be fair', () => {
    const { s } = example(), l = s.ledger;
    post(l, { cash: 1_000_00, taxLoan: -20_000_000_00, inventory: 0, paidIn: 20_000_000_00 - 1_000_00 }, s.cf, 'financing');
    refuses(s, () => buyShares(s, idOf(s, 'Quiet Co'), 20_000 * SH, { confirmTakeover: true }), /worth less than it owes/);
    // Another holder must not end up in control of the buyer's company by it.
    const { s: t, c, y } = example(), other = blankCompany(t, 'Third Co', 'MANUFACTURING_LOGISTICS');
    post(other.ledger, { cash: 100_000_000_00, paidIn: -100_000_000_00 }, other.cf, 'financing');
    other.history.push({ tick: 0, ledger: { ...other.ledger }, cf: { ...other.cf } });
    asPlayers(other); t.rivals!.push(other); ensureCapital(t);
    const z = listingOf(t, idOf(t, 'Third Co'))!;
    z.held.personal = Math.floor(z.shares * 0.9); z.held.pool -= z.held.personal;
    t.personal.portfolio!.shares[other.id] = { n: z.held.personal, cost: 0 };
    expect(takeoverRefusal(t, c, other)).toMatch(/more than half of the buying company/);
    expect(y.shares).toBe(1_000_000 * SH);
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
    const s = listed(150_000 * SH, 150_000 * SH);
    advance(s, 12);
    keeps(s, () => sellFounderShares(s, 160_000 * SH));
    advance(s, 12);
    const x = listingOf(s)!;
    expect(x.held.founder * 2).toBeLessThan(x.shares);
    refuses(s, () => buyback(s, 1_000 * SH, 0.6), /premium/);
    refuses(s, () => buyback(s, 1_000 * SH, -0.1), /premium/);
    expect(buybackQuote(s, 1_000 * SH, 0.5).taken).toBe(1_000 * SH);
    keeps(s, () => buyback(s, 200_000 * SH, 0.5));
    expect(x.held.founder * 2).toBeGreaterThan(x.shares);
  });

  it('T8 hands in another founder\'s shares from a tenth over the market, and never leaves them with a majority by accident', () => {
    const { s, c, key } = withShares(true), x = listingOf(s, key)!;
    buyUp(s, key, Math.floor(x.shares * 0.3));
    advance(s, 1);
    expect(tenderedAt(x, 0.09).holder).toBe(0);
    expect(tenderedAt(x, 0.1).holder).toBe(x.held.personal);
    const n = Math.floor(x.shares * 0.1), q = buybackQuote(c, n, 0.1), cash = s.personal.cash, mine = x.held.personal;
    expect(q.fromHolder).toBe(Math.floor((n * mine) / q.offered));
    keeps(s, () => buyback(c, n, 0.1));
    expect(s.personal.cash - cash).toBe(q.holderCash);
    expect(mine - x.held.personal).toBe(q.fromHolder);
    // Held at 49%, cancelling other people's shares would make a majority: refused.
    buyUp(s, key, Math.floor(x.shares * 0.49) - x.held.personal);
    advance(s, 12);
    refuses(s, () => buyback(c, x.shares, 0.09), /more than half/);
  });

  it('T6b gives a founder who was bought out the same grant as any other reset, with their shares counted at what they would fetch', () => {
    F.aiTakeovers = true;
    try {
      const s = listed(100_000 * SH), names = ['Bidder Co', 'Quiet Co'].map((name) => {
        const r = blankCompany(s, name, 'MANUFACTURING_LOGISTICS');
        post(r.ledger, { cash: 100_000_000_00, paidIn: -100_000_000_00 }, r.cf, 'financing');
        r.history.push({ tick: s.tick, ledger: { ...r.ledger }, cf: { ...r.cf } });
        r.tick = s.tick;
        return r;
      });
      s.rivals = names;
      ensureCapital(s);
      s.personal.cash = 10_000_000_00;
      keeps(s, () => buyShares(s, idOf(s, 'Quiet Co'), 1_234_567));
      // The founder is left with a tenth of a company worth little, an old grant to give back, and hardly any cash.
      const x = listingOf(s)!, gave = Math.floor(0.9 * x.shares) - x.held.pool;
      x.held.pool += gave; x.held.founder -= gave;
      post(s.ledger, { disposal: s.ledger.cash - 2_000_000_00, cash: 2_000_000_00 - s.ledger.cash }, s.cf, 'operating');
      x.history = []; // the average price of the last weeks no longer says anything
      s.personal.cash = 20_000_00;
      s.founder!.run.grant = 30_000_00;
      s.gov!.grantsPaid = 30_000_00;
      const view = shareBoard(s).find((v) => v.name === 'Quiet Co')!, n = s.personal.portfolio!.shares[idOf(s, 'Quiet Co')].n, worth = Math.floor((n * view.bid) / SH);
      expect(n).toBe(1_234_567);
      expect(portfolioView(s).worth).toBe(worth);
      expect(sellToBidder(s, idOf(s, 'Bidder Co'))).toBeNull();
      checkBooks(s);
      const deal = s.capital!.takeovers!.at(-1)!, tax = s.founder!.resets.at(-1)!.tax;
      expect(deal.toFounder).toBeGreaterThan(0);
      const cash = 20_000_00 + deal.toFounder - Math.min(30_000_00, deal.toFounder) - tax, due = K.startingPersonalCash - cash - worth - tuitionPaid(s);
      expect(due).toBeGreaterThan(0);
      expect(s.founder!.run.grant).toBe(due);
      expect(s.gov!.grantsPaid).toBe(30_000_00 - Math.min(30_000_00, deal.toFounder) + due);
      expect(s.ledger.cash + s.personal.cash).toBe(cash + due);
      expect(resetPreview(s).grantBack).toBe(Math.min(due, resetPreview(s).founderPart));
    } finally { F.aiTakeovers = false; }
  });

  it('T9 grants a failed founder what everyone starts with less cash, securities and all tuition', () => {
    const grant = (o: { cash?: number; study?: boolean; shares?: boolean }) => {
      const { s, key } = o.shares ? withShares() : { s: alone(), key: '' };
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
      if (o.shares) keeps(s, () => buyShares(s, idOf(s, 'Quiet Co'), 10_000 * SH));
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

describe('stage P: taking over a company a player really built', () => {
  const NAME = 'Old Harbor Co', WEEKS = 132;
  const ok = (r: string | null) => expect(r).toBeNull();
  /**
   * A founder's company after nearly three years in a full realm: bought and rented land, machines of every age, a mine, farms, a
   * store, a port or airfield, lanes, surveys, debts, bonds and settings. Everything it does is an ordinary command.
   */
  const estate = (() => {
    let made: string | null = null;
    return (): GameState => {
      if (made) { const c = JSON.parse(made) as GameState; linkRealm(c); E.linkWorld(c); return c; }
      const s = newGame(1, { personalCash: 160_000_000_00, injection: 150_000_000_00, spans: 600 });
      ok(E.surveyLand(s, 1, 'M1', 2));
      advance(s, LAND.surveyWeeks);
      const finds = E.surveyFinds(s);
      ok(E.reviewSurvey(s, finds.map((x, i) => ({ id: x.id, tenure: i ? 'rent' : 'buy' }))));
      for (const p of [...s.plots!]) ok(build(s, 'M1', 1, { plotId: p.id, tenure: p.owned ? 'buy' : 'rent' }));
      const put = (id: ProductId, city: number, tenure: 'buy' | 'rent') => ok(build(s, id, city, { tenure }));
      for (const id of ['F18', 'F15', 'F1', 'T13', 'M28'] as const) { put(id, 0, 'buy'); put(id, 1, 'rent'); }
      put('E3', 0, 'buy'); put('C3', 0, 'buy');
      const all = (f: (x: Facility) => void) => s.facilities.forEach(f);
      advance(s, K.buildTicks + 1);
      all((f) => { if (f.machines) ok(E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level))); });
      ok(setBondOrder(s, { minCouponBp: 0, worstGrade: idx('B'), minFace: 0, maxFace: 100_000_000_00, maxTerm: 480, limit: 900_000_00, perIssuer: 300_000_00 }));
      ok(E.setMarketing(s, 'F15', 20_000_00));
      ok(E.configure(s, s.facilities.find((f) => f.recipe === 'E3')!.id, { maintFloor: 0 })); // run down
      const of = (id: ProductId) => s.facilities.find((f) => f.recipe === id)!;
      advance(s, 30);
      ok(upgrade(s, of('F18').id)); ok(upgrade(s, of('F15').id));
      advance(s, K.upgradeTicks + 1);
      ok(E.automate(s, of('F15').id));
      // Machines bought later stand beside the old ones.
      advance(s, K.automationTicks + 20);
      all((f) => { if (f.machines) { ok(E.setMachineWant(s, f.id, Math.min(Math.floor(E.machineRoom(f)), Math.round((f.machineWant ?? 0) * 1.3) + 1))); ok(E.setReplaceBelow(s, f.id, 0)); } });
      ok(borrow(s, 1_000_000_00));
      ok(E.openTerminal(s, 'airport', 0, { tenure: 'buy' })); ok(E.openTerminal(s, 'airport', 1, { tenure: 'rent' }));
      ok(E.openLane(s, 'air', 0, 1));
      while (s.tick < WEEKS - 6) advanceTick(s);
      // The settings, each different from the default.
      ok(E.configure(s, of('F18').id, { staffPct: 90, stance: 'elite', maintFloor: 0.6 }));
      ok(E.setSoilCare(s, of('F1').id, { floor: 0.4, cap: 5_000_00, winterFallow: true }));
      ok(E.setPeaker(s, of('E3').id, true, 9_000));
      ok(E.setSaas(s, of('T13').id, 20));
      ok(E.setMachineLimits(s, of('F15').id, { minQ: 31, maxPrice: 90_000_00 }));
      ok(E.prospect(s, of('M1').id, true));
      ok(E.setParWeeks(s, 'F15', 5)); ok(E.setParWeeks(s, 'M17', 6)); ok(E.setBuyLimit(s, 'F15', 'M10', { minQ: 12 })); ok(E.setBuyLimit(s, 'F18', 'F10', { minQ: 13 }));
      ok(E.setAskOffset(s, 'F15', 0.04)); ok(E.setAskOffset(s, 'F18', 0.07)); ok(E.setStockWeeks(s, 'F1', 7)); ok(E.setAllowImport(s, 'M10', false));
      advance(s, 2);
      ok(E.surveyLand(s, 0, 'F1', 2)); // comes back
      const bond = (face: number, extra: number) => offerBond(s, { face, couponBp: bondQuote(s, order(0, 0)).floorBp + extra, mode: 'partial', termTicks: 240 });
      ok(bond(1_000_000_00, 50));
      advance(s, LAND.surveyWeeks);
      ok(E.reviewSurvey(s, E.surveyFinds(s).map((x, i) => ({ id: x.id, tenure: i ? 'rent' : 'buy' }))));
      ok(buyPlot(s, 1, 'industrial', 3)); ok(buyPlot(s, 0, 'industrial', 2, 'rent'));
      ok(E.askForPlot(s, s.plots!.find((p) => p.owned > 0 && !p.find)!.id, 77_000_00));
      ok(E.surveyLand(s, 1, 'M1', 2)); // still under way
      put('F19', 0, 'buy'); // still being built
      ok(E.addFeature(s, of('F15').id, 'controlStation'));
      ok(E.prospect(s, of('M1').id));
      ok(E.setAskOffset(s, 'F1', 0.03)); // not published yet
      ok(bond(500_000_00, 0));
      post(s.ledger, { cash: 40_000_00, overdraft: -40_000_00 }, s.cf, 'financing');
      checkBooks(s);
      made = JSON.stringify(packState(s));
      return estate();
    };
  })();
  const SHARED = ['schema', 'nextCompanyId', 'nextFounderId', 'nextLandOfferId', 'gone', 'tick', 'cities', 'econ', 'gov', 'market', 'capital', 'haul', 'shelf', 'adLift', 'wanted', 'offered', 'realmNeeds', 'realmMakers', 'realmSites', 'firstSale', 'orphaned',
    'owners', 'ground', 'listed', 'nextListedId', 'usualIdle', 'otherJobs', 'basketGap', 'popBase', 'popExtra', 'standIns', 'monthTraded'] as const satisfies readonly (keyof World)[];
  /** The same realm with somebody else as its host, and the company above as another player's in it. */
  function meet(): { s: GameState; c: GameState } {
    const c = estate(), s = newGame(1, { rivals: false, personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 600 });
    for (const k of SHARED) { (s as unknown as Record<string, unknown>)[k] = c[k]; delete (c as unknown as Record<string, unknown>)[k]; }
    c.tick = s.tick;
    s.history = [{ tick: s.tick, ledger: { ...s.ledger }, cf: { ...s.cf } }];
    s.rivals = [...c.rivals!, c];
    delete c.rivals;
    c.ai = { domain: 'FOOD_BEV_HOSPITALITY' }; c.name = NAME;
    // The newcomer gets ids of its own from the realm it now hosts.
    s.id = E.takeCompanyId(s); s.founder!.id = E.takeFounderId(s);
    linkRealm(s); E.linkWorld(s);
    // Investors hold 40% of it.
    const x = listingOf(s, idOf(s, NAME))!, pool = Math.floor(x.shares * 0.4);
    x.public = true; x.held = { founder: x.shares - pool, pool, personal: 0 };
    // The buyer is a going concern too, with some things of the same kinds.
    ok(build(s, 'F18', 0, { tenure: 'buy' })); ok(build(s, 'F1', 1, { tenure: 'rent' }));
    ok(E.setStockTarget(s, 'F18', 'F8', { min: 3000, max: 4000 })); ok(E.setAskOffset(s, 'F18', -0.02)); ok(E.setBuyLimit(s, 'F18', 'F8', { minQ: 40 }));
    ok(buyPlot(s, 0, 'industrial', 2)); ok(E.surveyLand(s, 0, 'M1', 1)); ok(borrow(s, 10_000_00));
    s.capital!.pool.weekLeft = 0;
    E.holdingOf(s, 'F10').qty = 2_000; E.holdingOf(s, 'F10').cost = 500_00; s.invAt = { F10: s.cities!.map((_, i) => (i === 1 ? 2_000 : 0)) };
    post(s.ledger, { inventory: 500_00, cash: -500_00 }, s.cf, 'operating');
    s.brand = { F15: 1_000_00 };
    E.recountLand(s);
    openUp(s);
    checkBooks(s);
    return { s, c };
  }
  /** Sets what the bought company costs: far above what it holds, or far below. */
  const priced = (s: GameState, dear: boolean) => { const x = listingOf(s, idOf(s, NAME))!; x.history = dear ? [{ tick: s.tick, mid: (300_000_000_00 / x.shares) * SH, fair: 0 }] : []; };
  /** Every place in a state where a company's id or name still stands, as a key or inside a text. The record of takeovers and the names of companies that are gone are history and may keep it. */
  function mentions(root: unknown, { id, name }: GameState): string[] {
    const out: string[] = [], seen = new Set<unknown>(), walk = (x: unknown, at: string): void => {
      if (typeof x === 'string') { if (x === id || x.includes(name)) out.push(at); return; }
      if (typeof x !== 'object' || x === null || seen.has(x)) return;
      seen.add(x);
      for (const [k, v] of Object.entries(x)) { if (k === 'gone') continue; if (k === id || k.includes(name)) out.push(`${at}.${k}`); if (k !== 'takeovers') walk(v, `${at}.${k}`); }
    };
    walk(root, 'state');
    return out;
  }
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  /** Every asset on a company's books is the sum of the things themselves. */
  function addsUp(s: GameState, c = s): void {
    const own = [...c.facilities, ...[...s.haul!.lanes, ...s.haul!.terminals!].filter((d) => d.owner === keyOf(c))], l = c.ledger;
    expect(l.ppe).toBe(sum(own.map((d) => d.book)));
    expect(l.accumDep + sum(own.map((d) => d.accumDep))).toBe(0);
    expect(l.land).toBe(sum(E.holdingsOf(c).map((h) => h.land.cost)));
    expect(l.surveys).toBe(sum([...(c.surveys ?? []), ...(c.plots ?? []).flatMap((p) => p.find ?? [])].map((x) => x.fee ?? 0)));
    expect(l.inventory).toBe(sum([...Object.values(c.inv), ...Object.values(c.wip ?? {}), ...c.facilities.flatMap((f) => f.crop ?? [])].map((h) => h!.cost)));
  }
  /** A building without what the merge or the week gives it anew: its number and its results so far. */
  const plain = ({ id: _i, pnl: _p, pnlPrev: _q, ...f }: Facility) => f;
  const used = (s: GameState) => s.cities!.map((c) => Object.fromEntries(Object.entries(c.districts!).map(([k, d]) => [k, d.used])));

  it('P1 has everything there is to carry over', () => {
    const { s, c } = meet();
    addsUp(s); addsUp(s, c);
    const f = c.facilities;
    expect(f.some((x) => x.land!.owned > 0) && f.some((x) => x.land!.rented > 0)).toBe(true);
    expect(Math.max(...f.map((x) => x.machines?.length ?? 0))).toBeGreaterThan(1);
    expect(f.some((x) => x.machines?.some((m) => m.q < 40)) && f.some((x) => x.machines?.some((m) => m.d! > 0))).toBe(true);
    for (const a of ['ppe', 'accumDep', 'land', 'surveys', 'inventory', 'bondsHeld', 'revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'bonds', 'bondInterest'] as const) expect(c.ledger[a], a).not.toBe(0);
    expect([f.some((x) => x.crop?.length), f.some((x) => x.prospect), f.some((x) => x.features?.length), f.some((x) => x.level > 1), f.some((x) => x.automation), f.some((x) => x.buildTicksLeft > 0), f.some((x) => x.reserve)]).not.toContain(false);
    expect([c.surveys!.length, c.plots!.length, E.terminalsOf(c).length, E.lanesOf(c).length, s.capital!.offers!.filter((o) => o.issuer === c.id).length]).toEqual([2, 4, 2, 1, 1]);
    for (const x of [c.bondOrder, c.brand!.F15, c.salesLog!.F15, c.lastLocal, c.policy.F15, c.parByType!.F15, c.buyLimits!['F15:M10'], c.credit]) expect(x).toBeTruthy();
    expect(mentions(s, c).length).toBeGreaterThan(5);
  }, 240_000);

  it('P2 keeps the land a bought company owns and rents, on the books and on the map', () => {
    const { s, c } = meet(), was = { ...s.ledger }, theirs = { ...c.ledger }, mine = s.facilities.length, plots = s.plots!.length, had = structuredClone(c), before = used(s);
    priced(s, true);
    takeOver(s, s, c);
    checkBooks(s);
    expect(s.ledger.land).toBe(was.land + theirs.land);
    expect(s.facilities.slice(mine).map((f) => f.land)).toEqual(had.facilities.map((f) => f.land));
    const bare = ({ id: _i, ask: _a, offerId: _o, ...p }: Plot) => p;
    expect(s.plots!.slice(plots).map(bare)).toEqual(had.plots!.map(bare));
    expect(new Set(s.plots!.map((p) => p.id)).size).toBe(s.plots!.length);
    addsUp(s);
    // Each district is as full as the buyer's own holdings and everyone else's say.
    for (const [i, d] of used(s).entries()) for (const id of Object.keys(d) as DistrictId[]) {
      const units = (list: { city: number; land: LandHolding }[]) => sum(list.filter((h) => h.city === i && h.land.district === id).map((h) => h.land.owned + h.land.rented));
      const blocks = sum(had.facilities.filter((f) => f.city === i && homeDistrict(f.recipe) === id).map((f) => E.blockUnits(f)));
      // Before the deal a stand-in's buildings were counted as blocks; now its land itself is.
      expect(d[id]! - before[i][id]!).toBeCloseTo(units([...had.facilities.map((f) => ({ city: f.city, land: f.land! })), ...had.plots!.map((p) => ({ city: p.city, land: p })), ...E.terminalsOf(s).map((t) => ({ city: t.city, land: t.land! }))]) - blocks, 3);
    }
    // Rent and property tax go on, and what was bought can be sold.
    advanceTick(s); checkBooks(s); addsUp(s);
    const f = s.facilities.slice(mine).find((x) => x.land!.owned > 0)!, cost = f.land!.cost, land = s.ledger.land;
    expect(divest(s, f.id)).toBeNull();
    expect(land - s.ledger.land).toBe(cost);
    checkBooks(s); addsUp(s);
  }, 240_000);

  it('P3 brings every machine over once, as worn and as far written down as it was', () => {
    const alone = estate(), { s, c } = meet(), mine = s.facilities.length, had = structuredClone(c.facilities), worth = c.facilities.map((f) => { const v = marketValue(s, f); return [v.shell, v.machines]; });
    priced(s, true);
    const was = { ...s.ledger }, theirs = { ...c.ledger };
    takeOver(s, s, c);
    checkBooks(s);
    const got = s.facilities.slice(mine);
    expect(got.map(plain)).toEqual(had.map(plain));
    expect([s.ledger.ppe, s.ledger.accumDep]).toEqual([was.ppe + theirs.ppe, was.accumDep + theirs.accumDep]);
    expect(got.map((f) => { const v = marketValue(s, f); return [v.shell, v.machines]; })).toEqual(worth);
    // The same week of work wears them as it would have.
    for (const [i, f] of got.entries()) if (f.machines) {
      const a = structuredClone(f), b = structuredClone(had[i]);
      E.wearMachines(a, 0.8); E.wearMachines(b, 0.8);
      expect(a.machines).toEqual(b.machines);
    }
    // And the week's write-down is what the bought company would have booked, but for ore, which follows what is dug.
    const dep = (list: { accumDep: number }[]) => list.map((x) => x.accumDep), kept = got.map((f) => f.id), hauls = (w: GameState) => [...E.lanesOf(w), ...E.terminalsOf(w)];
    const start = [dep(got), dep(alone.facilities), dep(hauls(s)), dep(hauls(alone))], ids = alone.facilities.map((f) => f.id);
    for (const f of [...got, ...alone.facilities]) if (f.machines) { f.machineWant = 0; f.replaceBelowQ = 0; delete f.replaceNow; }
    advanceTick(s); advanceTick(alone);
    checkBooks(s);
    const after = [kept.map((id) => s.facilities.find((f) => f.id === id)!), ids.map((id) => alone.facilities.find((f) => f.id === id)!), hauls(s), hauls(alone)].map(dep);
    const rise = (k: number) => after[k].map((n, i) => n - start[k][i]);
    const dry = (xs: number[]) => xs.filter((_, i) => i >= had.length || had[i].reserve === undefined);
    expect(dry(rise(0))).toEqual(dry(rise(1)));
    expect(sum(rise(0))).toBeGreaterThan(0);
    expect(rise(2)).toEqual(rise(3));
  }, 240_000);

  it('P4 adds the two companies together, whether the price is above what was bought or below it', () => {
    for (const dear of [true, false]) {
      const { s, c } = meet();
      if (!dear) { // its cash is paid out, and investors ask so much of what is left that it is worth less than it owns
        const spare = c.ledger.cash - 500_000_00;
        post(c.ledger, { dividends: spare, cash: -spare }, c.cf, 'financing');
        c.credit!.grade = idx('CCC'); delete c.credit!.target;
      }
      const was = { ...s.ledger }, t = { ...c.ledger }, ytd = [s.tax.ytdAccrued + c.tax.ytdAccrued, c.taxLoan.ticksLeft], sites = c.facilities.map((f) => ({ net: f.book - f.accumDep, q: f.machines?.map((m) => [m.n, m.q]) })), mine = s.facilities.length;
      priced(s, dear);
      const before = money(s), others = s.capital!.others ?? 0, hers = c.personal.cash, deal = takeOver(s, s, c), l = s.ledger;
      checkBooks(s); addsUp(s);
      expect(l.cash).toBe(was.cash + t.cash - deal.cash);
      expect(l.bondsHeld).toBe(was.bondsHeld + t.bondsHeld);
      for (const a of ['overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear', 'bonds', 'bondInterest'] as const) expect(l[a], a).toBe(was[a] + t[a]);
      expect(l.revolver).toBe(was.revolver + t.revolver - deal.credit);
      expect(l.acquisitionLoan).toBe(was.acquisitionLoan + t.acquisitionLoan - deal.loan);
      expect([s.tax.ytdAccrued, s.taxLoan.ticksLeft]).toEqual(ytd);
      // What was paid for them, no more and no less, is what the assets now stand at.
      const held = (x: typeof l) => x.ppe + x.accumDep + x.land + x.surveys + x.inventory, paid = deal.toFounder + deal.exchanged + deal.assumed - t.cash - t.bondsHeld;
      expect(held(l) + l.goodwill + l.disposal - held(was) - was.goodwill - was.disposal).toBe(paid);
      if (dear) {
        for (const a of ['ppe', 'accumDep', 'land', 'surveys', 'inventory'] as const) expect(l[a], a).toBe(was[a] + t[a]);
        expect(l.goodwill).toBe(deal.goodwill);
        expect(deal.goodwill).toBe(paid - held(t));
      } else {
        // Everything is written down by the same part, land and surveys too; wear is not touched.
        const part = paid / held(t);
        expect(part).toBeLessThan(1); expect(part).toBeGreaterThan(0);
        expect(deal.goodwill).toBe(0);
        expect((l.land - was.land) / t.land).toBeCloseTo(part, 4);
        expect((l.ppe - was.ppe) / t.ppe).toBeCloseTo(part, 4);
        for (const [i, f] of s.facilities.slice(mine).entries()) {
          if (i) expect(Math.abs(f.book - f.accumDep - sites[i].net * part)).toBeLessThan(3);
          expect(f.machines?.map((m) => [m.n, m.q])).toEqual(sites[i].q);
          expect(sum((f.machines ?? []).map((m) => m.d ?? 0))).toBeLessThanOrEqual(f.accumDep);
        }
      }
      // Its founder has the price and their own money.
      expect((s.capital!.others ?? 0) - others).toBe(deal.toFounder + hers);
      expect(money(s) - before).toBe(deal.credit + deal.loan);
      for (let i = 0; i < 30; i++) { advanceTick(s); checkBooks(s); addsUp(s); }
    }
  }, 240_000);

  it('P5 carries over stock, freight, surveys, settings, debts and memory, each once, and leaves no trace of the old company', () => {
    const { s, c } = meet(), had = structuredClone(c), own = structuredClone(packState(s)), mine = s.facilities.length;
    const lanes = structuredClone(E.lanesOf(c)), docks = structuredClone(E.terminalsOf(c)), issued = bondsOf(s, c.id).map((b) => b.id), gone = structuredClone(s.capital!.takeovers ?? []);
    // Another company has bought land from it before, and may sell that back only to a buyer who pays as much.
    s.plots![0].from = c.id; s.plots![0].paid = 5_00;
    c.plots![0].from = idOf(s, 'Vantage Property');
    priced(s, true);
    takeOver(s, s, c);
    checkBooks(s); addsUp(s);
    // Buildings: no number twice.
    const got = s.facilities.slice(mine);
    expect(new Set(s.facilities.map((f) => f.id)).size).toBe(mine + had.facilities.length);
    expect(Math.max(...s.facilities.map((f) => f.id))).toBeLessThan(s.nextFacilityId);
    for (const [i, f] of got.entries()) for (const k of ['level', 'automation', 'features', 'staffPct', 'stance', 'maintFloor', 'saasPct', 'machineMinQ', 'machineMaxPrice', 'replaceBelowQ', 'machineWant', 'peaker', 'soil', 'soilFloor', 'chemCap', 'winterFallow', 'crop', 'cropSites',
      'reserve', 'reserve0', 'reserveSites', 'depositCost', 'depletionDue', 'prospect', 'autoProspect', 'unsurveyed', 'site', 'paused', 'buildTicksLeft', 'count'] as const) expect(f[k], `${f.recipe} ${k}`).toEqual(had.facilities[i][k]);
    // Stock where it lies, and work in progress.
    for (const id of new Set([...Object.keys(had.inv), ...Object.keys(own.inv)]) as Set<ProductId>) {
      expect(s.inv[id]!.qty).toBe((had.inv[id]?.qty ?? 0) + (own.inv[id]?.qty ?? 0));
      expect(s.inv[id]!.cost).toBe((had.inv[id]?.cost ?? 0) + (own.inv[id]?.cost ?? 0));
      expect(sum(s.invAt![id]!)).toBe(s.inv[id]!.qty);
      if (had.invAt![id]) expect(s.invAt![id]).toEqual(had.invAt![id]!.map((n, i) => n + (own.invAt![id]?.[i] ?? 0)));
    }
    expect(s.wip ?? {}).toEqual(had.wip ?? {});
    // Freight.
    expect(E.lanesOf(s)).toEqual(lanes.map((x) => ({ ...x, owner: keyOf(s) })));
    expect(E.terminalsOf(s)).toEqual(docks.map((x) => ({ ...x, owner: keyOf(s) })));
    expect(s.laneFees ?? {}).toEqual(had.laneFees ?? {});
    // Surveys: both rounds, with their fees, reviewed together.
    expect(s.surveys!.map(({ id: _i, ...x }) => x)).toEqual([...own.surveys!, ...had.surveys!].map(({ id: _i, ...x }) => x));
    expect(new Set(s.surveys!.map((x) => x.id)).size).toBe(3);
    // Settings: the buyer's where it ran that kind of building, the others' for the rest.
    expect(s.policy.F18).toEqual(own.policy.F18);
    expect(s.policy.F15).toEqual(had.policy.F15); expect(s.policy.M10).toEqual(had.policy.M10);
    expect(s.policy.F1).toEqual(own.policy.F1);
    expect([s.parByType!.M17, s.parByType!.F15]).toEqual([6, 5]);
    // The stock its cafés held comes on top of the buyer's own.
    expect(s.stockTargets!['F18:F8'].max).toBeGreaterThan(4000); expect(s.stockTargets!['F18:F8'].max - s.stockTargets!['F18:F8'].min).toBe(1000);
    expect(s.buyLimits).toEqual({ 'F18:F8': { minQ: 40 }, 'F15:M10': { minQ: 12 } });
    expect(s.salesLog!.F15).toEqual(had.salesLog!.F15); expect(s.salesLog!.F18).toBeUndefined();
    // Customers and marketing.
    expect(s.brand!.F15).toBe(had.brand!.F15! + 1_000_00);
    expect(s.lastLocal).toEqual(had.lastLocal);
    // Bonds: issued ones and held ones stay, what was on offer or on order does not, and no price is asked for its land any more.
    expect(bondsOf(s).map((b) => b.id)).toEqual(issued);
    expect(Object.keys(s.bondsOwned!)).toEqual(Object.keys(had.bondsOwned!));
    expect([s.capital!.offers!.filter((o) => o.issuer === keyOf(s)), s.bondOrder, s.plots!.some((p) => p.ask !== undefined)]).toEqual([[], undefined, false]);
    expect(s.plots![0]).toMatchObject({ paid: 5_00 }); expect(s.plots![0].from).toBeUndefined();
    expect(s.plots!.some((p) => p.from === idOf(s, 'Vantage Property'))).toBe(true);
    // Nothing of it is left, on file either.
    expect(s.capital!.takeovers!.length).toBe(gone.length + 1);
    expect(mentions(s, c)).toEqual([]);
    expect(Object.values(c.ledger).every((n) => n === 0)).toBe(true);
    expect([c.facilities, c.plots, c.surveys, c.inv, c.policy, c.brand, c.bondOrder, c.bondsOwned]).toEqual([[], [], [], {}, {}, {}, undefined, undefined]);
    const rows = toRows(s);
    expect(rows.companies.some((r) => r.id === c.id)).toBe(false);
    const back = fromRows(rows);
    expect(JSON.stringify(packState(back))).toBe(JSON.stringify(packState(s)));
    // The rounds come back and can be reviewed, and both copies play on alike.
    advance(s, LAND.surveyWeeks); advance(back, LAND.surveyWeeks);
    checkBooks(s); addsUp(s);
    expect(JSON.stringify(packState(back))).toBe(JSON.stringify(packState(s)));
    expect(E.surveyFinds(s).length).toBe(3);
    expect(E.reviewSurvey(s, [{ id: E.surveyFinds(s)[2].id, tenure: 'buy' }])).toBeNull();
    checkBooks(s); addsUp(s);
  }, 240_000);

  it('P6 pays a founder who owned land and machines once, and starts them again by the ordinary rules', () => {
    F.aiTakeovers = true;
    try {
      const s = estate(), r = blankCompany(s, 'Bidder Co', 'MANUFACTURING_LOGISTICS'), x = listingOf(s)!;
      post(r.ledger, { cash: 900_000_000_00, paidIn: -900_000_000_00 }, r.cf, 'financing');
      r.history.push({ tick: s.tick, ledger: { ...r.ledger }, cf: { ...r.cf } });
      s.rivals!.push(r);
      ensureCapital(s); E.linkWorld(s);
      const pool = Math.floor(x.shares * 0.6);
      x.public = true; x.held = { founder: x.shares - pool, pool, personal: 0 };
      checkBooks(s);
      s.founder!.run.grant = 50_000_00; s.gov!.grantsPaid = 50_000_00;
      const cash = s.personal.cash, count = s.facilities.length, sold = s.gov!.landBuybacks ?? 0;
      expect(sellToBidder(s, idOf(s, 'Bidder Co'))).toBeNull();
      checkBooks(s); addsUp(s, r);
      const deal = s.capital!.takeovers!.at(-1)!, reset = s.founder!.resets.at(-1)!, tax = exitTax(cash + deal.toFounder - 50_000_00, restartAllowance(s.founder!.run.startSkills));
      const plainPrice = Math.round((deal.price * (x.shares - pool)) / SH);
      expect(deal).toMatchObject({ premium: Math.round(plainPrice * F.controlPremium), toFounder: plainPrice + Math.round(plainPrice * F.controlPremium) });
      expect(reset).toMatchObject({ soldTo: keyOf(r), tax });
      expect(reset.forced).toBeUndefined();
      // The money of the sale passed the exit tax, so what starts the new company pays no entry tax; more than that does.
      expect(s.personal.cash + s.ledger.cash).toBe(cash + deal.toFounder - 50_000_00 - tax);
      expect(s.founder!.run).toMatchObject({ putIn: K.startingInjection, freeIn: s.founder!.taxedCash });
      expect(s.founder!.run.entryTaxPaid ?? 0).toBe(0);
      expect(E.entryTax(s, s.personal.cash)).toBe(0);
      s.personal.cash += 5_000_000_00;
      expect(E.entryTax(s, s.personal.cash)).toBeGreaterThan(0);
      s.personal.cash -= 5_000_000_00;
      expect(s.founder!.run.grant).toBeUndefined();
      expect(s.gov!.grantsPaid).toBe(0);
      // Its land went back to the cities once, before the deal; nothing of the old company is with the founder or the bidder twice.
      expect(s.gov!.landBuybacks! - sold).toBeGreaterThan(0);
      expect([s.facilities, s.plots, s.surveys, E.terminalsOf(s), E.lanesOf(s), s.ledger.land]).toEqual([[], [], [], [], [], 0]);
      expect(r.facilities.length).toBe(count);
      expect([r.ledger.land, r.ledger.surveys]).toEqual([0, 0]);
      expect(r.facilities.every((f) => f.land === undefined && f.machines === undefined && f.condition <= 1)).toBe(true);
      advance(s, 30);
      checkBooks(s);
    } finally { F.aiTakeovers = false; }
  }, 240_000);
});

describe('stage M: parts of a share', () => {
  it('M1 lets a founder with little money buy into the dearest company, by amount or by number', () => {
    const { s, c, key } = withShares(), x = listingOf(s, key)!;
    // One share is worth $20,000.
    x.shares = 1_000 * SH; x.held.pool = x.shares;
    ensureCapital(s); s.personal.cash = 50_00;
    expect(fairValue(c) / 1_000).toBe(20_000_00);
    refuses(s, () => buyShares(s, key, SH), /personal cash/);
    const n = sharesForMoney(s, key, 50_00, 'buy');
    expect(n).toBe(2);
    keeps(s, () => buyShares(s, key, n));
    expect(s.personal.cash).toBeGreaterThanOrEqual(0);
    expect(portfolioView(s).shares[0]).toMatchObject({ mine: 2, stake: 2 / x.shares });
    keeps(s, () => sellShares(s, key, 1));
    keeps(s, () => sellShares(s, key, 1));
    expect(s.personal.portfolio!.shares).toEqual({});
    refuses(s, () => buyShares(s, key, 0.5), /thousandth/);
  });

  it('M2 neither makes nor loses a cent or a piece of a share in thousands of odd payments and trades', () => {
    const s = listed(100_003 * SH + 7), x = listingOf(s)!;
    const o = withShares(), y = listingOf(o.s, o.key)!;
    for (let i = 1; i <= 400; i++) {
      keeps(s, () => payDividend(s, 1 + ((i * 7919) % 100_003)));
      const amount = 1 + ((i * 104_729) % 1_000_003), part = splitPayment(x, amount);
      expect(part.founder + part.pool + part.personal + part.others).toBe(amount);
      expect(part.pool).toBe(Math.floor((amount * x.held.pool) / x.shares));
      const n = 1 + ((i * 7_907) % 9_973);
      if (i % 3) { if (n <= shareQuote(o.s, o.key, 1)!.roomToBuy) keeps(o.s, () => buyShares(o.s, o.key, n)); }
      else keeps(o.s, () => sellShares(o.s, o.key, Math.min(n, y.held.personal)));
    }
    expect(y.held.personal % SH).not.toBe(0);
    // The odd cent goes to the founder of a player's company, and to the investors of a computer-run one.
    y.held.personal = Math.floor(y.shares / 3); y.held.pool = y.shares - y.held.personal;
    expect(splitPayment(y, 100)).toMatchObject({ founder: 0, personal: 33, pool: 67 });
  });

  it('M3 brings an old save that counted whole shares to thousandths, with the same parts and prices', () => {
    const s = newGame(1, { personalCash: 50_000_000_00 }), key = keyOf(s.rivals![0]);
    advance(s, 5);
    keeps(s, () => buyShares(s, key, 1_000 * SH));
    advance(s, 1);
    const old = JSON.parse(JSON.stringify(packState(s))) as GameState, book = old.capital!;
    old.schema = 2;
    for (const x of book.listings) {
      x.shares /= SH; for (const k of ['founder', 'pool', 'personal'] as const) x.held[k] /= SH;
      for (const k of Object.keys(x.bought?.by ?? {})) x.bought!.by[k] /= SH;
    }
    old.personal.portfolio!.shares[key].n /= SH;
    upgradeSave(old);
    expect(JSON.stringify(packState(old).capital!.listings)).toBe(JSON.stringify(s.capital!.listings));
    expect(old.personal.portfolio).toEqual(s.personal.portfolio);
    upgradeSave(old);
    expect(listingOf(old, key)!.shares).toBe(listingOf(s, key)!.shares);
    advance(s, 4); advance(old, 4);
    checkBooks(old);
    expect(portfolioView(old).worth).toBe(portfolioView(s).worth);
  });

  it('M4 finds the largest order for an amount of money, never dearer than that', () => {
    const { s, c, key } = withShares();
    for (const cents of [1, 3, 99, 1_00, 1234_56, 500_000_00]) {
      const n = sharesForMoney(s, key, cents, 'buy');
      if (n) expect(shareTradeQuote(s, key, n, 'buy').cash).toBeLessThanOrEqual(cents);
      expect(shareTradeQuote(s, key, n + 1, 'buy').cash).toBeGreaterThan(cents);
    }
    keeps(s, () => buyShares(s, key, sharesForMoney(s, key, 100_000_00, 'buy')));
    const n = sharesForMoney(s, key, 40_000_00, 'sell');
    expect(shareTradeQuote(s, key, n, 'sell').cash).toBeLessThanOrEqual(40_000_00);
    expect(shareTradeQuote(s, key, n + 1, 'sell').cash).toBeGreaterThanOrEqual(40_000_00 - 3);
    expect(sharesForMoney(s, key, 1e12, 'sell')).toBe(listingOf(s, key)!.held.personal);
    expect([sharesForMoney(s, key, 0, 'buy'), sharesForMoney(s, 'Nobody', 100, 'buy'), sharesForMoney(s, key, NaN, 'buy')]).toEqual([0, 0, 0]);
    expect(fairValue(c)).toBeGreaterThan(0);
  });
});

describe('stage I: computer-run companies issue shares on demand', () => {
  /** As `keeps`, where a company may use the money to pay its credit line down: that lender is outside the capital markets. */
  const keeps = (s: GameState, act: () => string | null): void => {
    const net = () => money(s) + companiesOf(s).reduce((a, c) => a + c.ledger.revolver + c.ledger.overdraft, 0), before = net();
    expect(act()).toBeNull();
    expect(net()).toBe(before);
    checkBooks(s);
  };
  /** Other players buy what the investors hold, all but `left` shares, at what the investors paid. */
  const crowd = (s: GameState, key: string, left = 0): void => {
    const x = listingOf(s, key)!, n = x.held.pool - left, cost = left ? Math.round((x.poolCost * n) / x.held.pool) : x.poolCost;
    if (n <= 0) return;
    x.held.pool -= n; x.held.others = (x.held.others ?? 0) + n; x.poolCost -= cost; s.capital!.pool.cash += cost;
    checkBooks(s);
  };
  /** A computer-run company with a drawn credit line that its cash does not cover, held by other players but for `left` shares. */
  const indebted = (left = 0, debt = 8_000_000_00) => {
    const { s, c, key } = withShares();
    post(c.ledger, { ppe: 20_000_000_00 + debt, cash: -18_000_000_00, revolver: -debt, paidIn: -2_000_000_00 }, undefined);
    c.cf.investing -= 18_000_000_00;
    advance(s, 1);
    crowd(s, key, left);
    return { s, c, key, x: listingOf(s, key)! };
  };

  it('I1 sells what investors hold first, then new shares at no less than fair value: others lose percentage, not value', () => {
    const { s, c, key, x } = indebted(500 * SH), week = Math.floor(F.aiIssuePerWeek * x.shares);
    expect(forSale(c, x)).toEqual({ pool: 500 * SH, fresh: week });
    keeps(s, () => buyShares(s, key, 500 * SH));
    expect(x.issued).toBeUndefined();
    const before = { shares: x.shares, price: fairValue(c) / x.shares, paidIn: c.ledger.paidIn, debt: c.ledger.revolver, others: x.held.others }, n = 1_000 * SH, q = shareTradeQuote(s, key, n, 'buy');
    expect(q).toMatchObject({ error: null, fresh: n });
    keeps(s, () => buyShares(s, key, n));
    expect(x.shares).toBe(before.shares + n);
    expect(x.held).toMatchObject({ pool: 0, personal: 1_500 * SH, others: before.others });
    expect(before.paidIn - c.ledger.paidIn).toBe(q.cash);
    // It has nothing to build, so the money goes to its credit line.
    expect(c.ledger.revolver - before.debt).toBe(q.cash);
    expect(fairValue(c) / x.shares).toBeGreaterThanOrEqual(before.price);
    // Demand shows in the price.
    expect(x.pressure).toBeGreaterThan(0);
    // Even where sellers have pushed the price under fair value, new shares are not sold under it.
    x.pressure = -0.2;
    const low = shareTradeQuote(s, key, 100 * SH, 'buy');
    expect(low.average).toBeGreaterThan((fairValue(c) / x.shares) * SH);
  });

  it('I2 issues nothing without a use for the cash, and refuses what is not for sale', () => {
    const { s, c, key } = withShares();
    crowd(s, key, 50 * SH);
    expect(cashUse(c)).toEqual({ growth: 0, debt: 0 });
    refuses(s, () => buyShares(s, key, 50 * SH + 1), /Only 50 shares are for sale.*no use for more cash/);
    keeps(s, () => buyShares(s, key, 50 * SH));
    refuses(s, () => buyShares(s, key, 1), /No shares are for sale/);
    expect(shareQuote(s, key, 1)).toMatchObject({ roomToBuy: 0, fresh: 0 });
    expect(s.rivals!.length).toBe(1);
    // Debt that its own spare cash covers is no use for new money either; nor does a company behind on its bonds sell any.
    post(c.ledger, { ppe: 5_000_000_00, revolver: -5_000_000_00 });
    expect(forSale(c, listingOf(s, key)!).fresh).toBe(0);
    const d = indebted();
    d.c.credit!.missed = { bond: 1, tick: 1 };
    refuses(d.s, () => buyShares(d.s, d.key, 1), /for sale/);
    // A company run by a player never issues by itself.
    const p = withShares(true);
    crowd(p.s, p.key, 10);
    refuses(p.s, () => buyShares(p.s, p.key, 11), /Investors do not hold that many/);
  });

  it('I3 sells at most 1% new shares a week, and never more than it can use', () => {
    const { s, c, key, x } = indebted(), start = x.shares, week = Math.floor(F.aiIssuePerWeek * start);
    for (const n of [3_000 * SH, 3_000 * SH]) keeps(s, () => buyShares(s, key, n));
    expect(forSale(c, x).fresh).toBe(week - 6_000 * SH);
    refuses(s, () => buyShares(s, key, week - 6_000 * SH + 1), /only a few new ones a week/);
    keeps(s, () => buyShares(s, key, week - 6_000 * SH));
    refuses(s, () => buyShares(s, key, 1), /No shares are for sale/);
    advance(s, 1);
    expect(forSale(c, x).fresh).toBe(Math.floor(F.aiIssuePerWeek * x.shares));
    // Little debt left: only as much as that.
    const owed = cashUse(c).debt;
    post(c.ledger, { revolver: owed - 10_000_00, ppe: 10_000_00 - owed });
    const spare = cashUse(c).debt, { fresh } = forSale(c, x);
    expect(fresh).toBeLessThan(week);
    expect(fresh * (fairValue(c) / x.shares)).toBeLessThanOrEqual(spare);
    // What growth asks for is what the company's own growth rule is short of.
    const r = newGame(1);
    advance(r, 12);
    const short = r.rivals!.filter((y) => blockedGrowth(y) > 0);
    expect(short.length).toBeGreaterThan(0);
    for (const y of r.rivals!) expect(cashUse(y).growth).toBe(blockedGrowth(y) > 0 ? 2 * blockedGrowth(y) - y.ledger.cash : 0);
  });

  it('I4 lets a holder who was diluted under 5% buy back up to it, and no further', () => {
    const { s, key, x } = indebted(50_000 * SH), cap = Math.floor(F.aiOwnershipCap * x.shares);
    keeps(s, () => buyShares(s, key, cap));
    refuses(s, () => buyShares(s, key, 1), /cannot buy more/);
    // Newcomers buy new shares: the holder's part shrinks.
    x.shares += 40_000 * SH; x.held.others! += 40_000 * SH;
    expect(x.held.personal / x.shares).toBeLessThan(F.aiOwnershipCap);
    advance(s, 1);
    const room = Math.floor(F.aiOwnershipCap * x.shares) - cap;
    expect(shareQuote(s, key, 1)!.capRoom).toBe(room);
    refuses(s, () => buyShares(s, key, room + 1), /at most 5%/);
    keeps(s, () => buyShares(s, key, room));
  });

  it('I5 loses money on every round trip through an issue', () => {
    for (const start of [0, -0.25, 0.1]) for (const parts of [1, 5]) for (const wait of [0, 1, 4]) {
      const { s, c, key, x } = indebted(), cash = s.personal.cash, n = 5_000 * SH;
      x.pressure = start;
      // Nothing else happens in the weeks between.
      const frozen = JSON.stringify([fairValue(c) / x.shares]);
      for (let i = 0; i < parts; i++) keeps(s, () => buyShares(s, key, n / parts));
      expect(fairValue(c) / x.shares).toBeGreaterThanOrEqual(JSON.parse(frozen)[0] as number);
      for (let i = 0; i < wait; i++) advance(s, 1);
      for (let i = 0; i < parts; i++) keeps(s, () => sellShares(s, key, n / parts));
      expect(s.personal.cash - cash, `from ${start} in ${parts} after ${wait}`).toBeLessThan(0);
    }
  });

  it('I6 works beside an owner refinancing, dividends and the reserve', () => {
    const s = newGame(1, { personalCash: 900_000_000_00 });
    advance(s, 5);
    const r = s.rivals![0], key = keyOf(r), x = listingOf(s, key)!;
    crowd(s, key);
    const gone = r.ledger.cash;
    post(r.ledger, { disposal: gone + 5_000_000_00, cash: -gone, overdraft: -5_000_000_00 }, r.cf, 'operating');
    const { fresh } = forSale(r, x), n = Math.min(1_000 * SH, fresh);
    expect(n).toBeGreaterThan(0);
    const rights = x.rights.length;
    keeps(s, () => buyShares(s, key, n));
    expect(x.rights.length).toBe(rights);
    // The owners put in the rest, and their new shares are for sale again.
    rivalStep(r);
    checkBooks(s);
    expect(r.ledger.overdraft).toBe(0);
    expect(x.rights.length).toBe(rights + (r.ai!.rescues ?? 0));
    expect(x.held.pool).toBeGreaterThan(0);
    // Money raised for growth is not paid out again: growth steps are in the reserve twice over.
    const g = newGame(1, { personalCash: 900_000_000_00 });
    advance(g, 11);
    let seen = 0;
    for (const c of g.rivals!) {
      const y = listingOf(g, keyOf(c))!, use = cashUse(c);
      if (use.growth <= 0) continue;
      crowd(g, keyOf(c));
      keeps(g, () => buyShares(g, keyOf(c), Math.min(forSale(c, y).fresh, 10_000 * SH)));
      const paid = c.ledger.dividends;
      expect(c.ledger.cash).toBeLessThanOrEqual(reserveOf(c));
      rivalPayouts(g, 12);
      expect(c.ledger.dividends).toBe(paid);
      seen++;
    }
    expect(seen).toBeGreaterThan(0);
    advance(g, 24);
    checkBooks(g);
  });

  it('I7 stays healthy through ten years in which new players keep buying everything that is for sale', () => {
    const s = newGame(1, { personalCash: 900_000_000_000_00 }), names = s.rivals!.map(keyOf), fresh: Record<string, number> = {};
    for (const k of names) crowd(s, k);
    for (let t = 1; t <= 480; t++) {
      advanceTick(s);
      for (const r of s.rivals!) {
        const k = keyOf(r), x = listingOf(s, k)!, sale = forSale(r, x), n = Math.min(sale.fresh, Math.floor(F.aiOwnershipCap * x.shares));
        crowd(s, k);
        if (n < 1) continue;
        keeps(s, () => buyShares(s, k, n));
        fresh[k] = (fresh[k] ?? 0) + n;
        // The next buyer is somebody else.
        const p = s.personal.portfolio!, mine = p.shares[k];
        x.held.others = (x.held.others ?? 0) + mine.n; x.held.personal = 0; p.sold += mine.cost; delete p.shares[k];
      }
    }
    checkBooks(s);
    expect(s.rivals!.map(keyOf)).toEqual(names);
    expect(Object.values(fresh).some((n) => n > 0)).toBe(true);
    for (const r of s.rivals!) { expect(r.ledger.overdraft).toBe(0); expect(r.ai!.rescues ?? 0).toBeLessThanOrEqual(2); }
  }, 240_000);
});

describe('stage O: bond offers, standing orders and bonds that companies hold', () => {
  const want = (o: Partial<BondStandingOrder> = {}) => ({ minCouponBp: 600, worstGrade: BBB, minFace: 0, maxFace: 10_000_000_00, maxTerm: 480, limit: 5_000_000_00, perIssuer: 5_000_000_00, ...o });
  /** The player's sound company and others, each run by another player, with $20M in cash. */
  function club(...names: string[]): { s: GameState; cos: GameState[] } {
    const s = rich(), cos = names.map((name) => {
      const c = blankCompany(s, name, 'MANUFACTURING_LOGISTICS');
      post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
      c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
      return asPlayers(c);
    });
    s.rivals = cos;
    ensureCapital(s);
    checkBooks(s);
    return { s, cos };
  }
  /** Investors buy nothing in the coming week. */
  const noPool = (s: GameState) => { s.capital!.pool.weekLeft = 0; };
  const faces = (s: GameState, id = s.capital!.bonds.at(-1)!.id) => s.capital!.bonds.find((b) => b.id === id)!.held;

  it('O1 posts an offer now and sells it in the next week, with interest from the week after that', () => {
    const { s } = club('Lender Co'), cash = s.ledger.cash;
    keeps(s, () => offerBond(s, order(1_000_000, 650)));
    expect(s.capital!.offers).toEqual([{ id: 1, issuer: keyOf(s), size: 1_000_000_00, face: 1_000_000_00, couponBp: 650, termTicks: 240, mode: 'all', posted: 0 }]);
    expect(offersOf(s)[0]).toMatchObject({ mine: true, likely: 1_000_000_00 });
    expect([s.ledger.cash, s.ledger.bonds, s.capital!.bonds.length]).toEqual([cash, 0, 0]);
    const before = money(s);
    advanceTick(s);
    checkBooks(s);
    expect(money(s)).toBe(before);
    expect(s.capital!.offers).toEqual([]);
    expect(s.ledger).toMatchObject({ cash: cash + 985_000_00, bonds: -1_000_000_00, bondInterest: 0 });
    expect(s.capital!.bonds[0]).toMatchObject({ issued: 1, matures: 241 });
    expect(s.exceptions.some((e) => /Sold \$1,000,000 of bonds/.test(e.text))).toBe(true);
    advanceTick(s);
    expect(s.ledger.bondInterest).toBeLessThan(0);
    // Only a few offers at a time.
    for (let i = 0; i < F.bondOffers; i++) expect(offerBond(s, order(50_000, 650))).toBeNull();
    refuses(s, () => offerBond(s, order(50_000, 650)), /5 offers open/);
  });

  it('O2 fills investors first, then standing orders: the lowest accepted interest first and equal ones evenly', () => {
    const { s, cos: [a, b, c] } = club('Alder Co', 'Birch Co', 'Cedar Co');
    expect(setBondOrder(a, want({ minCouponBp: 625, limit: 300_000_00 }))).toBeNull();
    expect(setBondOrder(b, want({ minCouponBp: 600, limit: 2_000_000_00 }))).toBeNull();
    expect(setBondOrder(c, want({ minCouponBp: 600, limit: 101_000_00 }))).toBeNull();
    s.capital!.pool.weekLeft = 197_000_00;
    keeps(s, () => offerBond(s, order(1_000_000, 650)));
    const before = money(s), cash = s.ledger.cash, pool = s.capital!.pool.cash;
    settleOffers(s, 1);
    checkBooks(s);
    expect(money(s)).toBe(before);
    // Investors $200,000. Then b and c at 6.00%: c gets its whole $101,000 and b the rest. a, at 6.25%, gets nothing.
    expect(faces(s)).toEqual({ pool: 200_000_00, personal: 0, companies: { [b.id]: 699_000_00, [c.id]: 101_000_00 } });
    expect(s.ledger.cash - cash).toBe(1_000_000_00 - 15_000_00);
    expect(pool - s.capital!.pool.cash).toBe(200_000_00 - 15_000_00);
    expect(b.ledger.bondsHeld).toBe(699_000_00);
    expect(b.bondOrder!.spent).toBe(699_000_00);
    // Each of them lent to another player's company directly, which the operator's report hears of. What investors took is no deal between players.
    const deal = (buyer: string, face: number) => ({ kind: 'security', tick: 1, what: 'bond', issuer: keyOf(s), bond: 1, seller: keyOf(s), buyer, units: face, price: face, market: expect.any(Number), fraction: face / 1_000_000_00, heldAfter: face / 1_000_000_00 });
    expect(s.deals!.list).toEqual([deal(keyOf(b), 699_000_00), deal(keyOf(c), 101_000_00)]);
    // Lots that do not divide go one each in the order of the realm.
    const lot = F.bondLot, o = (minCouponBp: number, most: number) => ({ minCouponBp, most: most * lot });
    expect(shareOut(11 * lot, [o(600, 50), o(600, 50), o(600, 50)]).map((n) => n / lot)).toEqual([4, 4, 3]);
    expect(shareOut(20 * lot, [o(625, 50), o(600, 5), o(600, 50)]).map((n) => n / lot)).toEqual([0, 5, 15]);
    expect(shareOut(90 * lot, [o(625, 50), o(600, 5), o(600, 50)]).map((n) => n / lot)).toEqual([35, 5, 50]);
    expect(shareOut(2 * lot, [o(600, 0), o(600, 9), o(600, 9), o(600, 9)]).map((n) => n / lot)).toEqual([0, 1, 1, 0]);
  });

  it('O3 keeps to every filter and limit of an order, and never buys for a computer-run company', () => {
    const got = (o: Partial<BondStandingOrder>, offer = order(500_000, 650, 'partial'), grade: Grade = BBB, prepare?: (c: GameState) => void) => {
      const { s, cos: [c] } = club('Lender Co');
      expect(setBondOrder(c, want(o))).toBeNull();
      prepare?.(c);
      expect(offerBond(s, offer)).toBeNull();
      s.credit!.grade = grade;
      noPool(s);
      settleOffers(s, 1);
      checkBooks(s);
      return c.ledger.bondsHeld / 100;
    };
    expect(got({})).toBe(500_000);
    expect(got({ minCouponBp: 650 })).toBe(500_000);
    expect(got({ minCouponBp: 651 })).toBe(0);
    expect(got({}, undefined, idx('BB'))).toBe(0);
    expect(got({ worstGrade: idx('BB') }, undefined, idx('BB'))).toBe(500_000);
    expect(got({ minFace: 501_000_00 })).toBe(0);
    expect(got({ maxFace: 499_000_00 })).toBe(0);
    expect(got({ limit: 120_000_00 })).toBe(120_000);
    expect(got({ perIssuer: 80_000_00 })).toBe(80_000);
    expect(got({}, undefined, BBB, (c) => post(c.ledger, { disposal: 19_900_000_00 - 50, cash: 50 - 19_900_000_00 }, c.cf))).toBe(100_000);
    expect(got({}, undefined, BBB, (c) => { c.credit!.grade = D; })).toBe(0);
    // Less than an issue's smallest size is not sold.
    expect(got({ limit: 49_000_00 })).toBe(0);
    // The limit is for everything bought since the order was set, and one company counts over all its bonds.
    const { s, cos: [c] } = club('Lender Co');
    expect(setBondOrder(c, want({ limit: 300_000_00, perIssuer: 200_000_00 }))).toBeNull();
    for (let i = 0; i < 3; i++) { expect(offerBond(s, order(150_000, 650, 'partial'))).toBeNull(); noPool(s); settleOffers(s, 1); checkBooks(s); }
    expect(c.bondOrder!.spent).toBe(200_000_00);
    // Orders that make no sense, and companies that may not have one.
    const before = JSON.stringify(c);
    expect(setBondOrder(c, want({ minCouponBp: -1 }))).toMatch(/interest/);
    expect(setBondOrder(c, want({ worstGrade: D }))).toMatch(/rating/);
    expect(setBondOrder(c, want({ limit: 1_50 }))).toMatch(/steps/);
    expect(setBondOrder(c, want({ minFace: 2_000_00, maxFace: 1_000_00 }))).toMatch(/smaller/);
    expect(setBondOrder(c, want({ limit: 0 }))).toMatch(/at least/);
    expect(JSON.stringify(c)).toBe(before);
    c.kind = 'computer';
    expect(setBondOrder(c, want())).toMatch(/Computer-run/);
  });

  it('O4 sells an all-or-nothing offer only whole, keeps what is unsold on offer, and lets the issuer withdraw it', () => {
    const { s, cos: [c] } = club('Lender Co');
    noPool(s);
    expect(setBondOrder(c, want({ limit: 400_000_00 }))).toBeNull();
    keeps(s, () => offerBond(s, order(500_000, 650, 'all')));
    keeps(s, () => offerBond(s, order(600_000, 650, 'partial')));
    settleOffers(s, 1);
    checkBooks(s);
    expect(s.capital!.offers!.map((o) => [o.mode, o.size, o.face])).toEqual([['all', 500_000_00, 500_000_00], ['partial', 600_000_00, 200_000_00]]);
    // The rest sells as soon as somebody wants it, here the investors a week later.
    s.capital!.pool.weekLeft = 250_000_00;
    settleOffers(s, 2);
    checkBooks(s);
    expect(s.capital!.offers!.map((o) => o.mode)).toEqual(['all']);
    expect(c.capital!.bonds.map((b) => b.face)).toEqual([400_000_00, 200_000_00]);
    expect(withdrawOffer(c, 1)).toBe('No such offer');
    keeps(s, () => withdrawOffer(s, 1));
    expect(s.capital!.offers).toEqual([]);
    advance(s, 3);
    expect(-s.ledger.bonds).toBe(600_000_00);
    // A computer-run company takes back at the end of the quarter what nobody bought.
    c.kind = 'computer'; delete c.bondOrder;
    const own = s.capital!.bonds.find((b) => b.held.companies)!;
    c.kind = 'human'; keeps(s, () => sellHeldBond(c, own.id, 400_000_00, s)); c.kind = 'computer';
    expect(offerBond(c, order(9_000_000, 650, 'partial'))).toBeNull();
    while (s.tick < 11) advanceTick(s);
    const left = s.capital!.offers![0];
    expect(left.face).toBeGreaterThan(0);
    expect(left.face).toBeLessThan(left.size);
    advanceTick(s);
    expect(s.capital!.offers!.some((o) => o.id === left.id)).toBe(false);
  });

  it('O5 pays a company its coupons, taxes them, and pays it back at the end or when called', () => {
    const start = () => {
      const { s, cos: [c] } = club('Lender Co');
      expect(setBondOrder(c, want({ limit: 333_000_00 }))).toBeNull();
      s.capital!.pool.weekLeft = 200_000_00;
      expect(offerBond(s, order(500_000, 650, 'partial'))).toBeNull();
      advanceTick(s);
      checkBooks(s);
      expect(c.ledger.bondsHeld).toBe(faces(s).companies![c.id]);
      return { s, c, b: s.capital!.bonds[0], face: c.ledger.bondsHeld };
    };
    const { s, c, b, face } = start(), quarterly = Math.floor((quarterCoupon(b) * face) / b.face), was = money(s), pretax = c.tax.ytdPretax, op = c.cf.operating;
    advance(s, 12);
    checkBooks(s);
    expect(money(s)).toBe(was);
    expect(-c.ledger.bondIncome).toBe(quarterly);
    expect(c.cf.operating - op).toBe(quarterly);
    expect(c.tax.ytdPretax - pretax).toBe(quarterly);
    const st = statementsBetween(c.history[0], { tick: s.tick, ledger: c.ledger, cf: c.cf });
    expect(st.income).toMatchObject({ bondIncome: quarterly, pretax: quarterly });
    expect(st.balance).toMatchObject({ bondsHeld: face });
    expect(st.balance.totalAssets).toBe(st.balance.totalLiabilities + st.balance.equity);
    advanceTick(s);
    expect(-c.ledger.incomeTax).toBeLessThan(0);
    // Called early: the premium is shared too.
    const q = callQuote(s, b.id)!, cash = c.ledger.cash;
    keeps(s, () => callBond(s, b.id));
    expect(c.ledger.bondsHeld).toBe(0);
    expect(c.bondsOwned).toBeUndefined();
    expect(c.ledger.cash - cash).toBe(Number((BigInt(q.interest) * BigInt(face)) / BigInt(500_000_00)) + Number((BigInt(q.principal + q.premium) * BigInt(face)) / BigInt(500_000_00)));
    // To the end of its term.
    const end = start();
    advance(end.s, 239);
    expect(end.c.ledger.bondsHeld).toBe(end.face);
    advanceTick(end.s);
    checkBooks(end.s);
    expect(end.c.ledger.bondsHeld).toBe(0);
    expect(-end.c.ledger.bondIncome).toBeGreaterThan(19 * quarterly);
  });

  it('O6 writes off what a failed issuer cannot pay, in proportion with the other holders', () => {
    const { s, cos: [bad, c] } = club('Shaky Co', 'Lender Co');
    expect(setBondOrder(c, want({ limit: 400_000_00 }))).toBeNull();
    s.capital!.pool.weekLeft = 600_000_00;
    expect(offerBond(bad, order(1_000_000, 650, 'partial'))).toBeNull();
    advanceTick(s);
    const b = s.capital!.bonds[0], face = c.ledger.bondsHeld, poolFace = b.held.pool;
    expect(face).toBeGreaterThan(300_000_00);
    const worth = equityValue(c);
    expect(heldBondsWorth(c, 'lenders')).toBe(Math.floor(face * F.heldBondShare[BBB]));
    // The issuer loses nearly everything. Its next coupon is missed: its rating and the price of its bond fall, and lenders stop counting it.
    const gone = bad.ledger.cash - 100_00;
    post(bad.ledger, { disposal: gone, cash: -gone }, bad.cf, 'operating');
    while (bad.credit!.grade !== D) { expect(s.tick).toBeLessThan(20); advanceTick(s); checkBooks(s); }
    expect(b.grade).toBe(D);
    expect(heldBondsWorth(c, 'lenders')).toBe(0);
    expect(equityValue(c)).toBeLessThan(worth - face * 0.9);
    // A little comes back when it is wound up, and every holder gets the same part.
    post(bad.ledger, { cash: 250_000_00, disposal: -250_000_00 }, bad.cf, 'operating');
    const before = money(s), had = c.ledger.cash, pool = s.capital!.pool.cash, funds = s.capital!.pool.contributed;
    windUpRival(s, bad, s.tick);
    checkBooks(s);
    const back = c.ledger.cash - had, toPool = s.capital!.pool.cash - pool;
    // The successor's cash is new money from its owners.
    expect(money(s)).toBe(before);
    expect(s.capital!.pool.contributed - funds).toBe(bad.ledger.cash);
    expect(back + toPool).toBe(250_100_00);
    expect(Math.abs(back - (toPool * face) / poolFace)).toBeLessThan(5);
    expect(c.ledger.bondIncome).toBe(face - back);
    expect(c.ledger.bondsHeld).toBe(0);
    expect(c.ledger.bondIncome).toBeGreaterThan(0);
    expect(s.capital!.closed.at(-1)!.how).toBe('defaulted');
  });

  it('O7 sells a held bond to investors at the bid, and loses money on a round trip', () => {
    const { s, cos: [c] } = club('Lender Co');
    expect(setBondOrder(c, want({ limit: 500_000_00 }))).toBeNull();
    noPool(s);
    expect(offerBond(s, order(500_000, 650, 'partial'))).toBeNull();
    const start = c.ledger.cash;
    settleOffers(s, 1);
    const b = s.capital!.bonds[0], q = heldBondQuote(c, b.id, 200_000_00, s);
    expect(q.error).toBeNull();
    expect(q.cash).toBeLessThan(200_000_00 * 1.02);
    keeps(s, () => sellHeldBond(c, b.id, 200_000_00, s));
    expect(faces(s)).toEqual({ pool: 200_000_00, personal: 0, companies: { [c.id]: 300_000_00 } });
    refuses(s, () => sellHeldBond(c, b.id, 301_000_00, s), /does not hold that much/);
    refuses(s, () => sellHeldBond(c, b.id, 1_50, s), /steps/);
    refuses(s, () => sellHeldBond(s, b.id, 1_000_00), /does not hold this bond/);
    keeps(s, () => sellHeldBond(c, b.id, 300_000_00, s));
    expect(faces(s).companies).toBeUndefined();
    expect(c.ledger.bondsHeld).toBe(0);
    expect(c.ledger.cash - start).toBe(-c.ledger.bondIncome);
    // At the floor coupon a round trip only costs money.
    expect(setBondOrder(c, want({ minCouponBp: 0 }))).toBeNull();
    noPool(s);
    expect(offerBond(s, order(500_000, 625, 'partial'))).toBeNull();
    const cash = c.ledger.cash;
    settleOffers(s, 1);
    keeps(s, () => sellHeldBond(c, s.capital!.bonds.at(-1)!.id, 500_000_00, s));
    expect(c.ledger.cash).toBeLessThan(cash);
  });

  it('O8 lets no company lend to itself, directly or in a circle, and gives no better rating for lending borrowed money', () => {
    const { s, cos: [a, b, c] } = club('Alder Co', 'Birch Co', 'Cedar Co'), sell = (x: GameState) => { noPool(s); expect(offerBond(x, order(500_000, 650, 'partial'))).toBeNull(); settleOffers(s, 1); checkBooks(s); const o = s.capital!.offers!.at(-1); if (o) withdrawOffer(x, o.id); };
    // Two players who try to lend to each other.
    expect(setBondOrder(a, want())).toBeNull();
    expect(setBondOrder(b, want())).toBeNull();
    sell(a);
    expect(b.ledger.bondsHeld).toBe(500_000_00);
    expect(a.ledger.bondsHeld).toBe(0); // nor does a buy its own
    sell(b);
    expect(a.ledger.bondsHeld).toBe(0);
    expect(b.ledger.bonds).toBe(0);
    // A circle of three: b holds a's bonds, c holds b's, so a may not hold c's.
    expect(setBondOrder(c, want())).toBeNull();
    sell(b);
    expect(c.ledger.bondsHeld).toBe(500_000_00);
    expect([lendsTo(s.capital!, c.id, a.id), lendsTo(s.capital!, a.id, c.id)]).toEqual([true, false]);
    expect(setBondOrder(b, null)).toBeNull();
    sell(c);
    expect([a.ledger.bondsHeld, c.ledger.bonds]).toEqual([0, 0]);
    // Somebody outside the circle may.
    expect(setBondOrder(s, want())).toBeNull();
    sell(c);
    expect(s.ledger.bondsHeld).toBe(500_000_00);

    // Borrowed money lent on: the bonds count for nothing against the debt that paid for them.
    const base = () => { const w = club('Alder Co', 'Birch Co'); const l = w.cos[0].ledger; post(l, { inventory: 15_000_000_00, cash: -15_000_000_00 }, w.cos[0].cf, 'operating'); return w; };
    const plain = base(), lender = base(), x = lender.cos[0];
    const [was, limit, room] = [scoreOf(plain.cos[0]).score, creditLimit(plain.cos[0]), debtRoom(plain.cos[0])];
    const loan = Math.floor(creditAvailable(x) / 2 / F.bondLot) * F.bondLot;
    expect(borrow(x, loan)).toBeNull();
    expect(setBondOrder(x, want({ limit: loan, perIssuer: loan, maxFace: loan }))).toBeNull();
    noPool(lender.s);
    expect(offerBond(lender.cos[1], { face: loan, couponBp: 650, mode: 'partial', termTicks: 240 })).toBeNull();
    settleOffers(lender.s, 1);
    checkBooks(lender.s);
    expect(x.ledger.bondsHeld).toBe(loan);
    expect(creditAssets(x)).toBe(creditAssets(plain.cos[0]));
    expect(scoreOf(x).score).toBeLessThanOrEqual(was);
    expect(creditLimit(x)).toBe(limit);
    expect(debtRoom(x)).toBeLessThan(room);
    // Bonds paid from own cash do count, at less than their face, and drawing the whole line never goes over the limit.
    const own = base(), y = own.cos[0];
    expect(setBondOrder(y, want({ limit: 2_000_000_00 }))).toBeNull();
    noPool(own.s);
    expect(offerBond(own.cos[1], order(2_000_000, 650, 'partial'))).toBeNull();
    settleOffers(own.s, 1);
    expect(creditAssets(y)).toBe(18_000_000_00 + 2_000_000_00 * F.heldBondShare[BBB]);
    expect(creditLimit(y)).toBeGreaterThan(limit);
    expect(borrow(y, creditAvailable(y))).toBeNull();
    expect(-y.ledger.revolver).toBeLessThanOrEqual(creditLimit(y));
    expect(creditLimit(y) + y.ledger.revolver).toBeLessThanOrEqual(2);
  });

  it('O9 carries held bonds through a takeover, a reset and a save', () => {
    const { s, cos: [a, b, c] } = club('Alder Co', 'Birch Co', 'Cedar Co');
    const lend = (from: GameState, to: GameState, face: number) => { for (const x of [s, a, b, c]) delete x.bondOrder; expect(setBondOrder(from, want())).toBeNull(); noPool(s); expect(offerBond(to, order(face, 650, 'partial'))).toBeNull(); settleOffers(s, 1); checkBooks(s); expect(s.capital!.offers).toEqual([]); };
    lend(a, b, 300_000);
    lend(a, s, 200_000); // cancelled when s buys a
    lend(b, c, 100_000);
    lend(c, s, 400_000); // with a's bond of b, and b's of c, this makes a circle once s owns a
    advance(s, 2);
    checkBooks(s);
    const copyOf = copy(s);
    expect(JSON.stringify(packState(copyOf))).toBe(JSON.stringify(packState(s)));
    const owed = -s.ledger.bonds, deal = takeOver(s, openUp(s), a);
    checkBooks(s);
    expect(deal.target).toBe(a.id);
    expect(owed + s.ledger.bonds).toBe(200_000_00);
    expect(s.bondsOwned).toBeUndefined();
    expect(s.capital!.bonds.map((x) => x.issuer).sort()).toEqual([b.id, c.id, s.id].sort());
    expect(faces(s, s.capital!.bonds.find((x) => x.issuer === b.id)!.id)).toEqual({ pool: 300_000_00, personal: 0 });
    advance(s, 3);
    checkBooks(s);
    // Without a circle the holding passes to the buyer.
    const w = club('Alder Co', 'Birch Co');
    expect(setBondOrder(w.cos[0], want())).toBeNull();
    noPool(w.s);
    expect(offerBond(w.cos[1], order(300_000, 650, 'partial'))).toBeNull();
    settleOffers(w.s, 1);
    takeOver(w.s, openUp(w.s), w.cos[0]);
    checkBooks(w.s);
    expect(w.s.ledger.bondsHeld).toBe(300_000_00);
    expect(heldBondsOf(w.s)).toMatchObject([{ issuer: w.cos[1].id, face: 300_000_00, cost: 300_000_00 }]);
    advance(w.s, 14);
    checkBooks(w.s);
    // A reset sells them to investors, and offers and orders go too.
    expect(setBondOrder(w.s, want())).toBeNull();
    expect(offerBond(w.s, order(50_000, 650, 'partial'))).toBeNull();
    const worth = resetPreview(w.s).heldBonds;
    expect(worth).toBeGreaterThan(250_000_00);
    w.s.capital!.pool.contributed -= w.s.capital!.pool.cash; w.s.capital!.pool.cash = 0; w.s.capital!.pool.weekLeft = 0;
    checkBooks(w.s);
    expect(resetCompany(w.s, { injection: 1_000_000_00 })).toBeNull();
    checkBooks(w.s);
    expect(w.s.bondsOwned).toBeUndefined();
    expect(w.s.bondOrder).toBeUndefined();
    expect(w.s.capital!.offers).toEqual([]);
    expect(faces(w.s)).toMatchObject({ pool: 300_000_00 });
  });

  it('O10 keeps every book right through 240 weeks of offers, standing orders, a default and a takeover', () => {
    const run = (weeks: number, reload = -1) => {
      let s = newGame(3, { personalCash: 60_000_000_00, injection: 20_000_000_00 });
      const names = ['Alder Co', 'Birch Co', 'Cedar Co'];
      for (const name of names) {
        const c = blankCompany(s, name, 'MANUFACTURING_LOGISTICS');
        post(c.ledger, { cash: 8_000_000_00, paidIn: -8_000_000_00 }, c.cf, 'financing');
        c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
        s.rivals!.push(asPlayers(c));
      }
      ensureCapital(s);
      const seen = { byCompany: 0, defaulted: 0, taken: 0, sold: 0, withdrawn: 0, rivalBonds: 0 };
      const act = (f: () => string | null) => { const m = money(s), e = f(); expect(money(s)).toBe(m); checkBooks(s); return e === null; };
      for (let t = 1; t <= weeks; t++) {
        advanceTick(s);
        checkBooks(s);
        if (t === reload) s = copy(s);
        const at = (name: string) => s.rivals!.find((c) => nameOf(c) === name), [a, b, c] = names.map(at);
        if (s.ledger.taxesDuePriorYear < 0) payTaxes(s);
        if (t === 2) for (const [i, x] of [s, a, b, c].entries()) act(() => setBondOrder(x!, want({ minCouponBp: 550 + 25 * (i % 2), worstGrade: idx('B'), limit: 3_000_000_00, perIssuer: 600_000_00 + i * 50_000_00 })));
        const offer = (x: GameState | undefined, face: number, extra: number, mode: 'all' | 'partial') => { if (x) act(() => offerBond(x, { face, couponBp: bondQuote(x, order(0, 0)).floorBp + extra, mode, termTicks: 240 })); };
        if (t % 10 === 3) offer(s, 900_000_00, 25, 'partial');
        if (t % 14 === 5) offer(a, 700_000_00, 0, 'all');
        if (t % 14 === 9) offer(b, 1_300_000_00, 50, 'partial');
        if (t % 18 === 11) offer(c, 2_500_000_00, 75, 'partial');
        if (t % 7 === 6) for (const x of [s, a, b, c]) {
          const held = x && Object.keys(x.bondsOwned ?? {}).map(Number);
          if (x && held?.length && act(() => sellHeldBond(x, held[0], F.bondLot * 20, s))) seen.sold++;
          const open = x && s.capital!.offers!.find((o) => o.issuer === keyOf(x) && t - o.posted > 6);
          if (x && open && act(() => withdrawOffer(x, open.id))) seen.withdrawn++;
        }
        if (t % 48 === 30 && bondsOf(s)[0]) act(() => callBond(s, bondsOf(s)[0].id));
        // One of them loses everything it has.
        if (t === 100 && c) { const gone = c.ledger.cash - 1_00; post(c.ledger, { disposal: gone, cash: -gone }, c.cf, 'operating'); }
        // Another is taken over by the player, with whatever it holds and owes.
        if (t === 160 && b) { takeOver(s, s, b); checkBooks(s); seen.taken++; }
        for (const x of s.capital!.bonds) { if (x.held.companies) seen.byCompany++; if (computerRun(companiesOf(s).find((y) => keyOf(y) === x.issuer)!)) seen.rivalBonds++; }
        seen.defaulted = s.capital!.closed.filter((x) => x.how === 'defaulted').length;
      }
      return { s, seen };
    };
    const { seen } = run(240);
    for (const n of Object.values(seen)) expect(n, JSON.stringify(seen)).toBeGreaterThan(0);
    expect(JSON.stringify(packState(run(110, 60).s))).toBe(JSON.stringify(packState(run(110).s)));
  }, 240_000);
});
