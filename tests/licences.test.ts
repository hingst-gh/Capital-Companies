/** Licences: a maker uses a lab company's research on a product for a royalty on each unit it makes. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { buyersInLine } from '../src/engine/tick.ts';
import * as E from '../src/engine/index.ts';
import { mostRoyalty } from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { byName, packed } from './freezeWorld.ts';

const GOOD: ProductId = 'M17', STORE: ProductId = 'C5', LAB: ProductId = 'T14', REF = RECIPES[GOOD].referenceUnitPriceCents, W = E.researchWeightOf(GOOD);
const ok = (r: unknown): void => { if (typeof r === 'string') throw new Error(r); };
const siteOf = (c: GameState, id: ProductId) => c.facilities.find((f) => f.recipe === id)!;
/** Hands out levels as they are, with the bar set afterwards. */
function give(s: GameState, id: ProductId, levels: Record<string, number>): void {
  for (const [name, level] of Object.entries(levels)) { const c = byName(s, name); c.research = { ...c.research, [id]: level }; }
  E.resettleResearch(E.worldOf(s));
}
/** An offer in force and a maker's limits, as if they had been set a week ago. */
const offer = (s: GameState, name: string, royalty: number, id: ProductId = GOOD): void => { E.policyOf(byName(s, name), id).royalty = royalty; };
const limits = (s: GameState, name: string, maxRoyalty: number | null, minQuality: number | null = null, id: ProductId = GOOD): void => ok(E.setLicenceLimits(byName(s, name), id, { maxRoyalty, minQuality }));
/** How much a company's lab can cover this week, in cents. */
const cover = (s: GameState, name: string, cents: number): void => { const c = byName(s, name), f = siteOf(c, LAB); f.lastUtil = ((cents + 0.5) / K.research.coverPerLab) * (tunedRecipes()[LAB].capacityMilli / E.capacityOf(f, s.tick + 1)); expect(E.coverageOf(c, GOOD)).toBe(cents); };
const week = (s: GameState, name: string, id: ProductId = GOOD) => byName(s, name).licences?.[id];
const earned = (s: GameState, name: string, id: ProductId = GOOD) => byName(s, name).royalties?.[id];
const used = (s: GameState, name: string, id: ProductId = GOOD) => (week(s, name, id)?.used ?? []).map((u) => [E.nameOf(E.companyById(s, u.from)!), u.units, u.quality]);
const cents = (units: number, price: number): number => Math.round((units * price) / 1000);
const tick = (s: GameState): void => { E.advanceTick(s); E.assertSound(s); };
/** All licences paid in the last week, and all received: the same, company by company. */
function conserved(s: GameState): number {
  const people = E.humansOf(s), out = people.flatMap((c) => Object.values(c.licences ?? {}).filter((w) => w.tick === s.tick).flatMap((w) => w.used));
  for (const c of people) {
    const got = Object.values(c.royalties ?? {}).filter((r) => r.week?.tick === s.tick), from = out.filter((u) => u.from === E.keyOf(c));
    expect(got.reduce((a, r) => a + r.week!.income, 0)).toBe(from.reduce((a, u) => a + u.paid, 0));
    expect(got.reduce((a, r) => a + r.week!.units, 0)).toBe(from.reduce((a, u) => a + u.units, 0));
    for (const r of got) expect(r.week!.used).toBeLessThanOrEqual(r.week!.cover);
  }
  return out.reduce((a, u) => a + u.paid, 0);
}

/** Ann and Ben have a lab on the good, and Ann a store. Cat, Dan and Eve make the good. All among computer-run companies. */
let PLAYED: GameState;
beforeAll(() => {
  const s = E.newGame(4, { personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 1000 });
  s.name = 'Ann';
  for (const name of ['Ben', 'Cat', 'Dan', 'Eve']) { ok(E.joinWorld(s, { name })); E.post(byName(s, name).ledger, { cash: 60_000_000_00, paidIn: -60_000_000_00 }, byName(s, name).cf, 'financing'); }
  for (const [name, ids] of Object.entries({ Ann: [LAB, STORE], Ben: [LAB], Cat: [GOOD, STORE], Dan: [GOOD], Eve: [GOOD] }) as [string, ProductId[]][]) for (const id of ids) {
    const c = byName(s, name); ok(E.build(c, id, 0)); const f = siteOf(c, id); ok(E.setMachineWant(c, f.id, Math.min(E.machineRoom(f), Math.round(E.normalMachines(id, 1)))));
    if (id === LAB) ok(E.setResearch(c, f.id, GOOD));
    if (id === GOOD) E.policyOf(c, GOOD).stockWeeks = 1e9;
  }
  E.advance(s, 24);
  give(s, GOOD, { Ann: 1, Ben: 0.6 });
  PLAYED = s;
}, 180_000);
const world = (): GameState => E.cloneWorld(PLAYED);

describe('which licences a maker uses', () => {
  it('the best research first, whatever the royalty, then the lower royalty, then the company that came first', () => {
    const s = world(); offer(s, 'Ann', 90); offer(s, 'Ben', 10); limits(s, 'Cat', 100); tick(s);
    expect(used(s, 'Cat')).toEqual([['Ann', week(s, 'Cat')!.made, 100]]);
    const t = world(); give(t, GOOD, { Ben: 1 }); offer(t, 'Ann', 90); offer(t, 'Ben', 10); limits(t, 'Cat', 100); tick(t);
    expect(used(t, 'Cat')).toEqual([['Ben', week(t, 'Cat')!.made, 100]]);
    const u = world(); give(u, GOOD, { Ben: 1 }); offer(u, 'Ann', 10); offer(u, 'Ben', 10); limits(u, 'Cat', 100); tick(u);
    const first = E.keyOf(byName(u, 'Ann')) < E.keyOf(byName(u, 'Ben')) ? 'Ann' : 'Ben';
    expect(used(u, 'Cat')).toEqual([[first, week(u, 'Cat')!.made, 100]]);
  });
  it('several in a week when one does not cover it all, and its own research for the rest, and the quality is the average of them', () => {
    const s = world(), plain = world(); give(s, GOOD, { Cat: 0.1 }); give(plain, GOOD, { Cat: 0.1 });
    offer(s, 'Ann', 50); offer(s, 'Ben', 30); limits(s, 'Cat', 100);
    cover(s, 'Ann', 2 * REF); cover(s, 'Ben', 3 * REF); cover(plain, 'Ann', 2 * REF); cover(plain, 'Ben', 3 * REF);
    const q = E.withResearch(byName(s, 'Cat'), GOOD, 0); tick(s); tick(plain);
    const w = week(s, 'Cat')!, mean = (2000 * 100 + 3000 * 60 + (w.made - 5000) * 10) / w.made;
    expect(used(s, 'Cat')).toEqual([['Ann', 2000, 100], ['Ben', 3000, 60]]);
    expect(w.made).toBeGreaterThan(5000);
    expect([w.quality, w.used.map((u) => u.paid)]).toEqual([expect.closeTo(mean, 9), [2 * 50, 3 * 30]]);
    expect(siteOf(byName(s, 'Cat'), GOOD).lastQuality - siteOf(byName(plain, 'Cat'), GOOD).lastQuality).toBeCloseTo(W * (mean - 10), 9);
    expect(q).toBeCloseTo(W * 10, 9);
    expect([earned(s, 'Ann')!.week, earned(s, 'Ben')!.week]).toMatchObject([{ cover: 2 * REF, used: 2 * REF }, { cover: 3 * REF, used: 3 * REF }]);
    conserved(s);
  });
  it('none over its highest royalty, under its lowest quality, no better than its own, or with no highest royalty set', () => {
    const run = (set: (s: GameState) => void): unknown => { const s = world(); offer(s, 'Ann', 50); offer(s, 'Ben', 30); set(s); tick(s); return used(s, 'Cat').map((x) => x[0]); };
    expect(run((s) => limits(s, 'Cat', 49))).toEqual(['Ben']);
    expect(run((s) => limits(s, 'Cat', 29))).toEqual([]);
    expect(run((s) => limits(s, 'Cat', 30))).toEqual(['Ben']);
    expect(run((s) => limits(s, 'Cat', 40, 60))).toEqual(['Ben']);
    expect(run((s) => limits(s, 'Cat', 40, 61))).toEqual([]);
    expect(run((s) => limits(s, 'Cat', null, 10))).toEqual([]);
    expect(run((s) => { limits(s, 'Cat', 40); give(s, GOOD, { Cat: 0.6 }); })).toEqual([]);
    expect(run((s) => { limits(s, 'Cat', 40); give(s, GOOD, { Cat: 0.59 }); })).toEqual(['Ben']);
    expect(run((s) => { limits(s, 'Cat', 60); give(s, GOOD, { Cat: 1 }); })).toEqual([]);
  });
  it('says why none was used, and keeps the last week with one and all there ever was', () => {
    const why = (set: (s: GameState) => void): unknown => { const s = world(); set(s); return E.whyNoLicence(byName(s, 'Cat'), GOOD); };
    expect(why(() => {})).toBe('noLimit');
    expect(why((s) => limits(s, 'Cat', 40))).toBe('noOffer');
    expect(why((s) => { offer(s, 'Ann', 50); limits(s, 'Cat', 40); })).toBe('tooDear');
    expect(why((s) => { offer(s, 'Ben', 30); limits(s, 'Cat', 40, 61); })).toBe('tooLow');
    expect(why((s) => { offer(s, 'Ben', 30); limits(s, 'Cat', 40); give(s, GOOD, { Cat: 0.6 }); })).toBe('noBetter');
    expect(why((s) => { offer(s, 'Ann', 30); limits(s, 'Cat', 40); })).toBe('ready');
    expect(why((s) => { offer(s, 'Ann', 30); limits(s, 'Cat', 40); siteOf(byName(s, 'Cat'), GOOD).lastUtil = 0; })).toBe('notMade');
    const s = world(), cat = byName(s, 'Cat'), ann = byName(s, 'Ann');
    expect(E.whyNoTaker(ann, GOOD)).toBe('notOffered');
    offer(s, 'Ann', 90); limits(s, 'Cat', 100); tick(s); const a = week(s, 'Cat')!.used[0]; tick(s); const b = week(s, 'Cat')!.used[0], last = s.tick;
    expect([E.whyNoLicence(cat, GOOD), E.whyNoTaker(ann, GOOD)]).toEqual([null, null]);
    limits(s, 'Cat', 10); tick(s);
    expect([E.whyNoLicence(cat, GOOD), E.whyNoTaker(ann, GOOD)]).toEqual(['tooDear', 'notTaken']);
    expect(cat.licensedIn).toEqual({ [GOOD]: { units: a.units + b.units, paid: a.paid + b.paid, last: { tick: last, units: b.units, paid: b.paid } } });
    siteOf(ann, LAB).lastUtil = 0; expect([E.whyNoLicence(cat, GOOD), E.whyNoTaker(ann, GOOD)]).toEqual(['ended', 'noWork']);
  });
  it('makers take their turns in the week\'s order, which changes, and the last may find it used up', () => {
    const first = new Set<string>();
    for (let n = 0; n < 8; n++) {
      const s = world(); for (let i = 0; i < n; i++) s.tick++; // only the number of the week differs
      for (const c of E.humansOf(s)) c.tick = s.tick;
      offer(s, 'Ann', 50); for (const m of ['Cat', 'Dan', 'Eve']) limits(s, m, 100);
      cover(s, 'Ann', 2 * REF);
      const line = buyersInLine(E.humansOf(s).map((c) => ({ c })) as never, s.tick + 1, 'inputs').map((r) => E.nameOf(r.c)).filter((x) => 'Cat Dan Eve'.includes(x));
      E.advanceTick(s);
      expect(used(s, line[0])).toEqual([['Ann', 2000, 100]]);
      expect([used(s, line[1]), used(s, line[2])]).toEqual([[], []]);
      first.add(line[0]);
    }
    expect(first.size).toBeGreaterThan(1);
  });
  it('nobody licenses from itself, and a computer-run company neither offers nor takes', () => {
    const s = world(), bot = E.computersOf(s).find((c) => c.facilities.some((f) => f.recipe === GOOD))!;
    offer(s, 'Ann', 50); ok(E.build(s, GOOD, 0)); siteOf(s, GOOD).buildTicksLeft = 0;
    limits(s, 'Ann', 100); E.policyOf(bot, GOOD).maxRoyalty = 100; E.policyOf(bot, GOOD).royalty = 1;
    tick(s);
    expect([used(s, 'Ann'), bot.licences, bot.royalties]).toEqual([[], undefined, undefined]);
    expect(E.setRoyalty(bot, GOOD, 5)).toBe('Only a player can license research');
    expect(E.setLicenceLimits(bot, GOOD, { maxRoyalty: 5 })).toBe('Only a player can use a license');
    expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toEqual([{ company: E.keyOf(s), quality: 100, royalty: 50 }]);
  });
  it('a store licenses research on its format for what it sells', () => {
    const s = world(), plain = world();
    for (const x of [s, plain]) { give(x, STORE, { Ben: 1 }); const f = siteOf(byName(x, 'Ben'), LAB); f.researching = STORE; }
    offer(s, 'Ben', 5, STORE); limits(s, 'Ann', 5, null, STORE); tick(s); tick(plain);
    const w = week(s, 'Ann', STORE)!, a = siteOf(s, STORE), b = siteOf(plain, STORE);
    expect([w.made > 0, w.made, w.used[0].paid]).toEqual([true, s.flows[STORE]!.produced, cents(w.made, 5)]);
    expect(a.lastQuality - b.lastQuality).toBeCloseTo(E.researchWeightOf(STORE) * 100, 6);
    expect(a.pnl!.materials - b.pnl!.materials).toBe(w.used[0].paid);
    expect(conserved(s)).toBe(w.used[0].paid);
  });
});

describe('the money', () => {
  it('leaves the maker as a cost of goods and reaches the lab company as revenue, to the cent, and both pay tax on what is left', () => {
    const s = world(), free = world(); for (const x of [s, free]) x.tax.ytdPretax = 50_000_000_00; // a profit to tax
    offer(s, 'Ann', 37_000); limits(s, 'Cat', 37_000); tick(s); tick(free);
    const paid = week(s, 'Cat')!.used[0].paid, cat = byName(s, 'Cat'), was = byName(free, 'Cat');
    expect(paid).toBe(cents(week(s, 'Cat')!.made, 37_000)); expect(paid).toBeGreaterThan(0);
    expect(conserved(s)).toBe(paid);
    expect(siteOf(cat, GOOD).pnl!.materials - siteOf(was, GOOD).pnl!.materials).toBe(paid);
    expect(siteOf(s, LAB).pnl!.output - siteOf(free, LAB).pnl!.output).toBe(paid);
    expect(earned(s, 'Ann')).toEqual({ units: week(s, 'Cat')!.made, income: paid, week: { tick: s.tick, cover: expect.any(Number), used: cents(week(s, 'Cat')!.made, REF), units: week(s, 'Cat')!.made, income: paid } });
    // Better goods sell for more, so the revenue of the week is not compared, only what the licence itself moves: with no offer in force nothing does.
    const a = s.ledger, b = free.ledger;
    // Ann's own store may sell a little less in the same week, as Cat's better goods draw some of its shoppers. All the rest of the difference is the royalty.
    const own = (x: GameState): number => Object.values(x.flows).reduce((n, f) => n + (f?.revenue ?? 0), 0);
    expect(-(a.revenue - b.revenue) - (own(s) - own(free))).toBe(paid);
    expect(Math.abs(a.incomeTax - b.incomeTax - K.corpTaxRate * (E.pretaxIncome(a) - E.pretaxIncome(b)))).toBeLessThanOrEqual(1);
    expect(a.incomeTax).toBeGreaterThan(b.incomeTax);
  });
  it('covers only the units that are paid for', () => {
    const s = world(), cat = byName(s, 'Cat'), royalty = 100_000;
    offer(s, 'Ann', royalty); limits(s, 'Cat', royalty); ok(E.setAutoCredit(cat, 0));
    const t = E.cloneWorld(s); tick(t); const full = week(t, 'Cat')!.used[0];
    // All cash but a little goes out of the company before the week. What its other purchases leave is all a licence can use.
    const left = E.cloneWorld(s), poor = byName(left, 'Cat'), keep = 3_000_00;
    E.post(poor.ledger, { cash: keep - poor.ledger.cash, paidIn: poor.ledger.cash - keep }, poor.cf, 'financing');
    tick(left);
    const some = week(left, 'Cat')?.used[0];
    expect(some?.units ?? 0).toBeLessThan(full.units);
    expect(some?.paid ?? 0).toBeLessThanOrEqual(keep);
    expect(poor.exceptions.some((x) => /^Licenses on .* cut/.test(x.text))).toBe(true);
    expect(poor.creditWeek!.short).toBeGreaterThan(0);
    expect(poor.creditWeek!.auto).toBe(0); // not a cent of it on credit
    if (some) { expect(some.paid).toBe(cents(some.units, royalty)); expect(week(left, 'Cat')!.quality).toBeCloseTo((some.units * 100) / week(left, 'Cat')!.made, 9); }
    conserved(left);
  });
  it('uses the credit line only as far as the player allows', () => {
    const at = (limit: number): { paid: number; auto: number } => {
      const s = world(), cat = byName(s, 'Cat'); offer(s, 'Ann', REF); limits(s, 'Cat', REF); ok(E.setAutoCredit(cat, limit));
      E.post(cat.ledger, { cash: -cat.ledger.cash, paidIn: cat.ledger.cash }, cat.cf, 'financing'); tick(s); conserved(s);
      return { paid: week(s, 'Cat')?.used.reduce((a, u) => a + u.paid, 0) ?? 0, auto: cat.creditWeek!.auto };
    };
    const none = at(0), some = at(20_000_00), more = at(60_000_00);
    expect([none.paid, none.auto]).toEqual([0, 0]);
    expect(some.auto).toBeLessThanOrEqual(20_000_00); expect(some.paid).toBeGreaterThan(0);
    expect(more.paid).toBeGreaterThan(some.paid); expect(more.auto).toBeLessThanOrEqual(60_000_00);
  });
  it('changes nobody\'s level, nor the bar, nor what a lab earns in research', () => {
    const s = world(), plain = world(); offer(s, 'Ann', 50); offer(s, 'Ben', 30); for (const m of ['Cat', 'Dan', 'Eve']) limits(s, m, 100);
    for (let i = 0; i < 3; i++) { tick(s); tick(plain); }
    expect(used(s, 'Cat').length).toBeGreaterThan(0);
    for (const c of E.humansOf(s)) expect([c.research, c.researchLog]).toEqual([byName(plain, E.nameOf(c)).research, byName(plain, E.nameOf(c)).researchLog]);
  });
});

describe('the goods', () => {
  it('carry the points that went into their quality, and age by them like any other', () => {
    const s = world(), cat = byName(s, 'Cat'); delete cat.inv[GOOD]; delete cat.wip?.[GOOD]; delete cat.invAt?.[GOOD];
    const old = PLAYED.rivals!.find((c) => E.nameOf(c) === 'Cat')!; const cost = (old.inv[GOOD]?.cost ?? 0) + (old.wip?.[GOOD]?.cost ?? 0);
    E.post(cat.ledger, { inventory: -cost, paidIn: cost });
    offer(s, 'Ben', 30); limits(s, 'Cat', 30); E.policyOf(cat, GOOD).sell = false;
    const bar = s.research![GOOD]!; expect(bar).toBe(1);
    tick(s);
    const held = () => cat.inv[GOOD] ?? cat.wip![GOOD]!, before = { ...held() }; // made at 60, and the bar has moved on once since
    expect(before.rp!).toBeLessThan(60); expect(before.rp!).toBeGreaterThan(59);
    expect(siteOf(cat, GOOD).lastQuality - before.quality).toBeCloseTo(W * (60 - before.rp!), 9);
    E.settleResearch(E.worldOf(s), GOOD, new Map([[byName(s, 'Ann'), 0.25]]));
    expect(held().rp!).toBeCloseTo(before.rp! / 1.25, 9);
    expect(held().quality).toBeCloseTo(before.quality - W * (before.rp! - before.rp! / 1.25), 9);
  });
  it('made ahead of the week pay nothing until the week is run, and taking them back leaves everything as it was', () => {
    const s = world(); offer(s, 'Ann', 50); for (const m of ['Cat', 'Dan']) limits(s, m, 100); tick(s);
    const cat = byName(s, 'Cat'), money = (): string => JSON.stringify(E.humansOf(s).map((c) => [c.ledger, c.licences, c.royalties, c.inv, c.wip, c.invAt])), before = money(), plain = E.cloneWorld(s);
    const books = JSON.stringify(E.humansOf(s).map((c) => [c.licences, c.royalties]));
    E.startProduction(cat);
    expect(cat.ahead?.length ?? 0).toBeGreaterThan(0);
    expect([s.ledger.cash, JSON.stringify(E.humansOf(s).map((c) => [c.licences, c.royalties]))]).toEqual([plain.ledger.cash, books]);
    const batch = E.cloneWorld(s); E.takeBackBatches(cat); expect(money()).toBe(before);
    tick(batch); tick(plain);
    expect(week(batch, 'Cat')!.used[0].paid).toBe(cents(week(batch, 'Cat')!.made, 50));
    expect([week(batch, 'Cat'), earned(batch, 'Ann')]).toEqual([week(plain, 'Cat'), earned(plain, 'Ann')]);
    expect(byName(batch, 'Cat').inv[GOOD]).toEqual(byName(plain, 'Cat').inv[GOOD]);
  });
  it('that are still in work at the end of a week are not paid for twice', () => {
    const s = world(), cat = byName(s, 'Cat'), f = siteOf(cat, GOOD); offer(s, 'Ann', 50); limits(s, 'Cat', 100);
    let paid = 0, made = 0;
    for (let i = 0; i < 6; i++) { tick(s); const w = week(s, 'Cat')!; paid += w.used.reduce((a, u) => a + u.paid, 0); made += w.made; expect(w.made).toBeLessThanOrEqual(E.capacityOf(f, s.tick)); }
    expect(paid).toBeGreaterThanOrEqual(cents(made, 50) - 6); expect(paid).toBeLessThanOrEqual(cents(made, 50) + 6);
    expect(earned(s, 'Ann')).toMatchObject({ units: made, income: paid });
  });
  it('with carried work: the royalty is for this week\'s part alone, and the carried part keeps its own points', () => {
    const s = world(), cat = byName(s, 'Cat'), T: ProductId = 'T13'; ok(E.build(cat, T, 0)); const f = siteOf(cat, T); f.buildTicksLeft = 0; f.machineWant = Math.round(E.normalMachines(T, 1));
    give(s, T, { Ann: 1 }); siteOf(s, LAB).researching = T; E.advance(s, 2);
    // Nobody pays this much, so what it makes is carried over.
    ok(E.setAskPrice(cat, T, 9_999_999_00)); E.advance(s, 2);
    const w = cat.wip![T]!; expect(w.qty).toBeGreaterThan(0);
    w.qty = Math.floor(w.qty / 2); cat.wip = { ...cat.wip, [T]: { ...w, rp: 40 } };
    offer(s, 'Ann', 50, T); limits(s, 'Cat', 100, null, T); tick(s);
    const now = cat.wip![T]!, cap = now.qty, fresh = cap - Math.min(w.qty, cap), got = week(s, 'Cat', T);
    expect(fresh).toBeGreaterThan(0); expect(got!.made).toBe(fresh);
    expect(got!.used.reduce((a, u) => a + u.paid, 0)).toBe(cents(fresh, 50));
    expect(now.rp!).toBeCloseTo((40 * Math.min(w.qty, cap) + 100 * fresh) / cap, 0);
  });
});

describe('setting them', () => {
  it('a royalty waits for the next week, and so does its end', () => {
    const s = world(), ann = E.policyOf(s, GOOD); limits(s, 'Cat', 100);
    ok(E.setRoyalty(s, GOOD, 50)); expect([ann.royalty, ann.pendingRoyalty, E.licenceOffers(byName(s, 'Cat'), GOOD)]).toEqual([undefined, 50, []]);
    tick(s); expect([ann.royalty, ann.pendingRoyalty, used(s, 'Cat').length]).toEqual([50, undefined, 1]);
    ok(E.setRoyalty(s, GOOD, 200)); expect([ann.royalty, E.licenceOffers(byName(s, 'Cat'), GOOD)]).toEqual([50, [{ company: E.keyOf(s), quality: 100, royalty: 50 }]]);
    tick(s); expect([ann.royalty, used(s, 'Cat')]).toEqual([200, []]);
    ok(E.setRoyalty(s, GOOD, null)); expect(ann.royalty).toBe(200);
    tick(s); expect(ann).not.toHaveProperty('royalty'); expect(ann).not.toHaveProperty('pendingRoyalty');
  });
  it('refuse what makes no sense', () => {
    const s = world(), cat = byName(s, 'Cat'), before = packed(s);
    for (const bad of [0, -5, NaN, 1e12, '5', {}, undefined] as never[]) expect(E.setRoyalty(s, GOOD, bad)).toEqual(expect.any(String));
    expect(E.setRoyalty(s, GOOD, mostRoyalty(GOOD) + 1)).toMatch(/at most/);
    for (const id of [LAB, 'E3', 'X9', 3] as never[]) { expect(E.setRoyalty(s, id, 5)).toEqual(expect.any(String)); expect(E.setLicenceLimits(s, id, { maxRoyalty: 5 })).toEqual(expect.any(String)); }
    expect(E.setRoyalty(s, 'F18', 5)).toMatch(/lab that worked on/); expect(E.setRoyalty(cat, GOOD, 5)).toMatch(/lab that worked on/);
    expect(E.setLicenceLimits(byName(s, 'Ben'), GOOD, { maxRoyalty: 5 })).toMatch(/no building that makes/);
    for (const bad of [{ maxRoyalty: 0 }, { maxRoyalty: -1 }, { maxRoyalty: mostRoyalty(GOOD) + 1 }, { minQuality: -1 }, { minQuality: 101 }, { minQuality: NaN }, null, 'x'] as never[]) expect(E.setLicenceLimits(cat, GOOD, bad), JSON.stringify(bad)).toEqual(expect.any(String));
    expect(packed(s)).toBe(before);
    ok(E.setRoyalty(s, GOOD, mostRoyalty(GOOD))); ok(E.setLicenceLimits(cat, GOOD, { maxRoyalty: 5, minQuality: 40 }));
    ok(E.setLicenceLimits(cat, GOOD, { minQuality: null })); expect([cat.policy[GOOD]!.maxRoyalty, 'minResearch' in cat.policy[GOOD]!]).toEqual([5, false]);
    ok(E.setLicenceLimits(cat, GOOD, { maxRoyalty: null })); expect(cat.policy[GOOD]).not.toHaveProperty('maxRoyalty');
  });
  it('a lab that turns to another product leaves last week\'s work with the first, and one that turns back takes it up again', () => {
    const s = world(), f = siteOf(s, LAB), full = E.coverageOf(s, GOOD); expect(full).toBeGreaterThan(0);
    ok(E.setResearch(s, f.id, 'F18')); expect([E.coverageOf(s, GOOD), E.coverageOf(s, 'F18')]).toEqual([0, 0]);
    ok(E.setResearch(s, f.id, GOOD)); expect([E.coverageOf(s, GOOD), 'workedOn' in f]).toEqual([full, false]);
    ok(E.setResearch(s, f.id, 'F18')); tick(s); expect([E.coverageOf(s, 'F18') > 0, E.coverageOf(s, GOOD), 'workedOn' in f]).toEqual([true, 0, false]);
  });
  it('counts a lab by its size and its work, and two together', () => {
    const s = world(), f = siteOf(s, LAB); f.lastUtil = 1; const one = E.coverageOf(s, GOOD);
    expect(one).toBe(Math.floor((E.capacityOf(f, s.tick + 1) / tunedRecipes()[LAB].capacityMilli) * K.research.coverPerLab));
    f.lastUtil = 0.5; expect(E.coverageOf(s, GOOD)).toBeCloseTo(one / 2, -1); f.lastUtil = 1;
    ok(E.build(s, LAB, 0)); const g = s.facilities.at(-1)!; g.researching = GOOD; expect(E.coverageOf(s, GOOD)).toBe(one); // under construction
    Object.assign(g, { buildTicksLeft: 0, machines: structuredClone(f.machines), laborFill: f.laborFill, laborValue: f.laborValue, condition: f.condition, lastUtil: 1 });
    expect(E.coverageOf(s, GOOD)).toBeGreaterThan(one); f.paused = true; expect(E.coverageOf(s, GOOD)).toBeLessThanOrEqual(one);
  });
});

describe('when an offer ends', () => {
  const told = (c: GameState): string[] => c.exceptions.map((x) => x.text).filter((x) => /^Our license on/.test(x));
  it('without a lab that worked on it, and its owner is told once', () => {
    for (const stop of [(s: GameState) => ok(E.configure(s, siteOf(s, LAB).id, { paused: true })), (s: GameState) => ok(E.setResearch(s, siteOf(s, LAB).id, null)), (s: GameState) => ok(E.divest(s, siteOf(s, LAB).id, 1))]) {
      const s = world(); offer(s, 'Ann', 50); limits(s, 'Cat', 100); tick(s); expect(told(s)).toEqual([]);
      stop(s); expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toEqual([]); tick(s);
      expect([used(s, 'Cat'), s.policy[GOOD]!.royalty, told(s).length]).toEqual([[], undefined, 1]);
      tick(s); expect(told(s)).toEqual([]);
    }
  });
  it('is withdrawn while its company is frozen and is back with it, and a frozen maker keeps its limits', () => {
    const s = world(); offer(s, 'Ben', 30); for (const m of ['Cat', 'Dan']) limits(s, m, 100, 20); tick(s); expect(used(s, 'Cat').length).toBe(1);
    ok(E.freezeCompany(s, E.keyOf(byName(s, 'Ben')))); ok(E.freezeCompany(s, E.keyOf(byName(s, 'Dan'))));
    expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toEqual([]);
    const kept = structuredClone(byName(s, 'Dan').licences), got = structuredClone(earned(s, 'Ben')!);
    tick(s); tick(s);
    expect([used(s, 'Cat'), byName(s, 'Dan').licences, byName(s, 'Dan').policy[GOOD], earned(s, 'Ben')]).toMatchObject([[], kept!, { maxRoyalty: 100, minResearch: 20 }, got]);
    ok(E.wakeCompany(s, E.keyOf(byName(s, 'Ben')))); ok(E.wakeCompany(s, E.keyOf(byName(s, 'Dan'))));
    expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toHaveLength(1);
    tick(s); expect([used(s, 'Cat').length, used(s, 'Dan').length]).toEqual([1, 1]);
  });
  it('with its company: a reset, a wipe and a failure', () => {
    for (const end of [(c: GameState) => E.resetCompany(c), (c: GameState) => { E.startAgain(c); return null; }, (c: GameState) => { E.windUpPlayer(c); return null; }]) {
      const s = world(), ben = byName(s, 'Ben'), id = E.keyOf(ben); offer(s, 'Ben', 30); limits(s, 'Cat', 100); tick(s); ok(E.setRoyalty(ben, GOOD, 40));
      const res = end(ben); if (typeof res === 'string') throw new Error(res);
      for (const c of E.humansOf(s).filter((x) => E.keyOf(x) === id || x === ben)) expect([c.policy[GOOD]?.royalty, c.policy[GOOD]?.pendingRoyalty, c.royalties, c.licences]).toEqual([undefined, undefined, undefined, undefined]);
      expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toEqual([]);
      tick(s); expect(used(s, 'Cat')).toEqual([]);
    }
  });
});

describe('looking ahead', () => {
  it('an estimate goes by the research used last week and counts its royalty', () => {
    const s = world(), plain = world(); offer(s, 'Ann', 50); limits(s, 'Cat', 100); tick(s); tick(plain);
    const a = E.estimate(byName(s, 'Cat'), GOOD, 1, 100, false), b = E.estimate(byName(plain, 'Cat'), GOOD, 1, 100, false), before = packed(s);
    expect(a.quality - b.quality).toBeCloseTo(W * 100, 1);
    const same = E.cloneWorld(s); limits(same, 'Cat', null); const own = E.estimate(byName(same, 'Cat'), GOOD, 1, 100, false);
    expect(own.quality).toBeCloseTo(b.quality, 1);
    expect(a.materials - own.materials).toBeCloseTo((50 * E.capacityOf(siteOf(byName(s, 'Cat'), GOOD), s.tick + 1)) / 1000, -2);
    runPreview(PREVIEWS.build, byName(s, 'Cat'), { recipe: GOOD, city: 0 }); E.finishNowPreview(byName(s, 'Cat'));
    expect(packed(s)).toBe(before);
  });
  it('a lab is previewed as ever, whatever its licences bring', () => {
    const s = world(), plain = world(); offer(s, 'Ann', 50); tick(s); tick(plain);
    const ask = (x: GameState): unknown => { const e = E.estimate(x, LAB, 1, 100, true, 0, 0, undefined, { researching: GOOD }); return [e.weeklyRevenue, e.lab]; };
    expect(ask(s)).toEqual(ask(plain));
  });
});

describe('saves and copies', () => {
  const going = (): GameState => { const s = world(); offer(s, 'Ann', 50); offer(s, 'Ben', 20); limits(s, 'Cat', 100, 30); limits(s, 'Dan', 30); tick(s); ok(E.setRoyalty(s, GOOD, 60)); return s; };
  it('come out the same after a save, as database rows, and on sealed and trial copies, which leave the world alone', () => {
    const s = going(), on = E.cloneWorld(s); E.advance(on, 3);
    const loaded = E.importSave(E.exportSave(s)); if (typeof loaded === 'string') throw new Error(loaded);
    for (const c of [loaded, fromRows(toRows(s))]) { expect(packed(c)).toBe(packed(s)); E.advance(c, 3); expect(packed(c)).toBe(packed(on)); }
    const before = packed(s), sealed = E.cloneWorld(s); E.sealWorld(sealed);
    E.advance(E.trialWorld(s), 2);
    const cat = (c: GameState) => byName(c, 'Cat');
    expect(E.tryOn(cat(sealed), (c) => { ok(E.setLicenceLimits(c, GOOD, { maxRoyalty: 7 })); E.startProduction(c); return packed(c); })).toBe((() => { const f = E.cloneWorld(s); ok(E.setLicenceLimits(cat(f), GOOD, { maxRoyalty: 7 })); E.startProduction(cat(f)); return packed(cat(f)); })());
    expect([packed(s), packed(sealed)]).toEqual([before, before]);
  });
  it('a world without licences keeps no trace of them', () => {
    const s = world(); E.advance(s, 2);
    expect(JSON.stringify(E.packState(s))).not.toMatch(/oyalt|licences|licensedIn|minResearch|workedOn/);
  });
  it('a save from before loads, and its labs can offer', () => {
    const s = E.upgradeSave(JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v20-aging.json.gz', import.meta.url))).toString()) as GameState);
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    ok(E.setRoyalty(byName(s, 'Ben'), GOOD, 20)); ok(E.setLicenceLimits(byName(s, 'Cat'), GOOD, { maxRoyalty: 20 }));
    for (let i = 0; i < 4; i++) { tick(s); conserved(s); }
    expect(E.policyOf(byName(s, 'Ben'), GOOD).royalty).toBe(20);
  });
});

describe('a long game', () => {
  it('keeps the books whole and the money between companies, week after week, with two labs, three makers and stores', () => {
    const s = world(); let paid = 0;
    ok(E.setRoyalty(s, GOOD, 60)); ok(E.setRoyalty(byName(s, 'Ben'), GOOD, 25));
    limits(s, 'Cat', 80); limits(s, 'Dan', 30, 20); limits(s, 'Eve', 60, 70);
    for (let i = 0; i < 60; i++) {
      E.advanceTick(s); E.assertSound(s); paid += conserved(s);
      for (const c of E.humansOf(s)) E.assertBalanced(c.ledger);
    }
    expect(paid).toBeGreaterThan(0);
    expect(E.humansOf(s).reduce((a, c) => a + Object.values(c.royalties ?? {}).reduce((x, r) => x + r.income, 0), 0)).toBe(paid);
    for (const c of E.computersOf(s)) { expect(c).not.toHaveProperty('licences'); expect(c).not.toHaveProperty('royalties'); }
  }, 240_000);
});
