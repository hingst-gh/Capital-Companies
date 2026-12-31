/** Household classes, company owners and government buying (docs/plans/households-government.md). */
import { afterEach, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import { HOUSEHOLD_CLASSES, setHouseholdClasses } from '../src/data/households.ts';
import type { HouseholdClass } from '../src/data/households.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

afterEach(() => { setHouseholdClasses(); F.poolToOwners = 1; });

function checkBooks(s: GameState): void {
  for (const c of E.companiesOf(s)) {
    E.assertBalanced(c.ledger);
    expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing);
  }
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}
const sum = <T>(xs: readonly T[], of: (x: T) => number): number => xs.reduce((a, x) => a + of(x), 0);
/** A realm whose owners already have money, without waiting years for the investors to be paid. */
function withOwners(cents = 10_000_000_000): GameState {
  const s = E.newGame(1);
  E.payOwners(s, cents);
  return s;
}
/** Household income as the groups hold it, against its three sources. Uses a fresh look at the week's economy. */
function checkIncome(s: GameState): void {
  E.refreshEconomy(s, false);
  s.econ!.forEach((e, i) => {
    const survival = E.livingCosts(s, s.cities![i]).survival, people = s.cities![i].people;
    const wages = sum([0, 1, 2], (k) => (people[k] - e.unemployed[k]) * e.wage[k]), benefits = sum(e.unemployed, (n) => n * e.benefit);
    const groups = sum(e.groups!, (g) => g.people * g.wealth * survival), want = wages + benefits + s.owners![i].income;
    expect(Math.abs(groups - want) / want).toBeLessThan(1e-9);
    expect(Math.abs(e.income - want)).toBeLessThan(want * 1e-9 + 1);
    expect(sum(e.groups!, (g) => g.people)).toBeCloseTo(sum(people, (n) => n) + (s.owners![i].income > 0 ? s.owners![i].people : 0), 4);
  });
}

describe('household classes', () => {
  it('gives the wage tiers and the jobless a class each, and adds nothing while owners have no income', () => {
    const s = E.newGame(1);
    E.advance(s, 2);
    for (const e of s.econ!) {
      expect(new Set(e.groups!.map((g) => g.cls))).toEqual(new Set(['general', 'skilled', 'degreed', 'jobless']));
      expect(e.ownerIncome).toBe(0);
    }
    const before = JSON.stringify(s.econ!.map((e) => [e.budget, e.income, e.demand]));
    const plain = s.econ!.map((e, i) => sum(e.groups!, (g) => g.people) - sum(s.cities![i].people, (n) => n));
    for (const d of plain) expect(Math.abs(d)).toBeLessThan(1e-6);
    E.payOwners(s, 1_000_000_000);
    expect(JSON.stringify(s.econ!.map((e) => [e.budget, e.income, e.demand]))).toBe(before);
    checkIncome(s);
  });

  const others = (drop: string): HouseholdClass[] => HOUSEHOLD_CLASSES.filter((c) => c.id !== drop);
  const five: [string, HouseholdClass[]][] = [
    ['degreed workers split by pay', [...others('degreed'), { id: 'senior', name: 'Senior', source: 'wage', tier: 2, people: 0.25, payMult: 1.6 }, { id: 'staff', name: 'Staff', source: 'wage', tier: 2, people: 0.75, payMult: 0.8 }]],
    ['owners split by wealth', [...others('owners'), { id: 'rich', name: 'Rich', source: 'profits', people: 0.2, payMult: 2.6 }, { id: 'small', name: 'Small', source: 'profits', people: 0.8, payMult: 0.6 }]],
  ];
  it.each(five)('runs on another list of classes: %s', (_, list) => {
    expect(list.length).toBe(HOUSEHOLD_CLASSES.length + 1);
    setHouseholdClasses(list);
    const s = withOwners();
    for (let i = 0; i < 60; i++) {
      E.advanceTick(s);
      for (const e of s.econ!) for (const [id, spent] of Object.entries(e.spent)) expect(spent).toBeLessThanOrEqual(e.budget[id as keyof typeof e.budget]!);
    }
    for (const e of s.econ!) for (const c of list) expect(e.groups!.some((g) => g.cls === c.id)).toBe(true);
    checkBooks(s);
    checkIncome(s);
  }, 60_000);

  it('refuses a list that would lose or create people or money', () => {
    expect(() => setHouseholdClasses(others('owners'))).toThrow();
    expect(() => setHouseholdClasses([...HOUSEHOLD_CLASSES, HOUSEHOLD_CLASSES[0]])).toThrow();
    expect(() => setHouseholdClasses([...others('degreed'), { id: 'x', name: 'x', source: 'wage', tier: 2, payMult: 1.1 }])).toThrow();
  });
});

describe('company owners', () => {
  it('are paid exactly what the investors give back, spread over the weeks, and their number moves slowly', () => {
    const s = E.newGame(1), before = JSON.stringify(s.cities!.map((c) => c.people));
    let last = s.owners!.map((o) => o.people);
    for (let i = 0; i < 230; i++) {
      E.advanceTick(s);
      s.owners!.forEach((o, c) => {
        const people = sum(s.cities![c].people, (n) => n);
        expect(Math.abs(o.people - last[c])).toBeLessThanOrEqual(Math.ceil(Math.max(K.ownerMaxWeeklyChange * last[c], K.ownerMinStepShare * people)));
        if (o.people) expect(o.income / o.people / E.livingCosts(s, s.cities![c]).survival).toBeLessThan(K.ownerMaxWealth * 1.1);
      });
      last = s.owners!.map((o) => o.people);
    }
    const { distributed } = s.capital!.pool;
    expect(distributed).toBeGreaterThan(0);
    expect(sum(s.owners!, (o) => o.received)).toBe(distributed);
    expect(sum(s.owners!, (o) => o.paid + o.drawn + o.purse)).toBe(distributed);
    expect(sum(s.owners!, (o) => o.paid)).toBeGreaterThan(0);
    for (const e of s.econ!) expect(e.groups![0].cls).toBe('owners');
    // They take no jobs: the labor pool is what it was.
    expect(JSON.stringify(s.cities!.map((c) => c.people))).toBe(before);
    checkBooks(s);
  }, 60_000);

  it('grow richer before they grow in number, and fade when the money stops', () => {
    const s = withOwners(100_000_000_000);
    E.advance(s, 80);
    const count = sum(s.owners!, (o) => o.people), income = sum(s.owners!, (o) => o.income);
    E.payOwners(s, 100_000_000_000);
    E.advanceTick(s);
    expect(sum(s.owners!, (o) => o.income) / income).toBeGreaterThan(1.5);
    expect(sum(s.owners!, (o) => o.people) / count).toBeLessThan(1.1);
    s.owners!.forEach((o) => { o.drawn += o.purse; o.purse = 0; });
    const full = sum(s.owners!, (o) => o.people);
    E.advance(s, 5);
    expect(sum(s.owners!, (o) => o.income)).toBe(0);
    expect(sum(s.owners!, (o) => o.people)).toBeLessThan(full);
    checkBooks(s);
  }, 60_000);

  it('cover new money a computer-run company asks for, as far as the purses of its cities reach', () => {
    const s = withOwners(50_000_000), r = s.rivals![0];
    const purses = sum(s.owners!, (o) => o.purse);
    expect(purses).toBe(50_000_000);
    E.linkRealm(s);
    expect(E.callOwners(r, 20_000_000)).toBe(20_000_000);
    expect(sum(s.owners!, (o) => o.drawn)).toBe(20_000_000);
    const cash = r.ledger.cash, called = s.capital!.pool.contributed;
    E.post(r.ledger, { disposal: cash + 5_000_000_00, cash: -cash, overdraft: -5_000_000_00 }, r.cf, 'operating');
    E.rivalStep(r);
    // The company gets all it needs; the purses paid the first part of it.
    expect(r.ledger.overdraft).toBe(0);
    expect(s.capital!.pool.contributed - called).toBeGreaterThan(5_000_000_00);
    const cities = new Set(r.facilities.map((f) => f.city));
    s.owners!.forEach((o, i) => { if (cities.has(i)) expect(o.purse).toBe(0); });
    checkBooks(s);
  });
});

describe('older saves', () => {
  it('load without the new records and run on', () => {
    const s = E.newGame(1);
    E.advance(s, 3);
    const old = JSON.parse(JSON.stringify(E.packState(s))) as GameState;
    delete old.owners;
    for (const e of old.econ!) { delete e.ownerIncome; for (const g of e.groups!) delete g.cls; }
    E.upgradeSave(old);
    expect(old.owners!.length).toBe(old.cities!.length);
    const again = JSON.stringify(old);
    expect(JSON.stringify(E.upgradeSave(old))).toBe(again);
    E.ensureHouseholds(old);
    expect(JSON.stringify(old)).toBe(again);
    E.advance(old, 3);
    checkBooks(old);
    // The records are saved once, not with every company.
    expect(E.packState(old).rivals!.every((r) => r.owners === undefined)).toBe(true);
  });
});
