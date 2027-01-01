/**
 * What does a takeover cost a private company, which has to buy everyone out for cash, against a public one, which pays in shares?
 * Usage: node scripts/buyout-study.ts   A report only: it changes no rule (plan, section 18.6).
 *
 * The manager bot grows a target for four years, and buyers for two to ten, in realms of the same seed. The target then joins the
 * buyer's realm as another player's company. The buyer's founder holds half of it, outsiders 10%, 30% or 49%, its founder the rest. One
 * more share sets off the takeover. No time passes, so the figures are those of the deal itself.
 */
import { F, GRADE_NAMES, SHARE } from '../src/data/finance.ts';
import { K } from '../src/data/constants.ts';
import { isStore } from '../src/data/retail.ts';
import { runBot, strategies } from '../src/engine/bots.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const YEAR = K.ticksPerYear, SEEDS = [1, 2, 3], AGES = [2, 3, 4, 6, 8, 10], OUTSIDE = [0.1, 0.3, 0.49], TARGET_AGE = 4;
const grow = (seed: number, years: number, kind: 'buyer' | 'target'): GameState => runBot(kind, strategies.manager(false, (id) => (kind === 'target' ? id.startsWith('F') : !isStore(id))), years * YEAR, { seed }).state;

/** The target as another player's public company in the buyer's realm, at the same season, with its own books. */
function meet(buyer: GameState, from: GameState, outside: number): { s: GameState; c: GameState; key: string } {
  const s = E.cloneWorld(buyer), t = E.cloneWorld(from), on = s.tick - t.tick, joined = E.joinWorld(s, { name: 'Target Co' });
  if (typeof joined === 'string') throw new Error(joined);
  const c = E.companyById(s, joined.companyId)!;
  if (t.ledger.land || t.ledger.bonds || t.ledger.bondsHeld || t.haul?.lanes.some((d) => d.owner === E.keyOf(t))) throw new Error('the target must rent its land, and have no lanes or bonds');
  Object.assign(c, { ledger: t.ledger, cf: t.cf, facilities: t.facilities, nextFacilityId: t.nextFacilityId, inv: t.inv, invAt: t.invAt, policy: t.policy, tax: t.tax, taxLoan: t.taxLoan, wip: t.wip, brand: t.brand, credit: t.credit, history: t.history.map((h) => ({ ...h, tick: h.tick + on })) });
  const x = E.listingOf(s, E.keyOf(c))!, half = Math.floor(x.shares / 2), others = Math.floor(outside * x.shares), pool = others + 1;
  Object.assign(x, { public: true, held: { founder: x.shares - half - pool, pool, personal: half }, poolCost: 0 });
  E.portfolioOf(s).shares[E.keyOf(c)] = { n: half, cost: 0 };
  s.personal.cash += 1_000_00; // for the share that is still missing
  E.reprice(c, x);
  E.assertCapitalConserved(s);
  return { s, c, key: E.keyOf(c) };
}
interface Deal { bill: number; debt: number; grade: string; was: string; short: number }
/** Makes the deal. `gift`: company cash added first, which leaves it where a smaller bill would. */
function deal(buyer: GameState, target: GameState, outside: number, open: boolean, gift = 0): Deal {
  const { s, c, key } = meet(buyer, target, outside), was = GRADE_NAMES[s.credit!.grade];
  E.listingOf(s)!.public = open;
  if (gift) E.post(s.ledger, { cash: gift, paidIn: -gift }, s.cf, 'financing');
  const gap = E.buyoutGap(s, s, c, 1);
  if (gap) return { bill: gap.cost, debt: NaN, grade: '-', was, short: gap.short };
  const wrong = E.buyShares(s, key, 1, { confirmTakeover: true, ...E.wholeLine(s) });
  if (wrong) throw new Error(wrong);
  E.assertCapitalConserved(s);
  const d = s.capital!.takeovers!.at(-1)!;
  return { bill: d.toFounder + (d.toOthers ?? 0), debt: d.credit + d.loan, grade: GRADE_NAMES[d.gradeAfter], was, short: 0 };
}

const k = (c: number): string => (Number.isFinite(c) ? `${Math.round(c / 1000_00)}k` : 'cannot').padStart(8), pct = (x: number): string => `${Math.round(x * 100)}%`.padStart(6);
console.log('Cash cost, new debt and rating after the deal. A: public buyer. B: private buyer, 15% to everyone. B*: the same with the premium for the founder alone.');
const need: number[] = [];
for (const seed of SEEDS) {
  const target = grow(seed, TARGET_AGE, 'target'), worth = E.fairValue(target);
  console.log(`\nseed ${seed}: target worth ${k(worth).trim()}`);
  console.log('buyer yr   worth  x target    cash  can pay | outside |  A: cost    debt rating |  B: cost    debt rating | B*: cost    debt rating');
  for (const age of AGES) {
    const buyer = grow(seed, age, 'buyer'), fair = E.fairValue(buyer), funds = E.buyoutFunds(buyer);
    for (const outside of OUTSIDE) {
      const a = deal(buyer, target, outside, true), b = deal(buyer, target, outside, false);
      // What everybody but the founder got on top of the price.
      const { s, c } = meet(buyer, target, outside), others = Math.round((E.takeoverPrice(s, E.keyOf(c)) * outside * E.listingOf(c)!.shares) / SHARE), extra = Math.round(others * F.controlPremium);
      const star = b.bill - extra, short = star > funds, bs = short ? { debt: NaN, grade: '-' } : deal(buyer, target, outside, false, extra);
      console.log(`${String(age).padStart(5)}   ${k(fair)}  ${(fair / worth).toFixed(2).padStart(7)} ${k(buyer.ledger.cash)} ${k(funds)} | ${pct(outside)}  | ${k(a.bill)}${k(a.debt)} ${`${a.was}>${a.grade}`.padStart(8)}|${k(b.bill)}${k(b.debt)} ${b.grade.padStart(5)}   |${k(star)}${k(bs.debt)} ${bs.grade.padStart(5)}`);
      // How large a buyer of this make-up has to be: what it can pay grows with its size.
      if (outside === 0.49) need.push((b.bill / funds) * (fair / worth));
    }
  }
}
need.sort((x, y) => x - y);
console.log(`\nA buyer with this mix of cash, buildings and debt can pay from ${need[0].toFixed(2)} to ${need.at(-1)!.toFixed(2)} times the target's worth on (median ${need[Math.floor(need.length / 2)].toFixed(2)}).`);
