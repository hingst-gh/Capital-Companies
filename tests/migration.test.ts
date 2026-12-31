import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { LAND } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const rich = (seed = 1, rivals = false, cities?: number): GameState => E.newGame(seed, { personalCash: 90_000_000_00, injection: 80_000_000_00, rivals, cities });
const total = (p: readonly number[]): number => p.reduce((a, b) => a + b, 0);
const realm = (s: GameState): number => total(s.cities!.map((c) => total(c.people)));
/** Takes the jobs with other employers away from a city, so that far more of its people are out of work. */
function slump(s: GameState, city: number): void {
  s.otherJobs ??= s.cities!.map((c) => c.people.map((p) => Math.floor(p * K.otherEmployersShare)) as [number, number, number]);
  s.otherJobs[city] = [0, 0, 0];
}
/** Takes this share of a city's people's jobs away and returns what it took, by tier. */
function layOff(s: GameState, city: number, share: number): number[] {
  s.otherJobs ??= s.cities!.map((c) => c.people.map((p) => Math.floor(p * K.otherEmployersShare)) as [number, number, number]);
  const cut = s.cities![city].people.map((p, k) => Math.min(s.otherJobs![city][k], Math.floor(p * share)));
  s.otherJobs[city] = s.otherJobs[city].map((x, k) => x - cut[k]) as [number, number, number];
  return cut;
}
describe('moving between cities', () => {
  it('does nothing while no city is much worse off than the rest', () => {
    const s = rich(1, false, 6), before = s.cities!.map((c) => [...c.people]);
    E.advance(s, 20);
    expect(s.cities!.map((c) => c.people)).toEqual(before);
    expect(s.cities!.every((c) => !c.moved)).toBe(true);
  });
  it('takes people from a city out of work to the others, to the person, within the limits', () => {
    const s = rich(1, false, 6);
    slump(s, 1);
    E.advance(s, 1);
    let gone = 0;
    for (let i = 0; i < 100; i++) {
      const was = s.cities!.map((c) => total(c.people)), all = realm(s), base = total(s.popBase!.map(total));
      const moved = E.migrationStep(s);
      E.refreshEconomy(s, false);
      const now = s.cities!.map((c) => total(c.people));
      expect(realm(s)).toBe(all);
      expect(total(s.popBase!.map(total))).toBeCloseTo(base, 4);
      expect(was[1] - now[1]).toBe(moved);
      expect(moved).toBeLessThanOrEqual(was[1] * LAND.moveRate);
      now.forEach((n, j) => { if (j !== 1) { expect(n).toBeGreaterThanOrEqual(was[j]); expect(n - was[j]).toBeLessThanOrEqual(was[j] * LAND.moveInCap); } });
      for (const c of s.cities!) for (const p of c.people) { expect(Number.isInteger(p)).toBe(true); expect(p).toBeGreaterThanOrEqual(0); }
      gone += moved;
    }
    expect(gone).toBeGreaterThan(0);
    expect(s.cities![1].moved!).toBeCloseTo(-gone, 4);
    expect(total(s.cities!.map((c) => c.moved ?? 0))).toBeCloseTo(0, 6);
  });
  it('fills a small town no faster than its limit and keeps the rest at home', () => {
    const s = rich(1, false, 2);
    s.popBase = s.cities!.map((c) => [...c.people]);
    // The large city has more people leaving than the small one can take in a week.
    s.econ!.forEach((e, i) => { e.unemployed = s.cities![i].people.map((p) => Math.floor(p * (i === 0 ? 0.6 : 0.05))) as [number, number, number]; });
    s.usualIdle = [0, 0];
    const n = total(s.cities![1].people), all = realm(s);
    // A share of the people out of work beyond the realm's average, which is 55% of the way down for the small city.
    expect(LAND.moveSpeed * 0.55 * total(s.cities![0].people) * (n / all)).toBeGreaterThan(n * LAND.moveInCap + 1);
    expect(E.migrationStep(s)).toBe(Math.floor(n * LAND.moveInCap));
    expect(realm(s)).toBe(all);
  });
  it('never empties a city past its floor, and goes together with a growing realm', () => {
    const { moveRate, moveInCap, moveSpeed, moveFloor } = LAND;
    try {
      LAND.moveRate = 0.02; LAND.moveInCap = 0.05; LAND.moveSpeed = 0.2; LAND.moveFloor = 0.6;
      const s = rich(2, false, 3), open = total(s.cities![1].people);
      s.standIns = 60;
      slump(s, 1);
      for (let i = 0; i < 200; i++) { E.advance(s, 1); slump(s, 1); }
      const scale = realm(s) / total(s.popBase!.map(total));
      expect(scale).toBeGreaterThan(1.01);
      expect(s.cities![1].moved!).toBeLessThan(0);
      expect(total(s.popBase![1])).toBeGreaterThanOrEqual(open * LAND.moveFloor - 1e-6);
      expect(total(s.popBase![1])).toBeLessThan(open * 0.65);
      // Growth goes on from where people live now.
      s.cities!.forEach((c, i) => expect(Math.abs(total(c.people) - total(s.popBase![i]) * scale)).toBeLessThan(6));
      E.assertBalanced(s.ledger);
    } finally { Object.assign(LAND, { moveRate, moveInCap, moveSpeed, moveFloor }); }
  });
  it('shrinks a town slowly to what its remaining jobs support, and there it stays', () => {
    const settled = [0.05, 0.1, 0.25].map((share) => {
      const s = rich(1, false, 12);
      E.advance(s, 2);
      const open = s.cities!.map((c) => total(c.people)), all = realm(s), lost = total(layOff(s, 1, share)), gone: number[] = [];
      for (let y = 1; y <= 14; y++) { E.advance(s, 48); gone.push(open[1] - total(s.cities![1].people)); expect(realm(s)).toBe(all); }
      // Half of them leave in one to two years, and nearly all of it is over after ten.
      const end = gone[13], half = gone.findIndex((x) => x >= end / 2) + 1;
      expect(half).toBeGreaterThanOrEqual(1); expect(half).toBeLessThanOrEqual(2);
      expect(gone[0]).toBeLessThan(end * 0.5);
      expect(end - gone[9]).toBeLessThan(end * 0.02);
      // One and a half to two people a job: its own household and the government's jobs, not a landslide.
      expect(end / lost).toBeGreaterThan(1.3); expect(end / lost).toBeLessThan(2);
      return end / open[1];
    });
    expect(settled[0]).toBeLessThan(0.1); expect(settled[1]).toBeLessThan(0.2); expect(settled[2]).toBeLessThan(0.5);
  }, 60_000);
  it('brings people back when the jobs come back', () => {
    const s = rich(1, false, 12);
    E.advance(s, 2);
    const open = total(s.cities![1].people), cut = layOff(s, 1, 0.12);
    E.advance(s, 144);
    const low = total(s.cities![1].people);
    expect(low).toBeLessThan(open * 0.92);
    s.otherJobs![1] = s.otherJobs![1].map((x, k) => x + cut[k]) as [number, number, number];
    E.advance(s, 48);
    const later = total(s.cities![1].people);
    expect(later).toBeGreaterThan(low);
    E.advance(s, 432);
    expect(total(s.cities![1].people)).toBeGreaterThan(open * 0.98);
    expect(total(s.cities![1].people)).toBeLessThan(open * 1.02);
  }, 60_000);
  it('keeps a town that keeps its jobs, and lets one with companies in the realm settle too', () => {
    const run = (share: number): number[] => {
      const s = E.newGame(1, { cities: 6 }), out: number[] = [];
      E.advance(s, 48);
      if (share) layOff(s, 1, share);
      for (let y = 0; y < 8; y++) { E.advance(s, 48); out.push(total(s.cities![1].people)); }
      return out;
    };
    const kept = run(0), hit = run(0.12);
    expect(Math.min(...kept)).toBeGreaterThan(Math.max(...kept) * 0.88);
    expect(hit[2]).toBeLessThan(kept[2] * 0.97);
    // It slows down year by year instead of feeding on itself.
    expect(hit[6] - hit[7]).toBeLessThan((kept[0] - hit[0]) * 0.8);
    expect(hit[7]).toBeGreaterThan(kept[7] * 0.7);
  }, 120_000);
});
