/** Research: a part of a product's quality once an active company holds some, measured against the one furthest ahead. Most tests hand it out; those on labs earn it. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import type { Args } from '../src/server/orders/registry.ts';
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
  const graded = ALL_PRODUCT_IDS.filter((id) => RECIPES[id].qualityModel !== 'QUALITYLESS_CAPACITY' && !isLab(id)), { weightMin, weightMax } = K.research;
  it('lies between the two bounds, reaches both, and rises with how long a product takes to learn', () => {
    const by = graded.map((id) => ({ study: RECIPES[id].baseStudyTicks, w: E.researchWeightOf(id) })).sort((a, b) => a.study - b.study);
    expect([by[0].w, by.at(-1)!.w]).toEqual([expect.closeTo(weightMin, 12), expect.closeTo(weightMax, 12)]);
    by.slice(1).forEach((x, i) => expect(x.w).toBeGreaterThanOrEqual(by[i].w));
    expect(new Set(by.map((x) => x.w)).size).toBeGreaterThan(5);
  });
  it('is nothing for a product without quality and for a lab, and sums to one with the other parts for the rest', () => {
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
  it('takes research in for those who have some and those who have none, in a factory and in a store, and counts computer-run companies as being at their own fixed level', () => {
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
    // Their gap comes after research, and a block whose quality would be below nothing has none.
    const level = Math.round(100 * K.research.computerLevel), seen = new Set<ProductId>();
    E.computersOf(s).forEach((c, i) => c.facilities.forEach((f, k) => {
      const was = E.computersOf(plain)[i].facilities[k].lastQuality, v = E.researchShare(s, f.recipe), gap = E.rivalQualityGap(f.recipe);
      if (v === 0) expect(f.lastQuality).toBeCloseTo(was, 9);
      else if (was > 0) { seen.add(f.recipe); expect(f.lastQuality).toBeCloseTo((1 - v) * (was + gap) + v * level - gap, 6); }
    }));
    expect([...seen].sort()).toEqual([STORE, FACTORY]);
  });
  it('is previewed by the same rule, with the level of whoever asks', () => {
    const plain = world(), s = world(); give(s, FACTORY, { Ann: 0.4, Cat: 1 });
    const est = (x: GameState, n: string): number => E.estimate(byName(x, n), FACTORY, 1, 100, false).quality;
    for (const [n, level] of [['Ann', 40], ['Ben', 0], ['Cat', 100]] as const) expect(est(s, n)).toBeCloseTo((1 - w) * est(plain, n) + w * level, 9);
    const off = (x: GameState): number => { const e = est(x, 'Ann'); E.advanceTick(x); return Math.abs(siteOf(x, FACTORY).lastQuality - e); };
    expect(off(s)).toBeLessThanOrEqual(off(plain) + 1e-9);
  });
  it('is foreseen for computer-run makers by the rule they make it by', () => {
    const plain = world(), s = world(); give(s, FACTORY, { Ann: 1 });
    const v = E.researchWeightOf(FACTORY), level = Math.round(100 * K.research.computerLevel), gap = E.rivalQualityGap(FACTORY);
    expect(E.makerQuality(plain, FACTORY)).toBe(Math.max(0, E.naturalQuality(FACTORY) - gap));
    expect(E.makerQuality(s, FACTORY)).toBeCloseTo((1 - v) * E.naturalQuality(FACTORY) + v * level - gap, 9);
    for (const c of [s, byName(s, 'Ben'), E.computersOf(s)[0]]) expect(E.makerQuality(c, FACTORY)).toBe(E.makerQuality(s, FACTORY)); // whoever asks
    expect(E.makerMult(s, FACTORY)).toBe(E.qualityMult(FACTORY, E.makerQuality(s, FACTORY)));
    expect(E.makerQuality(s, WELL)).toBe(E.makerQuality(plain, WELL));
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
    const row = (id: ProductId, quality: number) => ({ quality, weight: E.researchWeightOf(id), share: 0, history: [] }), mine = { [FACTORY]: row(FACTORY, 46) };
    expect(playerView(s).me.research).toEqual(mine); // not a word on K1, which somebody else has researched
    expect(playerView(byName(s, 'Cat')).me.research).toEqual({ [FACTORY]: row(FACTORY, 0), K1: row('K1', 100) });
    // What the others hold makes no difference to what is sent, as long as somebody is ahead.
    const t = world(); give(t, FACTORY, { Ann: 0.4567, Cat: 1, Ben: 0.9 }); give(t, 'K1', { Ben: 1 });
    expect(JSON.stringify(playerView(t))).toBe(JSON.stringify(playerView(s)));
    expect(JSON.stringify(publicView(s))).not.toMatch(/research/i);
  });
});

describe('labs', () => {
  const LAB: ProductId = 'T14', R = K.research;
  const labOf = (c: GameState) => siteOf(c, LAB);
  const balanced = (s: GameState): void => { for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger); E.assertSound(s); };
  /** Ann, Ben and Cat each with a finished, equipped lab, none of them pointed at anything. */
  let WITH: GameState;
  beforeAll(() => {
    const s = world();
    for (const c of E.humansOf(s)) { ok(E.build(c, LAB, 0)); ok(E.setMachineWant(c, labOf(c).id, E.machineRoom(labOf(c)))); }
    while (labOf(s).buildTicksLeft > 0) E.advanceTick(s);
    E.advanceTick(s);
    WITH = s;
  }, 120_000);
  const labs = (on: Record<string, ProductId | null> = {}): GameState => { const s = E.cloneWorld(WITH); for (const [n, id] of Object.entries(on)) ok(E.setResearch(byName(s, n), labOf(byName(s, n)).id, id)); return s; };

  it('go faster the further a company is behind, in a straight line', () => {
    expect([0, 0.5, 1, 1.7].map(E.researchSpeed)).toEqual([R.speedFromZero, (R.speedFromZero + 1) / 2, 1, 1]);
  });
  it('add the units worked against those of a level-1 lab, times the speed at the level the week began with', () => {
    const s = labs({ Ann: FACTORY, Ben: FACTORY }); give(s, FACTORY, { Ann: 1, Ben: 0.4 });
    const before = new Map(E.humansOf(s).map((c) => [c, E.researchLevel(c, FACTORY)])), part = (c: GameState): number => Math.round(labOf(c).lastUtil * cap.get(c)!) / tunedRecipes()[LAB].capacityMilli;
    const cap = new Map<GameState, number>();
    const plan = new Map(E.humansOf(s).map((c) => [c, E.cloneWorld(s)]));
    E.advanceTick(s);
    // The capacity of that week, read from a copy of the week before with the crew of this one.
    for (const c of E.humansOf(s)) { const was = byName(plan.get(c)!, E.nameOf(c)); const f = labOf(was); f.laborFill = labOf(c).laborFill; f.laborValue = labOf(c).laborValue; cap.set(c, E.capacityOf(f, s.tick)); }
    const ben = byName(s, 'Ben'), add = (c: GameState): number => part(c) * R.weekShare * E.researchSpeed(before.get(c)!);
    expect(part(s)).toBeGreaterThan(0.2); expect(part(ben)).toBeGreaterThan(0.2); // these companies run more than they can oversee
    expect(s.research![FACTORY]).toBe(1);
    expect(ben.research![FACTORY]).toBeCloseTo((0.4 + add(ben)) / (1 + add(s)), 4);
    const shares = [add(s), add(ben)].map((x) => Math.round((100 * x) / (add(s) + add(ben))));
    expect([s, ben].map((c) => c.researchLog![FACTORY])).toEqual([[{ tick: s.tick, own: 100, share: shares[0] }], [{ tick: s.tick, own: E.researchQuality(ben, FACTORY), share: shares[1] }]]);
  });
  it('add up, and a larger one counts for what it makes', () => {
    const one = E.newGame(1, { rivals: false }), work = (units: number[]): E.LabWork => new Map([[FACTORY, new Map([[LAB, units.reduce((a, x) => a + x, 0)]])]]), full = tunedRecipes()[LAB].capacityMilli;
    one.research = { [FACTORY]: 0.5 }; one.frozen = undefined;
    expect(E.researchOf(one, LAB, full, FACTORY)).toBeCloseTo(R.weekShare * E.researchSpeed(0.5), 12);
    expect(E.researchOf(one, LAB, 3 * full, FACTORY)).toBeCloseTo(3 * R.weekShare * E.researchSpeed(0.5), 12);
    E.researchWeek(one, 1, new Map([[one, work([full, 2 * full])]]));
    expect([one.research, one.researchLog![FACTORY]]).toEqual([{ [FACTORY]: 1 }, [{ tick: 1, own: 100, share: 100 }]]);
  });
  it('cost their running costs in the week and leave nothing behind: no stock, no work in progress, no sales', () => {
    const s = labs({ Ann: FACTORY }), idle = labs(), was = s.ledger.cogs, spent = (x: GameState): number => x.ledger.cogs - was;
    E.advanceTick(s); E.advanceTick(idle); balanced(s); balanced(idle);
    expect(labOf(s).lastUtil).toBeGreaterThan(0.5);
    expect([labOf(idle).lastUtil, labOf(idle).lastNote]).toEqual([0, 'Nothing to research']);
    expect(spent(s)).toBeGreaterThan(spent(idle)); // the inputs, as cost of goods sold
    for (const c of E.companiesOf(s)) { for (const book of [c.inv, c.wip, c.flows, c.policy]) expect(Object.keys(book ?? {})).not.toContain(LAB); expect(c.facilities.every((f) => !isLab(f.recipe) || (!c.ai && f.lastQuality === 0))).toBe(true); }
    expect([labOf(s).pnl!.output, labOf(s).pnl!.wages > 0, labOf(s).pnl!.materials > labOf(idle).pnl!.materials]).toEqual([0, true, true]);
    expect(E.weeklyWages(labOf(idle))).toBeGreaterThan(0);
    expect(idle).not.toHaveProperty('research'); expect(idle).not.toHaveProperty('researchLog');
    expect(s.exceptions.some((x) => x.facilityId === labOf(s).id && /%/.test(x.text))).toBe(labOf(s).lastUtil < 0.85);
    expect(idle.exceptions.find((x) => x.facilityId === labOf(idle).id && /nothing to research/.test(x.text))?.amount).toBeUndefined();
  });
  it('keep the books and the money of the realm whole over a year, and the leader at the bar while the other closes in', () => {
    const s = labs({ Ann: FACTORY }); E.advance(s, 30);
    const ben = byName(s, 'Ben'); ok(E.setResearch(ben, labOf(ben).id, FACTORY));
    const at: number[] = [];
    for (let i = 0; i < 60; i++) { for (const c of [s, ben]) E.payTaxes(c); E.advanceTick(s); balanced(s); for (const c of E.companiesOf(s)) expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing); at.push(ben.research?.[FACTORY] ?? 0); expect(s.research![FACTORY]).toBe(1); }
    at.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(at[i]));
    expect(at[59]).toBeGreaterThan(0.6); expect(at[59]).toBeLessThan(1);
    expect(s.researchLog![FACTORY]!.length).toBe(R.historyWeeks);
    expect(s.researchLog![FACTORY]!.at(-1)!.tick).toBe(s.tick);
    for (const x of [s, ben]) for (const w of x.researchLog![FACTORY]!) expect(Number.isInteger(w.own) && Number.isInteger(w.share)).toBe(true);
    expect(s.researchLog![FACTORY]!.at(-1)!.share + ben.researchLog![FACTORY]!.at(-1)!.share).toBe(100);
  }, 120_000);
  it('count the same in any order of the companies', () => {
    const play = (turn: (l: GameState[]) => GameState[]): Levels[] => {
      const s = labs(), people = E.humansOf(s); give(s, FACTORY, { Ann: 1, Ben: 0.3, Cat: 0.7 });
      const full = tunedRecipes()[LAB].capacityMilli, units = new Map(people.map((c, i) => [c, (i + 1) * 0.37 * full]));
      for (let t = 1; t <= 20; t++) E.researchWeek(s, t, new Map(turn(people).map((c) => [c, new Map([[FACTORY, new Map([[LAB, units.get(c)!]])], [WELL, new Map([[LAB, units.get(c)! / 3]])]])])));
      return [levels(s, FACTORY), levels(s, WELL), ...people.map((c) => c.researchLog as unknown as Levels)];
    };
    const plain = play((l) => l);
    for (const turn of [(l: GameState[]) => [...l].reverse(), (l: GameState[]) => [l[1], l[2], l[0]]]) expect(play(turn)).toEqual(plain);
  });
  it('can turn to another product for nothing, and what is known of the first stays', () => {
    const s = labs({ Ann: FACTORY }); E.advance(s, 3);
    const cash = s.ledger.cash, load = E.complexity(s).total;
    ok(E.setResearch(s, labOf(s).id, WELL));
    expect([s.ledger.cash, E.complexity(s).total]).toEqual([cash, load]);
    E.advance(s, 2);
    expect(s.research).toEqual({ [FACTORY]: 1, [WELL]: 1 });
    expect(s.researchLog![FACTORY]!.slice(-2).map((x) => x.share)).toEqual([0, 0]);
    ok(E.setResearch(s, labOf(s).id, null)); E.advanceTick(s);
    expect(labOf(s).lastUtil).toBe(0); expect(labOf(s)).not.toHaveProperty('researching');
  });
  it('take only what has research in its quality, and only in a lab', () => {
    const s = labs(), id = labOf(s).id, power = ALL_PRODUCT_IDS.find((x) => RECIPES[x].qualityModel === 'QUALITYLESS_CAPACITY')!;
    for (const bad of [LAB, power, 'X9', 3, {}] as ProductId[]) expect(E.setResearch(s, id, bad)).toEqual(expect.any(String));
    expect(E.setResearch(s, siteOf(s, FACTORY).id, FACTORY)).toBe('Only labs do research');
    expect(E.setResearch(s, 9999, FACTORY)).toBe('No such facility');
    for (const r of [E.setSell(s, LAB, true), E.setAskPrice(s, LAB, 5000), E.setAskOffset(s, LAB, 0.1), E.setBuyLimit(s, FACTORY, LAB, { minQ: 5 })]) expect(r).toBe('Research is not bought or sold');
    expect(ALL_PRODUCT_IDS.every((x) => RECIPES[x].inputs.every((i) => !isLab(i.productId)))).toBe(true);
  });
  it('stand still while their company is frozen, and others go on', () => {
    const s = labs({ Ann: FACTORY, Ben: FACTORY }); give(s, FACTORY, { Ben: 1, Ann: 0.5 }); E.advance(s, 2);
    freeze(s, 'Ben');
    const ben = byName(s, 'Ben'), log = structuredClone(ben.researchLog), kept = ben.research![FACTORY]!;
    expect([s.research![FACTORY], kept > 1]).toEqual([1, true]);
    E.advance(s, 5); balanced(s);
    expect(s.research![FACTORY]).toBe(1);
    expect(ben.research![FACTORY]).toBeLessThan(kept); // only because the bar went on without it
    expect(ben.researchLog).toEqual(log);
    expect(s.researchLog![FACTORY]!.at(-1)!.share).toBe(100);
  });
  it('are run by people alone', () => {
    const s = labs({ Ann: FACTORY }); E.advance(s, 30);
    for (const c of E.computersOf(s)) { expect(c.facilities.some((f) => isLab(f.recipe))).toBe(false); expect(c).not.toHaveProperty('research'); expect(c).not.toHaveProperty('researchLog'); }
    for (const c of E.computersOf(E.newWorld(5))) expect(c.facilities.some((f) => isLab(f.recipe))).toBe(false);
  });
  it('are previewed by what they cost and add, with no income and no return', () => {
    const s = labs(); give(s, FACTORY, { Ann: 0.5, Ben: 1 });
    const e = E.estimate(s, LAB, 1, 100, true, 0, 0, undefined, { researching: FACTORY }), bare = E.estimate(s, LAB);
    expect([e.weeklyRevenue, e.freight, e.opening, e.early, bare.lab!.research]).toEqual([0, 0, undefined, undefined, undefined]);
    expect(e.lab!.cost).toBeCloseTo(e.materials + e.wages + e.maintenance + e.depreciation + e.overhead + e.propertyTax + e.rent, 6);
    expect(e.lab!.research).toBeCloseTo(R.weekShare * E.researchSpeed(0.5) * E.laborValueAt(E.complexity(s, { recipe: LAB, level: 1, crew: E.normalCrew(LAB, 1) }).ratio), 9);
    expect(E.estimate(s, FACTORY)).not.toHaveProperty('lab');
    const ask = (args: Args) => runPreview(PREVIEWS.build, E.cloneWorld(s), args) as { estimate: { roic: number | null; weeklyRevenue: number | null; lab?: unknown }; cities: { roic: number | null }[]; market: Record<string, unknown> };
    const p = ask({ recipe: LAB, city: 0, researching: FACTORY });
    expect([p.estimate.roic, p.estimate.weeklyRevenue, p.estimate.lab, p.cities.every((x) => x.roic === null)]).toEqual([null, 0, { cost: expect.any(Number), research: expect.any(Number) }, true]);
    expect([p.market.capacity, p.market.room]).toEqual([null, null]);
  });
  it('can be what an office turns into, and turn back into one', () => {
    const s = labs({ Ann: FACTORY }), f = labOf(s), id = f.id, out = E.switchPreview(s, id, 'T13');
    if (!out.ok) throw new Error(out.reason);
    for (const e of [out.before, out.like]) expect([e.weeklyRevenue, e.lab!.cost > 0]).toEqual([0, true]);
    expect([out.after.lab, out.after.weeklyRevenue > 0, out.lost.notes.some((n) => /keeps what it has researched/.test(n))]).toEqual([undefined, true, true]);
    ok(E.switchProduct(s, id, 'T13', 'pay')); expect(f).not.toHaveProperty('researching'); expect(s.policy.T13!.sell).toBe(true);
    E.advance(s, 2); balanced(s);
    const back = E.switchPreview(s, id, LAB);
    if (!back.ok) throw new Error(back.reason);
    expect([back.after.weeklyRevenue, back.after.lab!.research]).toEqual([0, undefined]);
    ok(E.switchProduct(s, id, LAB, 'close')); E.advance(s, K.retool.closeTicks); balanced(s);
    expect([f.recipe, s.policy[LAB]]).toEqual([LAB, undefined]);
    ok(E.setResearch(s, id, WELL)); E.advance(s, 2); balanced(s);
  });
  it('tell their owner what they do, and nobody else anything', () => {
    const s = labs({ Ann: FACTORY, Ben: WELL }); E.advance(s, 2);
    const mine = playerView(s).me, view = mine.facilities.find((f) => f.recipe === LAB)!;
    expect(view.lab).toEqual({ product: FACTORY, perWeek: expect.any(Number) });
    expect(mine.facilities.filter((f) => f.recipe !== LAB).every((f) => f.lab === null)).toBe(true);
    expect(mine.research[FACTORY]).toEqual({ quality: 100, weight: E.researchWeightOf(FACTORY), share: 100, history: [1, 0].map((i) => ({ tick: s.tick - i, own: 100, share: 100 })) });
    expect(Object.keys(mine.products)).not.toContain(LAB);
    // The same world but for what the others' labs are pointed at, and with theirs gone altogether from what everybody sees.
    const t = E.cloneWorld(s); for (const n of ['Ben', 'Cat']) { const f = labOf(byName(t, n)); f.researching = 'K1'; f.lastUtil = 0.123; byName(t, n).researchLog = { K1: [{ tick: s.tick, own: 77, share: 50 }] }; }
    expect(JSON.stringify(playerView(t))).toBe(JSON.stringify(playerView(s)));
    expect(JSON.stringify(publicView(t))).toBe(JSON.stringify(publicView(s)));
    const shown = publicView(s);
    for (const c of shown.companies) expect(c.products ?? []).not.toContain(LAB);
    for (const c of shown.cities) expect(Object.keys(c.capacity)).not.toContain(LAB);
  });
});

describe('a save from when labs made something to sell', () => {
  const old = (): GameState => JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v18-labs.json.gz', import.meta.url))).toString()) as GameState;
  it('has its stock bought back at cost, its computer-run labs sold, and its own pointed at what the company makes', () => {
    const was = old(), s = E.upgradeSave(old()), all = (x: GameState): GameState[] => [x, ...x.rivals!];
    let bought = 0, sold = 0;
    all(was).forEach((c, i) => {
      const now = all(s)[i], cost = c.wip?.T14?.cost ?? 0, theirs = c.facilities.filter((f) => f.recipe === 'T14');
      bought += cost;
      const got = c.ai ? theirs.reduce((a, f) => a + Math.round((f.book - f.accumDep) * K.aiShrinkRecovery), 0) : 0; sold += got;
      // Makers of tires also get rubber plants with stock and cash, all of it paid in by their owners (tests/rubber.test.ts).
      const rubber = now.inv.M33?.cost ?? 0, given = rubber ? c.ledger.paidIn - now.ledger.paidIn - rubber - now.facilities.filter((f) => f.recipe === 'M33').reduce((a, f) => a + f.book, 0) : 0;
      expect(now.ledger.cash - c.ledger.cash).toBe(cost + got + given);
      expect(c.ledger.inventory - now.ledger.inventory).toBe(cost - rubber);
      if (!c.ai) { expect({ ...now.ledger, cash: 0, inventory: 0 }).toEqual({ ...c.ledger, research: 0, execPay: 0, hiring: 0, severance: 0, cash: 0, inventory: 0 }); expect(now.facilities.length).toBe(c.facilities.length); } else expect(now.facilities.some((f) => isLab(f.recipe))).toBe(false);
      for (const book of [now.wip, now.inv, now.policy, now.flows, now.lastLocal, now.salesLog]) expect(Object.keys(book ?? {}).filter((k) => /(^|:)T14$/.test(k))).toEqual([]);
      E.assertBalanced(now.ledger); expect(now.ledger.cash).toBe(now.cf.operating + now.cf.investing + now.cf.financing);
    });
    expect([bought > 0, sold > 0, (s.gov!.purchases ?? 0) - (was.gov!.purchases ?? 0)]).toEqual([true, true, bought]);
    expect(Object.keys(was.buyLimits!).sort()).toEqual(['T14:T11', 'T15:T14']); expect(Object.keys(s.buyLimits!)).toEqual(['T14:T11']);
    const on = Object.fromEntries(E.humansOf(s).map((c) => [E.nameOf(c), siteOf(c, 'T14').researching]));
    expect(on).toEqual({ [E.nameOf(s)]: 'T15', Ben: undefined, Cat: E.researchWeightOf('F18') > E.researchWeightOf('M17') ? 'F18' : 'M17' });
    E.advance(s, 10); E.assertSound(s);
    expect([s.research, byName(s, 'Ben').research]).toEqual([{ T15: 1 }, undefined]);
  }, 60_000);
});
