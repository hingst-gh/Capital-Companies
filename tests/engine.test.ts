import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ALL_PRODUCT_IDS, RECIPES, validateRecipeCatalog } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { K, wearRateAt } from '../src/data/constants.ts';
import { TRANSPORT } from '../src/data/transport.ts';
import {
  ACCOUNTS, advance, advanceTick, assertBalanced, build as buildEmpty, dateOf, inject, newGame, newLedger, payDividend, payTaxes,
  post, runBot, setAskOffset, strategies, totalAssets, totalLiabilities, equity, borrow, repay, divest, upgrade,
} from '../src/engine/index.ts';
import { bestCityFor, newWorld, ownWork, upgradeSave } from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { entrantPrice, soldAgainstImports, buildBrief, populationTarget, priceOf, priceIn, fundamental } from '../src/engine/index.ts';
import { setAskPrice, setCityAskOffset, sellUnitPriceIn, setMarketing, companiesOf, setAllowImport, setDirect, setShelf, shelfStockCost, shelfUnitPrice, shelfGoing, directUnitPrice, sellUnitPrice, trailing } from '../src/engine/index.ts';
import { isStore, merchOf, priceCurveOf, willingAt } from '../src/data/retail.ts';
import { holdingsOf, keyOf, qualityMult } from '../src/engine/index.ts';
import { LAND, landRef } from '../src/data/land.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { shelfRef, storeThroughput, adminRateAt, goodMarginQuote, storeOutlook, inputOffers, setBuyLimit, buyLimitOf, offerPasses, parTargets, parWeeksOf, setParWeeks, setStockAuto, weeklyNeeds, laborValueAt, complexity, policyOf, setStockWeeks, parcelCostPerUnit, freightPerUnit, householdDemand, householdSpending, livingCosts, refreshEconomy, sellDepth, sellableIn, sellsLocally } from '../src/engine/index.ts';
import { setMachineLimits, setReplaceBelow, replaceMachines, tradeInValue, importUnitPrice, machineQuote, machineHoursFactor, machineHours, marketValue, creditLimit, exchangeQuality, naturalQuality, machineHoursCap, workingMachines, sellMachine, machineResaleValue, setSaas, unitsPerMachine, valueOf, setMachineWant, poolMachines, equipmentQuote, estimate as estimateOf, nextBuildCost as shellPrice, machineCount, machineLifeHours, machineQuality, normalMachines, weeklyWear, automate, automationCost, capacityOf, configure, headcount, hoursPerUnit, maxWeeklyHours, floorAreaM2, maxEmployees, normalCrew, siteResult, staffOutputFactor, weeklyHours, weeklyWages } from '../src/engine/index.ts';

function checkInvariants(s: GameState): void {
  assertBalanced(s.ledger);
  for (const a of ACCOUNTS) expect(Number.isSafeInteger(s.ledger[a])).toBe(true);
  expect(totalAssets(s.ledger)).toBe(totalLiabilities(s.ledger) + equity(s.ledger));
  let invCost = 0;
  for (const h of Object.values(s.inv)) {
    expect(h.qty).toBeGreaterThanOrEqual(0);
    expect(h.cost).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(h.quality)).toBe(true);
    invCost += h.cost;
  }
  // Every unit of stock is in exactly one city.
  for (const [id, at] of Object.entries(s.invAt ?? {})) { for (const n of at!) expect(n).toBeGreaterThanOrEqual(0); expect(at!.reduce((x, y) => x + y, 0)).toBe(s.inv[id as ProductId]?.qty ?? 0); }
  // Crops in the ground are stock that has not been harvested yet.
  for (const f of s.facilities) for (const l of f.crop ?? []) { expect(l.qty).toBeGreaterThanOrEqual(0); expect(l.cost).toBeGreaterThanOrEqual(0); invCost += l.cost; }
  for (const f of s.facilities) { if (f.reserve !== undefined) expect(f.reserve).toBeGreaterThanOrEqual(0); if (f.soil !== undefined) { expect(f.soil).toBeGreaterThanOrEqual(K.soilMin - 1e-9); expect(f.soil).toBeLessThanOrEqual(1); } }
  for (const h of Object.values(s.wip ?? {})) { expect(h.qty).toBeGreaterThanOrEqual(0); expect(h.cost).toBeGreaterThanOrEqual(0); invCost += h.cost; }
  expect(s.ledger.inventory).toBe(invCost);
  // Buildings, the sea and air lanes and the ports and airfields the company runs make up its fixed assets.
  const lanes = [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])].filter((l) => l.owner === keyOf(s));
  expect(s.ledger.ppe).toBe(s.facilities.reduce((x, f) => x + f.book, 0) + lanes.reduce((x, l) => x + l.book, 0));
  expect(s.ledger.accumDep + s.facilities.reduce((x, f) => x + f.accumDep, 0) + lanes.reduce((x, l) => x + l.accumDep, 0)).toBe(0);
  // Land is carried at what was paid for it, and no holding is ever negative.
  const lots = holdingsOf(s);
  expect(s.ledger.land).toBe(lots.reduce((x, h) => x + h.land.cost, 0));
  for (const { land } of lots) for (const n of [land.owned, land.rented, land.cost, land.rent]) expect(n).toBeGreaterThanOrEqual(0);
  expect(s.ledger.cash).toBe(s.cf.operating + s.cf.investing + s.cf.financing);
  expect(s.ledger.cash).toBeGreaterThanOrEqual(0);
  for (const f of s.facilities) {
    expect(f.condition).toBeGreaterThanOrEqual(0);
    expect(f.condition).toBeLessThanOrEqual(1);
    expect(Number.isFinite(f.lastQuality)).toBe(true);
  }
  for (const p of Object.values(s.market.price)) expect(p).toBeGreaterThan(0);
}

/** Builds and sets the building to hold a normal machine set, as a player would on the build screen. */
function build(s: GameState, recipe: Parameters<typeof buildEmpty>[1], city?: number): ReturnType<typeof buildEmpty> {
  const r = buildEmpty(s, recipe, city);
  if (r === null) { const f = s.facilities[s.facilities.length - 1]; setMachineWant(s, f.id, normalMachines(f.recipe, f.level)); }
  return r;
}
/** The quality at which a machine carries exactly its rated hours. */
const RQ = K.machineRatedQ;
/** Puts a building's machines at one quality. */
function machinesAt(f: GameState['facilities'][number], q: number, n = normalMachines(f.recipe, f.level)): void {
  f.machines = [{ n, q }];
  poolMachines(f);
}
import { wearSoil, qualityWeightsOf, buildCostCents, usesMachines, soilYield, peakerUnits, setSoilCare, prospect, setPeaker, growthTicks, soilOf, cropInGround, reserveLeft, depositGrade, reserveFactor, prospectCost, seasonalDemand, soilUpkeepShare, depletionCapexShare, averageReserve, capacityOf as capacityNow, weeklyWages as wagesNow } from '../src/engine/index.ts';
const runAlone = promisify(execFile);

describe('catalog and tuning', () => {
  it('the designer catalog validates', () => {
    expect(validateRecipeCatalog()).toEqual({ valid: true, errors: [] });
  });
  it('every tuned recipe has usable numbers', () => {
    const T = tunedRecipes();
    for (const id of ALL_PRODUCT_IDS) {
      const t = T[id];
      expect(t.capacityMilli).toBeGreaterThan(0);
      expect(t.fteTenths).toBeGreaterThan(0);
      expect(t.tunedShare).toBeLessThanOrEqual(K.maxMaterialShare + 1e-9);
      for (const i of t.inputs) {
        expect(i.qty).toBeGreaterThan(0);
        expect(RECIPES[i.productId]).toBeDefined();
      }
    }
  });
});

describe('ledger and calendar', () => {
  it('rejects unbalanced and fractional entries', () => {
    const l = newLedger();
    expect(() => post(l, { cash: 100, revenue: -99 })).toThrow();
    expect(() => post(l, { cash: 0.5, revenue: -0.5 })).toThrow();
    post(l, { cash: 100, revenue: -100 });
    assertBalanced(l);
  });
  it('maps ticks to weeks, months, seasons and years', () => {
    expect(dateOf(1)).toMatchObject({ year: 1, month: 1, week: 1, seasonName: 'Spring' });
    expect(dateOf(4)).toMatchObject({ month: 1, week: 4 });
    expect(dateOf(13)).toMatchObject({ month: 4, seasonName: 'Summer' });
    expect(dateOf(48)).toMatchObject({ year: 1, month: 12, week: 4, seasonName: 'Winter' });
    expect(dateOf(49)).toMatchObject({ year: 2, month: 1, week: 1, seasonName: 'Spring' });
  });
});

describe('corporate veil', () => {
  it('moves cash between founder and company only through injections and dividends', () => {
    const s = newGame();
    const total = () => s.personal.cash + s.ledger.cash;
    const before = total();
    expect(inject(s, 10_000_00)).toBeNull();
    expect(payDividend(s, 4_000_00)).toBeNull();
    expect(total()).toBe(before);
    expect(inject(s, s.personal.cash + 1)).not.toBeNull();
    expect(payDividend(s, s.ledger.cash + 1)).not.toBeNull();
    checkInvariants(s);
  });
});

describe('catalog latency', () => {
  it('publishes a new ask for the next cycle only', () => {
    const s = newGame();
    build(s, 'F1');
    setAskOffset(s, 'F1', -0.1);
    expect(s.policy.F1!.askOffset).toBe(0);
    advanceTick(s);
    expect(s.policy.F1!.askOffset).toBe(-0.1);
    expect(s.policy.F1!.pendingAskOffset).toBeNull();
  });
});

describe('tax float', () => {
  it('accrues without touching cash, locks at year end and converts to a loan after the grace window', () => {
    const s = newGame();
    build(s, 'F18');
    advance(s, 47);
    const owed = -s.ledger.taxesPayable;
    expect(owed).toBeGreaterThan(0);
    expect(s.ledger.taxesDuePriorYear).toBe(0);
    advance(s, 1);
    expect(-s.ledger.taxesDuePriorYear).toBeGreaterThanOrEqual(owed);
    expect(s.tax.graceTicksLeft).toBe(12);
    const due = -s.ledger.taxesDuePriorYear;
    advance(s, 11);
    expect(-s.ledger.taxesDuePriorYear).toBe(due);
    expect(s.ledger.taxLoan).toBe(0);
    advance(s, 1);
    expect(s.ledger.taxesDuePriorYear).toBe(0);
    expect(-s.ledger.taxLoan).toBe(due + Math.round(due * K.taxLoanFee));
    expect(s.taxLoan.rate).toBeCloseTo(K.baseRate + K.taxLoanSpread);
    advance(s, 40);
    expect(payTaxes(s)).toBeNull();
    advance(s, 8);
    expect(s.ledger.taxLoan).toBe(0);
    checkInvariants(s);
  });
  it('lets the founder settle the bill by hand inside the window', () => {
    const s = newGame();
    build(s, 'F18');
    advance(s, 50);
    const cash = s.ledger.cash;
    const due = -s.ledger.taxesDuePriorYear;
    expect(payTaxes(s)).toBeNull();
    expect(s.ledger.cash).toBe(cash - due);
    advance(s, 12);
    expect(s.ledger.taxLoan).toBe(0);
  });
});

describe('actions', () => {
  it('keeps the books balanced through build, upgrade, borrow, repay and divest', () => {
    const s = newGame();
    expect(build(s, 'F1')).toBeNull();
    advance(s, 6);
    expect(upgrade(s, s.facilities[0].id)).toBeNull();
    expect(borrow(s, 20_000_00)).toBeNull();
    expect(repay(s, 5_000_00)).toBeNull();
    advance(s, 6);
    expect(divest(s, s.facilities[0].id)).toBeNull();
    checkInvariants(s);
    expect(s.ledger.ppe).toBe(0);
    expect(s.ledger.accumDep).toBe(0);
    expect(build(s, 'K3')).not.toBeNull();
  });
});

describe('long-run simulation', () => {
  it('holds every invariant for 480 ticks under an expanding player', () => {
    const s = newGame(7);
    const strat = strategies.manager(true);
    // It runs out of money and starts again now and then, so its size in the last week says little.
    let most = 0;
    for (let t = 0; t < 480; t++) {
      strat(s);
      advanceTick(s);
      checkInvariants(s);
      most = Math.max(most, s.facilities.length);
    }
    expect(most).toBeGreaterThan(2);
  });
  it('holds invariants for a company that runs itself into the ground', () => {
    const s = newGame(3);
    const strat = strategies.neglect('F18');
    for (let t = 0; t < 300; t++) {
      strat(s);
      advanceTick(s);
      checkInvariants(s);
    }
  });
  it('is deterministic for a given seed', () => {
    const a = runBot('a', strategies.manager(true), 200, { seed: 5 }).state;
    const b = runBot('b', strategies.manager(true), 200, { seed: 5 }).state;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('balance', () => {
  it('gives a good nobody else in the realm makes a steady price, and the outside book pays no more than the import costs', () => {
    const capex = RECIPES.M25.baseFacilityCapexCents, opts = { personalCash: capex * 3, injection: capex * 2, spans: 1000 };
    const base = strategies.standalone('M25');
    const ratios: number[] = [];
    let preview: ReturnType<typeof estimateOf> | undefined;
    const calm = runBot('calm', (s) => {
      if (s.tick === 0) {
        preview = estimateOf(s, 'M25', 1, 100, true, 0, 0);
        const rival = estimateOf({ ...s, realmMakers: { ...s.realmMakers, M25: true } }, 'M25', 1, 100, true, 0, 0);
        expect(rival.early).toBeUndefined();
        // A building that already stands earns the premium today, so it is judged on it and has nothing to name apart.
        const standing = estimateOf(s, 'M25', 1, 100, false, 0, 0);
        expect(standing.early).toBeUndefined();
        expect(standing.weeklyRevenue).toBeGreaterThan(estimateOf({ ...s, realmMakers: { ...s.realmMakers, M25: true } }, 'M25', 1, 100, false, 0, 0).weeklyRevenue);
      }
      base(s);
      if (s.tick >= 6) ratios.push(priceOf(s, 'M25') / fundamental('M25', s.tick + 1));
    }, 30, opts).state;
    // Its own sales are not read as a shortage: the going price stays at the catalog price, where it used to climb a fifth.
    for (const r of ratios) { expect(r).toBeGreaterThan(0.95); expect(r).toBeLessThan(1.02); }
    expect(calm.facilities[0].lastUtil).toBeGreaterThan(0.95);
    // The preview before building is at the price a competitor would set, and names the better years before one opens apart.
    expect(preview!.early!.premium).toBeCloseTo(K.importParityPremium, 9);
    expect(preview!.early!.roic).toBeGreaterThan(preview!.roic);
    expect(preview!.roic).toBeGreaterThan(0);
    // Asking half as much again used to sell everything; now it sells nothing.
    let sold = 0;
    runBot('greedy', (s) => { base(s); if (s.tick === 10) setAskOffset(s, 'M25', 0.5); if (s.tick >= 14) sold += s.flows.M25?.sold ?? 0; }, 24, opts);
    expect(sold).toBe(0);
  });
  it('flags the same goods as made by nobody at tick 0 as at tick 1', () => {
    const s = newGame(1);
    const open = () => ALL_PRODUCT_IDS.filter((id) => soldAgainstImports(s, id));
    const before = open(), buses = soldAgainstImports(s, 'M30');
    expect(s.realmMakers).toBeUndefined();
    advanceTick(s);
    // Computer-run companies make city buses, so week 0 must not call them an open field.
    expect(buses).toBe(false); expect(soldAgainstImports(s, 'M30')).toBe(buses);
    expect(before.length).toBeGreaterThan(0); expect(open()).toEqual(before);
  });
  it('entrantPrice quotes a good nobody makes without touching the realm, and is null where the computer runs nobody', () => {
    const s = newGame(1), was = JSON.stringify(s);
    expect(entrantPrice(s, 'M25', 0)).toBeGreaterThan(0);
    expect(JSON.stringify(s)).toBe(was);
    const alone = { ...s, rivals: [] };
    expect(entrantPrice(alone, 'M25', 0)).toBeNull();
    expect(estimateOf(alone, 'M25', 1, 100, true, 0, 0).early).toBeUndefined();
  });
  it('every recipe earns a positive, bounded return when run alone for five years', async () => {
    // Every third recipe: a full realm of rivals makes each five-year run slow. The runs are independent, so they are played four at a
    // time in processes of their own (tests/standaloneRun.ts); one after another they took over four minutes.
    const ids = ALL_PRODUCT_IDS.filter((_, i) => i % 3 === 0), lanes = 4;
    const parts = await Promise.all(Array.from({ length: lanes }, (_, lane) => runAlone(process.execPath, [fileURLToPath(new URL('./standaloneRun.ts', import.meta.url)), ...ids.filter((_, i) => i % lanes === lane)], { maxBuffer: 1 << 20 })));
    const got: Record<string, number> = Object.assign({}, ...parts.map((x) => JSON.parse(x.stdout) as Record<string, number>));
    expect(Object.keys(got).sort()).toEqual([...ids].sort());
    const all: number[] = [];
    for (const id of ids) {
      const avg = got[id];
      // With rivals in every market the return is set by supply and demand, so the band is wide.
      expect(avg, id).toBeGreaterThan(-0.12);
      expect(avg, id).toBeLessThan(0.6);
      all.push(avg);
    }
    all.sort((x, y) => x - y);
    expect(all[all.length >> 1]).toBeGreaterThan(0.05);
    expect(all[all.length >> 1]).toBeLessThan(0.2);
  }, 400_000);
  it('rewards attentive play over copy-paste expansion, and punishes neglect', () => {
    // A world in which a café's preview passes the bots' hurdle in time for a chain to grow. In world 1 it does not before the eighth year, and there is nothing to neglect.
    const start = { seed: 4 };
    const manager = runBot('m', strategies.manager(true), 480, start);
    const spam = runBot('s', strategies.horizontal('F18'), 480, start);
    const neglect = runBot('n', strategies.neglect('F18'), 480, start);
    // Rivals now price from cost at a fixed return, so margins are thinner and the manager's lead is smaller than it was.
    expect(manager.netWorth[10]).toBeGreaterThan(spam.netWorth[10] * 1.15);
    expect(spam.netWorth[10]).toBeGreaterThan(spam.netWorth[0]);
    // A neglected machine keeps its hours but not its quality, and is bought again at full price when it breaks.
    for (const r of [spam, neglect]) expect(r.state.facilities.length).toBeGreaterThan(2);
    expect(neglect.netWorth[10]).toBeLessThan(spam.netWorth[10] * 0.9);
    // Slow on purpose: it plays three ten-year companies, in a world that now runs every human company's weekly loop.
  }, 180_000);
  it('has the attentive player keep a store staffed: its trade follows its open shelf space', () => {
    // Cutting the crew because shelves are partly idle only makes the store sell less, and it is as idle as before.
    const r = runBot('store', strategies.manager(false, (id) => id === 'C3'), 96, { personalCash: 700_000_00, injection: 650_000_00 });
    const stores = r.state.facilities.filter((f) => f.buildTicksLeft === 0 && f.lastUtil > 0);
    expect(stores.length).toBeGreaterThan(0);
    for (const f of stores) expect(f.staffPct).toBeGreaterThanOrEqual(100);
  }, 180_000);
});

describe('per-building results', () => {
  it('charges each direct cost to exactly one building and leaves overhead at company level', () => {
    const s = newGame(11);
    expect(build(s, 'F1')).toBeNull();
    expect(build(s, 'F1')).toBeNull();
    advance(s, 96);
    const all = s.facilities.map((f) => siteResult(s, f, 0, s.tick));
    const sum = (k: 'wages' | 'maintenance' | 'depreciation' | 'propertyTax') => all.reduce((x, r) => x + r[k], 0);
    expect(sum('wages')).toBe(s.ledger.wages);
    expect(sum('maintenance')).toBe(s.ledger.maintenance);
    expect(sum('depreciation')).toBe(s.ledger.depreciation);
    expect(sum('propertyTax')).toBe(s.ledger.propertyTax);
    for (const r of all) {
      expect(r.output).toBeGreaterThan(0);
      expect(r.contribution).toBe(r.output - r.directCost);
      expect(Number.isInteger(r.contribution)).toBe(true);
    }
  });
  it('splits a building into periods that add back to the whole', () => {
    const s = newGame(11);
    build(s, 'F1');
    advance(s, 48);
    const f = s.facilities[0];
    const parts = [0, 12, 24, 36].map((t) => siteResult(s, f, t, t + 12).contribution);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(siteResult(s, f, 0, 48).contribution);
  });
});

describe('Employees and the staffing curve', () => {
  it('gives no output with no Employees, normal output at the normal crew, and peaks at about 133%', () => {
    expect(staffOutputFactor('F1', 0)).toBe(0);
    expect(staffOutputFactor('F1', 100)).toBeCloseTo(1, 10);
    const peak = staffOutputFactor('F1', 133);
    expect(peak).toBeGreaterThan(1.15);
    for (const pct of [10, 50, 100, 120, 150, 200, 250]) expect(staffOutputFactor('F1', pct)).toBeLessThanOrEqual(peak + 1e-9);
  });
  it('makes very thin crews nearly useless and overstaffing harmful', () => {
    expect(staffOutputFactor('F1', 25)).toBeLessThan(0.15);
    expect(staffOutputFactor('F1', 50)).toBeLessThan(0.5);
    expect(staffOutputFactor('F1', 200)).toBeLessThan(staffOutputFactor('F1', 133));
    expect(staffOutputFactor('F1', 250)).toBeLessThan(staffOutputFactor('F1', 100));
  });
  it('charges wages in proportion to Employees and respects a per-recipe curve', () => {
    const s = newGame(5);
    build(s, 'F1');
    advance(s, 4);
    const f = s.facilities[0];
    const base = weeklyWages(f);
    configure(s, f.id, { staffPct: 150 });
    expect(Math.abs(weeklyWages(f) - base * 1.5)).toBeLessThanOrEqual(1);
    configure(s, f.id, { staffPct: 9999 });
    expect(f.staffPct).toBe(K.staffMaxPct);
    K.staffCurves.F1 = { peak: 2, width: 0.3 };
    expect(staffOutputFactor('F1', 200)).toBeGreaterThan(staffOutputFactor('F1', 133));
    delete K.staffCurves.F1;
  });
});

describe('hours per unit', () => {
  it('ties Employees to output: hours per unit x normal output = normal crew x hours per Employee', () => {
    const T = tunedRecipes();
    for (const id of ALL_PRODUCT_IDS) {
      const hours = hoursPerUnit(id) * (T[id].capacityMilli / 1000);
      expect(hours / (normalCrew(id, 1) * K.hoursPerEmployeeWeek)).toBeCloseTo(1, 2);
      expect(hoursPerUnit(id)).toBeGreaterThan(0);
    }
  });
});

describe('automation and the hours cap', () => {
  it('cuts hours per unit and wages without changing output, and keeps the books balanced', () => {
    const s = newGame(9);
    build(s, 'F18');
    advance(s, 4);
    const f = s.facilities[0];
    // Hours are what automation cuts; the city's wage rate moves a little from week to week, so compare at the same rate.
    const wages = weeklyWages(f) / f.wageRate!, cap = capacityOf(f, s.tick + 1), book = f.book;
    expect(automate(s, f.id)).toBeNull();
    expect(f.book).toBe(book + automationCost('F18', 1));
    advance(s, K.automationTicks);
    expect(weeklyWages(f) / f.wageRate! / (wages * (1 - K.automationHoursCut))).toBeCloseTo(1, 3);
    expect(hoursPerUnit('F18', 1)).toBeCloseTo(hoursPerUnit('F18') * (1 - K.automationHoursCut), 9);
    expect(Math.abs(capacityOf(f, s.tick + 1) - cap)).toBeLessThan(cap * 0.05);
    assertBalanced(s.ledger);
    for (let i = 1; i < K.automationMaxLevel; i++) { expect(automate(s, f.id)).toBeNull(); advance(s, K.automationTicks); }
    expect(automate(s, f.id)).toBe('Already fully automated');
  });
  it('lets a building hold only as many hours as its size allows', () => {
    const s = newGame(9);
    build(s, 'F18');
    advance(s, 4);
    const f = s.facilities[0];
    configure(s, f.id, { staffPct: 100000 });
    expect(weeklyHours(f)).toBeLessThanOrEqual(maxWeeklyHours(f) + 1e-9);
    expect(floorAreaM2('F18', 2)).toBeCloseTo(2 * floorAreaM2('F18', 1), 9);
    expect(maxEmployees(f) * K.personalSpaceM2).toBeCloseTo(floorAreaM2(f.recipe, f.level), 9);
    expect(headcount(f)).toBeCloseTo(normalCrew('F18', 1) * K.staffMaxPct / 100, 9);
  });
});

describe('machines', () => {
  it('wears by hours of operation per machine, so more machines wear slower', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    machinesAt(f, RQ);
    const before = weeklyWear(f, 1);
    expect(before).toBeCloseTo(wearRateAt(RQ / K.marketQuality), 9);
    const book = f.book;
    expect(setMachineWant(s, f.id, n + 1)).toBeNull();
    advance(s, 1);
    expect(machineCount(f)).toBeCloseTo(n + 1, 6);
    expect(f.book).toBeGreaterThan(book);
    machinesAt(f, RQ, n + 1);
    expect(weeklyWear(f, 1)).toBeCloseTo((before * n) / (n + 1), 9);
    expect(weeklyWear(f, 0.5)).toBeCloseTo(weeklyWear(f, 1) / 2, 9);
    expect(setMachineWant(s, f.id, n * K.machineMaxMultiple + 1)).not.toBeNull();
    assertBalanced(s.ledger);
  });
  it('caps worked hours at what the working machines carry, and breaks machines as they wear', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    machinesAt(f, RQ);
    const normal = capacityOf(f, s.tick);
    // More crew than machines makes nothing more.
    configure(s, f.id, { staffPct: 130 });
    expect(capacityOf(f, s.tick)).toBe(normal);
    // Another machine lets more of the crew work.
    const hours = machineHoursCap(f);
    machinesAt(f, RQ, n + 1);
    expect(machineHoursCap(f)).toBeGreaterThan(hours);
    expect(capacityOf(f, s.tick)).toBeGreaterThan(normal);
    // One number, its quality, sets the hours a machine carries: a worn or basic one less, a better or newer one more.
    configure(s, f.id, { staffPct: 100 });
    machinesAt(f, RQ / 2);
    expect(workingMachines(f)).toBeCloseTo(machineCount(f) * Math.pow(0.5, K.machineHoursExp), 6);
    expect(capacityOf(f, s.tick)).toBeLessThan(normal);
    machinesAt(f, 80);
    expect(workingMachines(f)).toBeCloseTo(machineCount(f) * machineHours(80), 6);
    expect(machineHours(80)).toBeGreaterThan(machineHours(K.marketQuality));
    machinesAt(f, K.marketQuality);
    expect(workingMachines(f)).toBeGreaterThan(machineCount(f));
    expect(capacityOf(f, s.tick)).toBe(normal);
    machinesAt(f, 0);
    expect(workingMachines(f)).toBe(0);
    expect(capacityOf(f, s.tick)).toBe(0);
    checkInvariants(s);
  });
  it('wears and repairs each machine on its own while the building shows the pooled average', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    // A worn or basic machine group beside a better one. A save from when a machine had a grade and a condition folds into the one number.
    f.machines = [{ n, q: 40, c: 0.5 }, { n, q: 80 }];
    poolMachines(f);
    expect(f.machines.map((m) => m.q)).toEqual([20, 80]);
    expect(f.machineQ).toBeCloseTo(50, 9);
    // Each machine counts for itself in the hours carried.
    expect(workingMachines(f)).toBeCloseTo(n * machineHours(20) + n * machineHours(80), 9);
    expect(machineHoursFactor(f)).toBeCloseTo((machineHours(20) + machineHours(80)) / 2, 9);
    // Each wears from where it stands, the lower one faster, and upkeep only slows both.
    setMachineWant(s, f.id, 2 * n);
    setReplaceBelow(s, f.id, 0);
    advance(s, 1);
    const qs = f.machines!.map((m) => m.q).sort((a, b) => a - b);
    expect(qs.length).toBe(2);
    expect(qs[0]).toBeLessThan(20);
    expect(qs[1]).toBeLessThan(80);
    expect(20 - qs[0]).toBeGreaterThan(80 - qs[1]);
    expect(machineCount(f)).toBeCloseTo(2 * n, 6);
    checkInvariants(s);
  });
  it('goes up without machines, makes nothing until told how many to hold, and prices them into the estimate', () => {
    const s = newGame(4);
    const e = estimateOf(s, 'F18', 1, 100, true, 0, 0);
    const quote = equipmentQuote(s, 'F18', 1, 0)!;
    // The expected machine cost is the machine the building would buy first today: the best value on offer.
    expect(e.machines).toBe(quote.cost);
    expect(e.machineQ).toBe(quote.quality);
    const per = quote.cost / normalMachines('F18', 1);
    const first = inputOffers(s, RECIPES.F18.maintenanceOemId, 0).find((o) => o.left > 0)!;
    expect(valueOf(Math.round(normalMachines('F18', 1) * unitsPerMachine('F18', 1) * 1000), first.unit + first.freight)).toBe(quote.cost);
    expect(per).toBeGreaterThan(0);
    expect(quote.quality).toBeGreaterThan(K.machineReplaceBelow);
    expect(e.capex).toBe(shellPrice(s, 'F18', 0) + quote.cost);
    const cash = s.ledger.cash;
    expect(buildEmpty(s, 'F18', 0)).toBeNull();
    expect(cash - s.ledger.cash).toBe(e.capex - e.machines);
    advance(s, K.buildTicks + 2);
    const f = s.facilities[0];
    expect(machineCount(f)).toBe(0);
    expect(f.lastUtil).toBe(0);
    expect(s.exceptions.some((x) => x.facilityId === f.id && /no machines/.test(x.text))).toBe(true);
    // Set the machine count and it buys them at the week's close and starts work.
    const book = f.book;
    expect(setMachineWant(s, f.id, normalMachines('F18', 1))).toBeNull();
    advance(s, 2);
    expect(machineCount(f)).toBeCloseTo(normalMachines('F18', 1), 6);
    expect(f.book).toBeGreaterThan(book);
    expect(f.lastUtil).toBeGreaterThan(0);
    checkInvariants(s);
  });
  it('buys machines and parts from real offers under the building\'s own quality and price limits', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    // A machine at the rated quality carries its rated hours; a better one more, a worn one less.
    setReplaceBelow(s, f.id, 0);
    machinesAt(f, RQ);
    expect(machineHoursFactor(f)).toBeCloseTo(1, 9);
    machinesAt(f, 80);
    expect(machineHoursFactor(f)).toBeCloseTo(Math.pow(80 / RQ, K.machineHoursExp), 9);
    // Machines are no part of product quality any more: worn or fine, the building makes the same quality.
    machinesAt(f, 50); advance(s, 1); const q1 = f.lastQuality;
    machinesAt(f, 20); f.maintFloor = 0; advance(s, 1);
    expect(f.lastQuality).toBeCloseTo(q1, 0);
    f.maintFloor = K.defaultUpkeep;
    expect(naturalQuality('F18')).toBeGreaterThan(0);
    // A target quality nobody offers: no machine and no parts, so the machines wear as if neglected.
    machinesAt(f, 40);
    expect(setMachineLimits(s, f.id, { minQ: 95 })).toBeNull();
    expect(machineQuote(s, f)).toBeNull();
    setMachineWant(s, f.id, n + 1);
    const parts = s.ledger.maintenance;
    advance(s, 14);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    expect(s.ledger.maintenance).toBe(parts);
    expect(f.machineQ).toBeLessThan(40);
    // With the limit cleared, parts are bought again. They slow the wear; they do not undo it.
    setMachineLimits(s, f.id, { minQ: null });
    setMachineWant(s, f.id, n);
    machinesAt(f, 30);
    const quote = machineQuote(s, f)!;
    expect(quote.cost).toBeGreaterThan(0);
    advance(s, 2);
    expect(s.ledger.maintenance).toBeGreaterThan(parts);
    expect(f.machineQ).toBeLessThan(30);
    // A max price under every offer does the same as an impossible quality.
    setMachineLimits(s, f.id, { maxPrice: 1 });
    expect(machineQuote(s, f)).toBeNull();
    checkInvariants(s);
  });
  it('lets an office rent SaaS seats to stretch its computers, as a top-up and never in their place', () => {
    const s = newGame(4, { personalCash: 5_000_000_00, injection: 3_000_000_00 });
    build(s, 'T13');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    machinesAt(f, RQ);
    const normal = capacityOf(f, s.tick);
    // More crew than the computers carry makes nothing more, until seats are rented for the extra hours.
    configure(s, f.id, { staffPct: 130 });
    expect(capacityOf(f, s.tick)).toBe(normal);
    expect(setSaas(s, f.id, 80)).toBeNull();
    expect(f.saasPct).toBe(K.saasMaxTopUp * 100);
    const upkeep = s.ledger.maintenance;
    advance(s, 1);
    machinesAt(f, RQ);
    expect(f.saasLive).toBeGreaterThan(0);
    expect(s.ledger.maintenance).toBeGreaterThan(upkeep);
    expect(capacityOf(f, s.tick)).toBeGreaterThan(normal);
    // Seats come in tenths, so the hours carried land just at or above the crew's.
    const base = normalCrew('T13', 1) * K.hoursPerEmployeeWeek;
    expect(machineHoursCap(f)).toBeGreaterThan(base * 1.29);
    expect(machineHoursCap(f)).toBeLessThan(base * 1.36);
    // A normal crew fits the computers, so no seats are rented.
    configure(s, f.id, { staffPct: 100 });
    advance(s, 1);
    expect(f.saasLive).toBe(0);
    // With no computers the seats carry nobody.
    configure(s, f.id, { staffPct: 130 });
    f.machines = []; f.machineWant = 0; poolMachines(f);
    advance(s, 1);
    expect(f.saasLive).toBe(0);
    expect(capacityOf(f, s.tick)).toBe(0);
    // A factory has no use for it.
    build(s, 'F18');
    expect(setSaas(s, s.facilities[1].id, 30)).not.toBeNull();
    checkInvariants(s);
  });
  it('hires nobody while empty, and sells a machine only at a loss', () => {
    const s = newGame(4);
    buildEmpty(s, 'F18', 0);
    advance(s, K.buildTicks + 3);
    const f = s.facilities[0];
    // No machines yet: no crew, no wages.
    expect(headcount(f)).toBe(0);
    expect(s.ledger.wages).toBe(0);
    const n = normalMachines('F18', 1);
    setMachineWant(s, f.id, n);
    advance(s, 2);
    expect(s.ledger.wages).toBeGreaterThan(0);
    // Sell one: it fetches less than it cost, the shortfall is a loss, and it is not bought again.
    const cost = f.machines![0].v!;
    const cash = s.ledger.cash, book = f.book, loss = s.ledger.disposal;
    const quote = machineResaleValue(s, f)!;
    expect(quote).toBeLessThan(cost);
    expect(sellMachine(s, f.id)).toBeNull();
    expect(s.ledger.cash - cash).toBe(quote);
    expect(f.book).toBeLessThan(book);
    expect(s.ledger.disposal).toBeGreaterThan(loss);
    expect(machineCount(f)).toBeCloseTo(n - 1, 6);
    expect(f.machineWant).toBe(n - 1);
    advance(s, 2);
    expect(machineCount(f)).toBeCloseTo(n - 1, 6);
    while (machineCount(f) > 0.001) expect(sellMachine(s, f.id)).toBeNull();
    expect(sellMachine(s, f.id)).not.toBeNull();
    checkInvariants(s);
  });
  it('wears a neglected machine faster the lower it gets, to nothing in the same life, then it breaks for good', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    machinesAt(f, RQ);
    // Faster at the end than when new, and a neglected standard machine's life from new to nothing is unchanged.
    expect(weeklyWear(f, 1, 0)).toBeCloseTo(weeklyWear(f, 1, 1) * (1 + K.wearAccel), 12);
    expect(weeklyWear(f, 1, 0.5)).toBeGreaterThan(weeklyWear(f, 1, 1));
    // A better machine wears slower, so it lasts longer.
    expect(wearRateAt(1.6)).toBeLessThan(wearRateAt(1));
    let c = 1, weeks = 0;
    while (c > 0 && weeks < 2000) { c -= wearRateAt(c); weeks++; }
    expect(Math.abs(weeks - 1 / K.wearPerShiftTick)).toBeLessThan(3);
    // The hours it carries fall with it.
    machinesAt(f, 15);
    expect(workingMachines(f)).toBeCloseTo(n * machineHours(15), 9);
    expect(machineHours(15)).toBeLessThan(1);
    // What the exchange sells gets better every year, so a kept machine is outclassed.
    const q0 = exchangeQuality(s, RECIPES.F18.maintenanceOemId);
    const later = { ...s, tick: s.tick + 10 * K.ticksPerYear } as GameState;
    expect(exchangeQuality(later, RECIPES.F18.maintenanceOemId)).toBeCloseTo(q0 * Math.pow(1 + K.machineProgressPerYear, 10), 6);
    expect(exchangeQuality(later, 'F18')).toBe(K.marketQuality);
    // Left without upkeep or replacement and nearly gone: a warning first, then the machines leave and their cost is written off.
    configure(s, f.id, { maintFloor: 0 });
    setReplaceBelow(s, f.id, 0);
    f.machines = [{ n, q: 5, v: 15_000_00 }]; poolMachines(f);
    setMachineWant(s, f.id, 0);
    advance(s, 1);
    expect(s.exceptions.some((e) => e.facilityId === f.id && /near the end/.test(e.text))).toBe(true);
    f.machines = [{ n, q: 0.2, v: 15_000_00 }]; poolMachines(f);
    const loss = s.ledger.disposal, book = f.book;
    advance(s, 1);
    expect(machineCount(f)).toBe(0);
    expect(s.ledger.disposal).toBeGreaterThan(loss);
    expect(f.book).toBeLessThan(book);
    expect(s.exceptions.some((e) => e.facilityId === f.id && /to wear/.test(e.text))).toBe(true);
    // Set to hold machines again, it buys new ones.
    setMachineWant(s, f.id, n);
    advance(s, 1);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    expect(f.machineQ).toBeGreaterThan(45);
    checkInvariants(s);
  });
  it('writes each machine down to nothing over five years on its own clock, and the shell over twenty', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const m = f.machines![0];
    const cost = Math.round(m.v! * m.n), shell = f.book - cost;
    const d0 = m.d!, a0 = f.accumDep;
    advance(s, 10);
    const g = f.machines!.reduce((x, y) => x + (y.d ?? 0), 0);
    expect(g - d0).toBe(10 * Math.ceil(cost / K.machineDepreciationTicks));
    expect(f.accumDep - a0 - (g - d0)).toBe(10 * Math.ceil(shell / K.depreciationTicks));
    // The estimate uses both rates, and writes nothing off the land.
    const e = estimateOf(s, 'F18', 1, 100, true, 0, 0);
    expect(e.depreciation).toBeCloseTo((e.capex - e.machines - e.land) / K.depreciationTicks + e.machines / K.machineDepreciationTicks, 6);
    // Fully written down, a kept machine still works; selling it then books a gain, not a loss.
    advance(s, K.machineDepreciationTicks);
    const full = f.machines!.reduce((x, y) => x + (y.d ?? 0), 0), all = f.machines!.reduce((x, y) => x + Math.round(y.v! * y.n), 0);
    expect(full).toBe(all);
    expect(f.lastUtil).toBeGreaterThan(0);
    const dis = s.ledger.disposal;
    expect(sellMachine(s, f.id)).toBeNull();
    expect(s.ledger.disposal).toBeLessThan(dis);
    checkInvariants(s);
  });
  it('slows wear with upkeep but never stops it, and trades a worn machine in for a better one at the market price for its quality less a fee', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const n = normalMachines('F18', 1);
    const oem = RECIPES.F18.maintenanceOemId;
    setReplaceBelow(s, f.id, 0);
    // Full upkeep undoes a set share of the week's wear, never all of it. Two identical companies, one kept and one not.
    const wearOver = (upkeep: number): number => {
      const t = newGame(4);
      build(t, 'F18');
      advance(t, K.buildTicks + 1);
      const g = t.facilities[0];
      setReplaceBelow(t, g.id, 0);
      configure(t, g.id, { maintFloor: upkeep });
      machinesAt(g, 40); advance(t, 1);
      return 40 - g.machineQ!;
    };
    const kept = wearOver(1), neglected = wearOver(0);
    expect(kept).toBeGreaterThan(0);
    expect(kept / neglected).toBeGreaterThan(1 - K.machineUpkeepMaxUndo - 0.03);
    expect(kept / neglected).toBeLessThan(1 - K.machineUpkeepMaxUndo + 0.03);
    configure(s, f.id, { maintFloor: 1 });
    // A machine is worth the market's price for its quality, less the dealer's fee: nothing at nothing, never what a new one costs.
    expect(tradeInValue(s, f, 0)).toBe(0);
    expect(tradeInValue(s, f, 10)).toBeLessThan(tradeInValue(s, f, 30));
    expect(tradeInValue(s, f, 30)).toBeLessThan(tradeInValue(s, f, 50));
    expect(tradeInValue(s, f, 50)).toBeLessThanOrEqual(Math.round(machineQuote(s, f)!.cost * (1 - K.machineTradeInFee)) + 1);
    // An imported machine is a basic one priced for the work left in it; other imports keep the flat markup.
    expect(importUnitPrice(oem)).toBeLessThan(RECIPES[oem].referenceUnitPriceCents * 0.6);
    expect(importUnitPrice('F1')).toBe(Math.round(RECIPES.F1.referenceUnitPriceCents * K.importMarkup));
    // Replace on the player's word: the weakest goes, a new one comes, and the trade-in comes off the price.
    machinesAt(f, 20);
    const worth = tradeInValue(s, f, 20), price = machineQuote(s, f)!.cost;
    expect(worth).toBeLessThan(price);
    expect(replaceMachines(s, f.id, 1)).toBeNull();
    f.traded = 0;
    advance(s, 1);
    expect(f.traded).toBeCloseTo(1, 6);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    expect(f.machines!.filter((m) => m.q > 45).reduce((a, m) => a + m.n, 0)).toBeCloseTo(1, 6);
    expect(f.replaceNow).toBeUndefined();
    // Replace by itself once a machine falls under the building's set quality.
    machinesAt(f, 20);
    setReplaceBelow(s, f.id, 25);
    advance(s, 1);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    expect(f.machines!.every((m) => m.q > 45)).toBe(true);
    // With nothing better on offer within the limits, the old machines stay and keep working.
    machinesAt(f, 20);
    setMachineLimits(s, f.id, { minQ: 95 });
    advance(s, 1);
    expect(machineCount(f)).toBeCloseTo(n, 6);
    expect(f.machineQ).toBeLessThan(20);
    expect(f.lastUtil).toBeGreaterThan(0);
    checkInvariants(s);
  });
  it('sells and lends on what a building would fetch today, never more than was paid', () => {
    const s = newGame(4);
    build(s, 'F18');
    advance(s, K.buildTicks + 1);
    const f = s.facilities[0];
    const paid = f.book + f.land!.cost;
    const mv = marketValue(s, f);
    expect(mv.total).toBeLessThan(paid);
    expect(mv.machines).toBeLessThan(Math.round(f.machines!.reduce((x, m) => x + m.v! * m.n, 0)));
    expect(creditLimit(s)).toBe(Math.round(K.ltvPpe * mv.total + K.ltvInventory * s.ledger.inventory));
    // A plant written down on the books but kept in good repair still has value: the shell's residual and its machines.
    f.accumDep = f.book; for (const m of f.machines!) m.d = Math.round(m.v! * m.n);
    const old = marketValue(s, f);
    expect(f.book - f.accumDep).toBe(0);
    expect(old.shell).toBeGreaterThan(0);
    expect(old.machines).toBe(mv.machines);
    // The land counts too: a mine with its deposit half dug, or a farm on worn soil, fetches less.
    const whole = marketValue(s, f).shell;
    f.reserve0 = 1000; f.reserve = 500;
    expect(marketValue(s, f).shell).toBeCloseTo(whole * (1 - K.depositShareOfValue / 2), -1);
    delete f.reserve; delete f.reserve0;
    // A wreck is worth less than a kept plant, whatever the books say.
    machinesAt(f, 5); for (const m of f.machines!) { m.v = 15_000_00; m.d = 0; }
    expect(marketValue(s, f).machines).toBeLessThan(mv.machines);
  });
  it('gives every building at least one machine with a positive life in hours', () => {
    for (const id of ALL_PRODUCT_IDS) {
      expect(normalMachines(id, 1)).toBeGreaterThanOrEqual(1);
      expect(machineLifeHours(id, 1)).toBeGreaterThan(0);
    }
  });
  it('loses quality slowly at first and faster as machines near the end of their life', () => {
    expect(machineQuality(1)).toBe(1);
    expect(machineQuality(0)).toBe(0);
    const early = machineQuality(1) - machineQuality(0.8), late = machineQuality(0.4) - machineQuality(0.2);
    expect(late).toBeGreaterThan(early);
  });
});

describe('cities, jobs and household demand', () => {
  it('generates the same cities for the same seed, and counts every person once', () => {
    const a = newGame(42), b = newGame(42), c = newGame(43);
    expect(a.cities).toEqual(b.cities);
    expect(a.cities!.map((x) => x.name)).not.toEqual(c.cities!.map((x) => x.name));
    expect(newGame(1, { cities: 7 }).cities!.length).toBe(7);
    build(a, 'F18', 1);
    advance(a, K.buildTicks + 1);
    a.cities!.forEach((city, i) => {
      const e = a.econ![i];
      for (let k = 0; k < 3; k++)
        expect(e.companyJobs[k] + e.otherJobs[k] + e.governmentJobs[k] + e.unemployed[k]).toBeCloseTo(city.people[k], 6);
    });
    expect(a.econ![1].playerJobs[2]).toBeGreaterThan(0);
    expect(a.facilities[0].city).toBe(1);
  });

  it('spends every dollar of household income, with necessities falling and services rising as income grows', () => {
    const s = newGame(1);
    const costs = livingCosts(s, s.cities![0]);
    const share = (income: number) => {
      const h = householdSpending(income, costs);
      const total = Object.values(h).reduce((x, y) => x + y, 0);
      expect(total).toBeCloseTo(income, 4);
      const spent = income - h.saved;
      return { food: (h.groceries + h.eatingOut) / spent, housing: (h.rent + h.utilities) / spent, transport: h.transport / spent, services: h.services / spent, saved: h.saved / income };
    };
    const poor = share(costs.survival * 0.9), mid = share(costs.survival * 4), rich = share(costs.survival * 10);
    expect(poor.transport).toBe(0);
    expect(poor.saved).toBe(0);
    expect(mid.housing).toBeLessThan(poor.housing);
    expect(rich.housing).toBeLessThan(mid.housing);
    expect(mid.transport).toBeGreaterThan(rich.transport);
    expect(rich.services).toBeGreaterThan(mid.services);
    expect(rich.saved).toBeGreaterThan(mid.saved);
  });

  it('sells services only to the households of the city they stand in, and goods to every city', () => {
    const s = newGame(3, { rivals: false });
    const small = s.cities!.length - 1;
    expect(sellsLocally('F18')).toBe(true);
    expect(sellsLocally('F15')).toBe(false);
    expect(sellDepth(s, 'F15')).toBe(householdDemand(s, 'F15'));
    for (let i = 0; i < 3; i++) build(s, 'F18', small);
    advance(s, K.buildTicks + 2);
    expect(s.econ![small].sold.F18 ?? 0).toBeGreaterThan(0);
    expect(s.econ![0].sold.F18 ?? 0).toBe(0);
    expect(sellableIn(s, 'F18', small)).toBeLessThanOrEqual(s.econ![small].demand.F18!);
  });

  it('raises wages and leaves buildings short when a city runs out of people', () => {
    const s = newGame(5, { personalCash: 50_000_000_00, injection: 50_000_000_00, rivals: false });
    const city = s.cities![2];
    city.people = [40, 6, 2];
    refreshEconomy(s, false);
    const before = s.econ![2].wage[2];
    for (let i = 0; i < 6; i++) build(s, 'F18', 2);
    advance(s, K.buildTicks + 1);
    const e = s.econ![2];
    expect(e.unemployed[2]).toBe(0);
    expect(e.wage[2]).toBeGreaterThan(before);
    expect(s.facilities[0].laborFill!).toBeLessThan(1);
    expect(s.exceptions.some((x) => x.text.includes('short of Employees'))).toBe(true);
    assertBalanced(s.ledger);
  });

  it('keeps the realm total fixed while giving each city its own size and mix of people', () => {
    const total = (g: GameState) => g.cities!.reduce((a, c) => a + c.people[0] + c.people[1] + c.people[2], 0);
    for (const g of [newGame(1), newGame(99), newGame(5, { cities: 9 })]) expect(Math.abs(total(g) - K.cities.realmPopulation)).toBeLessThanOrEqual(3 * g.cities!.length);
    // The spread is each realm's own: sizes and tier mixes differ by seed and by city.
    expect(newGame(1).cities!.map((c) => c.people)).not.toEqual(newGame(77).cities!.map((c) => c.people));
    const g = newGame(8, { cities: 6 });
    const mixes = g.cities!.map((c) => (c.people[2] / (c.people[0] + c.people[1] + c.people[2])).toFixed(3));
    expect(new Set(mixes).size).toBe(6);
  });

  it('charges the flat freight fee per m3 per km on goods sold in other cities, and none at home', () => {
    const s = newGame(2, { personalCash: 50_000_000_00, injection: 50_000_000_00, spans: 1000 });
    expect(freightPerUnit(s, 'F15', 0, 0)).toBe(0);
    const km = Math.hypot(s.cities![0].x - s.cities![1].x, s.cities![0].y - s.cities![1].y);
    expect(freightPerUnit(s, 'F15', 0, 1)).toBe(Math.round((RECIPES.F15.freightWeightPer100 / 100) * km * K.freightFeePerM3KmCents));
    // More groceries than the small town buys, sold straight to households, so the rest has to travel.
    // Buildings go up empty, so money has to be left for their machines.
    for (let i = 0; i < 16; i++) build(s, 'F15', 2);
    for (const i of tunedRecipes().F15.inputs) setAllowImport(s, i.productId, true);
    setDirect(s, 'F15', { markup: 0.25 });
    advance(s, K.buildTicks);
    for (const f of s.facilities) expect(addFeature(s, f.id, 'shipHome')).toBeNull();
    advance(s, 24);
    expect(s.ledger.freight).toBeGreaterThan(0);
    expect(s.econ![2].sold.F15 ?? 0).toBeGreaterThan(0);
    expect((s.econ![0].sold.F15 ?? 0) + (s.econ![1].sold.F15 ?? 0)).toBeGreaterThan(0);
    assertBalanced(s.ledger);
    const t = newGame(2);
    build(t, 'F18', 0);
    advance(t, 24);
    expect(t.ledger.freight).toBe(0);
  });
});

describe('computer-run companies', () => {
  it('prices rivals from cost, caps their quality, and leaves no anonymous seller for goods they make and use', () => {
    const s = newGame(1);
    advance(s, 12);
    for (const c of s.rivals!) {
      checkInvariants(c);
      for (const f of c.facilities) {
        expect(policyOf(c, f.recipe).askPrice, `${c.name} ${f.recipe}`).toBeGreaterThan(0);
        if (f.lastQuality !== undefined) expect(f.lastQuality).toBeLessThanOrEqual(100 - K.aiQualityGap + 1e-9);
      }
    }
    // A stored input that rivals both make and use is offered only by real companies and the import desk.
    const id = ALL_PRODUCT_IDS.find((x) => RECIPES[x].storable && s.realmMakers?.[x] && (s.realmNeeds?.[x] ?? 0) > 0 && !inputOffers(s, x).some((o) => o.kind === 'exchange'))!;
    expect(id).toBeDefined();
    for (const x of ALL_PRODUCT_IDS) {
      if (!RECIPES[x].storable || !s.realmMakers?.[x] || !((s.realmNeeds?.[x] ?? 0) > 0)) continue;
      if (inputOffers(s, x).some((o) => o.kind === 'company')) expect(inputOffers(s, x).some((o) => o.kind === 'exchange'), x).toBe(false);
    }
  });
  it('lets a rival enter a product nobody else makes, but only after the delay', () => {
    const s = newGame(1, { personalCash: 9e13, injection: 8e13 });
    const id = ALL_PRODUCT_IDS.find((x) => RECIPES[x].storable && !s.rivals!.some((r) => r.facilities.some((f) => f.recipe === x)))!;
    expect(id).toBeDefined();
    build(s, id);
    policyOf(s, id).sell = true;
    const makers = () => s.rivals!.filter((r) => r.facilities.some((f) => f.recipe === id)).length;
    while (s.firstSale?.[id] === undefined && s.tick < 60) advanceTick(s);
    const first = s.firstSale![id]!;
    advance(s, K.aiEntryDelayTicks - 2 - (s.tick - first));
    expect(makers()).toBe(0);
    advance(s, K.ticksPerMonth + 2);
    expect(makers()).toBe(1);
    checkInvariants(s);
    for (const r of s.rivals!) checkInvariants(r);
  });
  it('lets a cheap upstream product pull the market price down', () => {
    // The Complexity cap is lifted for this run so one company can be a large share of the market.
    const tune = K as { cuCap: number };
    const cap = tune.cuCap;
    tune.cuCap = 1e9;
    try {
      const s = newGame(1, { personalCash: 9e13, injection: 8e13 });
      advance(s, 8);
      const before = s.market.price.M3!;
      for (let i = 0; i < 40; i++) build(s, 'M3');
      setAskOffset(s, 'M3', -0.3);
      advance(s, 60);
      checkInvariants(s);
      expect(s.flows.M3!.sold).toBeGreaterThan(0);
      // The rivals' own costs move with the seasons now (power is dearer in summer), so the fall is measured net of that.
      expect(s.market.price.M3!).toBeLessThan(before * 0.99);
    } finally { tune.cuCap = cap; }
  });
  it('seeds the same rivals for the same seed, each with balanced books and real hires', () => {
    const a = newGame(4), b = newGame(4);
    expect(a.rivals!.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(a.rivals!.map((r) => [r.ai, r.facilities, r.ledger]))).toBe(JSON.stringify(b.rivals!.map((r) => [r.ai, r.facilities, r.ledger])));
    for (const r of a.rivals!) { assertBalanced(r.ledger); expect(r.facilities.length).toBeGreaterThan(0); }
    const jobs = a.econ!.reduce((t, e) => t + e.companyJobs.reduce((x, y) => x + y, 0), 0);
    expect(jobs).toBeGreaterThan(5_000);
    const solo = newGame(4, { rivals: false });
    // Their hires come out of the stand-in employer block, so nobody is counted twice.
    a.cities!.forEach((city, i) => {
      const e = a.econ![i];
      for (let k = 0; k < 3; k++) expect(e.companyJobs[k] + e.otherJobs[k] + e.governmentJobs[k] + e.unemployed[k]).toBeCloseTo(city.people[k], 6);
      expect(e.otherJobs.reduce((x, y) => x + y, 0)).toBeLessThan(solo.econ![i].otherJobs.reduce((x, y) => x + y, 0));
    });
  });

  it('keeps every company balanced and households within budget over five years', () => {
    const s = newGame(2);
    build(s, 'F15');
    for (let t = 0; t < 240; t++) {
      advance(s, 1);
      if (t % 12 === 0) for (const c of [s, ...s.rivals!]) assertBalanced(c.ledger);
      for (const e of s.econ!) for (const id of Object.keys(e.spent) as (keyof typeof e.spent)[]) expect(e.spent[id]!).toBeLessThanOrEqual((e.budget[id] ?? 0) + 1);
    }
    for (const c of [s, ...s.rivals!]) {
      assertBalanced(c.ledger);
      for (const h of Object.values(c.inv)) expect(h!.qty).toBeGreaterThanOrEqual(0);
    }
    // Rivals stay in business and the market still serves most of what households want.
    const spent = s.econ!.reduce((a, e) => a + Object.values(e.spent).reduce((x, y) => x + y!, 0), 0);
    const budget = s.econ!.reduce((a, e) => a + Object.values(e.budget).reduce((x, y) => x + y!, 0), 0);
    expect(spent / budget).toBeGreaterThan(0.75);
    expect(s.rivals!.filter((r) => (r.ai!.rescues ?? 0) > 2).length).toBe(0);
  });

  it('gives a newcomer a share of household custom at the going price', () => {
    const s = newGame(6);
    build(s, 'F15');
    advance(s, 56);
    // Over four weeks, not one: buyers can skip a single week (the week unpaid tax turns into a loan) and catch up the next.
    let sold = 0;
    for (let i = 0; i < 4; i++) { advance(s, 1); sold += s.flows.F15?.sold ?? 0; }
    expect(sold).toBeGreaterThan(0);
    expect(s.facilities[0].lastUtil).toBeGreaterThan(0.5);
  });

  it('stops making a storable product that is piling up unsold', () => {
    const s = newGame(6, { personalCash: 900_000_000_00, injection: 800_000_000_00, spans: 1000 });
    for (let i = 0; i < 30; i++) build(s, 'F15');
    policyOf(s, 'F15').askOffset = 0.2;
    advance(s, 40);
    expect(s.facilities.some((f) => f.lastNote === 'Limited by unsold stock')).toBe(true);
    assertBalanced(s.ledger);
  });

  it('lets the player hold more unsold stock before production stops', () => {
    const run = (weeks?: number) => {
      const s = newGame(6, { personalCash: 900_000_000_00, injection: 800_000_000_00, spans: 1000 });
      for (let i = 0; i < 30; i++) build(s, 'F15');
      policyOf(s, 'F15').askOffset = 0.2;
      if (weeks !== undefined) setStockWeeks(s, 'F15', weeks);
      advance(s, 40);
      return s.inv.F15?.qty ?? 0;
    };
    expect(run(8)).toBeGreaterThan(run() * 2);
    const s = newGame(6);
    setStockWeeks(s, 'F15', 999);
    expect(policyOf(s, 'F15').stockWeeks).toBe(K.maxStockWeeks);
  });

  it('buys inputs from real offers, cheapest first, within a building type\'s max price and min Q', () => {
    const T = tunedRecipes();
    const realm = (): [GameState, ProductId, ProductId] => {
      const s = newGame(6, { personalCash: 900_000_000_00, injection: 800_000_000_00 });
      advance(s, 4);
      // A building type whose storable input a rival holds spare stock of.
      for (const id of ALL_PRODUCT_IDS) for (const i of T[id].inputs) {
        if (i.optional || !RECIPES[i.productId].storable) continue;
        if (inputOffers(s, i.productId).some((o) => o.kind === 'company')) return [s, id, i.productId];
      }
      throw new Error('no rival offers any input');
    };
    // No limits: rivals' stock is bought, and the cash they receive is the cash we paid for it.
    {
      const [s, type, input] = realm();
      build(s, type);
      const cashBefore = s.rivals!.reduce((a, r) => a + (r.flows[input]?.revenue ?? 0), 0);
      advance(s, 6);
      expect(s.flows[input]?.direct ?? 0).toBeGreaterThan(0);
      expect(cashBefore).toBeGreaterThanOrEqual(0);
      assertBalanced(s.ledger);
      for (const r of s.rivals!) assertBalanced(r.ledger);
    }
    // A max price under every offer buys nothing and raises the exception.
    {
      const [s, type, input] = realm();
      build(s, type);
      setBuyLimit(s, type, input, { maxPrice: 1 });
      advance(s, 6);
      expect((s.flows[input]?.bought ?? 0) + (s.flows[input]?.imported ?? 0)).toBe(0);
      expect(s.exceptions.some((e) => e.product === input && e.text.includes('our limits ruled out'))).toBe(true);
    }
    // A min Q above the exchange and the import desk leaves only company stock of that quality or better.
    {
      const [s, type, input] = realm();
      build(s, type);
      const best = Math.max(...inputOffers(s, input).filter((o) => o.kind === 'company').map((o) => o.quality));
      if (RECIPES[input].qualityModel !== 'QUALITYLESS_CAPACITY' && best > K.marketQuality) {
        setBuyLimit(s, type, input, { minQ: Math.floor(best) });
        advance(s, 6);
        const h = s.inv[input];
        if (h && h.qty > 0) expect(h.quality).toBeGreaterThanOrEqual(Math.floor(best) - 1e-6);
        expect(s.flows[input]?.imported ?? 0).toBe(0);
      }
    }
    const s = newGame(6);
    setBuyLimit(s, 'M12', 'F3', { maxPrice: 500, minQ: 60 });
    expect(buyLimitOf(s, 'M12', 'F3')).toEqual({ maxPrice: 500, minQ: 60 });
    setBuyLimit(s, 'M12', 'F3', { maxPrice: null, minQ: null });
    expect(buyLimitOf(s, 'M12', 'F3')).toEqual({});
    expect(offerPasses('F3', { unit: 600, quality: 70 }, { maxPrice: 500 })).toBe(false);
    expect(offerPasses('F3', { unit: 400, quality: 40 }, { minQ: 60 })).toBe(false);
    expect(offerPasses('F3', { unit: 400, quality: 70 }, { maxPrice: 500, minQ: 60 })).toBe(true);
  });

  it('keeps input par per building type', () => {
    const T = tunedRecipes();
    const withInput = (skip?: string) => ALL_PRODUCT_IDS.find((id) => id !== skip && T[id].inputs.some((i) => !i.optional && RECIPES[i.productId].storable))!;
    const a = withInput(), b = withInput(a);
    const s = newGame(6, { personalCash: 900_000_000_00, injection: 800_000_000_00 });
    build(s, a); build(s, b);
    advance(s, 12);
    const tick = s.tick + 1;
    const before = parTargets(s, tick), needs = weeklyNeeds(s, tick);
    for (const [id, need] of needs) expect(before.get(id)).toBe(need * K.parTicks);
    setParWeeks(s, a, 5);
    expect(parWeeksOf(s, a)).toBe(5);
    expect(parWeeksOf(s, b)).toBe(K.parTicks);
    const after = parTargets(s, tick);
    const only = (r: typeof a) => new Map(T[r].inputs.filter((i) => !i.optional).map((i) => [i.productId, Math.ceil(capacityOf(s.facilities.find((f) => f.recipe === r)!, tick) * i.qty)] as const));
    const na = only(a), nb = only(b);
    for (const id of new Set([...na.keys(), ...nb.keys()])) expect(after.get(id)).toBe((na.get(id) ?? 0) * 5 + (nb.get(id) ?? 0) * K.parTicks);
    setParWeeks(s, a, 99);
    expect(parWeeksOf(s, a)).toBe(K.maxParWeeks);
    advance(s, 4);
    assertBalanced(s.ledger);
  });

  it('charges parcel handling and extra hours on goods sold straight to households, not on services', () => {
    const [fee, hours] = parcelCostPerUnit(newGame(6), 'F15', 0);
    expect(fee).toBeGreaterThan(0);
    expect(hours).toBeGreaterThan(0);
    const goods = newGame(6, { rivals: false });
    build(goods, 'F15');
    advance(goods, K.buildTicks);
    expect(addFeature(goods, goods.facilities[0].id, 'shipHome')).toBeNull();
    advance(goods, 30);
    expect(goods.flows.F15?.sold ?? 0).toBeGreaterThan(0);
    expect(goods.ledger.freight).toBeGreaterThan(0);
    assertBalanced(goods.ledger);
    const cafe = newGame(6, { rivals: false });
    build(cafe, 'F18');
    advance(cafe, 30);
    expect(cafe.ledger.freight).toBe(0);
  });

  it('seeds makers of raw and intermediate goods, and companies buy from them', () => {
    const s = newGame(8);
    const made = new Set(s.rivals!.flatMap((r) => r.facilities.map((f) => f.recipe)));
    expect(made.has('F10')).toBe(true);
    expect(made.has('E4')).toBe(true);
    advance(s, 24);
    const soldToCompanies = s.rivals!.reduce((a, r) => a + Object.entries(r.lastLocal ?? {}).reduce((x, [k, v]) => x + (k.startsWith('x:') ? v : 0), 0), 0);
    expect(soldToCompanies).toBeGreaterThan(0);
    for (const c of [s, ...s.rivals!]) assertBalanced(c.ledger);
  });

  it('punishes overstaffing general labor much harder than degreed labor', () => {
    const T = tunedRecipes();
    const general = ALL_PRODUCT_IDS.find((id) => T[id].wageTier === 1)!, degreed = ALL_PRODUCT_IDS.find((id) => T[id].wageTier === 3)!;
    // Same curve up to the peak.
    expect(staffOutputFactor(general, 120)).toBeCloseTo(staffOutputFactor(degreed, 120), 9);
    expect(staffOutputFactor(general, 175)).toBeLessThan(staffOutputFactor(degreed, 175) * 0.3);
    expect(staffOutputFactor(general, 200)).toBeLessThan(0.02);
  });

  it('charges nothing extra up to the Complexity cap, then cuts labor value and raises overhead steeply', () => {
    expect(laborValueAt(0.6)).toBe(1);
    expect(laborValueAt(1)).toBe(1);
    expect(laborValueAt(1.25)).toBeLessThan(0.8);
    const s = newGame(9, { personalCash: 900_000_000_00, injection: 800_000_000_00, rivals: false, spans: 3 * K.skillStart });
    for (let i = 0; i < 5; i++) build(s, 'F18', i % 3);
    advance(s, K.buildTicks + 2);
    const under = complexity(s);
    expect(under.ratio).toBeLessThan(1);
    // Under the cap the rate rises gently with load, from the floor to the base rate at the cap.
    expect(under.adminRate).toBeCloseTo(adminRateAt(under.ratio), 9);
    expect(under.adminRate).toBeLessThan(K.adminBaseRate);
    expect(adminRateAt(0)).toBeCloseTo(K.adminFloorRate, 9);
    expect(adminRateAt(1)).toBeCloseTo(K.adminBaseRate, 9);
    expect(adminRateAt(0.5)).toBeLessThan(adminRateAt(0.9));
    expect(s.facilities[0].laborValue).toBe(1);
    const capBefore = capacityOf(s.facilities[0], s.tick + 1);
    for (let i = 0; i < 30; i++) build(s, 'F18', i % 3);
    advance(s, K.buildTicks + 2);
    const over = complexity(s);
    expect(over.ratio).toBeGreaterThan(1.2);
    expect(over.adminRate).toBeGreaterThan(K.adminBaseRate * 3);
    expect(s.facilities[0].laborValue!).toBeLessThan(0.85);
    expect(capacityOf(s.facilities[0], s.tick + 1)).toBeLessThan(capBefore);
    expect(s.exceptions.some((x) => x.text.startsWith('Over the Complexity cap'))).toBe(true);
    assertBalanced(s.ledger);
  });
});

describe('retail stores', () => {
  const rich = { personalCash: 900_000_000_00, injection: 800_000_000_00 };
  const retailQty = (g: GameState, goods: ProductId[]) => goods.reduce((a, id) => a + (g.flows[id]?.retail ?? 0), 0);
  const withStore = (setup?: (g: GameState) => void, weeks = 24): GameState => {
    const g = newGame(1, rich);
    build(g, 'C3', 0);
    setup?.(g);
    advance(g, weeks);
    return g;
  };

  it('buys household goods from their makers and resells them at a markup on cost, with every book balanced', () => {
    const g = withStore();
    const goods = merchOf('C3');
    expect(goods.length).toBeGreaterThan(2);
    expect(retailQty(g, goods)).toBeGreaterThan(0);
    // The store's own line counts shelf space used and the margin earned on it.
    expect(g.flows.C3!.sold).toBeGreaterThan(0);
    expect(g.flows.C3!.norm!).toBeGreaterThan(0);
    expect(g.flows.C3!.revenue).toBeGreaterThan(g.flows.C3!.norm!);
    // With nothing set the store follows the going price for the quality; a markup is on what the goods cost.
    const held = goods.find((id) => (g.inv[id]?.qty ?? 0) > 0)!;
    const h = g.inv[held]!;
    expect(shelfUnitPrice(g, held)).toBeGreaterThanOrEqual(Math.round((h.cost * 1000) / h.qty));
    expect(Math.abs(shelfUnitPrice(g, held) / (shelfGoing(g, held) * qualityMult(held, h.quality)) - 1)).toBeLessThan(0.25);
    policyOf(g, held).shelfMarkup = K.retailMarkupRef;
    expect(shelfUnitPrice(g, held)).toBe(Math.round(((h.cost * 1000) / h.qty) * (1 + K.retailMarkupRef)));
    checkInvariants(g);
    for (const c of companiesOf(g)) assertBalanced(c.ledger);
    // Households never spend more on a product than they set aside for it.
    for (const e of g.econ!) for (const id of goods) expect(e.spent[id] ?? 0).toBeLessThanOrEqual((e.budget[id] ?? 0) + 1);
  }, 60_000);

  it('publishes a shelf price for the next cycle, as a markup or a fixed price', () => {
    const g = withStore(undefined, 12);
    const id = merchOf('C3').find((x) => (g.inv[x]?.qty ?? 0) > 0)!;
    const before = shelfUnitPrice(g, id);
    setShelf(g, id, { price: 12_34 });
    expect(shelfUnitPrice(g, id)).toBe(before);
    advance(g, 1);
    expect(shelfUnitPrice(g, id)).toBe(12_34);
    setShelf(g, id, { price: null, markup: 0.5 });
    advance(g, 1);
    const h = g.inv[id]!;
    expect(shelfUnitPrice(g, id)).toBe(Math.round(((h.cost * 1000) / h.qty) * 1.5));
    expect(setShelf(g, 'M1', { markup: 0.2 })).not.toBeNull();
  }, 60_000);

  it('sells nothing at or above a product\'s hard price limit, and the limit differs by product', () => {
    expect(willingAt('F15', 0)).toBe(1);
    expect(willingAt('F15', priceCurveOf('F15').hard)).toBe(0);
    // Good staff soften a high price but never lift the limit.
    expect(willingAt('F15', priceCurveOf('F15').hard, 0.4)).toBe(0);
    expect(willingAt('F15', 0.2, 0.4)).toBeGreaterThan(willingAt('F15', 0.2, 0));
    expect(priceCurveOf('M20').hard).toBeGreaterThan(priceCurveOf('F15').hard);
    expect(willingAt('M20', 0.4)).toBeGreaterThan(0);
    const g = withStore((x) => setShelf(x, 'F15', { price: Math.ceil(shelfGoing(newGame(1), 'F15') * (1 + priceCurveOf('F15').hard) * K.shelfBandHigh * 1.2) }));
    expect(g.inv.F15?.qty ?? 0).toBeGreaterThan(0);
    expect(g.flows.F15?.retail ?? 0).toBe(0);
    expect(retailQty(g, merchOf('C3'))).toBeGreaterThan(0);
  }, 60_000);

  it('lets an overpriced store keep some sales but not many, and better staff soften the loss', () => {
    const goods = merchOf('C3');
    const dear = (stance?: 'elite') => withStore((x) => {
      for (const id of goods) setShelf(x, id, { markup: K.retailMarkupRef + 0.25 });
      if (stance) configure(x, x.facilities[0].id, { stance });
    });
    // Over the quarter after the opening. What so dear a store sells moves by a sixth from one week to the next with what it holds, in either direction; better staff sell a tenth more over the months.
    const sales = (g: GameState) => { let sum = 0; for (let t = 0; t < K.ticksPerQuarter; t++) { advanceTick(g); sum += goods.reduce((a, id) => a + (g.flows[id]?.retailRevenue ?? 0), 0); } return sum; };
    const fair = sales(withStore()), high = sales(dear()), highElite = sales(dear('elite'));
    expect(high).toBeGreaterThan(0);
    expect(high).toBeLessThan(fair * 0.6);
    expect(highElite).toBeGreaterThan(high);
  }, 120_000);

  it('previews a store by what its goods cost over the years, not by a week in which their makers have none left', () => {
    const s = newWorld(3);
    advance(s, 48);
    // Two companies make T8, and this week the import desk alone has any.
    expect(s.realmMakers!.T8).toBe(true);
    expect(inputOffers(s, 'T8', 0).filter((o) => o.left > 0).map((o) => o.kind)).toEqual(['import']);
    const best = (id: ProductId) => estimateOf(s, id, 1, 100, true, 0, bestCityFor(s, id));
    const then = best('C5');
    expect(then.roic).toBeGreaterThan(0); expect(best('C7').roic).toBeGreaterThan(0);
    advance(s, 36);
    expect(inputOffers(s, 'T8', 0).find((o) => o.left > 0)!.kind).toBe('company');
    expect(Math.abs(then.weeklyRevenue / best('C5').weeklyRevenue - 1)).toBeLessThan(0.15);
  }, 120_000);

  it('counts a good that could only be sold at a loss for nothing in a store\'s preview, as no store sells below cost', () => {
    const s = newWorld(3), g = 'T8' as const;
    advance(s, 48); // a week in which its makers have sold out
    const going = shelfGoing(s, g), made = goodMarginQuote(s, g, 0)!;
    // A maker's goods leave about the usual markup.
    expect(made / going).toBeGreaterThan(0.2); expect(made / going).toBeLessThan(0.35);
    // The same week with nobody making it, and the exchange sold out: all there is comes from the import desk, poor and dear.
    const bare: GameState = { ...s, realmMakers: { ...s.realmMakers, [g]: undefined }, flows: { ...s.flows, [g]: { ...s.flows[g]!, bought: 1e12, direct: 0 } } };
    const o = inputOffers(bare, g, 0).find((x) => x.left > 0)!, cost = o.unit + o.freight;
    expect(o.kind).toBe('import'); expect(going * qualityMult(g, o.quality)).toBeLessThan(cost);
    expect(goodMarginQuote(bare, g, 0)).toBe(0);
    expect(shelfUnitPrice({ ...bare, inv: { ...bare.inv, [g]: { qty: 1000, cost, quality: o.quality } } }, g)).toBe(Math.round(cost));
    // With imports off too it can be had from nobody.
    expect(goodMarginQuote({ ...bare, policy: { ...bare.policy, [g]: { ...policyOf(s, g), allowImport: false } } }, g, 0)).toBeNull();
  }, 120_000);

  it('previews a store by what shoppers would leave it, also where the stores that stand are full', () => {
    const s = newWorld(1), stores = () => s.rivals!.flatMap((c) => c.facilities.filter((f) => f.recipe === 'C5' && f.city === 2));
    // A week in which they are full: this trade follows the seasons here, and in the slack ones they are not.
    advance(s, 120);
    const look = (x: GameState = s) => estimateOf(x, 'C5', 1, 100, true, 0, 2);
    // Two companies have full stores here. One that was built filled 68% of its shelves in its second year and earned next to nothing.
    for (const f of stores()) expect(f.lastUtil).toBeGreaterThan(0.97);
    const full = look(), after = JSON.stringify(s);
    expect(full.roic).toBeLessThan(0.05); expect(full.roic).toBeGreaterThan(-0.06);
    expect(full.demandLimited).toBe(true);
    // Looking sells nothing: nobody's stock, cash or custom has moved.
    expect(look({ ...s })).toEqual(full); expect(JSON.stringify(s)).toBe(after);
    // How busy the others were last week makes no step in it: what they can sell counts, and who shops there.
    for (const f of stores()) f.lastUtil = 0.9;
    expect(look({ ...s }).roic).toBeCloseTo(full.roic, 9);
  }, 120_000);

  it('splits the shelf in a store\'s preview as shoppers do, and fills less of it the more space there is', () => {
    const s = newWorld(3), store = 'C5' as const, goods = merchOf(store);
    advance(s, 60);
    const open = tunedRecipes()[store].capacityMilli, kept = (w: number[]) => goods.reduce((a, g, i) => a + (goodMarginQuote(s, g, 0)! / shelfRef(g)) * w[i], 0) * storeThroughput(store);
    const sold = goods.map((g) => companiesOf(s).reduce((a, c) => a + (c.lastLocal?.[`m:${store}:${g}`] ?? 0), 0) * shelfRef(g)), all = sold.reduce((a, n) => a + n, 0);
    // Most of the space goes to one good.
    expect(Math.max(...sold) / all).toBeGreaterThan(0.6);
    const real = kept(sold.map((n) => n / all)), even = kept(goods.map(() => 1 / goods.length)), one = storeOutlook(s, store, 0, open, 1, 60);
    expect(Math.abs(one.kept / real - 1)).toBeLessThan(0.03);
    expect(Math.abs(one.kept - real)).toBeLessThan(Math.abs(even - real));
    let last = Infinity;
    for (const size of [1, 2, 4, 8]) { const o = storeOutlook(s, store, 2, open * size, 1, 60); expect(o.sold).toBeLessThan(last); expect(o.sold).toBeGreaterThan(0); last = o.sold; }
    // A busier street brings more shoppers in.
    expect(storeOutlook(s, store, 0, open, 1.2, 60).sold).toBeGreaterThan(one.sold);
  }, 120_000);

  it('makes selling direct dearer for a maker than a store\'s margin, so stores carry most goods', () => {
    const g = newGame(1);
    advance(g, 30);
    const maker = g.rivals!.find((r) => r.facilities.some((f) => f.recipe === 'F15'))!;
    const store = g.rivals!.find((r) => r.facilities.some((f) => f.recipe === 'C3'))!;
    const wholesale = sellUnitPrice(maker, 'F15', K.aiQualityCap);
    expect(directUnitPrice(maker, 'F15', K.aiQualityCap)).toBeGreaterThan(wholesale + policyOf(store, 'F15').shelfAdd!);
    let viaStores = 0, all = 0;
    for (const c of companiesOf(g)) viaStores += c.flows.F15?.retail ?? 0;
    for (const e of g.econ!) all += e.sold.F15 ?? 0;
    expect(viaStores / all).toBeGreaterThan(0.6);
    expect(viaStores / all).toBeLessThan(1);
    // The direct sale's handling is booked as selling cost on top of the usual overhead.
    const before = maker.ledger.sga;
    const direct = maker.flows.F15!.revenue;
    expect(direct).toBeGreaterThan(0);
    advance(g, 1);
    expect(maker.ledger.sga - before).toBeGreaterThan(0);
  }, 60_000);

  it('gives each city income groups that add up to its budget, richest first', () => {
    const g = newGame(1);
    advance(g, 1);
    for (const e of g.econ!) {
      const groups = e.groups!;
      expect(groups.length).toBeGreaterThan(1);
      for (let i = 1; i < groups.length; i++) expect(groups[i - 1].wealth).toBeGreaterThanOrEqual(groups[i].wealth);
    }
  });

  it('lets marketing pull shoppers to the seller, lift the good\'s share of the need, and cost money', () => {
    // Shelves that are filled for what sells: more shoppers find nothing more where a fixed target has run out.
    const plain = withStore((x) => setStockAuto(x, true));
    const pushed = withStore((x) => { setStockAuto(x, true); setMarketing(x, 'F15', 2_000_00); });
    expect(pushed.brand!.F15!).toBeGreaterThan(0);
    expect(pushed.adLift!.F15!).toBeGreaterThan(0);
    expect(pushed.adLift!.F15!).toBeLessThanOrEqual(K.brandNeedLift);
    expect(pushed.ledger.sga).toBeGreaterThan(plain.ledger.sga);
    const budget = (g: GameState) => g.econ!.reduce((a, e) => a + (e.budget.F15 ?? 0), 0) / g.econ!.reduce((a, e) => a + (e.budget.F16 ?? 0), 0);
    expect(budget(pushed)).toBeGreaterThan(budget(plain));
    expect(pushed.flows.F15?.retail ?? 0).toBeGreaterThan(plain.flows.F15?.retail ?? 0);
    checkInvariants(pushed);
    expect(setMarketing(pushed, 'M1', 5)).not.toBeNull();
  }, 120_000);
});

describe('services with spare capacity', () => {
  it('pay for inputs only on work that sells: the inputs of unsold work carry over instead of being lost', () => {
    const g = newGame(1, { personalCash: 900_000_000_00, injection: 800_000_000_00 });
    for (let i = 0; i < 6; i++) build(g, 'C1', 0);
    let made = 0, sold = 0, carriedWeeks = 0;
    for (let t = 0; t < 60; t++) {
      const before = { p: g.flows.C1?.produced ?? 0, s: g.flows.C1?.sold ?? 0 };
      advanceTick(g);
      for (const c of companiesOf(g)) checkInvariants(c);
      const now = { p: g.flows.C1?.produced ?? 0, s: g.flows.C1?.sold ?? 0 };
      if (now.p >= before.p) made += now.p - before.p;
      if (now.s >= before.s) sold += now.s - before.s;
      if ((g.wip?.C1?.qty ?? 0) > 0) carriedWeeks++;
    }
    const cap = g.facilities.reduce((a, f) => a + capacityOf(f, g.tick), 0);
    expect(carriedWeeks).toBeGreaterThan(0);
    expect(g.wip?.C1?.qty ?? 0).toBeLessThanOrEqual(cap);
    // Inputs were used for what sold, plus at most the one week of work still waiting.
    expect(made).toBeLessThanOrEqual(sold + cap);
    expect(g.ledger.wages).toBeGreaterThan(0);
  });
  // A cafe with all its machines in the best city, six weeks into a new world.
  const cafe = () => {
    const s = newWorld(1);
    advance(s, 6);
    const city = bestCityFor(s, 'F18'), others = s.cities!.map((c) => c.id).filter((c) => c !== city);
    expect(build(s, 'F18', city)).toBeNull();
    return { s, f: s.facilities[0], city, others, look: (c: number) => estimateOf(s, 'F18', 1, 100, true, 0, c) };
  };
  it('do not count the idle hours of a site still gaining customers against another one', () => {
    const { s, f, city, others, look } = cafe();
    expect(setStockAuto(s, true)).toBeNull(); // its supplies keep up with its customers
    while (f.buildTicksLeft > 0) advanceTick(s); // it opens with no supplies in, and makes its first sales the week after
    const before = s.cities!.map((c) => look(c.id));
    for (let week = 1; week <= 6; week++) {
      advanceTick(s);
      if (week <= 5) { expect(f.lastUtil).toBeLessThan(0.8); expect(f.lastNote).toMatch(/^Limited/); }
      // It sells all it makes, but for what rounding leaves.
      expect(s.wip?.F18?.qty ?? 0).toBeLessThan(0.06 * capacityOf(f, s.tick) * f.lastUtil);
      for (const c of others) {
        expect(look(c).demandLimited).toBe(false);
        expect(look(c).roic).toBeGreaterThan(before[c].roic - 0.03);
      }
      expect(look(city).roic).toBeGreaterThan(before[city].roic - 0.05);
      expect(look(city).weeklyRevenue).toBeGreaterThan(before[city].weeklyRevenue * 0.9);
    }
  });
  it('count a site that makes more than it sells against another in its city, and not against one elsewhere', () => {
    const { s, f, city, others, look } = cafe(), before = s.cities!.map((c) => look(c.id));
    expect(setAskOffset(s, 'F18', 0.3)).toBeNull();
    while (f.buildTicksLeft > 0) advanceTick(s);
    advance(s, 3);
    expect(s.wip!.F18!.qty).toBeGreaterThan(0);
    expect(look(city).demandLimited).toBe(true);
    expect(look(city).weeklyRevenue).toBeLessThan(before[city].weeklyRevenue * 0.2);
    for (const c of others) expect(look(c).roic).toBeGreaterThan(before[c].roic - 0.05);
    // A second cafe elsewhere at the going price sells what it makes: the first one's unsold work is not held against its city.
    expect(build(s, 'F18', others[0])).toBeNull();
    expect(setCityAskOffset(s, 'F18', others[0], 0)).toBeNull();
    while (s.facilities[1].buildTicksLeft > 0) advanceTick(s);
    advance(s, 1);
    expect(s.facilities[1].lastNote).toMatch(/^Limited/);
    expect(s.wip!.F18!.qty).toBeGreaterThan(0);
    expect(look(others[0]).roic).toBeGreaterThan(before[others[0]].roic - 0.05);
    expect(look(city).weeklyRevenue).toBeLessThan(before[city].weeklyRevenue * 0.2);
  });
  it('sold to companies share one market: unsold work in one city counts in every city, a site filling up in none', () => {
    const run = (id: ProductId, offset = 0) => {
      const s = newGame(1, { personalCash: 90_000_000_00, injection: 80_000_000_00 });
      advance(s, 6);
      const before = s.cities!.map((c) => estimateOf(s, id, 1, 100, true, 0, c.id));
      expect(build(s, id, 1)).toBeNull();
      if (offset) expect(setAskOffset(s, id, offset)).toBeNull();
      while (s.facilities[0].buildTicksLeft > 0) advanceTick(s);
      advance(s, 1);
      expect(s.facilities[0].lastNote).toMatch(/^Limited/);
      return s.cities!.map((c) => estimateOf(s, id, 1, 100, true, 0, c.id).weeklyRevenue / before[c.id].weeklyRevenue);
    };
    for (const id of ['C1', 'T13'] as const) for (const x of run(id)) expect(x).toBeGreaterThan(0.85);
    for (const x of run('K1', 0.5)) expect(x).toBeLessThan(0.2);
  });
  // A rich player in a world some weeks old, with a look at one more site of a service sold to companies.
  const agency = (weeks: number, seed = 1, spans?: number) => {
    const s = newGame(seed, { personalCash: 900_000_000_00, injection: 800_000_000_00, spans });
    advance(s, weeks);
    const look = (id: ProductId = 'C1', x: GameState = s) => estimateOf(x, id, 1, 100, true, 0, 0);
    const open = (id: ProductId = 'C1') => { expect(build(s, id, 0)).toBeNull(); const f = s.facilities.at(-1)!; f.machineWant = Math.round(normalMachines(id, 1)); return f; };
    return { s, look, open };
  };
  it('sold to companies: a site of ours under construction or filling up wants customers before another one', () => {
    const { s, look, open } = agency(20), first = look(), glut = (x: GameState): GameState => ({ ...x, offered: { ...x.offered, C1: x.wanted!.C1! * 2 } });
    const f = open(), before = JSON.stringify(s);
    expect(f.buildTicksLeft).toBeGreaterThan(0);
    // Companies want nearly all that is on offer: a second office will fill as well.
    expect(look().weeklyRevenue).toBeGreaterThan(first.weeklyRevenue * 0.85);
    // Where twice as much is on offer as they want, the first one gets little and a second adds as little.
    expect(look('C1', glut(s)).demandLimited).toBe(true);
    expect(look('C1', glut(s)).weeklyRevenue).toBeLessThan(first.weeklyRevenue * 0.3);
    expect(JSON.stringify(s)).toBe(before);
    while (f.buildTicksLeft > 0) advanceTick(s);
    for (let week = 0; week < 3; week++) {
      expect(f.lastUtil).toBeLessThan(0.999);
      expect(look('C1', glut(s)).weeklyRevenue).toBeLessThan(first.weeklyRevenue * 0.3);
      advanceTick(s);
    }
  });
  it('sold to companies: five sites begun at once are all seen as good, and a year on they are nearly full', () => {
    const { s, look, open } = agency(60), first = look();
    for (let i = 0; i < 5; i++) { expect(look().weeklyRevenue).toBeGreaterThan(first.weeklyRevenue * 0.85); open(); }
    advance(s, 48);
    expect(s.flows.C1!.sold / tunedRecipes().C1.capacityMilli).toBeGreaterThan(4.5);
  }, 60_000);
  it('sold to households: sites being built in a city count against another one there, and against none elsewhere', () => {
    // Managers enough for any number of sites, so that only the customers set a limit.
    const { s } = agency(6, 1, 1000), look = (c: number) => estimateOf(s, 'F18', 1, 100, true, 0, c), size = tunedRecipes().F18.capacityMilli;
    const town = s.cities!.map((c) => c.id).reduce((a, b) => (s.econ![b].demand.F18! < s.econ![a].demand.F18! ? b : a)), city = s.cities!.find((c) => c.id !== town)!.id;
    const elsewhere = look(city), first = look(town);
    expect(first.demandLimited).toBe(false);
    let n = 0;
    while (!look(town).demandLimited && n < 60) { expect(build(s, 'F18', town)).toBeNull(); n++; }
    // What one company can sell in a city is a share of the money its households have for it: the sites built so far fit in that share, and one more would not.
    const most = s.econ![town].budget.F18! * K.maxHouseholdShare, each = (size / 1000) * priceIn(s, 'F18', town) * qualityMult('F18', look(town).quality);
    expect(n).toBeGreaterThan(5);
    expect(n * each).toBeLessThanOrEqual(most);
    expect((n + 1) * each).toBeGreaterThan(most);
    expect(look(town).demandLimited).toBe(true);
    expect(look(town).weeklyRevenue).toBeLessThan(first.weeklyRevenue);
    expect(look(city).weeklyRevenue).toBeCloseTo(elsewhere.weeklyRevenue, 6);
  });
  it('sold to companies: another site is still a good one where companies want nearly all that is on offer', () => {
    const { look, open } = agency(20), first = look('T13');
    for (let i = 0; i < 4; i++) { open('T13'); expect(look('T13').weeklyRevenue).toBeGreaterThan(first.weeklyRevenue * 0.85); }
  });
  it('sold to companies: sites being built change nothing for a full site, other products, or what the outside book buys', () => {
    const { s, look, open } = agency(6);
    const first = look(), f = open();
    while (f.lastUtil < 0.999) advanceTick(s);
    // All of ours are full: judged like a first one.
    expect(look().weeklyRevenue).toBeGreaterThan(first.weeklyRevenue * 0.99);
    const ids = ['F18', 'M4', 'C5', 'M28', 'K1', 'T13'] as const, bare = ids.map((id) => look(id));
    const g = open(); // a second office, which takes land and load of its own
    for (const [i, id] of ids.entries()) { const now = look(id); expect(now.demandLimited, id).toBe(bare[i].demandLimited); expect(Math.abs(now.weeklyRevenue / bare[i].weeklyRevenue - 1), id).toBeLessThan(0.01); }
    s.facilities = s.facilities.filter((x) => x !== g);
    const k = look('K1'); open('K1');
    expect(look('K1').weeklyRevenue).toBeCloseTo(k.weeklyRevenue, 6);
  });
  it('say how many weeks a new one takes to fill, where customers build up', () => {
    const { s, look } = cafe();
    expect(look(0).opening).toEqual({ weeks: 6 });
    expect(estimateOf(s, 'C1', 1, 100, true).opening).toEqual({ weeks: 6 });
    // Not for goods, stores, freight, a building that stands, or a computer-run company.
    for (const id of ['M4', 'C3', 'M28'] as const) expect(estimateOf(s, id, 1, 100, true).opening).toBeUndefined();
    expect(estimateOf(s, 'F18', 1, 100, false).opening).toBeUndefined();
    expect(estimateOf(s.rivals![0], 'F18', 1, 100, true).opening).toBeUndefined();
  });
});

describe('computer-run makers of services', () => {
  const made = ['C1', 'T11', 'T13'] as const;
  /** Sites of a service at computer-run makers, in milli-units a week, beside what was bought and was on offer last week. */
  const market = (s: GameState, id: ProductId) => {
    const makers = s.rivals!.filter((c) => c.ai && c.facilities.some((f) => f.recipe === id)), sites = makers.flatMap((c) => c.facilities.filter((f) => f.recipe === id));
    const used = makers.reduce((a, c) => a + Math.max(0, (c.flows[id]?.produced ?? 0) - (c.flows[id]?.sold ?? 0)), 0);
    return { makers, sites, size: sites.reduce((a, f) => a + capacityOf(f, s.tick), 0), wanted: s.wanted![id]!, offered: s.offered![id]!, used };
  };
  it('stay the size of what is bought, and sell most of what they put on offer', () => {
    for (const seed of [1, 3]) {
      const s = newWorld(seed);
      advance(s, 2); // the first week's stores have nothing on the shelves yet, and buy no campaigns
      for (const f of market(s, 'C1').sites) expect(f.lastUtil).toBeGreaterThan(0.95);
      for (const id of made) for (const f of market(s, id).sites) expect(f.lastUtil, id).toBeGreaterThan(0.7);
      advance(s, 98);
      for (const id of made) {
        const m = market(s, id);
        expect(m.size, id).toBeLessThan((m.wanted + m.used) * 1.15);
        expect(m.wanted / m.offered, id).toBeGreaterThan(0.72);
      }
    }
  }, 120_000);
  it('do not plan a service for their own stores, and plan for other buildings what those really used', () => {
    const s = newWorld(1);
    advance(s, 30);
    const c = s.rivals!.find((x) => x.facilities.some((f) => f.recipe === 'C1'))!, tech = s.rivals!.find((x) => x.facilities.some((f) => f.recipe === 'T11'))!;
    expect(c.facilities.some((f) => f.recipe === 'C6')).toBe(true);
    expect(weeklyNeeds(c, s.tick + 1).get('C1')!).toBeGreaterThan(0);
    expect(ownWork(c, 'C1', s.tick + 1)).toBe(0);
    const all = ownWork({ ...tech, facilities: tech.facilities.map((f) => ({ ...f, lastUtil: 1, lastNote: '' })) }, 'T11', s.tick + 1);
    const half = { ...tech, facilities: tech.facilities.map((f) => ({ ...f, lastUtil: 0.5, lastNote: '' })) };
    expect(ownWork(half, 'T11', s.tick + 1) / all).toBeCloseTo(0.5, 3);
    // Short of something last week, or new: it is planned at full, so that a shortage does not feed itself.
    expect(ownWork({ ...half, facilities: half.facilities.map((f) => ({ ...f, lastNote: 'Short of Cloud Compute' })) }, 'T11', s.tick + 1)).toBe(all);
    expect(ownWork({ ...half, facilities: half.facilities.map((f) => ({ ...f, lastUtil: 0 })) }, 'T11', s.tick + 1)).toBe(all);
  }, 60_000);
  it('that an older save left far too big come down within a year, and stay solvent', () => {
    const s = upgradeSave(JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v17-late.json.gz', import.meta.url))).toString()) as GameState), before = market(s, 'C1');
    expect(before.size).toBeGreaterThan(before.wanted * 2);
    advance(s, 48);
    const now = market(s, 'C1');
    expect(now.size).toBeLessThan(now.wanted * 1.15);
    for (const id of made) for (const c of market(s, id).makers) { expect(c.ledger.overdraft).toBe(0); expect(c.ledger.cash).toBeGreaterThan(0); expect(c.ai!.rescues ?? 0).toBe(0); }
  }, 120_000);
});

describe('city labor', () => {
  it('levels wages across cities when freight is free, and lets freight hold a wage gap open when it is not', () => {
    const spread = (s: GameState) => [0, 1, 2].map((k) => { const w = s.econ!.map((e) => e.wage[k]); return Math.max(...w) / Math.min(...w); });
    const fee = K.freightFeePerM3KmCents, rent = LAND.rentYield;
    try {
      // With nothing to pay for distance or for land, makers of shippable goods follow cheap labor until wages meet.
      (K as { freightFeePerM3KmCents: number }).freightFeePerM3KmCents = 0;
      LAND.rentYield = 0;
      const s = newGame(1);
      for (const x of spread(s)) expect(x).toBeLessThan(1.1);
      advance(s, 96);
      for (const x of spread(s)) expect(x).toBeLessThan(1.15);
      for (const c of s.rivals ?? []) expect(c.ledger.overdraft).toBe(0);
    } finally { (K as { freightFeePerM3KmCents: number }).freightFeePerM3KmCents = fee; LAND.rentYield = rent; }
    // With freight, sitting near customers and suppliers is worth more than cheap labor for bulky goods, so a gap stays.
    const s = newGame(1);
    advance(s, 48);
    expect(spread(s)[0]).toBeGreaterThan(1.1);
    expect(spread(s)[0]).toBeLessThan(1.6);
    for (const c of s.rivals ?? []) expect(c.ledger.overdraft).toBe(0);
  }, 180_000);
  it('pays more as a labor tier runs out, steeply near the end', () => {
    const s = newGame(1);
    const city = s.cities![2];
    const before = s.econ![2].wage[2];
    // Take every free degreed person in the smallest city off the market.
    s.otherJobs![2][2] += Math.floor(s.econ![2].unemployed[2]);
    refreshEconomy(s, false);
    expect(s.econ![2].unemployed[2]).toBeLessThan(2);
    expect(s.econ![2].wage[2]).toBeGreaterThan(before * 1.2);
    expect(city.people[2]).toBeGreaterThan(0);
  });
});

describe('population follows companies', () => {
  const total = (s: GameState) => s.cities!.reduce((a, c) => a + c.people[0] + c.people[1] + c.people[2], 0);
  it('brings people as a company grows toward its cap and sends them away when it freezes', () => {
    const s = newGame(1, { personalCash: 5_000_000_00, injection: 4_000_000_00 });
    const open = total(s);
    advance(s, 4);
    expect(total(s)).toBe(open);
    build(s, 'F18');
    build(s, 'F15');
    advance(s, 12);
    const load = complexity(s);
    expect(populationTarget(s)).toBeCloseTo(K.popPerCu * load.cap * Math.min(1, load.ratio), 5);
    expect(total(s) - open).toBeGreaterThan(populationTarget(s) * 0.9);
    expect(total(s) - open).toBeLessThan(populationTarget(s) * 1.1 + 3);
    s.frozen = true;
    advance(s, 12);
    expect(Math.abs(total(s) - open)).toBeLessThan(3);
  });
  it('absorbs a wave of joiners without moving wages or prices much', () => {
    const s = newGame(1);
    advance(s, 24);
    const open = total(s);
    const wage = s.econ![0].wage[0];
    const price = priceOf(s, 'F18');
    s.standIns = 300;
    advance(s, 48);
    expect(total(s)).toBeGreaterThan(open * 1.3);
    expect(Math.abs(s.econ![0].wage[0] / wage - 1)).toBeLessThan(0.05);
    expect(Math.abs(priceOf(s, 'F18') / price - 1)).toBeLessThan(0.1);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
  }, 120_000);
});

describe('what workers can buy', () => {
  it('measures a wide gap in a town with no local shops or services, and wages answer it when switched on', () => {
    const s = newGame(1);
    // The first year runs higher while stores fill their shelves; how fast it settles differs by a few weeks from realm to realm.
    advance(s, 60);
    for (const g of s.basketGap!) for (const x of g) expect(x).toBeLessThan(K.basketGapNormal);
    for (const c of s.rivals ?? []) c.facilities = c.facilities.filter((f) => !(f.city === 2 && sellsLocally(f.recipe)));
    advance(s, 24);
    expect(s.basketGap![2][2]).toBeGreaterThan(0.4);
    expect(s.basketGap![0][2]).toBeLessThan(K.basketGapNormal);
    const keep = K.wageBasketSens;
    const set = (v: [number, number, number]) => { (K as { wageBasketSens: [number, number, number] }).wageBasketSens = v; refreshEconomy(s, false); };
    try {
      set([0, 0, 0]);
      const before = s.econ![2].wage[2];
      set([0.25, 0.5, 0.8]);
      expect(s.econ![2].wage[2]).toBeGreaterThan(before * 1.2);
    } finally { set(keep); }
  }, 120_000);
});

describe('freight on purchases', () => {
  it('charges the buyer by distance, caps bulky goods at the bulk rate, and ranks offers by delivered cost', () => {
    const s = newGame(1);
    advance(s, 60);
    // Bulk rate: never more than the set share of value per 100 km.
    for (const id of ALL_PRODUCT_IDS) if (RECIPES[id].storable) {
      expect(freightPerUnit(s, id, 0, 0)).toBe(0);
      const km = Math.hypot(s.cities![0].x - s.cities![1].x, s.cities![0].y - s.cities![1].y);
      // The week's freight price level sits on top; it never passes the public carrier's rate.
      expect(freightPerUnit(s, id, 0, 1)).toBeLessThanOrEqual(Math.ceil(RECIPES[id].referenceUnitPriceCents * K.bulkFreightSharePer100Km * km / 100 * TRANSPORT.publicPremium));
    }
    const id = ALL_PRODUCT_IDS.find((x) => RECIPES[x].storable && inputOffers(s, x, 0).filter((o) => o.kind === 'company').length > 0 && freightPerUnit(s, x, 0, 2) > 0)!;
    expect(id).toBeDefined();
    for (const city of [0, 1, 2]) {
      const offers = inputOffers(s, id, city);
      const value = (o: { unit: number; freight: number; quality: number }) => (o.unit + o.freight) / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, o.quality));
      for (let i = 1; i < offers.length; i++) expect(value(offers[i])).toBeGreaterThanOrEqual(value(offers[i - 1]) - 1e-6);
      // A limit is on the delivered price.
      const o = offers[0];
      expect(offerPasses(id, o, { maxPrice: o.unit + o.freight })).toBe(true);
      if (o.freight > 0) expect(offerPasses(id, o, { maxPrice: o.unit + o.freight - 1 })).toBe(false);
    }
    // The same seller costs more to buy from in a city it does not make the good in.
    const far = [0, 1, 2].map((city) => inputOffers(s, id, city).find((o) => o.kind === 'company')!.freight);
    expect(Math.max(...far)).toBeGreaterThan(Math.min(...far));
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
  }, 120_000);
  it('prices what sells only where it is made city by city', () => {
    const s = newGame(1);
    advance(s, 48);
    const row = s.market.cityPrice?.F18;
    expect(row?.length).toBe(s.cities!.length);
    for (const p of row!) expect(p / priceOf(s, 'F18')).toBeGreaterThan(0.7);
    expect(priceIn(s, 'F18', 1)).toBe(row![1]);
    expect(priceIn(s, 'F15', 1)).toBe(priceOf(s, 'F15'));
  }, 120_000);
});

describe('service prices by city', () => {
  it('lets a player fix a selling price in dollars, next cycle, and go back to following the market', () => {
    const s = newGame(1);
    advance(s, 2);
    const was = sellUnitPrice(s, 'F15', 60);
    setAskPrice(s, 'F15', was + 500);
    expect(sellUnitPrice(s, 'F15', 60)).toBe(was);
    advance(s, 1);
    expect(sellUnitPrice(s, 'F15', 60)).toBe(was + 500);
    expect(sellUnitPrice(s, 'F15', 80)).toBe(was + 500);
    setAskPrice(s, 'F15', null);
    advance(s, 1);
    expect(sellUnitPrice(s, 'F15', 80)).toBeGreaterThan(sellUnitPrice(s, 'F15', 60));
  }, 60_000);
  it('lets a player price a service in one city apart from the rest, next cycle, and refuses it for products', () => {
    const s = newGame(1);
    advance(s, 4);
    expect(setCityAskOffset(s, 'F15', 0, 0.1)).not.toBeNull();
    const q = 60, before = [0, 1].map((c) => sellUnitPriceIn(s, 'F18', q, c));
    expect(setCityAskOffset(s, 'F18', 1, 0.1)).toBeNull();
    expect(sellUnitPriceIn(s, 'F18', q, 1)).toBe(before[1]);
    advance(s, 1);
    expect(sellUnitPriceIn(s, 'F18', q, 1) / priceIn(s, 'F18', 1)).toBeGreaterThan(sellUnitPriceIn(s, 'F18', q, 0) / priceIn(s, 'F18', 0) * 1.08);
    setCityAskOffset(s, 'F18', 1, null);
    advance(s, 1);
    expect(sellUnitPriceIn(s, 'F18', q, 1) / priceIn(s, 'F18', 1)).toBeCloseTo(sellUnitPriceIn(s, 'F18', q, 0) / priceIn(s, 'F18', 0), 2);
  }, 60_000);
});
describe('stock has a place', () => {
  it('keeps stock in the city that made or ordered it and charges freight to use it elsewhere', () => {
    const s = newGame(1);
    for (const c of [s, ...(s.rivals ?? [])]) checkInvariants(c);
    advance(s, 30);
    let placed = 0;
    for (const c of [s, ...(s.rivals ?? [])]) {
      checkInvariants(c);
      for (const [id, at] of Object.entries(c.invAt ?? {})) {
        const made = new Set(c.facilities.filter((f) => f.recipe === id).map((f) => f.city ?? 0));
        // What a company makes and does not use itself sits only where it makes it.
        const uses = c.facilities.some((f) => RECIPES[f.recipe].inputs.some((i) => i.productId === id)) || isStoreGood(c, id as ProductId);
        // A maker that moves buildings to a cheaper city leaves a little stock behind where it was made, so a small share may sit elsewhere.
        if (made.size && !uses) {
          const total = at!.reduce((a, n) => a + n, 0), away = at!.reduce((a, n, city) => a + (made.has(city) ? 0 : n), 0);
          if (total > 0) { expect(away / total).toBeLessThan(0.1); placed++; }
        }
      }
    }
    expect(placed).toBeGreaterThan(0);
    // A rival's offer is split by the city its stock is in, and the nearer pile costs less to bring in.
    const id = ALL_PRODUCT_IDS.find((x) => new Set(inputOffers(s, x, 0).filter((o) => o.kind === 'company').map((o) => o.city)).size > 1);
    if (id) {
      const offers = inputOffers(s, id, 0).filter((o) => o.kind === 'company');
      expect(offers.find((o) => o.city === 0)?.freight ?? 0).toBe(0);
      expect(offers.some((o) => o.city !== 0 && o.freight > 0)).toBe(true);
    }
  }, 120_000);
});
function isStoreGood(c: GameState, id: ProductId): boolean {
  return c.facilities.some((f) => merchOf(f.recipe).includes(id));
}

describe('selling to businesses', () => {
  it('lets a lone player sell a full building of an industrial good at the going price', () => {
    const capex = RECIPES.M4.baseFacilityCapexCents;
    const r = runBot('M4', strategies.standalone('M4'), 96, { personalCash: capex * 2, injection: Math.round(capex * 1.3) });
    const s = r.state;
    // The follower bot only cuts price when stock piles up, so it never had to.
    expect(s.policy.M4!.askOffset).toBeGreaterThanOrEqual(-0.02);
    let made = 0, sold = 0;
    for (let i = 0; i < 12; i++) { advance(s, 1); made += s.flows.M4?.produced ?? 0; sold += s.flows.M4?.sold ?? 0; }
    expect(sold).toBeGreaterThan(made * 0.9);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
  }, 180_000);
});

describe('where to build', () => {
  it('reports demand, makers and return by city, and the room left for a newcomer', () => {
    const s = newGame(1);
    advance(s, 12);
    const b = buildBrief(s, 'F15');
    expect(b.local).toBe(false);
    expect(b.cities.length).toBe(s.cities!.length);
    expect(b.households).toBe(b.cities.reduce((a, c) => a + c.demand, 0));
    expect(b.households).toBeGreaterThan(0);
    expect(b.capacity).toBe(b.cities.reduce((a, c) => a + c.capacity, 0));
    expect(b.capacity).toBeGreaterThan(0);
    expect(b.room).toBeCloseTo((b.households + b.business - b.capacity) / (b.households + b.business), 9);
    for (const c of b.cities) { expect(c.wage).toBe(s.econ![c.city].wage[b.tier]); expect(Number.isFinite(c.roic)).toBe(true); }
    // A service is judged city by city.
    const cafe = buildBrief(s, 'F18');
    expect(cafe.local).toBe(true);
    expect(cafe.roomByCity.length).toBe(s.cities!.length);
    // Building more of it takes room away in that city only.
    const before = cafe.roomByCity.slice();
    build(s, 'F18', 1);
    advance(s, 1);
    const after = buildBrief(s, 'F18');
    expect(after.cities[1].capacity).toBeGreaterThan(cafe.cities[1].capacity);
    expect(after.roomByCity[1]).toBeLessThan(before[1] + 0.02);
  }, 120_000);
});

/** A founder with money for several large buildings and no rivals, to look at one rule at a time. */
const RICH = { rivals: false, personalCash: 40_000_000_00, injection: 30_000_000_00 };

describe('physical rules: crops', () => {
  it('keeps a crop in the ground for its growth time, then brings it in as one harvest', () => {
    const s = newGame(11, { rivals: false });
    expect(build(s, 'F5')).toBeNull();
    const f = s.facilities[0];
    const weeks = growthTicks('F5');
    advance(s, K.buildTicks);
    let grown = 0, harvests = 0, last = 0;
    for (let t = 0; t < weeks * 3 + 2; t++) {
      const before = cropInGround(f).qty;
      advanceTick(s);
      checkInvariants(s);
      const made = s.flows.F5?.produced ?? 0;
      if (made > 0) { harvests++; last = made; expect(made).toBeGreaterThanOrEqual(before); expect(cropInGround(f).qty).toBe(0); }
      else if (f.lastUtil > 0) { expect(cropInGround(f).qty).toBeGreaterThan(before); grown++; }
    }
    expect(harvests).toBeGreaterThanOrEqual(2);
    expect(harvests).toBeLessThanOrEqual(3);
    // A harvest is about a growth time's worth of weekly output.
    expect(last).toBeGreaterThan(capacityNow(f, s.tick) * weeks * 0.5);
    expect(grown).toBeGreaterThan(weeks);
  });
  it('writes off a crop in the ground when the farm is sold', () => {
    const s = newGame(11, { rivals: false });
    build(s, 'F5');
    advance(s, K.buildTicks + 3);
    expect(cropInGround(s.facilities[0]).cost).toBeGreaterThan(0);
    expect(divest(s, s.facilities[0].id)).toBeNull();
    checkInvariants(s);
  });
  it('keeps a computer-run block of farms sown in turn, so the realm has a harvest every week', () => {
    const s = newGame(4);
    const farms = companiesOf(s).filter((c) => c.ai && c.facilities.some((f) => f.recipe === 'F1'));
    expect(farms.length).toBeGreaterThan(0);
    for (const c of farms) for (const f of c.facilities) if (f.recipe === 'F1') expect(f.crop!.length).toBe(growthTicks('F1') - 1);
    for (let t = 0; t < 6; t++) {
      advanceTick(s);
      let made = 0;
      for (const c of farms) made += c.flows.F1?.produced ?? 0;
      expect(made).toBeGreaterThan(0);
      for (const c of companiesOf(s)) checkInvariants(c);
    }
  });
});

describe('physical rules: soil', () => {
  it('wears with each harvest, costs crop quality, and is held by chemicals up to the level set', () => {
    const worn = newGame(12, { rivals: false }), kept = newGame(12, { rivals: false });
    for (const s of [worn, kept]) { build(s, 'F5'); s.facilities[0].site = 0.7; }
    expect(setSoilCare(kept, kept.facilities[0].id, { floor: 0.7 })).toBeNull();
    expect(setSoilCare(kept, 99, { floor: 0.7 })).not.toBeNull();
    advance(worn, 96); advance(kept, 96);
    checkInvariants(worn); checkInvariants(kept);
    const a = worn.facilities[0], b = kept.facilities[0];
    // Two years of harvests at the catalog's wear, less the winters.
    expect(soilOf(a)).toBeLessThan(0.7 - 0.015);
    expect(soilOf(a)).toBeGreaterThan(0.45);
    expect(soilOf(b)).toBeGreaterThan(0.695);
    expect(b.lastQuality).toBeGreaterThan(a.lastQuality);
    // Holding it costs chemicals: a small share of revenue, as the estimate says.
    expect(soilUpkeepShare('F5')).toBeGreaterThan(0.005);
    expect(soilUpkeepShare('F5')).toBeLessThan(0.04);
    expect(b.pnl.materials).toBeGreaterThan(a.pnl.materials);
  });
  it('wears neglected soil from the grade it was found at to nothing in ten years of full work, whatever the grade', () => {
    for (const grade of [0.9, 0.3]) {
      const s = newGame(12, { rivals: false });
      build(s, 'F1');
      const f = s.facilities[0];
      f.buildTicksLeft = 0; f.site = grade; f.soil = grade;
      for (let t = 0; t < 5 * K.ticksPerYear; t++) wearSoil(f, 1, t);
      expect(soilOf(f)).toBeCloseTo(grade / 2, 6);
      for (let t = 0; t < 5 * K.ticksPerYear - 1; t++) wearSoil(f, 1, t);
      expect(soilOf(f)).toBeGreaterThan(0);
      wearSoil(f, 1, 0); wearSoil(f, 1, 0);
      expect(soilOf(f)).toBe(0);
    }
  });
  it('keeps a full harvest while any soil is left, and cuts it, without stopping it, once the soil is at nothing', () => {
    const s = newGame(12, { rivals: false });
    build(s, 'F5');
    const f = s.facilities[0];
    advance(s, K.buildTicks + 1);
    f.site = 0.6; f.soil = 0.6;
    const full = capacityNow(f, s.tick);
    // Worn soil costs quality, not volume: even the last sliver grows the whole crop.
    f.soil = 0.001;
    expect(soilYield(f)).toBe(1);
    expect(capacityNow(f, s.tick)).toBe(full);
    // At true nothing the field still produces, at a penalty.
    f.soil = 0;
    expect(soilYield(f)).toBe(K.deadSoilYield);
    expect(capacityNow(f, s.tick) / full).toBeCloseTo(K.deadSoilYield, 3);
    expect(K.deadSoilYield).toBeGreaterThan(0);
    // The spec's rule, soil never touches volume, is the same setting at 1.
    const tune = K as unknown as { deadSoilYield: number };
    const was = tune.deadSoilYield;
    tune.deadSoilYield = 1;
    try { expect(capacityNow(f, s.tick)).toBe(full); } finally { tune.deadSoilYield = was; }
    // Dead soil still farms, at the lowest quality the farm can make: nothing left of the soil's share.
    advance(s, growthTicks('F5') + 2);
    expect(f.lastUtil).toBeGreaterThan(0);
    const dead = f.lastQuality;
    f.soil = 0.6;
    advance(s, 2);
    expect(f.lastQuality).toBeGreaterThan(dead + 100 * (qualityWeightsOf('F5').fertility ?? 0) * 0.5);
    checkInvariants(s);
  });
  it('gives farms machines like any other building, with a switch that takes them off', () => {
    const s = newGame(12, { rivals: false });
    build(s, 'F1');
    const f = s.facilities[0];
    // As shipped: a farm goes up empty, its machines are bought, wear and count toward crop quality.
    expect(usesMachines('F1')).toBe(true);
    expect(buildCostCents('F1')).toBe(RECIPES.F1.baseFacilityCapexCents);
    expect(f.machines).toEqual([]);
    expect(qualityWeightsOf('F1').machinery).toBeGreaterThan(0);
    expect(estimateOf(s, 'F1').machines).toBeGreaterThan(0);
    // Switched off, a farm runs on its land alone.
    const tune = K as unknown as { farmsHaveNoMachines: boolean };
    tune.farmsHaveNoMachines = true;
    try {
      const t = newGame(12, { rivals: false });
      const before = t.ledger.cash;
      build(t, 'F1');
      const g = t.facilities[0];
      expect(buildCostCents('F1')).toBe(Math.round(RECIPES.F1.baseFacilityCapexCents * (1 - K.restoreCostShareOfCapex)));
      // The land part of the price moves with the city's land; the building's own part is fixed.
      expect(before - t.ledger.cash).toBe(g.book + g.land!.cost);
      expect(g.book).toBe(buildCostCents('F1') - landRef('F1'));
      expect(usesMachines('F1')).toBe(false);
      expect(usesMachines('M4')).toBe(true);
      expect(g.machines).toBeUndefined();
      expect(setMachineWant(t, g.id, 3)).not.toBeNull();
      const w = qualityWeightsOf('F1');
      expect(w.machinery).toBeUndefined();
      expect(Object.values(w).reduce((a: number, v) => a + (v as number), 0)).toBeCloseTo(1, 9);
      expect(estimateOf(t, 'F1').machines).toBe(0);
      advance(t, 16);
      expect(g.lastUtil).toBeGreaterThan(0.5);
      expect(g.condition).toBe(1);
      expect(soilOf(g)).toBeLessThan(g.site);
      checkInvariants(t);
    } finally { tune.farmsHaveNoMachines = false; }
  });
  it('respects the weekly spend cap on chemicals', () => {
    const s = newGame(12, { rivals: false });
    build(s, 'F5');
    const f = s.facilities[0];
    f.site = 0.9; f.soil = 0.5;
    setSoilCare(s, f.id, { floor: 0.9, cap: 0 });
    advance(s, 12);
    const low = soilOf(f);
    expect(low).toBeLessThan(0.5);
    setSoilCare(s, f.id, { cap: null });
    advance(s, 4);
    expect(soilOf(f)).toBeGreaterThan(low + 0.02);
    // It can win back only so much in a week.
    expect(soilOf(f)).toBeLessThanOrEqual(low + 4 * K.soilMaxRestorePerWeek + 1e-9);
    checkInvariants(s);
  });
  it('rests the fields in winter when told to: nothing is tended, the crew is on the paused rate and the soil recovers', () => {
    const s = newGame(12, { rivals: false });
    build(s, 'F5');
    const f = s.facilities[0];
    f.site = 0.8; f.soil = 0.6;
    setSoilCare(s, f.id, { winterFallow: true });
    advance(s, 30);
    const busy = wagesNow(f);
    const before = soilOf(f);
    while (dateOf(s.tick + 1).seasonName !== 'Winter') advanceTick(s);
    const atAutumnEnd = soilOf(f);
    expect(atAutumnEnd).toBeLessThan(before + 1e-9);
    advance(s, 12);
    expect(f.resting).toBe(true);
    expect(f.lastUtil).toBe(0);
    expect(wagesNow(f)).toBeLessThan(busy * 0.5);
    expect(soilOf(f)).toBeCloseTo(atAutumnEnd + 12 * K.fallowRecoveryPerWeek, 6);
    advance(s, 2);
    expect(f.resting).toBe(false);
    expect(f.lastUtil).toBeGreaterThan(0);
    checkInvariants(s);
  });
});

describe('physical rules: deposits', () => {
  it('digs a finite deposit down: grade fades, the tail comes out slowly, and an empty mine makes nothing', () => {
    const s = newGame(13, RICH);
    expect(build(s, 'M1')).toBeNull();
    const f = s.facilities[0];
    const [lo, hi] = K.reserveSizeSpread;
    expect(f.reserve0!).toBeGreaterThanOrEqual(Math.floor(averageReserve('M1', 1) * lo));
    expect(f.reserve0!).toBeLessThanOrEqual(Math.ceil(averageReserve('M1', 1) * hi));
    advance(s, K.buildTicks + 8);
    const dug = f.reserve0! - f.reserve!;
    expect(dug).toBeGreaterThan(0);
    // What left the ground is what was made.
    expect(dug).toBeLessThanOrEqual(capacityNow(f, s.tick) * 9);
    const fresh = depositGrade(f);
    const full = capacityNow(f, s.tick);
    f.reserve = Math.round(f.reserve0! * 0.5);
    expect(depositGrade(f)).toBeLessThan(fresh);
    expect(reserveFactor(f)).toBe(1);
    f.reserve = Math.round(f.reserve0! * K.reserveTailShare * 0.5);
    expect(reserveFactor(f)).toBeCloseTo(0.5, 2);
    expect(capacityNow(f, s.tick)).toBeLessThan(full * 0.55);
    advanceTick(s);
    expect(s.exceptions.some((e) => e.facilityId === f.id && /deposit/.test(e.text))).toBe(true);
    f.reserve = 0;
    advanceTick(s);
    expect(f.lastUtil).toBe(0);
    expect(s.flows.M1?.produced ?? 0).toBe(0);
    expect(s.exceptions.some((e) => e.level === 'bad' && /exhausted/.test(e.text))).toBe(true);
    checkInvariants(s);
  });
  it('opens a new deposit by prospecting: it costs money, takes weeks, and replaces grade and reserve', () => {
    const s = newGame(13, RICH);
    build(s, 'M1');
    const f = s.facilities[0];
    advance(s, K.buildTicks + 2);
    f.reserve = 0;
    const book = f.book, cash = s.ledger.cash + s.ledger.revolver;
    expect(prospect(s, f.id)).toBeNull();
    expect(prospect(s, f.id)).not.toBeNull();
    expect(f.book).toBe(book + prospectCost(f));
    expect(s.ledger.cash + s.ledger.revolver).toBe(cash - prospectCost(f));
    advance(s, K.prospectTicks - 1);
    expect(f.reserve).toBe(0);
    advance(s, 2);
    expect(f.prospect).toBeUndefined();
    expect(f.reserve!).toBeGreaterThan(0);
    expect(f.site).toBeGreaterThanOrEqual(0.3);
    expect(f.lastUtil).toBeGreaterThan(0);
    checkInvariants(s);
    // Only mines have deposits, and a living stock is not prospected.
    build(s, 'M4'); build(s, 'R2');
    expect(prospect(s, s.facilities[1].id)).not.toBeNull();
    expect(prospect(s, s.facilities[2].id)).not.toBeNull();
  });
  it('orders the search by itself when set to, before the deposit runs low enough to slow the mine', () => {
    const s = newGame(13, RICH);
    build(s, 'M1');
    const f = s.facilities[0];
    expect(prospect(s, f.id, true)).toBeNull();
    advance(s, K.buildTicks + 1);
    f.reserve = Math.round(f.reserve0! * (K.autoProspectAt - 0.01));
    advanceTick(s);
    expect(f.prospect).toBeDefined();
    advance(s, K.prospectTicks + 1);
    expect(reserveLeft(f)).toBeGreaterThan(0.9);
    checkInvariants(s);
  });
  it('writes the deposit down as it is dug, on top of ordinary depreciation', () => {
    const s = newGame(13, RICH), flat = newGame(13, RICH);
    build(s, 'M1'); build(flat, 'M4');
    advance(s, K.buildTicks + 48); advance(flat, K.buildTicks + 48);
    const m = s.facilities[0], o = flat.facilities[0];
    expect(m.accumDep / m.book).toBeGreaterThan(o.accumDep / o.book);
    expect(depletionCapexShare('M1')).toBeCloseTo(K.prospectCostShare / K.reserveYears, 9);
    expect(depletionCapexShare('R2')).toBe(0);
    checkInvariants(s);
  });
  it('lets forests grow back: a normal take holds the stock, a heavy one runs it down', () => {
    const normal = newGame(14, { rivals: false }), heavy = newGame(14, { rivals: false });
    build(normal, 'R2'); build(heavy, 'R2');
    heavy.facilities[0].staffPct = 133;
    heavy.facilities[0].machineWant = normalMachines('R2', 1) * 2;
    advance(normal, 60); advance(heavy, 60);
    expect(reserveLeft(normal.facilities[0])).toBeGreaterThan(0.97);
    expect(reserveLeft(heavy.facilities[0])).toBeLessThan(reserveLeft(normal.facilities[0]));
    checkInvariants(normal); checkInvariants(heavy);
  });
});

describe('physical rules: power', () => {
  it('has households want more power in summer and winter, the same over a whole year', () => {
    const by = [0, 12, 24, 36].map((t) => seasonalDemand('E3', t + 1));
    expect(by.reduce((a, b) => a + b, 0) / 4).toBeCloseTo(1, 9);
    expect(by[1]).toBeGreaterThan(by[0]);
    expect(by[3]).toBeGreaterThan(by[2]);
    expect(seasonalDemand('F15', 13)).toBe(1);
    const s = newGame(15);
    // A new realm's prices take a few weeks to settle, and demand moves with price, so spring is read once they have.
    advance(s, 11);
    const spring = householdDemand(s, 'E3');
    advance(s, 2);
    expect(dateOf(s.tick + 1).seasonName).toBe('Summer');
    expect(householdDemand(s, 'E3')).toBeGreaterThan(spring * 1.05);
  });
  it('switches a plant\'s peaker reserve in only at or above the price set, for more output, and counts what the reserve made for its extra fuel', () => {
    const s = newGame(15, RICH);
    expect(build(s, 'E3')).toBeNull();
    const f = s.facilities[0];
    advance(s, K.buildTicks + 1);
    const base = capacityNow(f, s.tick);
    expect(setPeaker(s, f.id, true, priceIn(s, 'E3', f.city) * 2)).toBeNull();
    advanceTick(s);
    expect(f.peaking).toBe(false);
    expect(capacityNow(f, s.tick)).toBe(base);
    expect(setPeaker(s, f.id, true, 1)).toBeNull();
    advanceTick(s);
    expect(f.peaking).toBe(true);
    expect(capacityNow(f, s.tick)).toBeGreaterThan(base * (1 + K.peakerExtra) - 2);
    // Only the units beyond the plant's ordinary capacity burn the extra fuel.
    const cap = capacityNow(f, s.tick);
    expect(peakerUnits(f, cap, cap)).toBeGreaterThan(cap - base - 2);
    expect(peakerUnits(f, base, cap)).toBeLessThanOrEqual(1);
    expect(setPeaker(s, f.id, false)).toBeNull();
    advanceTick(s);
    expect(f.peaking).toBe(false);
    checkInvariants(s);
    build(s, 'M4');
    expect(setPeaker(s, s.facilities[1].id, true)).not.toBeNull();
  });
  it('never carries power into the next week', () => {
    const s = newGame(15);
    build(s, 'E3');
    advance(s, 30);
    for (const c of companiesOf(s)) expect(c.inv.E3?.qty ?? 0).toBe(0);
  });
});

describe('physical rules: returns', () => {
  it('keeps a lone farm, a lone mine and a lone power plant near the target return', () => {
    for (const id of ['F1', 'M1', 'E3'] as ProductId[]) {
      const capex = buildCostCents(id);
      // Averaged over three realms: a farm's return swings by several points from one realm to the next.
      let avg = 0;
      for (const seed of [1, 2, 3]) {
        const r = runBot(id, strategies.standalone(id), 240, { seed, personalCash: capex * 2, injection: Math.round(capex * 1.3) });
        avg += r.yearlyIncome.slice(1).reduce((x, y) => x + y, 0) / 4 / capex / 3;
        expect(r.maxOverdraft, id).toBe(0);
        checkInvariants(r.state);
      }
      expect(avg, id).toBeGreaterThan(0.06);
      expect(avg, id).toBeLessThan(0.14);
    }
  }, 120_000);
});

import { inputsOf, crewOf, addFeature, removeFeature, featureSlots, featureCost, featureLive, machineRoom, shipsHome, upgradeCost as growCost, upgrade as grow } from '../src/engine/index.ts';
import { FEATURE_RULES, FEATURES } from '../src/data/features.ts';
describe('building upgrades', () => {
  const rich = (): GameState => newGame(3, { personalCash: 50_000_000_00, injection: 50_000_000_00, rivals: false });
  it('gives slots with expansion up to a fixed most, while levels have no ceiling', () => {
    expect(featureSlots(1)).toBe(FEATURE_RULES.slotsBase);
    expect(featureSlots(1 + FEATURE_RULES.levelsPerSlot)).toBe(FEATURE_RULES.slotsBase + 1);
    expect(featureSlots(50)).toBe(FEATURE_RULES.slotsMax);
  });
  it('takes weeks to put an upgrade in, charges its share of the shell, and keeps the books balanced', () => {
    const s = rich();
    buildEmpty(s, 'F15');
    const f = s.facilities[0];
    expect(addFeature(s, f.id, 'shipHome')).toMatch(/construction/);
    advance(s, K.buildTicks);
    const cost = featureCost(s, f, 'shipHome'), book = f.book;
    expect(shipsHome(s, 'F15')).toBe(false);
    expect(addFeature(s, f.id, 'shipHome')).toBeNull();
    expect(f.book).toBe(book + cost);
    assertBalanced(s.ledger);
    expect(featureLive(f, 'shipHome')).toBe(false);
    advance(s, FEATURE_RULES.buildTicks);
    expect(featureLive(f, 'shipHome')).toBe(true);
    expect(shipsHome(s, 'F15')).toBe(true);
    // One slot at level 1: a second upgrade needs a swap or an expansion.
    expect(addFeature(s, f.id, 'machineRoom')).toMatch(/slot/);
    expect(addFeature(s, f.id, 'signage')).toMatch(/cannot use/);
    assertBalanced(s.ledger);
  });
  it('swaps an upgrade with neither working meanwhile, and writes the old one off', () => {
    const s = rich();
    buildEmpty(s, 'F15');
    const f = s.facilities[0];
    advance(s, K.buildTicks);
    addFeature(s, f.id, 'shipHome');
    advance(s, FEATURE_RULES.buildTicks);
    const before = machineRoom(f), book = f.book, paid = f.features![0].v;
    expect(addFeature(s, f.id, 'machineRoom', 'shipHome')).toBeNull();
    expect(featureLive(f, 'shipHome')).toBe(false);
    expect(machineRoom(f)).toBe(before);
    expect(f.book).toBe(book - paid + featureCost(s, f, 'machineRoom'));
    assertBalanced(s.ledger);
    advance(s, FEATURE_RULES.buildTicks);
    expect(machineRoom(f)).toBe(before * (K.machineMaxMultiple / FEATURE_RULES.machineBaseMultiple));
    expect(setMachineWant(s, f.id, machineRoom(f))).toBeNull();
    expect(setMachineWant(s, f.id, machineRoom(f) + 1)).toMatch(/room/);
    // Taking it out holds the slot until the work is done.
    expect(removeFeature(s, f.id, 'machineRoom')).toBeNull();
    expect(machineRoom(f)).toBe(before);
    expect(addFeature(s, f.id, 'shipHome')).toMatch(/slot/);
    advance(s, FEATURE_RULES.buildTicks);
    expect(addFeature(s, f.id, 'shipHome')).toBeNull();
    assertBalanced(s.ledger);
  });
  it('makes expansion cost more for each upgrade the building holds', () => {
    const s = rich();
    buildEmpty(s, 'F15');
    const f = s.facilities[0];
    advance(s, K.buildTicks);
    const plain = growCost(s, f);
    addFeature(s, f.id, 'shipHome');
    expect(growCost(s, f)).toBe(Math.round(plain * (1 + FEATURES.shipHome.costShare)));
    const paid = f.features![0].v;
    advance(s, FEATURE_RULES.buildTicks);
    expect(grow(s, f.id)).toBeNull();
    expect(f.features![0].v).toBeGreaterThan(paid);
    assertBalanced(s.ledger);
  });
  it('lets a control station make each automation level save more hours', () => {
    const s = rich();
    buildEmpty(s, 'M4');
    const f = s.facilities[0];
    advance(s, K.buildTicks);
    expect(automate(s, f.id)).toBeNull();
    advance(s, K.automationTicks);
    const before = crewOf(f);
    expect(addFeature(s, f.id, 'controlStation')).toBeNull();
    advance(s, FEATURE_RULES.buildTicks);
    expect(crewOf(f)).toBeCloseTo((before * (1 - K.automationHoursCut - FEATURE_RULES.controlStationCut)) / (1 - K.automationHoursCut), 6);
    expect(addFeature(s, f.id, 'aiIntegration', 'controlStation')).toMatch(/cannot use/);
  });
  it('has rented software do part of an office crew\'s hours with AI integration, and none without seats to rent', () => {
    const s = newGame(3, { personalCash: 50_000_000_00, injection: 50_000_000_00 });
    build(s, 'K1');
    const f = s.facilities[0];
    setAllowImport(s, 'T13', true);
    advance(s, K.buildTicks);
    const crew = crewOf(f);
    expect(addFeature(s, f.id, 'aiIntegration')).toBeNull();
    advance(s, FEATURE_RULES.buildTicks + 2);
    expect(f.aiLive).toBeGreaterThan(0);
    expect(f.aiLive).toBeLessThanOrEqual(FEATURE_RULES.aiShare);
    expect(crewOf(f)).toBeCloseTo(crew * (1 - f.aiLive!), 6);
    assertBalanced(s.ledger);
  });
  it('cuts office supplies and admin for a computerized building, and feeds a special menu more ingredients for a better meal', () => {
    const s = newGame(3, { personalCash: 50_000_000_00, injection: 50_000_000_00 });
    build(s, 'F18');
    build(s, 'C4');
    const [cafe, store] = s.facilities;
    setAllowImport(s, 'T13', true);
    advance(s, K.buildTicks + 8);
    const q = cafe.lastQuality;
    const plain = inputsOf(cafe).map((i) => i.qty), supplies = inputsOf(store).find((i) => i.productId === 'M14')!.qty;
    expect(addFeature(s, cafe.id, 'specialMenu')).toBeNull();
    expect(addFeature(s, store.id, 'computerization')).toBeNull();
    expect(addFeature(s, store.id, 'specialMenu')).toMatch(/cannot use|slot/);
    advance(s, FEATURE_RULES.buildTicks);
    inputsOf(cafe).forEach((i, k) => expect(i.qty).toBeCloseTo(plain[k] * FEATURE_RULES.menuInputs, 9));
    expect(inputsOf(store).find((i) => i.productId === 'M14')!.qty).toBeCloseTo(supplies * FEATURE_RULES.computerSupplies, 9);
    advance(s, 4);
    expect(cafe.lastQuality).toBeGreaterThan(q + FEATURE_RULES.menuQuality / 2);
    expect(store.compLive).toBeGreaterThan(0);
    assertBalanced(s.ledger);
  });
});

describe('a computer-run company pricing an input it mostly imports', () => {
  it('spreads the freight it paid over everything that arrived, not over the few units it bought locally', async () => {
    const { priceFromCost } = await import('../src/engine/rivals.ts');
    const { advanceTick, newGame } = await import('../src/engine/index.ts');
    const s = newGame(10);
    for (let t = 0; t < 8; t++) advanceTick(s);
    // A product whose input the company does not make itself, so the input's cost is what it pays to bring it in.
    const buysIn = (r: GameState, f: { recipe: ProductId }) => tunedRecipes()[f.recipe].inputs.find((i) => !i.optional && !r.facilities.some((x) => x.recipe === i.productId));
    const c = s.rivals!.find((r) => r.facilities.some((f) => buysIn(r, f)))!;
    const made = c.facilities.find((f) => buysIn(c, f))!;
    const id = made.recipe, input = buysIn(c, made)!.productId;
    priceFromCost(c);
    const before = policyOf(c, id).askPrice!;
    // One thousandth of a unit bought, the rest imported, and a freight bill that is small per unit carried.
    const imported = 24_000_000, perUnit = Math.max(1, Math.round(RECIPES[input].referenceUnitPriceCents * 0.1));
    c.flows[input] = { ...(c.flows[input] ?? { produced: 0, sold: 0, revenue: 0, avgPrice: 0 }), bought: 1, imported, freightIn: Math.round((imported / 1000) * perUnit) } as never;
    priceFromCost(c);
    expect(policyOf(c, id).askPrice!).toBeLessThan(before * 2);
  });
});
