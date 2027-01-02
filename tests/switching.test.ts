/** Changing what a standing building makes: inside its specialization, by paying for the tooling, or by closing for three weeks (src/engine/switching.ts). */
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { BUILDING_TYPE_IDS, buildingTypeName, buildingTypeOf, specializationOf, withShared, GROUP_PRODUCTS } from '../src/data/shells.ts';
import { FEATURES, FEATURE_IDS, FEATURE_RULES, costShareOf } from '../src/data/features.ts';
import { landUnits } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import { furtherStepLoad } from '../src/engine/company.ts';
import type { Facility, GameState } from '../src/engine/index.ts';

const rich = { personalCash: 60_000_000_00, injection: 40_000_000_00, spans: 1000 };
const last = (s: GameState): Facility => s.facilities.at(-1)!;
/** A world with these buildings up, a full set of machines in each, and some weeks behind them. */
function world(ids: ProductId[], weeks = 0, rivals = false, seed = 1): GameState {
  const s = E.newGame(seed, { ...rich, rivals });
  for (const id of ids) put(s, id);
  if (weeks) E.advance(s, weeks);
  return s;
}
function put(s: GameState, id: ProductId, level = 1): Facility {
  expect(E.build(s, id, 0, { tenure: 'rent' })).toBeNull();
  const f = last(s);
  f.buildTicksLeft = 0;
  while (f.level < level) { expect(E.upgrade(s, f.id)).toBeNull(); f.buildTicksLeft = 0; }
  if (f.machines) { const n = E.normalMachines(id, f.level), v = E.machineUnitCost(s, f); E.post(s.ledger, { ppe: v * n, cash: -v * n }, s.cf, 'investing'); f.book += v * n; f.machines = [{ n, q: 50, v, d: 0 }]; f.machineWant = n; E.poolMachines(f); }
  return f;
}
const sound = (s: GameState): void => { for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger); expect(E.findBadNumbers(s)).toEqual([]); };
const going = (s: GameState, f: Facility, to: ProductId) => { const p = E.switchPreview(s, f.id, to); if (!p.ok) throw new Error(p.reason); return p; };
const shell = (s: GameState, f: Facility, id = f.recipe, level = f.level): number => E.shellCost(id, level, s.facilities.indexOf(f) + 1, f.land?.district);
/** The machine product in a building, in units. */
const units = (f: Facility): number => E.machineCount(f) * E.unitsPerMachine(f.recipe, f.level);
const plain = (s: GameState): string => JSON.stringify(E.packState(s));
function freeze(x: unknown, seen = new Set<object>()): void {
  if (typeof x !== 'object' || x === null || seen.has(x)) return;
  seen.add(x); Object.freeze(x);
  for (const v of Object.values(x)) freeze(v, seen);
}

describe('building types and specializations', () => {
  it('gives every product a specialization and a type, and the same machines to all products of a type', () => {
    for (const id of ALL_PRODUCT_IDS) { const spec = specializationOf(id); expect(spec.name, id).toBeTruthy(); expect(buildingTypeName(buildingTypeOf(id)), id).toBeTruthy(); }
    for (const type of BUILDING_TYPE_IDS) {
      const made = ALL_PRODUCT_IDS.filter((id) => buildingTypeOf(id) === type);
      expect(made.length, type).toBeGreaterThan(0);
      expect(new Set(made.map((id) => `${RECIPES[id].maintenanceOemId} ${E.usesMachines(id)} ${E.usesComputers(id)}`)).size, type).toBe(1);
    }
  });
  it('puts every product in at most one group, and the catalog shows each product once', () => {
    const grouped = Object.values(GROUP_PRODUCTS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const [id, products] of Object.entries(GROUP_PRODUCTS)) { expect(products.length, id).toBeGreaterThan(1); for (const p of products) expect(specializationOf(p).id, p).toBe(id); }
    for (const id of ALL_PRODUCT_IDS) if (!grouped.includes(id)) expect(specializationOf(id)).toEqual({ id, name: RECIPES[id].name });
    const names = new Map(ALL_PRODUCT_IDS.map((id) => [specializationOf(id).id, specializationOf(id).name]));
    expect(new Set(names.values()).size).toBe(names.size);
    const tree = E.productTree();
    expect(tree.flatMap((t) => t.specializations.flatMap((x) => x.products.map((p) => p.product))).sort()).toEqual([...ALL_PRODUCT_IDS].sort());
    expect(new Set(tree.map((t) => t.name)).size).toBe(tree.length);
  });
  it('shows a specialization that spans building types under each, with the products made there', () => {
    const at = (type: string, id: string) => E.productTree().find((t) => t.type === type)!.specializations.find((x) => x.specialization === id)?.products.map((p) => p.product);
    expect([at('ranch', 'animalProducts'), at('dairy', 'animalProducts'), at('extraction', 'animalProducts')]).toEqual([['F7'], ['F8'], ['F9']]);
    expect(at('cropFarm', 'fieldCrops')).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6']);
    // A product can be moved by itself, or taken out to stand alone.
    withShared({ M17: 'M18', F13: 'F13' }, () => { expect(specializationOf('M17').id).toBe('clothing'); expect(specializationOf('F13')).toEqual({ id: 'F13', name: RECIPES.F13.name }); expect(at('foodPlant', 'F13')).toEqual(['F13']); });
  });
});

describe('what is refused', () => {
  const no = (s: GameState, f: Facility, to: ProductId, like: RegExp, route: E.SwitchRoute = 'pay'): void => {
    const was = plain(s), got = E.switchProduct(s, f.id, to, route);
    expect(got).toMatch(like);
    expect(plain(s)).toBe(was);
    expect(E.switchPreview(s, f.id, to)).toEqual({ ok: false, reason: got });
  };
  it('another building type, the same product, a building that is not ready, and one that is not ours to change', () => {
    const s = world(['M17', 'M1', 'F1']), [f, mine, farm] = s.facilities;
    no(s, f, 'M4', /kind of building/); no(s, f, 'M17', /already/); no(s, mine, 'M2', /No deposit/);
    f.buildTicksLeft = 2; no(s, f, 'M18', /construction/); f.buildTicksLeft = 0;
    f.count = 3; no(s, f, 'M18', /takeover/); delete f.count;
    f.features = [{ id: 'machineRoom', ticksLeft: 2, v: 0 }]; expect(E.switchPreview(s, f.id, 'M18').ok).toBe(true); f.features = [];
    farm.crop = [{ qty: 5, cost: 0, quality: 50 }]; no(s, farm, 'F5', /crop in the ground/); delete farm.crop;
    expect(E.switchPreview(s, farm.id, 'F5').ok).toBe(true);
    expect(E.switchProduct(s, f.id, 'M18')).toMatch(/pay for the tooling, or close/);
    expect(E.switchProduct(s, 999, 'M18', 'pay')).toBe('No such facility');
    expect(E.switchProduct(s, f.id, 'M18', 'steal' as 'pay')).toBe('No such choice');
    expect(E.switchProduct(s, f.id, 'XX' as ProductId, 'pay')).toBe('No such product');
    expect(E.switchOptions(s, 999)).toEqual([]);
  });
  it('an upgrade going in that the new product could not hold', () => {
    const s = world(['F18']), f = s.facilities[0];
    f.features = [{ id: 'specialMenu', ticksLeft: 2, v: 0 }];
    no(s, f, 'E6', /Special menu is being installed/);
    f.features[0].ticksLeft = 0;
    expect(going(s, f, 'E6').lost.features).toEqual([{ id: 'specialMenu', name: 'Special menu' }]);
    expect(going(s, f, 'F19').lost.features).toEqual([]);
  });
  it('a computer-run company', () => {
    const r = E.newGame(3), c = r.rivals![0], b = c.facilities.find((x) => E.productTree().find((t) => t.type === buildingTypeOf(x.recipe))!.specializations.length > 1)!;
    const other = ALL_PRODUCT_IDS.find((id) => id !== b.recipe && buildingTypeOf(id) === buildingTypeOf(b.recipe))!;
    expect(E.switchProduct(c, b.id, other, 'close')).toMatch(/Computer-run/);
  });
  it('a purchase cash does not cover, unless credit is named', () => {
    const s = world(['M17'], 2), f = s.facilities[0];
    E.post(s.ledger, { cash: 1_00 - s.ledger.cash, paidIn: s.ledger.cash - 1_00 }, s.cf, 'financing');
    expect(E.switchProduct(s, f.id, 'M18', 'pay')).not.toBeNull();
    expect([f.recipe, s.ledger.cash]).toEqual(['M17', 1_00]);
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
  });
});

describe('the preview', () => {
  it('changes nothing, not even in a frozen world, and agrees with the options', () => {
    const s = world(['M17', 'F18', 'C5', 'F1', 'T13'], 6, true);
    const was = plain(s);
    freeze(s);
    for (const f of s.facilities) {
      for (const g of E.switchOptions(s, f.id)) for (const o of g.products) { const p = E.switchPreview(s, f.id, o.product); expect([p.ok, p.ok ? null : p.reason]).toEqual([o.ok, o.reason]); }
      expect(E.switchOptions(s, f.id).flatMap((g) => g.products).length, f.recipe).toBeGreaterThan(1);
    }
    expect(plain(s)).toBe(was);
  });
  it('counts the load with the new product in place of the old one', () => {
    const s = world(['M17', 'F18']), f = s.facilities[0];
    expect(E.complexity(s, { recipe: 'M18', level: 1, crew: 0 }, f).parts.vertical).toBe(E.complexity(world(['F18', 'M18'])).parts.vertical);
  });
});

describe('inside a specialization', () => {
  it('is free and at once, whatever the route', () => withShared({ M18: 'M17' }, () => {
    const s = world(['M17'], 4), f = s.facilities[0], cash = s.ledger.cash, pretax = E.pretaxIncome(s.ledger), book = f.book, p = going(s, f, 'M18');
    expect([p.sameSpecialization, p.pay.charge, p.close.weeks, p.close.cost]).toEqual([true, 0, 0, 0]);
    expect(E.switchOptions(s, f.id)[0]).toMatchObject({ specialization: 'M17', current: true, products: [{ product: 'M18', ok: true }] });
    expect(E.switchProduct(s, f.id, 'M18')).toBeNull();
    expect([f.recipe, f.retool, s.ledger.cash, E.pretaxIncome(s.ledger), f.book]).toEqual(['M18', undefined, cash, pretax, book]);
    E.advance(s, 1);
    expect(s.flows.M18!.produced).toBeGreaterThan(0);
    sound(s);
  }));
  it('keeps the customers of a service, as from a restaurant to a cafe', () => {
    const s = world(['F19'], 3), f = s.facilities[0]; s.lastLocal = { '0:F19': 1000 };
    const T = E.capacityOf(f, s.tick + 1);
    expect(E.switchProduct(s, f.id, 'F18')).toBeNull();
    expect(s.lastLocal!['0:F19']).toBeUndefined();
    expect(Math.abs((s.lastLocal!['0:F18'] ?? 0) - (1000 * E.capacityOf({ ...f, staffPct: 100, laborValue: 1 }, s.tick + 1)) / T)).toBeLessThan(40);
  });
});

describe('paying for the tooling', () => {
  it('books 30% of the preview\'s machine set as a cost of the week, and makes the new product from the next', () => {
    const s = world(['M17'], 4), f = s.facilities[0], p = going(s, f, 'M18'), was = { ...s.ledger }, taxed = s.tax.ytdPretax, book = f.book, spent = E.sitePnlOf(f).maintenance;
    expect(p.pay.machineSet).toBe(p.after.machines);
    expect(p.pay.charge).toBe(Math.round(0.3 * p.after.machines));
    expect([p.topUp, p.pay.cashNeeded]).toEqual([0, p.pay.charge]);
    expect(E.switchProduct(s, f.id, 'M18', 'pay')).toBeNull();
    expect(s.ledger.cash).toBe(was.cash - p.pay.charge);
    expect(s.ledger.maintenance).toBe(was.maintenance + p.pay.charge);
    expect([s.tax.ytdPretax, f.book, E.sitePnlOf(f).maintenance]).toEqual([taxed - p.pay.charge, book, spent + p.pay.charge]);
    expect([f.recipe, f.retool]).toEqual(['M18', undefined]);
    sound(s);
    const held = s.inv.M17?.qty ?? 0;
    E.advance(s, 1);
    expect(s.flows.M18!.produced).toBeGreaterThan(0);
    expect(s.flows.M17?.produced ?? 0).toBe(0);
    expect((s.inv.M17?.qty ?? 0) + (s.flows.M17?.sold ?? 0)).toBe(held);
    // The charge is not in what a unit cost to make.
    expect(s.salesLog!.M18![0].cost! * s.flows.M18!.produced / 1000).toBeLessThan(p.pay.charge);
    E.advance(s, 20); sound(s);
  });
  it('takes the charge off the income tax of the year', () => {
    const a = world(['M17'], 4), b = E.cloneWorld(a), charge = going(a, a.facilities[0], 'M18').pay.charge;
    a.tax.ytdPretax = b.tax.ytdPretax = 10_000_000_00;
    expect(E.switchProduct(a, a.facilities[0].id, 'M18', 'pay')).toBeNull();
    expect(b.tax.ytdPretax - a.tax.ytdPretax).toBe(charge);
  });
  it('leaves a farm its soil', () => {
    const s = world(['F1']), f = s.facilities[0];
    const soil = f.site;
    expect(E.switchProduct(s, f.id, 'F5', 'pay')).toBeNull();
    expect([f.recipe, f.site]).toEqual(['F5', soil]);
    E.advance(s, 15); sound(s);
  });
});

describe('closing for three weeks', () => {
  it('pays the whole crew, makes nothing, then reopens by itself', () => {
    const s = world(['M17'], 6), f = s.facilities[0], p = going(s, f, 'M18');
    const q = f.machines!.map((m) => m.q), cash = s.ledger.cash, wage = E.weeklyWages(f);
    expect(p.close).toMatchObject({ weeks: 3, wagesWhileClosed: 3 * wage });
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
    expect([s.ledger.cash, f.recipe, f.retool, f.lastNote]).toEqual([cash, 'M17', { to: 'M18', level: 1, left: 3 }, 'Retooling, 3 wk left']);
    expect(E.weeklyNeeds(s, s.tick + 1).size).toBe(0);
    for (const left of [2, 1, 0]) {
      const paid = s.ledger.wages, parts = s.ledger.maintenance, norm = E.crewOf(f);
      E.advance(s, 1);
      expect(s.flows.M17?.produced ?? 0).toBe(0); expect(s.flows.M18?.produced ?? 0).toBe(0);
      expect(Object.values(s.flows).reduce((a, x) => a + x!.bought, 0)).toBe(0);
      expect(s.ledger.maintenance).toBe(parts);
      expect(f.machines!.map((m) => m.q)).toEqual(q);
      if (left) {
        expect(s.ledger.wages - paid).toBe(E.weeklyWages(f)); expect(E.headcount(f)).toBeCloseTo(norm * (f.laborFill ?? 1), 6);
        expect([f.recipe, f.retool!.left, f.lastNote]).toEqual(['M17', left, `Retooling, ${left} wk left`]);
      } else {
        expect(s.ledger.wages - paid).toBeGreaterThan(wage * 0.9);
        expect([f.recipe, f.retool, f.lastNote]).toEqual(['M18', undefined, '']);
        expect(s.exceptions.filter((x) => x.role === 'COO' && /^Retooled from/.test(x.text))).toHaveLength(1);
      }
      sound(s);
    }
    E.advance(s, 1);
    expect(s.flows.M18!.produced).toBeGreaterThan(0);
  });
  it('refuses changes to the crew and other works while it lasts, and a sale ends it', () => {
    const s = world(['M17'], 3), f = s.facilities[0];
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
    for (const patch of [{ staffPct: 50 }, { stance: 'budget' as const }, { paused: true }]) expect(E.configure(s, f.id, patch)).toMatch(/closed for retooling/);
    for (const r of [E.upgrade(s, f.id), E.automate(s, f.id), E.addFeature(s, f.id, 'machineRoom'), E.sellMachine(s, f.id), E.switchProduct(s, f.id, 'M18', 'pay')]) expect(r).toMatch(/closed for retooling/);
    expect(E.configure(s, f.id, { staffPct: f.staffPct, maintFloor: 0.5 })).toBeNull();
    expect(E.divest(s, f.id)).toBeNull();
    E.advance(s, 4); sound(s);
    expect(s.facilities).toEqual([]);
  });
  it('pays a full normal crew in each closed week, whatever the staffing was before', () => {
    const closed = (staffPct: number, stance: E.Stance, paused = false): number[] => {
      const s = world(['M17'], 3), f = s.facilities[0];
      expect(E.configure(s, f.id, { staffPct, stance, paused })).toBeNull();
      E.advance(s, 2);
      const wages = going(s, f, 'M18').close.wagesWhileClosed;
      expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
      expect([E.headcount(f) / (f.laborFill ?? 1), f.paused, 3 * E.weeklyWages(f)]).toEqual([E.normalCrew('M17', 1), false, wages]);
      const out = [1, 2, 3].map(() => { const was = s.ledger.wages; E.advance(s, 1); return s.ledger.wages - was; });
      sound(s);
      // Its own settings come back with the new product.
      expect([f.recipe, f.staffPct, f.stance]).toEqual(['M18', staffPct, stance]);
      return out;
    };
    const full = closed(100, 'standard');
    expect(Math.min(...full)).toBeGreaterThan(0.95 * E.normalCrew('M17', 1) * K.weeklyWage[2] * 0.8);
    const near = (got: number[]) => got.forEach((w, i) => expect(Math.abs(w / full[i] - 1)).toBeLessThan(0.02)); // the city's wage moves a little with who hires
    near(closed(50, 'standard')); near(closed(0, 'budget')); near(closed(100, 'elite')); near(closed(100, 'standard', true));
  });
  it('reopens on its old product when the new one no longer fits', () => {
    const s = world(['M17'], 3), f = s.facilities[0];
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
    f.land!.rented = 1;
    E.advance(s, 3);
    expect([f.recipe, f.retool]).toEqual(['M17', undefined]);
    expect(s.exceptions.some((x) => /back to/.test(x.text) && /land is too small/.test(x.note))).toBe(true);
    E.advance(s, 1); sound(s);
    expect([E.capacityOf(f, s.tick + 1) > 0, f.lastNote.startsWith('Retooling')]).toEqual([true, false]);
  });
  it('goes on from a save in the middle', () => {
    const s = world(['M17', 'F18'], 6, true);
    expect(E.switchProduct(s, s.facilities[0].id, 'M18', 'close')).toBeNull();
    E.advance(s, 1);
    const back = E.importSave(E.exportSave(s)) as GameState;
    expect(back.facilities[0].retool).toEqual({ to: 'M18', level: 1, left: 2 });
    E.advance(s, 5); E.advance(back, 5);
    expect(back.facilities[0].recipe).toBe('M18');
    expect(plain(back)).toBe(plain(s));
  });
  it('a save of shape 14 gets the new number and nothing else', () => {
    const s = world(['M17'], 2); s.schema = 14;
    const was = JSON.parse(plain(s)) as GameState, now = E.upgradeSave(JSON.parse(plain(s)) as GameState);
    expect(now.schema).toBe(E.SAVE_SCHEMA);
    expect(now.facilities).toEqual(was.facilities);
  });
});

describe('size, machines and upgrades', () => {
  it('never gives more shell than there was: a cheap product comes out larger, a dear one smaller', () => {
    const s = world([]), f = put(s, 'M16', 4), worth = shell(s, f), had = units(f), cost = f.machines!.reduce((a, m) => a + m.n * m.v!, 0);
    const down = going(s, f, 'M18'), up = going(s, f, 'M15');
    expect(down.level.to).toBeGreaterThan(4); expect(up.level.to).toBe(4);
    for (const [p, id] of [[down, 'M18'], [up, 'M15']] as const) {
      expect(p.topUp).toBe(0); expect(shell(s, f, id, p.level.to)).toBeLessThanOrEqual(worth);
      expect(shell(s, f, id, p.level.to + 1)).toBeGreaterThan(worth);
      expect(p.land.units).toBeCloseTo(Math.max(0, landUnits(id, p.level.to) - f.land!.rented), 6);
    }
    // There and back, as often as one likes, never gains.
    for (const id of ['M18', 'M15', 'M16', 'M18', 'M16'] as const) {
      const before = shell(s, f), book = f.book, dep = f.accumDep;
      expect(E.switchProduct(s, f.id, id, 'pay')).toBeNull();
      expect(shell(s, f)).toBeLessThanOrEqual(before);
      expect([f.book, f.accumDep]).toEqual([book, dep]);
      expect(units(f)).toBeCloseTo(had, 6);
      expect(f.machines!.reduce((a, m) => a + m.n * m.v!, 0)).toBeCloseTo(cost, 0);
      expect(f.machineQ).toBeCloseTo(50, 9);
      sound(s);
    }
    expect(f.level).toBeLessThanOrEqual(4);
  });
  it.each([['F18', 'F19'], ['M22', 'M30'], ['F12', 'F11'], ['C3', 'C4'], ['M18', 'M16']] as [ProductId, ProductId][])('turns one level of %s into %s: takes the land it lacks, and charges the dearer shell as building work', (from, to) => {
    for (const tenure of ['buy', 'rent'] as const) for (const route of ['pay', 'close'] as const) {
      const s = E.newGame(1, { ...rich, rivals: false });
      expect(E.build(s, from, 0, { tenure })).toBeNull();
      const f = last(s), h = f.land!; f.buildTicksLeft = 0; E.advance(s, 1);
      const p = going(s, f, to), was = { ...s.ledger }, book = f.book, had = { ...h }, lack = landUnits(to, 1) - landUnits(from, 1), buys = tenure === 'buy';
      expect(lack).toBeGreaterThan(0);
      expect([p.level.to, p.topUp]).toEqual([1, shell(s, f, to, 1) - shell(s, f)]);
      expect(p.land.units).toBeCloseTo(lack, 6);
      expect([p.land.cost > 0, p.land.rentPerWeek > 0]).toEqual([buys, !buys]);
      expect([p.pay.cashNeeded, p.close.cashNeeded]).toEqual([p.topUp + p.land.cost + p.pay.charge, p.topUp + p.land.cost]);
      expect(p.after.landUnits).toBeCloseTo(landUnits(to, 1), 6);
      expect(buys ? p.after.land > p.before.land : p.after.rent > p.before.rent).toBe(true);
      const poor = E.cloneWorld(s), due = p[route].cashNeeded;
      E.post(poor.ledger, { cash: due - 1 - poor.ledger.cash, paidIn: poor.ledger.cash + 1 - due }, poor.cf, 'financing');
      const broke = JSON.stringify(E.packState(poor));
      expect(E.switchProduct(poor, f.id, to, route)).not.toBeNull();
      expect(JSON.stringify(E.packState(poor))).toBe(broke);
      expect(E.switchProduct(s, f.id, to, route)).toBeNull();
      expect(was.cash - s.ledger.cash).toBe(p[route].cashNeeded);
      expect([s.ledger.ppe - was.ppe, f.book - book, s.ledger.land - was.land, h.cost - had.cost]).toEqual([p.topUp, p.topUp, p.land.cost, p.land.cost]);
      expect([h.owned, h.rented]).toEqual(buys ? [landUnits(to, 1), 0] : [0, landUnits(to, 1)]);
      if (!buys) expect(Math.abs(E.weeklyRent(h.rented, h.rent) - E.weeklyRent(had.rented, had.rent) - p.land.rentPerWeek)).toBeLessThan(5);
      sound(s);
      // Nothing more is charged or taken when the building reopens.
      E.advance(s, 3);
      expect([f.recipe, f.level, f.book, h.cost, h.owned + h.rented]).toEqual([to, 1, book + p.topUp, had.cost + p.land.cost, landUnits(to, 1)]);
      sound(s);
    }
  });
  it('keeps land it no longer needs, and uses it before it takes more', () => {
    const s = world(['M16']), f = s.facilities[0], had = f.land!.rented;
    expect(going(s, f, 'M18').land).toEqual({ units: 0, cost: 0, rentPerWeek: 0 });
    expect(E.switchProduct(s, f.id, 'M18', 'pay')).toBeNull();
    expect(f.land!.rented).toBe(had);
    expect(going(s, f, 'M16').land.units).toBe(0);
  });
  it('reopens at the size that was settled, also when an earlier building is sold meanwhile', () => {
    const s = world(['F18']), f = put(s, 'M17', 6), p = going(s, f, 'M18');
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
    expect(E.divest(s, s.facilities[0].id)).toBeNull();
    E.advance(s, 3);
    expect([f.recipe, f.level]).toEqual(['M18', p.level.to]);
  });
  it('wants the same amount of machines as before', () => {
    const s = world([]), f = put(s, 'M17', 3), want = f.machineWant! * E.unitsPerMachine('M17', 3);
    expect(E.switchProduct(s, f.id, 'M18', 'pay')).toBeNull();
    expect(f.machineWant! * E.unitsPerMachine('M18', f.level)).toBeCloseTo(Math.min(want, E.machineRoom(f) * E.unitsPerMachine('M18', f.level)), 6);
    const n = E.machineCount(f); E.advance(s, 1);
    expect(E.machineCount(f)).toBeCloseTo(n, 6);
  });
  it('keeps upgrades that fit and writes off the rest, and keeps automation', () => {
    const s = world([]), f = put(s, 'F18', 3);
    for (const id of ['specialMenu', 'machineRoom'] as const) { expect(E.addFeature(s, f.id, id)).toBeNull(); f.features!.at(-1)!.ticksLeft = 0; }
    f.automation = 2;
    const v = f.features!.find((x) => x.id === 'specialMenu')!.v, book = f.book, lost = s.ledger.disposal;
    expect(E.switchProduct(s, f.id, 'E6', 'pay')).toBeNull();
    expect([f.features!.map((x) => x.id), f.automation, f.book]).toEqual([['machineRoom'], 2, book - v]);
    expect(s.ledger.disposal - lost).toBeGreaterThan(0);
    sound(s);
  });
});

describe('what goes with the old product', () => {
  it('a service starts again with few customers, by either route, beside a full site too', () => withShared({ F18: 'F18' }, () => {
    for (const route of ['pay', 'close'] as const) for (const beside of [false, true]) {
      const s = world(beside ? ['F19', 'F18'] : ['F19'], 30), f = s.facilities[0], had = s.lastLocal!['0:F18'] ?? 0;
      expect(f.lastUtil).toBeGreaterThan(0.5);
      expect(going(s, f, 'F18').after.opening!.weeks).toBeGreaterThan(3);
      expect(E.switchProduct(s, f.id, 'F18', route)).toBeNull();
      expect(s.lastLocal!['0:F19']).toBeUndefined();
      if (route === 'close') E.advance(s, 3);
      const from = s.lastLocal!['0:F18'] ?? 0;
      if (route === 'pay') expect(from).toBe(had);
      // What its sites there may make: a little more than last week's sales, and the opening share of each one's capacity.
      const cap = s.facilities.filter((x) => x.recipe === 'F18').reduce((a, x) => a + E.capacityOf(x, s.tick + 1), 0);
      E.advance(s, 1);
      const made = s.flows.F18?.produced ?? 0;
      expect(made).toBeGreaterThan(0);
      if (!beside) expect(made / cap).toBeLessThan(K.customStart * 1.3);
      expect(made).toBeLessThan(from * K.customGrowth + cap * K.customStart * 1.3);
    }
  }), 60_000);
  it('leaves the customers of the sites that stay', () => withShared({ F18: 'F18' }, () => {
    const s = world(['F19', 'F19']), f = s.facilities[0];
    s.lastLocal = { '0:F19': 1000, 'x:F19': 500 };
    expect(E.switchProduct(s, f.id, 'F18', 'close')).toBeNull();
    expect(s.lastLocal).toEqual({ '0:F19': 500, 'x:F19': 250 });
  }));
  it('clears settings for the old supplies, but not while another building uses them', () => {
    const s = world(['F19', 'F19', 'C3', 'M17'], 3), [a, b, store, soap] = s.facilities;
    s.buyLimits = { 'F19:F13': { minQ: 20 }, 'M17:M8': { minQ: 30 } }; s.parByType = { M17: 3 };
    expect(E.setShelf(s, 'F15', { markup: 0.4 })).toBeNull();
    const keys = (id: ProductId) => Object.keys(s.stockTargets ?? {}).filter((k) => k.startsWith(`${id}:`)).length;
    expect([keys('F19') > 0, keys('C3') > 0]).toEqual([true, true]);
    expect(E.switchProduct(s, a.id, 'F18', 'pay')).toBeNull();
    expect([keys('F19') > 0, s.buyLimits['F19:F13']]).toEqual([true, { minQ: 20 }]);
    expect(E.switchProduct(s, b.id, 'F18', 'pay')).toBeNull();
    expect([keys('F19'), s.buyLimits['F19:F13']]).toEqual([0, undefined]);
    const held = s.inv.F15?.qty ?? 0;
    expect(E.switchProduct(s, store.id, 'C4', 'pay')).toBeNull();
    expect(E.switchProduct(s, soap.id, 'M18', 'pay')).toBeNull();
    expect([keys('C3'), s.parByType, s.buyLimits, s.policy.F15?.pendingRetail?.shelfMarkup, s.inv.F15?.qty ?? 0]).toEqual([0, {}, {}, undefined, held]);
    E.advance(s, 3); sound(s);
    expect(s.flows.F15?.bought ?? 0).toBe(0);
  });
});

describe('the load charge', () => {
  /** Total load and its part for running several things, pinned so a change to the weights is a deliberate one. */
  const BEFORE: [ProductId[], number, number][] = [
    [['F18'], 5.4, 0], [['F18', 'F18', 'M17'], 25.725, 8.4], [['M22', 'M10', 'F12', 'C3', 'F18'], 77.88, 39.6], [['F1', 'F10', 'F15', 'C3'], 66.15, 40.95],
    [['M1', 'M4', 'M22', 'C5', 'M28', 'E3'], 118.58, 70.4], [['T13', 'K1', 'T11', 'R7', 'M10', 'M10', 'F2'], 120.6, 64.8] /* software and its data center share a specialization */,
  ];
  it('is what it was', () => {
    for (const [ids, total, vertical] of BEFORE) { const c = E.complexity(world(ids)); expect(c.total).toBeCloseTo(total, 9); expect(c.parts.vertical).toBeCloseTo(vertical, 9); }
  });
  it('counts a closed building as its old product', () => {
    const s = world(['M17', 'F18'], 2), was = E.complexity(s).parts.vertical;
    expect(E.switchProduct(s, s.facilities[0].id, 'M18', 'close')).toBeNull();
    expect(E.complexity(s).parts.vertical).toBe(was);
  });
  /** The charge before products were grouped, when every one was a specialization of its own. */
  const ungrouped = (ids: ProductId[]): number => {
    const made = [...new Set(ids)], types = new Set(made.map(buildingTypeOf)).size, lines = new Set(made.map((id) => buildingTypeOf(id) + RECIPES[id].tier)).size;
    return K.cuPerExtraSpecialization * (made.length - types) + K.cuPerExtraBuildingType * (lines - 1) + furtherStepLoad(new Set(made.map((id) => RECIPES[id].tier)).size);
  };
  const S = K.cuPerExtraSpecialization, P = K.cuPerExtraProduct, B = K.cuPerExtraBuildingType;
  /** What running several things adds, with the spread across industries taken out. */
  const range = (ids: ProductId[]): number => E.complexity(world(ids)).parts.vertical / (1 + K.cuSectorPenalty * (new Set(ids.map((id) => RECIPES[id].domain)).size - 1));
  it('is the old charge where no two products share a specialization, and never above it', () => {
    const makes = ALL_PRODUCT_IDS.filter((id) => !isLab(id) && !E.isExtraction(id));
    let at = 7; const next = (n: number): number => (at = (at * 48271) % 2147483647) % n;
    for (let n = 0; n < 60; n++) {
      const ids = Array.from({ length: 2 + next(6) }, () => makes[next(makes.length)]), alone = Object.fromEntries(ids.map((id) => [id, id]));
      withShared(alone, () => expect(range(ids), ids.join()).toBeCloseTo(ungrouped(ids), 9));
      expect(range(ids), ids.join()).toBeLessThanOrEqual(ungrouped(ids) + 1e-9);
      if (new Set(ids.map((id) => specializationOf(id).id)).size === new Set(ids).size) expect(range(ids), ids.join()).toBeCloseTo(ungrouped(ids), 9);
    }
  });
  it('makes a second product of a specialization lighter, and a type of building that shares one weigh like a specialization', () => {
    expect(range(['F11', 'F12'])).toBeCloseTo(P, 9); // side by side in a food plant
    expect(range(['F11', 'F12', 'F13'])).toBeCloseTo(2 * P, 9);
    expect(range(['F7', 'F8'])).toBeCloseTo(S, 9); // a ranch and a dairy farm
    expect(range(['F7', 'M16'])).toBeCloseTo(B, 9); // nothing in common
    expect(range(['M17', 'M21'])).toBeCloseTo(S, 9); // one factory type, two trades
    // A tire plant beside a motor works shares the trade; a steel mill then shares the process plants.
    expect(range(['M15', 'M7', 'M4'])).toBeCloseTo(2 * S, 9);
    // Furniture is finished goods, a second production step for the factories. Office supplies then close a circle, and add only a product.
    expect(range(['M15', 'M7', 'M21'])).toBeCloseTo(2 * S + B, 9);
    expect(range(['M15', 'M7', 'M21', 'M14'])).toBeCloseTo(2 * S + B + P, 9);
  });
  it('charges a product and its own ingredient inside one specialization as if they were two', () => {
    // Software for a media studio counts too, though other buildings use it to run the office (Drenin's ruling names the cloud group).
    for (const ids of [['T13', 'C2'], ['T3', 'T4'], ['T3', 'T4', 'T5'], ['F10', 'F15'], ['F11', 'F14'], ['F11', 'F14', 'F16'], ['M8', 'M9'], ['R3', 'R5'], ['R11', 'K4']] as ProductId[][]) expect(range(ids), ids.join()).toBeCloseTo(ungrouped(ids), 9);
    // Two ingredients of one product are one step, so the second of them weighs like any further product.
    expect(E.ownChainSteps(['F10', 'F11', 'F15'])).toBe(1);
    expect(range(['F10', 'F11', 'F15'])).toBeCloseTo(ungrouped(['F10', 'F15']) + P, 9);
    // Wafers and displays without the chips between them are no chain. Across building types the second product already weighs like a specialization.
    expect(E.ownChainSteps(['T3', 'T5'])).toBe(0);
    expect(E.ownChainSteps(['E4', 'M8'])).toBe(0);
  });
  it('has a setting for each further product, specialization and building type, which adds its count times its value', () => {
    // Seven products: the food plants work at two production steps and make one of their own ingredients, and the farm is a type of its own.
    const s = world(['F12', 'F13', 'F15', 'F12', 'F18', 'F19', 'F7', 'E6']), was = E.complexity(s).parts.vertical, k = K as unknown as Record<string, number>, sector = 1 + K.cuSectorPenalty;
    for (const [name, count] of [['cuPerExtraProduct', 2], ['cuPerExtraSpecialization', 2], ['cuPerExtraBuildingType', 3]] as const) {
      const set = k[name];
      k[name] = set + 7;
      try { expect((E.complexity(s).parts.vertical - was) / sector, name).toBeCloseTo(7 * count, 9); } finally { k[name] = set; }
    }
    expect(E.complexity(s).parts.vertical).toBe(was);
  });
});

describe('a dedicated line', () => {
  const line = (f: Facility) => f.features!.find((x) => x.id === 'dedicatedLine');
  it('fits buildings that could change to another specialization, and no others', () => {
    const fits = (id: ProductId): boolean => E.featureFits(id, 'dedicatedLine');
    for (const id of ['M22', 'M10', 'M15', 'F18', 'T13', 'C5'] as const) expect(fits(id), id).toBe(true);
    // One specialization in the type, or a site that lives off what lies under it.
    for (const id of ['F1', 'F12', 'R7', 'F7', 'F8', 'E3', 'E4', 'T11', 'K3', 'M1', 'E1', 'F9'] as const) expect(fits(id), id).toBe(false);
    withShared({ C7: 'M29' }, () => expect(fits('M29')).toBe(false)); withShared({ F13: 'F13' }, () => expect(fits('F12')).toBe(true));
    const s = world(['E3']);
    expect(E.addFeature(s, s.facilities[0].id, 'dedicatedLine')).toMatch(/cannot use/);
  });
  it('is not for computer-run companies', () => {
    const s = E.newGame(3), c = s.rivals![0], b = c.facilities.find((x) => E.featureFits(x.recipe, 'dedicatedLine'))!, was = plain(s), count = b.count;
    b.count = 1; expect(E.addFeature(c, b.id, 'dedicatedLine')).toMatch(/Computer-run/); b.count = count;
    expect(plain(s)).toBe(was);
    E.advance(s, 12);
    for (const r of s.rivals!) for (const f of r.facilities) expect(f.features?.some((x) => x.id === 'dedicatedLine') ?? false).toBe(false);
  });
  it('needs 5% fewer hours once it works, on top of automation, and the books balance from start to end', () => {
    const s = world(['M17'], 4), f = s.facilities[0];
    f.automation = 2;
    const crew = E.crewOf(f), made = E.capacityOf(f, s.tick + 1), perUnit = E.siteHoursPerUnit(f), cost = E.featureCost(s, f, 'dedicatedLine'), book = f.book;
    expect(perUnit).toBeCloseTo(E.hoursPerUnit('M17', 2), 9);
    expect(E.addFeature(s, f.id, 'dedicatedLine')).toBeNull();
    expect(f.book).toBe(book + cost);
    for (let n = 0; n < FEATURE_RULES.buildTicks; n++) { expect(E.crewOf(f)).toBe(crew); sound(s); E.advance(s, 1); }
    expect(E.crewOf(f)).toBeCloseTo(crew * FEATURE_RULES.dedicatedHours, 9);
    expect(E.crewOf(f)).toBeCloseTo(E.normalCrew('M17', 1) * (1 - K.automationHoursCut) ** 2 * 0.95, 9);
    expect(E.siteHoursPerUnit(f)).toBeCloseTo(perUnit * 0.95, 9);
    expect(E.capacityOf(f, s.tick + 1) / made).toBeCloseTo(1, 2);
    sound(s);
    const v = line(f)!.v, before = f.book;
    expect(E.removeFeature(s, f.id, 'dedicatedLine')).toBeNull();
    expect(f.book).toBe(before - v);
    expect(E.crewOf(f)).toBeCloseTo(crew, 9);
    for (let n = 0; n < FEATURE_RULES.buildTicks; n++) { sound(s); E.advance(s, 1); }
    expect(f.features).toEqual([]);
    sound(s);
  });
  it('costs a share that depends on the building type, and no other upgrade does', () => {
    const shares = Object.fromEntries(BUILDING_TYPE_IDS.map((t) => [t, costShareOf('dedicatedLine', ALL_PRODUCT_IDS.find((p) => buildingTypeOf(p) === t)!)]));
    for (const t of BUILDING_TYPE_IDS) expect(shares[t], t).toBe(t === 'cropFarm' ? 0.05 : ['store', 'foodService', 'warehouse', 'office'].includes(t) ? 0.18 : 0.08);
    for (const id of FEATURE_IDS) if (id !== 'dedicatedLine') for (const p of ALL_PRODUCT_IDS) expect(costShareOf(id, p)).toBe(FEATURES[id].costShare);
    const s = world(['F1', 'C3', 'M17', 'F18', 'T13']);
    for (const f of s.facilities) {
      expect(E.featureCost(s, f, 'dedicatedLine') / costShareOf('dedicatedLine', f.recipe)).toBeCloseTo(E.featureCost(s, f, 'computerization') / FEATURES.computerization.costShare, -2);
    }
  });
  it('adds the same share to an expansion, split between the building and its upgrades', () => {
    const s = world(['C3']), f = s.facilities[0], plain = E.upgradeCost(s, f);
    f.features = [{ id: 'signage', ticksLeft: 0, v: 1000_00 }, { id: 'dedicatedLine', ticksLeft: 0, v: 2000_00 }]; f.book += 3000_00; E.post(s.ledger, { ppe: 3000_00, cash: -3000_00 }, s.cf, 'investing');
    expect(E.featureShare(f)).toBeCloseTo(0.25 + 0.18, 9);
    const cost = E.upgradeCost(s, f), book = f.book; expect(Math.abs(cost - plain * 1.43)).toBeLessThanOrEqual(1);
    expect(E.upgrade(s, f.id)).toBeNull(); sound(s);
    expect(f.book - book).toBe(cost); expect(f.features!.map((x) => x.v)).toEqual([1000_00 + Math.round((cost * 0.25) / 1.43), 2000_00 + Math.round((cost * 0.18) / 1.43)]);
    f.buildTicksLeft = 0; const before = f.book, v = f.features![1].v;
    expect(E.removeFeature(s, f.id, 'dedicatedLine')).toBeNull(); expect(f.book).toBe(before - v); sound(s);
  });
  it('is in the estimate as in a played week', () => {
    const s = world(['M17'], 4), f = s.facilities[0];
    f.features = [{ id: 'dedicatedLine', ticksLeft: 0, v: 0 }];
    const site = { district: f.land!.district, tenure: 'rent' as const }, est = (dedicated: boolean) => E.estimate(s, 'M17', 1, 100, false, 0, 0, 1, { ...site, dedicated }), a = est(false), b = est(true);
    expect(b.wages / a.wages).toBeCloseTo(FEATURE_RULES.dedicatedHours, 9);
    expect(b.capex - a.capex).toBe(E.featureCost(s, f, 'dedicatedLine'));
    expect(b.pretax).toBeGreaterThan(a.pretax);
    const paid = s.ledger.wages;
    E.advance(s, 1);
    expect(Math.abs((s.ledger.wages - paid) / b.wages - 1)).toBeLessThan(0.02);
  });
  it('keeps the building in its specialization until the works to take it out are over', () => {
    const s = world(['M17'], 4), f = s.facilities[0];
    const shut = (like: RegExp): void => {
      const was = plain(s);
      for (const route of ['pay', 'close'] as const) expect(E.switchProduct(s, f.id, 'M18', route)).toMatch(like);
      expect(plain(s)).toBe(was);
      expect(E.switchPreview(s, f.id, 'M18')).toMatchObject({ ok: false, reason: expect.stringMatching(like) });
      for (const g of E.switchOptions(s, f.id)) for (const p of g.products) expect(p).toMatchObject({ ok: false, reason: expect.stringMatching(like) });
    };
    expect(E.addFeature(s, f.id, 'dedicatedLine')).toBeNull();
    const ties = new RegExp(`^Its ${FEATURES.dedicatedLine.name} ties it to ${RECIPES.M17.name}\\. Take the upgrade out first$`);
    shut(ties);
    E.advance(s, FEATURE_RULES.buildTicks);
    shut(ties);
    expect(E.switchPreview(s, f.id, 'M4')).toMatchObject({ reason: expect.stringMatching(/kind of building/) });
    // A swap would clear it at once and let the building out early.
    expect(E.addFeature(s, f.id, 'machineRoom', 'dedicatedLine')).toMatch(/cannot be swapped/);
    expect(E.removeFeature(s, f.id, 'dedicatedLine')).toBeNull();
    for (let left = FEATURE_RULES.buildTicks; left > 0; left--) { shut(new RegExp(`still being taken out, ${left} wk left`)); E.advance(s, 1); }
    expect(E.switchProduct(s, f.id, 'M18', 'pay')).toBeNull();
    expect(f.recipe).toBe('M18');
    sound(s);
  });
  it('stays through a change inside the specialization, which is free as ever', () => withShared({ M18: 'M17' }, () => {
    const s = world(['M17'], 4), f = s.facilities[0];
    expect(E.addFeature(s, f.id, 'dedicatedLine')).toBeNull();
    expect(going(s, f, 'M18').lost.features).toEqual([]);
    E.advance(s, FEATURE_RULES.buildTicks);
    const cash = s.ledger.cash, v = line(f)!.v, p = going(s, f, 'M18');
    expect(p.after.wages / E.estimate(s, 'M18', p.level.to, 100, true).wages).toBeCloseTo(FEATURE_RULES.dedicatedHours, 9);
    expect(E.switchProduct(s, f.id, 'M18')).toBeNull();
    expect([f.recipe, s.ledger.cash, line(f)!.v]).toEqual(['M18', cash, v]);
    expect(E.featureLive(f, 'dedicatedLine')).toBe(true);
    expect(E.switchPreview(s, f.id, 'M19')).toMatchObject({ ok: false, reason: expect.stringContaining('ties it to') });
    E.advance(s, 1);
    sound(s);
  }));
  it('stays in a building type that has come to hold one specialization, through a free change', () => {
    const s = world(['F12'], 4), f = s.facilities[0];
    withShared({ F13: 'F13' }, () => expect(E.addFeature(s, f.id, 'dedicatedLine')).toBeNull());
    expect(going(s, f, 'F11').lost.features).toEqual([]);
    const v = line(f)!.v; expect(E.switchProduct(s, f.id, 'F11')).toBeNull(); expect(line(f)!.v).toBe(v);
    E.advance(s, FEATURE_RULES.buildTicks); expect(E.featureLive(f, 'dedicatedLine')).toBe(true);
    expect(E.removeFeature(s, f.id, 'dedicatedLine')).toBeNull(); sound(s);
  });
  it('cannot go in while the building is closed for retooling', () => {
    const s = world(['M17'], 4), f = s.facilities[0];
    expect(E.switchProduct(s, f.id, 'M18', 'close')).toBeNull();
    const was = plain(s);
    expect(E.addFeature(s, f.id, 'dedicatedLine')).toMatch(/closed for retooling/);
    expect(plain(s)).toBe(was);
    E.advance(s, K.retool.closeTicks);
    expect(E.addFeature(s, f.id, 'dedicatedLine')).toBeNull();
  });
});
