/** A world in which three people play at once and do with each other all that the game lets them. For `manyHumans.test.ts`. */
import * as E from '../src/engine/index.ts';
import type { ProductId } from '../src/data/recipes.ts';
import type { GameState } from '../src/engine/index.ts';

const NAMES = ['Ash', 'Birch', 'Cedar'];
/** A world with three people's companies. Each joins a week after the one before. */
export function threePeople(seed = 5, names = NAMES): GameState {
  const s = E.newWorld(seed);
  E.renameCompany(s, names[0]);
  for (const name of names.slice(1)) {
    E.advanceTick(s);
    const r = E.joinWorld(s, { name });
    if (typeof r === 'string') throw new Error(r);
  }
  return s;
}
/** Everyone is rich and has sat the securities course, so that a public company is in reach within two years. */
function enrich(s: GameState): void {
  for (const c of E.humansOf(s)) {
    c.personal.cash += 400_000_000_00;
    c.founder!.clearances = ['ipo'];
    for (const k of E.SPANS) c.founder!.skills[k] = c.founder!.run.startSkills[k] = 600;
    E.post(c.ledger, { cash: 60_000_000_00, paidIn: -60_000_000_00 }, c.cf, 'financing');
  }
}

export interface Played { s: GameState; done: Record<string, number> }
/** Plays it. `at` is called after every week and after every deal between people. Most of the time goes into weighing what to build next: `allow` leaves only some products to weigh. */
export function peopleAtPlay(weeks = 200, at: (s: GameState) => void = () => {}, seed = 5, names = NAMES, allow?: (id: ProductId) => boolean): Played {
  const s = threePeople(seed, names), done: Record<string, number> = {}, [a, b, c] = E.humansOf(s), bots = [E.strategies.manager(true, allow), E.strategies.greedy(false, allow), E.strategies.manager(false, allow)];
  const act = (name: string, f: () => string | null): void => { if (f() === null) { done[name] = (done[name] ?? 0) + 1; at(s); } };
  enrich(s);
  for (let t = 3; t <= weeks; t++) {
    const people = E.humansOf(s);
    people.forEach((p, i) => {
      bots[i](p);
      // Steady custom from outside, so that the companies make a profit in every quarter.
      if (t < 150) E.post(p.ledger, { cash: 400_000_00, revenue: -400_000_00 }, p.cf, 'operating');
      if (t % 24 === 4 + i) act('bond', () => E.issueBond(p, { face: 400_000_00, termTicks: 240, couponBp: E.floorBpOf(p, 240) + 25, mode: 'partial' }));
      // The first days: a steel mill, at once, and everything it needs before the week starts. They draw on the same stocks.
      if (t === 3) { act('build', () => E.build(p, 'M4', 0)); act('finished', () => E.finishNow(p, { kind: 'building', id: p.facilities.at(-1)!.id })); E.setMachineWant(p, p.facilities.at(-1)!.id, 3); act('sourced', () => E.sourceNow(p)); }
      // Shares of computer-run companies and everybody's bonds.
      if (t % 8 === i) for (const v of E.shareBoard(p).filter((x) => x.capRoom !== null).slice(i, i + 3)) act('shares', () => E.buyShares(p, v.key, Math.min(v.roomToBuy, 15_000 + 1_001 * i)));
      if (t % 20 === 10 + i) for (const h of E.portfolioView(p).shares.slice(0, 1)) act('sell', () => E.sellShares(p, h.key, Math.ceil(h.mine / 3)));
      if (t % 6 === i) for (const x of E.bondBoard(p).filter((y) => y.issuer !== E.keyOf(p) && y.mine === 0).slice(-3)) act('buyBond', () => E.buyBond(p, x.id, 37_000_00));
    });
    if (t === 30) act('bondOrder', () => E.setBondOrder(c, { minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 10_000_000_00, maxTerm: 240, limit: 1_000_000_00, perIssuer: 300_000_00 }));
    if (t === 110 && E.bondsOf(a)[0]) act('call', () => E.callBond(a, E.bondsOf(a)[0].id));
    // Birch sells land to Cedar, through the public list.
    if (t === 12) act('plot', () => E.buyPlot(b, 0, 'outskirts', 20));
    if (t === 14) act('ask', () => E.askForPlot(b, b.plots!.at(-1)!.id, 40_000_00));
    if (t === 15) act('soldLand', () => E.buyOffer(c, b.plots!.at(-1)!.offerId!));
    if (t === 20) for (const p of people) act('survey', () => E.surveyLand(p, 0, 'M1', 1));
    if (t === 30) for (const p of people) act('passed', () => E.reviewSurvey(p));
    if (t === 32) { const id = s.listed?.[0]?.id; if (id !== undefined) act('listed', () => E.takeListed(b, id, 'rent')); }
    // Birch goes public. Ash and Cedar buy in, and everybody gets their part of a dividend.
    if (t >= 100 && !done.ipo) act('ipo', () => E.goPublic(b, { newShares: E.ipoPreview(b, { newShares: 0, founderShares: 0 }).leastNew, founderShares: 0 }));
    // Ash's private company buys Birch's out for cash, and goes public after it: only then can others buy in. It pays out most of its cash first, as investors could not pay for a tenth of it.
    if (done.takeover && t === done.takeover + 2) act('dividend', () => E.payDividend(a, Math.max(0, a.ledger.cash - 10_000_000_00)));
    if (done.takeover && t < 180 && !E.isPublic(a)) act('ipo', () => E.goPublic(a, { newShares: E.ipoPreview(a, { newShares: 0, founderShares: 0 }).leastNew, founderShares: 0 }));
    if (done.ipo && !done.takeover && t < 180) {
      act('ownShares', () => E.sellFounderShares(b, Math.min(Math.floor(E.listingOf(b)!.shares / 12), E.founderSaleQuote(b, 1).most)));
      if (t % 3 === 0) act('cedarBuys', () => E.buyShares(c, E.keyOf(b), Math.min(50_001, E.shareView(c, E.keyOf(b))!.roomToBuy)));
      if (t % 4 === 0) act('dividend', () => E.payDividend(b, 1_234_567));
      // Ash buys on until the company is theirs.
      const had = s.capital!.takeovers?.length ?? 0;
      act('ashBuys', () => E.buyShares(a, E.keyOf(b), E.shareView(a, E.keyOf(b))!.roomToBuy, { confirmTakeover: true }));
      if ((s.capital!.takeovers?.length ?? 0) > had) done.takeover = t;
    }
    if (done.takeover && t > done.takeover && t < 185) {
      const v = E.shareView(b, E.keyOf(a));
      if (v?.public && t % 5 === 0) { act('birchBuys', () => E.buyShares(b, E.keyOf(a), Math.min(v.roomToBuy, 77_777))); act('dividend', () => E.payDividend(a, 2_345_678)); }
    }
    if (t === 170) act('buyback', () => E.buyback(a, 200_003, 0.2));
    if (t === 186) act('reset', () => E.resetCompany(a, { give: 0.1 }));
    if (t === 190) { c.account!.lastWipeTick = undefined; act('wipe', () => E.wipeAccount(c, { confirmName: E.nameOf(c) })); }
    if (t === weeks - 5) act('failed', () => { E.windUpPlayer(b); return null; });
    E.advanceTick(s);
    at(s);
  }
  return { s, done };
}
