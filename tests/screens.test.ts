import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { D, F, GRADE_NAMES, SHARE, gradeFrom, onCurve } from '../src/data/finance.ts';
import { LAND } from '../src/data/land.ts';
import type { IndustryDomain } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const copy = (s: GameState): GameState => { const c = JSON.parse(packed(s)) as GameState; E.linkRealm(c); E.linkWorld(c); return c; };
const add = <T>(rows: readonly T[], of: (r: T) => number): number => rows.reduce((a, r) => a + of(r), 0);
const checkBooks = (s: GameState): void => { for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger); E.assertCapitalConserved(s); };
/** Runs an action on a copy and hands back its answer with the copy. */
function on(s: GameState, act: (c: GameState) => string | null): { said: string | null; c: GameState } {
  const c = copy(s), said = act(c);
  checkBooks(c);
  return { said, c };
}

let made: { listed: GameState; owner: GameState } | null = null;
/**
 * Two games from one run of a realm with computer-run companies. `owner`: two and a half years of steady custom, a building, land,
 * surveys, a bond, a drawn credit line and a course under way, not listed. `listed`: the same company three quarters after going public,
 * its founder holding shares and bonds of others.
 */
function games(): { listed: GameState; owner: GameState } {
  if (!made) {
    const s = E.newGame(2, { personalCash: 20_000_000_00, injection: 8_000_000_00 });
    const weeks = (g: GameState, n: number): void => {
      for (let i = 0; i < n; i++) {
        E.advanceTick(g);
        if (g.ledger.taxesDuePriorYear < 0) E.payTaxes(g);
        E.post(g.ledger, { cash: 20_000_00, revenue: -20_000_00 }, g.cf, 'operating');
      }
    };
    const did = (r: string | null): void => expect(r).toBeNull();
    did(E.build(s, 'F18', 0, { tenure: 'rent' }));
    did(E.build(s, 'F18', 1));
    did(E.enroll(s, 'FOOD_BEV_HOSPITALITY', 1));
    weeks(s, 98);
    did(E.enroll(s, 'MANUFACTURING_LOGISTICS', 2));
    did(E.issueBond(s, { face: 300_000_00, termTicks: 240, couponBp: E.floorBpOf(s, 240) + 25, mode: 'partial' }));
    did(E.borrow(s, Math.floor(E.creditAvailable(s) / 2)));
    did(E.surveyLand(s, 0, 'F1'));
    weeks(s, 4);
    did(E.reviewSurvey(s));
    did(E.surveyLand(s, 1, 'E1', 2));
    did(E.buyPlot(s, 0, 'outskirts', 40));
    weeks(s, 2);
    did(E.buyPlot(s, 1, 'industrial', 5, 'rent'));
    const owner = copy(s);
    s.founder!.clearances = ['ipo'];
    did(E.goPublic(s, { newShares: 200_000 * SHARE, founderShares: 50_000 * SHARE }));
    const others = E.shareBoard(s).filter((v) => v.key !== E.keyOf(s));
    for (const v of others.slice(0, 3)) did(E.buyShares(s, v.key, Math.min(v.roomToBuy, Math.floor((200_000_00 / v.ask) * SHARE))));
    const bond = E.bondBoard(s).find((b) => b.issuer !== E.keyOf(s) && b.pool >= 50_000_00);
    expect(bond).toBeDefined();
    did(E.buyBond(s, bond!.id, 50_000_00));
    weeks(s, 13);
    did(E.payDividend(s, 100_000_01));
    weeks(s, 26);
    checkBooks(s);
    made = { listed: s, owner };
  }
  return { listed: copy(made.listed), owner: copy(made.owner) };
}
/** A realm of one steady company of another player, who holds 30% of it. The founder holds exactly half. */
function atHalf(spans?: number): { s: GameState; key: string } {
  const s = E.newGame(1, { rivals: false, personalCash: 60_000_000_00, injection: 5_000_000_00, spans }), c = E.blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS'), key = c.id;
  E.post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  c.kind = 'human'; // only a player's company can be taken over
  s.rivals = [c];
  E.ensureCapital(s);
  const x = E.listingOf(s, key)!;
  x.held.founder = Math.floor(0.3 * x.shares); x.held.pool -= x.held.founder;
  for (;;) {
    const n = Math.min(E.roomThisWeek(s, x), Math.floor(x.shares / 2) - x.held.personal);
    if (n <= 0) break;
    expect(E.buyShares(s, key, n)).toBeNull();
    E.advance(s, 1);
  }
  checkBooks(s);
  return { s, key };
}
const FIELDS = Object.keys(E.INDUSTRY_NAMES) as IndustryDomain[];

describe('screens change nothing', () => {
  it('leaves the game as it was, whatever is asked', () => {
    const { listed, owner } = games();
    const old = copy(owner); delete old.founder; delete old.personal.portfolio; delete (old as { name?: string }).name;
    for (const s of [listed, owner, E.newGame(4), old]) {
      const before = packed(s), other = E.shareBoard(s).find((v) => v.key !== E.keyOf(s))!.key;
      E.ownStake(s); E.wealthView(s); E.brokerageView(s); E.skillsView(s); E.fundingView(s); E.landView(s, 0); E.landView(s, 99); E.resetView(s, 0.2, { workforce: 2 });
      for (const n of [0, 1, 1000, 1e12, 0.5, NaN]) {
        for (const side of ['buy', 'sell'] as const) for (const key of [other, E.keyOf(s), 'Nobody']) E.shareOrderPreview(s, key, n, side);
        E.dividendPreview(s, n); E.injectPreview(s, n); E.newSharesPreview(s, n); E.tenderPreview(s, n, 0.2); E.bondIssuePreview(s, n, 5, 0.07, 'partial');
      }
      for (const n of [0, 1000_00, NaN]) for (const id of [1, -1]) for (const side of ['buy', 'sell'] as const) E.bondOrderPreview(s, id, n, side);
      for (const d of FIELDS) E.courseView(s, d);
      E.bondIssuePreview(s, 100_000_00, 5, 0.07, 'all');
      for (const n of [0, 1000_00, 1e13, NaN]) for (const kind of ['borrow', 'repay', 'repayTakeoverLoan', 'repayAbsenceLoan'] as const) E.debtMovePreview(s, kind, n);
      for (const b of E.bondsOf(s)) E.bondCallPreview(s, b.id);
      E.surveyPreview(s, 0, 'F1'); E.surveyPreview(s, 99, 'F1'); E.surveyPreview(s, 0, 'M1', 3);
      E.reviewPreview(s, []); E.reviewPreview(s, E.surveyFinds(s).map((x) => ({ id: x.id, tenure: 'buy' as const })));
      for (const x of [...(s.listed ?? []), { id: 99 }]) { E.listedRefusal(s, x.id, 'buy'); E.listedRefusal(s, x.id, 'rent'); }
      for (const x of [...(s.plots ?? []), { id: 99 }]) { E.askPreview(s, x.id, 1000_00); } for (const id of ['o1', 'o99', '']) E.offerRefusal(s, id);
      E.exportSave(s);
      expect(packed(s)).toBe(before);
    }
    const { s, key } = atHalf();
    E.listingOf(s)!.public = true;
    const before = packed(s);
    expect(E.shareOrderPreview(s, key, 10, 'buy').takeover).not.toBeNull();
    expect(packed(s)).toBe(before);
  }, 120_000);
});

describe('wealth', () => {
  it('adds up, counts a listed stake at market and an unlisted one at book', () => {
    const { listed, owner } = games();
    for (const s of [listed, owner, E.newGame(4)]) {
      const v = E.wealthView(s);
      expect(add(v.rows, (r) => r.worth)).toBe(v.total);
      expect(add(v.rows, (r) => r.income)).toBe(v.income);
      expect(add(v.rows, (r) => r.share)).toBeCloseTo(1, 10);
      for (const r of v.rows) expect(Number.isSafeInteger(r.worth) && Number.isSafeInteger(r.income)).toBe(true);
      expect(v.rows[0].worth).toBe(s.personal.cash);
    }
    const a = E.wealthView(listed), h = E.holdersOf(listed)!, stake = E.ownStake(listed);
    expect(a.ownStakeAt).toBe('market');
    expect(a.rows[1]).toMatchObject({ units: h.founder, part: h.founder / h.shares, worth: Math.floor((E.shareView(listed, E.keyOf(listed))!.mid * h.founder) / SHARE), book: stake.book });
    expect(a.rows.map((r) => r.kind)).toEqual(['cash', 'own', 'share', 'share', 'share', 'bond']);
    expect(a.total - a.rows[1].worth + stake.book).toBe(E.founderNetWorth(listed));
    // The founder's part of the dividend, and only that.
    expect(a.rows[1].income).toBe(100_000_01 - E.shareOf(100_000_01, h.pool, h.shares));
    const b = E.wealthView(owner);
    expect(b.ownStakeAt).toBe('book');
    expect(b.total).toBe(E.founderNetWorth(owner));
    expect(b.grantOwed).toBe(0);
    owner.founder!.run.grant = 5_00;
    expect(E.wealthView(owner).grantOwed).toBe(5_00);
  }, 120_000);

  it('moves exactly what it says is possible, and not a cent or a share more', () => {
    const { listed, owner } = games();
    for (const s of [listed, owner]) {
      const [put, pay, sell] = E.wealthView(s).moves, part = (c: GameState) => E.ownStake(c).part;
      const a = on(s, (c) => E.inject(c, put.most));
      expect([a.said, put.refusal]).toEqual([null, null]);
      expect([a.c.personal.cash - s.personal.cash, a.c.ledger.cash - s.ledger.cash, part(a.c)]).toEqual([put.ownCash, put.companyCash, put.partAfter]);
      expect(E.inject(copy(s), put.most + 1)).toMatch(/personal cash/);
      const b = on(s, (c) => E.payDividend(c, pay.most));
      expect(pay.most).toBeGreaterThan(0);
      expect([b.said, pay.refusal]).toEqual([null, null]);
      expect([b.c.personal.cash - s.personal.cash, b.c.ledger.cash - s.ledger.cash]).toEqual([pay.ownCash, pay.companyCash]);
      expect(E.payDividend(copy(s), pay.most + 1)).not.toBeNull();
      if (!E.isPublic(s)) { expect(sell).toMatchObject({ most: 0, ownCash: 0, refusal: E.sellFounderShares(copy(s), 1) }); continue; }
      const c = on(s, (g) => E.sellFounderShares(g, sell.most)), h = E.holdersOf(c.c)!;
      expect(c.said).toBeNull();
      expect([c.c.personal.cash - s.personal.cash, part(c.c)]).toEqual([sell.ownCash, sell.partAfter]);
      expect(E.keepsControl(h.founder, h.shares)).toBe(true);
      // One more share is refused or gives up control.
      const more = E.founderSaleQuote(s, sell.most + 1);
      expect(more.error !== null || more.controlAtRisk).toBe(true);
    }
  }, 120_000);

  it('counts the entry tax over the life of the company, and shows what may still go in without it', () => {
    const s = E.newGame(3, { rivals: false }), free = E.entryFree(s), v = E.wealthView(s);
    expect(v.entry).toEqual({ putIn: s.personal.invested, paid: 0, free, left: free - s.personal.invested });
    expect(v.dividendsHere).toBe(0);
    s.personal.cash += 5_000_000_00;
    const all = E.wealthView(s).moves.find((m) => m.id === 'inject')!, q = E.injectPreview(s, all.most);
    expect(all.tax).toBe(E.entryTax(s, all.most));
    expect(all.tax).toBeGreaterThan(0);
    expect(all.companyCash).toBe(q.reaches);
    // The tax-free room goes in whole, and the next dollar is taxed.
    expect(E.injectPreview(s, v.entry.left).tax).toBe(0);
    expect(E.inject(s, v.entry.left)).toBeNull();
    expect(E.entryTaxView(s)).toMatchObject({ paid: 0, left: 0, putIn: free });
    const next = E.injectPreview(s, 1_000_000_00);
    expect(next).toMatchObject({ freeLeft: 0, putIn: free, taxPaid: 0 });
    expect(next.tax).toBeGreaterThan(0);
    expect(E.inject(s, 1_000_000_00)).toBeNull();
    expect(E.resetView(s).entry).toEqual({ putIn: free + 1_000_000_00, paid: next.tax, free, left: 0 });
    expect(E.injectPreview(s, 1).taxPaid).toBe(next.tax);
    // The next company starts its own count.
    expect(E.payDividend(s, 10_000_00)).toBeNull();
    expect(E.wealthView(s).dividendsHere).toBe(10_000_00);
    expect(E.resetCompany(s)).toBeNull();
    expect(E.wealthView(s)).toMatchObject({ dividendsHere: 0, entry: { putIn: s.founder!.run.putIn, paid: 0 } });
    delete s.founder;
    expect(E.entryTaxView(s)).toMatchObject({ putIn: 0, paid: 0, left: E.restartAllowance(E.newFounder('f1').skills) });
  });

  it('previews dividends, new money, new shares and tender offers as they then happen', () => {
    const { listed: s, owner } = games();
    for (const g of [s, owner]) for (const n of [0, -5, 1, 77_777_77, 1e14]) {
      const p = E.dividendPreview(g, n), r = on(g, (c) => E.payDividend(c, n));
      expect(p.refusal).toBe(r.said);
      expect(p.toFounder + p.outside).toBe(Math.max(0, n));
      if (!r.said) expect([r.c.ledger.cash, r.c.personal.cash]).toEqual([p.companyCashAfter, p.ownCashAfter]);
      const q = E.injectPreview(g, n), i = on(g, (c) => E.inject(c, n));
      expect(q.refusal).toBe(i.said);
      expect([q.companyCashAfter, q.ownCashAfter, q.partAfter]).toEqual([i.c.ledger.cash, i.c.personal.cash, E.ownStake(i.c).part]);
      if (!i.said) expect(i.c.ledger.cash - g.ledger.cash).toBe(q.reaches);
    }
    for (const n of [0, 5_000 * SHARE, 1e9 * SHARE]) {
      const p = E.newSharesPreview(s, n), r = on(s, (c) => E.followOn(c, n));
      expect(p.refusal).toBe(r.said);
      if (!r.said) { expect(r.c.ledger.cash).toBe(p.companyCashAfter); expect(E.ownStake(r.c).part).toBe(p.founderAfter); }
      const q = E.tenderPreview(s, n, 0.2), b = on(s, (c) => E.buyback(c, n, 0.2));
      expect(q.refusal).toBe(b.said);
      if (!b.said) { expect(b.c.ledger.cash).toBe(q.companyCashAfter); expect(E.ownStake(b.c).part).toBe(q.founderAfter); }
    }
    expect(E.newSharesPreview(s, 5_000 * SHARE).refusal).toBeNull();
    expect(E.tenderPreview(s, 5_000 * SHARE, 0.2).refusal).toBeNull();
    expect(E.newSharesPreview(owner, 5_000 * SHARE).refusal).toMatch(/not public/);
  }, 120_000);
});

describe('investing', () => {
  it('lists the market and heads it with what the holdings cost, fetch and paid', () => {
    const { listed: s, owner } = games(), v = E.brokerageView(s), w = E.wealthView(s), p = s.personal.portfolio!;
    const held = w.rows.filter((r) => r.kind === 'share' || r.kind === 'bond');
    expect(v).toMatchObject({ ownCash: s.personal.cash, holdings: 4, sellsFor: add(held, (r) => r.worth), received: p.coupons + p.dividends });
    expect(v.cost).toBe(add([...Object.values(p.shares), ...Object.values(p.bonds)], (x) => x.cost));
    expect(v.gain).toBe(v.sellsFor - v.cost);
    expect(v.received).toBeGreaterThan(0);
    expect(v.companies.length).toBe(E.companiesOf(s).length);
    expect(v.companies.filter((c) => c.runBy === 'you').map((c) => c.key)).toEqual([E.keyOf(s)]);
    for (const c of v.companies) expect(c.part).toBeCloseTo(c.mine / E.listingOf(s, c.key)!.shares, 12);
    expect(v.bonds.some((b) => b.issuer === E.keyOf(s))).toBe(false);
    expect(add(v.bonds, (b) => b.mine)).toBe(50_000_00);
    expect(E.brokerageView(owner).companies.some((c) => c.key === E.keyOf(owner))).toBe(false);
  }, 120_000);

  it('previews an order as it then trades, and refuses it in the same words', () => {
    const { listed: s } = games(), mine = E.brokerageView(s).companies.find((c) => c.mine > 0 && c.runBy === 'computer')!;
    for (const side of ['buy', 'sell'] as const) for (const n of [0, 1, 100, mine.mine, mine.mine + 1, mine.canBuy, mine.canBuy + 1, 1e12]) for (const key of [mine.key, E.keyOf(s), 'Nobody']) {
      const p = E.shareOrderPreview(s, key, n, side), r = on(s, (c) => (side === 'buy' ? E.buyShares(c, key, n) : E.sellShares(c, key, n)));
      expect(p.refusal, `${side} ${n} ${key}`).toBe(r.said);
      if (r.said) continue;
      const x = E.listingOf(r.c, key)!;
      expect([p.ownCashAfter, p.heldAfter, p.partAfter]).toEqual([r.c.personal.cash, x.held.personal, x.held.personal / x.shares]);
      expect(p.takeover).toBeNull();
    }
    const v = E.shareOrderPreview(s, mine.key, 10, 'buy'), x = E.listingOf(s, mine.key)!;
    expect(v).toMatchObject({ weekLimit: Math.floor(F.buyPerTick * x.shares), weekLeft: E.roomThisWeek(s, x), crossesControl: false, refusal: null });
    const { c } = on(s, (g) => E.buyShares(g, mine.key, 10));
    expect(E.shareOrderPreview(c, mine.key, 10, 'buy').weekLeft).toBe(v.weekLeft - 10);
  }, 120_000);

  it('names the largest order that goes through, and what trading costs in it', () => {
    const { listed: s } = games(), mine = E.brokerageView(s).companies.find((c) => c.mine > 0 && c.runBy === 'computer')!;
    for (const side of ['buy', 'sell'] as const) {
      const { most } = E.shareOrderPreview(s, mine.key, 1, side), p = E.shareOrderPreview(s, mine.key, most, side), mid = E.shareView(s, mine.key)!.mid;
      expect(most).toBeGreaterThan(0);
      expect(p.refusal).toBeNull();
      expect(p.mostCash).toBe(p.cash);
      expect(E.shareOrderPreview(s, mine.key, most + 1, side).refusal).not.toBeNull();
      expect(p.tradingCost).toBe(Math.abs(p.cash - Math.round((most / SHARE) * mid)));
      expect(Math.sign(p.priceMove)).toBe(side === 'buy' ? 1 : -1);
    }
    expect(E.shareOrderPreview(s, 'Nobody', 1, 'buy')).toMatchObject({ most: 0, mostCash: 0, tradingCost: 0, priceMove: 0 });
  }, 120_000);

  it('previews a bond order as it then trades, and refuses it in the same words', () => {
    const { listed: s } = games(), bond = E.brokerageView(s).bonds.find((b) => b.mine > 0)!;
    for (const side of ['buy', 'sell'] as const) {
      const { most, lot } = E.bondOrderPreview(s, bond.id, 0, side);
      expect(most).toBeGreaterThan(0);
      for (const id of [bond.id, -1]) for (const face of [0, 50, lot, most, most + lot, 1e15]) {
        const p = E.bondOrderPreview(s, id, face, side), r = on(s, (c) => (side === 'buy' ? E.buyBond(c, id, face) : E.sellBond(c, id, face)));
        expect(p.refusal, `${side} ${face} ${id}`).toBe(r.said);
        if (face === most && id === bond.id) expect(r.said).toBeNull();
        if (face === most + lot) expect(r.said).not.toBeNull();
        if (r.said) continue;
        expect([p.ownCashAfter, p.heldAfter]).toEqual([r.c.personal.cash, r.c.capital!.bonds.find((b) => b.id === id)!.held.personal]);
        expect(p.perPayment).toBeGreaterThan(0);
      }
    }
  }, 120_000);

  it('shows the whole takeover before the order that sets it off', () => {
    const { s, key } = atHalf();
    E.listingOf(s)!.public = true; // it pays the investors in shares
    const need = E.shareOrderPreview(s, key, 1, 'buy').toControl;
    expect(need).toBeGreaterThan(0);
    if (need > 1) expect(E.shareOrderPreview(s, key, need - 1, 'buy').crossesControl).toBe(false);
    const p = E.shareOrderPreview(s, key, need, 'buy'), t = p.takeover!;
    expect(p).toMatchObject({ crossesControl: true, refusal: null });
    expect(p.partAfter).toBeGreaterThan(F.controlShare);
    expect(t.fromCash + t.fromCredit + t.loan).toBe(t.bill);
    const r = on(s, (c) => E.buyShares(c, key, need, { confirmTakeover: true })), deal = r.c.capital!.takeovers!.at(-1)!;
    expect(r.said).toBeNull();
    expect(t).toMatchObject({ bill: deal.toFounder, premium: deal.premium, newForYou: deal.newShares.founder, newForOthers: deal.newShares.pool, path: 'shares', toOthers: 0, loan: deal.loan, loanRate: deal.rate, loanWeekly: deal.weekly, cashGained: deal.cashGained, debtsAssumed: deal.assumed, gradeAfter: GRADE_NAMES[r.c.credit!.grade], ownPartAfter: E.ownStake(r.c).part });
    expect(t.bill).toBeGreaterThan(0);
    expect(t.premium / (t.bill - t.premium)).toBeCloseTo(F.controlPremium, 6);
    expect(Math.min(t.newForYou, t.newForOthers)).toBeGreaterThan(0);
    expect(r.c.personal.cash).toBe(p.ownCashAfter);
    expect(r.c.ledger.cash).toBe(s.ledger.cash - t.fromCash + t.cashGained);
    expect(E.debtOf(r.c)).toBe(t.debtAfter);
    expect(t.loadAfter).toBe(E.complexity(r.c).ratio);
    // What the loan costs in its first week is what was shown.
    if (t.loan) expect(E.fundingView(r.c).borrowed.find((b) => b.kind === 'takeoverLoan')!.next!.amount).toBe(t.loanWeekly);
    s.credit!.grade = D;
    expect(E.shareOrderPreview(s, key, need, 'buy')).toMatchObject({ crossesControl: true, takeover: null, refusal: E.buyShares(copy(s), key, need, { confirmTakeover: true }) });
  }, 120_000);

  it('gives a listed founder new shares of their own company in a takeover', () => {
    const { s, key } = atHalf(), x = E.listingOf(s, E.keyOf(s))!;
    // The own company is made public by hand: this realm has no record to list on.
    Object.assign(x, { public: true, held: { founder: 600_000 * SHARE, pool: 400_000 * SHARE, personal: 0 }, poolCost: 0 });
    E.reprice(s, x);
    const t = E.shareOrderPreview(s, key, 1, 'buy').takeover!;
    expect(t.ownPartBefore).toBe(0.6);
    expect(t.ownPartAfter).toBeGreaterThan(0.6);
    expect(E.buyShares(s, key, 1, { confirmTakeover: true })).toBeNull();
    expect(E.ownStake(s).part).toBe(t.ownPartAfter);
  }, 120_000);
});

describe('skills and courses', () => {
  it('splits the load over the spans and lists every industry', () => {
    const { listed: s } = games(), v = E.skillsView(s), c = E.complexity(s);
    expect(v).toMatchObject({ load: c.total, cap: c.cap, ratio: c.ratio, weeksNeeded: K.resetGateWeeks, weeksHeld: s.founder!.run.weeksAtCap, learning: E.strainAt(c.ratio) });
    expect(add(v.spans, (r) => r.load)).toBeCloseTo(v.load, 10);
    expect(add(v.spans, (r) => r.loadShare)).toBeCloseTo(1, 10);
    for (const r of v.spans) expect(r.level - r.growth).toBeCloseTo(s.founder!.run.startSkills[r.id], 10);
    expect(v.bonusNow).toBe(E.resetPreview(s).points);
    expect(v.bonusNow).toBeGreaterThan(0);
    expect(new Set(v.industries.map((r) => r.domain)).size).toBe(7);
    expect(v.industries.map((r) => r.level)).toEqual(v.industries.map((r) => r.level).sort((a, b) => b - a));
    const of = (d: IndustryDomain) => v.industries.find((r) => r.domain === d)!;
    expect(v.study).toMatchObject({ domain: 'MANUFACTURING_LOGISTICS', name: "Bachelor's degree", weeksDone: 45, weeksLeft: 3, levels: 9 });
    expect(of('MANUFACTURING_LOGISTICS').status).toBe('studying, 3 wk left');
    expect(of('FOOD_BEV_HOSPITALITY')).toMatchObject({ status: 'Certificate', held: 1 });
    expect(of('FINANCIAL_SERVICES')).toMatchObject({ status: 'Securities course done', held: 1 });
    expect(of('TECH_SOFTWARE')).toMatchObject({ status: 'no course yet', held: 0, level: 0, relief: 0, skill: K.skillNovice });
    expect(E.skillsView(E.newGame(4))).toMatchObject({ load: 0, learning: 0, bonusNow: 0, study: null });
  }, 120_000);

  it('reading the courses does not take longer the more people play', () => {
    const s = E.newGame(4), clone = globalThis.structuredClone;
    const copies = (): number => { let n = 0; globalThis.structuredClone = ((...a: Parameters<typeof clone>) => { n++; return clone(...a); }) as typeof clone; try { E.courseView(s, 'TECH_SOFTWARE'); } finally { globalThis.structuredClone = clone; } return n; };
    const alone = copies();
    for (let i = 0; i < 5; i++) expect(typeof E.joinWorld(s, { name: `Neighbour ${i}` })).not.toBe('string');
    expect(copies()).toBe(alone);
  });

  it('says of every course what enrolling would, and what the next one brings', () => {
    const { listed, owner } = games(), idle = copy(listed), poor = copy(listed), scholar = copy(listed);
    idle.founder!.study = undefined;
    poor.founder!.study = undefined; poor.personal.cash = 14_999_99;
    scholar.founder!.study = undefined; scholar.founder!.education = { FOOD_BEV_HOSPITALITY: { held: [1, 2, 3], continuing: 2 } };
    for (const s of [listed, owner, idle, poor, scholar]) for (const d of FIELDS) {
      const v = E.courseView(s, d);
      expect(v.courses.length).toBe(d === 'FINANCIAL_SERVICES' ? 5 : 4);
      for (const c of v.courses) {
        const r = on(s, (g) => E.enroll(g, d, c.level));
        expect(c.refusal, `${d} ${c.level}`).toBe(r.said);
        if (r.said === null) { expect(c.state).toBe('open'); expect(s.personal.cash - r.c.personal.cash).toBe(c.cost); expect(r.c.founder!.study!.ticksLeft).toBe(c.weeks); expect(c.reason).toBeNull(); }
        else if (c.state === 'open' || c.state === 'closed') expect(c.reason).toBeTruthy();
      }
    }
    const food = E.courseView(listed, 'FOOD_BEV_HOSPITALITY');
    expect(food.courses.map((c) => c.state)).toEqual(['held', 'open', 'closed', 'closed']);
    expect(food.courses[1].reason).toBe('One course at a time: free in 3 wk');
    expect(food.courses[2].reason).toMatch(/Needs the bachelor's degree/);
    expect(food.weeksUntilFree).toBe(3);
    expect(E.courseView(listed, 'FOOD_BEV_HOSPITALITY', 3).next).toMatchObject({ level: 3, levelBefore: food.level, levelAfter: food.level + K.courses[2].xp });
    expect(E.courseView(poor, 'FOOD_BEV_HOSPITALITY').courses[1].reason).toBe('Not enough personal cash');
    const round = E.courseView(scholar, 'FOOD_BEV_HOSPITALITY').courses[3];
    expect(round).toMatchObject({ state: 'open', rounds: 2, cost: Math.round(K.continuing.tuition * K.continuing.growth ** 2) });
    // Finishing the course gives what was promised.
    const s = copy(idle), next = E.courseView(s, 'FOOD_BEV_HOSPITALITY').next!;
    expect(next).toMatchObject({ level: 2, levelAfter: next.levelBefore + 9 });
    expect(E.enroll(s, 'FOOD_BEV_HOSPITALITY', 2)).toBeNull();
    expect(E.courseView(s, 'FOOD_BEV_HOSPITALITY').next).toEqual(next);
    for (let i = 0; i < 48; i++) E.studyStep(s);
    const after = E.skillsView(s).industries.find((r) => r.domain === 'FOOD_BEV_HOSPITALITY')!;
    expect([after.level, after.skill, after.relief]).toEqual([next.levelAfter, next.skillAfter, next.reliefAfter]);
  }, 120_000);
});

describe('reset', () => {
  it('settles as shown, pays its bonus at any time and rests each span as shown', () => {
    const { listed: s } = games(), v = E.resetView(s, 0.2, { workforce: 2, footprint: 1, vertical: 1 });
    expect(add([v.owed.creditLine, v.owed.takeoverLoan, v.owed.bonds, v.owed.absenceLoan, v.owed.taxesAndInterest], (x) => x)).toBe(v.debts);
    expect(v.assets + v.stock + v.heldBonds + v.cash - v.debts).toBe(v.proceeds - v.shortfall);
    expect(v.founderPart - v.grantBack - v.given - v.tax).toBe(v.payout);
    const r = on(s, (c) => E.resetCompany(c, { give: 0.2, weights: { workforce: 2, footprint: 1, vertical: 1 } }));
    expect(r.said).toBeNull();
    expect([r.c.personal.cash, r.c.ledger.cash]).toEqual([v.ownCashAfter, v.nextInjection]);
    expect(v).toMatchObject({ weeksNeeded: 0, weeksShort: 0, pointsWhenReady: v.points, gainedWhenReady: v.gained });
    expect(v.points).toBeGreaterThan(0);
    const before = s.founder!, after = r.c.founder!;
    for (const k of E.SPANS) {
      expect(after.speed[k] - before.speed[k]).toBeCloseTo(v.gained[k], 12);
      const was = before.run.restSkills![k], now = before.skills[k], rested = after.run.restSkills![k];
      expect(v.rest[k].cleared * (now - was)).toBeCloseTo(rested - was, 12);
      expect(v.rest[k].paceNow).toBeCloseTo(E.fatigueAt(now / was - 1), 12);
      expect(v.rest[k].paceAfter).toBeCloseTo(E.fatigueAt(now / rested - 1), 12);
      if (now > was) expect(v.rest[k].paceAfter).toBeGreaterThan(v.rest[k].paceNow);
      else expect(v.rest[k]).toEqual({ cleared: 0, paceNow: 1, paceAfter: 1 });
    }
    expect(Math.max(...E.SPANS.map((k) => v.rest[k].cleared))).toBeGreaterThan(0);
    expect(E.skillsView(s).spans.map((x) => x.rest)).toEqual(E.SPANS.map((k) => v.rest[k]));
    expect(v.giveLift).toBeCloseTo(K.resetCashTopUp * 0.2 ** K.resetCashPower, 10);
  }, 120_000);

  it('reads the exit tax on all the cash the founder would hold, and says how much of it is free', () => {
    const { listed: s } = games(), v = E.resetView(s, 0.2);
    expect(v.taxed).toBe(s.personal.cash + v.founderPart - v.grantBack - v.given);
    expect(v).toMatchObject({ allowance: E.restartAllowance(s.founder!.skills), taxedBefore: 0, taxFree: v.allowance });
    expect(v.tax).toBe(E.exitTax(v.taxed, v.allowance));
    expect(v.tax).toBeGreaterThan(0);
    // Cash that passed an exit is free the next time, and only what came on top is taxed.
    const passed = v.taxed - 1_000_000_00;
    s.founder!.taxedCash = passed;
    expect(E.resetView(s, 0.2)).toMatchObject({ taxedBefore: passed, taxFree: passed, tax: 1_000_000_00 });
    s.founder!.taxedCash = v.taxed;
    expect(E.resetView(s, 0.2).tax).toBe(0);
  }, 120_000);

  it('still shows the weeks to hold when that setting is on', () => {
    const { listed: s } = games(), tune = K as { resetGateWeeks: number }, open = E.resetView(s, 0.2), held = s.founder!.run.weeksAtCap;
    tune.resetGateWeeks = held + 5;
    try {
      expect(E.resetView(s, 0.2)).toMatchObject({ points: 0, weeksNeeded: held + 5, weeksShort: 5, pointsWhenReady: open.points, gainedWhenReady: open.gained });
      expect(E.skillsView(s)).toMatchObject({ bonusNow: 0, weeksHeld: held, weeksNeeded: held + 5 });
      s.founder!.run.weeksAtCap = held + 5;
      expect(E.resetView(s, 0.2)).toMatchObject({ points: open.points, weeksShort: 0 });
    } finally { tune.resetGateWeeks = 0; }
  }, 120_000);
});

describe('funding', () => {
  it('adds up what is owed, who owns the company and what the rating is made of', () => {
    const { listed, owner } = games();
    for (const s of [listed, owner, E.newGame(4)]) {
      const v = E.fundingView(s), l = s.ledger;
      expect(v.debt).toBe(-(l.revolver + l.bonds + l.acquisitionLoan + l.absenceLoan) || 0);
      expect(add(v.borrowed, (r) => r.owed) - l.bondInterest).toBe(v.allDebt);
      expect(v.room).toBe(Math.max(0, v.debtCap - v.debt));
      expect(v.rate).toBeCloseTo(v.baseRate + v.spread, 12);
      expect(add(v.shares.holders, (h) => h.shares)).toBe(v.shares.total);
      expect(add(v.shares.holders, (h) => h.part)).toBeCloseTo(1, 12);
      expect(add(v.shares.holders, (h) => h.worth)).toBe(v.shares.worth);
      expect(add(v.shares.holders, (h) => h.paidYear)).toBe(v.shares.paidYear);
      expect(v.shares.holders[0].worth).toBe(E.wealthView(s).rows[1].worth);
      expect(add(v.drivers, (d) => d.points * d.weight)).toBeCloseTo(v.score, 10);
      expect(add(v.drivers, (d) => d.weight)).toBeCloseTo(1, 12);
      for (const d of v.drivers) if (d.value !== null) expect(onCurve(F.curves[d.id], d.value)).toBe(d.points);
      if (v.gradeName === 'AAA') expect(v.up).toBeNull(); else expect(GRADE_NAMES[gradeFrom(v.up!.score)]).toBe(v.up!.gradeName);
      expect(GRADE_NAMES[gradeFrom(v.down!.score - 0.01)]).toBe(v.down!.gradeName);
    }
    const a = E.fundingView(listed).shares, b = E.fundingView(owner).shares;
    expect(a).toMatchObject({ listed: true, unmet: [], sinceListing: true, changeWeeks: 38 });
    expect(a.change).toBeCloseTo(E.shareView(listed, E.keyOf(listed))!.mid / E.listingOf(listed)!.history[0].mid - 1, 12);
    expect(b).toMatchObject({ listed: false, price: null, change: null });
    expect(b.unmet.length).toBeGreaterThan(0);
    expect(b.unmet).toEqual(E.ipoGates(owner).filter((g) => !g.ok).map((g) => g.text));
  }, 120_000);

  it('names the next payment to the cent and the week', () => {
    const { listed: s } = games(), row = E.fundingView(s).borrowed.find((r) => r.kind === 'bond')!, bond = () => s.capital!.bonds.find((b) => b.id === row.id)!;
    expect(row.next!.principal).toBe(0);
    E.advance(s, row.next!.weeks - 1);
    const accrued = bond().accrued;
    expect(accrued).toBeGreaterThan(0);
    expect(E.fundingView(s).borrowed.find((r) => r.id === row.id)!.next).toEqual({ ...row.next, weeks: 1 });
    E.advance(s, 1);
    expect(bond().accrued).toBe(0);
    const { bondInterest, bonds } = s.ledger;
    expect([bondInterest, -bonds]).toEqual([0, row.owed]);
    expect(row.next!.amount).toBe(E.quarterCoupon(bond()));
    // The last payment brings the face back.
    s.tick = bond().matures - 5;
    expect(E.fundingView(s).borrowed.find((r) => r.id === row.id)).toMatchObject({ weeksLeft: 5, next: { weeks: 5, principal: row.owed, amount: row.owed + E.quarterCoupon(bond()) } });
    // An idle company pays its credit line and nothing else.
    const g = E.newGame(1, { rivals: false });
    expect(E.build(g, 'F18')).toBeNull();
    E.advance(g, 6);
    expect(E.borrow(g, Math.floor(E.creditAvailable(g) / 2))).toBeNull();
    const line = E.fundingView(g).borrowed[0], before = g.ledger.interest;
    E.advance(g, 1);
    expect(line.next!.amount).toBeGreaterThan(0);
    expect(g.ledger.interest - before).toBe(line.next!.amount);
  }, 120_000);

  it('previews borrowing and paying back as they then happen', () => {
    const { listed, owner } = games(), loaned = copy(owner), poor = copy(owner);
    E.post(loaned.ledger, { cash: 90_000_00, acquisitionLoan: -90_000_00 }, loaned.cf, 'financing');
    loaned.takeoverLoan = { ticksLeft: 100, rate: 0.08 } as GameState['takeoverLoan'];
    // Little cash: calling a bond then has to draw on the credit line, or cannot be paid at all.
    E.post(poor.ledger, { cash: -(poor.ledger.cash - 1_000_00), sga: poor.ledger.cash - 1_000_00 }, poor.cf, 'operating');
    E.lendToAbsent(loaned, 'debts', 70_000_00, loaned.tick, 0.08);
    const acts = { borrow: E.borrow, repay: E.repay, repayTakeoverLoan: E.repayTakeoverLoan, repayAbsenceLoan: E.repayAbsenceLoan };
    for (const s of [listed, owner, loaned, poor]) {
      for (const kind of ['borrow', 'repay', 'repayTakeoverLoan', 'repayAbsenceLoan'] as const) {
        const { most } = E.debtMovePreview(s, kind, 0);
        for (const n of [0, 1, 40_000_00, most, most + 1]) {
          const p = E.debtMovePreview(s, kind, n), r = on(s, (c) => acts[kind](c, n)), owed = (c: GameState) => -(kind === 'repayTakeoverLoan' ? c.ledger.acquisitionLoan : kind === 'repayAbsenceLoan' ? c.ledger.absenceLoan : c.ledger.revolver) || 0;
          expect(p.refusal, `${kind} ${n}`).toBe(r.said);
          expect([p.owedAfter, p.unusedAfter, p.companyCashAfter]).toEqual([owed(r.c), E.creditAvailable(r.c), r.c.ledger.cash]);
          if (n === most && most > 0) expect(r.said).toBeNull();
        }
      }
      const id = E.bondsOf(s)[0].id, p = E.bondCallPreview(s, id)!, r = on(s, (c) => E.callBond(c, id));
      expect(p.refusal).toBe(r.said);
      expect([p.companyCashAfter, p.fromCredit]).toEqual([r.c.ledger.cash, s.ledger.revolver - r.c.ledger.revolver]);
      expect(p.principal + p.interest + p.premium).toBe(p.total);
    }
    expect(E.bondCallPreview(owner, -1)).toBeNull();
  }, 120_000);

  it('previews a bond as it is then sold to investors in the next week, and refuses it in the same words', () => {
    const { listed, owner } = games(), broke = copy(owner);
    broke.credit!.grade = D;
    for (const s of [listed, owner, broke]) {
      const floor = s === broke ? 0.06 : E.floorBpOf(s, 240) / 10000;
      for (const [amount, years, coupon, mode] of [[100_000_00, 5, floor, 'partial'], [100_000_00, 10, floor + 0.01, 'all'], [100_000_00, 5, floor - 0.001, 'all'], [100_000_00, 5, 0.5, 'all'], [50_00, 5, floor, 'all'], [60_000_50, 5, floor, 'all'], [100_000_00, 7, floor, 'all'], [1e13, 5, floor, 'all'], [1e13, 5, floor, 'partial']] as const) {
        const p = E.bondIssuePreview(s, amount, years, coupon, mode), r = on(s, (c) => E.issueBond(c, p.order));
        expect(p.refusal, `${amount} ${years} ${coupon} ${mode}`).toBe(r.said);
        expect(p.sells - p.fee).toBe(p.cash);
        if (!r.said) {
          // The offer waits for the next week. Then the fund buys what was shown, when no other company has an offer out.
          expect([r.c.ledger.cash, r.c.ledger.bonds]).toEqual([s.ledger.cash, s.ledger.bonds]);
          r.c.capital!.offers = r.c.capital!.offers!.filter((o) => o.issuer === E.keyOf(s));
          E.settleOffers(r.c, r.c.tick + 1);
          checkBooks(r.c);
        }
        expect([r.c.ledger.cash - s.ledger.cash, -(r.c.ledger.bonds - s.ledger.bonds) || 0]).toEqual(r.said ? [0, 0] : [p.cash, p.sells]);
        const f = E.fundingView(r.c);
        expect([p.debtAfter, p.debtCapAfter, p.creditAfter]).toEqual([f.debt, f.debtCap, f.unused]);
        expect(p.scoreAfter).toBeCloseTo(f.score, 10);
        expect(p.creditBefore).toBe(E.creditAvailable(s));
        E.rerate(r.c, r.c.tick);
        expect(p.nextWith).toBe(GRADE_NAMES[r.c.credit!.grade]);
        if (r.said || !p.sells) continue;
        const b = r.c.capital!.bonds.at(-1)!;
        expect([p.repaidTick, p.perPayment]).toEqual([b.matures, E.quarterCoupon(b)]);
      }
    }
    expect(E.bondIssuePreview(listed, 100_000_00, 5, E.floorBpOf(listed, 240) / 10000, 'partial')).toMatchObject({ refusal: null, soldInFull: true });
    expect(E.bondIssuePreview(broke, 100_000_00, 5, 0.06, 'all')).toMatchObject({ leastCoupon: null, refusal: 'A company in default cannot sell bonds' });
  }, 120_000);
});

describe('land', () => {
  it('counts every piece, what it costs a week, and the searches', () => {
    const { owner: s } = games(), v = E.landView(s, 1);
    expect(v.holdings.map((r) => r.use.kind).sort()).toEqual(['building', 'building', 'empty', 'empty']);
    expect(v.units).toBeCloseTo(add(E.holdingsOf(s), (h) => h.land.owned + h.land.rented), 6);
    expect(add(v.holdings, (r) => r.worth)).toBe(v.worth);
    expect(v.worth).toBe(add(E.holdingsOf(s), (h) => E.landValue(s, h.city, h.land)));
    expect(add(v.holdings, (r) => r.rent + r.tax)).toBe(v.weekly);
    expect(v.idleUnits).toBe(45);
    expect(v.idleWeeksLeft).toBe(LAND.idleWeeks - 2);
    expect(v.cities).toBe(2);
    // The next week charges exactly this.
    const tax = add(s.facilities, (f) => Math.round((f.book * K.propertyTaxRate) / K.ticksPerYear)), c = copy(s);
    E.advance(c, 1);
    expect(c.ledger.rent - s.ledger.rent).toBe(add(v.holdings, (r) => r.rent));
    expect(c.ledger.propertyTax - s.ledger.propertyTax).toBe(add(v.holdings, (r) => r.tax) + tax);
    // What a search will find is not told, and no other can be ordered meanwhile.
    expect(v.found).toEqual([]);
    expect(v.searching.map((x) => ({ ...x, id: 0 }))).toEqual([0, 1].map(() => ({ id: 0, product: 'E1', name: expect.any(String), city: 1, cityName: s.cities![1].name, weeksLeft: 2, paid: expect.any(Number) })));
    expect(add(v.searching, (x) => x.paid)).toBe(E.surveyCost('E1', 2));
    expect(v.survey).toMatchObject({ weeks: LAND.surveyWeeks, limit: LAND.surveyPlots, blocked: on(s, (g) => E.surveyLand(g, 0, 'F1')).said });
    // The find passed on is on the public list and can be bought for what is shown.
    expect(v.listed).toMatchObject([{ product: 'F1', city: 0, deposit: null, weeksLeft: LAND.listWeeks - 2 }]);
    const r = on(s, (g) => E.takeListed(g, v.listed[0].id, 'buy'));
    expect(r.said).toBeNull();
    expect(r.c.ledger.land - s.ledger.land).toBe(v.listed[0].claimCost);
    expect(E.landView(r.c, 1).units).toBeCloseTo(v.units + v.listed[0].units, 6);
    expect(E.landView(r.c, 1).listed).toEqual([]);
    const free = E.newGame(4), w = E.landView(free, 0), cheap = w.survey.options.find((o) => o.cost === w.survey.from)!;
    expect(w.survey.blocked).toBeNull();
    expect(on(free, (g) => E.surveyLand(g, 0, cheap.product)).c.ledger.surveys).toBe(w.survey.from);
  }, 120_000);

  /** The owner's game with the round back, and the same with no money left to spend. */
  const returned = (): { s: GameState; poor: GameState } => {
    const s = copy(games().owner);
    E.advance(s, 2);
    const poor = copy(s), spend = (): void => E.post(poor.ledger, { cash: -poor.ledger.cash, sga: poor.ledger.cash }, poor.cf, 'operating');
    spend();
    while (E.creditAvailable(poor) > 0) { E.borrow(poor, E.creditAvailable(poor)); spend(); }
    return { s, poor };
  };
  it('previews a round of surveys and its review as they then happen', () => {
    const { s, poor } = returned();
    for (const g of [s, poor]) {
      const v = E.landView(g, 0), [a, b] = v.found;
      expect(v.searching).toEqual([]);
      expect(v.found.length).toBe(2);
      for (const f of v.found) { expect(f.deposit).toBeGreaterThan(0); expect(f.weeksLeft).toBeNull(); }
      expect(v.survey.blocked).toMatch(/Review/);
      for (const takes of [[], [{ id: a.id, tenure: 'buy' }], [{ id: a.id, tenure: 'rent' }, { id: b.id, tenure: 'buy' }], [{ id: a.id, tenure: 'buy' }, { id: b.id, tenure: 'buy' }], [{ id: 99, tenure: 'buy' }]] as { id: number; tenure: 'buy' | 'rent' }[][]) {
        const p = E.reviewPreview(g, takes), r = on(g, (c) => E.reviewSurvey(c, takes));
        expect(p.refusal).toBe(r.said);
        expect(p.companyCashAfter).toBe(r.c.ledger.cash);
        expect(p.cost).toBe(r.c.ledger.land - g.ledger.land);
        if (r.said) continue;
        expect(p.lost).toBe(r.c.ledger.sga - g.ledger.sga);
        expect(p.kept).toBe(r.c.ledger.surveys);
        // The land taken is taxed as shown, and holds the fee as shown.
        const now = E.landView(r.c, 0).holdings.filter((x) => x.use.kind === 'empty' && !v.holdings.some((y) => y.use.kind === 'empty' && y.use.id === x.use.id));
        expect(add(now, (x) => x.tax)).toBe(p.tax);
        expect(add(now, (x) => x.fee)).toBe(p.kept);
        if (takes.length === 1 && takes[0].tenure === 'buy') expect(p.tax).toBe(a.idleTax);
        expect(E.landView(r.c, 0).listed.length).toBe(v.listed.length + p.passed);
      }
      // Once the round is closed the next can be ordered, at the price shown for its size.
      const next = copy(g);
      expect(E.reviewSurvey(next)).toBeNull();
      for (const x of [g, next]) for (const [city, id, plots] of [[0, 'F1', 1], [1, 'E1', 3], [1, 'E1', 4], [99, 'F1', 1]] as const) {
        const p = E.surveyPreview(x, city, id, plots), r = on(x, (c) => E.surveyLand(c, city, id, plots));
        expect(p.refusal).toBe(r.said);
        expect(p.companyCashAfter).toBe(r.c.ledger.cash);
        if (!r.said) expect(x.ledger.cash + (x.ledger.revolver - r.c.ledger.revolver) - r.c.ledger.cash).toBe(p.cost);
      }
    }
    expect(E.reviewPreview(poor, [{ id: E.landView(poor, 0).found[0].id, tenure: 'buy' }]).refusal).toMatch(/Not enough/);
  }, 120_000);
  it('previews the public list, and land put up for sale and bought by another company', () => {
    const { s, poor } = returned();
    for (const g of [s, poor]) for (const f of E.landView(g, 0).listed) for (const tenure of ['buy', 'rent'] as const) expect(E.listedRefusal(g, f.id, tenure)).toBe(on(g, (c) => E.takeListed(c, f.id, tenure)).said);
    expect(E.listedRefusal(poor, E.landView(poor, 0).listed[0].id, 'buy')).toMatch(/Not enough/);
    for (const p of s.plots!) for (const price of [0, 50_000_00, NaN]) expect(E.askPreview(s, p.id, price).refusal).toBe(on(s, (c) => E.askForPlot(c, p.id, price)).said);
    const mine = s.plots!.find((p) => p.owned > 0)!, q = E.askPreview(s, mine.id, 50_000_00), before = s.ledger.disposal;
    expect(E.askForPlot(s, mine.id, 50_000_00)).toBeNull();
    expect(E.landView(s, 0).holdings.find((r) => r.use.kind === 'empty' && r.use.id === mine.id)!.ask).toBe(50_000_00);
    expect(E.landView(s, 0).offers).toEqual([]); // our own land is no offer to us
    // A computer-run company stands in for the buyer, then for a seller.
    const other = s.rivals!.find((c) => c.ledger.cash > 1_000_000_00)!;
    expect(E.buyFromCompany(other, s, mine.id)).toBeNull();
    expect(before - s.ledger.disposal).toBe(q.gain);
    expect(E.askForPlot(other, other.plots!.at(-1)!.id, 60_000_00)).toBeNull();
    const [o] = E.landView(s, 0).offers;
    expect(o).toMatchObject({ ask: 60_000_00, units: mine.owned, grade: null, weeksLeft: LAND.idleWeeks - (s.tick - mine.since) });
    expect(E.offerRefusal(s, o.id)).toBeNull();
    expect(E.offerRefusal(s, 'o1')).toMatch(/No longer/);
    const cash = s.ledger.cash, had = s.plots!.length;
    expect(E.buyOffer(s, o.id)).toBeNull();
    expect(cash - s.ledger.cash).toBe(60_000_00);
    const got = s.plots!.at(-1)!, row = () => E.landView(s, 0).holdings.find((r) => r.use.kind === 'empty' && r.use.id === got.id);
    expect(s.plots!.length).toBe(had + 1);
    expect(row()!.tax).toBe(o.idleTax);
    // What the city pays once the year is over is what was shown the week before.
    s.plots = [got]; got.since = s.tick - LAND.idleWeeks;
    const shown = row()!.refund, had2 = s.ledger.cash;
    E.idleLandStep(s);
    expect(s.ledger.cash - had2).toBe(shown);
    expect(shown).toBeGreaterThan(0);
    expect(E.landView(s, 0).offers).toEqual([]);
    checkBooks(s);
  }, 120_000);

  it('prices the districts a city has', () => {
    const s = E.newGame(4);
    s.cities!.forEach((c, i) => {
      const v = E.landView(s, i);
      expect(v).toMatchObject({ cityName: c.name, climate: c.climate, units: 0, weekly: 0, idleWeeksLeft: null });
      expect(v.districts.some((d) => d.id === 'harbor')).toBe(E.isCoastal(c));
      for (const d of v.districts) { expect(d.price).toBe(E.landPrice(s, i, d.id)); expect(d.rentYear).toBe(Math.round(d.price * LAND.rentYield)); expect(d.full).toBeGreaterThanOrEqual(LAND.cityUse); expect(d.shoppers).toBe(LAND.districts[d.id].traffic); }
    });
    expect(E.landView(s, 99)).toMatchObject({ districts: [], climate: null });
  });
});

describe('company name and saved copies', () => {
  it('renames the company within the rules and gives old saves a name', () => {
    const s = E.newGame(4);
    expect(E.companyNameOf(s)).toBe(E.DEFAULT_COMPANY_NAME);
    expect(E.companyNameRefusal(E.DEFAULT_COMPANY_NAME)).toBeNull();
    for (const bad of ['', '  ab  ', 'x'.repeat(33), 'A<b>c', 'Two\nLines', 'Smile 🙂']) { expect(E.renameCompany(s, bad), bad).toMatch(/^A company name/); expect(s.name).toBe(E.DEFAULT_COMPANY_NAME); }
    for (const good of ["O'Neil & Sons, Co.", 'x'.repeat(32), 'A-1', 'Müller 3']) { expect(E.renameCompany(s, `  ${good} `)).toBeNull(); expect(s.name).toBe(good); }
    expect(E.wealthView(s).rows[1].name).toBe('Müller 3');
    expect(E.resetCompany(s)).toBeNull();
    expect(s.name).toBe('Müller 3');
    const old = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v0-fresh.json.gz', import.meta.url))).toString()) as GameState;
    delete (old as { companyName?: string }).companyName;
    expect(E.upgradeSave(old).name).toBe(E.DEFAULT_COMPANY_NAME);
  });

  it('brings a game back from its copy, and it plays on the same', () => {
    const { listed: s } = games(), text = E.exportSave(s), back = E.importSave(text) as GameState;
    expect(typeof back).toBe('object');
    expect(packed(back)).toBe(packed(s));
    expect(E.exportSave(back)).toBe(text);
    E.advance(s, 5); E.advance(back, 5);
    expect(packed(back)).toBe(packed(s));
    checkBooks(back);
  }, 120_000);

  it('turns away anything that is not a sound save of this game', () => {
    const text = E.exportSave(E.newGame(4)), change = (f: (file: any) => void): string => { const x = JSON.parse(text); f(x); return JSON.stringify(x); };
    for (const no of ['', 'hello', 'null', '[]', '42', '{}', '{"tick":3}', change((x) => { x.game = 'chess'; }), text.slice(0, -9)]) expect(E.importSave(no)).toMatch(/not a saved game/);
    expect(E.importSave(change((x) => { x.format = 99; }))).toMatch(/newer version/);
    for (const spoil of [
      (x: any) => { x.state = null; }, (x: any) => { x.state.ledger.cash += 1; }, (x: any) => { x.state.ledger.cash = null; }, (x: any) => { x.state.personal.cash = 1.5; }, (x: any) => { x.state.history = []; },
      (x: any) => { x.state.facilities = [{ recipe: 'NOPE', book: 0, accumDep: 0 }]; }, (x: any) => { x.state.rivals[0].ledger.cash += 1; }, (x: any) => { x.state.rivals[0].ai = undefined; }, (x: any) => { x.state.capital.pool.cash += 1; },
    ]) expect(E.importSave(change(spoil))).toMatch(/damaged/);
    expect((E.importSave(change((x) => { x.state.name = '<b>'; })) as GameState).name).toBe(E.DEFAULT_COMPANY_NAME);
    expect((E.importSave(change((x) => { delete x.state.name; })) as GameState).name).toBe(E.DEFAULT_COMPANY_NAME);
  });
});

describe('credit for automations', () => {
  it('shows what another limit would leave them to draw, counting only what they drew themselves', () => {
    const s = E.newGame(5, { autoCredit: 0 });
    expect(E.build(s, 'F10')).toBeNull();
    expect(E.borrow(s, 40_000_00)).toBeNull();
    const before = packed(s);
    const line = E.creditAvailable(s);
    expect(E.autoCreditView(s, 0).left).toBe(0);
    expect(E.autoCreditView(s, 30_000_00).left).toBe(Math.min(line, 30_000_00));
    expect(E.autoCreditView(s, 1e12).left).toBe(line);
    expect(packed(s)).toBe(before);
    expect(E.setAutoCredit(s, 50_000_00)).toBeNull();
    s.creditWeek = { short: 0, auto: 0, fixed: 0, owed: 12_000_00 };
    expect(E.autoCreditView(s)).toMatchObject({ allowed: 50_000_00, drawn: 12_000_00, used: 0.24, left: Math.min(line, 38_000_00), owed: 40_000_00 });
  });
});
describe('first steps', () => {
  const done = (s: GameState): string => E.startSteps(s).filter((x) => x.done).map((x) => x.id).join(' ');
  it('are ticked off by what the company has done', () => {
    const s = E.newGame(5, { autoCredit: K.autoCreditStart });
    E.refreshPrices(s);
    expect(done(s)).toBe('');
    expect(E.build(s, 'F10')).toBeNull();
    const f = s.facilities[0];
    expect(done(s)).toBe('');
    expect(E.setMachineWant(s, f.id, E.normalMachines(f.recipe, 1))).toBeNull();
    expect(done(s)).toBe('rules');
    expect(E.finishNow(s, { kind: 'building', id: f.id })).toBeNull();
    expect(done(s)).toBe('rules finish');
    expect(E.sourceNow(s)).toBeNull();
    expect(done(s)).toBe('rules source finish');
    E.advance(s, 2);
    expect(done(s)).toBe('rules source finish sale');
    expect(E.build(s, 'F15')).toBeNull();
    expect(done(s)).toBe('rules source sale');
  });
  it('change nothing in any company', () => {
    for (const s of Object.values(games())) { const before = packed(s); E.startSteps(s); expect(packed(s)).toBe(before); }
  });
});
