/** Research: a part of a product's quality once an active company holds some, measured against the one furthest ahead. Nothing earns it yet, so the tests hand it out. */
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { playerView, publicView } from '../src/server/views/index.ts';
import { byName, packed } from './freezeWorld.ts';

const FACTORY: ProductId = 'M17', STORE: ProductId = 'C5', WELL: ProductId = 'M1';
type Levels = Record<string, number>;
const ok = (r: unknown): void => { if (typeof r === 'string') throw new Error(r); };
/** Hands out levels as they are, with the bar set afterwards. */
function give(s: GameState, id: ProductId, levels: Levels): void {
  for (const [name, level] of Object.entries(levels)) { const c = byName(s, name); c.research = { ...c.research, [id]: level }; }
  E.resettleResearch(E.worldOf(s));
}
const levels = (s: GameState, id: ProductId): Levels => Object.fromEntries(E.humansOf(s).flatMap((c) => (c.research?.[id] === undefined ? [] : [[E.nameOf(c), c.research[id]!]])));
const freeze = (s: GameState, name: string): void => ok(E.freezeCompany(s, E.keyOf(byName(s, name))));
const wake = (s: GameState, name: string): void => ok(E.wakeCompany(s, E.keyOf(byName(s, name))));
const reload = (s: GameState): GameState => { const r = E.importSave(E.exportSave(s)); if (typeof r === 'string') throw new Error(r); return r; };
const qualities = (c: GameState): number[] => c.facilities.map((f) => f.lastQuality);
const siteOf = (c: GameState, id: ProductId) => c.facilities.find((f) => f.recipe === id)!;

/** Ann, Ben and Cat, each with a factory, a store and a mine at work, among computer-run companies. */
let PLAYED: GameState;
beforeAll(() => {
  const s = E.newGame(4, { personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 1000 });
  s.name = 'Ann';
  for (const name of ['Ben', 'Cat']) { ok(E.joinWorld(s, { name })); E.post(byName(s, name).ledger, { cash: 60_000_000_00, paidIn: -60_000_000_00 }, byName(s, name).cf, 'financing'); }
  for (const c of E.humansOf(s)) for (const id of [FACTORY, STORE, WELL]) { ok(E.build(c, id, 0)); const f = siteOf(c, id); ok(E.setMachineWant(c, f.id, Math.round(E.normalMachines(id, 1)))); }
  E.advance(s, 20);
  PLAYED = s;
}, 120_000);
const world = (): GameState => E.cloneWorld(PLAYED);

describe('the weight of research', () => {
  const graded = ALL_PRODUCT_IDS.filter((id) => RECIPES[id].qualityModel !== 'QUALITYLESS_CAPACITY'), { weightMin, weightMax } = K.research;
  it('lies between the two bounds, reaches both, and rises with how long a product takes to learn', () => {
    const by = graded.map((id) => ({ study: RECIPES[id].baseStudyTicks, w: E.researchWeightOf(id) })).sort((a, b) => a.study - b.study);
    expect([by[0].w, by.at(-1)!.w]).toEqual([expect.closeTo(weightMin, 12), expect.closeTo(weightMax, 12)]);
    by.slice(1).forEach((x, i) => expect(x.w).toBeGreaterThanOrEqual(by[i].w));
    expect(new Set(by.map((x) => x.w)).size).toBeGreaterThan(5);
  });
  it('is nothing for a product without quality, and sums to one with the other parts for the rest', () => {
    const flat = ALL_PRODUCT_IDS.filter((id) => !graded.includes(id));
    expect(flat.length).toBeGreaterThan(0);
    for (const id of flat) expect(E.researchWeightOf(id)).toBe(0);
    for (const id of graded) {
      const w = E.researchWeightOf(id), others = Object.values(E.qualityWeightsOf(id)).reduce((a, x) => a + (x ?? 0), 0);
      expect((1 - w) * others + w, id).toBeCloseTo(1, 9);
    }
  });
});

describe('the bar', () => {
  const settle = (s: GameState, add: Levels, turned = false): void => E.settleResearch(s, FACTORY, new Map((turned ? Object.entries(add).reverse() : Object.entries(add)).map(([n, x]) => [byName(s, n), x])));
  it('is the company furthest ahead after everybody has added their week, at exactly 1, and the others shrink in proportion', () => {
    const s = world(); give(s, FACTORY, { Ann: 1, Ben: 0.5 });
    settle(s, { Ann: 0.07, Cat: 0.1 });
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 0.5 / 1.07, Cat: 0.1 / 1.07 });
    settle(s, { Ben: 0.9 });
    expect(levels(s, FACTORY)).toEqual({ Ann: 1 / (0.5 / 1.07 + 0.9), Ben: 1, Cat: 0.1 / 1.07 / (0.5 / 1.07 + 0.9) });
  });
  it('does not depend on the order of the companies', () => {
    const a = world(), b = world(); b.rivals!.reverse();
    for (const [s, turned] of [[a, false], [b, true]] as const) { give(s, FACTORY, { Ann: 0.3, Ben: 1, Cat: 0.77 }); settle(s, { Ann: 0.9, Ben: 0.11, Cat: 0.45 }, turned); }
    for (const n of ['Ann', 'Ben', 'Cat']) expect(levels(b, FACTORY)[n]).toBe(levels(a, FACTORY)[n]);
  });
  it('drops what is next to nothing, and with no holder changes nothing at all', () => {
    const s = world(), before = packed(s);
    settle(s, {}); E.resettleResearch(s);
    expect(packed(s)).toBe(before);
    give(s, FACTORY, { Ann: 1, Ben: K.research.least / 2 });
    expect(levels(s, FACTORY)).toEqual({ Ann: 1 });
    expect(byName(s, 'Ben')).not.toHaveProperty('research');
  });
  it('tells where research counts, product by product, and reads a level as whole points', () => {
    const s = world(); give(s, FACTORY, { Ann: 1, Ben: 0.404 });
    for (const c of E.companiesOf(s)) expect([E.researchedAnywhere(c, FACTORY), E.researchedAnywhere(c, STORE)]).toEqual([true, false]);
    expect(['Ann', 'Ben', 'Cat'].map((n) => E.researchQuality(byName(s, n), FACTORY))).toEqual([100, 40, 0]);
    expect([E.researchShare(s, FACTORY), E.researchShare(s, STORE)]).toEqual([E.researchWeightOf(FACTORY), 0]);
  });
  it('comes out the same after a save, as database rows, and on copies to try things on, which leave the world alone', () => {
    const s = world(); give(s, FACTORY, { Ann: 1, Ben: 0.5 }); give(s, WELL, { Cat: 1 }); freeze(s, 'Cat');
    for (const c of [reload(s), fromRows(toRows(s))]) { expect(packed(c)).toBe(packed(s)); for (const x of [c, E.trialWorld(c)]) { settle(x, { Ben: 0.8 }); expect(levels(x, FACTORY)).toEqual({ Ann: 1 / 1.3, Ben: 1 }); } }
    const before = packed(s), full = E.cloneWorld(s), sealed = E.cloneWorld(s); settle(full, { Ben: 0.8 });
    E.sealWorld(sealed);
    const light = E.tried.light;
    expect(E.tryOn(sealed, (c) => { settle(c, { Ben: 0.8 }); return packed(c); })).toBe(packed(full));
    expect(E.tried.light).toBe(light + 1);
    expect(packed(sealed)).toBe(before);
  });
});

describe('the quality of what is made', () => {
  const w = E.researchWeightOf(FACTORY), ws = E.researchWeightOf(STORE);
  it('takes research in for those who have some and those who have none, in a factory and in a store, and leaves computer-run companies as they were', () => {
    const plain = world(), s = world();
    give(s, FACTORY, { Ann: 0.4, Cat: 1 }); give(s, STORE, { Ann: 1 });
    E.advanceTick(plain); E.advanceTick(s);
    const q = (x: GameState, n: string, id: ProductId): number => siteOf(byName(x, n), id).lastQuality;
    for (const [n, level] of [['Ann', 40], ['Ben', 0], ['Cat', 100]] as const) {
      expect(q(plain, n, FACTORY)).toBeGreaterThan(20);
      expect(q(s, n, FACTORY)).toBeCloseTo((1 - w) * q(plain, n, FACTORY) + w * level, 9);
    }
    for (const [n, level] of [['Ann', 100], ['Ben', 0]] as const) expect(q(s, n, STORE)).toBeCloseTo((1 - ws) * q(plain, n, STORE) + ws * level, 6);
    expect(q(s, 'Ann', WELL)).toBe(q(plain, 'Ann', WELL));
    const theirs = (x: GameState) => E.computersOf(x).map((c) => [c.id, qualities(c)]);
    expect(theirs(s)).toEqual(theirs(plain));
    expect(E.computersOf(s).some((c) => c.facilities.some((f) => f.recipe === FACTORY || f.recipe === STORE))).toBe(true);
  });
  it('is previewed by the same rule, with the level of whoever asks', () => {
    const plain = world(), s = world(); give(s, FACTORY, { Ann: 0.4, Cat: 1 });
    const est = (x: GameState, n: string): number => E.estimate(byName(x, n), FACTORY, 1, 100, false).quality;
    for (const [n, level] of [['Ann', 40], ['Ben', 0], ['Cat', 100]] as const) expect(est(s, n)).toBeCloseTo((1 - w) * est(plain, n) + w * level, 9);
    const off = (x: GameState): number => { const e = est(x, 'Ann'); E.advanceTick(x); return Math.abs(siteOf(x, FACTORY).lastQuality - e); };
    expect(off(s)).toBeLessThanOrEqual(off(plain) + 1e-9);
  });
  it('is what it always was while nobody has researched the product, to the last bit', () => {
    const s = world(), x = 61.234567890123456;
    for (const c of E.companiesOf(s)) for (const id of ALL_PRODUCT_IDS) expect(Object.is(E.withResearch(c, id, x), x)).toBe(true);
    // The mine by the formula from before, over some weeks: it has no graded input, so nothing else plays a part.
    for (let i = 0; i < 4; i++) {
      // Skill and ground as the week finds them: both change in it.
      const f = siteOf(s, WELL), v = E.qualityWeightsOf(WELL), now = 100 * ((v.input ?? 0) * 0.5 + (v.machinery ?? 0) * K.machineQualityFixed + (v.labor ?? 0) * E.laborSkill(s, WELL, f.stance)
        + ((v.deposit ?? 0) + (v.fertility ?? 0) + (v.nodeFit ?? 0) + (v.capitalOrAlignment ?? 0)) * E.siteGrade(f) + (v.agChem ?? 0) * 0);
      E.advanceTick(s);
      expect(f.lastQuality).toBe(now);
    }
    expect(s).not.toHaveProperty('researched');
    for (const c of E.companiesOf(s)) expect(c).not.toHaveProperty('research');
  });
});

describe('a company that is frozen', () => {
  it('keeps its research but no longer sets the bar, from the moment it freezes, and slips back as the others advance', () => {
    const s = world(); give(s, FACTORY, { Ann: 0.5, Ben: 1, Cat: 0.25 });
    freeze(s, 'Ben');
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 2, Cat: 0.5 });
    expect(E.researchQuality(byName(s, 'Ben'), FACTORY)).toBe(100);
    E.settleResearch(s, FACTORY, new Map([[s, 0.25]]));
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 1.6, Cat: 0.4 });
    E.advance(s, 2); E.assertSound(s);
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 1.6, Cat: 0.4 });
    wake(s, 'Ben');
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 1, Cat: 0.4 });
  });
  it('comes back with what it kept where the others have passed it', () => {
    const s = world(); give(s, FACTORY, { Ann: 0.8, Ben: 1 });
    freeze(s, 'Ben');
    E.settleResearch(s, FACTORY, new Map([[s, 1.5]]));
    wake(s, 'Ben');
    expect(levels(s, FACTORY)).toEqual({ Ann: 1, Ben: 1.25 / 2.5 });
  });
  it('leaves quality without research when it was the only holder, until it is back', () => {
    const plain = world(), s = world(); give(s, FACTORY, { Ben: 1 });
    for (const x of [plain, s]) freeze(x, 'Ben');
    expect([levels(s, FACTORY), E.researchedAnywhere(s, FACTORY)]).toEqual([{ Ben: 1 }, false]);
    E.advanceTick(plain); E.advanceTick(s);
    for (const n of ['Ann', 'Cat']) expect(qualities(byName(s, n))).toEqual(qualities(byName(plain, n)));
    for (const x of [plain, s]) { wake(x, 'Ben'); E.advanceTick(x); }
    expect([levels(s, FACTORY), E.researchedAnywhere(s, FACTORY)]).toEqual([{ Ben: 1 }, true]);
    const w = E.researchWeightOf(FACTORY), q = (x: GameState, n: string): number => siteOf(byName(x, n), FACTORY).lastQuality;
    expect(q(s, 'Ann')).toBeCloseTo((1 - w) * q(plain, 'Ann'), 9);
    expect(q(s, 'Ben')).toBeCloseTo((1 - w) * q(plain, 'Ben') + w * 100, 9);
  });
});

describe('when companies change hands or end', () => {
  it('a takeover leaves the higher of the two levels for each product, and settles the bar', () => {
    const s = world(); give(s, FACTORY, { Ann: 0.3, Ben: 0.6, Cat: 1 }); give(s, STORE, { Ann: 1, Ben: 0.2 }); give(s, WELL, { Ben: 1 });
    E.takeOverResearch(byName(s, 'Ann'), byName(s, 'Ben'));
    expect([FACTORY, STORE, WELL].map((id) => levels(s, id))).toEqual([{ Ann: 0.6, Cat: 1 }, { Ann: 1 }, { Ann: 1 }]);
    const t = world(); give(t, FACTORY, { Ann: 0.5, Ben: 1, Cat: 0.8 }); freeze(t, 'Ben');
    E.takeOverResearch(t, byName(t, 'Ben')); // no more than the bar stands at, as if it had come back first
    expect(levels(t, FACTORY)).toEqual({ Ann: 1, Cat: 1 });
  });
  it('a reset and a wipe drop it, and the next one becomes the bar', () => {
    for (const end of [(c: GameState) => E.resetCompany(c), (c: GameState) => { E.startAgain(c); return null; }, (c: GameState) => { E.windUpPlayer(c); return null; }]) {
      const s = world(); give(s, FACTORY, { Ann: 0.5, Ben: 1 }); give(s, WELL, { Ben: 1 });
      ok(end(byName(s, 'Ben')));
      expect([levels(s, FACTORY), levels(s, WELL), s.researched]).toEqual([{ Ann: 1 }, {}, { [FACTORY]: true }]);
      E.advance(s, 2); E.assertSound(s);
    }
  });
});

describe('saves and views', () => {
  it('a save from before loads with nobody holding any, and levels come through a round trip and the weeks after', () => {
    const old = world(); old.schema = E.SAVE_SCHEMA - 1;
    const now = E.upgradeSave(JSON.parse(packed(old)) as GameState);
    expect(now.schema).toBe(E.SAVE_SCHEMA); expect(now).not.toHaveProperty('researched'); expect(now).not.toHaveProperty('research');
    const s = world(); give(s, FACTORY, { Ann: 0.123456789, Ben: 1 });
    const back = reload(s);
    E.advance(s, 3); E.advance(back, 3);
    expect(packed(back)).toBe(packed(s));
  });
  it('a player sees their own level on what they make or hold, in whole points, and nothing of the others', () => {
    const s = world(), before = playerView(s);
    expect(before.me.research).toEqual({});
    give(s, FACTORY, { Ann: 0.4567, Ben: 1 }); give(s, 'K1', { Cat: 1 });
    const mine = { [FACTORY]: { quality: 46, weight: E.researchWeightOf(FACTORY) } };
    expect(playerView(s).me.research).toEqual(mine); // not a word on K1, which somebody else has researched
    expect(playerView(byName(s, 'Cat')).me.research).toEqual({ [FACTORY]: { quality: 0, weight: E.researchWeightOf(FACTORY) }, K1: { quality: 100, weight: E.researchWeightOf('K1') } });
    // What the others hold makes no difference to what is sent, as long as somebody is ahead.
    const t = world(); give(t, FACTORY, { Ann: 0.4567, Cat: 1, Ben: 0.9 }); give(t, 'K1', { Ben: 1 });
    expect(JSON.stringify(playerView(t))).toBe(JSON.stringify(playerView(s)));
    expect(JSON.stringify(publicView(s))).not.toMatch(/research/i);
  });
});
