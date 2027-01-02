/** The warning before a takeover that the buyer may not be able to carry (docs/plans/capital-markets.md, section 19). It is a forecast and stops nothing. */
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { D, F, GRADE_NAMES, SHARE } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { shareLines } from '../src/live/consequences.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import type { PreviewResults } from '../src/server/previews.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { threePeople } from './manyPeople.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const sound = (s: GameState): void => { E.assertSound(s); E.assertCapitalConserved(s); };
const SHARES = 1_000_000 * SHARE, N = 30_000 * SHARE, yes = { confirmTakeover: true, credit: 1e13 };
interface Setup { /** What each company holds in stock and cash, and takes in a week. */ buyer: [stock: number, cash: number, week: number]; target: [stock: number, cash: number, week: number]; listed?: boolean; /** Tax loan of the target. */ owes?: number; weeks?: number }
/** Ash's company holds 48% of Birch's, which is public. Both have run for a few months on the same profit or loss each week. */
function stage({ buyer, target, listed = true, owes = 0, weeks = 10 }: Setup) {
  const s = threePeople(), [ash, birch] = E.humansOf(s), key = E.keyOf(birch), x = E.listingOf(birch)!;
  for (let t = 0; t < weeks; t++) {
    for (const [c, [, , week]] of [[ash, buyer], [birch, target]] as const) { E.post(c.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, c.cf, 'financing'); E.post(c.ledger, week >= 0 ? { cash: week, revenue: -week } : { cash: week, maintenance: -week }, c.cf, 'operating'); }
    E.advanceTick(s);
  }
  for (const [c, [stock, cash]] of [[ash, buyer], [birch, target]] as const) { const l = c.ledger; E.post(l, { inventory: stock - l.inventory, cash: cash - l.cash, paidIn: l.inventory + l.cash - stock - cash }, c.cf, 'financing'); }
  if (owes) { E.post(birch.ledger, { taxLoan: -owes, paidIn: owes }, birch.cf, 'financing'); birch.taxLoan = { ticksLeft: K.taxLoanTicks, rate: E.taxLoanRate() }; }
  // The close of the month that has just ended has these books.
  for (const c of [ash, birch]) Object.assign(c.history.at(-1)!, { ledger: { ...c.ledger }, cf: { ...c.cf } });
  const mine = 0.48 * SHARES, own = 0.45 * SHARES, pool = SHARES - mine - own, cost = (n: number): number => Math.floor((n / SHARE) * 5_00);
  Object.assign(x, { public: true, shares: SHARES, held: { founder: own, pool, personal: mine }, poolCost: cost(pool), history: [] });
  s.capital!.pool.contributed += x.poolCost;
  if (listed) { const y = E.listingOf(ash)!; Object.assign(y, { public: true, shares: SHARES, held: { founder: 0.9 * SHARES, pool: 0.1 * SHARES, personal: 0 }, poolCost: cost(0.1 * SHARES), history: [] }); s.capital!.pool.contributed += y.poolCost; }
  ash.personal.cash += 900_000_000_00;
  const p = E.portfolioOf(ash); p.shares[key] = { n: mine, cost: cost(mine) }; p.bought += cost(mine);
  for (const c of [ash, birch]) E.reprice(c, E.listingOf(c)!);
  sound(s);
  return { s, ash, birch, key };
}
const HEAVY: Setup = { buyer: [6_000_000_00, 50_000_00, -12_000_00], target: [9_000_000_00, 100_000_00, 5_000_00], owes: 800_000_00 };
const sent = (c: GameState, key: string, n = N) => runPreview(PREVIEWS.shareOrder, E.cloneWorld(c), { key, n, side: 'buy', credit: 1e13 }) as Extract<PreviewResults['shareOrder'], { trades: number }>;
const text = (x: unknown): string => JSON.stringify(x);

describe('the warning before a takeover', () => {
  it('says nothing when the company can carry the deal', () => {
    for (const listed of [true, false]) {
      const { ash, key } = stage({ buyer: [5_000_000_00, 60_000_000_00, 400_000_00], target: [4_000_000_00, 2_000_000_00, 60_000_00], listed });
      expect(E.takeoverPreview(ash, key, N)).toMatchObject({ error: null, warning: null, deal: expect.any(Object) });
      expect(E.shareOrderPreview(ash, key, N, 'buy').takeover).toMatchObject({ warning: null });
      expect(sent(ash, key)).toMatchObject({ refusal: null, crossesControl: true, warning: null });
    }
  });

  it('gives the figures of the books after a heavy deal, which still goes through', () => {
    const { s, ash, birch, key } = stage(HEAVY), before = packed(s), debt = E.debtOf(ash) || 0, v = E.takeoverPreview(ash, key, N), w = v.warning!;
    const week = [ash, birch].reduce((a, c) => { const t = E.working(c, F.scoreWeeks); return a + t.income.depreciation / (t.toTick - t.fromTick); }, 0);
    expect(packed(s)).toBe(before);
    expect(w.reasons.map((r) => r.id)).toContain('payments');
    expect(E.shareOrderPreview(ash, key, N, 'buy').takeover!.warning).toEqual(w);
    expect(E.buyShares(ash, key, N, yes)).toBeNull();
    sound(s);
    const d = s.capital!.takeovers!.at(-1)!;
    expect(w).toMatchObject({ basis: 'now', debt: { before: debt, after: E.debtOf(ash), added: d.credit + d.loan + 800_000_00 }, rating: { before: GRADE_NAMES[d.gradeBefore], after: GRADE_NAMES[ash.credit!.grade] }, load: { after: E.complexity(ash).ratio }, funds: ash.ledger.cash + E.creditAvailable(ash) });
    expect(w.profit).toBe(Math.round(E.yearEbit(ash) / F.scoreWeeks + week));
    const owed = E.fundingView(ash).borrowed, line = owed.find((b) => b.kind === 'creditLine'), loans = owed.filter((b) => b.kind !== 'creditLine');
    expect(loans.map((b) => b.kind).sort()).toEqual(d.loan ? ['takeoverLoan', 'taxLoan'] : ['taxLoan']);
    expect(w.interest + w.repayments).toBe(loans.reduce((a, b) => a + b.next!.amount, 0) + (line ? Math.round((-ash.ledger.revolver * E.creditView(ash).rate) / K.ticksPerYear) : 0));
    // At that rate the money is gone after that many full weeks, and not before.
    const net = w.profit - w.interest - w.repayments;
    expect(net).toBeLessThan(0);
    expect(w.funds + net * w.weeks!).toBeGreaterThanOrEqual(0);
    expect(w.funds + net * (w.weeks! + 1)).toBeLessThan(0);
    const usd = (c: number): string => `$${Math.round(c / 100).toLocaleString('en-US')}`;
    expect(w.reasons[0].text).toContain(`${usd(w.interest + w.repayments)}`);
    expect(w.reasons.map((r) => r.text)).toEqual(['Both companies together lost $5,455 a week, and interest and loan payments would take $33,986 more. Cash and unused credit would last about 2 weeks.', 'The credit rating would be CCC. The company could then not sell bonds or new shares to investors, and its credit line is small and dear.']);
    expect(w.assumes).toMatch(/It assumes that nothing changes.*you can go ahead\./);
  });

  it('comes before the order on every way past half: at once, in parts, or sent without having looked', () => {
    const { s, ash, key } = stage(HEAVY), step = 15_000 * SHARE;
    // The first parts stay under half and have no warning. The one that passes it has.
    expect(sent(ash, key, step)).toMatchObject({ crossesControl: false, takeover: null, warning: null });
    expect(E.buyShares(ash, key, step)).toBeNull();
    expect(sent(ash, key, step)).toMatchObject({ crossesControl: true, refusal: null, warning: { reasons: expect.any(Array) } });
    const before = packed(s);
    expect(E.buyShares(ash, key, step)).toMatch(/Confirm the takeover to go ahead, once you have seen what it costs/);
    expect(packed(s)).toBe(before);
    // Shares trade at once: no order for them can wait in the queue and pass half later.
    expect(ORDER_TYPES.buyShares.when).toBe('immediate');
    expect(E.buyShares(ash, key, step, yes)).toBeNull();
    sound(s);
  });

  it('leaves the limit of a private buyer as it is, and warns one that can pay', () => {
    const { ash, key } = stage({ ...HEAVY, listed: false }), q = E.shareTradeQuote(ash, key, N, 'buy');
    expect(q.stopped!.short).toBeGreaterThan(0);
    expect(E.takeoverPreview(ash, key, N)).toMatchObject({ error: q.stopped!.why, warning: null });
    expect(sent(ash, key)).toMatchObject({ crossesControl: false, takeover: null, warning: null, stopped: { short: q.stopped!.short } });
    const able = stage({ buyer: [6_000_000_00, 7_000_000_00, -60_000_00], target: HEAVY.target, owes: HEAVY.owes, listed: false });
    expect(E.buyoutGap(able.s, able.ash, able.birch, N)).toBeNull();
    expect(E.takeoverPreview(able.ash, key, N).warning!.reasons.length).toBeGreaterThan(0);
    expect(E.buyShares(able.ash, key, N, yes)).toBeNull();
    sound(able.s);
  });

  it('warns of bonds that fall due uncovered, a load above the cap and a target in default', () => {
    const { ash, birch, key } = stage({ buyer: [5_000_000_00, 1_000_000_00, 100_000_00], target: [4_000_000_00, 100_000_00, 60_000_00] });
    const ids = (c: GameState): string[] => (E.takeoverPreview(c, key, N).warning?.reasons ?? []).map((r) => r.id);
    expect(ids(ash)).toEqual([]);
    birch.credit!.grade = D; E.reprice(birch, E.listingOf(birch)!);
    expect(ids(ash)).toEqual(['default']);
    expect(sent(ash, key).warning!.reasons.map((r) => r.id)).toEqual(['default']);
    birch.credit!.grade = 3;
    const face = 8_000_000_00, matures = ash.tick + 12, book = ash.capital!;
    book.bonds.push({ id: book.nextBondId++, issuer: key, face, couponBp: 600, issued: ash.tick, matures, held: { pool: face, personal: 0 }, poolCost: face, pressure: 0, accrued: 0, overdue: 0 } as E.Bond);
    book.pool.contributed += face; E.post(birch.ledger, { bonds: -face, inventory: face }, birch.cf, 'financing');
    birch.history.at(-1)!.ledger = { ...birch.ledger };
    E.reprice(birch, E.listingOf(birch)!);
    sound(ash);
    expect(ids(ash)).toContain('bonds');
    expect(E.takeoverPreview(ash, key, N).warning!.weeks).toBe(11);
    expect(sent(ash, key).warning).toMatchObject({ weeks: 11, basis: 'published' });
  });

  it('tells a player in a shared world only what the other company has published', () => {
    const { ash, birch, key } = stage(HEAVY), was = sent(ash, key), w = was.warning!, exact = E.takeoverPreview(ash, key, N).warning!;
    expect(w).toMatchObject({ basis: 'published', load: { after: null }, debt: exact.debt });
    expect(w.assumes).toContain('only the books it last published');
    expect(w.reasons.map((r) => r.id)).toContain('payments');
    // What happens in its books since then is not in it: here it swaps stock for cash and borrows, which leaves its price alone.
    E.post(birch.ledger, { cash: 700_000_00, inventory: -700_000_00 }, birch.cf, 'operating');
    E.post(birch.ledger, { revolver: -300_000_00, inventory: 300_000_00 }, birch.cf, 'financing');
    const pay = { cash: was.takeover!.fromCash, credit: was.takeover!.fromCredit, loan: was.takeover!.loan, rate: was.takeover!.loanRate };
    expect(E.publishedWarning(ash, birch, pay, 12)).toMatchObject(w);
    expect(E.takeoverPreview(ash, key, N).warning!.debt.after).not.toBe(exact.debt.after);
    // Nobody else is sent it, and a third company's figures are not in it.
    const third = E.humansOf(ash)[2];
    E.post(third.ledger, { cash: 123_456_789_00, paidIn: -123_456_789_00 }, third.cf, 'financing');
    expect(E.publishedWarning(ash, birch, pay, 12)).toMatchObject(w);
  });

  it('shows in the live app with its figures, and the order can still be given', () => {
    const { ash, key } = stage(HEAVY), p = sent(ash, key), said = text(shareLines(p as never, 'buy', { name: 'Ash', funding: { allDebt: 0 } as never }));
    expect(p.refusal).toBeNull();
    expect(said).toContain('Warning: this can sink Ash.');
    expect(said).toContain('It assumes that nothing changes');
    expect(said).toContain('which lasts, if nothing changes');
    expect(text(shareLines({ ...p, warning: null } as never, 'buy', { name: 'Ash', funding: { allDebt: 0 } as never }))).not.toContain('Warning');
  });
});

describe('no takeover is certain to fail', () => {
  it('leaves time to act even when a missed bond payment comes with the company, and a sale to another player saves it', () => {
    const doomed = () => {
      const t = stage({ ...HEAVY, owes: 0 }); expect(E.buyPlot(t.ash, 0, 'outskirts', 1, 'buy')).toBeNull();
      const { s, ash, birch, key } = t, face = 30_000_000_00, book = s.capital!;
      book.bonds.push({ id: book.nextBondId++, issuer: key, face, couponBp: 600, issued: s.tick - 240, matures: s.tick, held: { pool: face, personal: 0 }, poolCost: face, pressure: 0, accrued: 0, overdue: 0 } as E.Bond);
      book.pool.contributed += face; E.post(birch.ledger, { bonds: -face, inventory: 4 * face, paidIn: -3 * face }, birch.cf, 'financing');
      birch.credit!.missed = { bond: book.bonds.at(-1)!.id, tick: s.tick }; birch.credit!.grade = D;
      for (const c of [ash, birch]) E.reprice(c, E.listingOf(c)!);
      expect(E.buyShares(ash, key, N, yes)).toBeNull();
      // Nobody can buy the stock that came with it, so that only the plot is left to sell.
      E.post(ash.ledger, { inventory: -ash.ledger.inventory, disposal: ash.ledger.inventory }, ash.cf, 'operating'); ash.inv = {};
      return t;
    };
    const left = doomed(), failed = () => left.ash.founder!.resets.length;
    let weeks = 0;
    while (!failed() && weeks < 20) { E.advanceTick(left.s); weeks++; }
    // One week to miss the payment, then the notice.
    expect(weeks).toBe(1 + F.windUpWeeks);
    const saved = doomed();
    for (let i = 0; i < F.windUpWeeks; i++) E.advanceTick(saved.s);
    expect(saved.ash.credit!.grade).toBe(D);
    // Another player may pay any price for a plot, so there is no most that a company can raise before the notice ends.
    const friend = E.humansOf(saved.s)[2], plot = saved.ash.plots![0].id;
    E.post(friend.ledger, { cash: 300_000_000_00, paidIn: -300_000_000_00 }, friend.cf, 'financing');
    expect(E.askForPlot(saved.ash, plot, 200_000_000_00)).toBeNull();
    expect(E.buyFromCompany(friend, saved.ash, plot)).toBeNull();
    for (let i = 0; i < 6; i++) E.advanceTick(saved.s);
    expect(saved.ash.founder!.resets.length).toBe(0);
    expect(saved.ash.credit!.missed).toBeUndefined();
    sound(saved.s);
  });
});
