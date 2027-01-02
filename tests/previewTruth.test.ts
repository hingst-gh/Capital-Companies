/**
 * The build window's promise against what the building then really earns. Each fault this guards against was measured: stores were priced as if every
 * good came from the one best offer, makers as if their inputs were poor and all went out by parcel, and services as if customers came at once.
 */
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { advance, advanceTick, bandQuote, build, complexity, estimate as estimateOf, inputOffers, naturalQuality, netIncome, newGame, normalCrew, normalMachines, payTaxes, setBuyLimit, setMachineWant, trailingRevenue, weeklyWages } from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const ok = (r: string | null): void => expect(r).toBeNull();
/** Builds and orders the usual machines, as the build window does. */
const buildWhole = (s: GameState, id: ProductId, city: number): string | null => { const r = build(s, id, city), f = s.facilities.at(-1); if (r === null && f?.machines) ok(setMachineWant(s, f.id, normalMachines(f.recipe, f.level))); return r; };
/** A realm without other players at week 60, with money for any building. */
const rich = (): GameState => { const s = newGame(1, { personalCash: 8_000_000_00, injection: 7_000_000_00 }); advance(s, 60); return s; };

describe('the preview of a building', () => {
  it.each([
    // What it may be off by, in points of return: in the first year, and in the second, when its workers and its name have grown. A café loses its first weeks to finding customers.
    ['store', 'C4', 0, 4, 7], ['store', 'C6', 2, 4, 4], ['furniture factory', 'M21', 0, 5, 6], ['clothing factory', 'M18', 1, 6, 7], ['café', 'F18', 1, null, 2],
  ] as const)('promises for a %s (%s) on the day it is built about what it then earns', (_, id, city, first, second) => {
    const s = rich(), was = JSON.stringify(s), e = estimateOf(s, id, 1, 100, true, 0, city);
    expect(JSON.stringify(s)).toBe(was);
    ok(buildWhole(s, id, city));
    const f = s.facilities[0], base = e.capex + (e.stock ?? 0), year = (): number => { const from = netIncome(s.ledger); for (let w = 0; w < 48; w++) { if (s.ledger.taxesDuePriorYear < 0) payTaxes(s); advanceTick(s); } return (100 * (netIncome(s.ledger) - from)) / base; };
    while (f.buildTicksLeft > 0) advanceTick(s);
    const years = [year(), year()], said = 100 * e.roic;
    if (first !== null) expect(Math.abs(years[0] - said), `said ${said}, earned ${years}`).toBeLessThan(first);
    else expect(years[0]).toBeLessThan(said);
    expect(Math.abs(years[1] - said), `said ${said}, earned ${years}`).toBeLessThan(second);
  }, 120_000);
  it('previews with the goods an order would really bring, within the limits the player has set', () => {
    const s = rich(), g = 'M21' as const, best = inputOffers(s, g, 0)[0], blend = bandQuote(s, g, 0)!;
    // The best offer is a small maker of fine furniture. Plainer makers at about the same value get most of the order.
    expect(blend.quality).toBeLessThan(best.quality - 5);
    const at = (): number => estimateOf(s, 'C4', 1, 100, true, 0, 0).roic, plain = at();
    for (const id of ['M18', g] as const) ok(setBuyLimit(s, 'C4', id, { minQ: 80 }));
    expect(bandQuote(s, g, 0, { minQ: 80 })!.quality).toBeGreaterThanOrEqual(80);
    // Such a store really earned 24% in its first year and 27% in its second. It is the service city: in the industrial one the other company's stores are
    // in this very week a hair short of the custom for one more, and the preview, which leaves them as they are, says 33% where 26% to 27% came of it (29% and 28% four weeks earlier and later). In the same week the preview follows the limit, and back.
    expect(at()).toBeGreaterThan(0.2); expect(at()).toBeLessThan(0.3); expect(plain).toBeLessThan(0.1);
    for (const id of ['M18', g] as const) ok(setBuyLimit(s, 'C4', id, { minQ: null }));
    expect(at()).toBe(plain);
    // What an order brings is what `buy` shares out: the shelf of a store that is stocked holds that quality.
    ok(buildWhole(s, 'C4', 0)); while (s.facilities[0].buildTicksLeft > 0) advanceTick(s);
    advanceTick(s);
    expect(Math.abs(s.inv[g]!.quality - blend.quality)).toBeLessThan(2);
  }, 120_000);
  it('previews a maker on its real inputs, and with parcel costs only where it ships to homes', () => {
    const s = rich(), at = (shipHome?: boolean) => estimateOf(s, 'M18', 1, 100, true, 0, 1, undefined, { shipHome });
    expect(at().quality).toBeGreaterThan(naturalQuality('M18') + 3);
    expect(at().freight).toBe(0); expect(at(true).freight).toBeGreaterThan(0); expect(at(true).roic).toBeLessThan(at().roic);
    ok(buildWhole(s, 'M18', 1)); while (s.facilities[0].buildTicksLeft > 0) advanceTick(s);
    expect(at().freight).toBe(0);
    advance(s, 2);
    expect(Math.abs(s.facilities[0].lastQuality - at().quality)).toBeLessThan(2);
  }, 120_000);
  it('previews how long a café takes to fill, and charges the flat overhead to a company\'s only building', () => {
    const s = rich(), id = 'F18' as const, e = estimateOf(s, id, 1, 100, true, 0, 1);
    const flat = K.sgaFixedWeekly * (1 + complexity(s, { recipe: id, level: 1, crew: normalCrew(id, 1) }).adminRate);
    expect(e.overhead - e.weeklyRevenue * K.sgaRevenueShare * (1 + complexity(s, { recipe: id, level: 1, crew: normalCrew(id, 1) }).adminRate)).toBeGreaterThanOrEqual(flat - 1);
    ok(buildWhole(s, id, 1));
    while (s.facilities[0].buildTicksLeft > 0) advanceTick(s);
    let weeks = 0;
    for (advanceTick(s); s.facilities[0].lastUtil < 0.999 && weeks < 48; weeks++) advanceTick(s);
    expect(weeks).toBeGreaterThan(7); expect(Math.abs(weeks - e.opening!.weeks)).toBeLessThanOrEqual(1);
    // The next one does not pay the flat part again.
    const two = estimateOf(s, 'M21', 1, 100, true, 0, 0), now = complexity(s).adminRate, then = complexity(s, { recipe: 'M21', level: 1, crew: normalCrew('M21', 1) }).adminRate;
    const more = Math.max(0, then - now) * (weeklyWages(s.facilities[0]) + K.sgaFixedWeekly + trailingRevenue(s) * K.sgaRevenueShare);
    expect(two.overhead).toBeCloseTo(two.weeklyRevenue * K.sgaRevenueShare * (1 + then) + two.wages * then + more, 3);
  }, 120_000);
});
