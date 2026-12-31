import { describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { K } from '../src/data/constants.ts';
import { LAND, homeDistrict, landUnits } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const rich = (seed = 1, rivals = false, cities?: number): GameState => E.newGame(seed, { personalCash: 90_000_000_00, injection: 80_000_000_00, rivals, cities });
function sound(s: GameState): void {
  E.assertBalanced(s.ledger);
  expect(s.ledger.land).toBe(E.holdingsOf(s).reduce((a, h) => a + h.land.cost, 0));
  expect(s.ledger.cash).toBe(s.cf.operating + s.cf.investing + s.cf.financing);
  for (const v of Object.values(s.ledger)) expect(Number.isSafeInteger(v)).toBe(true);
}
const total = (p: readonly number[]): number => p.reduce((a, b) => a + b, 0);
const realm = (s: GameState): number => total(s.cities!.map((c) => total(c.people)));
/** Digs a share of a city's mineral out. */
const dig = (s: GameState, id: ProductId, city: number, share: number): void => { const o = s.cities![city].ore![id]!; E.drawDown(s, id, city, Math.round(o.size * share)); };

describe('surveys', () => {
  it('look for crops and deposits only, always on the Outskirts', () => {
    const s = rich();
    for (const id of ALL_PRODUCT_IDS) {
      if (E.canSurvey(id)) expect(homeDistrict(id)).toBe('outskirts');
      else expect(E.surveyLand(s, 0, id)).toMatch(/Only/);
    }
    expect(E.surveyLand(s, 99, 'M1')).toMatch(/No such city/);
    expect(s.surveys).toBeUndefined();
    const poor = E.newGame(1, { personalCash: 100, injection: 100, rivals: false }), rng = poor.rng;
    expect(E.surveyLand(poor, 0, 'M1')).toMatch(/Not enough/);
    expect(poor.rng).toBe(rng);
  });
  it('throw the same dice as building unsurveyed, and building on the find throws none', () => {
    for (const id of ['M1', 'F1', 'R2'] as ProductId[]) {
      const a = rich(7), b = rich(7), c = rich(7);
      expect(E.build(a, id, 1)).toBeNull();
      for (const s of [b, c]) expect(E.surveyLand(s, 1, id)).toBeNull();
      expect(b.surveys).toEqual(c.surveys);
      expect(b.rng).toBe(a.rng);
      expect(E.claimSurvey(b, 1)).toMatch(/ends in 4 wk/);
      E.advance(b, LAND.surveyWeeks - 1);
      expect(E.surveyOffers(b)).toEqual([]);
      E.advance(b, 1);
      expect(E.surveyOffers(b).length).toBe(1);
      expect(b.exceptions.some((x) => /Survey found/.test(x.text))).toBe(true);
      expect(E.claimSurvey(b, 1)).toBeNull();
      expect(b.surveys).toEqual([]);
      const find = { ...b.plots![0].find! }, rng = b.rng;
      expect(E.build(b, id, undefined, { plotId: b.plots![0].id })).toBeNull();
      expect(b.rng).toBe(rng);
      const f = b.facilities[0], g = a.facilities[0];
      expect([f.city, f.site, f.reserve0, f.reserve]).toEqual([1, g.site, g.reserve0, g.reserve]);
      expect(f.site).toBe(find.grade);
      expect(f.reserve0).toBe(find.reserve);
      expect(f.land!.owned).toBeCloseTo(landUnits(id, 1), 9);
      expect(b.plots).toEqual([]);
      sound(b);
      E.advance(b, 12);
      sound(b);
    }
  });
  it('still throw the dice as before for land nobody surveyed', () => {
    const s = rich(3), twin = { rng: s.rng } as GameState;
    const grade = 0.3 + 0.7 * E.nextRandom(twin), size = K.reserveSizeSpread[0] + (K.reserveSizeSpread[1] - K.reserveSizeSpread[0]) * E.nextRandom(twin);
    E.build(s, 'M2', 0);
    expect(s.facilities[0].site).toBe(grade);
    expect(s.facilities[0].reserve0).toBe(Math.round(E.averageReserve('M2', 1) * size));
    expect(s.rng).toBe(twin.rng);
    // A find is worth nothing to another kind of building: it rolls its own.
    E.surveyLand(s, 0, 'M1'); E.advance(s, LAND.surveyWeeks); E.claimSurvey(s, 1);
    const rng = s.rng;
    E.build(s, 'F5', undefined, { plotId: s.plots![0].id });
    expect(s.rng).not.toBe(rng);
  });
  it('are paid as an expense that lowers the year\'s tax, and show the price and the outlook first', () => {
    const s = rich(2), q = E.surveyQuote(s, 0, 'M1'), cash = s.ledger.cash, pre = s.tax.ytdPretax;
    expect(q).toMatchObject({ cost: E.surveyCost('M1'), weeks: 4, outlook: 1, left: 1, grade: [0.3, 1] });
    E.surveyLand(s, 0, 'M1');
    expect(cash - s.ledger.cash).toBe(q.cost);
    expect(s.ledger.sga).toBe(q.cost);
    expect(s.tax.ytdPretax - pre).toBe(-q.cost);
    sound(s);
    const x = s.surveys![0];
    expect(x.grade).toBeGreaterThanOrEqual(q.grade[0]); expect(x.grade).toBeLessThanOrEqual(q.grade[1]);
    expect(x.reserve!).toBeGreaterThanOrEqual(q.reserve![0]); expect(x.reserve!).toBeLessThanOrEqual(q.reserve![1]);
    expect(E.surveyQuote(s, 0, 'F1').reserve).toBeUndefined();
  });
  it('lapse when nobody claims them, can be dropped, and end with the company', () => {
    const s = rich(2);
    E.surveyLand(s, 0, 'M1');
    E.advance(s, LAND.surveyWeeks + LAND.offerWeeks - 1);
    expect(E.surveyOffers(s).length).toBe(1);
    expect(s.exceptions.some((x) => /lapses in 1 wk/.test(x.text))).toBe(true);
    E.advance(s, 1);
    expect(s.surveys).toEqual([]);
    E.surveyLand(s, 0, 'M1');
    expect(E.dropSurvey(s, 2)).toBeNull();
    expect(E.dropSurvey(s, 2)).toMatch(/No such/);
    E.surveyLand(s, 0, 'F1');
    expect(E.resetCompany(s)).toBeNull();
    expect(s.surveys).toEqual([]);
    sound(s);
  });
  it('put a claim under the use-it rule, bought or rented', () => {
    for (const tenure of ['buy', 'rent'] as const) {
      const s = rich(2);
      E.surveyLand(s, 0, 'M1'); E.advance(s, LAND.surveyWeeks);
      expect(E.claimSurvey(s, 1, tenure)).toBeNull();
      expect(s.plots![0].rented > 0).toBe(tenure === 'rent');
      E.advance(s, 1);
      if (tenure === 'buy') expect(s.ledger.propertyTax).toBeGreaterThan(0); else expect(s.ledger.rent).toBeGreaterThan(0);
      E.advance(s, LAND.idleWeeks - 2);
      expect(s.plots!.length).toBe(1);
      E.advance(s, 1);
      expect(s.plots).toEqual([]);
      expect(s.ledger.land).toBe(0);
      sound(s);
    }
  });
});

describe('ore', () => {
  it('is given to every city, the same for the same seed, and adds up to the years set for the realm', () => {
    for (const n of [3, 12]) {
      const s = rich(5, false, n), sites = E.realmSiteNeeds(s);
      expect(s.cities!.map((c) => c.ore)).toEqual(rich(5, true, n).cities!.map((c) => c.ore));
      for (const id of E.ORES) {
        const all = total(s.cities!.map((c) => c.ore![id]!.size));
        expect(all / (sites[id]! * tunedRecipes()[id].capacityMilli * K.ticksPerYear)).toBeCloseTo(LAND.oreYears, 3);
        for (const c of s.cities!) expect(c.ore![id]!.left).toBe(c.ore![id]!.size);
      }
      expect(s.cities![0].ore!.R2).toBeUndefined();
    }
  });
  it('is drawn on by the player\'s mines and by computer-run ones', () => {
    const s = rich(4);
    E.build(s, 'M1', 2);
    s.facilities[0].machineWant = E.normalMachines('M1', 1);
    E.advance(s, 20);
    const f = s.facilities[0], o = s.cities![2].ore!.M1!;
    expect(f.reserve!).toBeLessThan(f.reserve0!);
    expect(o.size - o.left).toBe(f.reserve0! - f.reserve!);
    const r = E.newGame(4);
    let made = 0;
    for (let i = 0; i < 8; i++) { E.advance(r, 1); for (const c of r.rivals!) made += c.flows.M1?.produced ?? 0; }
    expect(made).toBeGreaterThan(0);
    expect(total(r.cities!.map((c) => c.ore!.M1!.size - c.ore!.M1!.left))).toBe(made);
  });
  it('makes finds smaller and poorer as it goes, down to the floor, and mining there dearer', () => {
    let size = Infinity, grade = Infinity, look = Infinity, upkeep = 0;
    for (const gone of [0, 0.3, 0.6, 1, 2]) {
      const s = rich(6);
      dig(s, 'M1', 0, gone);
      const q = E.surveyQuote(s, 0, 'M1'), cost = E.estimate(s, 'M1', 1, 100, true, 0, 0).maintenance;
      E.surveyLand(s, 0, 'M1');
      const x = s.surveys![0];
      if (gone <= 1) {
        expect(x.reserve!).toBeLessThan(size); expect(x.grade).toBeLessThan(grade); expect(q.outlook).toBeLessThan(look); expect(cost).toBeGreaterThan(upkeep);
      } else expect([x.reserve, x.grade, q.outlook]).toEqual([size, grade, look]);
      size = x.reserve!; grade = x.grade; look = q.outlook; upkeep = cost;
      expect(q.outlook).toBeGreaterThanOrEqual(LAND.oreFloor);
      // The neighbours and the other minerals are untouched.
      expect(E.outlook(s, 'M1', 1)).toBe(1); expect(E.outlook(s, 'M2', 0)).toBe(1);
      // The next deposit of a mine already there comes from the same ground.
      E.build(s, 'M1', 0); E.advance(s, K.buildTicks + 1);
      expect(E.prospect(s, s.facilities[0].id)).toBeNull();
      expect(s.facilities[0].prospect!.reserve).toBeLessThanOrEqual(E.averageReserve('M1', 1) * K.reserveSizeSpread[1] * E.outlook(s, 'M1', 0) + 1);
    }
    expect(look).toBeCloseTo(LAND.oreFloor, 9);
  });
});

/** Takes the jobs with other employers away from a city, so that far more of its people are out of work. */
function slump(s: GameState, city: number): void {
  s.otherJobs ??= s.cities!.map((c) => c.people.map((p) => Math.floor(p * K.otherEmployersShare)) as [number, number, number]);
  s.otherJobs[city] = [0, 0, 0];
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
    const n = total(s.cities![1].people), all = realm(s);
    expect(total(s.cities![0].people) * LAND.moveRate).toBeGreaterThan(n * LAND.moveInCap + 1);
    expect(E.migrationStep(s)).toBe(Math.floor(n * LAND.moveInCap));
    expect(realm(s)).toBe(all);
  });
  it('never empties a city past its floor, and goes together with a growing realm', () => {
    const old = LAND.moveRate, inCap = LAND.moveInCap;
    try {
      LAND.moveRate = 0.02; LAND.moveInCap = 0.05;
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
      sound(s);
    } finally { LAND.moveRate = old; LAND.moveInCap = inCap; }
  });
});

describe('the realm with ore and moving people', () => {
  it('runs ten years with every person kept, ore still being dug, wages in bounds and nobody refinanced', () => {
    const s = E.newGame(2, { cities: 6 });
    const all = realm(s), open = s.cities!.map((c) => total(c.people)), wages = s.econ!.map((e) => [...e.wage]);
    for (let i = 0; i < 480; i++) {
      E.advance(s, 1);
      expect(realm(s)).toBe(all);
      s.econ!.forEach((e, c) => e.wage.forEach((w, k) => { expect(w / wages[c][k]).toBeGreaterThan(0.7); expect(w / wages[c][k]).toBeLessThan(1.6); }));
    }
    s.cities!.forEach((c, i) => expect(total(c.people)).toBeGreaterThan(open[i] * LAND.moveFloor));
    expect(s.cities!.some((c) => (c.moved ?? 0) < 0)).toBe(true);
    expect(s.cities!.some((c) => E.ORES.some((id) => c.ore![id]!.left === 0))).toBe(true);
    for (const id of E.ORES) expect(total(s.rivals!.map((r) => r.flows[id]?.produced ?? 0))).toBeGreaterThan(0);
    for (const c of E.companiesOf(s)) { E.assertBalanced(c.ledger); for (const v of Object.values(c.ledger)) expect(Number.isFinite(v)).toBe(true); }
    expect(total(s.rivals!.map((r) => r.ai!.rescues ?? 0))).toBe(0);
  }, 180_000);
  it('comes out the same twice, and an old save gets its ore and plays on', () => {
    const run = () => { const s = E.newGame(9, { cities: 6 }); E.surveyLand(s, 0, 'F1'); E.advance(s, 30); return s; };
    const a = run();
    expect(JSON.stringify(E.packState(a))).toBe(JSON.stringify(E.packState(run())));
    const old = JSON.parse(JSON.stringify(E.packState(a))) as GameState;
    for (const c of old.cities!) { delete c.ore; delete c.moved; }
    delete old.schema; delete old.surveys; delete old.nextSurveyId;
    E.upgradeSave(old);
    for (const c of old.cities!) for (const id of E.ORES) expect(c.ore![id]!.left).toBe(c.ore![id]!.size);
    const again = JSON.stringify(old);
    expect(JSON.stringify(E.upgradeSave(old))).toBe(again);
    E.advance(old, 12);
    sound(old);
  }, 60_000);
});
