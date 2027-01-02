/** Hired executives: what a level costs, whose cap it lifts, when its effects begin, and what becomes of the seats when the company ends. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { EXEC, EXEC_ROLES } from '../src/data/executives.ts';
import type { ExecRole } from '../src/data/executives.ts';
import { BBB, F, SHARE, termsOf } from '../src/data/finance.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { seat } from './executives.fixture.ts';
import { threePeople } from './manyPeople.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const sound = (s: GameState): void => { E.assertSound(s); };
/** A founder with money and these buildings up and running. */
function company(ids: ProductId[] = ['F18', 'F18', 'M17', 'M13'], cash = 50_000_000_00): GameState {
  const s = E.newGame(1, { personalCash: cash * 2, injection: cash });
  for (const id of ids) expect(E.build(s, id, 0)).toBeNull();
  for (const f of s.facilities) { f.buildTicksLeft = 0; if (f.machines) E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level)); }
  E.advance(s, 4);
  return s;
}

describe('raising and lowering a seat', () => {
  it('takes the fee out of cash as a cost of the year, and balances', () => {
    const s = company(), l = s.ledger, cash = l.cash, taxed = s.tax.ytdPretax, equity = E.equity(l);
    expect(E.setExecLevel(s, 'COO', 1)).toBeNull();
    expect([cash - l.cash, l.hiring, taxed - s.tax.ytdPretax, equity - E.equity(l)]).toEqual([EXEC.feeBase, EXEC.feeBase, EXEC.feeBase, EXEC.feeBase]);
    sound(s);
    for (let n = 2; n < 8; n++) expect(E.hiringFee(n)).toBe(E.hiringFee(n - 1) * EXEC.feeGrowth);
    E.advance(s, 1);
    expect(s.tax.ytdAccrued).toBe(Math.max(0, Math.round(s.tax.ytdPretax * K.corpTaxRate)));
    sound(s);
  });

  it('raises each seat once a day, without one waiting for another', () => {
    const s = company();
    for (const role of EXEC_ROLES) expect(E.setExecLevel(s, role, 1)).toBeNull();
    for (let w = 0; w < EXEC.raiseEvery; w++) {
      const was = packed(s);
      expect(E.setExecLevel(s, 'CFO', 2)).toMatch(/once a day/);
      expect(packed(s)).toBe(was);
      E.advance(s, 1);
    }
    expect(E.nextRaise(s, 'CFO')).toBe(s.tick);
    expect(E.setExecLevel(s, 'CFO', 2)).toBeNull();
    // Going down and up again on one day is a second raise.
    expect(E.setExecLevel(s, 'CFO', 1)).toBeNull();
    expect(E.setExecLevel(s, 'CFO', 2)).toMatch(/once a day/);
    sound(s);
  });

  it('never borrows: without the cash it is refused and changes nothing', () => {
    const s = company();
    E.post(s.ledger, { cash: EXEC.feeBase - 1 - s.ledger.cash, paidIn: s.ledger.cash - EXEC.feeBase + 1 }, s.cf, 'financing');
    expect(E.creditAvailable(s)).toBeGreaterThan(EXEC.feeBase);
    const was = packed(s);
    expect(E.setExecLevel(s, 'CPO', 1)).toMatch(/paid in cash/);
    expect(packed(s)).toBe(was);
  });

  it('refuses what is no seat or no next level, and a company of the computer or one that stands still', () => {
    const s = company(), was = packed(s);
    for (const [role, level] of [['CEO', 1], ['toString', 1], ['COO', 2], ['COO', 0], ['COO', -1], ['COO', 0.5], ['COO', NaN], ['COO', '1'], [null, 1]] as [ExecRole, number][]) expect(E.setExecLevel(s, role, level)).not.toBeNull();
    expect(packed(s)).toBe(was);
    expect(E.setExecLevel(E.computersOf(s)[0], 'COO', 1)).not.toBeNull();
    s.frozen = true;
    expect(E.setExecLevel(s, 'COO', 1)).toMatch(/stands still/);
  });

  it('pays weeks of the pay given up when it is lowered, by last week\'s wages if those were higher', () => {
    const s = company();
    seat(s, 'CHRO', 6);
    E.advance(s, 1);
    const wages = s.execWeek!.wages, gone = EXEC.severanceWeeks * (E.execPayAt(6, wages) - E.execPayAt(5, wages));
    expect(wages).toBe(E.wageBill(s));
    for (const f of s.facilities) expect(E.configure(s, f.id, { paused: true })).toBeNull();
    expect(E.wageBill(s)).toBeLessThan(wages / 2);
    const cash = s.ledger.cash;
    expect(E.severanceFor(s, 'CHRO', 5)).toBe(gone);
    expect(E.setExecLevel(s, 'CHRO', 5)).toBeNull();
    expect([cash - s.ledger.cash, s.ledger.severance]).toEqual([gone, gone]);
    expect(s.execs!.CHRO).toMatchObject({ level: 5, inForce: 5 });
    sound(s);
  });

  it('can be lowered without the cash for it, so that a company in trouble can cut its pay', () => {
    const s = company(), l = s.ledger;
    seat(s, 'CFO', 9);
    E.post(l, { sga: l.cash - 1_000_00, cash: 1_000_00 - l.cash }, s.cf, 'operating');
    const owed = E.severanceFor(s, 'CFO', 8);
    expect(owed).toBeGreaterThan(1_000_00);
    expect(E.setExecLevel(s, 'CFO', 8)).toBeNull();
    expect([l.cash, -l.overdraft, l.revolver]).toEqual([0, owed - 1_000_00, 0]);
    expect(E.setExecLevel(s, 'CHRO', 1)).toMatch(/short$/); // a fee still has to be there
    sound(s);
  });
});

describe('pay', () => {
  it('is a share of the wages, never under the floor, and more with each level', () => {
    expect(E.execPayAt(0, 1e9)).toBe(0);
    expect(E.execPayAt(1, 0)).toBe(EXEC.salaryFloor);
    expect(E.execPayAt(1, 1_000_000_00)).toBe(Math.round(1_000_000_00 * EXEC.salaryShare));
    expect(E.execPayAt(4, 0)).toBe(Math.round(EXEC.salaryFloor * EXEC.salaryGrowth ** 3));
  });

  it('is paid each week, shows apart from wages, and reaches the households of the company\'s city a week later', () => {
    const s = company(), other = E.upgradeSave(JSON.parse(packed(s)) as GameState);
    seat(s, 'CTO', 12);
    E.advance(s, 1); E.advance(other, 1);
    const pay = E.execPayAt(12, s.execWeek!.wages);
    expect([s.ledger.execPay, s.execWeek!.pay, other.ledger.execPay, other.execWeek]).toEqual([pay, pay, 0, undefined]);
    expect(s.ledger.wages).toBe(other.ledger.wages);
    expect(s.econ![0].income).toBe(other.econ![0].income);
    E.advance(s, 1); E.advance(other, 1);
    expect(s.econ![0].income - other.econ![0].income).toBeGreaterThan(pay * 0.95);
    expect(s.econ![0].income - other.econ![0].income).toBeLessThan(pay * 1.05);
    expect(s.econ![1].income / other.econ![1].income).toBeCloseTo(1, 3);
    const st = E.trailing(s, 4).income;
    expect(st.execPay).toBe(s.ledger.execPay);
    expect(st.ebit).toBe(st.grossProfit - st.wages - st.maintenance - st.sga - st.freight - st.rent - st.depreciation - st.propertyTax - st.execPay - st.hiring - st.severance);
    sound(s);
  });

  it('counts in what a week costs, but the fees and severance do not', () => {
    const s = company();
    seat(s, 'COO', 14);
    const before = E.weeklyCosts(s);
    E.advance(s, 8);
    const with14 = E.weeklyCosts(s);
    E.post(s.ledger, { hiring: 5_000_000_00, severance: 5_000_000_00, cash: -10_000_000_00 }, s.cf, 'operating');
    expect(E.weeklyCosts(s)).toBe(with14);
    expect(with14).toBeGreaterThan(before);
    expect(E.weeklyRunningCosts(s)).toBeGreaterThanOrEqual(E.wageBill(s) + E.execPayroll(s));
  });
});

describe('the cap', () => {
  it('is lifted at once, each seat on its own span only', () => {
    const s = company(), base = E.complexity(s), { parts } = base;
    expect([base.ownCap, base.ownRatio]).toEqual([base.cap, base.ratio]);
    for (const role of EXEC_ROLES) {
      const t = company(), span = EXEC.lifts[role];
      E.setExecLevel(t, role, 1);
      const c = E.complexity(t);
      expect([c.ownCap, c.ownRatio, c.total, c.parts]).toEqual([base.cap, base.ratio, base.total, parts]);
      if (!span) { expect(c.ratio).toBe(base.ratio); continue; }
      const less = (parts[span] / E.spanFactors(s)[span]) * (1 - 1 / (1 + EXEC.liftMax * (1 - EXEC.liftKeep)));
      expect(parts[span]).toBeGreaterThan(0);
      expect(c.ratio).toBeCloseTo(base.ratio - less / K.cuCap, 12);
      expect(c.cap).toBeGreaterThan(base.cap);
    }
  });

  it('gains less with every level, and never as much as the most', () => {
    let was = 0, step = Infinity;
    for (let n = 1; n <= 30; n++) { const at = E.liftAt('COO', n); expect(at).toBeGreaterThan(was); expect(at - was).toBeLessThan(step); step = at - was; was = at; }
    expect(was).toBeLessThan(EXEC.liftMax);
    for (const role of ['CFO', 'CMO', 'CTO'] as const) expect(E.liftAt(role, 9)).toBe(0);
  });

  it('leaves the founder learning as they would without executives, and the reset bonus as it is', () => {
    const run = (execs: boolean): GameState => {
      const s = company(Array<ProductId>(12).fill('F18'));
      if (execs) for (const role of EXEC_ROLES) seat(s, role, 6);
      // Only the weekly step is compared: what people get done beyond the cap differs, and is meant to.
      for (let t = 5; t <= 48; t++) { s.tick = t; E.learningStep(s, t); }
      return s;
    };
    const a = run(false), b = run(true);
    expect(E.complexity(a).ratio).toBeGreaterThan(1);
    expect(E.complexity(b).ratio).toBeLessThan(E.complexity(a).ratio);
    expect(b.founder!.skills).toEqual(a.founder!.skills);
    expect(b.founder!.expertise).toEqual(a.founder!.expertise);
    expect(b.founder!.run).toEqual(a.founder!.run);
    expect(E.resetPreview(b).growth).toBe(E.resetPreview(a).growth);
  });
});

describe('the other effects', () => {
  it('begin with the week after the raise, and end at once when a level goes', () => {
    const s = company();
    expect(E.setExecLevel(s, 'CFO', 1)).toBeNull();
    expect(E.execEffect(s, 'CFO', 'borrowSpread')).toBe(0);
    E.advance(s, 1);
    expect(E.execEffect(s, 'CFO', 'borrowSpread')).toBe(E.effectAt('CFO', 'borrowSpread', 1));
    expect(E.effectAt('CFO', 'borrowSpread', 1)).toBeCloseTo(EXEC.effects.CFO.borrowSpread! * (1 - EXEC.effectKeep), 12);
    expect(E.setExecLevel(s, 'CFO', 0)).toBeNull();
    expect(E.execEffect(s, 'CFO', 'borrowSpread')).toBe(0);
  });
});

/** Two copies of one world, the second with a seat at this level. */
function both(s: GameState, role: ExecRole, level = 4): [GameState, GameState] { const a = E.cloneWorld(s), b = E.cloneWorld(s); seat(b, role, level); return [a, b]; }
/** What is left of a cost. */
const left = (role: ExecRole, effect: Parameters<typeof E.effectAt>[1], level = 4): number => 1 - E.effectAt(role, effect, level);

describe('what the operations chief improves', () => {
  it('slows the wear of machines, and of the soil', () => {
    const [a, b] = both(company(['F18', 'F1', 'M13']), 'COO');
    for (const s of [a, b]) for (const f of s.facilities) { f.maintFloor = 0; f.soilFloor = 0; if (f.machines) f.machines = [{ n: 2, q: 50, v: 1000_00 }]; f.soil = 0.5; f.site = 0.5; }
    const worn = (s: GameState, part: number): number[] => s.facilities.flatMap((f) => { const q = f.machines?.[0].q ?? 0, soil = E.soilOf(f); E.wearMachines(f, 1, part); E.wearSoil(f, 1, s.tick, part); return [q - (f.machines?.[0].q ?? 0), soil - E.soilOf(f)]; });
    const x = worn(E.cloneWorld(a), E.machineWearOf(a)), y = worn(E.cloneWorld(b), E.machineWearOf(b));
    expect([E.machineWearOf(b), E.soilWearOf(b)]).toEqual([left('COO', 'machineWear'), left('COO', 'soilWear')]);
    expect(x.some((v) => v > 0)).toBe(true);
    x.forEach((v, i) => expect(y[i]).toBeCloseTo(v * left('COO', 'machineWear'), 9));
    // And in a real week.
    const before = a.facilities.map((f) => f.machineQ ?? 0);
    E.advance(a, 1); E.advance(b, 1);
    a.facilities.forEach((f, i) => { if (f.machines && f.lastUtil > 0) expect(before[i] - b.facilities[i].machineQ!).toBeLessThan(before[i] - f.machineQ!); });
  });

  it('makes a search for a deposit cheaper, not the find any different', () => {
    const [a, b] = both(company(['E1']), 'COO'), [f, g] = [a.facilities[0], b.facilities[0]], cash = [a.ledger.cash, b.ledger.cash];
    expect(E.prospect(a, f.id)).toBeNull(); expect(E.prospect(b, g.id)).toBeNull();
    expect(cash[0] - a.ledger.cash).toBe(E.prospectCost(f));
    expect(cash[1] - b.ledger.cash).toBe(Math.round(E.prospectCost(g) * left('COO', 'searchCost')));
    expect([g.prospect!.site, g.prospect!.reserve]).toEqual([f.prospect!.site, f.prospect!.reserve]);
    sound(b);
  });
});

it('the people chief makes crews more skilled, never past the best there is', () => {
  const [a, b] = both(company(), 'CHRO');
  expect(E.laborSkill(b, 'F18') - E.laborSkill(a, 'F18')).toBeCloseTo(E.effectAt('CHRO', 'crewSkill', 4), 12);
  b.founder!.expertise[RECIPES.F18.domain] = 1e12;
  expect(E.laborSkill(b, 'F18', 'elite')).toBeLessThanOrEqual(1);
  expect(E.laborSkill(E.computersOf(b)[0], 'F18')).toBe(E.laborSkill(E.computersOf(a)[0], 'F18'));
});

describe('what the procurement chief improves', () => {
  it('takes its part off the freight on offers, and leaves the sellers\' prices and the order of offers', () => {
    const [a, b] = both(company(), 'CPO');
    for (const id of ['F12', 'R5', 'F1'] as ProductId[]) {
      const x = E.inputOffers(a, id, 0), y = E.inputOffers(b, id, 0);
      expect(y.map((o) => [o.from, o.unit, o.quality, o.score])).toEqual(x.map((o) => [o.from, o.unit, o.quality, o.score]));
      x.forEach((o, i) => expect(y[i].freight).toBeCloseTo(o.freight * left('CPO', 'freight'), 9));
    }
  });

  it('pays less for each unit in the tick, and the books balance', () => {
    const s = company(['F18', 'F18', 'M17', 'M13', 'M13']), [a, b] = both(s, 'CPO', 12);
    E.advance(a, 1); E.advance(b, 1);
    sound(b);
    // By product and unit: the chief also lifts the cap, so the crews do more and the company buys more.
    let seen = 0;
    for (const id of Object.keys(a.flows) as ProductId[]) {
      const per = (c: GameState): number => { const f = c.flows[id]; return (f?.freightIn ?? 0) / Math.max(1, (f?.bought ?? 0) + (f?.imported ?? 0)); };
      if ((a.flows[id]!.freightIn ?? 0) < 1000) continue;
      expect(per(b) / per(a)).toBeCloseTo(left('CPO', 'freight', 12), 2);
      seen++;
    }
    expect(seen).toBeGreaterThan(4);
  });

  it('lets an offer pass a price limit that its full freight would break', () => {
    const [a, b] = both(company(), 'CPO', 12), o = E.inputOffers(a, 'R5', 0).find((x) => x.freight > 20)!, lim = { maxPrice: o.unit + o.freight * (left('CPO', 'freight', 12) + 0.01) };
    expect(E.offerPasses('R5', o, lim)).toBe(false);
    expect(E.offerPasses('R5', E.inputOffers(b, 'R5', 0).find((x) => x.from === o.from && x.city === o.city)!, lim)).toBe(true);
  });
});

describe('what the marketing chief improves', () => {
  it('gets more out of the same advertising', () => {
    const s = company(['M13', 'M13']), good = s.facilities[0].recipe;
    E.policyOf(s, good).adBudget = 5_000_00;
    const [a, b] = both(s, 'CMO'), was = s.brand?.[good] ?? 0;
    E.advance(a, 1); E.advance(b, 1);
    if (a.brand?.[good]) expect((b.brand![good]! - was) / (a.brand[good]! - was)).toBeCloseTo(1 + E.effectAt('CMO', 'advertising', 4), 3);
    else expect(E.customPace(b).growth).toBeGreaterThan(E.customPace(a).growth);
  });

  it('fills a new service site sooner, and has a full one make no more for nobody', () => {
    const s = E.newGame(1, { personalCash: 90_000_000_00, injection: 50_000_000_00 });
    expect(E.build(s, 'F18', 0)).toBeNull();
    s.facilities[0].buildTicksLeft = 0; E.setMachineWant(s, s.facilities[0].id, E.normalMachines('F18', 1));
    const [a, b] = both(s, 'CMO', 8), run = (c: GameState, weeks: number): number[] => Array.from({ length: weeks }, () => { E.advance(c, 1); return c.facilities[0].lastUtil; });
    const x = run(a, 6), y = run(b, 6);
    expect(E.customPace(b).start).toBeCloseTo(K.customStart * (1 + E.effectAt('CMO', 'customerGrowth', 8)), 12);
    expect(y.reduce((n, v) => n + v, 0)).toBeGreaterThan(x.reduce((n, v) => n + v, 0));
    expect(E.estimate(b, 'F18').opening!.weeks).toBeLessThanOrEqual(E.estimate(a, 'F18').opening!.weeks);
  });
});

describe('what the finance chief improves', () => {
  it('lowers what the credit line costs above the base rate, in the week\'s interest and on the screen', () => {
    const s = company();
    E.post(s.ledger, { cash: 1_000_000_00, revolver: -1_000_000_00 }, s.cf, 'financing');
    for (const f of s.facilities) f.paused = true;
    const [a, b] = both(s, 'CFO'), spread = E.creditSpread(a);
    expect(E.creditSpread(b)).toBeCloseTo(spread * left('CFO', 'borrowSpread'), 12);
    expect(E.creditView(b)!.rate).toBeCloseTo(K.baseRate + E.creditSpread(b), 12);
    const debt = -a.ledger.revolver, was = a.ledger.interest;
    E.advance(a, 1); E.advance(b, 1);
    expect(a.ledger.interest - was - (b.ledger.interest - was)).toBeGreaterThan((0.8 * debt * (spread - E.creditSpread(b))) / K.ticksPerYear);
  });

  it('lets a new bond go for less interest, at its full price on the market from the first day, and old bonds as they were', () => {
    const s = company();
    s.credit = { ...s.credit!, grade: BBB, provisional: false };
    const [a, b] = both(s, 'CFO', 6), term = F.bondTerms[0], cut = E.floorBpOf(a, term) - E.floorBpOf(b, term);
    expect(Math.abs(cut - termsOf(BBB).bondBp * E.effectAt('CFO', 'borrowSpread', 6))).toBeLessThanOrEqual(1);
    const sell = (c: GameState) => E.fillBond(c, { id: 1, issuer: E.keyOf(c), size: F.bondMin, face: F.bondMin, couponBp: E.floorBpOf(c, term), termTicks: term, mode: 'all', posted: c.tick }, F.bondMin, F.bondMin, E.feeOn(F.bondMin), c.tick);
    const x = sell(a), y = sell(b);
    expect(x.reliefBp).toBeUndefined();
    for (const [c, bond] of [[a, x], [b, y]] as const) expect(E.fairPrice(c, bond)).toBeCloseTo(1, 2);
    const worth = E.fairPrice(b, y);
    seat(b, 'CFO', 12);
    expect(E.fairPrice(b, y)).toBe(worth);
  });

  it('gives a smaller discount on new shares, and has a premium bring in more at a buyback', () => {
    const s = company();
    s.credit = { ...s.credit!, grade: BBB, provisional: false };
    const x = E.listingOf(s)!; Object.assign(x, { public: true, shares: 1_000_000 * SHARE, held: { founder: 600_000 * SHARE, pool: 400_000 * SHARE, personal: 0 } });
    const [a, b] = both(s, 'CFO'), n = 20_000 * SHARE;
    for (const c of [a, b]) { c.capital!.pool.cash += 1_000_000_000_00; c.capital!.pool.weekLeft += 1_000_000_000_00; }
    const per = (c: GameState): number => E.fairValue(c) / (1_000_000), off = (c: GameState): number => 1 - E.followOnQuote(c, n).price / per(c);
    expect(off(b) / off(a)).toBeCloseTo(left('CFO', 'shareDiscount'), 2);
    const plan = { newShares: 200_000 * SHARE, founderShares: 0 }, cut = (c: GameState): number => E.ipoPreview(c, plan).discount;
    expect(cut(a) - cut(b)).toBeCloseTo(F.issueDiscount * E.effectAt('CFO', 'shareDiscount', 4), 12);
    const premium = F.tenderCurve[1][0] / 2, offered = (c: GameState): number => E.buybackQuote(c, n, premium).offered;
    expect(offered(b)).toBeGreaterThan(offered(a));
    expect(offered(b)).toBe(E.tenderedAt(E.listingOf(b)!, premium * (1 + E.effectAt('CFO', 'buyback', 4))).pool);
  });
});

it('the technology chief gets more research out of a lab, and has it cover more licensed work', () => {
  const s = company(['F18', 'T14']), lab = s.facilities.find((f) => f.recipe === 'T14')!;
  lab.researching = 'F18'; lab.workedOn = 'F18'; lab.lastUtil = 1;
  const [a, b] = both(s, 'CTO');
  expect(E.researchOf(b, lab.recipe, 1000, 'F18') / E.researchOf(a, lab.recipe, 1000, 'F18')).toBeCloseTo(1 + E.effectAt('CTO', 'labResearch', 4), 12);
  expect(E.coverageOf(a, 'F18')).toBeGreaterThan(0);
  expect(E.coverageOf(b, 'F18') / E.coverageOf(a, 'F18')).toBeCloseTo(1 + E.effectAt('CTO', 'labCoverage', 4), 6);
});

it('warns a day ahead of machines falling below the quality at which they are replaced, or near their end where they never are', () => {
  const s = company(['M13']), f = s.facilities[0], [m] = f.machines!, warned = (): boolean => s.exceptions.some((e) => e.facilityId === f.id && /will fall below/.test(e.text));
  for (const below of [K.machineReplaceBelow, 0]) {
    const at = below || K.machineWarnQ;
    expect(E.setReplaceBelow(s, f.id, below)).toBeNull();
    f.maintFloor = 0; f.machines = [{ n: m.n, q: at + 20, v: m.v }];
    E.advance(s, 1);
    expect(warned()).toBe(false);
    const week = K.marketQuality * E.weeklyWear(f, 1, at / K.marketQuality);
    f.machines = [{ n: m.n, q: at + (K.warnAheadWeeks + 3) * week, v: m.v }];
    let first = 0, under = 0;
    for (let w = 1; w < 20 && !under; w++) { E.advance(s, 1); if (!first && warned()) first = w; if (f.machines![0].q < at) under = w; }
    expect(first).toBeGreaterThan(0);
    expect(under - first).toBeGreaterThanOrEqual(K.warnAheadWeeks - 1);
    expect(under - first).toBeLessThanOrEqual(K.warnAheadWeeks);
  }
});

describe('when the company ends', () => {
  it('a reset pays severance after the debts and before the exit tax, and every seat is a clerk\'s again', () => {
    const s = company(), t = company();
    for (const role of EXEC_ROLES) seat(s, role, 9);
    for (const c of [s, t]) c.tax.ytdPretax += 20_000_000_00;
    const owed = E.severanceOwed(s), a = E.resetPreview(s), b = E.resetPreview(t);
    expect(owed).toBe(EXEC.severanceWeeks * 6 * E.execPayAt(9, E.wageBill(s)));
    expect([a.severance, b.severance]).toEqual([owed, 0]);
    // It is a cost of the year, so the income tax is lower by its share.
    const saved = b.debts - a.debts;
    expect(Math.abs(saved - owed * K.corpTaxRate)).toBeLessThanOrEqual(1);
    expect(a.proceeds).toBe(b.proceeds - owed + saved);
    expect(a.tax).toBeLessThan(b.tax);
    const cash = s.personal.cash;
    expect(E.resetCompany(s, { injection: 0 })).toBeNull();
    expect(s.personal.cash - cash).toBe(a.payout);
    expect([s.execs, s.execWeek, s.ledger.severance]).toEqual([undefined, undefined, 0]);
    expect(E.complexity(s).ratio).toBe(E.complexity(s).ownRatio);
    sound(s);
  });

  it('a company that leaves less than its debts pays no severance', () => {
    const s = company();
    seat(s, 'CFO', 12);
    const l = s.ledger, loss = l.cash + 900_000_000_00;
    E.post(l, { sga: loss, cash: -l.cash, revolver: -900_000_000_00 }, s.cf, 'operating');
    const p = E.resetPreview(s, 0, {}, true);
    expect([p.severance, p.proceeds]).toEqual([0, 0]);
    expect(p.shortfall).toBeGreaterThan(0);
    E.windUpPlayer(s);
    expect(s.execs).toBeUndefined();
    sound(s);
  });

  it('a company that stands still pays its executives nothing', () => {
    const s = company();
    seat(s, 'COO', 5);
    E.advance(s, 1);
    E.freezeCompany(E.worldOf(s), E.keyOf(s));
    const paid = s.ledger.execPay;
    E.advance(s, 6);
    expect(s.ledger.execPay).toBe(paid);
    expect(s.execs!.COO!.level).toBe(5);
    sound(s);
  });
});

describe('a takeover', () => {
  const SHARES = 1_000_000 * SHARE;
  function stage(buyerCfo = 0, targetCfo = 0, targetCoo = 0): { s: GameState; buyer: GameState; target: GameState; key: string; n: number } {
    const s = threePeople(), [buyer, target] = E.humansOf(s), key = E.keyOf(target), x = E.listingOf(target)!, mine = Math.floor(0.48 * SHARES), pool = Math.floor(0.22 * SHARES);
    for (const p of [buyer, target]) { p.personal.cash += 900_000_000_00; E.post(p.ledger, { cash: 200_000_000_00, paidIn: -200_000_000_00 }, p.cf, 'financing'); }
    Object.assign(x, { public: true, shares: SHARES, held: { founder: SHARES - mine - pool, pool, personal: mine }, poolCost: 1_000_000_00 });
    s.capital!.pool.contributed += x.poolCost;
    const p = E.portfolioOf(buyer); p.shares[key] = { n: mine, cost: 2_000_000_00 }; p.bought += 2_000_000_00;
    if (buyerCfo) seat(buyer, 'CFO', buyerCfo);
    if (targetCfo) seat(target, 'CFO', targetCfo);
    if (targetCoo) seat(target, 'COO', targetCoo);
    for (const c of [buyer, target]) E.reprice(c, E.listingOf(c)!);
    sound(s);
    return { s, buyer, target, key, n: 30_000 * SHARE };
  }
  const rate = (buyerCfo: number, targetCfo: number): number => { const { buyer, key, n } = stage(buyerCfo, targetCfo), p = E.takeoverPreview(buyer, key, n); expect(p.error).toBeNull(); return p.deal!.premiumRate ?? F.controlPremium; };

  it('has the ordinary premium between equals, and the better finance chief moves it within bounds', () => {
    expect([rate(0, 0), rate(5, 5)]).toEqual([F.controlPremium, F.controlPremium]);
    expect(rate(3, 0)).toBeLessThan(F.controlPremium);
    expect(rate(0, 3)).toBeGreaterThan(F.controlPremium);
    expect(rate(8, 3)).toBeLessThan(rate(5, 3));
    const { buyer, target } = stage(90, 0), ends = (): number => E.controlPremiumFor(buyer, target, 1);
    expect(ends()).toBeCloseTo(EXEC.premiumLeast, 6);
    seat(buyer, 'CFO', 0); seat(target, 'CFO', 90);
    expect(ends()).toBeCloseTo(EXEC.premiumMost, 6);
  });

  it('pays the bought company\'s executives out of its cash first, and the buyer keeps its own', () => {
    const { s, buyer, target, key, n } = stage(2, 0, 10), owed = E.severanceOwed(target), plan = E.takeoverPreview(buyer, key, n), cash = target.ledger.cash;
    expect(owed).toBeGreaterThan(0);
    expect(plan.deal).toMatchObject({ severance: owed, severanceOwed: 0, cashGained: cash - owed });
    expect(E.buyShares(buyer, key, n, { confirmTakeover: true, credit: 1e12 })).toBeNull();
    expect(s.capital!.takeovers!.at(-1)).toEqual(plan.deal);
    expect([buyer.execs!.CFO!.level, buyer.execs!.COO, target.execs]).toEqual([2, undefined, undefined]);
    sound(s);
    for (let t = 0; t < 4; t++) { E.advanceTick(s); sound(s); }
  });

  it('brings what its cash does not cover along as an overdraft', () => {
    const { s, buyer, target, key, n } = stage(0, 0, 14), owed = E.severanceOwed(target), l = target.ledger;
    E.post(l, { inventory: l.cash - 1_000_00, cash: 1_000_00 - l.cash }, target.cf, 'operating');
    expect(owed).toBeGreaterThan(1_000_00);
    expect(E.buyShares(buyer, key, n, { confirmTakeover: true, credit: 1e12 })).toBeNull();
    expect(s.capital!.takeovers!.at(-1)).toMatchObject({ severance: 1_000_00, severanceOwed: owed - 1_000_00, cashGained: 0 });
    expect(-buyer.ledger.overdraft).toBe(owed - 1_000_00);
    sound(s);
  });
});

describe('saves', () => {
  it('opens the new lines in the books of a save from before, with clerks in every seat', () => {
    const old = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v21-late.json.gz', import.meta.url))).toString()) as GameState;
    expect([old.schema, old.ledger.execPay]).toEqual([21, undefined]);
    const s = E.upgradeSave(old);
    for (const c of E.companiesOf(s)) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) expect([l.execPay, l.hiring, l.severance]).toEqual([0, 0, 0]);
    expect(s.execs).toBeUndefined();
    expect(E.setExecLevel(s, 'COO', 1)).toBeNull();
    const again = E.upgradeSave(JSON.parse(packed(s)) as GameState);
    E.advance(s, 3); E.advance(again, 3);
    expect(packed(again)).toBe(packed(s));
  });
});

describe('a new founder\'s first week', () => {
  /** The ordinary start, with these buildings on the first day and these seats raised as soon as a day and the cash allow, for six real weeks. */
  function play(ids: ProductId[], raise: ExecRole[]): { load: number[]; worth: number } {
    const s = E.newGame(1, { stockBySales: true }), load: number[] = [];
    for (const id of ids) expect(E.build(s, id, undefined, E.wholeLine(s))).toBeNull();
    for (let t = 0; t < 6 * 7 * 4; t++) {
      for (const role of raise) if (E.nextRaise(s, role) <= s.tick) E.setExecLevel(s, role, E.execLevel(s, role) + 1);
      for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, E.normalMachines(f.recipe, f.level));
      if (s.ledger.taxesDuePriorYear < 0 && s.tax.graceTicksLeft <= 2) E.payTaxes(s, E.wholeLine(s));
      E.advanceTick(s);
      load.push(E.complexity(s).ratio);
    }
    return { load, worth: E.founderNetWorth(s) };
  }
  // A chain of three steps is over the cap from its first day. Raising one chief does not change that in the first week. All three together do from about the
  // fifth day, but their fees and pay then cost the founder about half of what the company would be worth without them.
  it('holds no comfortable full chain with the procurement chief alone, and a dear one with all three', () => {
    const two = play(['F12', 'F18'], []), one = play(['F4', 'F12', 'F18'], ['CPO']), three = play(['F4', 'F12', 'F18'], ['CPO', 'COO', 'CHRO']), least = (x: { load: number[] }, days: number): number => Math.min(...x.load.slice(K.buildTicks, days * 4));
    expect(least(one, 7)).toBeGreaterThan(1);
    expect(least(three, 4)).toBeGreaterThan(1);
    expect(one.worth).toBeLessThan(0.9 * two.worth);
    expect(three.worth).toBeLessThan(0.7 * two.worth);
  }, 90_000);
});
