/** The purchasing phase of a tick: the offers all buyers share, the week's draw, and the record of the week's trades. */
import { describe, expect, it } from 'vitest';
import { OfferIndex, advance, advanceTick, companiesOf, exportSave, importSave, keyOf, newGame, packState, weeklyDraw } from '../src/engine/index.ts';
import type { GameState, Lot } from '../src/engine/index.ts';

describe('shared offers', () => {
  it('stay ranked as a fresh sort of every seller would rank them, whatever sells, arrives or changes price', () => {
    let seed = 7;
    const roll = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const make = (seller: number): Lot[] => [0, 1, 2].filter(() => roll(4) > 0).map((city) => ({ seller, city, left: 1 + roll(50), unit: 100 + roll(6), quality: 40 + 10 * roll(3) }));
    const stock = Array.from({ length: 30 }, (_, k) => make(k));
    const deliver = (lot: Lot, _: string, to?: number) => { const freight = to === undefined ? 0 : 3 * Math.abs(lot.city - to); return { lot, freight, score: (lot.unit + freight) / lot.quality }; };
    const index = new OfferIndex(30, (k) => stock[k].map((x) => ({ ...x })), deliver);
    const fresh = (to?: number) => stock.flat().map((x) => deliver(x, '', to)).sort((a, b) => a.score - b.score || a.lot.seller - b.lot.seller || a.lot.city - b.lot.city);
    for (let i = 0; i < 500; i++) {
      const k = roll(30), what = roll(3);
      if (what === 0) stock[k] = make(k);
      else if (what === 1) stock[k] = stock[k].slice(1);
      else for (const x of stock[k]) x.left += 5;
      if (i % 2) index.refresh('F1', k); else index.refreshAll(k);
      for (const to of [undefined, 0, 2]) expect(index.list('F1', to)).toEqual(fresh(to));
    }
  });
});

describe('the week\'s draw', () => {
  const names = ['Ash', 'Birch', 'Cedar', 'Elm', 'Fir'];
  it('gives everyone each place in line about equally often', () => {
    const weeks = 2000, seats = names.map(() => names.map(() => 0));
    for (let t = 1; t <= weeks; t++) weeklyDraw(names, t, 'inputs', (x) => x).forEach((x, i) => seats[names.indexOf(x)][i]++);
    // 400 expected in each cell, with a spread of about 18.
    for (const n of seats.flat()) expect(Math.abs(n - weeks / names.length)).toBeLessThan(80);
  });
  it('comes from the week, the phase and the keys, not from the list', () => {
    const at = (t: number, list = names, phase = 'inputs') => weeklyDraw(list, t, phase, (x) => x);
    for (let t = 1; t <= 50; t++) expect(at(t, [...names].reverse())).toEqual(at(t));
    expect(new Set(Array.from({ length: 50 }, (_, t) => at(t).join())).size).toBeGreaterThan(30);
    expect(Array.from({ length: 50 }, (_, t) => at(t).join())).not.toEqual(Array.from({ length: 50 }, (_, t) => at(t, names, 'shelves').join()));
  });
  it('is fair to companies that share a key', () => {
    let first = 0;
    for (let t = 1; t <= 1000; t++) if (weeklyDraw([0, 1], t, 'inputs', () => 'you')[0] === 0) first++;
    expect(Math.abs(first - 500)).toBeLessThan(70);
  });
});

describe('the week\'s trades', () => {
  it('are written down for one week, match both sides\' books and stay out of the save', () => {
    const s = newGame(42);
    for (let i = 0; i < 6; i++) {
      advanceTick(s);
      expect(s.trades!.length).toBeGreaterThan(0);
      const sold: Record<string, number> = {}, bought: Record<string, number> = {};
      for (const t of s.trades!) {
        expect(t.tick).toBe(s.tick);
        expect(t.seller).not.toBe(t.buyer);
        for (const n of [t.units, t.price, t.market]) expect(Number.isSafeInteger(n) && n > 0).toBe(true);
        sold[`${t.seller}:${t.product}`] = (sold[`${t.seller}:${t.product}`] ?? 0) + t.units;
        bought[`${t.buyer}:${t.product}`] = (bought[`${t.buyer}:${t.product}`] ?? 0) + t.units;
      }
      for (const c of companiesOf(s)) for (const [id, fl] of Object.entries(c.flows)) {
        expect(bought[`${keyOf(c)}:${id}`] ?? 0).toBe(fl.direct ?? 0);
        expect(sold[`${keyOf(c)}:${id}`] ?? 0).toBeLessThanOrEqual(fl.sold);
      }
    }
    expect(JSON.stringify(packState(s))).not.toContain('"trades"');
    expect(packState(s).trades).toBeUndefined();
    const back = importSave(exportSave(s)) as GameState;
    expect(back.trades).toBeUndefined();
    // A game that was saved and loaded goes on exactly as one that was not.
    advance(s, 3); advance(back, 3);
    expect(back.trades).toEqual(s.trades);
    expect(JSON.stringify(packState(back))).toBe(JSON.stringify(packState(s)));
  });
  it('and the whole week are the same in two runs from the same state', () => {
    const run = (): GameState => { const s = newGame(9); advance(s, 30); return s; };
    const a = run(), b = run();
    expect(a.trades).toEqual(b.trades);
    expect(JSON.stringify(packState(a))).toBe(JSON.stringify(packState(b)));
  });
});
