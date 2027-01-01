/** A small world for the tests of freezing: two players whose companies lend to each other and own parts of each other, among computer-run ones. */
import { expect } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

export const byName = (w: GameState, name: string): GameState => E.humansOf(w).find((c) => E.nameOf(c) === name)!;
export const copy = (w: GameState): GameState => { const s = JSON.parse(JSON.stringify(E.packState(w))) as GameState; E.linkRealm(s); return s; };
export const packed = (w: GameState): string => JSON.stringify(E.packState(w));
const give = (c: GameState, cash: number): void => E.post(c.ledger, { cash, paidIn: -cash }, c.cf, 'financing');
const ok = (r: string | null): void => expect(r).toBeNull();
/** A week, checked. */
export function week(w: GameState, n = 1): void { for (let i = 0; i < n; i++) { E.advanceTick(w); E.assertSound(w); } }
/** Hands a part of a bond from the investors to a founder or a company, at par. */
export function lend(w: GameState, bond: number, to: GameState, face: number, as: 'founder' | 'company'): void {
  const b = w.capital!.bonds.find((x) => x.id === bond)!;
  b.held.pool -= face; b.poolCost -= face; w.capital!.pool.cash += face;
  if (as === 'founder') {
    const p = E.portfolioOf(to);
    to.personal.cash -= face; p.bought += face; b.held.personal += face; p.bonds[bond] = { face, cost: face };
  } else {
    E.post(to.ledger, { bondsHeld: face, cash: -face }, to.cf, 'investing');
    (b.held.companies ??= {})[E.keyOf(to)] = face; (to.bondsOwned ??= {})[bond] = { face, cost: face };
  }
}
/**
 * Ann (the world's first company) has two years of books, is listed, and has a bond, a takeover loan, a tax loan and a drawn credit line, an
 * airfield and a lane. Ben has a company with a bond. Ben's founder and company hold Ann's bond, and both founders hold shares of the other
 * and of a computer-run company.
 */
export function pair(): GameState {
  const s = E.newGame(2, { personalCash: 900_000_000_00, injection: 12_000_000_00, spans: 1000 });
  s.name = 'Ann';
  E.joinWorld(s, { name: 'Ben' });
  const ben = byName(s, 'Ben');
  ben.personal.cash += 50_000_000_00; give(ben, 12_000_000_00);
  for (const c of [s, ben]) { c.founder!.clearances = ['ipo']; c.founder!.skills = { ...s.founder!.skills }; ok(E.build(c, 'F18', 0)); ok(E.build(c, 'M28', 0)); }
  for (let t = 1; t <= 110; t++) {
    E.advanceTick(s);
    for (const c of [s, ben]) { if (c.ledger.taxesDuePriorYear < 0) E.payTaxes(c); E.post(c.ledger, { cash: 120_000_00, revenue: -120_000_00 }, c.cf, 'operating'); }
    if (t === 10) { ok(E.openTerminal(s, 'airport', 0)); ok(E.openTerminal(s, 'airport', 1)); }
    if (t === 30) ok(E.openLane(s, 'air', 0, 1));
  }
  for (const c of [s, ben]) {
    c.credit = { ...c.credit!, grade: 3, provisional: false };
    ok(E.issueBond(c, { face: 600_000_00, termTicks: 240, couponBp: E.floorBpOf(c, 240) + 50, mode: 'partial' }));
  }
  E.advanceTick(s);
  for (const c of [s, ben]) ok(E.goPublic(c, { newShares: E.ipoPreview(c, { newShares: 0, founderShares: 0 }).leastNew + 20_000 * 1000, founderShares: 0 }));
  const mine = s.capital!.bonds.find((b) => b.issuer === E.keyOf(s))!.id, his = s.capital!.bonds.find((b) => b.issuer === E.keyOf(ben))!.id;
  lend(s, mine, ben, 100_000_00, 'founder'); lend(s, mine, ben, 150_000_00, 'company'); lend(s, his, s, 100_000_00, 'founder');
  const other = E.shareBoard(s).find((v) => E.companyById(s, v.key)!.ai && v.roomToBuy > 2000)!;
  for (const c of [s, ben]) ok(E.buyShares(c, other.key, 2000));
  ok(E.buyShares(s, E.keyOf(ben), 5_000_000)); ok(E.buyShares(ben, E.keyOf(s), 5_000_000));
  E.post(s.ledger, { cash: 200_000_00, acquisitionLoan: -200_000_00 }, s.cf, 'financing');
  s.takeoverLoan = { ticksLeft: 200, rate: 0.082 };
  E.post(s.ledger, { cash: 90_000_00, taxLoan: -90_000_00 }, s.cf, 'financing');
  s.taxLoan = { ticksLeft: 30, rate: 0.075 };
  ok(E.borrow(s, 300_000_00));
  E.advanceTick(s);
  E.assertSound(s);
  return s;
}
