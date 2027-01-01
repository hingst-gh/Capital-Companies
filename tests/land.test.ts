import { describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { K } from '../src/data/constants.ts';
import { DISTRICT_IDS, LAND, footprint, groupOf, homeDistrict, landRef, landUnits } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const rich = (seed = 1, rivals = false, cities?: number): GameState => E.newGame(seed, { personalCash: 90_000_000_00, injection: 80_000_000_00, rivals, cities });
/** The books balance, land is carried at cost, and every cent the city took for land and rent left a company. */
function sound(s: GameState): void {
  E.assertBalanced(s.ledger);
  const lots = E.holdingsOf(s);
  expect(s.ledger.land).toBe(lots.reduce((a, h) => a + h.land.cost, 0));
  for (const { land } of lots) for (const n of [land.owned, land.cost, land.rented, land.rent]) { expect(Number.isFinite(n)).toBe(true); expect(n).toBeGreaterThanOrEqual(0); }
  expect(s.ledger.cash).toBe(s.cf.operating + s.cf.investing + s.cf.financing);
  for (const c of s.cities!) for (const d of Object.values(c.districts!)) { expect(d.used).toBeGreaterThanOrEqual(0); expect(Number.isSafeInteger(d.price)).toBe(true); expect(d.price).toBeGreaterThan(0); }
}
function withLand<T>(patch: Partial<typeof LAND>, run: () => T): T {
  const old = { ...LAND };
  Object.assign(LAND, patch);
  try { return run(); } finally { Object.assign(LAND, old); }
}

describe('land in the catalog', () => {
  it('gives every recipe a group, a footprint and a shell, and leaves the catalog price whole at every level', () => {
    expect(LAND.allowBuy || LAND.allowRent).toBe(true);
    for (const id of ALL_PRODUCT_IDS) {
      expect(LAND.groups[groupOf(id)]).toBeDefined();
      expect(footprint(id)).toBeGreaterThan(0);
      for (let level = 1; level <= 5; level++) {
        const all = E.capexFor(id, level, 1), shell = E.shellCost(id, level, 1);
        expect(shell).toBeGreaterThan(0);
        const machines = E.usesMachines(id) ? all - Math.round(all * (1 - K.restoreCostShareOfCapex)) : 0;
        expect(shell + machines + landRef(id) * level).toBe(all);
      }
      // A footprint at the usual price costs the land part of the catalog price, to within its rounding.
      expect(Math.abs(footprint(id) * LAND.districts[homeDistrict(id)].ref - landRef(id))).toBeLessThanOrEqual(0.0051 * LAND.districts[homeDistrict(id)].ref);
    }
  });
});

describe('districts', () => {
  it('come out the same for the same seed and leave the cities themselves as they were', () => {
    for (const seed of [1, 5, 77]) {
      const a = rich(seed), b = rich(seed);
      expect(a.cities).toEqual(b.cities);
      const plain = E.newCities(seed);
      plain.forEach((c, i) => { const { districts, climate, ...rest } = a.cities![i]; expect(climate).toBeDefined(); expect(rest).toEqual(c); expect(Object.keys(districts!).length).toBe(E.isCoastal(c) ? 6 : 5); });
    }
  });
  it('charge about the published price for a first small plot, and more as the district fills, without ever refusing', () => {
    const s = rich();
    for (const id of DISTRICT_IDS) {
      if (!E.districtOf(s, 0, id)) continue;
      expect(E.quoteLand(s, 0, id, 1).price / E.landPrice(s, 0, id)).toBeLessThan(1.03);
    }
    const before = E.landPrice(s, 0, 'downtown'), area = E.effectiveArea(s, 0, 'downtown');
    s.ledger.cash += 1e12; s.ledger.paidIn -= 1e12; s.cf.financing += 1e12;
    expect(E.buyPlot(s, 0, 'downtown', area)).toBeNull();
    expect(E.buyPlot(s, 0, 'downtown', 5)).toBeNull();
    E.advance(s, 40);
    expect(s.cities![0].districts!.downtown!.used / area).toBeGreaterThan(1);
    expect(E.landPrice(s, 0, 'downtown')).toBeGreaterThan(before * 2);
    sound(s);
  });
  it('raise a rent by at most half a percent a week', () => {
    const s = rich();
    E.build(s, 'C3', 0, { district: 'downtown', tenure: 'rent' });
    const land = s.facilities[0].land!;
    s.cities![0].districts!.downtown!.base *= 3;
    let last = land.rent;
    for (let i = 0; i < 30; i++) { E.advance(s, 1); expect(land.rent).toBeLessThanOrEqual(last * (1 + LAND.rentRiseCap)); expect(land.rent).toBeGreaterThan(last); last = land.rent; }
    // Once the district is cheaper than the lease, the rent follows it down with no limit.
    s.cities![0].districts!.downtown!.base = Math.round(s.cities![0].districts!.downtown!.base / 30);
    E.advance(s, 30);
    expect(land.rent).toBeLessThan(last * 0.5);
  });
});

describe('holding land', () => {
  it('keeps the books balanced through buying, renting, expanding, selling and a reset', () => {
    const s = rich(3);
    expect(E.build(s, 'M4', 0)).toBeNull();
    expect(E.build(s, 'C3', 0, { district: 'downtown', tenure: 'rent' })).toBeNull();
    expect(E.build(s, 'K1', 1, { district: 'outskirts' })).toBeNull();
    sound(s);
    const [mill, shop, office] = s.facilities;
    expect(mill.land).toMatchObject({ district: 'industrial', owned: footprint('M4'), rented: 0 });
    expect(shop.land).toMatchObject({ district: 'downtown', owned: 0, cost: 0, rented: footprint('C3') });
    // A district that does not suit a building costs it more, and is not refused.
    expect(office.book).toBe(Math.round(E.shellCost('K1', 1, 3) * 1.1));
    expect(E.build(s, 'M4', 0, { district: 'harbor' as never })).toBe(E.isCoastal(s.cities![0]) ? null : 'This city has no such district');
    E.advance(s, K.buildTicks + 1);
    sound(s);
    expect(s.ledger.rent).toBeGreaterThan(0);
    expect(E.siteResult(s, shop, 0, s.tick).rent).toBeGreaterThan(0);
    // One more level takes one more footprint, held the same way.
    for (const f of [mill, shop]) {
      const cash = s.ledger.cash, cost = E.upgradeCost(s, f) + E.upgradeLandCost(s, f);
      expect(E.upgrade(s, f.id)).toBeNull();
      expect(cash - s.ledger.cash).toBe(cost);
      expect(f.land!.owned + f.land!.rented).toBeCloseTo(landUnits(f.recipe, 2), 9);
      sound(s);
    }
    expect(shop.land!.owned).toBe(0);
    expect(E.buyPlot(s, 1, 'outskirts', 200)).toBeNull();
    expect(E.buyPlot(s, 1, 'industrial', 30, 'rent')).toBeNull();
    E.advance(s, 8);
    sound(s);
    expect(E.divest(s, mill.id)).toBeNull();
    expect(E.sellPlot(s, s.plots![0].id)).toBeNull();
    sound(s);
    const gov = s.gov!;
    const p = E.resetPreview(s);
    expect(p.land).toBeGreaterThan(0);
    // The rest of what the cities took for land against what they paid back is what the company lost or gained on it.
    expect(gov.landSales!).toBeGreaterThan(gov.landBuybacks!);
    expect(E.resetCompany(s)).toBeNull();
    sound(s);
    expect(s.ledger.land).toBe(0);
    expect(s.plots).toEqual([]);
    E.advance(s, 1);
    expect(s.cities!.every((c) => Object.values(c.districts!).every((d) => d.used === 0))).toBe(true);
  });
  it('closes the freight lanes in a reset and pays what they would fetch', () => {
    const s = rich(1);
    E.haulBook(s).lanes.push({ id: 1, mode: 'air', a: 0, b: 1, owner: E.keyOf(s), level: 1, book: 100_000_00, accumDep: 0, opened: 0 }, { id: 2, mode: 'air', a: 0, b: 1, owner: 'Someone', level: 1, book: 5, accumDep: 0, opened: 0 });
    E.post(s.ledger, { ppe: 100_000_00, cash: -100_000_00 }, s.cf, 'investing');
    const worth = E.laneWorth(s), net = s.haul!.net;
    expect(worth).toBeGreaterThan(0);
    expect(E.resetPreview(s).assets).toBe(worth);
    E.resetCompany(s);
    expect(s.haul!.lanes.map((l) => l.owner)).toEqual(['Someone']);
    expect(s.haul!.net).toBeGreaterThan(net);
    expect(s.ledger.ppe).toBe(0);
    sound(s);
  });
  it('always loses money on a large plot bought and sold with nobody else building', () => {
    for (const weeks of [0, 1, 12, 40]) for (const share of [0.02, 0.3, 1]) {
      const s = rich(2);
      const units = E.effectiveArea(s, 0, 'commercial') * share;
      s.ledger.cash += 1e12; s.ledger.paidIn -= 1e12; s.cf.financing += 1e12;
      const cash = s.ledger.cash;
      expect(E.buyPlot(s, 0, 'commercial', units)).toBeNull();
      const paid = cash - s.ledger.cash;
      E.advance(s, weeks);
      const now = s.ledger.cash;
      E.sellPlot(s, s.plots![0].id);
      expect(s.ledger.cash - now).toBeLessThan(paid * 0.96);
      sound(s);
    }
  });
  it('taxes idle land and takes it back after a year, and each switch turns its rule off', () => {
    const run = () => { const s = rich(2); E.buyPlot(s, 0, 'industrial', 50); E.buyPlot(s, 0, 'industrial', 50, 'rent'); return s; };
    const s = run();
    const cost = s.ledger.land;
    E.advance(s, LAND.idleWeeks - 1);
    expect(s.plots!.length).toBe(2);
    expect(s.exceptions.some((x) => /Idle/.test(x.text))).toBe(true);
    expect(s.ledger.propertyTax).toBeGreaterThan((cost * LAND.holdingTax * 40));
    const cash = s.ledger.cash;
    E.advance(s, 1);
    expect(s.plots).toEqual([]);
    expect(s.ledger.land).toBe(0);
    expect(s.ledger.cash - cash).toBeLessThanOrEqual(cost * LAND.idleRefund);
    expect(s.ledger.disposal).toBeGreaterThan(0);
    sound(s);
    withLand({ useIt: false }, () => { const t = run(); E.advance(t, LAND.idleWeeks + 4); expect(t.plots!.length).toBe(2); expect(t.ledger.propertyTax).toBeLessThan(s.ledger.propertyTax / 2); });
    const q = E.quoteLand(s, 0, 'downtown', 500).price;
    withLand({ ownShareSurcharge: false }, () => expect(E.quoteLand(s, 0, 'downtown', 500).price).toBe(E.landPrice(s, 0, 'downtown')));
    expect(q).toBeGreaterThan(E.landPrice(s, 0, 'downtown'));
    withLand({ allowBuy: false }, () => { expect(E.buyPlot(s, 0, 'downtown', 1)).toMatch(/rented/); expect(E.build(s, 'K1', 0)).toBeNull(); expect(s.facilities.at(-1)!.land!.rented).toBeGreaterThan(0); });
    withLand({ allowRent: false }, () => expect(E.build(s, 'K1', 0, { tenure: 'rent' })).toMatch(/bought/));
  });
  it('builds on a plot: buys what is missing, gives back what is left over', () => {
    for (const units of [5, footprint('M4'), 60]) {
      const s = rich(4);
      E.buyPlot(s, 1, 'industrial', units);
      expect(E.build(s, 'M4', undefined, { plotId: s.plots![0].id })).toBeNull();
      const f = s.facilities[0];
      expect(f.city).toBe(1);
      expect(f.land!.owned).toBeCloseTo(footprint('M4'), 9);
      expect(s.plots).toEqual([]);
      expect(s.cities![1].districts!.industrial!.used).toBeCloseTo(footprint('M4'), 6);
      sound(s);
    }
  });
  it('counts land in the estimate: bought it is part of the cost, rented it is a weekly bill', () => {
    const s = rich(6);
    const buy = E.estimate(s, 'M4', 1, 100, true, 0, 0), rent = E.estimate(s, 'M4', 1, 100, true, 0, 0, undefined, { tenure: 'rent' });
    expect(buy.capex - buy.machines).toBe(E.nextBuildCost(s, 'M4', 0));
    expect(rent.capex).toBe(buy.capex - buy.land);
    expect(rent.rent).toBeGreaterThan(0);
    expect(buy.pretax).toBeCloseTo(buy.weeklyRevenue - buy.materials - buy.wages - buy.maintenance - buy.depreciation - buy.overhead - buy.propertyTax - buy.freight, 6);
  });
  it('fixes the quality of a location by its district and rolls no dice for it', () => {
    const s = rich(9), rng = s.rng;
    E.build(s, 'C3', 0); E.build(s, 'M28', 0, { district: 'outskirts' });
    expect(s.rng).toBe(rng);
    expect(s.facilities.map((f) => f.site)).toEqual([0.65, 0.5]);
  });
});

const CROPS = ALL_PRODUCT_IDS.filter((id) => RECIPES[id].agriculture);
describe('climate', () => {
  it('leaves every crop a city to grow in, in realms of three cities and more', () => {
    for (const n of [3, 6, 12]) for (let seed = 1; seed <= 200; seed++) {
      const s = { cities: E.newCities(seed, n) } as GameState;
      E.ensureDistricts(s);
      for (const id of CROPS) if (!s.cities!.some((c) => RECIPES[id].agriculture!.suitableClimates.includes(c.climate!))) throw new Error(`${id} grows nowhere, seed ${seed} of ${n} cities`);
    }
  });
  it('halves the harvest where a crop does not belong, and the estimate says so', () => {
    const s = rich(1);
    const good = s.cities!.find((c) => E.climateSuits(s, 'F1', c.id))!.id, bad = s.cities!.find((c) => !E.climateSuits(s, 'F1', c.id))!.id;
    const a = E.estimate(s, 'F1', 1, 100, false, 0, good), b = E.estimate(s, 'F1', 1, 100, false, 0, bad);
    expect(b.weeklyRevenue).toBeCloseTo(a.weeklyRevenue * LAND.climatePenalty, 6);
    expect(b.maintenance).toBeCloseTo(a.maintenance, 6);
    expect(E.climateSuits(s, 'F1', E.bestCityFor(s, 'F1'))).toBe(true);
    E.build(s, 'F1', good); E.build(s, 'F1', bad);
    for (const f of s.facilities) f.machineWant = E.normalMachines('F1', 1);
    E.advance(s, K.buildTicks + 6);
    const [x, y] = s.facilities;
    expect(y.climateFit).toBe(LAND.climatePenalty);
    const lots = (f: typeof x) => f.crop!.reduce((q, l) => q + l.qty, 0);
    expect(lots(y) / lots(x)).toBeGreaterThan(0.4);
    expect(lots(y) / lots(x)).toBeLessThan(0.6);
    sound(s);
  });
  it('puts what grows in the city first on the list of things to survey for, and otherwise keeps the catalog order', () => {
    const s = E.newWorld(1), bad = s.cities!.find((c) => !E.climateSuits(s, 'F1', c.id))!.id;
    for (const c of s.cities!) {
      const list = E.landView(s, c.id).survey.options.map((o) => o.product), all = ALL_PRODUCT_IDS.filter(E.canSurvey);
      expect(list).toEqual([...all.filter((id) => E.climateSuits(s, id, c.id)), ...all.filter((id) => !E.climateSuits(s, id, c.id))]);
    }
    const crops = E.landView(s, bad).survey.options.map((o) => o.product).filter((id) => E.isCrop(id));
    expect(E.climateSuits(s, crops[0], bad)).toBe(true);
    expect(crops.indexOf('F1')).toBeGreaterThan(0);
  });
  it('has computer-run companies farm only where the crop grows', () => {
    for (const seed of [1, 2, 3]) {
      const s = E.newGame(seed);
      E.advance(s, 48);
      for (const r of s.rivals!) for (const f of r.facilities) if (RECIPES[f.recipe].agriculture) expect(E.climateSuits(s, f.recipe, f.city)).toBe(true);
    }
  });
});

describe('the realm with land', () => {
  it('stays balanced for ten years, with land prices finite and in reach', () => {
    const s = E.newGame(1);
    let top = 0;
    for (let i = 0; i < 480; i++) {
      E.advance(s, 1);
      for (const c of s.cities!) for (const d of Object.values(c.districts!)) { if (!(d.used >= 0) || !Number.isSafeInteger(d.price) || d.price <= 0) throw new Error(`bad district ${JSON.stringify(d)}`); top = Math.max(top, d.price / d.base); }
    }
    expect(top).toBeLessThan(10);
    for (const c of E.companiesOf(s)) { E.assertBalanced(c.ledger); for (const v of Object.values(c.ledger)) expect(Number.isFinite(v)).toBe(true); }
    expect(s.gov!.landRent).toBeGreaterThan(0);
    expect(s.gov!.landRent).toBe(s.rivals!.reduce((a, r) => a + r.ledger.rent, 0));
    // The same ten years took no refinancing before land existed (seeds 1 to 3), and must not now.
    expect(s.rivals!.reduce((a, r) => a + (r.ai!.rescues ?? 0), 0)).toBe(0);
  }, 180_000);
  it('makes a Downtown supermarket about as good a business as one on a commercial street', () => {
    let gap = 0;
    for (const seed of [1, 2, 3]) {
      const ret = (['downtown', 'commercial'] as const).map((district) => {
        const stock = E.shelfStockCost('C3'), capex = RECIPES.C3.baseFacilityCapexCents;
        let first = 0;
        const r = E.runBot('C3', (s) => {
          if (s.tick === 0) { const city = E.bestCityFor(s, 'C3'); first = E.estimate(s, 'C3', 1, 100, true, 0, city, undefined, { district }).capex; E.build(s, 'C3', city, { district }); }
          else E.strategies.standalone('C3')(s);
        }, 240, { seed, personalCash: capex * 3 + stock, injection: Math.round(capex * 1.8) + stock, spans: 1000 });
        return r.yearlyIncome.slice(2, 5).reduce((a, b) => a + b, 0) / 3 / (first + stock);
      });
      gap += (ret[0] - ret[1]) / 3;
    }
    expect(Math.abs(gap)).toBeLessThan(0.04);
  }, 180_000);
});

describe('old saves', () => {
  it('get land without changing what the company is worth, and play on', () => {
    const s = E.newGame(5, { personalCash: 5_000_000_00, injection: 4_000_000_00 });
    for (const id of ['F1', 'M4', 'C3'] as ProductId[]) { E.build(s, id, 0); s.facilities.at(-1)!.machineWant = E.normalMachines(id, 1); }
    E.advance(s, 30);
    // Undo everything this version added: the land goes back into the building's book.
    const old = JSON.parse(JSON.stringify(E.packState(s))) as GameState;
    delete old.schema;
    for (const f of old.facilities) { f.book += f.land!.cost; old.ledger.ppe += f.land!.cost; delete f.land; if (f.pnl) delete f.pnl.rent; }
    for (const c of [old, ...old.rivals!]) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) { delete (l as Partial<typeof l>).land; delete (l as Partial<typeof l>).rent; }
    // Computer-run companies' rent so far has to stay in their equity, or the stripped books would not balance.
    old.rivals!.forEach((r, i) => { r.ledger.sga += s.rivals![i].ledger.rent; });
    for (const c of old.cities!) { delete c.districts; delete c.climate; }
    const worth = s.personal.cash + old.ledger.cash + old.ledger.inventory + old.ledger.ppe + old.ledger.accumDep + old.ledger.revolver + old.ledger.overdraft + old.ledger.taxLoan + old.ledger.taxesPayable + old.ledger.taxesDuePriorYear;
    E.upgradeSave(old);
    expect(E.founderNetWorth(old)).toBe(worth);
    expect(old.ledger.land).toBeGreaterThan(0);
    sound(old);
    for (const f of old.facilities) expect(f.accumDep).toBeLessThanOrEqual(f.book);
    const again = JSON.stringify(old);
    expect(JSON.stringify(E.upgradeSave(old))).toBe(again);
    E.advance(old, 24);
    sound(old);
    for (const r of old.rivals!) E.assertBalanced(r.ledger);
    for (const v of Object.values(old.ledger)) expect(Number.isFinite(v)).toBe(true);
  });
});
