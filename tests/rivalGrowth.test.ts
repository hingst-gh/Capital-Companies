/** How computer-run companies grow and shrink: no store opened and closed by turns, no maker for a buyer that is not there, and growth as far as the cash goes. */
import { describe, expect, it } from 'vitest';
import { tunedRecipes } from '../src/data/balance.ts';
import { K } from '../src/data/constants.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { Facility, GameState } from '../src/engine/index.ts';
import { weeklyCosts } from '../src/engine/credit.ts';

const open = E.newWorld(1);
E.advance(open, K.ticksPerMonth * 3 - 1);
/** A computer-run company with one block of a product, `n` buildings as busy as `util`, in the week its size is reviewed. */
function lone(id: ProductId, n: number, util: number): { s: GameState; c: GameState; f: Facility } {
  const s = structuredClone(E.packState(open));
  E.linkRealm(s);
  const c = E.computersOf(s).find((x) => x.facilities.some((f) => f.recipe === id))!, f = c.facilities.find((x) => x.recipe === id)!;
  const each = f.book / E.countOf(f), worn = f.accumDep / E.countOf(f), book = Math.round(each * n), dep = Math.round(worn * n);
  // What leaves the books leaves the owners' money too.
  c.ledger.ppe += book - f.book; c.ledger.accumDep -= dep - f.accumDep; c.ledger.paidIn -= book - f.book - (dep - f.accumDep);
  Object.assign(f, { count: n, book, accumDep: dep, lastUtil: util });
  c.facilities = [f];
  E.assertBalanced(c.ledger);
  return { s, c, f };
}
const review = (c: GameState): void => { E.rivalStep(c); E.assertBalanced(c.ledger); };

describe('computer-run companies close a building', () => {
  it('only when the custom they have would not fill the rest and have it built again', () => {
    const kept = lone('T12', 2, 0.55), shut = lone('T12', 2, 0.45);
    review(kept.c); review(shut.c);
    expect(kept.f.count).toBe(2);
    expect(shut.f.count).toBe(1);
  });
  it('as many as leave the block under the growing line', () => {
    for (const n of [2, 3, 5, 9, 10, 11, 20, 60]) for (const util of [0.3, 0.6, 0.89]) {
      const { c, f } = lone('T12', n, util);
      review(c);
      expect(f.count, `${n} at ${util}`).toBeGreaterThan(0);
      if (f.count !== n) expect((util * n) / f.count!, `${n} at ${util}`).toBeLessThanOrEqual(K.aiGrowAbove);
    }
  });
});

describe('computer-run stores', () => {
  const farm = (s: GameState, id: ProductId): Facility[] => E.computersOf(s).flatMap((c) => c.facilities.filter((f) => f.recipe === id && f.city === 2));
  it('close one of two half-empty stores, and do not open it again when the one left is full', () => {
    const s = E.newWorld(1);
    E.advance(s, K.ticksPerYear);
    const f = farm(s, 'C5')[0], sizes: number[] = [];
    expect(f.count).toBe(1); expect(f.lastUtil).toBeGreaterThan(K.aiGrowAbove);
    f.count = 2; // one that its custom is not enough for
    for (let t = 0; t < 6 * K.ticksPerMonth; t++) { E.advanceTick(s); sizes.push(f.count!); }
    expect(sizes[0]).toBe(2);
    expect(new Set(sizes.slice(2 * K.ticksPerMonth))).toEqual(new Set([1]));
  });
  it('settle in a small city at a size that is busy, and stay there', () => {
    const s = E.newWorld(1);
    E.advance(s, K.ticksPerYear);
    const sizes = (): number[] => [...farm(s, 'C5'), ...farm(s, 'C4')].map((f) => f.count!), was = sizes();
    for (let t = 0; t < K.ticksPerYear; t++) { E.advanceTick(s); expect(sizes(), `week ${s.tick}`).toEqual(was); }
    for (const f of [...farm(s, 'C5'), ...farm(s, 'C4')]) expect(f.lastUtil).toBeGreaterThan(K.aiShrinkBelow);
  });
  it('are resized in a store\'s preview as they will be: what it expects to sell stays the same once they have settled', () => {
    const { s, f } = lone('C5', 1, 1), city = f.city ?? 0, open1 = tunedRecipes().C5.capacityMilli, seen = (): number => E.storeOutlook({ ...s }, 'C5', city, open1, 1, 60).sold;
    const settled = seen();
    // One store too many today is gone by the time ours is known.
    f.count = 2;
    expect(seen()).toBeCloseTo(settled, 1);
  });
});

describe('computer-run companies open a building', () => {
  it('in a small block only when the market would keep the new total busy', () => {
    const grown = (wanted: number): number => {
      const { s, c, f } = lone('T12', 2, 1), city = f.city ?? 0;
      c.realmSites = { ...c.realmSites, T12: s.cities!.map(() => 0) };
      c.realmSites.T12![city] = 2 * tunedRecipes().T12.capacityMilli;
      s.econ![city].demand.T12 = wanted * tunedRecipes().T12.capacityMilli;
      review(c);
      return f.count!;
    };
    expect(grown(3 * K.aiShrinkBelow - 0.05)).toBe(2);
    expect(grown(3 * K.aiShrinkBelow + 0.05)).toBe(3);
  });
  it('as many as their cash pays for when it does not pay for a whole step', () => {
    const { s, c, f } = lone('R2', 200, 1), whole = Math.round(200 * K.aiGrowStep), each = E.blockCost('R2', 1, 1);
    const withCash = (cash: number): number => {
      const w = structuredClone(E.packState(s)); E.linkRealm(w);
      const r = E.companyById(w, c.id)!;
      r.ledger.paidIn -= cash - r.ledger.cash; r.ledger.cash = cash;
      const keep = K.aiGrowKeepWeeks * weeklyCosts(r);
      review(r);
      const added = r.facilities.reduce((a, x) => a + x.count!, 0) - 200;
      if (added > 0 && added < whole) expect(r.ledger.cash).toBeGreaterThanOrEqual(keep);
      return added;
    };
    const keep = Math.ceil(K.aiGrowKeepWeeks * weeklyCosts(c));
    expect(withCash(Math.ceil((each * whole) / K.aiGrowCashShare) + keep)).toBe(whole);
    const part = withCash(Math.ceil(Math.max((each * 5.5) / K.aiGrowCashShare, keep + each * 5.5)));
    expect(part).toBe(5);
    expect(withCash(Math.floor(keep))).toBe(0);
    expect(f.count).toBe(200);
  });
});

describe('farm chemicals', () => {
  it('are needed by the realm as far as its farms spread them, and have no buyer outside it', () => {
    const s = E.newWorld(1);
    let needed = 0, spread = 0;
    for (let t = 0; t < K.ticksPerYear; t++) {
      E.advanceTick(s);
      expect(s.realmNeeds!.M9, `week ${s.tick}`).toBeGreaterThan(0);
      expect(E.outsideBuys(s, 'M9')).toBe(false);
      needed += s.realmNeeds!.M9!;
      for (const c of E.computersOf(s)) spread += (c.flows.M9?.bought ?? 0) + (c.flows.M9?.imported ?? 0);
    }
    expect(spread / needed).toBeGreaterThan(0.6);
    expect(spread / needed).toBeLessThan(1.1);
    const sites = E.computersOf(s).flatMap((c) => c.facilities).filter((f) => f.recipe === 'M9').reduce((a, f) => a + f.count!, 0);
    expect(sites * tunedRecipes().M9.capacityMilli).toBeLessThan(2 * s.realmNeeds!.M9!);
  });
  it('count with the chemicals a crop takes, and stop at the weekly cap', () => {
    const s = E.newWorld(1), c = E.computersOf(s).find((x) => x.facilities.some((f) => E.isCrop(f.recipe)))!, f = c.facilities.find((x) => E.isCrop(x.recipe))!;
    E.advance(s, 4);
    c.facilities = [f];
    const use = (): number => E.weeklyUse(c, s.tick + 1).get('M9') ?? 0, soil = use();
    expect(soil).toBeGreaterThan(0);
    expect(E.weeklyNeeds(c, s.tick + 1).has('M9')).toBe(false);
    f.useOptional = true;
    expect(use()).toBe(soil + E.weeklyNeeds(c, s.tick + 1).get('M9')!);
    f.useOptional = false; f.chemCap = 0;
    expect(use()).toBe(0);
  });
});
