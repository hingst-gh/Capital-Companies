import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import {
  ACCOUNTS, advance, assertBalanced, baseCap, entryFree, entryTax, inject, build as buildEmpty, complexity, estimate, exitTax, founderOf, laborSkill, newGame, normalMachines,
  CONTINUING, coursesOpen, enroll, industryRelief, payDividend, priceRelief, resetCompany, reliefAt, resetPreview, resistanceAt, restAt, restartAllowance, fatigueAt, setMachineWant, skillAt, spreadOf, strainAt,
} from '../src/engine/index.ts';
import { dividendPreview, post, resetView, setResearch, startAgain, taxOwedNow, windUpPlayer } from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { rideCap, strategies } from '../src/engine/bots.ts';
import { founderNetWorth, furtherStepLoad } from '../src/engine/company.ts';
import type { ProductId } from '../src/data/recipes.ts';

const rich = { personalCash: 900_000_000_00, injection: 800_000_000_00 };
function build(s: GameState, recipe: ProductId, city?: number): void {
  expect(buildEmpty(s, recipe, city)).toBeNull();
  const f = s.facilities[s.facilities.length - 1];
  setMachineWant(s, f.id, normalMachines(f.recipe, f.level));
}
/** Builds cafes until the company sits at or just over its cap. */
function fillToCap(s: GameState, recipe: ProductId = 'F18'): void {
  while (complexity(s).ratio < 1.02) build(s, recipe);
}
/** Leaves a test founder's own cash out of the exit tax, for tests about something else. */
const untaxed = (g: GameState) => { founderOf(g).taxedCash = Number.MAX_SAFE_INTEGER; };
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe('learning', () => {
  it('earns a trickle when coasting, the full rate at the cap, and no more for reckless overload', () => {
    expect(strainAt(0)).toBeCloseTo(K.strainFloor);
    expect(strainAt(0.5)).toBeLessThan(0.25);
    expect(strainAt(0.8)).toBeLessThan(strainAt(0.95));
    expect(strainAt(0.95)).toBe(1);
    expect(strainAt(1.15)).toBe(1);
    expect(strainAt(2)).toBeLessThanOrEqual(1);
    // Within one company a span learns slower the more it has grown there. Slowing by level is a setting, off.
    expect(fatigueAt(0)).toBe(1);
    expect(fatigueAt(K.runFatigueHalf)).toBeCloseTo(Math.pow(2, -K.runFatiguePower), 9);
    expect(fatigueAt(0.5)).toBeLessThan(fatigueAt(0.25));
    expect(resistanceAt(K.skillStart)).toBe(1);
    expect(resistanceAt(2 * K.skillStart)).toBeLessThanOrEqual(1);
  });

  it('grows the spans a company actually strains, much faster at the cap than when coasting', () => {
    const small = newGame(1, rich);
    build(small, 'F18');
    advance(small, 48);
    const big = newGame(1, rich);
    fillToCap(big);
    advance(big, 48);
    const gain = (g: GameState) => sum(founderOf(g).skills) - 3 * K.skillStart;
    expect(gain(small)).toBeGreaterThan(0);
    expect(gain(big)).toBeGreaterThan(3 * gain(small));
    // A chain of one kind of shop strains its buildings and its Employees, and vertical not at all.
    const k = founderOf(big).skills;
    expect(k.footprint).toBeGreaterThan(K.skillStart);
    expect(k.workforce).toBeGreaterThan(K.skillStart);
    expect(k.vertical).toBe(K.skillStart);
    // Expertise comes only in the industry worked in.
    expect(founderOf(big).expertise.FOOD_BEV_HOSPITALITY!).toBeGreaterThan(0);
    expect(founderOf(big).expertise.FINANCIAL_SERVICES).toBeUndefined();
    expect(founderOf(big).run.weeksAtCap).toBeGreaterThan(0);
    expect(founderOf(small).run.weeksAtCap).toBe(0);
  }, 60_000);

  it('learns nothing with no company, and a faster learner gains more', () => {
    const idle = newGame(1, rich);
    advance(idle, 8);
    expect(sum(founderOf(idle).skills)).toBe(3 * K.skillStart);
    const a = newGame(1, rich), b = newGame(1, rich);
    founderOf(b).speed.footprint = 2;
    for (const g of [a, b]) { fillToCap(g); advance(g, 12); }
    const gained = (g: GameState) => founderOf(g).skills.footprint - K.skillStart;
    expect(gained(b)).toBeGreaterThan(1.2 * gained(a));
  }, 60_000);
});

describe('the Complexity cap grows with the founder', () => {
  it('carries more of the load a span has grown for, and leaves a new founder at the base cap', () => {
    const g = newGame(1, rich);
    for (let i = 0; i < 6; i++) build(g, 'F18');
    const before = complexity(g);
    expect(before.cap).toBeCloseTo(K.cuCap, 6);
    founderOf(g).skills.footprint = 2 * K.skillStart;
    const after = complexity(g);
    expect(after.total).toBeCloseTo(before.total, 6);
    expect(after.ratio).toBeLessThan(before.ratio * 0.6);
    expect(after.cap).toBeGreaterThan(before.cap * 1.6);
    // A span the company does not lean on helps it little.
    founderOf(g).skills = { workforce: K.skillStart, footprint: K.skillStart, vertical: 2 * K.skillStart };
    expect(complexity(g).ratio).toBeCloseTo(before.ratio, 6);
    expect(baseCap(founderOf(g).skills)).toBeCloseTo(K.cuCap * 4 / 3, 6);
  });
});

describe('what each kind of growth weighs', () => {
  it('discounts repeats of one type, charges something for another specialization and a lot for another building type', () => {
    const footprint = (ids: ProductId[]) => { const g = newGame(1, rich); for (const r of ids) build(g, r); return complexity(g).parts; };
    // Buildings under construction have no crew yet, so only buildings and what they make count here.
    const one = footprint(['F18']);
    const two = footprint(['F18', 'F18']);
    expect(two.footprint - one.footprint).toBeCloseTo(K.cuPerSite * K.cuSiteRepeat, 9);
    expect(two.vertical).toBe(0);
    // A restaurant is another product of the specialization a cafe belongs to, and weighs the least of all.
    const sameSpecialization = footprint(['F18', 'F19']);
    expect(sameSpecialization.vertical).toBeCloseTo(K.cuPerExtraProduct, 9);
    // Steel and plastics come out of one type of plant and belong to two specializations.
    const sameKind = footprint(['M4', 'M6']);
    expect(sameKind.vertical).toBeCloseTo(K.cuPerExtraSpecialization, 9);
    expect(sameKind.footprint).toBeCloseTo(2 * K.cuPerSite, 9);
    // A roastery supplying the cafe is a further step of the chain, still in the same industry.
    const chain = footprint(['F12', 'F18']);
    expect(chain.vertical).toBeCloseTo(K.cuPerExtraBuildingType, 9);
    expect(chain.vertical).toBeGreaterThan(2 * sameKind.vertical);
    // A store from another industry adds the step and the spread across industries.
    const mixed = footprint(['F15', 'C3']);
    expect(mixed.vertical).toBeCloseTo(K.cuPerExtraBuildingType * (1 + K.cuSectorPenalty), 9);
    // Parts and the devices made of them come out of one type of plant, and still count as two steps.
    expect(footprint(['T5', 'T9']).vertical).toBeCloseTo(K.cuPerExtraBuildingType + K.cuPerExtraSpecialization, 9);
  });
  it('takes a lab for a building with a crew, and for no further thing to run, whatever it researches', () => {
    const grown = (ids: ProductId[]) => { const g = newGame(1, rich); for (const r of ids) build(g, r); for (const f of g.facilities) f.buildTicksLeft = 0; return g; };
    const plant = complexity(grown(['F12', 'F18'])), g = grown(['F12', 'F18', 'T14']), both = complexity(g), lab = g.facilities[2];
    expect(both.parts.vertical).toBe(plant.parts.vertical);
    expect(both.parts.footprint).toBeCloseTo(plant.parts.footprint + K.cuPerSite, 9);
    lab.machines = [{ n: normalMachines('T14', 1), q: 50 }]; lab.laborFill = 1;
    expect(complexity(g).parts).toEqual({ ...both.parts, workforce: expect.any(Number) }); expect(complexity(g).parts.workforce).toBeGreaterThan(both.parts.workforce);
    const load = complexity(g);
    for (const id of ['F18', 'T15', null] as const) { expect(setResearch(g, lab.id, id)).toBeNull(); expect(complexity(g)).toEqual(load); }
    // A second one is a repeat like that of any other building, and a company of labs alone runs nothing of this kind.
    expect(complexity(grown(['F12', 'F18', 'T14', 'T14'])).parts.footprint - both.parts.footprint).toBeCloseTo(K.cuPerSite * K.cuSiteRepeat, 9);
    expect(complexity(grown(['T14'])).parts.vertical).toBe(0);
  });
  it('charges more for each production step after the second', () => {
    const vertical = (ids: ProductId[]) => { const g = newGame(1, rich); for (const r of ids) build(g, r); return complexity(g).parts.vertical; };
    expect(vertical(['F12', 'F18'])).toBeCloseTo(K.cuPerExtraBuildingType, 9);
    expect(vertical(['F4', 'F12', 'F18'])).toBeCloseTo(2 * K.cuPerExtraBuildingType + K.cuFurtherStepRise, 9);
    expect([furtherStepLoad(1), furtherStepLoad(2), furtherStepLoad(3), furtherStepLoad(4)]).toEqual([0, 0, K.cuFurtherStepRise, 3 * K.cuFurtherStepRise]);
    // Three building types at one step are not a chain, and pay only for the types.
    expect(vertical(['F18', 'C3', 'C4'])).toBeLessThan(vertical(['F4', 'F12', 'F18']));
  });
  it('fits five small buildings of one type under a new founder\'s cap, a plant with its store too, and not a full chain', () => {
    const ratio = (ids: ProductId[]) => { const g = newGame(1, rich); for (const r of ids) build(g, r); advance(g, K.buildTicks + 2); return complexity(g).ratio; };
    expect(ratio(['F18', 'F18', 'F18', 'F18', 'F18'])).toBeLessThan(0.9);
    const pair = ratio(['F15', 'C3']);
    expect(pair).toBeGreaterThan(0.6);
    expect(pair).toBeLessThan(1);
    expect(ratio(['F5', 'F15', 'C3'])).toBeGreaterThan(1.1);
  }, 60_000);
});

describe('experience and study', () => {
  const FOOD = 'FOOD_BEV_HOSPITALITY', TECH = 'TECH_SOFTWARE', MAKE = 'MANUFACTURING_LOGISTICS';
  const [cert, bach, adv] = K.courses;
  it('is paid from the founder\'s own cash, one course at a time, and leaves a new founder able to build', () => {
    const g = newGame(1);
    // What a new founder keeps back after funding the company covers four certificates or a bachelor's.
    expect(g.personal.cash).toBe(60_000_00);
    expect(g.personal.cash).toBeGreaterThanOrEqual(4 * cert.tuition);
    expect(g.personal.cash).toBeGreaterThanOrEqual(bach.tuition);
    const cash = g.personal.cash, company = g.ledger.cash;
    expect(enroll(g, FOOD)).toBeNull();
    expect(g.personal.cash).toBe(cash - cert.tuition);
    expect(g.ledger.cash).toBe(company);
    expect(enroll(g, TECH)).toBe('Already taking a course');
    expect(industryRelief(g)[FOOD]).toBeUndefined();
    advance(g, cert.ticks);
    expect(founderOf(g).study).toBeUndefined();
    expect(founderOf(g).education![FOOD]!.held).toEqual([1]);
    expect(founderOf(g).expertise[FOOD]).toBeCloseTo(cert.xp, 9);
    expect(industryRelief(g)[FOOD]).toBeCloseTo(reliefAt(cert.xp), 9);
    expect(enroll(g, FOOD)).toBe('That course is already held');
    expect(enroll(g, FOOD, 3)).toMatch(/^Needs the bachelor/);
    expect(enroll(g, FOOD, CONTINUING)).toMatch(/^Needs the advanced/);
    // A bachelor's needs no certificate first.
    g.personal.cash = bach.tuition;
    expect(enroll(g, TECH, 2)).toBeNull();
    expect(g.personal.cash).toBe(0);
    advance(g, bach.ticks);
    expect(founderOf(g).expertise[TECH]).toBeCloseTo(bach.xp, 9);
    expect(enroll(g, FOOD, 2)).toBe('Not enough personal cash');
    assertBalanced(g.ledger);
  });
  it('takes more load off the more experience an industry has, toward a maximum, whether earned or studied', () => {
    expect(reliefAt(0)).toBe(0);
    expect(reliefAt(K.expertiseReliefHalf)).toBeCloseTo(K.expertiseReliefMax / 2, 9);
    expect(reliefAt(10) - reliefAt(0)).toBeGreaterThan(reliefAt(60) - reliefAt(50));
    expect(reliefAt(1e6)).toBeLessThan(K.expertiseReliefMax);
    const g = newGame(1, rich);
    for (let i = 0; i < 3; i++) build(g, 'F18');
    build(g, 'M18');
    const before = complexity(g).parts;
    const fo = founderOf(g);
    fo.expertise = { [FOOD]: 30 };
    const food = complexity(g).parts;
    // Three cafes weigh 3 + 1.5 + 1.5 and the garment factory 3, across two industries.
    const sector = 1 + K.cuSectorPenalty;
    expect(before.footprint).toBeCloseTo(sector * 3 * K.cuPerSite, 9);
    expect(food.footprint).toBeCloseTo(sector * K.cuPerSite * (2 * (1 - reliefAt(30)) + 1), 9);
    expect(food.vertical).toBeCloseTo(before.vertical, 9);
    // The industry known best counts in full, the next for less; whoever is ahead is the stronger field.
    fo.expertise[MAKE] = 29;
    let r = industryRelief(g);
    expect(r[FOOD]).toBeCloseTo(reliefAt(30), 9);
    expect(r[MAKE]).toBeCloseTo(reliefAt(29) * K.educationFocus, 9);
    fo.expertise[MAKE] = 31;
    r = industryRelief(g);
    expect(r[MAKE]).toBeCloseTo(reliefAt(31), 9);
    expect(r[FOOD]).toBeCloseTo(reliefAt(30) * K.educationFocus, 9);
    // Study adds its set amount on top of experience already earned.
    expect(enroll(g, FOOD)).toBeNull();
    advance(g, cert.ticks);
    expect(fo.expertise[FOOD]).toBeGreaterThanOrEqual(30 + cert.xp);
  });
  it('opens continuing education after the advanced degree, repeatable, dearer each time in any industry', () => {
    const g = newGame(1, rich);
    const fo = founderOf(g);
    fo.education = { [FOOD]: { held: [1, 2, 3], continuing: 0 }, [TECH]: { held: [2, 3], continuing: 0 } };
    const c = K.continuing;
    const price = (d: typeof FOOD | typeof TECH) => coursesOpen(g, d).find((x) => x.level === CONTINUING)!.tuition;
    expect(price(FOOD)).toBe(c.tuition);
    expect(coursesOpen(g, MAKE).some((x) => x.level === CONTINUING)).toBe(false);
    const cash = g.personal.cash;
    expect(enroll(g, FOOD, CONTINUING)).toBeNull();
    expect(g.personal.cash).toBe(cash - c.tuition);
    advance(g, c.ticks);
    expect(fo.expertise[FOOD]).toBeCloseTo(c.xp, 9);
    // The next one costs more, in the other industry too.
    expect(price(TECH)).toBe(Math.round(c.tuition * c.growth));
    expect(enroll(g, TECH, CONTINUING)).toBeNull();
    advance(g, c.ticks);
    expect(price(FOOD)).toBe(Math.round(c.tuition * c.growth * c.growth));
    expect(enroll(g, FOOD, CONTINUING)).toBeNull();
    advance(g, c.ticks);
    expect(fo.expertise[FOOD]).toBeCloseTo(2 * c.xp, 9);
    expect(fo.education![FOOD]!.continuing).toBe(2);
  });
  it('survives a reset, with a course under way carrying on', () => {
    const g = newGame(1, rich);
    build(g, 'F18');
    founderOf(g).education = { [FOOD]: { held: [2], continuing: 0 } };
    expect(enroll(g, TECH)).toBeNull();
    advance(g, 4);
    expect(resetCompany(g)).toBeNull();
    expect(founderOf(g).education![FOOD]!.held).toEqual([2]);
    expect(founderOf(g).study!.ticksLeft).toBe(cert.ticks - 4);
    advance(g, cert.ticks - 4);
    expect(founderOf(g).education![TECH]!.held).toEqual([1]);
    expect(founderOf(g).expertise[TECH]).toBeGreaterThanOrEqual(cert.xp);
  });
});

describe('skill sets quality', () => {
  it('starts a newcomer below a seasoned company and passes it with expertise', () => {
    const g = newGame(1, rich);
    const seasoned = K.stanceSkill.standard;
    expect(laborSkill(g, 'K1')).toBeLessThan(seasoned);
    expect(skillAt(K.expertiseHalf / 2)).toBeCloseTo(seasoned, 6);
    founderOf(g).expertise.FINANCIAL_SERVICES = 60;
    expect(laborSkill(g, 'K1')).toBeGreaterThan(seasoned);
    // Expertise is by industry, and pay still shifts it.
    expect(laborSkill(g, 'F18')).toBeLessThan(seasoned);
    expect(laborSkill(g, 'K1', 'elite')).toBeGreaterThan(laborSkill(g, 'K1'));
    // Computer-run companies stay at the standard numbers.
    expect(laborSkill(g.rivals![0], 'K1')).toBe(seasoned);
  });

  it('shows in what a building makes and in the build estimate, most where labor carries the quality', () => {
    const made = (expertise: number, recipe: ProductId) => {
      const g = newGame(1, { ...rich, expertise });
      build(g, recipe);
      advance(g, 16);
      return { q: g.facilities[0].lastQuality, est: estimate(g, recipe).quality };
    };
    const novice = made(0, 'K1'), expert = made(60, 'K1');
    expect(expert.q).toBeGreaterThan(novice.q + 10);
    expect(expert.est).toBeGreaterThan(novice.est + 10);
  }, 60_000);

  it('lets skilled store staff soften a high price, as pay alone used to', () => {
    const g = newGame(1, { ...rich, expertise: K.expertiseHalf / 2 });
    build(g, 'C3');
    const f = g.facilities[0];
    // At a seasoned company's skill the numbers match the old pay-stance table.
    f.stance = 'budget'; expect(priceRelief(g, f)).toBeCloseTo(0, 6);
    f.stance = 'standard'; expect(priceRelief(g, f)).toBeCloseTo(0.2, 6);
    f.stance = 'elite'; expect(priceRelief(g, f)).toBeCloseTo(0.4, 6);
    founderOf(g).expertise.MEDIA_CREATIVE_RETAIL = 0;
    f.stance = 'standard'; expect(priceRelief(g, f)).toBe(0);
    founderOf(g).expertise.MEDIA_CREATIVE_RETAIL = 200;
    expect(priceRelief(g, f)).toBeGreaterThan(0.4);
    expect(priceRelief(g, f)).toBeLessThanOrEqual(K.reliefMax);
  });
});

describe('pacing', () => {
  it('pays more to reset than to stay: a span that has grown in one company learns slowly until the next one', () => {
    const stay = newGame(1, rich), leave = newGame(1, rich);
    for (const g of [stay, leave]) { fillToCap(g); advance(g, 60); }
    const mid = baseCap(founderOf(stay).skills);
    untaxed(leave);
    expect(resetCompany(leave, { injection: 500_000_000_00 })).toBeNull();
    for (const g of [stay, leave]) { fillToCap(g); advance(g, 60); }
    const stayed = baseCap(founderOf(stay).skills) - mid, left = baseCap(founderOf(leave).skills) - mid;
    expect(left).toBeGreaterThan(1.3 * stayed);
  }, 120_000);

  it('pays the bonus at any time by growth, and rests a span only as far as it has grown, so a quick reset clears little', () => {
    expect(K.resetGateWeeks).toBe(0);
    expect(restAt(0)).toBe(0);
    expect(restAt(K.resetRestHalf)).toBeCloseTo(0.5, 9);
    expect(restAt(0.02)).toBeLessThan(0.1);
    expect(restAt(0.25)).toBeGreaterThan(0.9);
    const g = newGame(1, rich);
    untaxed(g);
    fillToCap(g);
    advance(g, 8);
    const p = resetPreview(g), fo = founderOf(g);
    expect(p.eligible).toBe(true);
    expect(p.growth).toBeGreaterThan(0);
    expect(p.points).toBeCloseTo(K.resetConversion * p.growth, 12);
    const rested = { ...fo.run.restSkills! }, now = { ...fo.skills };
    expect(resetCompany(g)).toBeNull();
    // Two months at the cap is little growth, so much of the slowdown carries into the next company.
    for (const k of ['workforce', 'footprint'] as const) {
      const cleared = restAt(now[k] / rested[k] - 1);
      expect(cleared).toBeLessThan(0.5);
      expect(fo.run.restSkills![k]).toBeCloseTo(rested[k] + (now[k] - rested[k]) * cleared, 9);
    }
    expect(fo.run.startSkills).toEqual(now);
  }, 120_000);
});

describe('entry tax on money put into a company', () => {
  const start = () => newGame(1, { personalCash: 6_000_000_00 });

  it('lets the restart allowance in free over the company\'s life and taxes the rest on the exit curve, however it is split', () => {
    const g = start(), fo = founderOf(g), free = restartAllowance(fo.skills);
    expect(fo.run.putIn).toBe(K.startingInjection);
    expect(entryFree(g)).toBe(free);
    const room = free - K.startingInjection;
    expect(entryTax(g, room)).toBe(0);
    expect(entryTax(g, room + 1_000_000_00)).toBe(exitTax(free + 1_000_000_00, free));
    // One deposit of $2M.
    const cash = g.ledger.cash, own = g.personal.cash, taxes = g.gov!.taxesReceived, due = entryTax(g, 2_000_000_00);
    expect(inject(g, 2_000_000_00)).toBeNull();
    expect(g.ledger.cash).toBe(cash + 2_000_000_00 - due);
    expect(g.personal.cash).toBe(own - 2_000_000_00);
    expect(g.gov!.taxesReceived).toBe(taxes + due);
    expect(fo.run.entryTaxPaid).toBe(due);
    assertBalanced(g.ledger);
    // The same $2M in forty parts pays the same, to the rounding of each part.
    const h = start();
    let paid = 0;
    for (let i = 0; i < 40; i++) { paid += entryTax(h, 50_000_00); expect(inject(h, 50_000_00)).toBeNull(); }
    expect(Math.abs(paid - due)).toBeLessThanOrEqual(40);
    expect(Math.abs(h.ledger.cash - g.ledger.cash)).toBeLessThanOrEqual(40);
    // Most of a large deposit above the allowance is lost: there is no buying straight to a large company.
    expect(due).toBeGreaterThan(0.8 * (2_000_000_00 - room));
  });

  it('counts money taken out and put back again, so taking it home is a real decision', () => {
    const g = newGame(1), fo = founderOf(g);
    g.personal.cash = 0;
    expect(payDividend(g, 300_000_00)).toBeNull();
    const room = restartAllowance(fo.skills) - K.startingInjection, due = entryTax(g, 300_000_00);
    expect(due).toBe(exitTax(restartAllowance(fo.skills) + 300_000_00 - room, restartAllowance(fo.skills)));
    expect(due).toBeGreaterThan(0);
    const cash = g.ledger.cash;
    expect(inject(g, 300_000_00)).toBeNull();
    expect(g.ledger.cash).toBe(cash + 300_000_00 - due);
  });

  it('lets cash that has just paid the exit tax into the new company free, with the grant on top, and taxes what turns up later', () => {
    const g = newGame(1, { personalCash: 5_000_000_00, injection: 600_000_00 });
    expect(resetCompany(g, { injection: 0 })).toBeNull();
    const fo = founderOf(g), kept = g.personal.cash;
    expect(kept).toBeGreaterThan(restartAllowance(fo.skills));
    expect(fo.run.freeIn).toBe(kept);
    expect(entryTax(g, kept)).toBe(0);
    expect(inject(g, kept)).toBeNull();
    expect(g.ledger.cash).toBe(kept);
    // Money that was parked outside the exit tax and sold later does not come in free.
    g.personal.cash = 2_000_000_00;
    expect(entryTax(g, 2_000_000_00)).toBe(exitTax(kept + 2_000_000_00, kept));
    expect(entryTax(g, 2_000_000_00)).toBeGreaterThan(1_500_000_00);
    // A founder topped up by the grant has put nothing of their own in.
    const h = newGame(1);
    h.personal.cash = 0;
    expect(resetCompany(h, { injection: 0 })).toBeNull();
    expect(founderOf(h).run.grant).toBeGreaterThan(0);
    expect(founderOf(h).run.putIn ?? 0).toBe(0);
  });
});

describe('restart grant on a chosen reset', () => {
  it('tops a founder up to what everyone starts with, and not at all when they hold that much', () => {
    const g = newGame(1);
    build(g, 'F18');
    advance(g, 12);
    const p = resetPreview(g), own = g.personal.cash;
    expect(own + p.payout).toBeLessThan(K.startingPersonalCash);
    expect(resetCompany(g, { injection: own + p.payout })).toBeNull();
    expect(founderOf(g).run.grant).toBe(K.startingPersonalCash - (own + p.payout));
    expect(g.ledger.cash).toBe(K.startingPersonalCash);
    expect(g.personal.cash).toBe(0);
    assertBalanced(g.ledger);
    // The grant is owed back first at the next exit, so it is a floor and never a gift on top.
    expect(resetPreview(g).grantBack).toBe(founderOf(g).run.grant);
    const h = newGame(1, rich);
    untaxed(h);
    expect(resetCompany(h)).toBeNull();
    expect(founderOf(h).run.grant ?? 0).toBe(0);
  }, 60_000);

  it('never pays for the bonus: cash given up counts as money the founder still has', () => {
    const run = (give: number) => {
      const g = newGame(1);
      build(g, 'F18');
      advance(g, 12);
      const p = resetPreview(g, give), own = g.personal.cash;
      expect(resetCompany(g, { give, injection: own + p.payout })).toBeNull();
      return { given: p.given, cash: g.ledger.cash, grant: founderOf(g).run.grant ?? 0 };
    };
    const keep = run(0), gave = run(1);
    expect(gave.given).toBeGreaterThan(0);
    expect(gave.grant).toBe(keep.grant);
    expect(gave.cash).toBe(keep.cash - gave.given);
  }, 60_000);
});

describe('taxes before the owner is paid', () => {
  /** A company with a cash profit of this much since the last week closed. Nothing is booked for its tax yet. */
  const earned = (profit: number, after = 0) => {
    const g = newGame(1);
    if (after) advance(g, after);
    post(g.ledger, { cash: profit, revenue: -profit }, g.cf, 'operating');
    g.tax.ytdPretax += profit;
    return g;
  };
  const owed = (g: GameState) => Math.round(Math.max(0, g.tax.ytdPretax) * K.corpTaxRate);

  it('keeps what the company owes in tax out of a dividend, whether booked yet, billed or lent', () => {
    const g = earned(400_000_00), tax = owed(g);
    expect(tax).toBe(100_000_00);
    expect(taxOwedNow(g)).toBe(tax);
    const room = g.ledger.cash - tax;
    expect(dividendPreview(g, g.ledger.cash)).toMatchObject({ most: room, taxOwed: tax, limit: expect.stringMatching(/less cash than the \$100,000 of tax/) });
    expect(payDividend(g, room + 1)).toMatch(/tax the company owes/);
    expect(payDividend(g, room)).toBeNull();
    expect(g.ledger.cash).toBe(tax);
    assertBalanced(g.ledger);
    const h = newGame(1);
    post(h.ledger, { incomeTax: 50_000_00, taxesDuePriorYear: -20_000_00, taxLoan: -30_000_00 });
    expect(payDividend(h, h.ledger.cash - 50_000_00 + 1)).toMatch(/\$50,000 of tax/);
    expect(payDividend(h, h.ledger.cash - 50_000_00)).toBeNull();
    // The sentence and the screens round the tax alike.
    for (const [cents, text] of [[40, /\$100,000 of/], [60, /\$100,001 of/]] as const) { const o = newGame(1); post(o.ledger, { incomeTax: 100_000_00 + cents, taxesDuePriorYear: -100_000_00 - cents }); expect(dividendPreview(o, 0).limit).toMatch(text); }
    // No tax owed: all the cash may go, as before.
    const free = newGame(1);
    expect(dividendPreview(free, 0)).toMatchObject({ most: free.ledger.cash, limit: null, taxOwed: 0 });
    expect(payDividend(free, free.ledger.cash)).toBeNull();
  });

  it('taxes profit of the week in progress at a reset, before the founder is paid', () => {
    const g = earned(400_000_00), cash = g.ledger.cash, p = resetPreview(g), taxes = g.gov!.taxesReceived;
    expect(p).toMatchObject({ unbookedTax: 100_000_00, debts: 100_000_00, proceeds: cash - 100_000_00, shortfall: 0 });
    expect(resetView(g).owed.taxesAndInterest).toBe(100_000_00);
    expect(resetCompany(g, { injection: 0 })).toBeNull();
    expect(g.gov!.taxesReceived).toBe(taxes + 100_000_00 + p.tax);
    expect(g.tax).toMatchObject({ ytdPretax: 0, ytdAccrued: 0 });
    assertBalanced(g.ledger);
  });

  it('gives back tax already booked when the week has lost money since, and changes nothing for a loss or a break-even', () => {
    const g = earned(400_000_00);
    post(g.ledger, { incomeTax: 100_000_00, taxesPayable: -100_000_00 });
    g.tax.ytdAccrued = 100_000_00;
    expect(resetPreview(g)).toMatchObject({ unbookedTax: 0, debts: 100_000_00 });
    g.tax.ytdPretax -= 200_000_00;
    expect(resetPreview(g)).toMatchObject({ unbookedTax: -50_000_00, debts: 50_000_00 });
    const was = g.gov!.taxesReceived, p = resetPreview(g);
    expect(resetCompany(g)).toBeNull();
    expect(g.gov!.taxesReceived).toBe(was + 50_000_00 + p.tax);
    for (const loss of [0, -300_000_00]) {
      const h = newGame(1);
      h.tax.ytdPretax = loss;
      expect(Object.is(resetPreview(h).unbookedTax, 0)).toBe(true);
      expect(resetPreview(h).debts).toBe(0);
    }
  });

  it('never stops a failed company or a wipe: tax it cannot pay is written off', () => {
    const broke = () => { const g = earned(400_000_00), c = g.ledger.cash - 30_000_00; post(g.ledger, { disposal: c, cash: -c }, g.cf, 'operating'); return g; };
    const a = broke(), was = a.gov!.taxesReceived;
    expect(resetPreview(a, 0, {}, true)).toMatchObject({ unbookedTax: 100_000_00, shortfall: 70_000_00, proceeds: 0 });
    windUpPlayer(a);
    expect(a.gov!.taxesReceived - was).toBe(30_000_00);
    assertBalanced(a.ledger);
    advance(a, 2);
    const b = broke(), had = b.gov!.taxesReceived;
    startAgain(b);
    expect(b.gov!.taxesReceived - had).toBeGreaterThanOrEqual(30_000_00);
    assertBalanced(b.ledger);
    advance(b, 2);
  });
});

describe('failing on purpose', () => {
  it('never beats resetting: a failure pays no skill bonus however much the founder grew, and its grant goes back at the next exit', () => {
    const g = newGame(1, rich);
    untaxed(g);
    fillToCap(g);
    advance(g, 24);
    const chosen = resetPreview(g), failed = resetPreview(g, 0, {}, true);
    expect(chosen.growth).toBeGreaterThan(0);
    expect(chosen.points).toBeGreaterThan(0);
    expect(failed.points).toBe(0);
    expect(sum(failed.gained)).toBe(0);
    expect(failed.payout).toBeLessThanOrEqual(chosen.payout);
    const fo = founderOf(g), speed = { ...fo.speed };
    expect(resetCompany(g, { forced: true })).toBeNull();
    expect(fo.speed).toEqual(speed);
    // Whatever the grant put into the new company is owed back before the founder sees any proceeds.
    const grant = fo.run.grant ?? 0;
    expect(resetPreview(g).grantBack).toBe(Math.min(grant, resetPreview(g).founderPart));
  }, 120_000);
});

describe('founder test player', () => {
  it('builds toward the cap with buildings that fit, keeps money for its running costs, and never has to be wound up', () => {
    const g = newGame(1);
    const bot = rideCap(strategies.founder(), false);
    let peak = 0;
    for (let t = 0; t < 72; t++) {
      bot(g);
      for (const f of g.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
      advance(g, 1);
      peak = Math.max(peak, complexity(g).ratio);
      expect(complexity(g).ratio).toBeLessThan(1.1);
    }
    // How soon it reaches the edge depends on what pays; in its first weeks it is well on the way.
    expect(peak).toBeGreaterThanOrEqual(0.6);
    expect(g.facilities.length).toBeGreaterThanOrEqual(2);
    expect(founderOf(g).resets.length).toBe(0);
    expect(g.ledger.overdraft).toBe(0);
    expect(founderNetWorth(g)).toBeGreaterThan(0.75 * K.startingPersonalCash);
  }, 120_000);
});

describe('company reset', () => {
  it('spreads a bonus with diminishing returns, so an even spread earns the most in total', () => {
    const even = spreadOf({ workforce: 1, footprint: 1, vertical: 1 });
    expect(even.workforce).toBeCloseTo(1, 6);
    const one = spreadOf({ footprint: 1 });
    const two = spreadOf({ footprint: 1, workforce: 1 });
    expect(one.footprint).toBeGreaterThan(two.footprint);
    expect(two.footprint).toBeGreaterThan(even.footprint);
    expect(one.workforce).toBeGreaterThan(0);
    expect(sum(even)).toBeGreaterThan(sum(two));
    expect(sum(two)).toBeGreaterThan(sum(one));
  });

  it('taxes the cash a founder walks away with back to a moderate start, allows more for a larger cap, and never taxes twice', () => {
    const free = K.startingPersonalCash, keep = (x: number) => x - exitTax(x);
    expect(exitTax(0)).toBe(0);
    expect(exitTax(free)).toBe(0);
    expect(keep(2_000_000_00)).toBeGreaterThan(850_000_00);
    expect(keep(2_000_000_00)).toBeLessThan(950_000_00);
    expect(keep(5_000_000_00)).toBeGreaterThan(950_000_00);
    expect(keep(5_000_000_00)).toBeLessThan(1_100_000_00);
    expect(keep(20_000_000_00)).toBeGreaterThan(1_200_000_00);
    expect(keep(20_000_000_00)).toBeLessThan(1_400_000_00);
    // A founder whose cap has doubled may keep more, but less than twice as much.
    const even = (v: number) => ({ workforce: v, footprint: v, vertical: v });
    expect(restartAllowance(even(K.skillStart))).toBe(free);
    const veteran = restartAllowance(even(2 * K.skillStart));
    expect(veteran).toBeGreaterThan(1.5 * free);
    expect(veteran).toBeLessThan(2 * free);
    expect(exitTax(veteran, veteran)).toBe(0);
    // Cash that passed an exit is not taxed at the next one; what was added since is.
    const kept = keep(5_000_000_00);
    expect(exitTax(kept, free, kept)).toBe(0);
    expect(exitTax(kept + 1_000_000_00, free, kept)).toBe(1_000_000_00);
    expect(exitTax(kept / 2, free, kept)).toBe(0);
  });

  it('takes the tax from a founder\'s own cash too, so money taken out earlier does not escape it', () => {
    const g = newGame(1, { personalCash: 5_000_000_00, injection: 600_000_00 });
    const p = resetPreview(g), own = g.personal.cash;
    expect(p.proceeds).toBe(600_000_00);
    expect(p.tax).toBe(exitTax(own + p.proceeds, restartAllowance(founderOf(g).skills)));
    expect(p.payout).toBe(p.proceeds - p.tax);
    expect(resetCompany(g, { injection: 0 })).toBeNull();
    expect(g.personal.cash).toBe(own + p.payout);
    expect(g.personal.cash).toBeLessThan(1_100_000_00);
    // Resetting again at once costs nothing more.
    expect(resetPreview(g).tax).toBe(0);
    // Giving cash up instead of paying it in tax is free above the allowance, and still lifts the bonus.
    const h = newGame(2, { personalCash: 100_000_00, injection: 50_000_00 });
    expect(resetPreview(h).tax).toBe(0);
  });

  it('pays almost nothing to a company run far from its cap, and still lets it reset', () => {
    const g = newGame(1, rich);
    untaxed(g);
    build(g, 'F18');
    advance(g, 24);
    const p = resetPreview(g, 0.5);
    expect(p.growth).toBeGreaterThan(0);
    expect(p.eligible).toBe(true);
    expect(p.points).toBeLessThan(0.005);
    expect(resetCompany(g)).toBeNull();
    expect(founderOf(g).speed.workforce).toBeLessThan(1.005);
    expect(g.facilities.length).toBe(0);
  }, 60_000);

  it('winds the company up with balanced books, keeps the skills, and pays the bonus on relative growth', () => {
    const g = newGame(1, rich);
    untaxed(g);
    for (let i = 0; i < 60; i++) { fillToCap(g); advance(g, 1); }
    payDividend(g, 1_000_00);
    const fo = founderOf(g);
    const skills = { ...fo.skills }, expertise = { ...fo.expertise };
    const cashBefore = g.personal.cash;
    const growth = baseCap(fo.skills) / K.cuCap - 1;
    const plain = resetPreview(g), giving = resetPreview(g, 1), p = resetPreview(g, 0.25, { footprint: 2, workforce: 1, vertical: 1 });
    expect(plain.eligible).toBe(true);
    expect(plain.growth).toBeCloseTo(growth, 9);
    expect(plain.points).toBeCloseTo(K.resetConversion * growth, 9);
    // Giving up cash lifts the bonus by at most the top-up, with the first dollars counting most.
    expect(giving.points / plain.points).toBeCloseTo(1 + K.resetCashTopUp, 9);
    expect(p.points / plain.points).toBeCloseTo(1 + K.resetCashTopUp * 0.5, 9);
    expect(giving.payout).toBe(0);
    expect(p.proceeds).toBe(p.assets + p.stock + p.cash - p.debts);
    expect(p.payout).toBe(p.proceeds - p.given - p.tax);
    // This founder's own cash is left out of the tax here; the tax has its own tests.
    expect(p.tax).toBe(0);

    expect(resetCompany(g, { give: 0.25, weights: { footprint: 2, workforce: 1, vertical: 1 }, injection: 100_000_000_00 })).toBeNull();
    assertBalanced(g.ledger);
    for (const a of ACCOUNTS) expect(g.ledger[a]).toBe(a === 'cash' ? 100_000_000_00 : a === 'paidIn' ? -100_000_000_00 : 0);
    expect(g.personal.cash).toBe(cashBefore + p.payout - 100_000_000_00);
    expect(g.facilities.length).toBe(0);
    expect(Object.keys(g.inv).length).toBe(0);
    expect(fo.skills).toEqual(skills);
    expect(fo.expertise).toEqual(expertise);
    expect(fo.speed.footprint).toBeCloseTo(1 + p.gained.footprint, 9);
    expect(fo.speed.footprint).toBeGreaterThan(fo.speed.workforce);
    expect(fo.speed.workforce).toBeGreaterThan(1);
    expect(fo.resets.length).toBe(1);
    expect(fo.run.weeksAtCap).toBe(0);
    expect(fo.run.startSkills).toEqual(skills);

    // The next company runs in the same realm, and the next bonus is measured from the level this run starts at.
    fillToCap(g);
    advance(g, 24);
    for (const c of [g, ...g.rivals!]) assertBalanced(c.ledger);
    const next = resetPreview(g);
    expect(next.growth).toBeCloseTo(baseCap(fo.skills) / baseCap(skills) - 1, 9);
    expect(g.ledger.cash).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it('writes off what a failed company cannot repay and sends the founder nothing', () => {
    const g = newGame(1, { personalCash: 400_000_00, injection: 350_000_00 });
    build(g, 'F18');
    // Debt far beyond what the assets fetch.
    g.ledger.revolver -= 5_000_000_00; g.ledger.cash += 5_000_000_00; g.cf.financing += 5_000_000_00;
    g.ledger.cash -= 5_200_000_00; g.ledger.sga += 5_200_000_00; g.cf.operating -= 5_200_000_00;
    const before = g.personal.cash;
    const p = resetPreview(g);
    expect(p.shortfall).toBeGreaterThan(0);
    expect(p.payout).toBe(0);
    expect(resetCompany(g, { injection: 0 })).toBeNull();
    assertBalanced(g.ledger);
    expect(g.personal.cash).toBe(before);
    expect(g.ledger.revolver).toBe(0);
  });

  it('keeps the taper as a setting that is off by default', () => {
    expect(K.resetTaper).toBe(0);
    const g = newGame(1, rich);
    fillToCap(g);
    advance(g, 12);
    const first = resetPreview(g).points;
    founderOf(g).resets.push({ tick: 0, growth: 0, eligible: true, points: 0, gained: { workforce: 0, footprint: 0, vertical: 0 }, payout: 0, given: 0, tax: 0 });
    expect(resetPreview(g).points).toBeCloseTo(first, 12);
    const tune = K as { resetTaper: number };
    tune.resetTaper = 0.5;
    try { expect(resetPreview(g).points).toBeCloseTo(first / 1.5, 12); } finally { tune.resetTaper = 0; }
  }, 60_000);
});
