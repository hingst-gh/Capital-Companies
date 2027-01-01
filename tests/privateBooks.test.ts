/** What trading, lending and takeovers tell others about a private company: nothing from its books (docs/plans/capital-markets.md, section 18.9). */
import { describe, expect, it } from 'vitest';
import { F, SHARE } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { threePeople } from './manyPeople.ts';

/** Ash and Cedar own private companies, Birch a public one. Ash's has a bond that investors hold and, unless `offer` is false, another on offer. */
function stage(): { s: GameState; ash: GameState; birch: GameState; cedar: GameState; bond: number } {
  const s = threePeople(), [ash, birch, cedar] = E.humansOf(s), x = E.listingOf(birch)!;
  for (const c of [ash, birch, cedar]) { c.personal.cash += 900_000_000_00; E.post(c.ledger, { cash: 40_000_000_00, paidIn: -40_000_000_00 }, c.cf, 'financing'); }
  const shares = 1_000_000 * SHARE, mine = Math.floor(0.48 * shares), cost = 10_000_000_00;
  Object.assign(x, { public: true, shares, held: { founder: 0.3 * shares, pool: shares - 0.3 * shares - mine, personal: mine }, poolCost: 5_000_000_00 });
  s.capital!.pool.contributed += x.poolCost;
  const p = E.portfolioOf(ash); p.shares[E.keyOf(birch)] = { n: mine, cost }; p.bought += cost;
  for (const c of [ash, birch, cedar]) E.reprice(c, E.listingOf(c)!);
  s.capital!.pool.cash += 50_000_000_00; s.capital!.pool.contributed += 50_000_000_00; s.capital!.pool.weekLeft = 50_000_000_00;
  const order = { face: 1_000_000_00, termTicks: 240, couponBp: E.floorBpOf(ash, 240) + 25, mode: 'partial' as const };
  expect(E.issueBond(ash, order)).toBeNull();
  E.advanceTick(s);
  const bond = s.capital!.bonds.find((b) => b.issuer === E.keyOf(ash))!.id;
  E.assertSound(s);
  return { s, ash, birch, cedar, bond };
}
/** Other books for the same company: more cash, more debt, other buildings' worth. Its rating stays. */
function otherBooks(c: GameState): void {
  E.post(c.ledger, { cash: 7_777_777_77, revolver: -1_234_567_89, paidIn: -(7_777_777_77 - 1_234_567_89) }, c.cf, 'financing');
  E.reprice(c, E.listingOf(c)!);
}
const keysOf = (x: object): string[] => Object.keys(x).sort();
const asked = (c: GameState, name: string, args: Record<string, unknown>): object => runPreview(PREVIEWS[name], E.cloneWorld(c), args) as object;

describe('the list of shares', () => {
  it('has public companies only, in the engine and as the server sends it', () => {
    const { s, ash, birch, cedar } = stage(), open = E.companiesOf(s).filter((c) => E.isPublic(c)).map(E.keyOf).sort();
    expect(open).toContain(E.keyOf(birch));
    for (const c of [ash, birch, cedar]) {
      const v = playerView(c);
      expect(E.shareBoard(c).map((r) => r.key).sort()).toEqual(open);
      expect(E.brokerageView(c).companies.map((r) => r.key).sort()).toEqual(open);
      expect(v.securities.shares.map((r) => r.company!.id).sort()).toEqual(open);
      expect(v.me.founder.investing.companies.map((r) => r.key).sort()).toEqual(open);
    }
  });
  it('gives no price, worth or room for a private company that somebody asks about by its id', () => {
    const { ash, cedar } = stage(), key = E.keyOf(ash);
    expect([E.shareView(cedar, key), E.shareQuote(cedar, key, 1), E.sharesForMoney(cedar, key, 1_000_000_00, 'buy')]).toEqual([null, null, 0]);
    expect(E.shareTradeQuote(cedar, key, 1000, 'buy')).toMatchObject({ error: 'The company is not public', cash: 0, average: 0, stopped: null });
    expect(E.takeoverPreview(cedar, key, 1000)).toMatchObject({ error: 'The company is not public', deal: null, bill: 0, total: 0, buildings: 0 });
    for (const side of ['buy', 'sell']) {
      expect(asked(cedar, 'shareOrder', { key, n: 1000, side })).toEqual({ refusal: 'The company is not public' });
      expect(asked(cedar, 'sharesFor', { key, cents: 1_000_000_00, side })).toEqual({ refusal: 'The company is not public' });
    }
    // Its own founder still sees what it is worth.
    expect(E.shareView(ash, key)!.fair).toBeGreaterThan(0);
  });
});

describe('bonds of a private company', () => {
  it('show the issuer, its letter grade and the terms, and nothing else', () => {
    const { ash, cedar, bond } = stage(), row = E.brokerageView(cedar).bonds.find((b) => b.id === bond)!, sent = playerView(cedar).securities.bonds.find((b) => b.id === bond)!;
    expect(keysOf(row)).toEqual(['coupon', 'gradeName', 'id', 'issuer', 'mine', 'name', 'onOffer', 'price', 'weeksLeft', 'yearsLeft', 'yield']);
    expect(keysOf(sent)).toEqual(['coupon', 'id', 'issuer', 'onOffer', 'price', 'rating', 'weeksLeft', 'yield']);
    expect(sent.issuer).toEqual({ id: E.keyOf(ash), name: E.nameOf(ash) });
    expect(sent.rating).toMatch(/^(AAA|AA|A|BBB|BB|B|CCC|D)$/);
    expect(keysOf(asked(cedar, 'bondOrder', { id: bond, face: F.bondLot, side: 'buy' }))).toEqual(['cash', 'face', 'held', 'heldAfter', 'id', 'lot', 'most', 'ownCashAfter', 'paymentWeeks', 'per100', 'perPayment', 'priceMove', 'refusal', 'side', 'tradingCost']);
  });
  it('bought by a standing order tell the buyer no more than that', () => {
    const { s, ash, cedar } = stage();
    expect(E.setBondOrder(cedar, { minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 10_000_000_00, maxTerm: 480, limit: 1_000_000_00, perIssuer: 1_000_000_00 })).toBeNull();
    s.capital!.pool.weekLeft = 0;
    // No money of investors is left, so that the order of Cedar's company gets its turn.
    const pool = s.capital!.pool; pool.contributed -= pool.cash; pool.cash = 0;
    expect(E.issueBond(ash, { face: 500_000_00, termTicks: 240, couponBp: E.floorBpOf(ash, 240) + 25, mode: 'partial' })).toBeNull();
    E.settleOffers(s, s.tick + 1);
    const held = playerView(cedar).me.funding.bondsHeld;
    expect(held).toHaveLength(1);
    expect(keysOf(held[0])).toEqual(['cost', 'couponBp', 'face', 'gradeName', 'id', 'issuer', 'quarterly', 'weeksLeft', 'worth']);
    const told = cedar.exceptions.find((e) => e.text === `Bought a bond of ${E.nameOf(ash)}`)!;
    expect(told.note).toBe(`Your standing order took $${(held[0].face / 100).toLocaleString('en-US')} at ${(held[0].couponBp / 100).toFixed(2)}% a year.`);
  });
  it('come with a line, for a private company only, on what an offer shows to others', () => {
    const { ash, birch } = stage(), args = { amount: 1_000_000_00, years: 5, coupon: 0.1, mode: 'partial' }, line = 'Your company is private. Offering a bond shows every player its credit grade and the terms of the offer, and nothing else from its books';
    expect([E.bondIssuePreview(ash, 1_000_000_00, 5, 0.1, 'partial').shows, E.bondIssuePreview(birch, 1_000_000_00, 5, 0.1, 'partial').shows]).toEqual([line, null]);
    expect([asked(ash, 'bondIssue', args), asked(birch, 'bondIssue', args)]).toMatchObject([{ shows: line }, { shows: null }]);
  });
});

describe('the books of a private company', () => {
  it('can change without a trace in what other players are sent and can ask for', () => {
    const { s, ash, birch, cedar, bond } = stage(), key = E.keyOf(birch), other = E.cloneWorld(s);
    otherBooks(E.humansOf(other)[0]);
    expect(E.humansOf(other)[0].ledger.cash).not.toBe(ash.ledger.cash);
    const seen = (w: GameState): string => JSON.stringify([1, 2].map((i) => {
      const c = E.humansOf(w)[i];
      return [playerView(c), E.brokerageView(c), E.shareOrderPreview(c, E.keyOf(E.humansOf(w)[0]), 1000, 'buy'), ...(i === 2 ? (['buy', 'sell'] as const).flatMap((side) => [asked(c, 'shareOrder', { key, n: 1000, side }), asked(c, 'bondOrder', { id: bond, face: F.bondLot, side })]) : [])];
    }));
    expect(seen(other)).toBe(seen(s));
    expect(E.keyOf(cedar)).not.toBe(E.keyOf(ash));
  });
  it('stay out of what the others are told when it buys out a public company', () => {
    const told = (change: boolean) => {
      const { s, ash, birch, cedar } = stage(), key = E.keyOf(birch);
      expect(E.buyShares(cedar, key, 10_000 * SHARE)).toBeNull();
      if (change) otherBooks(ash);
      const was = [birch, cedar].map((c) => c.exceptions.length);
      expect(E.buyShares(ash, key, 30_000 * SHARE, { confirmTakeover: true, credit: 1e12 })).toBeNull();
      expect([E.isPublic(ash), E.shareView(cedar, E.keyOf(ash))]).toEqual([false, null]);
      for (const c of [birch, cedar]) expect(JSON.stringify(playerView(c))).not.toContain('buyerPrice');
      return [birch, cedar].map((c, i) => [c.exceptions.slice(was[i]), playerView(c).securities, playerView(c).me]);
    };
    const one = told(false);
    expect(one[1][0]).toMatchObject([{ text: 'Your shares of Birch were bought' }]);
    expect(JSON.stringify(told(true))).toBe(JSON.stringify(one));
  });
});
