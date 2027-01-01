/** What anyone may look up about a company (`src/engine/companyView.ts`): it adds up, it stays on closed months, and it changes nothing. */
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { SHARE } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { CompanyBooks, CompanyStatements, GameState } from '../src/engine/index.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const copy = (s: GameState): GameState => { const c = JSON.parse(packed(s)) as GameState; E.linkRealm(c); E.linkWorld(c); return c; };
/** Every number in a view is a real one, and every amount is in whole cents. */
function sound(x: unknown, path = ''): void {
  if (typeof x === 'number') expect(Number.isFinite(x), path).toBe(true);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) sound(v, `${path}.${k}`);
  else expect(x, path).not.toBeUndefined();
}
let young: GameState, old: GameState;
beforeAll(() => { const s = E.newGame(7); E.advance(s, 34); young = copy(s); E.advance(s, 40); old = s; }, 120_000);
const view = (s: GameState, key: string): { b: CompanyBooks; st: CompanyStatements; shares: number } => { const v = E.companySummary(s, key)!; return { b: v.books!, st: E.companyStatements(s, key)!, shares: v.shares! }; };
const keys = (s: GameState): string[] => s.rivals!.map(E.keyOf);

describe('company summary and statements', () => {
  it('shows every computer-run company with real numbers, and changes nothing', () => {
    for (const s of [young, old]) {
      const before = packed(s);
      expect(keys(s).length).toBeGreaterThan(5);
      for (const key of keys(s)) {
        const v = E.companySummary(s, key)!;
        expect(v).toMatchObject({ key, runBy: 'computer', listed: true });
        expect(v.holding!.canTrade).toBe(v.market!.price.now !== null);
        sound(v); sound(E.companyStatements(s, key));
        for (const part of [v.books!.year, v.books!.month, v.books!.balance, v.books!.perShare]) for (const n of Object.values(part)) expect(Number.isSafeInteger(n)).toBe(true);
      }
      expect(packed(s)).toBe(before);
    }
    expect(E.companySummary(old, 'Nobody')).toBeNull();
    expect(E.companyStatements(old, 'Nobody')).toBeNull();
  });

  it('gives the same figures as the statements', () => {
    for (const s of [young, old]) for (const key of keys(s)) {
      const { b, st } = view(s, key);
      expect([st.toTick, st.monthsCovered, st.sinceFounding]).toEqual([b.toTick, b.monthsCovered, b.sinceFounding]);
      for (const [f, x, paid] of [[b.year, st.year, st.dividends.year], [b.month, st.month, st.dividends.month], [b.priorMonth!, st.priorMonth!, st.dividends.priorMonth]] as const) {
        expect(f).toEqual({ revenue: x.income.revenue, ebitda: x.income.ebit + x.income.depreciation, netIncome: x.income.netIncome, dividends: paid });
      }
      const l = st.month.balance;
      expect(b.balance).toEqual({ debt: l.revolver + l.overdraft + l.taxLoan + l.bonds + l.bondInterest + l.acquisitionLoan, cash: l.cash, totalAssets: l.totalAssets, equity: l.equity });
      expect(st.year.balance).toEqual(l);
      expect(st.priorMonth!.balance).toEqual(st.priorBalance);
    }
  });

  it('adds up the 12 single months to the year', () => {
    for (const key of keys(old)) {
      const c = old.rivals!.find((r) => E.keyOf(r) === key)!, { b, st } = view(old, key), closes = c.history.filter((h) => h.tick > b.toTick - K.ticksPerYear);
      expect(closes).toHaveLength(12);
      const months = closes.map((h) => E.statementsBetween(c.history.find((x) => x.tick === h.tick - 4)!, h));
      for (const line of Object.keys(st.year.income) as (keyof typeof st.year.income)[]) expect(months.reduce((a, m) => a + m.income[line], 0), line).toBe(st.year.income[line]);
      expect(months.reduce((a, m) => a + m.cash.net, 0)).toBe(st.year.cash.net);
    }
  });

  it('balances, and the cash flow explains the change in cash', () => {
    for (const s of [young, old]) for (const key of keys(s)) {
      const { st } = view(s, key);
      for (const l of [st.month.balance, st.priorBalance]) {
        expect(l.totalAssets).toBe(l.totalLiabilities + l.equity);
        expect(l.cash + l.inventory + l.netPpe + l.land + l.surveys + l.goodwill + l.bondsHeld).toBe(l.totalAssets);
        expect(l.revolver + l.overdraft + l.taxLoan + l.acquisitionLoan + l.bonds + l.bondInterest + l.taxesPayable + l.taxesDuePriorYear).toBe(l.totalLiabilities);
        expect(l.paidIn + l.retained).toBe(l.equity);
      }
      expect(st.month.cash.net).toBe(st.month.balance.cash - st.priorBalance.cash);
    }
  });

  it('gives per-share amounts that come back to the total within the rounding of a cent', () => {
    for (const key of keys(old)) {
      const { b, shares } = view(old, key), total = { ...b.year, ...b.balance };
      for (const k of Object.keys(total) as (keyof typeof total)[]) expect(Math.abs((b.perShare[k] * shares) / SHARE - total[k]), k).toBeLessThanOrEqual((0.5 * shares) / SHARE + 1);
    }
  });

  it('takes the books from closed months only, and only the price from today', () => {
    const s = copy(old), key = keys(s)[0], c = s.rivals![0], before = view(s, key);
    expect(s.tick % K.ticksPerMonth).not.toBe(0);
    expect(before.b.toTick).toBe(72);
    E.post(c.ledger, { cash: 5_000_000_00, revenue: -5_000_000_00 }, c.cf, 'operating');
    const after = view(s, key);
    expect(after).toEqual(before);
    const was = E.companySummary(old, key)!.market!, now = E.companySummary(s, key)!.market!;
    expect(now.price.now!).toBeGreaterThan(was.price.now!);
    expect(now.priceToEarnings.now!).toBeGreaterThan(was.priceToEarnings.now!);
  });

  it('works out the ratios and the market figures from what it shows', () => {
    for (const key of keys(old)) {
      const v = E.companySummary(old, key)!, b = v.books!, m = v.market!, worth = (E.shareView(old, key)!.mid * v.shares!) / SHARE;
      expect(m.price.now).toBe(Math.round(E.shareView(old, key)!.mid));
      expect(m.dividendYield.now!).toBeCloseTo(b.year.dividends / worth, 10);
      if (b.year.netIncome > 0) expect(m.priceToEarnings.now!).toBeCloseTo(worth / b.year.netIncome, 6); else expect(m.priceToEarnings.now).toBeNull();
      expect(b.returnOnAssets.now!).toBeCloseTo(b.year.netIncome / b.balance.totalAssets, 10);
      if (b.year.ebitda > 0) expect(b.debtToEbitda.now!).toBeCloseTo(b.balance.debt / b.year.ebitda, 10);
      expect(m.rating).toBe(E.ratingOf(old, key)!.name);
    }
  });

  it('says how much of a year it covers, and does not guess the year before', () => {
    for (const key of keys(young)) expect(view(young, key).b).toMatchObject({ toTick: 32, monthsCovered: 8, sinceFounding: true, priorYear: null });
    for (const key of keys(old)) {
      const v = E.companySummary(old, key)!, b = v.books!;
      expect(b).toMatchObject({ monthsCovered: 12, sinceFounding: false });
      // Its year a month earlier starts with the month that has dropped out of this one.
      const c = E.companyById(old, key)!, at = (tick: number) => c.history.find((h) => h.tick === tick)!.ledger.revenue;
      expect(b.priorYear!.revenue).toBe(b.year.revenue - b.month.revenue + (at(20) - at(24)));
      expect(b.returnOnAssets.was!).toBeCloseTo(b.priorYear!.netIncome / b.priorBalance!.totalAssets, 10);
      expect(v.market!.onlyPrice).toBe(false);
    }
    // A save from when fewer were kept does not have it.
    const s = copy(old), c = s.rivals![0];
    c.history = c.history.filter((h) => h.tick === 0 || h.tick >= 24);
    const v = E.companySummary(s, E.keyOf(c))!;
    expect(v.books).toMatchObject({ monthsCovered: 12, priorYear: null, debtToEbitda: { was: null } });
    expect(v.market!.onlyPrice).toBe(true);
  });

  it('has no books before the first month has closed', () => {
    const s = E.newGame(3), key = keys(s)[0];
    expect(E.companySummary(s, key)).toMatchObject({ listed: true, books: null, market: { dividendYield: { now: null }, priceToEarnings: { now: null } } });
    expect(E.companyStatements(s, key)).toBeNull();
    sound(E.companySummary(s, key));
    E.advance(s, 4);
    const { b, st } = view(s, key);
    expect(b).toMatchObject({ toTick: 4, monthsCovered: 1, sinceFounding: true, priorMonth: null });
    expect(st.priorBalance.cash).toBe(s.rivals![0].history[0].ledger.cash);
  });

  it('tells nothing about the money of a private company', () => {
    const s = copy(old), key = keys(s)[2], x = E.listingOf(s, key)!;
    x.public = false; s.rivals![2].kind = 'human';
    for (const [id, runBy] of [[key, 'player'], [E.keyOf(s), 'you']] as const) {
      const v = E.companySummary(s, id)!;
      expect(v).toMatchObject({ listed: false, runBy, shares: null, market: null, books: null, holding: null });
      expect(E.companyStatements(s, id)).toBeNull();
      sound(v);
    }
    const v = E.companySummary(s, key)!;
    expect([v.industryName, v.ageWeeks]).toEqual(['Food', 74]);
    expect(s.cities!.map((c) => c.name)).toContain(v.city);
    expect(v.products).toBeGreaterThan(0);
  });

  it("shows the player's own company like any other once it is listed, without orders", () => {
    const s = copy(old), x = E.listingOf(s, E.keyOf(s))!;
    x.public = true; x.shares = 1_000 * SHARE; x.held = { founder: 600 * SHARE, pool: 400 * SHARE, personal: 0 };
    const v = E.companySummary(s, E.keyOf(s))!;
    expect(v).toMatchObject({ name: E.companyNameOf(s), runBy: 'you', listed: true, holding: { shares: 600 * SHARE, part: 0.6, canTrade: false } });
    // A player's company keeps every close, so the year before is known.
    expect(v.books!.priorYear).not.toBeNull();
    expect(E.companyStatements(s, E.keyOf(s))!.month.balance.cash).toBe(s.history.find((h) => h.tick === 72)!.ledger.cash);
  });

  it('lists the other companies with closed-month figures only, and no figure at all for a private one', () => {
    const s = copy(old), hidden = s.rivals![2];
    E.listingOf(s, E.keyOf(hidden))!.public = false; hidden.kind = 'human';
    const before = packed(s), rows = E.rivalRows(s);
    expect(packed(s)).toBe(before);
    expect(rows.map((r) => r.key)).toEqual(keys(s));
    for (const [i, r] of rows.entries()) {
      sound(r);
      // Nothing else may join a row without a look at who may see it.
      expect(Object.keys(r).sort()).toEqual(['books', 'industry', 'industryName', 'key', 'listed', 'name', 'price', 'rating', 'runBy']);
      if (i === 2) { expect(r).toMatchObject({ listed: false, runBy: 'player', rating: null, price: null, books: null }); expect(Object.values(r).filter((x) => typeof x === 'number')).toEqual([]); continue; }
      const c = s.rivals![i], at = (tick: number) => c.history.find((h) => h.tick === tick)!, year = E.statementsBetween(at(24), at(72)).income;
      expect(r).toMatchObject({ listed: true, runBy: 'computer', rating: E.ratingOf(s, r.key)!.name, price: E.companySummary(s, r.key)!.market!.price.now });
      expect(r.books).toEqual({ toTick: 72, monthsCovered: 12, revenue: year.revenue, netIncome: year.netIncome });
    }
    // What happens in the running month shows in nobody's books.
    for (const c of s.rivals!) { E.post(c.ledger, { cash: 5_000_000_00, revenue: -5_000_000_00 }, c.cf, 'operating'); for (const f of c.facilities) f.lastUtil = 0.123; }
    const after = E.rivalRows(s);
    expect(after.map((r) => r.books)).toEqual(rows.map((r) => r.books));
    expect(after[2]).toEqual(rows[2]);
    // Before the first month has closed there are no books.
    for (const r of E.rivalRows(E.newGame(3))) expect(r).toMatchObject({ listed: true, books: null });
  });
});
