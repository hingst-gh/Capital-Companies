/** Month ends keep what every company sold of each product, and computer-run companies keep fifteen of them. */
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import * as E from '../src/engine/index.ts';
import type { GameState, MonthSales } from '../src/engine/index.ts';

const total = (m: MonthSales): number => Object.values(m).reduce((a, x) => a + x!.revenue, 0);

describe('sales by product at a month end', () => {
  it('add up to the revenue on the books of that month, freight and terminal fees apart, for every company, also with trades between two ticks', () => {
    const s = E.newGame(1);
    E.build(s, 'M4', 0);
    E.finishNow(s, { kind: 'building', id: s.facilities[0].id });
    E.setMachineWant(s, s.facilities[0].id, 3);
    for (let t = 0; t < 24; t++) { E.sourceNow(s); E.advanceTick(s); }
    let sold = 0, exact = 0;
    for (const c of E.companiesOf(s)) for (const [i, h] of c.history.entries()) {
      if (i === 0) { expect(h.sales).toBeUndefined(); continue; }
      const revenue = c.history[i - 1].ledger.revenue - h.ledger.revenue, name = `${E.nameOf(c)} at ${h.tick}`;
      if (E.lanesOf(c).length || E.terminalsOf(c).length) expect(total(h.sales!), name).toBeLessThanOrEqual(revenue);
      else { expect(total(h.sales!), name).toBe(revenue); exact++; }
      for (const x of Object.values(h.sales!)) { expect(Number.isSafeInteger(x!.units) && Number.isSafeInteger(x!.revenue)).toBe(true); sold += x!.units; }
      expect(c.monthSales).toEqual({});
    }
    expect(sold).toBeGreaterThan(0); expect(exact).toBeGreaterThan(50);
    expect(total(s.history.at(-1)!.sales!)).toBeGreaterThan(0);
  });

  it('start again with a new company', () => {
    const s = E.newGame(1);
    E.advance(s, 2);
    s.monthSales = { F1: { units: 1, revenue: 1 } };
    const c = s.rivals!.find((r) => Object.keys(r.monthSales!).length > 0)!;
    E.resetCompany(s);
    expect(s.monthSales).toEqual({});
    E.windUpRival(s, c, s.tick);
    expect(c.monthSales).toEqual({});
  });

  it('stay for 15 month ends and the start of the books; a person\'s company keeps all', () => {
    const s: GameState = E.newGame(1);
    E.advance(s, 18 * K.ticksPerMonth);
    for (const c of s.rivals!) expect(c.history.map((h) => h.tick)).toEqual([0, ...Array.from({ length: 15 }, (_, i) => (i + 4) * K.ticksPerMonth)]);
    expect(s.history.length).toBe(19);
  });
});
