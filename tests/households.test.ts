/** Household classes, company owners and government buying (docs/plans/households-government.md). */
import { afterEach, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import { GOVERNMENT_BASKET } from '../src/data/government.ts';
import { CONSUMER_PRODUCTS, HOUSEHOLD_BASKET, HOUSEHOLD_CLASSES, isConsumerProduct, setHouseholdClasses } from '../src/data/households.ts';
import type { HouseholdClass } from '../src/data/households.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { careOf, isStore, qualitySlopeOf } from '../src/data/retail.ts';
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
    const s = E.newGame(1), workers = () => [0, 1, 2].map((k) => sum(s.cities!, (c) => c.people[k])), before = workers();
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
    // They take no jobs: people may move between cities for work, but owners take nobody out of the realm's labor pool.
    expect(workers()).toEqual(before);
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

describe('government buying', () => {
  const basket = Object.keys(GOVERNMENT_BASKET) as ProductId[];
  /** A founder with one building of a product, run by the plain scripted player. */
  const maker = (id: ProductId, ticks: number, each: (s: GameState) => void = () => {}): GameState => {
    const capex = RECIPES[id].baseFacilityCapexCents, base = E.strategies.standalone(id);
    return E.runBot(id, (s) => { base(s); each(s); }, ticks, { personalCash: capex * 3, injection: capex * 2, spans: 1000 }).state;
  };
  const bought = (s: GameState, id: ProductId): number => s.gov!.week?.[id]?.qty ?? 0;

  it('buys only storable goods that households do not', () => {
    for (const id of basket) { expect(RECIPES[id].storable).toBe(true); expect(isConsumerProduct(id)).toBe(false); }
  });

  it('spends no more than its budget, all of it with sellers and carriers, and stays a small customer', () => {
    const s = E.newGame(1), made: Partial<Record<ProductId, number>> = {}, got: Partial<Record<ProductId, number>> = {};
    // In the first months makers have nothing to spare and the government goes without.
    E.advance(s, 72);
    let paid = 0, freight = 0;
    const was = { ...s.gov! };
    for (let i = 0; i < 24; i++) {
      E.advanceTick(s);
      let here = 0;
      for (const e of s.econ!) {
        const spent = sum(Object.values(e.govBought!), (n) => n);
        // The budget is worked out from the week's saving, which the week does not change afterwards.
        expect(spent).toBeLessThanOrEqual(K.govBuyShare * (1 - F.poolSavingsShare) * e.spending.saved);
        here += spent;
      }
      const week = Object.values(s.gov!.week!);
      expect(sum(week, (w) => w.paid + w.freight)).toBe(here);
      paid += sum(week, (w) => w.paid); freight += sum(week, (w) => w.freight);
      for (const id of basket) {
        // Every unit it took is a unit some company sold it.
        expect(sum(E.companiesOf(s), (c) => c.flows[id]?.gov ?? 0)).toBe(bought(s, id));
        got[id] = (got[id] ?? 0) + bought(s, id); made[id] = (made[id] ?? 0) + sum(s.rivals!, (c) => c.flows[id]?.produced ?? 0);
      }
    }
    expect(s.gov!.purchases! - was.purchases!).toBe(paid);
    expect(s.gov!.purchaseFreight! - was.purchaseFreight!).toBe(freight);
    for (const id of ['E5', 'M4', 'M15'] as const) {
      expect(got[id]! / made[id]!, id).toBeGreaterThan(0.02);
      expect(got[id]! / made[id]!, id).toBeLessThan(0.12);
    }
    checkBooks(s);
  }, 60_000);

  it('pays sellers in cash exactly what it spends', () => {
    // Steel is bought by the government alone (its makers use the rest themselves), so its sales are the whole of the flow.
    const s = E.newGame(1);
    E.advance(s, 60);
    const sellers = s.rivals!.filter((c) => c.flows.M4?.gov);
    expect(sellers.length).toBeGreaterThan(0);
    for (const c of sellers) expect(c.flows.M4!.gov).toBe(c.flows.M4!.sold);
    expect(sum(sellers, (c) => c.flows.M4!.revenue)).toBe(s.gov!.week!.M4!.paid);
  });

  it('gives the same result every time', () => {
    const run = () => { const s = E.newGame(3); E.payOwners(s, 10_000_000_000); E.advance(s, 30); return JSON.stringify(E.packState(s)); };
    expect(run()).toBe(run());
  }, 60_000);

  it('buys from the only maker of a good, but never above what an import costs', () => {
    let sold = 0;
    const s = maker('M25', 24, (x) => { sold += bought(x, 'M25'); });
    expect(sold).toBeGreaterThan(0);
    const q = s.inv.M25?.quality ?? 50, going = E.priceOf(s, 'M25'), ref = RECIPES.M25.referenceUnitPriceCents;
    expect(E.governmentCeiling(s, 'M25', q)).toBeLessThanOrEqual(K.importMarkup * Math.min(going, ref) * E.qualityMult('M25', q));
    // Half as much again used to be the exploit: nobody buys at that price, the government included.
    let greedy = 0;
    maker('M25', 24, (x) => { if (x.tick === 10) E.setAskOffset(x, 'M25', 0.5); if (x.tick >= 14) greedy += (x.flows.M25?.sold ?? 0) + bought(x, 'M25'); });
    expect(greedy).toBe(0);
  }, 60_000);

  it('cannot be led up in price: a seller who asks more every week drops out, and the going price does not follow', () => {
    for (const id of ['M4', 'M25'] as const) {
      const start = 12, prices: number[] = [], over: boolean[] = [];
      let took = 0, early = 0;
      const calm: number[] = [];
      maker(id, 50, (x) => { if (x.tick >= start) calm.push(E.priceOf(x, id)); });
      maker(id, 50, (x) => {
        if (x.tick < start) return;
        const h = x.inv[id], unit = x.flows[id]?.avgPrice ?? 0;
        if (over.at(-1)) took += x.flows[id]?.gov ?? 0; else early += x.flows[id]?.gov ?? 0;
        E.setAskPrice(x, id, Math.round(RECIPES[id].referenceUnitPriceCents * (0.95 + 0.03 * (x.tick - start))));
        prices.push(E.priceOf(x, id));
        // What it will ask from next week on, against the ceiling with a little to spare for a week's drift.
        const ask = x.policy[id]!.askPrice ?? unit;
        over.push(ask > 1.05 * E.governmentCeiling(x, id, h?.quality ?? 50));
      });
      expect(over.at(-1)).toBe(true);
      // Companies take all the steel a small maker has while it is cheap; the trucks have no such customers.
      if (id === 'M25') expect(early).toBeGreaterThan(0);
      expect(took, id).toBe(0);
      expect(prices.at(-1)! / calm.at(-1)!, id).toBeLessThan(1.02);
    }
  }, 60_000);
});

describe('older saves', () => {
  it('load without the new records and run on', () => {
    const s = E.newGame(1);
    E.advance(s, 3);
    const old = JSON.parse(JSON.stringify(E.packState(s))) as GameState;
    delete old.owners;
    for (const k of ['purchases', 'purchaseFreight', 'week'] as const) delete old.gov![k];
    for (const e of old.econ!) { delete e.ownerIncome; delete e.govBought; for (const g of e.groups!) delete g.cls; }
    E.upgradeSave(old);
    expect(old.owners!.length).toBe(old.cities!.length);
    const again = JSON.stringify(old);
    expect(JSON.stringify(E.upgradeSave(old))).toBe(again);
    E.ensureHouseholds(old);
    expect(JSON.stringify(old)).toBe(again);
    E.advance(old, 40);
    checkBooks(old);
    expect(old.gov!.purchases).toBeGreaterThan(0);
    // The records are saved once, not with every company.
    expect(E.packState(old).rivals!.every((r) => r.owners === undefined)).toBe(true);
  });
});

describe('quality and how well off a household is', () => {
  const POOR = 1.1, WORKER = 3.8, SKILLED = 6, RICH = 10, GOING = 10_000;
  interface Seller { quality: number; price?: number; draw?: number; left?: number }
  /** What each seller takes of one group's money, offering at a fair price for its quality unless told otherwise. */
  function takings(id: ProductId, wealth: number, sellers: Seller[], money = 1_000_000_00): number[] {
    const got = sellers.map(() => 0), g = { wealth, budget: { [id]: money } as Partial<Record<ProductId, number>> };
    const offers = sellers.map((x, r) => ({ r, store: 'C3' as ProductId, home: 0, everywhere: true, unit: GOING * E.qualityMult(id, x.quality) * (x.price ?? 1), quality: x.quality, relief: 0, reach: 1,
      weight: x.draw ?? 1, draw: x.draw ?? 1, left: x.left ?? Infinity, basis: 0 }));
    const take = (o: (typeof offers)[number], cents: number): number => {
      const paid = Math.max(0, Math.min(cents, g.budget[id]!, (o.left * o.unit) / 1000));
      got[o.r] += paid; g.budget[id]! -= paid; o.left -= (paid * 1000) / o.unit;
      return paid;
    };
    if (RECIPES[id].storable) E.shopAround(id, GOING, offers, g, 0, money, sellers.map(() => 0), take);
    else E.shopForService(id, offers, g, (o, want) => { take(o, (want * o.unit) / 1000); });
    return got;
  }

  it('gives the better seller the custom of the rich and the cheaper one that of the poor, in every good and service they can tell apart', () => {
    for (const id of CONSUMER_PRODUCTS.filter((x) => RECIPES[x].qualityModel !== 'QUALITYLESS_CAPACITY')) {
      const split = (wealth: number): number => { const [low, high] = takings(id, wealth, [{ quality: 45 }, { quality: 85 }]); return high / (low + high); };
      for (const w of [SKILLED, RICH]) expect(split(w), `${id} at ${w}`).toBeGreaterThan(0.5);
      // The very poor may not be able to pay for the better one at all.
      expect(split(POOR), id).toBeLessThan(0.5);
      if (RECIPES[id].storable) { expect(split(RICH)).toBeGreaterThan(split(SKILLED)); expect(split(WORKER)).toBeGreaterThan(0.45); expect(split(WORKER)).toBeLessThan(0.57); }
    }
  });
  it('changes nobody\'s share while every seller is equally good', () => {
    for (const id of CONSUMER_PRODUCTS) for (const quality of [40, 66, 90]) {
      const sellers = [{ quality, draw: 3 }, { quality, draw: 1, price: 1.03 }, { quality, draw: 2, price: 1.01 }], at = [WORKER, SKILLED, RICH].map((w) => takings(id, w, sellers));
      for (const row of at) row.forEach((x, i) => expect(x / 1_000_000_00, id).toBeCloseTo(at[0][i] / 1_000_000_00, 6));
      // And nobody's share depends on how good that is.
      takings(id, RICH, sellers.map((x) => ({ ...x, quality: 50 }))).forEach((x, i) => expect(x / 1_000_000_00, id).toBeCloseTo(at[0][i] / 1_000_000_00, 6));
    }
  });
  it('serves a city group by group as it would all at once when the sellers of a service are equal, short of stock or not', () => {
    for (const left of [Infinity, 2_000_000]) {
      const sellers = (): { r: number; unit: number; quality: number; draw: number; left: number }[] => [[3, left], [1, Infinity], [2, Infinity]].map(([draw, n], r) => ({ r, unit: GOING, quality: 66, draw, left: n }));
      const run = (groups: [number, number][]): number[] => {
        const got = [0, 0, 0], offers = sellers();
        for (const [wealth, money] of groups) {
          const g = { wealth, budget: { F18: money } as Partial<Record<ProductId, number>> };
          E.shopForService('F18', offers, g, (o, want) => { const q = Math.min(want, o.left, Math.floor((g.budget.F18! * 1000) / o.unit)); got[o.r] += q; o.left -= q; g.budget.F18! -= (q * o.unit) / 1000; });
        }
        return got;
      };
      const split = run([[RICH, 30_000_000], [WORKER, 20_000_000], [POOR, 10_000_000]]), whole = run([[WORKER, 60_000_000]]);
      expect(sum(split, (n) => n)).toBeCloseTo(sum(whole, (n) => n), -1);
      if (left === Infinity) split.forEach((n, i) => expect(Math.abs(n - whole[i])).toBeLessThan(10));
      else expect(split[0]).toBe(whole[0]);
    }
  });
  it('splits a need the same way for everybody, all of it, and prices quality by who buys', () => {
    const s = E.newGame(1);
    E.advance(s, 2);
    for (let city = 0; city < s.cities!.length; city++) {
      const groups = E.weekBudgets(s, city);
      for (const { rest, products } of Object.values(HOUSEHOLD_BASKET)) {
        const ids = Object.keys(products) as ProductId[], shares = sum(ids, (id) => products[id]!);
        for (const g of groups) { const all = sum(ids, (id) => g.budget[id] ?? 0); if (all > 0) for (const id of ids) expect(g.budget[id]! / all).toBeCloseTo(products[id]! / shares, 9); }
        expect(rest).toBeLessThan(1);
      }
      for (const g of groups) {
        const c = E.livingCosts(s, s.cities![city]), one = E.householdSpending(g.wealth * c.survival, c), people = s.econ![city].groups!.find((x) => x.wealth === g.wealth)!.people;
        for (const [need, { rest, products }] of Object.entries(HOUSEHOLD_BASKET) as [keyof typeof HOUSEHOLD_BASKET, { rest: number; products: object }][])
          if (people > 0 && groups.filter((x) => x.wealth === g.wealth).length === 1) expect(sum(Object.keys(products) as ProductId[], (id) => g.budget[id] ?? 0)).toBeCloseTo(one[need] * people * (1 - rest), 2);
      }
    }
    for (const id of Object.keys(RECIPES) as ProductId[]) expect(qualitySlopeOf(id)).toBe(isConsumerProduct(id) || isStore(id) ? K.qualitySlope.households : K.qualitySlope.business);
    expect(careOf(POOR)).toBeLessThan(careOf(WORKER)); expect(careOf(1000)).toBe(K.qualityCare.max);
  });
  it('sells services to each group out of its own money, never more than it has', () => {
    const s = E.newWorld(1);
    for (let i = 0; i < 12; i++) {
      E.advanceTick(s);
      for (const e of s.econ!) {
        for (const g of e.groups!) for (const id of CONSUMER_PRODUCTS) expect(g.budget[id] ?? 0).toBeGreaterThanOrEqual(0);
        for (const id of CONSUMER_PRODUCTS) { const left = sum(e.groups!, (g) => g.budget[id] ?? 0); expect(Math.abs((e.spent[id] ?? 0) + left - (e.budget[id] ?? 0)), id).toBeLessThan(10); }
      }
    }
    checkBooks(s);
  });
});
