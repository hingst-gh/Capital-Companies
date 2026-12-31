/** The purchasing phase of a tick: the offers all buyers share, who gets to buy first, and the record of the week's trades. */
import { describe, expect, it } from 'vitest';
import type { Lot } from '../src/engine/index.ts';
import { OfferIndex, buyingOrder } from '../src/engine/index.ts';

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

describe('the order companies buy in', () => {
  const names = ['Ash', 'Birch', 'Cedar', 'Elm', 'Fir'];
  it('gives everyone each place in line about equally often', () => {
    const weeks = 2000, seats = names.map(() => names.map(() => 0));
    for (let t = 1; t <= weeks; t++) buyingOrder(names, t, 'inputs', (x) => x).forEach((x, i) => seats[names.indexOf(x)][i]++);
    // 400 expected in each cell, with a spread of about 18.
    for (const n of seats.flat()) expect(Math.abs(n - weeks / names.length)).toBeLessThan(80);
  });
  it('comes from the week, the phase and the keys, not from the list', () => {
    const at = (t: number, list = names, phase = 'inputs') => buyingOrder(list, t, phase, (x) => x);
    for (let t = 1; t <= 50; t++) expect(at(t, [...names].reverse())).toEqual(at(t));
    expect(new Set(Array.from({ length: 50 }, (_, t) => at(t).join())).size).toBeGreaterThan(30);
    expect(Array.from({ length: 50 }, (_, t) => at(t).join())).not.toEqual(Array.from({ length: 50 }, (_, t) => at(t, names, 'shelves').join()));
  });
  it('shuffles inside a group only, and is fair to companies that share a key', () => {
    const list = [{ k: 'you', g: 0, n: 0 }, { k: 'you', g: 0, n: 1 }, { k: 'Ash', g: 2, n: 2 }, { k: 'Elm', g: 1, n: 3 }];
    let first = 0;
    for (let t = 1; t <= 1000; t++) {
      const o = buyingOrder(list, t, 'inputs', (x) => x.k, (x) => x.g);
      expect(o.map((x) => x.g)).toEqual([0, 0, 1, 2]);
      if (o[0].n === 0) first++;
    }
    expect(Math.abs(first - 500)).toBeLessThan(70);
  });
});
