/** What anyone may look up about a company (`src/engine/companyView.ts`): it adds up, it stays on closed months, and it changes nothing. */
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { SHARE } from '../src/data/finance.ts';
import { ALL_PRODUCT_IDS } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';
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
      expect(b.balance).toEqual({ debt: l.revolver + l.overdraft + l.taxLoan + l.bonds + l.bondInterest + l.acquisitionLoan + l.absenceLoan, cash: l.cash, totalAssets: l.totalAssets, equity: l.equity });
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
        expect(l.revolver + l.overdraft + l.taxLoan + l.acquisitionLoan + l.absenceLoan + l.bonds + l.bondInterest + l.taxesPayable + l.taxesDuePriorYear).toBe(l.totalLiabilities);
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

  it('knows the year before of a computer-run company from the thirteenth month end on, for every yearly figure', () => {
    const s = E.newGame(5);
    E.advance(s, 48);
    for (const key of keys(s)) expect(E.companySummary(s, key)).toMatchObject({ books: { monthsCovered: 12, sinceFounding: true, priorYear: null }, market: { onlyPrice: true } });
    for (let end = 52; end <= 72; end += 4) {
      E.advance(s, 4);
      for (const key of keys(s)) {
        const { books, market, shares } = E.companySummary(s, key)!, c = E.companyById(s, key)!, at = (tick: number) => c.history.find((h) => h.tick === tick)!, x = E.listingOf(s, key)!;
        const was = E.statementsBetween(at(end - 52), at(end - 4)), prior = books!.priorYear!, ago = (x.history.find((h) => h.tick === s.tick - 4)!.mid * shares!) / SHARE;
        expect(prior).toEqual({ revenue: was.income.revenue, ebitda: was.income.ebit + was.income.depreciation, netIncome: was.income.netIncome, dividends: at(end - 4).ledger.dividends - at(end - 52).ledger.dividends });
        expect(market!.onlyPrice).toBe(false);
        expect(market!.dividendYield.was!).toBeCloseTo(prior.dividends / ago, 10);
        if (prior.netIncome > 0) expect(market!.priceToEarnings.was!).toBeCloseTo(ago / prior.netIncome, 6); else expect(market!.priceToEarnings.was).toBeNull();
        if (prior.ebitda > 0) expect(books!.debtToEbitda.was!).toBeCloseTo(books!.priorBalance!.debt / prior.ebitda, 10);
      }
    }
  }, 120_000);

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
    expect(v.products).toBe(E.companyShares(s, key)!.rows.length);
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

describe('market share', () => {
  const sums = (rows: { share: number }[]): number => rows.reduce((a, x) => a + x.share, 0);

  it('is a part of all of a product that changed hands, now and the month before, and changes nothing', () => {
    for (const s of [young, old]) {
      const before = packed(s), end = Math.floor(s.tick / 4) * 4;
      let products = 0, supplied = 0;
      for (const id of ALL_PRODUCT_IDS) {
        const traded = (tick: number): number => isStore(id) ? E.companiesOf(s).reduce((a, c) => a + (c.history.find((h) => h.tick === tick)?.sales?.[id]?.units ?? 0), 0) : s.monthTraded!.closes.find((x) => x.tick === tick)!.units[id] ?? 0;
        const { toTick, rows } = E.marketShares(s, id)!, sales = (key: string, tick: number) => E.companyById(s, key)!.history.find((h) => h.tick === tick)?.sales?.[id];
        expect(toTick).toBe(end); sound(rows);
        const all = E.companiesOf(s), total = (tick: number) => all.reduce((a, c) => a + (sales(E.keyOf(c), tick)?.units ?? 0), 0);
        if (!total(end)) { expect(rows).toEqual([]); continue; }
        products++;
        // What is left is what the exchange supplied itself.
        expect(total(end)).toBeLessThanOrEqual(traded(end));
        expect(sums(rows)).toBeCloseTo(total(end) / traded(end), 10);
        if (total(end) < traded(end)) supplied++;
        expect(rows.map((r) => r.units)).toEqual(rows.map((r) => r.units).sort((a, b) => b - a));
        for (const r of rows) {
          const x = sales(r.key, end)!, was = traded(end - 4);
          expect(r).toMatchObject({ name: E.nameOf(E.companyById(s, r.key)!), units: x.units, avgPrice: Math.round((x.revenue * 1000) / x.units) });
          if (was) expect(r.was!).toBeCloseTo((sales(r.key, end - 4)?.units ?? 0) / was, 12); else expect(r.was).toBeNull();
          // The company's own page says the same.
          expect(E.companyShares(s, r.key)!.rows.find((y) => y.product === id)).toEqual({ product: id, units: r.units, share: r.share, was: r.was });
        }
      }
      expect(products).toBeGreaterThan(5);
      expect(supplied).toBeGreaterThan(0);
      expect(supplied).toBeLessThan(products);
      for (const key of keys(s)) expect(E.companySummary(s, key)!.products).toBe(E.companyShares(s, key)!.rows.length);
      expect(packed(s)).toBe(before);
    }
  });

  it('is of what companies sold in a world that has not counted a month yet, and never compared with that afterwards', () => {
    const s = copy(old), id = ALL_PRODUCT_IDS.find((x) => !isStore(x) && E.marketShares(s, x)!.rows.length > 1 && E.marketShares(s, x)!.rows[0].was)!, whole = s.monthTraded!;
    s.monthTraded = { now: null, closes: [] };
    const first = E.marketShares(s, id)!.rows;
    expect(sums(first)).toBeCloseTo(1, 10);
    expect(first[0].was).toBeGreaterThan(0);
    s.monthTraded = { now: {}, closes: [whole.closes[1]] };
    expect(E.marketShares(s, id)!.rows[0].was).toBeNull();
  });

  it('leaves the part the exchange supplied to nobody: power and services that companies could not make enough of', () => {
    const s = E.newGame(2), manager = E.strategies.manager(true), least: Record<string, number> = {};
    for (let i = 0; i < 160; i++) {
      manager(s); for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, E.normalMachines(f.recipe, f.level));
      E.advanceTick(s);
      if (s.tick % 4 === 0) for (const id of ALL_PRODUCT_IDS) { const rows = E.marketShares(s, id)!.rows; if (rows.length) { const all = sums(rows); expect(all, `${id} week ${s.tick}`).toBeLessThanOrEqual(1 + 1e-9); least[id] = Math.min(least[id] ?? 1, all); } }
    }
    expect(least.E3).toBeLessThan(0.999);
    // Farm chemicals were short here until their makers planned by what is used in a week (2027-01-02); since then companies make all of them.
    expect(least.T11).toBeLessThan(0.9);
    expect(least.M9).toBeGreaterThan(0.98);
    expect(least.F4 ?? 1).toBeCloseTo(1, 9);
  }, 120_000);

  it('comes from closed months only, never from the running one', () => {
    const s = copy(old), all = () => JSON.stringify([ALL_PRODUCT_IDS.map((id) => E.marketShares(s, id)), E.companiesOf(s).map((c) => E.companyShares(s, E.keyOf(c)))]), before = all();
    expect(s.tick % K.ticksPerMonth).not.toBe(0);
    for (const c of E.companiesOf(s)) {
      for (const id of ALL_PRODUCT_IDS) { c.flows[id] = { produced: 9e6, sold: 9e6, bought: 0, imported: 0, revenue: 9e8, avgPrice: 1 }; (c.monthSales ??= {})[id] = { units: 9e6, revenue: 9e8 }; }
      c.facilities = [];
    }
    expect(all()).toBe(before);
  });

  it('gives no rows for what nobody sold, and nothing before a month with sales has closed', () => {
    const s = copy(old), end = 72, id = ALL_PRODUCT_IDS.find((x) => !isStore(x) && E.marketShares(s, x)!.rows.length > 1)!, first = E.marketShares(s, id)!.rows[0].key;
    // None changed hands the month before: the change is not known.
    delete s.monthTraded!.closes[0].units[id];
    for (const c of E.companiesOf(s)) delete c.history.find((h) => h.tick === end - 4)!.sales![id];
    expect(E.marketShares(s, id)!.rows.every((r) => r.was === null)).toBe(true);
    // A company that only started selling it had none of the month before.
    E.companiesOf(s).find((c) => E.keyOf(c) !== first && c.history.at(-1)!.sales![id])!.history.find((h) => h.tick === end - 4)!.sales![id] = { units: 1000, revenue: 1000 };
    s.monthTraded!.closes[0].units[id] = 1000;
    expect(E.marketShares(s, id)!.rows.find((r) => r.key === first)!.was).toBe(0);
    for (const c of E.companiesOf(s)) delete c.history.find((h) => h.tick === end)!.sales![id];
    expect(E.marketShares(s, id)).toEqual({ toTick: end, rows: [] });
    // Closes from before sales were kept say nothing.
    for (const c of E.companiesOf(s)) for (const h of c.history) delete h.sales;
    for (const g of [s, E.newGame(3)]) {
      expect(E.marketShares(g, id)).toBeNull();
      expect(E.companyShares(g, keys(g)[0])).toBeNull();
      expect(E.companySummary(g, keys(g)[0])!.products).toBeNull();
    }
    expect(E.companyShares(old, 'Nobody')).toBeNull();
  });
});
