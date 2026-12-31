/**
 * Several people's companies in one world, buying from and selling to each other. The capital and freight books cannot hold more
 * than one of them yet (they are all 'you'), so here each goes by its company name and the capital market is shut.
 */
import { describe, expect, it, vi } from 'vitest';
import { K } from '../src/data/constants.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { addBlock, advanceTick, assertBalanced, blankCompany, companiesOf, linkRealm, linkWorld, newGame, policyOf, post, priceOf } from '../src/engine/index.ts';
import type { GameState, Trade } from '../src/engine/index.ts';

vi.mock('../src/engine/credit.ts', async (load) => ({ ...(await load<typeof import('../src/engine/credit.ts')>()), keyOf: (c: GameState) => c.ai?.name ?? c.companyName ?? 'you' }));
vi.mock('../src/engine/capital.ts', async (load) => ({ ...(await load<typeof import('../src/engine/capital.ts')>()), capitalStep: () => {} }));

const GRAIN = 'F1', MILL = 'F10';
interface Mill { name: string; ai?: boolean }
interface Farm extends Mill { ask: number; qty: number }
/** Flour mills that all start with the same books and no grain, and farms whose grain and price the test sets. Nobody can turn to imports. */
function grainMarket(mills: Mill[], farms: Farm[]): GameState {
  const s = newGame(3, { rivals: false });
  const company = ({ name, ai }: Mill, recipe: ProductId): GameState => {
    const c = blankCompany(s, name, 'FOOD_BEV_HOSPITALITY');
    if (!ai) { delete c.ai; c.companyName = name; }
    addBlock(c, recipe, 0, 1);
    post(c.ledger, { cash: 500_000_000, paidIn: -500_000_000 }, c.cf, 'financing');
    policyOf(c, recipe).askPrice = 1_000;
    policyOf(c, GRAIN).allowImport = false;
    return c;
  };
  s.rivals = [...mills.map((m) => company(m, MILL)), ...farms.map((f) => {
    const c = company(f, GRAIN);
    policyOf(c, GRAIN).askPrice = f.ask;
    c.facilities[0].paused = true; // no harvest on top of what the test puts in the barn
    c.inv[GRAIN] = { qty: f.qty, cost: 0, quality: 50 };
    return c;
  })];
  for (const c of s.rivals) c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  linkRealm(s);
  return s;
}
/** The grain sold in the week `tick`, from the same start. */
function weekOf(start: GameState, tick: number): Trade[] {
  const s = structuredClone(start);
  linkWorld(s);
  for (const c of companiesOf(s)) c.tick = tick - 1;
  linkRealm(s);
  advanceTick(s);
  for (const c of companiesOf(s)) assertBalanced(c.ledger);
  return s.trades!.filter((t) => t.product === GRAIN);
}
/** Prices are set anew each month, so those weeks are left out. */
const weeks = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1).filter((t) => t % K.ticksPerMonth);
const PLENTY = { name: 'Big farm', ai: true, ask: 1_200, qty: 900_000_000 };
const people = (...names: string[]): Mill[] => names.map((name) => ({ name }));

describe('people buying the same goods', () => {
  it('gives a single buyer the best value first, each lot in full before the next', () => {
    const farm = (name: string, ask: number, qty: number): Farm => ({ name, ai: true, ask, qty });
    const got = weekOf(grainMarket(people('Mill'), [farm('A', 900, 10_000), farm('B', 500, 5_000), farm('C', 700, 8_000), PLENTY]), 2);
    expect(got.map((t) => [t.seller, t.price])).toEqual([['B', 500], ['C', 700], ['A', 900], ['Big farm', 1_200]]);
    expect(got.slice(0, 3).map((t) => t.units)).toEqual([5_000, 8_000, 10_000]);
  });
  it('gives identical buyers the scarce cheap lot about equally often, whatever order they are listed in', () => {
    const mills = people('Ash', 'Birch', 'Cedar', 'Elm'), cheapFarm = { name: 'Cheap', ai: true, ask: 400, qty: 5_000 };
    const start = grainMarket(mills, [cheapFarm, PLENTY]), turned = grainMarket([...mills].reverse(), [cheapFarm, PLENTY]);
    const wins = new Map(mills.map((m) => [m.name, 0])), list = weeks(400);
    for (const t of list) {
      const got = weekOf(start, t), cheap = got.filter((x) => x.price === 400);
      expect(cheap.map((x) => x.units)).toEqual([5_000]);
      wins.set(cheap[0].buyer, wins.get(cheap[0].buyer)! + 1);
      if (t < 20) expect(weekOf(turned, t)).toEqual(got);
    }
    for (const n of wins.values()) expect(Math.abs(n - list.length / mills.length)).toBeLessThan(list.length * 0.08);
  });
  it('lets people buy before computer-run companies, which keep the order they are listed in', () => {
    const start = grainMarket([{ name: 'Bot 1', ai: true }, ...people('Ash', 'Birch'), { name: 'Bot 2', ai: true }], [PLENTY]);
    for (const t of weeks(30)) {
      const order = weekOf(start, t).map((x) => x.buyer);
      expect(order.slice(0, 2).sort()).toEqual(['Ash', 'Birch']);
      expect(order.slice(2)).toEqual(['Bot 1', 'Bot 2']);
    }
  });
});

describe('people selling at equal value', () => {
  const farms: Farm[] = [{ name: 'Oak', ask: 500, qty: 100_000_000 }, { name: 'Pine', ask: 500, qty: 300_000_000 }, { name: 'Bot farm', ai: true, ask: 500, qty: 400_000_000 }];
  const units = (got: Trade[]): Record<string, number> => Object.fromEntries(got.map((t) => [t.seller, t.units]));
  it('share a computer-run buyer\'s order by what they have, ahead of a computer-run seller', () => {
    const got = units(weekOf(grainMarket([{ name: 'Bot mill', ai: true }], farms), 1));
    expect(Object.keys(got).sort()).toEqual(['Oak', 'Pine']);
    expect(Math.abs(got.Pine - 3 * got.Oak)).toBeLessThanOrEqual(4);
  });
  it('share a person\'s order by what they have, alongside a computer-run seller', () => {
    const got = units(weekOf(grainMarket(people('Mill'), farms), 1));
    expect(Math.abs(got.Pine - 3 * got.Oak)).toBeLessThanOrEqual(4);
    expect(Math.abs(got['Bot farm'] - 4 * got.Oak)).toBeLessThanOrEqual(5);
  });
  it('share what the government buys by what they have', () => {
    const s = newGame(3, { rivals: false });
    s.rivals = [['Oak', 100_000_000], ['Pine', 300_000_000]].map(([name, qty]) => {
      const c = blankCompany(s, name as string, 'MANUFACTURING_LOGISTICS');
      delete c.ai; c.companyName = name as string;
      addBlock(c, 'M4', 0, 1);
      c.facilities[0].paused = true;
      policyOf(c, 'M4').askPrice = Math.round(priceOf(s, 'M4') * 0.9);
      c.inv.M4 = { qty: qty as number, cost: 0, quality: 50 };
      c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
      return c;
    });
    linkRealm(s);
    advanceTick(s);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
    const [oak, pine] = s.rivals!.map((c) => c.flows.M4?.gov ?? 0);
    expect(oak).toBeGreaterThan(0);
    expect(pine / oak).toBeCloseTo(3, 1);
  });
  it('take turns at the unit that cannot be shared', () => {
    for (const buyer of [{ name: 'Bot mill', ai: true }, { name: 'Mill' }]) {
      const start = grainMarket([buyer], ['Oak', 'Pine', 'Yew'].map((name) => ({ name, ask: 500, qty: 100_000_000 })));
      const extra = new Map<string, number>(), list = weeks(800);
      let odd = 0;
      for (const t of list) {
        const got = weekOf(start, t).sort((a, b) => b.units - a.units);
        if (got[0].units === got[2].units) continue;
        odd++;
        extra.set(got[0].seller, (extra.get(got[0].seller) ?? 0) + 1);
      }
      expect(odd).toBeGreaterThan(400);
      for (const name of ['Oak', 'Pine', 'Yew']) expect(extra.get(name)! / odd).toBeGreaterThan(0.27);
    }
  });
});
