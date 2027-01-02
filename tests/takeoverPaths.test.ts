/** Who may go past half of a company, and how everyone else is paid (docs/plans/capital-markets.md, section 18). */
import { describe, expect, it } from 'vitest';
import { F, SHARE } from '../src/data/finance.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { threePeople } from './manyPeople.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const sound = (s: GameState): void => { E.assertSound(s); E.assertCapitalConserved(s); };
const SHARES = 1_000_003 * SHARE + 7;
interface Part { ash?: number; cedar?: number; birch?: number; gov?: number }
/**
 * Birch's company is public and holds $40M in cash. Ash and Cedar own companies as rich and private, and parts of Birch's; the government may hold some
 * too, and investors have the rest. What the holders paid is made up: half of what their shares are worth.
 */
function stage({ ash = 0.48, cedar = 0.05, birch = 0.3, gov = 0 }: Part = {}): { s: GameState; ash: GameState; birch: GameState; cedar: GameState; key: string; x: E.Listing } {
  const s = threePeople(), [a, b, c] = E.humansOf(s), key = E.keyOf(b), x = E.listingOf(b)!;
  for (const p of [a, b, c]) { p.personal.cash += 900_000_000_00; E.post(p.ledger, { cash: 40_000_000_00, paidIn: -40_000_000_00 }, p.cf, 'financing'); }
  const [n, m, own, g] = [ash, cedar, birch, gov].map((q) => Math.floor(q * SHARES)), cost = (k: number): number => Math.floor((k / SHARE) * 20_00), pool = SHARES - n - m - own - g;
  Object.assign(x, { public: true, shares: SHARES, held: { founder: own, pool, personal: n + m }, poolCost: cost(pool) });
  s.capital!.pool.contributed += x.poolCost;
  for (const [h, k] of [[a, n], [c, m]] as const) if (k) { const p = E.portfolioOf(h); p.shares[key] = { n: k, cost: cost(k) }; p.bought += cost(k); }
  if (g) { E.governmentTakesShares(s, key, g, cost(g)); E.holdByGovernment(x.held, g); }
  for (const p of [a, b, c]) E.reprice(p, E.listingOf(p)!);
  sound(s);
  return { s, ash: a, birch: b, cedar: c, key, x };
}
/** Leaves a company with this much cash and nothing else that lenders count, so that what it can pay is known. */
const leave = (c: GameState, cash: number): void => { E.post(c.ledger, { cash: cash - c.ledger.cash, paidIn: c.ledger.cash - cash }, c.cf, 'financing'); E.reprice(c, E.listingOf(c)!); };
const half = (x: E.Listing): number => Math.floor(F.controlShare * x.shares);
const yes = { confirmTakeover: true, credit: 1e12 };
/** What `n` shares are bought out for: the takeover price with the premium. */
const paidFor = (price: number, n: number): number => { const plain = Math.round((price * n) / SHARE); return plain + Math.round(plain * F.controlPremium); };
function refused(s: GameState, act: () => string | null, why: RegExp): void { const was = packed(s); expect(act()).toMatch(why); expect(packed(s)).toBe(was); }

describe('a private buyer', () => {
  it('pays the founder, other founders, investors and the government the same price in cash, and stays private', () => {
    const { s, ash, birch, cedar, key, x } = stage({ gov: 0.04 }), n = 30_000 * SHARE, held = { ...x.held }, theirs = E.sharesHeldBy(cedar, key), mine = E.portfolioOf(ash).shares[key].cost;
    const pool = { ...s.capital!.pool }, poolCost = x.poolCost, cash = cedar.personal.cash, gains = E.realizedOf(cedar), taxable = E.portfolioView(cedar).taxable, cost = cedar.personal.portfolio!.shares[key].cost, gov = structuredClone(s.gov!.absence!), invested = ash.personal.invested, own = { ...ash.ledger };
    const plan = E.takeoverPreview(ash, key, n), q = E.shareTradeQuote(ash, key, n, 'buy'), before = packed(s);
    expect([plan.error, q.takeover, q.stopped]).toEqual([null, true, null]);
    refused(s, () => E.buyShares(ash, key, n), /Confirm the takeover/);
    expect(packed(s)).toBe(before);
    expect(E.buyShares(ash, key, n, yes)).toBeNull();
    sound(s); E.assertIds(s);
    const d = s.capital!.takeovers!.at(-1)!, part = (k: number): number => paidFor(d.price, k);
    expect(d).toEqual(plan.deal);
    expect(d.toFounder).toBe(part(held.founder));
    expect(d.toOthers).toBe(part(held.pool - n) + part(theirs) + part(held.gov!));
    expect(d.toFounder + d.toOthers!).toBe(plan.bill);
    expect(d.cash + d.credit + d.loan).toBe(plan.bill);
    expect(d.newShares).toEqual({ founder: 0, pool: 0, personal: 0, others: 0 });
    // Cedar was paid like in a sale, and what they made on it counts at their exit.
    expect(cedar.personal.cash - cash).toBe(part(theirs));
    expect(E.portfolioOf(cedar)).toMatchObject({ shares: {}, sold: part(theirs) });
    expect(E.realizedOf(cedar) - gains).toBe(part(theirs) - cost);
    expect(E.portfolioView(cedar).taxable - taxable).toBe(part(theirs) - cost);
    expect(cedar.exceptions.at(-1)).toMatchObject({ amount: part(theirs), text: 'Your shares of Birch were bought' });
    // So were the investors and the government.
    const sold = E.costPart(poolCost, n, held.pool);
    expect(s.capital!.pool.cash - pool.cash).toBe(q.cash + part(held.pool - n));
    expect(s.capital!.pool.income - pool.income).toBe(q.cash - sold + part(held.pool - n) - (poolCost - sold));
    expect([s.gov!.absence!.sold - gov.sold, s.gov!.absence!.gains - gov.gains, s.gov!.absence!.shares]).toEqual([part(held.gov!), part(held.gov!) - gov.shares[key].cost, {}]);
    // Ash's own shares went in as equity, without cash or a gain.
    expect(d.exchanged).toBe(Math.round((d.price * (Math.floor(0.48 * SHARES) + n)) / SHARE));
    expect(own.paidIn - ash.ledger.paidIn).toBe(d.exchanged);
    expect(ash.personal.invested - invested).toBe(mine + q.cash);
    expect(E.listingOf(ash)).toMatchObject({ public: false, shares: F.privateShares, held: { founder: F.privateShares, pool: 0, personal: 0 } });
    // Birch starts again.
    expect([birch.facilities.length, E.isPublic(birch), birch.founder!.resets.at(-1)!.soldTo]).toEqual([0, false, E.keyOf(ash)]);
    for (let t = 0; t < 8; t++) { E.advanceTick(s); sound(s); }
  });

  it('borrows what its cash does not cover, as far as its rating lets it, and not a cent further', () => {
    const open = stage(), n = 30_000 * SHARE, bill = E.takeoverPreview(open.ash, open.key, n).bill;
    // Goods in stock are what the lenders count here.
    const at = (by: number) => {
      const t = stage();
      leave(t.ash, 0);
      const goods = (v: number): void => E.post(t.ash.ledger, { inventory: v, paidIn: -v }, t.ash.cf, 'financing');
      goods(20_000_000_00);
      const each = E.buyoutFunds(t.ash) / 20_000_000_00;
      goods(Math.ceil(bill / each) - 20_000_000_00);
      for (let i = 0; i < 20 && E.buyoutFunds(t.ash) !== bill; i++) leaveRoom(t.ash, bill);
      expect(E.buyoutFunds(t.ash)).toBe(bill);
      // One cent less of room is one cent more on the credit line, spent.
      if (by) E.post(t.ash.ledger, { revolver: -by, paidIn: by }, t.ash.cf, 'financing');
      return t;
    };
    const leaveRoom = (c: GameState, want: number): void => { const over = E.buyoutFunds(c) - want; E.post(c.ledger, over > 0 ? { revolver: -over, paidIn: over } : { inventory: -over * 3, paidIn: over * 3 }, c.cf, 'financing'); };
    const fits = at(0), short = at(1);
    expect(E.buyShares(fits.ash, fits.key, n, yes)).toBeNull();
    sound(fits.s);
    const d = fits.s.capital!.takeovers!.at(-1)!;
    expect(d.cash).toBe(0); expect(d.credit).toBeGreaterThan(0); expect(d.loan).toBeGreaterThan(0);
    expect(d.credit + d.loan).toBe(bill);
    expect(fits.ash.takeoverLoan).toMatchObject({ rate: d.rate });
    expect(E.buyoutGap(short.s, short.ash, short.birch, n)).toMatchObject({ cost: bill, short: 1 });
  });

  it('stops at half when it cannot pay, buys what fits, and is told what is missing', () => {
    const { s, ash, birch, key, x } = stage(), n = 30_000 * SHARE, had = E.sharesHeldBy(ash, key), left = half(x) - had;
    leave(ash, 1_000_000_00);
    const gate = E.ipoGates(ash).find((g) => !g.ok)!.text, q = E.shareTradeQuote(ash, key, n, 'buy'), gap = q.stopped!, cost = paidFor(E.takeoverPrice(s, key), x.held.founder) + paidFor(E.takeoverPrice(s, key), x.held.pool - n) + paidFor(E.takeoverPrice(s, key), E.sharesHeldBy(E.humansOf(s)[2], key));
    expect(q).toMatchObject({ shares: left, takeover: false, error: null });
    expect(gap).toMatchObject({ cost, funds: E.buyoutFunds(ash), short: cost - E.buyoutFunds(ash), listing: gate });
    const usd = (c: number): string => `$${Math.ceil(c / 100).toLocaleString('en-US')}`;
    expect(gap.why).toBe(`Your company is private, so it can hold at most half of this one unless it goes public first or buys out every other shareholder. To go public: still missing: ${gate}. To buy them out it needs ${usd(cost)}, which is ${usd(gap.short)} more than its cash and what its rating lets it borrow. You would also pay ${usd(gap.entryTax)} of entry tax, from your own cash`);
    expect([gap.entryTax > 0, gap.ownShort]).toEqual([true, 0]);
    expect(E.takeoverPreview(ash, key, n)).toMatchObject({ error: gap.why, deal: null });
    // What the screens show, and the server sends, is the order that is booked.
    const p = E.shareOrderPreview(ash, key, n, 'buy'), room = E.roomThisWeek(ash, x);
    expect(p).toMatchObject({ shares: n, trades: left, stopped: gap, refusal: null, crossesControl: false, takeover: null, heldAfter: half(x), cash: q.cash, most: left });
    expect(room).toBeGreaterThan(n);
    expect(runPreview(PREVIEWS.shareOrder, ash, { key, n, side: 'buy' })).toMatchObject({ trades: left, refusal: null, takeover: null, stopped: gap });
    const cash = ash.personal.cash;
    expect(E.buyShares(ash, key, n, yes)).toBeNull();
    sound(s);
    expect([E.sharesHeldBy(ash, key), cash - ash.personal.cash, s.capital!.takeovers]).toEqual([half(x), q.cash, undefined]);
    // At half nothing more can be bought, and the refusal says the same.
    refused(s, () => E.buyShares(ash, key, 1, yes), /To go public: still missing: .* To buy them out it needs/);
    expect(E.shareOrderPreview(ash, key, 1, 'buy')).toMatchObject({ trades: 0, most: 0, refusal: expect.stringMatching(/still missing/), stopped: { listing: gate } });
    for (let t = 0; t < 3; t++) { E.advanceTick(s); sound(s); }
    // With the money it goes through, and as a public company without it.
    const rich = E.cloneWorld(s), [one, two] = E.humansOf(rich);
    leave(one, 40_000_000_00);
    expect(E.buyShares(one, E.keyOf(two), 1, yes)).toBeNull();
    sound(rich);
    E.listingOf(ash)!.public = true;
    expect(E.buyShares(ash, key, 1, yes)).toBeNull();
    sound(s);
    expect(s.capital!.takeovers!.at(-1)).toMatchObject({ buyer: E.keyOf(ash), target: E.keyOf(birch), listed: false });
    expect(s.capital!.takeovers!.at(-1)!.toOthers).toBeUndefined();
  });

  it('says so when it could go public at once', () => {
    const { s, ash, birch } = stage();
    leave(ash, 1_000_000_00);
    ash.founder!.clearances = ['ipo']; ash.credit!.provisional = false;
    const h = ash.history[0];
    ash.history = Array.from({ length: 9 }, (_, i) => ({ ...h, tick: s.tick - (s.tick % 12) - 12 * (8 - i), ledger: { ...h.ledger, revenue: -1000 * i } }));
    expect(E.ipoGates(ash).filter((g) => !g.ok)).toEqual([]);
    expect(E.buyoutGap(s, ash, birch)).toMatchObject({ listing: null, why: expect.stringMatching(/meets every condition, so you can do that now/) });
  });

  it('can pay for a larger order where a smaller one stops, as it leaves fewer others to buy out', () => {
    const { ash, key, x } = stage(), small = half(x) - E.sharesHeldBy(ash, key) + 1, large = E.roomThisWeek(ash, x);
    const [a, b] = [small, large].map((n) => E.takeoverPreview(ash, key, n).bill);
    expect(b).toBeLessThan(a);
    leave(ash, 0);
    E.post(ash.ledger, { cash: 1_000_00, paidIn: -1_000_00 }, ash.cf, 'financing');
    const each = E.buyoutFunds(ash) / 1_000_00;
    leave(ash, Math.ceil((a + b) / 2 / each));
    expect(E.shareTradeQuote(ash, key, small, 'buy')).toMatchObject({ shares: small - 1, takeover: false, stopped: { cost: a } });
    expect(E.shareTradeQuote(ash, key, large, 'buy')).toMatchObject({ shares: large, takeover: true, stopped: null, error: null });
    expect(E.shareOrderPreview(ash, key, 1, 'buy').most).toBe(large);
  });
});

describe('a public buyer', () => {
  it('pays the founder alone in cash, and everyone else in shares at the plain price', () => {
    const { s, ash, cedar, key, x } = stage(), y = E.listingOf(ash)!, held = { ...x.held }, n = 30_000 * SHARE, theirs = E.sharesHeldBy(cedar, key), cash = cedar.personal.cash;
    Object.assign(y, { public: true });
    leave(ash, 1_000_000_00); // it needs no more money than before
    expect(E.buyShares(ash, key, n, yes)).toBeNull();
    sound(s);
    const d = s.capital!.takeovers!.at(-1)!, give = (k: number): number => Math.floor((k * d.price) / d.buyerPrice + 1e-6);
    expect(d).toMatchObject({ toFounder: paidFor(d.price, held.founder), newShares: { pool: give(held.pool - n), personal: give(theirs) } });
    expect('toOthers' in d).toBe(false);
    expect([E.sharesHeldBy(cedar, E.keyOf(ash)), cedar.personal.cash]).toEqual([give(theirs), cash]);
  });
});

describe('research', () => {
  it('goes to the buyer where it is the higher of the two, and the company that was bought starts again without any', () => {
    const { s, ash, birch, cedar, key } = stage();
    for (const [c, research] of [[ash, { M17: 0.5, C5: 1 }], [birch, { M17: 1, C5: 0.25, F1: 1 }], [cedar, { M17: 0.75 }]] as const) c.research = { ...research };
    E.resettleResearch(E.worldOf(s));
    expect(E.buyShares(ash, key, 30_000 * SHARE, yes)).toBeNull();
    sound(s);
    expect([ash.research, birch.research, cedar.research]).toEqual([{ M17: 1, C5: 1, F1: 1 }, undefined, { M17: 0.75 }]);
  });
  it('offers of licences end with the company that is bought, and the buyer keeps its own offers and limits', () => {
    const { s, ash, birch, key } = stage(), set = (c: GameState, id: ProductId, x: object): void => { Object.assign(E.policyOf(c, id), x); };
    for (const id of ['M17', 'F18'] as ProductId[]) set(birch, id, { royalty: 70, pendingRoyalty: 80, maxRoyalty: 90, minResearch: 30 });
    set(ash, 'M17', { royalty: 5, maxRoyalty: 6 });
    birch.royalties = { M17: { units: 1000, income: 70 } }; ash.royalties = { M17: { units: 2000, income: 10 } };
    const runs = new Set(ash.facilities.map((f) => f.recipe)), mine = structuredClone(ash.policy);
    expect(E.buyShares(ash, key, 30_000 * SHARE, yes)).toBeNull();
    sound(s);
    for (const id of ['M17', 'F18'] as ProductId[]) expect([ash.policy[id]?.royalty, ash.policy[id]?.pendingRoyalty]).toEqual([mine[id]?.royalty, mine[id]?.pendingRoyalty]);
    if (runs.has('M17')) expect(ash.policy.M17!.maxRoyalty).toBe(6);
    expect([ash.royalties, birch.royalties, birch.policy.M17?.royalty]).toEqual([{ M17: { units: 2000, income: 10 } }, undefined, undefined]);
  });
});

describe('the entry tax of a takeover', () => {
  const n = 30_000 * SHARE;
  /** What an order of `k` shares and its entry tax cost Ash, from their own cash. */
  const due = (c: GameState, key: string, k = n): { order: number; tax: number } => { const p = E.takeoverPreview(c, key, k); return { order: p.order, tax: p.entryTax }; };

  it('comes on top of a full buyout, from the founder\'s own cash, and is in what the previews say it costs', () => {
    const { s, ash, key } = stage(), paid = E.portfolioOf(ash).shares[key].cost, plan = E.takeoverPreview(ash, key, n), tax = E.entryTax(ash, paid + plan.order);
    expect(tax).toBeGreaterThan(0);
    expect(plan).toMatchObject({ error: null, counted: paid + plan.order, entryTax: tax, total: plan.order + tax + plan.bill });
    const shown = E.shareOrderPreview(ash, key, n, 'buy'), sent = runPreview(PREVIEWS.shareOrder, ash, { key, n, side: 'buy', credit: 1e12 }), terms = { path: 'cash', bill: plan.bill, counted: plan.counted, entryTax: tax, total: plan.total };
    expect(shown).toMatchObject({ stopped: null, ownCashAfter: ash.personal.cash - plan.order - tax, takeover: terms });
    expect(sent).toMatchObject({ refusal: null, stopped: null, ownCashAfter: shown.ownCashAfter, takeover: terms });
    const own = ash.personal.cash, company = ash.ledger.cash, taxes = s.gov!.taxesReceived, putIn = ash.founder!.run.putIn ?? 0, paidBefore = ash.founder!.run.entryTaxPaid ?? 0;
    expect(E.buyShares(ash, key, n, yes)).toBeNull();
    sound(s);
    const d = s.capital!.takeovers!.at(-1)!;
    // The founder pays the order and the tax; the company pays the bill and no part of the tax.
    expect(own - ash.personal.cash).toBe(plan.order + tax);
    expect(company + d.cashGained - ash.ledger.cash).toBe(d.cash);
    // The government also gets the exit tax of the founder who was bought out.
    expect(s.gov!.taxesReceived - taxes).toBe(tax + E.humansOf(s)[1].founder!.resets.at(-1)!.tax);
    expect([ash.founder!.run.putIn! - putIn, ash.founder!.run.entryTaxPaid! - paidBefore]).toEqual([paid + plan.order, tax]);
    for (let t = 0; t < 4; t++) { E.advanceTick(s); sound(s); }
  });

  it('stops the order at half when the founder can pay all but the tax, private or public, and names what is missing', () => {
    for (const open of [false, true]) {
      const { s, ash, key, x } = stage(), left = half(x) - E.sharesHeldBy(ash, key);
      if (open) E.listingOf(ash)!.public = true;
      const { order, tax } = due(ash, key), missing = 123_456_00, usd = (c: number): string => `$${Math.ceil(c / 100).toLocaleString('en-US')}`;
      // The company could pay the whole bill.
      expect(E.buyoutGap(s, ash, E.humansOf(s)[1], n)).toBeNull();
      ash.personal.cash = order + tax - missing;
      const q = E.shareTradeQuote(ash, key, n, 'buy'), stopped = q.stopped!;
      expect(q).toMatchObject({ shares: left, takeover: false, entryTax: 0, error: null });
      expect(stopped).toMatchObject({ short: 0, listing: null, entryTax: tax, ownShort: missing });
      expect(stopped.why).toBe(`Not enough personal cash: what you paid for these shares goes into your company with the takeover, and the entry tax on it is ${usd(tax)}. You are ${usd(missing)} short`);
      expect(E.takeoverPreview(ash, key, n)).toMatchObject({ error: stopped.why, deal: null });
      expect(E.shareOrderPreview(ash, key, n, 'buy')).toMatchObject({ trades: left, stopped, refusal: null, takeover: null, heldAfter: half(x), ownCashAfter: ash.personal.cash - q.cash });
      expect(runPreview(PREVIEWS.shareOrder, ash, { key, n, side: 'buy' })).toMatchObject({ trades: left, refusal: null, takeover: null, stopped });
      // To the cent: with one less it stops, with all of it it goes through and leaves nothing.
      const exact = E.cloneWorld(s), one = E.humansOf(exact)[0];
      one.personal.cash = order + tax - 1;
      expect(E.shareTradeQuote(one, key, n, 'buy').stopped).toMatchObject({ ownShort: 1 });
      one.personal.cash = order + tax;
      expect(E.buyShares(one, key, n, yes)).toBeNull();
      sound(exact);
      expect([one.personal.cash, exact.capital!.takeovers!.length]).toEqual([0, 1]);
      // The short one buys up to half, pays no tax, and is then refused.
      const cash = ash.personal.cash, taxes = s.gov!.taxesReceived;
      expect(E.buyShares(ash, key, n, yes)).toBeNull();
      sound(s);
      expect([E.sharesHeldBy(ash, key), cash - ash.personal.cash, s.gov!.taxesReceived - taxes, s.capital!.takeovers]).toEqual([half(x), q.cash, 0, undefined]);
      ash.personal.cash = 1_000_00;
      refused(s, () => E.buyShares(ash, key, 1, yes), /the entry tax on it is \$[\d,]+\. You are \$[\d,]+ short/);
    }
  });

  it('names both gaps when the company and the founder are short, and refuses an order that cannot be paid even without the tax', () => {
    const { s, ash, key } = stage(), { order, tax } = due(ash, key);
    ash.personal.cash = order - 1;
    refused(s, () => E.buyShares(ash, key, n, yes), /^Not enough personal cash$/);
    ash.personal.cash = order + tax - 1;
    leave(ash, 1_000_000_00);
    const gap = E.shareTradeQuote(ash, key, n, 'buy').stopped!;
    expect(gap).toMatchObject({ ownShort: 1, entryTax: tax });
    expect(gap.short).toBeGreaterThan(0);
    expect(gap.why).toMatch(/To buy them out it needs .* lets it borrow\. Not enough personal cash: .* You are \$1 short$/);
  });

  it('a smaller order past half can pass where the tax stops a larger one, and the largest possible order is found', () => {
    const { ash, key, x } = stage(), cross = half(x) - E.sharesHeldBy(ash, key) + 1, small = cross + 1_000 * SHARE, { order, tax } = due(ash, key, small);
    ash.personal.cash = order + tax;
    expect(E.shareTradeQuote(ash, key, small, 'buy')).toMatchObject({ takeover: true, stopped: null, error: null });
    expect(E.shareTradeQuote(ash, key, small + 1_000, 'buy').stopped).toMatchObject({ short: 0 });
    const { most } = E.shareOrderPreview(ash, key, 1, 'buy');
    expect(most).toBeGreaterThanOrEqual(small);
    expect(most).toBeLessThan(small + 1_000);
    expect(E.shareTradeQuote(ash, key, most, 'buy')).toMatchObject({ takeover: true, stopped: null, error: null });
  });
});

describe('a holding that grows without a purchase', () => {
  it('a buyback that would leave somebody over half is refused, whether their company is private or public', () => {
    for (const open of [false, true]) {
      const { s, ash, birch, cedar, key, x } = stage({ ash: 0.49, cedar: 0, birch: 0.2 });
      E.listingOf(ash)!.public = open;
      E.advance(s, 1);
      refused(s, () => E.buyback(birch, Math.floor(x.shares * 0.1), 0.09), /leave another holder with more than half/);
      // A smaller one, which does not, goes through.
      expect(E.buyback(birch, Math.floor(x.shares * 0.01), 0.05)).toBeNull();
      sound(s);
      expect(E.sharesHeldBy(ash, key)).toBeLessThanOrEqual(half(x));
      expect(E.sharesHeldBy(cedar, key)).toBe(0);
    }
  });
  it('an issue to investors and money from the founder only make the others\' parts smaller', () => {
    const { s, ash, birch, key, x } = stage({ ash: 0.495, birch: 0.2 }), part = (): number => E.sharesHeldBy(ash, key) / x.shares, was = part();
    expect(E.inject(birch, 2_000_000_00)).toBeNull();
    sound(s);
    const then = part();
    expect(then).toBeLessThan(was);
    s.capital!.pool.cash += 50_000_000_00; s.capital!.pool.contributed += 50_000_000_00; s.capital!.pool.weekLeft = 50_000_000_00;
    expect(E.followOn(birch, 10_000 * SHARE)).toBeNull();
    sound(s);
    expect(part()).toBeLessThan(then);
  });
  it('new shares from a third company\'s takeover cannot lift anybody over half: who passes half of the target brings in more of it than any other holder', () => {
    const { s, ash, cedar, key } = stage({ ash: 0.49, cedar: 0.48, birch: 0 }), y = E.listingOf(cedar)!, p = E.portfolioOf(ash);
    // Ash has just under half of both companies. (`takeoverRefusal` still refuses an exchange that would do it: test V5.)
    const n = Math.floor(0.4999 * y.shares);
    Object.assign(y, { public: true, held: { founder: y.shares - n, pool: 0, personal: n } });
    p.shares[E.keyOf(cedar)] = { n, cost: 0 };
    sound(s);
    expect(E.buyShares(cedar, key, 25_000 * SHARE, yes)).toBeNull();
    sound(s);
    expect(E.sharesHeldBy(ash, E.keyOf(cedar))).toBeGreaterThan(n);
    expect(E.sharesHeldBy(ash, E.keyOf(cedar)) / y.shares).toBeLessThanOrEqual(0.5);
  });
  it('the successor of a computer-run company that fails starts with investors alone', () => {
    const { s, ash } = stage(), c = E.computersOf(s).find((r) => E.shareTradeQuote(ash, E.keyOf(r), 1000, 'buy').error === null)!, old = E.keyOf(c);
    expect(E.buyShares(ash, old, 1000)).toBeNull();
    E.windUpRival(s, c, s.tick);
    sound(s);
    expect([E.sharesHeldBy(ash, old), E.sharesHeldBy(ash, E.keyOf(c))]).toEqual([0, 0]);
    expect(E.listingOf(s, E.keyOf(c))!.held).toMatchObject({ founder: 0, personal: 0 });
  });
});

describe('two buyers in one week', () => {
  it('the first past half takes the company, and the second is paid out or exchanged and refused', () => {
    for (const first of ['ash', 'cedar'] as const) for (const open of [false, true]) {
      const t = stage({ ash: 0.455, cedar: 0.455, birch: 0.01 }), { s, key } = t, a = t[first], b = first === 'ash' ? t.cedar : t.ash, n = 46_000 * SHARE, tick = s.tick;
      if (open) E.listingOf(a)!.public = true;
      // Either order alone would pass half.
      expect([a, b].map((c) => E.shareTradeQuote(c, key, open && c === a ? 47_000 * SHARE : n, 'buy')).map((q) => [q.takeover, q.error])).toEqual([[true, null], [true, null]]);
      const cash = b.personal.cash, theirs = E.sharesHeldBy(b, key);
      expect(E.buyShares(a, key, n, yes)).toBeNull();
      sound(s);
      refused(s, () => E.buyShares(b, key, n, yes), /not public/);
      expect(s.tick).toBe(tick);
      const [d, ...more] = s.capital!.takeovers!;
      expect([d.buyer, more]).toEqual([E.keyOf(a), []]);
      expect(E.sharesHeldBy(b, key)).toBe(0);
      if (open) expect(E.sharesHeldBy(b, E.keyOf(a))).toBe(d.newShares.personal); else expect(b.personal.cash - cash).toBe(paidFor(d.price, theirs));
      E.advance(s, 2);
      sound(s);
    }
  });
});

describe('the same orders', () => {
  it('give the same world to the byte, also through a save', () => {
    const run = (reload: boolean): string => {
      let { s } = stage({ gov: 0.03 });
      const act = (i: number, n: number): void => { const [a, b, c] = E.humansOf(s); void E.buyShares(i ? c : a, E.keyOf(b), n, yes); sound(s); };
      act(1, 20_000 * SHARE); act(0, 12_345_678); E.advance(s, 1);
      if (reload) s = E.importSave(E.exportSave(s)) as GameState;
      act(0, 30_000 * SHARE); E.advance(s, 6); sound(s);
      expect(s.capital!.takeovers).toHaveLength(1);
      return packed(s);
    };
    const one = run(false);
    expect(run(false) === one).toBe(true);
    expect(run(true) === one).toBe(true);
  }, 60_000);
});
