/**
 * A realm in which everything that writes down a company happens within a few years: the player trades shares and bonds, runs a lane
 * and a terminal, trades land, holds bonds as a company, sees a company fail, takes another one over, goes public, sells the company to a bidder and then fails with the next one.
 * For `scripts/parity.ts`. It uses only functions the engine has had for long, so that it also runs on an older branch.
 */
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

type Credit = Parameters<typeof E.payTaxes>[1];
/** Leave to use the whole credit line, as the last argument of a purchase. An older branch uses the line without being asked, and gets none. */
const onCredit = (c: GameState): [] | [Credit] => ('wholeLine' in E ? [E.wholeLine(c)] : []);

/** Plays it. `at` is called after every week. What happened is counted in `done`. */
export function busyRealm(weeks = 180, at: (s: GameState, week: number) => void = () => {}): { s: GameState; done: Record<string, number> } {
  const s = E.newGame(2, { personalCash: 900_000_000_00, injection: 60_000_000_00, spans: 1000, stockBySales: true }), done: Record<string, number> = {};
  const act = (name: string, f: () => string | null): void => { if (f() === null) done[name] = (done[name] ?? 0) + 1; };
  const others = (): GameState[] => E.companiesOf(s).filter((c) => c.ai);
  s.founder!.clearances = ['ipo'];
  E.build(s, 'F18', undefined, ...onCredit(s));
  E.build(s, 'M28', 0, ...onCredit(s));
  const bid = F.aiTakeovers;
  let doomed: GameState | undefined, target: string | undefined;
  // Stands for another player's company from then on, so that it can be taken over. An older branch marked that in `ai`.
  const asPlayers = (c: GameState): void => { c.kind = 'human'; Object.assign(c.ai!, { player: true }); };
  try {
    for (let t = 1; t <= weeks; t++) {
      E.advanceTick(s);
      if (s.ledger.taxesDuePriorYear < 0) E.payTaxes(s, ...onCredit(s));
      if (t < 125) E.post(s.ledger, { cash: 600_000_00, revenue: -600_000_00 }, s.cf, 'operating'); // steady custom from outside
      if (t === 20) act('terminal', () => E.openTerminal(s, 'airport', 0, ...onCredit(s)));
      if (t >= 20 && !done.lane) for (const b of [1, 2]) act('lane', () => E.openLane(s, 'air', 0, b, ...onCredit(s)));
      if (t % 24 === 2) act('bond', () => E.issueBond(s, { face: 300_000_00, termTicks: 240, couponBp: E.floorBpOf(s, 240) + 25, mode: 'partial' }));
      if (t === 40) act('call', () => E.callBond(s, E.bondsOf(s)[0]?.id ?? 0, ...onCredit(s)));
      if (t % 4 === 3) for (const v of E.shareBoard(s).filter((x) => x.key !== E.keyOf(s)).slice(0, 4)) act('shares', () => E.buyShares(s, v.key, Math.min(v.roomToBuy, 20_000)));
      if (t % 12 === 7) for (const h of E.portfolioView(s).shares.slice(0, 2)) act('sell', () => E.sellShares(s, h.key, Math.ceil(h.mine / 3)));
      for (const b of E.bondBoard(s).filter((x) => x.issuer !== E.keyOf(s) && x.mine === 0).slice(-3)) act('buyBond', () => E.buyBond(s, b.id, 100_000_00));
      // One company the player holds a bond and shares of loses everything it has, and more.
      if (!doomed && t >= 30) {
        const b = E.bondBoard(s).find((x) => x.mine > 0 && x.issuer !== E.keyOf(s));
        doomed = others().find((c) => E.keyOf(c) === b?.issuer);
        if (doomed) {
          const l = doomed.ledger, gone = l.cash, more = Math.round(E.siteWorth(doomed) * 3) + l.revolver, key = E.keyOf(doomed);
          act('doomed', () => E.buyShares(s, key, 5_000));
          E.post(l, { disposal: gone + more, cash: -gone, revolver: -more }, doomed.cf, 'operating');
        }
      }
      // Land is sold to another company, which sells it on again, and one more piece stays for sale. Bonds go to the company's own cash.
      if (t === 10) for (const units of [20, 30]) act('plot', () => E.buyPlot(s, 0, 'outskirts', units, undefined, ...onCredit(s)));
      if (t === 12) {
        const c = others()[1], [a, b] = s.plots!;
        act('ask', () => E.askForPlot(s, a.id, 40_000_00));
        act('soldLand', () => E.buyFromCompany(c, s, a.id, ...onCredit(c)));
        const p = c.plots!.at(-1)!;
        act('ask', () => E.askForPlot(c, p.id, 45_000_00));
        act('boughtLand', () => E.buyFromCompany(s, c, p.id, ...onCredit(s)));
        act('ask', () => E.askForPlot(s, b.id, 90_000_00));
      }
      if (t === 48) {
        const c = others().find((x) => x !== doomed && E.keyOf(x) !== target)!;
        asPlayers(c);
        c.credit!.grade = 3;
        act('order', () => E.setBondOrder(s, { minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 10_000_000_00, maxTerm: 240, limit: 2_000_000_00, perIssuer: 2_000_000_00 }));
        act('offered', () => E.issueBond(c, { face: 400_000_00, termTicks: 240, couponBp: E.floorBpOf(c, 240) + 25, mode: 'partial' }));
      }
      if (Object.keys(s.bondsOwned ?? {}).length) done.held = Object.keys(s.bondsOwned!).length;
      // The smallest of the rest is bought up, a tenth a week, until the player's company takes it over.
      if (t >= 50 && !done.takeover) {
        target ??= E.keyOf(others().filter((c) => c !== doomed).sort((a, b) => E.fairValue(a) - E.fairValue(b))[0]);
        asPlayers(others().find((c) => E.keyOf(c) === target)!);
        const n = E.shareView(s, target)?.roomToBuy ?? 0, had = s.capital!.takeovers?.length ?? 0;
        act('stake', () => E.buyShares(s, target!, n, { confirmTakeover: true, ...onCredit(s)[0] }));
        if ((s.capital!.takeovers?.length ?? 0) > had) done.takeover = 1;
      }
      if (t === 97) act('dividend', () => E.payDividend(s, Math.max(0, s.ledger.cash - 5_000_000_00))); // investors could not pay for a tenth of a larger company
      if (t >= 100 && !E.isPublic(s) && !done.sold) act('ipo', () => E.goPublic(s, { newShares: E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew, founderShares: 0 }));
      if (E.isPublic(s) && t > 125) {
        F.aiTakeovers = true;
        const x = E.listingOf(s)!, rich = others().sort((a, b) => b.ledger.cash - a.ledger.cash)[0];
        act('own', () => E.sellFounderShares(s, Math.min(Math.floor(x.shares / 10), E.founderSaleQuote(s, 1).most)));
        act('sold', () => E.sellToBidder(s, E.keyOf(rich)));
        F.aiTakeovers = bid;
        if (done.sold) E.build(s, 'F18', undefined, ...onCredit(s));
      }
      if (t === weeks - 20) act('failed', () => { E.windUpPlayer(s); return null; });
      at(s, t);
    }
  } finally { F.aiTakeovers = bid; }
  return { s, done };
}
