/** The five products made mainly for the government (docs/plans/households-government.md, section 5). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { GOVERNMENT_BASKET, GOVERNMENT_SUPPLIED } from '../src/data/government.ts';
import { isConsumerProduct } from '../src/data/households.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const NEW: ProductId[] = ['M30', 'M31', 'M32', 'T15', 'T16'];

function checkBooks(s: GameState): void {
  for (const c of E.companiesOf(s)) {
    E.assertBalanced(c.ledger);
    expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing);
  }
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}
const makersOf = (s: GameState, id: ProductId): GameState[] => s.rivals!.filter((r) => r.facilities.some((f) => f.recipe === id));

describe('products made for the government', () => {
  it('are in the basket, can be stored, and no household buys them', () => {
    for (const id of NEW) {
      expect(GOVERNMENT_BASKET[id], id).toBeGreaterThan(0);
      expect(RECIPES[id].storable).toBe(true);
      expect(isConsumerProduct(id)).toBe(false);
    }
  });

  it.each(NEW)('%s: a player can build it, make it and sell it, to the government among others, under the ceiling', (id) => {
    const capex = RECIPES[id].baseFacilityCapexCents, base = E.strategies.standalone(id), ref = RECIPES[id].referenceUnitPriceCents;
    let made = 0, sold = 0, gov = 0;
    const play = () => E.runBot(id, (s) => {
      base(s);
      const fl = s.flows[id];
      made += fl?.produced ?? 0; sold += fl?.sold ?? 0; gov += fl?.gov ?? 0;
      // What the player charged the government, against the price of an import of the same quality.
      if (fl?.gov) expect(fl.avgPrice).toBeLessThanOrEqual(K.importMarkup * ref * E.qualityMult(id, 100));
      const h = s.inv[id];
      if (h && h.qty > 0) expect(E.governmentCeiling(s, id, h.quality)).toBeLessThanOrEqual(K.importMarkup * Math.min(ref, E.priceOf(s, id)) * E.qualityMult(id, h.quality));
    }, 40, { personalCash: capex * 3, injection: capex * 2, spans: 1000 }).state;
    const s = play();
    expect(s.facilities.length).toBe(1);
    expect(made).toBeGreaterThan(0);
    expect(gov).toBeGreaterThan(0);
    expect(sold).toBeGreaterThanOrEqual(gov);
    checkBooks(s);
    expect(JSON.stringify(E.packState(play()))).toBe(JSON.stringify(E.packState(s)));
    // Half as much again finds no buyer, the government included.
    let greedy = 0;
    E.runBot(id, (x) => { base(x); if (x.tick === 10) E.setAskOffset(x, id, 0.5); if (x.tick >= 14) greedy += x.flows[id]?.sold ?? 0; }, 24, { personalCash: capex * 3, injection: capex * 2, spans: 1000 });
    expect(greedy).toBe(0);
  }, 60_000);

  it('has buses made by computer-run companies from the start, for the government alone, and leaves the others open', () => {
    for (const seed of [1, 2, 3, 4]) {
      const s = E.newGame(seed);
      for (const id of NEW) expect(makersOf(s, id).length > 0, `${seed} ${id}`).toBe(GOVERNMENT_SUPPLIED.has(id));
    }
    const s = E.newGame(1);
    let spent = 0, sites = 0;
    for (let t = 0; t < 96; t++) {
      E.advanceTick(s);
      for (const c of makersOf(s, 'M30')) expect(c.flows.M30?.sold ?? 0).toBe(c.flows.M30?.gov ?? 0);
      if (t < 48) spent += s.gov!.week?.M30?.paid ?? 0;
      sites = Math.max(sites, s.rivals!.reduce((a, c) => a + c.facilities.reduce((n, f) => n + (f.recipe === 'M30' ? E.countOf(f) : 0), 0), 0));
    }
    expect(spent).toBeGreaterThan(500_000_000);
    // Sized by the government's orders, not by what the outside book would take.
    expect(sites).toBeLessThan(10);
    checkBooks(s);
  }, 60_000);

  it('cannot have the price of a bus walked up by a player who sells abroad and asks a little more every week', () => {
    const capex = RECIPES.M30.baseFacilityCapexCents, opts = { personalCash: capex * 3, injection: capex * 2, spans: 1000 };
    const priceAfter = (ask: number): number => E.priceOf(E.runBot('M30', (s) => {
      if (s.tick === 0) E.build(s, 'M30');
      if (s.policy.M30 && s.policy.M30.askOffset !== ask) E.setAskOffset(s, 'M30', ask);
    }, 72, opts).state, 'M30');
    const calm = priceAfter(0);
    for (const ask of [0.02, 0.09, 0.25]) expect(priceAfter(ask) / calm, String(ask)).toBeLessThan(1.05);
  }, 60_000);

  it('can be built in a game saved before they existed', () => {
    const file = new URL('./fixtures/saves/v0-week-60.json.gz', import.meta.url);
    const s = E.upgradeSave(JSON.parse(gunzipSync(readFileSync(file)).toString()) as GameState);
    expect(makersOf(s, 'M30')).toEqual([]);
    const id: ProductId = 'M30', cash = RECIPES[id].baseFacilityCapexCents * 3;
    E.post(s.ledger, { cash, paidIn: -cash }, s.cf, 'financing');
    expect(E.build(s, id, 0)).toBeNull();
    s.facilities.at(-1)!.machineWant = E.normalMachines(id, 1);
    let made = 0, sold = 0;
    for (let t = 0; t < 30; t++) { E.advanceTick(s); made += s.flows[id]?.produced ?? 0; sold += s.flows[id]?.sold ?? 0; }
    expect(made).toBeGreaterThan(0);
    expect(sold).toBeGreaterThan(0);
    for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger);
    expect(E.findBadNumbers(s)).toEqual([]);
  }, 60_000);
});
