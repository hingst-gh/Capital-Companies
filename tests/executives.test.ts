/** Hired executives: what a level costs, whose cap it lifts, when its effects begin, and what becomes of the seats when the company ends. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { EXEC, EXEC_ROLES } from '../src/data/executives.ts';
import type { ExecRole } from '../src/data/executives.ts';
import { F, SHARE } from '../src/data/finance.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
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
/** Puts a seat at a level at once, past the fee and the daily limit, with its effects in force. */
export function seat(s: GameState, role: ExecRole, level: number): void { (s.execs ??= {})[role] = { level, raisedAt: -EXEC.raiseEvery, inForce: level }; }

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

describe('when the company ends', () => {
  it('a reset pays severance after the debts and before the exit tax, and every seat is a clerk\'s again', () => {
    const s = company(), t = company();
    for (const role of EXEC_ROLES) seat(s, role, 9);
    const owed = E.severanceOwed(s), a = E.resetPreview(s), b = E.resetPreview(t);
    expect(owed).toBe(EXEC.severanceWeeks * 6 * E.execPayAt(9, E.wageBill(s)));
    expect([a.severance, b.severance]).toEqual([owed, 0]);
    expect(a.proceeds).toBe(b.proceeds - owed);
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
  /** The ordinary start, with these buildings on the first day and the CPO raised as soon as a day and the cash allow, for six real weeks. */
  function play(ids: ProductId[], raise: boolean): { load: number[]; worth: number } {
    const s = E.newGame(1, { stockBySales: true }), load: number[] = [];
    for (const id of ids) expect(E.build(s, id, undefined, E.wholeLine(s))).toBeNull();
    for (let t = 0; t < 6 * 7 * 4; t++) {
      if (raise && E.nextRaise(s, 'CPO') <= s.tick) E.setExecLevel(s, 'CPO', E.execLevel(s, 'CPO') + 1);
      for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, E.normalMachines(f.recipe, f.level));
      if (s.ledger.taxesDuePriorYear < 0 && s.tax.graceTicksLeft <= 2) E.payTaxes(s, E.wholeLine(s));
      E.advanceTick(s);
      load.push(E.complexity(s).ratio);
    }
    return { load, worth: E.founderNetWorth(s) };
  }
  it('holds no comfortable full chain, however fast the procurement chief is raised', () => {
    const chain = play(['F4', 'F12', 'F18'], true), two = play(['F12', 'F18'], false);
    // From when the crews are in to the end of day 7.
    for (const ratio of chain.load.slice(K.buildTicks, 28)) expect(ratio).toBeGreaterThan(1);
    expect(chain.worth).toBeLessThan(0.9 * two.worth);
  }, 60_000);
});
