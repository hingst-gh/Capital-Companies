/** Synthetic rubber and tires as two products, and games from before (`upgradeRubber` in src/engine/migrate.ts). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { buildingTypeOf, specializationOf } from '../src/data/shells.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

/** A week 36 from before, with a tire plant and two garment factories of the player's. */
const old = (): GameState => JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v22-tires.json.gz', import.meta.url))).toString()) as GameState;
const made = (s: GameState, id: ProductId): number => E.companiesOf(s).reduce((a, c) => a + (c.flows[id]?.produced ?? 0), 0);
const sound = (s: GameState): void => { for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger); expect(E.findBadNumbers(s)).toEqual([]); };

describe('rubber and tires', () => {
  it('are made in the same type of plant, in two specializations, one from the other', () => {
    expect([buildingTypeOf('M33'), buildingTypeOf('M7')]).toEqual(['processPlant', 'processPlant']);
    expect([specializationOf('M33').name, specializationOf('M7').name]).toEqual(['Chemical intermediates and utilities', 'Vehicle parts']);
    const into = (id: ProductId): ProductId[] => (Object.keys(RECIPES) as ProductId[]).filter((x) => RECIPES[x].inputs.some((i) => i.productId === id));
    expect(into('M33')).toEqual(['M7', 'M18']);
    expect(into('M7')).not.toContain('M18');
  });
  it('have makers from the first day of a new world, and the realm does not run short', () => {
    const s = E.newGame(2, { rivals: true });
    E.advance(s, 12);
    for (const id of ['M33', 'M7', 'M18'] as const) expect(made(s, id), id).toBeGreaterThan(0);
    const fl = E.companiesOf(s).map((c) => c.flows.M33), brought = fl.reduce((a, x) => a + (x?.imported ?? 0), 0);
    expect(brought).toBeLessThan(made(s, 'M33') / 2);
    sound(s);
  }, 60_000);
});

describe('a game from before', () => {
  it('gets rubber plants that feed every tire plant and clothing maker, with sound books', () => {
    const was = old(), s = E.upgradeSave(old());
    sound(s);
    const makers = E.companiesOf(s).filter((c) => c.facilities.some((f) => f.recipe === 'M33'));
    expect(makers.length).toBeGreaterThan(0);
    for (const c of makers) { expect(c.ai).toBeTruthy(); expect(c.inv.M33!.qty).toBeGreaterThan(0); }
    // What the owners paid in is exactly what came in.
    for (const c of makers) { const b = was.rivals!.find((x) => x.id === c.id)!; expect(b.ledger.paidIn - c.ledger.paidIn).toBe(c.ledger.ppe - b.ledger.ppe + c.ledger.inventory - b.ledger.inventory + c.ledger.cash - b.ledger.cash); }
    const tires = (x: GameState): number => E.companiesOf(x).flatMap((c) => c.facilities).filter((f) => f.recipe === 'M7').reduce((a, f) => a + E.countOf(f), 0), plants = tires(s);
    let short = 0;
    for (let t = 0; t < 12; t++) { E.advance(s, 1); short += E.companiesOf(s).reduce((a, c) => a + (c.flows.M33?.imported ?? 0), 0); }
    sound(s);
    expect(short).toBe(0); // nobody had to bring rubber in from outside the realm
    expect(tires(s)).toBeGreaterThan(0.7 * plants);
    expect(s.facilities.find((f) => f.recipe === 'M7')!.lastUtil).toBeGreaterThan(0.5);
  }, 60_000);
  it("keeps a player's tire plant, its research and its stock, and clears limits for what it no longer buys", () => {
    const was = old(); was.research = { M7: 12 };
    const s = E.upgradeSave(structuredClone(was));
    expect(s.facilities.map((f) => f.recipe)).toEqual(['M7', 'M18', 'M18']);
    expect([s.inv.M7, s.inv.M6, s.inv.E1]).toEqual([was.inv.M7, was.inv.M6, was.inv.E1]);
    expect(s.research).toEqual({ M7: 12 });
    expect(s.buyLimits).toEqual({ 'M7:M4': { maxPrice: 900_00 }, 'M18:M33': { maxPrice: Math.round((1200_00 * RECIPES.M33.referenceUnitPriceCents) / RECIPES.M7.referenceUnitPriceCents) } });
    expect([s.ledger.inventory, s.ledger.cash]).toEqual([was.ledger.inventory, was.ledger.cash]);
  });
  it('turns what a clothing maker held for its clothes into rubber of the same worth', () => {
    const was = old(); was.facilities[0].recipe = 'M4'; was.inv.M7!.rp = 5;
    const s = E.upgradeSave(structuredClone(was)), held = was.inv.M7!;
    expect(s.inv.M7).toBeUndefined();
    expect([s.inv.M33!.cost, s.inv.M33!.quality]).toEqual([held.cost, held.quality]);
    expect(s.inv.M33!.rp).toBeUndefined();
    expect(s.inv.M33!.qty / held.qty).toBeCloseTo(RECIPES.M7.referenceUnitPriceCents / RECIPES.M33.referenceUnitPriceCents, 3);
    // One that also builds cars keeps the part its cars use.
    was.facilities[0].recipe = 'M23';
    const both = E.upgradeSave(structuredClone(was));
    expect(both.inv.M7!.qty).toBeGreaterThan(0); expect(both.inv.M33!.qty).toBeGreaterThan(0);
    expect(both.inv.M7!.cost + both.inv.M33!.cost).toBe(held.cost);
    E.advance(s, 3); sound(s);
  }, 60_000);
});
