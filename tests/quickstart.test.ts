/** A new founder's first days: finishing buildings at once, Source Now and the production it starts, and the complete wipe that starts them again. */
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState, SourcePreview } from '../src/engine/index.ts';
import { fresh as played, QUIET } from './orderCases.ts';

const copy = (s: GameState): GameState => E.cloneWorld(s);
const saved = (s: GameState): unknown => JSON.parse(JSON.stringify(E.packState(s)));
/** Everything that has to hold whatever was pressed. */
function sound(s: GameState): void {
  for (const c of E.companiesOf(s)) {
    E.assertBalanced(c.ledger);
    expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing);
    const stock = [...Object.values(c.inv), ...Object.values(c.wip ?? {}), ...c.facilities.flatMap((f) => f.crop ?? [])];
    expect(stock.reduce((a, h) => a + h.cost, 0)).toBe(c.ledger.inventory);
    for (const [id, h] of Object.entries(c.inv)) { expect(h.qty).toBeGreaterThanOrEqual(0); const at = c.invAt?.[id as ProductId]; if (at) expect(at.reduce((a, n) => a + n, 0)).toBe(h.qty); }
  }
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}
/** Money the company holds itself: cash less what it drew. */
const money = (c: GameState): number => c.ledger.cash + c.ledger.revolver + c.ledger.overdraft;
const allMoney = (s: GameState): number => E.companiesOf(s).reduce((a, c) => a + money(c), 0);
const spareOf = (s: GameState, id: ProductId): number => E.inputOffers(s, id).filter((o) => o.kind === 'company').reduce((a, o) => a + o.left, 0);
const kinds = (p: SourcePreview, id: ProductId) => p.lines.filter((l) => l.product === id).flatMap((l) => l.offers);
const units = (p: SourcePreview, id: ProductId, kind: string): number => kinds(p, id).filter((o) => o.kind === kind).reduce((a, o) => a + o.qty, 0);

/** Gives a company stock it paid its owners' money for, at the city where it makes the good. */
function give(c: GameState, id: ProductId, qty: number, unit: number, quality: number): void {
  const cost = E.valueOf(qty, unit), h = E.holdingOf(c, id), at = E.placeOf(c, id);
  h.quality = (h.quality * h.qty + quality * qty) / (h.qty + qty);
  h.qty += qty; h.cost += cost; at[E.originsOf(c, id)[0] ?? 0] += qty;
  E.post(c.ledger, { inventory: cost, paidIn: -cost });
  E.policyOf(c, id).sell = true;
}
/** A realm some weeks old with a new steel mill (M4) that stands, holds its machines, and has no inputs. */
function mill(tick = 3): GameState {
  const s = E.newGame(1);
  E.advance(s, tick);
  expect(E.build(s, 'M4', 0)).toBeNull();
  const f = s.facilities[0];
  expect(E.setMachineWant(s, f.id, 3)).toBeNull();
  f.buildTicksLeft = 0;
  return s;
}
/** The same with plenty of ore about, held by two of the companies that dig it. */
function plenty(tick = 3): GameState {
  const s = mill(tick), week = s.realmNeeds!.M1!;
  for (const c of s.rivals!.filter((r) => r.facilities.some((f) => f.recipe === 'M1')).slice(0, 2)) give(c, 'M1', Math.ceil(week * 2.1), 9000, 50);
  expect(spareOf(s, 'M1')).toBeGreaterThan(3 * week);
  return s;
}

/** Gives one digger ore so that it has a tenth of the realm's week to spare: scarce, whatever it held before. */
function littleOre(s: GameState): GameState {
  const c = s.rivals!.find((r) => r.facilities.some((f) => f.recipe === 'M1'))!;
  give(c, 'M1', Math.floor(s.realmNeeds!.M1! / 10) + (E.parTargets(c, s.tick + 1).get('M1') ?? 0) - (c.inv.M1?.qty ?? 0), 9000, 50);
  return c;
}

describe('the first days', () => {
  it('last twelve ticks from the start and belong to people only', () => {
    const s = E.newGame(1);
    expect(E.welcomeLeft(s)).toBe(12);
    expect(E.welcomeLeft(s.rivals![0])).toBe(0);
    E.advance(s, 11);
    expect(E.welcomeLeft(s)).toBe(1);
    E.advanceTick(s);
    expect(E.welcomeLeft(s)).toBe(0);
  });
  it('end at the same tick whatever becomes of the company', () => {
    for (const from of [4, 14]) {
      const s = E.newGame(1);
      E.advance(s, from);
      const until = s.founder!.welcomeUntil;
      expect(E.resetCompany(s)).toBeNull();
      expect(s.founder!.welcomeUntil).toBe(until);
      E.windUpPlayer(s);
      expect(s.founder!.welcomeUntil).toBe(until);
      expect(E.welcomeLeft(s)).toBe(Math.max(0, 12 - from));
    }
  });
  it('end at the same tick when another company buys the player out', () => {
    const s = E.newGame(1), was = F.aiTakeovers;
    E.build(s, 'M4', 0);
    E.advance(s, 2);
    const x = s.capital!.listings.find((l) => l.key === E.keyOf(s))!, sold = Math.floor(x.shares * 0.6);
    x.public = true; x.held.founder -= sold; x.held.pool += sold;
    const buyer = s.rivals!.find((c) => { try { F.aiTakeovers = true; return E.bidRefusal(s, E.keyOf(c)) === null; } finally { F.aiTakeovers = was; } })!;
    F.aiTakeovers = true;
    try { expect(E.sellToBidder(s, E.keyOf(buyer))).toBeNull(); } finally { F.aiTakeovers = was; }
    expect(s.founder!.welcomeUntil).toBe(12);
    sound(s);
  });
});

describe('finish now', () => {
  it('lists what is being built and sets its timer to nothing, and changes nothing else', () => {
    const s = E.newGame(1, { personalCash: 60_000_000_00, injection: 30_000_000_00 });
    E.advance(s, 2);
    expect(E.build(s, 'M17', 0)).toBeNull();
    expect(E.build(s, 'M4', 0)).toBeNull();
    const [a, b] = s.facilities;
    b.buildTicksLeft = 0;
    expect(E.addFeature(s, b.id, 'machineRoom')).toBeNull();
    expect(E.openTerminal(s, 'airport', 0)).toBeNull();
    const t = E.terminalsOf(s)[0], items = E.finishNowPreview(s).items;
    expect(items.map((x) => [x.target, x.weeksLeft])).toEqual([[{ kind: 'building', id: a.id }, K.buildTicks], [{ kind: 'feature', id: b.id, feature: 'machineRoom' }, b.features![0].ticksLeft], [{ kind: 'terminal', id: t.id }, K.buildTicks]]);
    const want = copy(s);
    for (const { target } of items) expect(E.finishNow(s, target)).toBeNull();
    want.facilities[0].buildTicksLeft = 0; want.facilities[1].features![0].ticksLeft = 0; E.terminalsOf(want)[0].adding!.ticksLeft = 0;
    expect(s).toEqual(want);
    expect(E.finishNowPreview(s).items).toEqual([]);
    expect(E.finishNow(s, items[0].target)).toMatch(/being built/);
    const level = t.level;
    E.advanceTick(s);
    expect(E.terminalsOf(s)[0].level).toBe(level + 1);
    expect(E.featureLive(s.facilities[1], 'machineRoom')).toBe(true);
    sound(s);
  });
  it('gives the same week as when the last of its weeks had passed', () => {
    const s = E.newGame(1);
    E.advance(s, 3);
    E.build(s, 'M4', 0);
    E.setMachineWant(s, s.facilities[0].id, 3);
    const waited = copy(s);
    waited.facilities[0].buildTicksLeft = 1;
    expect(E.finishNow(s, { kind: 'building', id: s.facilities[0].id })).toBeNull();
    E.advance(s, 4); E.advance(waited, 4);
    expect(saved(s)).toEqual(saved(waited));
  });
  it('is refused after the first days, and for an upgrade being taken out', () => {
    const s = E.newGame(1, { personalCash: 60_000_000_00, injection: 30_000_000_00 });
    E.build(s, 'M4', 0);
    const f = s.facilities[0];
    f.features = [{ id: 'machineRoom', ticksLeft: 2, v: 0, leaving: true }];
    expect(E.finishNow(s, { kind: 'feature', id: f.id, feature: 'machineRoom' })).toMatch(/being built/);
    s.founder!.welcomeUntil = s.tick;
    const before = copy(s);
    expect(E.finishNow(s, { kind: 'building', id: f.id })).toBe('The welcome boost has ended. Building takes its normal time.');
    expect(s).toEqual(before);
  });

  const survey = (id: number) => ({ kind: 'survey' as const, id });
  it('ends the first round of surveys at once and changes nothing else, and the finds are the ones a full wait brings', () => {
    for (const product of ['M1', 'F1'] as const) {
      const s = E.newGame(1);
      E.advance(s, 2);
      expect(E.surveyLand(s, 0, product, 2)).toBeNull();
      const waited = copy(s), want = copy(s);
      expect(E.finishNowPreview(s).items).toEqual([1, 2].map((id) => ({ target: survey(id), recipe: product, city: 0, weeksLeft: 4 })));
      // The round is back when all of it is.
      expect(E.finishNow(s, survey(1))).toBeNull();
      want.surveys![0].ticksLeft = 0;
      expect(s).toEqual(want);
      expect(E.surveyFinds(s)).toEqual([]);
      expect(E.reviewSurvey(s)).toMatch(/4 wk left/);
      expect(E.finishNowPreview(s).items.map((x) => x.target)).toEqual([survey(2)]);
      expect(E.finishNow(s, survey(2))).toBeNull();
      E.advance(waited, 4);
      expect(s.surveys).toEqual(waited.surveys);
      const told = waited.exceptions.filter((x) => x.text.startsWith('Survey found'));
      expect(told.length).toBe(1);
      want.surveys![1].ticksLeft = 0; want.exceptions.push(...told);
      expect(s).toEqual(want);
      expect(E.finishNow(s, survey(2))).toBe('No such survey is under way');
      expect(E.reviewSurvey(s, [{ id: 1, tenure: 'rent' }])).toBeNull();
      expect(s.plots![0].find).toMatchObject({ grade: waited.surveys![0].grade });
      expect(s.plots![0].find!.reserve).toBe(waited.surveys![0].reserve);
      sound(s);
    }
  });
  it('gives the same weeks as when the last week of a survey had passed', () => {
    const s = E.newGame(1);
    E.surveyLand(s, 0, 'M1', 2);
    const waited = copy(s);
    for (const x of waited.surveys!) x.ticksLeft = 0;
    for (const id of [1, 2]) expect(E.finishNow(s, survey(id))).toBeNull();
    E.advance(s, 3); E.advance(waited, 3);
    expect(saved(s)).toEqual(saved(waited));
  });
  it('leaves every later round its normal time, also after a reset', () => {
    const later = 'Only a company\'s first surveys can be finished at once';
    for (const between of [(s: GameState) => E.reviewSurvey(s), (s: GameState) => E.resetCompany(s)]) {
      const s = E.newGame(1);
      E.surveyLand(s, 0, 'M1', 2);
      for (const id of [1, 2]) expect(E.finishNow(s, survey(id))).toBeNull();
      expect(between(s)).toBeNull();
      expect(E.surveyLand(s, 0, 'M1', 2)).toBeNull();
      const before = copy(s);
      expect(E.welcomeLeft(s)).toBe(K.welcomeTicks);
      expect(E.finishNowPreview(s).items).toEqual([]);
      for (const x of s.surveys!) expect(E.finishNow(s, survey(x.id))).toBe(later);
      expect(s).toEqual(before);
      E.advance(s, 3);
      expect(E.surveyFinds(s)).toEqual([]);
      E.advanceTick(s);
      expect(E.surveyFinds(s).length).toBe(2);
      expect(E.reviewSurvey(s)).toBeNull();
    }
  });
  it('gives a wiped account its first round again', () => {
    const s = E.newGame(1);
    E.surveyLand(s, 0, 'M1');
    E.finishNow(s, survey(1)); E.reviewSurvey(s);
    expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull();
    expect(E.surveyLand(s, 0, 'M1', 2)).toBeNull();
    for (const id of [1, 2]) expect(E.finishNow(s, survey(id))).toBeNull();
    expect(E.surveyFinds(s).length).toBe(2);
    sound(s);
  });
  it('refuses a survey after the first days, and one that is not there', () => {
    const s = E.newGame(1);
    E.surveyLand(s, 0, 'M1');
    const before = copy(s);
    for (const id of [0, 2, -1, 1.5, NaN, '1', null, undefined, {}]) expect(E.finishNow(s, survey(id as number))).toBe('No such survey is under way');
    for (const kind of ['surveys', 'building', 'feature', 'terminal', null, undefined]) expect(E.finishNow(s, { kind, id: 1 } as unknown as E.BuildTarget)).toBe('Nothing is being built there');
    for (const bad of [null, undefined, 1, 'survey', []]) expect(E.finishNow(s, bad as unknown as E.BuildTarget)).toMatch(/cannot be read/);
    expect(s).toEqual(before);
    s.founder!.welcomeUntil = s.tick;
    expect(E.finishNowPreview(s).items).toEqual([]);
    expect(E.finishNow(s, survey(1))).toBe('The welcome boost has ended. Building takes its normal time.');
    expect(s.surveys).toEqual(before.surveys);
  });
});

describe('source now', () => {
  it('previews without touching the game and then does just that', () => {
    for (const make of [mill, plenty]) for (const welcome of [true, false]) {
      const s = make();
      if (!welcome) s.founder!.welcomeUntil = 0;
      const before = copy(s), p = E.sourceNowPreview(s);
      expect(s).toEqual(before);
      expect(p.refusal).toBeNull();
      expect(E.sourceNow(s)).toBeNull();
      sound(s);
      expect(money(before) - money(s)).toBe(p.total);
      expect(p.goods + p.premium + p.freight).toBe(p.total);
      expect(p.premium > 0).toBe(!welcome);
      for (const id of ['M1', 'E4'] as const) expect(s.inv[id]!.qty).toBe(p.lines.filter((l) => l.product === id).reduce((a, l) => a + l.got, 0) - s.ahead![0].used.find((u) => u.id === id)!.lot.qty);
      expect(p.batches.map((b) => [b.recipe, b.units, b.cost])).toEqual([['M4', s.inv.M4!.qty, s.inv.M4!.cost]]);
      expect(E.machineCount(s.facilities[0])).toBeCloseTo(3, 1);
      expect(p.atTick.map((x) => x.product)).toEqual(['E3']);
      expect(s.exceptions).toEqual(before.exceptions);
      expect(s.flows).toEqual(before.flows);
    }
  });

  it('conserves cash over the realm: what buyers pay goes to sellers, carriers and the world outside', () => {
    const s = plenty();
    s.founder!.welcomeUntil = 0;
    const p = E.sourceNowPreview(s), before = allMoney(s), sellers = new Map(s.rivals!.map((c) => [E.keyOf(c), money(c)]));
    expect(units(p, 'M1', 'company')).toBeGreaterThan(0);
    expect(E.sourceNow(s)).toBeNull();
    const offers = p.lines.flatMap((l) => l.offers), out = offers.filter((o) => o.kind !== 'company').reduce((a, o) => a + o.cost - o.freightCost, 0);
    expect(before - allMoney(s)).toBe(out + p.freight);
    expect(s.haul!.early!.paid).toBe(p.freight);
    for (const c of s.rivals!) {
      const got = offers.filter((o) => o.kind === 'company' && o.seller === E.keyOf(c)).reduce((a, o) => a + o.cost - o.freightCost, 0);
      expect(money(c) - sellers.get(E.keyOf(c))!).toBe(got);
      expect(c.early?.revenue ?? 0).toBe(got);
    }
  });

  it('counts an early trade in the tick that follows, once, on both sides', () => {
    const s = plenty();
    s.founder!.welcomeUntil = 0;
    const p = E.sourceNowPreview(s), calm = copy(s);
    E.sourceNow(s);
    const mine = structuredClone(s.early!.trades), sold = new Map(s.rivals!.filter((c) => c.early).map((c) => [E.keyOf(c), structuredClone(c.early!)]));
    expect(mine.length).toBeGreaterThan(0);
    for (const t of mine) { expect(t.tick).toBe(s.tick + 1); expect(t.buyer).toBe(E.keyOf(s)); expect(t.units).toBeGreaterThan(0); }
    expect(mine.reduce((a, t) => a + t.units, 0)).toBe(units(p, 'M1', 'company'));
    expect([...sold.values()].some((e) => e.pretax !== 0)).toBe(true);
    // Between ticks nothing is taxed yet, so what a company's taxable profit misses of its whole profit is what it misses in a calm week.
    const missed = (c: GameState): number => E.pretaxIncome(c.ledger) - c.tax.ytdPretax;
    E.advanceTick(s); E.advanceTick(calm);
    sound(s);
    expect(s.trades!.slice(0, mine.length)).toEqual(mine);
    expect(s.trades!.slice(mine.length).some((t) => t.buyer === E.keyOf(s) && t.product === 'M1')).toBe(false);
    expect(s.flows.M1!.bought).toBe(p.lines.filter((l) => l.product === 'M1').reduce((a, l) => a + l.offers.reduce((b, o) => b + (o.kind === 'import' ? 0 : o.qty), 0), 0));
    expect(s.flows.M1!.imported).toBe(units(p, 'M1', 'import'));
    expect(s.flows.M1!.freightIn ?? 0).toBe(kinds(p, 'M1').reduce((a, o) => a + o.freightCost, 0));
    for (const c of s.rivals!) {
      const e = sold.get(E.keyOf(c));
      expect(c.early).toBeUndefined();
      if (e) expect(c.flows.M1!.sold).toBeGreaterThanOrEqual(e.flows.M1!.sold);
      expect(missed(c)).toBe(missed(calm.rivals!.find((r) => E.keyOf(r) === E.keyOf(c))!));
    }
    expect(s.haul!.early).toBeUndefined();
    expect(s.haul!.last!.paid).toBeGreaterThanOrEqual(p.freight);
    expect(s.early).toBeUndefined();
    E.advanceTick(s);
    expect(s.trades!.every((t) => t.tick === s.tick)).toBe(true);
  });

  it('leaves the tick only what is still missing to buy', () => {
    const s = mill(), p = E.sourceNowPreview(s);
    expect(p.lines.every((l) => l.got === l.wanted)).toBe(true);
    E.sourceNow(s);
    expect(E.sourceNowPreview(s).refusal).toMatch(/Nothing to buy/);
    const got = { ...s.early!.flows };
    E.advanceTick(s);
    for (const id of ['M1', 'E4'] as const) expect(s.flows[id]).toEqual(got[id]);
    expect(s.facilities[0].lastUtil).toBeGreaterThan(0.9);
  });

  it('counts early exchange purchases against what the exchange sells at the tick', () => {
    const s = mill(), oem = 'M26';
    const before = E.inputOffers({ ...s, flows: {} }, oem).find((o) => o.kind === 'exchange')!.left;
    E.sourceNow(s);
    const early = s.early!.flows[oem]!.bought;
    expect(early).toBeGreaterThan(0);
    expect(E.inputOffers({ ...s, flows: s.early!.flows }, oem).find((o) => o.kind === 'exchange')!.left).toBe(before - early);
  });

  it('goes on the same after saving and loading in between', () => {
    const s = plenty();
    E.sourceNow(s);
    const back = E.importSave(E.exportSave(s)) as GameState;
    E.advance(s, 3); E.advance(back, 3);
    expect(saved(back)).toEqual(saved(s));
    expect(back.trades).toEqual(s.trades);
  });

  it('takes no local stock of a scarce good, whatever else is on offer', () => {
    const s = mill(), calm = copy(s), week = s.realmNeeds!.M1!;
    for (const w of [s, calm]) littleOre(w);
    const spare = spareOf(s, 'M1');
    expect(spare).toBeGreaterThan(0);
    expect(spare).toBeLessThan(week * K.sourceNowScarceWeeks);
    // Without imports it gets nothing at all of it, and no company's stock or money moves.
    const shut = copy(s);
    for (const id of ['M1', 'E4'] as const) E.setAllowImport(shut, id, false);
    const line = E.sourceNowPreview(shut).lines.find((l) => l.product === 'M1')!;
    expect([line.got, line.scarce, line.short.map((x) => x.reason)]).toEqual([0, true, ['scarce']]);
    const p = E.sourceNowPreview(s);
    expect(kinds(p, 'M1').map((o) => o.kind)).toEqual(['import']);
    const rivals = structuredClone(s.rivals!.map((r) => [r.inv, r.ledger]));
    E.sourceNow(s);
    expect(s.rivals!.map((r) => [r.inv, r.ledger])).toEqual(rivals);
    expect(s.early!.trades).toEqual([]);
    // Everybody else gets at least what they would have got.
    E.advanceTick(s); E.advanceTick(calm);
    const filled = (w: GameState): Record<string, number> => { const out: Record<string, number> = {}; for (const t of w.trades!) if (t.buyer !== E.keyOf(w) && t.product === 'M1') out[t.buyer] = (out[t.buyer] ?? 0) + t.units; return out; };
    const a = filled(s), b = filled(calm);
    for (const k of Object.keys(b)) expect(a[k] ?? 0).toBeGreaterThanOrEqual(b[k]);
  });

  it('imports only the coming week\'s need where local stock is withheld, and leaves the rest to the tick', () => {
    /** With its machines in already, so that what a week takes is known before the press. */
    const ready = (s: GameState): GameState => { s.facilities[0].machines = [{ n: 3, q: 50, v: 0, d: 0 }]; return s; };
    const need = (s: GameState): number => E.weeklyNeeds(s, s.tick + 1).get('M1')!;
    // Little ore about, good and cheap: too scarce to take, and better value than an import.
    const scarce = ready(mill());
    littleOre(scarce);
    // Plenty of it, but one company may take next to nothing before the tick.
    const share = ready(plenty());
    share.early = { flows: {}, revenue: 0, pretax: 0, soldLocal: {}, trades: [], took: { M1: { spare: 1000, units: 1000 } } };
    for (const [s, why] of [[scarce, 'scarce'], [share, 'share']] as const) for (const held of [0, 100, need(s) + 100]) {
      if (held) give(s, 'M1', held, 9000, 50);
      const p = E.sourceNowPreview(s), line = p.lines.find((l) => l.product === 'M1')!, stock = E.holdingOf(s, 'M1').qty;
      expect(line.wanted).toBeGreaterThan(need(s) - stock);
      expect(line.got).toBe(Math.max(0, need(s) - stock));
      expect(line.offers.every((o) => o.kind === 'import')).toBe(true);
      expect(line.leftForTick).toBe(line.wanted - line.got);
      expect(line.short.map((x) => x.reason)).toEqual([why]);
      expect(line.short[0].text).toMatch(/left for the tick/);
    }
    // Pressed twice, the need is met and nothing more comes in. The tick then buys what was left, from the sellers here.
    const s = ready(mill());
    littleOre(s);
    expect(E.sourceNow(s)).toBeNull();
    expect(E.sourceNow(s)).toMatch(/left for the tick/);
    E.advanceTick(s);
    expect(s.trades!.some((t) => t.buyer === E.keyOf(s) && t.product === 'M1')).toBe(true);
    sound(s);
    // An import that is better value than what companies ask fills the whole order as before, and so does one with nobody else to buy from.
    const dear = ready(mill());
    E.policyOf(littleOre(dear), 'M1').askPrice = 10_000_000;
    for (const w of [dear, ready(mill())]) { const line = E.sourceNowPreview(w).lines.find((l) => l.product === 'M1')!; expect([line.got, line.leftForTick]).toEqual([line.wanted, 0]); }
  });

  it('takes at most a tenth of what is to spare in a tick, over all presses, and never past the line', () => {
    const s = plenty(), spare = spareOf(s, 'M1'), tune = K as { overCapLaborK: number }, was = K.overCapLaborK;
    // A mill that wants far more than there is, with managers who can handle it.
    tune.overCapLaborK = 0;
    s.facilities[0].count = 400; s.facilities[0].machines = [{ n: 2000, q: 50, v: 0, d: 0 }]; s.facilities[0].machineWant = 0;
    E.post(s.ledger, { cash: 1e12, paidIn: -1e12 }, s.cf, 'financing');
    E.setAllowImport(s, 'M1', false);
    const p = E.sourceNowPreview(s), line = p.lines.find((l) => l.product === 'M1')!;
    expect(line.wanted).toBeGreaterThan(spare);
    expect(line.got).toBe(Math.floor(spare / 10));
    expect(line.short.map((x) => x.reason)).toEqual(['share']);
    expect(E.sourceNow(s)).toBeNull();
    const took = s.inv.M1!.qty + s.ahead![0].used.find((u) => u.id === 'M1')!.lot.qty;
    expect(took).toBe(line.got);
    for (let i = 0; i < 3; i++) expect(E.sourceNow(s)).toMatch(/all that one company may take/);
    tune.overCapLaborK = was;
    // Not even with a new company.
    const again = copy(s);
    E.resetCompany(again);
    expect(again.early!.took.M1).toEqual({ spare, units: took });
    expect(again.early!.trades).toEqual(s.early!.trades);
    sound(s);
    // Near the line it stops there.
    const near = plenty(), extra = 5000;
    near.realmNeeds!.M1 = Math.ceil((spareOf(near, 'M1') - extra) / K.sourceNowScarceWeeks);
    E.setAllowImport(near, 'M1', false);
    expect(E.sourceNow(near)).toBeNull();
    expect(near.early!.took.M1!.units).toBeGreaterThan(extra - 100);
    expect(spareOf(near, 'M1')).toBeGreaterThanOrEqual(near.realmNeeds!.M1! * K.sourceNowScarceWeeks);
  });

  it('shares an order between sellers at equal value by what they have', () => {
    const s = plenty(), who = s.rivals!.filter((r) => (r.inv.M1?.qty ?? 0) > 1_000_000);
    expect(who.length).toBe(2);
    for (const c of who) { c.inv.M1!.quality = 50; c.policy.M1!.askPrice = 100; }
    E.sourceNow(s);
    expect(new Set(s.early!.trades.map((t) => t.seller))).toEqual(new Set(who.map(E.keyOf)));
  });

  it('never buys past a limit, premium and freight counted', () => {
    const base = plenty();
    base.founder!.welcomeUntil = 0;
    const free = kinds(E.sourceNowPreview(base), 'M1').find((o) => o.kind === 'company')!, delivered = free.unit + free.premium + free.freight;
    expect(free.premium).toBe(Math.round(free.unit * 0.05));
    for (const max of [delivered, delivered - 1, free.unit + free.freight]) {
      const s = copy(base);
      E.setAllowImport(s, 'M1', false);
      E.setBuyLimit(s, 'M4', 'M1', { maxPrice: max });
      const p = E.sourceNowPreview(s), offers = kinds(p, 'M1');
      for (const o of offers) expect(o.unit + o.premium + o.freight).toBeLessThanOrEqual(max);
      if (max === delivered) expect(offers.length).toBeGreaterThan(0);
      const line = p.lines.find((l) => l.product === 'M1')!;
      if (line.got < line.wanted) expect(line.short.map((x) => x.reason)).toContain('limits');
    }
    const s = copy(base);
    E.setBuyLimit(s, 'M4', 'M1', { minQ: 45 });
    E.setMachineLimits(s, s.facilities[0].id, { maxPrice: 100 });
    const p = E.sourceNowPreview(s);
    for (const o of kinds(p, 'M1')) expect(o.quality).toBeGreaterThanOrEqual(45);
    expect(p.lines[0]).toMatchObject({ facility: s.facilities[0].id, got: 0 });
    expect(p.lines[0].short[0].reason).toBe('limits');
  });

  /** A mill whose company has only this much cash, and some credit left. */
  const poor = (cash: number): GameState => {
    const s = mill();
    expect(E.borrow(s, 1000_00)).toBeNull();
    E.post(s.ledger, { cash: cash - s.ledger.cash, paidIn: s.ledger.cash - cash }, s.cf, 'financing');
    return s;
  };
  it('spends cash only unless told otherwise, and says what money cut', () => {
    for (const opts of [undefined, {}, { credit: 0 }]) for (const cash of [0, 100_00, 20_000_00]) {
      const s = poor(cash), debt = E.debtOf(s), p = E.sourceNowPreview(s, opts);
      expect(p).toMatchObject({ cash, creditUsed: 0, debt, debtAfter: debt, cashAfter: cash - p.total, creditAvailable: E.creditAvailable(s) });
      expect(p.creditAvailable).toBeGreaterThan(0);
      const cut = p.lines.filter((l) => l.short.some((x) => x.reason === 'cash'));
      expect(cut.length).toBeGreaterThan(0);
      for (const l of cut) { expect(l.got).toBeLessThan(l.wanted); expect(l.short.find((x) => x.reason === 'cash')!.text).toBe('Not enough cash'); }
      expect(p.fullCost).toBeGreaterThan(cash);
      expect(p.cashShort).toBe(p.fullCost - cash);
      expect(E.sourceNow(s, opts)).toBe(p.refusal);
      if (!cash) expect(p.refusal).toMatch(/Not enough cash/);
      expect([s.ledger.cash, E.debtOf(s)]).toEqual([p.cashAfter, debt]);
      expect(s.ledger.cash).toBeGreaterThanOrEqual(0);
      sound(s);
    }
  });
  it('draws on the credit line no more than was allowed and no more than was needed', () => {
    const base = poor(100_00);
    // Its machines are in: of inputs any part can be bought.
    base.facilities[0].machines = [{ n: 3, q: 50, v: 0, d: 0 }];
    const debt = E.debtOf(base), short = E.sourceNowPreview(base).cashShort, line = E.creditAvailable(base);
    for (const [credit, room] of [[500_00, line], [short, line], [short + 5_000_00, line], [short, 700_00]]) {
      const s = copy(base);
      if (room < line) { E.borrow(s, line - room); E.post(s.ledger, { cash: room - line, paidIn: line - room }, s.cf, 'financing'); }
      const owed = E.debtOf(s), left = E.creditAvailable(s), most = Math.min(credit, left), p = E.sourceNowPreview(s, { credit });
      expect(E.sourceNow(s, { credit })).toBeNull();
      const drawn = E.debtOf(s) - owed;
      expect(drawn).toBe(p.creditUsed);
      expect([s.ledger.cash, E.debtOf(s)]).toEqual([p.cashAfter, p.debtAfter]);
      expect(drawn).toBeLessThanOrEqual(most);
      expect(drawn).toBe(Math.max(0, p.total - 100_00));
      // What is short is just what fills the order, to the cent.
      if (most >= short) { expect(drawn).toBe(short); expect(p.lines.every((l) => l.got === l.wanted)).toBe(true); }
      else expect(p.lines.flatMap((l) => l.short.map((x) => x.reason))).toContain('cash');
      expect(s.ledger.cash).toBeGreaterThanOrEqual(0);
      expect(s.ledger.overdraft).toBe(0);
      sound(s);
    }
    expect(debt).toBe(1000_00);
    // With cash enough, credit allowed is not touched.
    const rich = mill();
    expect(E.sourceNow(rich, { credit: 50_000_00 })).toBeNull();
    expect(rich.ledger.revolver + 0).toBe(0);
  });
  it('leaves a crumb of an order to the tick, and does not list it', () => {
    const s = mill();
    s.facilities[0].machines = [{ n: 3, q: 50, v: 0, d: 0 }];
    expect(E.sourceNow(s)).toBeNull();
    E.takeBackBatches(s);
    const week = E.weeklyNeeds(s, s.tick + 1).get('M1')!, order = (): number => E.inputOrders(s).orders.find((o) => o.id === 'M1')?.by.reduce((a, [, n]) => a + n, 0) ?? 0;
    const lack = (n: number): void => { const h = s.inv.M1!, d = h.qty + order() - n - h.qty; h.qty += d; s.invAt!.M1![0] += d; expect(order()).toBe(n); };
    lack(Math.floor(week * K.sourceNowMinShare) - 1);
    const p = E.sourceNowPreview(s);
    expect(p.lines.filter((l) => l.product === 'M1')).toEqual([]);
    expect(E.inputOrders(s).orders.some((o) => o.id === 'M1')).toBe(true); // the tick still buys it
    lack(Math.ceil(week * K.sourceNowMinShare));
    expect(E.sourceNowPreview(s).lines.find((l) => l.product === 'M1')!.wanted).toBe(Math.ceil(week * K.sourceNowMinShare));
  });
  it('buys whole machines only when money runs short, and leaves the rest to the tick', () => {
    const per = E.unitsPerMachine('M4', 1), one = E.machineQuote(mill(), mill().facilities[0])!.cost;
    for (const [part, whole] of [[0.3, 0], [1.5, 1], [2.9, 2]]) {
      const s = poor(Math.round(one * part)), p = E.sourceNowPreview(s), l = p.lines.find((x) => x.facility !== undefined)!;
      expect(l.got / 1000 / per).toBeCloseTo(whole, 2);
      expect(l.wanted).toBeGreaterThan(l.got);
      expect(l.short.map((x) => x.reason)).toEqual(['cash', 'whole']);
      expect(E.sourceNow(s)).toBe(p.refusal);
      expect(E.machineCount(s.facilities[0])).toBeCloseTo(whole, 2);
      sound(s);
    }
    // The tick is left as it was: it buys the part of a machine that cash covers.
    const s = poor(Math.round(one * 1.5));
    s.autoCredit = 0;
    E.advanceTick(s);
    expect(E.machineCount(s.facilities[0]) % 1).toBeGreaterThan(0.1);
  });
  it('buys a part of a machine when that is all a building lacks', () => {
    const s = mill();
    s.facilities[0].machines = [{ n: 2.6, q: 50, v: 0, d: 0 }];
    const l = E.sourceNowPreview(s).lines.find((x) => x.facility !== undefined)!;
    expect(l.got).toBe(l.wanted);
    expect(l.got / 1000 / E.unitsPerMachine('M4', 1)).toBeCloseTo(0.4, 2);
  });
  it('refuses an amount of credit that is none', () => {
    const s = mill(), before = copy(s);
    for (const credit of [-1, 0.5, NaN, Infinity, '5', null]) {
      expect(E.sourceNow(s, { credit } as E.SourceOptions)).toEqual(expect.any(String));
      expect(E.sourceNowPreview(s, { credit } as E.SourceOptions).refusal).toEqual(expect.any(String));
    }
    expect(s).toEqual(before);
  });

  it('is one use in four ticks after the first days, and a press that buys nothing is no use', () => {
    const s = mill();
    s.founder!.welcomeUntil = s.tick;
    const empty = copy(s);
    empty.facilities = [];
    expect(E.sourceNow(empty)).toMatch(/Nothing to buy/);
    expect(empty.founder!.sourcedTick).toBeUndefined();
    expect(E.sourceNow(s)).toBeNull();
    expect(s.founder!.sourcedTick).toBe(s.tick);
    for (let left = K.sourceNowEveryTicks; left > 0; left--) {
      expect(E.sourceNowPreview(s)).toMatchObject({ available: false, wait: left });
      const before = copy(s);
      expect(E.sourceNow(s)).toMatch(/again in/);
      expect(s).toEqual(before);
      E.advanceTick(s);
    }
    E.setParWeeks(s, 'M4', 6);
    expect(E.sourceNow(s)).toBeNull();
    // A new company does not get another.
    E.resetCompany(s);
    expect(E.sourceNowPreview(s).available).toBe(false);
  });

  it('is for people only', () => {
    const s = mill();
    expect(E.sourceNow(s.rivals![0])).toEqual(expect.any(String));
  });

  it('makes no gain for a buyer who sells the goods on, with or without the premium', () => {
    /** A quiet world: one seller of ore at a fixed price and nobody else, so nothing but the button differs. */
    const world = (): GameState => {
      const s = E.newGame(1, { rivals: false }), c = E.blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
      E.post(c.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, c.cf, 'financing');
      c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
      s.rivals = [c];
      E.linkRealm(s);
      E.advanceTick(s);
      E.build(s, 'M4', 0);
      const f = s.facilities[0];
      f.buildTicksLeft = 0; f.machines = [{ n: 3, q: 50, v: 0, d: 0 }]; f.machineWant = 3;
      E.setParWeeks(s, 'M4', 6);
      give(c, 'M1', 100_000_000, 9000, 50);
      E.policyOf(c, 'M1').askPrice = 9000;
      return s;
    };
    for (const welcome of [true, false]) {
      const s = world();
      if (!welcome) s.founder!.welcomeUntil = 0;
      const calm = copy(s), p = E.sourceNowPreview(s);
      E.setAllowImport(s, 'E4', false); E.setAllowImport(calm, 'E4', false);
      expect(units(p, 'M1', 'company')).toBeGreaterThan(0);
      expect(E.sourceNow(s)).toBeNull();
      for (const w of [s, calm]) {
        E.advanceTick(w);
        // Now everything goes back out through the ordinary week.
        E.setParWeeks(w, 'M4', 1); E.configure(w, w.facilities[0].id, { paused: true }); E.setSell(w, 'M1', true);
        E.advance(w, 6);
        sound(w);
      }
      const gain = E.equity(s.ledger) - E.equity(calm.ledger);
      expect(gain).toBeLessThanOrEqual(0);
      if (!welcome) expect(gain).toBeLessThan(0);
    }
  });
});

describe('production after source now', () => {
  /** The same purchase with nothing started, and the use counted as `sourceNow` counts it. */
  const onlyBuy = (s: GameState): void => { E.runSource(s, { start: false }); if (E.welcomeLeft(s) <= 0) s.founder!.sourcedTick = s.tick; };
  const rich = (): GameState => { const s = E.newGame(1, { personalCash: 60_000_000_00, injection: 30_000_000_00 }); E.advance(s, 3); return s; };
  const open = (s: GameState, id: ProductId): void => {
    expect(E.build(s, id, 0)).toBeNull();
    const f = s.facilities.at(-1)!;
    if (f.machines) E.setMachineWant(s, f.id, Math.min(3, E.machineRoom(f)));
    f.buildTicksLeft = 0;
  };
  it('stands in stock at once as the preview said, and leaves every later week as it would have been', () => {
    for (const id of ['M4', 'F11', 'M11', 'M1'] as const) for (const welcome of [true, false]) {
      const s = E.newGame(1);
      E.advance(s, 3);
      open(s, id);
      if (!welcome) s.founder!.welcomeUntil = 0;
      const calm = copy(s), p = E.sourceNowPreview(s), [b] = p.batches;
      expect(p.batches.map((x) => [x.facility, x.recipe, x.already])).toEqual([[s.facilities[0].id, id, 0]]);
      expect(b.units).toBeGreaterThan(0);
      expect(b.unitCost).toBe(Math.round((b.cost * 1000) / b.units));
      onlyBuy(calm);
      expect(E.sourceNow(s)).toBeNull();
      expect(E.holdingOf(s, id)).toEqual({ qty: b.units, quality: b.quality, cost: b.cost });
      // Goods only change shape: money, debts and the value of the stock are those of the purchase alone.
      expect(s.ledger).toEqual(calm.ledger);
      sound(s);
      E.advanceTick(s); E.advanceTick(calm);
      expect(saved(s)).toEqual(saved(calm));
      expect(s.flows[id]!.produced).toBe(b.units);
      E.advance(s, 11); E.advance(calm, 11);
      expect(saved(s)).toEqual(saved(calm));
    }
  });
  it('changes no later week of buildings that work already and feed one another, press after press', () => {
    const s = rich();
    for (const id of ['M1', 'M4', 'M5', 'F11'] as const) open(s, id);
    const calm = copy(s);
    let made = 0, old = 0;
    for (let i = 0; i < 16; i++) {
      const p = E.sourceNowPreview(s), had = Object.fromEntries(p.batches.map((b) => [b.facility, s.inv[b.recipe]?.qty ?? 0]));
      made += p.batches.length; old += Object.values(had).filter((n) => n > 0).length;
      if (p.available) {
        const refusal = E.sourceNow(s);
        expect(refusal).toBe(p.refusal);
        if (!refusal) {
          expect(s.ahead!.map((a) => [a.facility, a.goods.qty])).toEqual(p.batches.map((b) => [b.facility, b.units]));
          const bought = p.lines.some((l) => l.got > 0);
          E.runSource(calm, { start: false });
          if (bought && E.welcomeLeft(calm) <= 0) calm.founder!.sourcedTick = calm.tick;
        }
      }
      sound(s);
      E.advanceTick(s); E.advanceTick(calm);
      expect(saved(s)).toEqual(saved(calm));
    }
    expect(made).toBeGreaterThan(30);
    expect(old).toBeGreaterThan(0);
  });
  it('gets no building further than one week ahead, however often it is pressed', () => {
    const s = rich();
    for (const id of ['M1', 'M4', 'M5'] as const) open(s, id);
    E.setParWeeks(s, 'M4', 6);
    expect(E.sourceNow(s)).toBeNull();
    const first = structuredClone(s.ahead!), before = copy(s);
    expect(first.map((b) => b.product)).toEqual(['M1', 'M4', 'M5']);
    expect(E.sourceNowPreview(s).batches.map((b) => b.units - b.already)).toEqual([0, 0, 0]);
    expect(E.sourceNow(s)).toMatch(/Nothing to buy/);
    expect(s).toEqual(before);
    // A press that has more to buy works the same week again on the fuller stock.
    E.setParWeeks(s, 'M5', 6); E.setParWeeks(s, 'M4', 7);
    expect(E.sourceNow(s)).toBeNull();
    expect(s.ahead!.length).toBe(3);
    const week = copy(s);
    E.advanceTick(week);
    for (const b of s.ahead!) expect(b.goods.qty).toBe(week.flows[b.product]!.produced);
    sound(s);
  });
  it('starts what lies ready even when there is nothing to buy, which is no use of the button', () => {
    const s = mill();
    s.founder!.welcomeUntil = 0;
    onlyBuy(s);
    delete s.founder!.sourcedTick;
    const p = E.sourceNowPreview(s);
    expect([p.refusal, p.total, p.batches.length]).toEqual([null, 0, 1]);
    expect(E.sourceNow(s)).toBeNull();
    expect(s.inv.M4!.qty).toBe(p.batches[0].units);
    expect(s.founder!.sourcedTick).toBeUndefined();
    expect(E.sourceNow(s)).toMatch(/Nothing to buy/);
  });
  it('leaves out stores, crops, services, and buildings that are paused or not open', () => {
    const s = rich();
    for (const id of ['F1', 'C5', 'F18', 'M4', 'M1'] as const) open(s, id);
    const [, , , a, b] = s.facilities;
    expect(E.configure(s, a.id, { paused: true })).toBeNull();
    b.buildTicksLeft = 1;
    expect(E.sourceNowPreview(s).batches).toEqual([]);
    expect(E.sourceNow(s)).toBeNull();
    expect(s.ahead).toBeUndefined();
    expect(E.configure(s, a.id, { paused: false })).toBeNull();
    expect(E.sourceNowPreview(s).batches.map((x) => x.recipe)).toEqual(['M4']);
  });
  it('is not for sale before its week, and is gone with the company', () => {
    const s = mill();
    expect(E.setSell(s, 'M4', true)).toBeNull();
    E.sourceNow(s);
    expect(s.inv.M4!.qty).toBeGreaterThan(0);
    expect(E.inputOffers(s.rivals![0], 'M4').some((o) => o.seller === E.keyOf(s))).toBe(false);
    E.resetCompany(s);
    expect(s.ahead).toBeUndefined();
    expect(s.inv).toEqual({});
    E.advance(s, 2);
    sound(s);
  });
});

describe('a takeover between two ticks', () => {
  it('takes over what the bought company sold early, and the buyer\'s own goods made ahead stay whole', () => {
    const s = plenty();
    expect(E.sourceNow(s)).toBeNull();
    const target = s.rivals!.find((c) => c.early)!, x = E.listingOf(s, E.keyOf(target))!, sold = target.early!, mine = { ...s.early! }, others = x.held.pool;
    expect(sold.revenue).toBeGreaterThan(0);
    expect(s.ahead!.length).toBeGreaterThan(0);
    // It stands for another player's company, all of it held by investors, so it is paid for in new shares alone.
    target.kind = 'human';
    target.founder = { ...E.newFounder('f2'), welcomeUntil: 999, sourcedTick: 1 }; target.account = { wipes: 7 };
    const person = structuredClone([s.founder, s.account]), inputs = structuredClone(target.inv);
    expect(E.startProduction(target).length).toBeGreaterThan(0);
    expect(target.inv).not.toEqual(inputs);
    const stock = structuredClone(s.inv), ahead = structuredClone(s.ahead);
    expect(E.takeoverRefusal(s, s, target)).toBeNull();
    E.listingOf(s)!.public = true;
    const deal = E.takeOver(s, s, target);
    expect(deal).toMatchObject({ toFounder: 0, listed: false });
    expect(deal.newShares.pool).toBeGreaterThan(0);
    expect(others).toBe(x.shares);
    expect([s.early!.revenue, s.early!.pretax]).toEqual([mine.revenue + sold.revenue, mine.pretax + sold.pretax]);
    expect(s.early!.soldLocal).toEqual(sold.soldLocal);
    // Its goods made ahead went back into their inputs first; the boost and the account are the founder's and do not move.
    for (const [id, h] of Object.entries(inputs) as [ProductId, { qty: number }][]) expect(s.inv[id]!.qty).toBe(h.qty + (stock[id]?.qty ?? 0));
    expect(s.ahead).toEqual(ahead);
    expect([target.early, target.ahead]).toEqual([undefined, undefined]);
    expect([s.founder, s.account]).toEqual(person);
    expect([target.founder!.welcomeUntil, target.account]).toEqual([999, { wipes: 7 }]);
    sound(s);
    E.advance(s, 4);
    sound(s);
  });
});

describe('a complete wipe', () => {
  /** A founder with a company, land, a loan, shares and bonds of others, a course and some skill. */
  function settled(): GameState {
    const s = E.newGame(1, { personalCash: 60_000_000_00, injection: 20_000_000_00 });
    E.build(s, 'M4', 0);
    E.setMachineWant(s, s.facilities[0].id, 3);
    E.advance(s, 14);
    expect(E.buyPlot(s, 0, 'downtown', 5)).toBeNull();
    expect(E.openTerminal(s, 'airport', 0)).toBeNull();
    const c = s.rivals!.find((r) => E.shareTradeQuote(s, E.keyOf(r), 100, 'buy').error === null)!;
    expect(E.buyShares(s, E.keyOf(c), 100)).toBeNull();
    const issuer = s.rivals!.find((r) => { r.credit = { ...r.credit!, grade: 3, provisional: false }; const o = { face: 200_000_00, termTicks: F.bondTerms[0], couponBp: 0, mode: 'partial' as const }; return E.issueBond(r, { ...o, couponBp: E.bondQuote(r, o).floorBp + 25 }) === null; })!;
    E.advance(s, 1); // an offer sells in the week after
    const b = s.capital!.bonds.find((x) => x.issuer === E.keyOf(issuer))!;
    expect(E.buyBond(s, b.id, 10_000_00)).toBeNull();
    expect(E.enroll(s, 'MANUFACTURING_LOGISTICS', 1)).toBeNull();
    expect(E.borrow(s, 50_000_00)).toBeNull();
    E.renameCompany(s, 'Old Works');
    s.founder!.expertise.MANUFACTURING_LOGISTICS = 40;
    s.founder!.sourcedTick = s.tick;
    sound(s);
    return s;
  }
  it('takes everything in the list and starts a founder like any new one, in the same world', () => {
    const s = settled(), before = copy(s), p = E.wipePreview(s);
    expect(s).toEqual(before);
    expect(p).toMatchObject({ refusal: null, wait: 0, company: 'Old Works', buildings: 1, resets: 0, cash: s.personal.cash });
    expect(p.investments).toBeGreaterThan(0);
    expect(p.expertise.MANUFACTURING_LOGISTICS).toBe(40);
    expect(p.study?.level).toBe(1);
    expect(E.wipeAccount(s, { confirmName: 'Old Works' })).toBeNull();
    sound(s);
    const fresh = E.newGame(1);
    expect(s.founder).toEqual({ ...fresh.founder!, id: 'f2', replaces: 'f1', welcomeUntil: s.tick + K.welcomeTicks, run: { ...fresh.founder!.run, startTick: s.tick } });
    expect(s.personal).toEqual(fresh.personal);
    expect(s.ledger).toEqual(fresh.ledger);
    expect(s.name).toBe(E.DEFAULT_COMPANY_NAME);
    expect([s.facilities, s.plots, s.surveys, s.inv, s.policy, s.exceptions, E.terminalsOf(s), E.lanesOf(s)]).toEqual([[], [], [], {}, {}, [], [], []]);
    expect(s.history).toEqual([{ ...fresh.history[0], tick: s.tick }]);
    expect(s.account).toEqual({ wipes: 1, lastWipeTick: s.tick });
    // The money that left and the money handed out are both on record.
    expect(p.discarded).toBeGreaterThan(0);
    expect(s.gov!.wipedOut).toBe(p.discarded);
    expect(s.gov!.wipeStarts).toBe(K.startingPersonalCash);
    // The world goes on: nobody is left holding the founder's shares or bonds.
    expect(s.tick).toBe(before.tick);
    expect(s.rivals!.map((r) => r.ledger)).toEqual(before.rivals!.map((r) => r.ledger));
    expect(s.market).toEqual(before.market);
    expect(s.capital!.listings.every((x) => x.held.personal === 0)).toBe(true);
    expect(s.capital!.bonds.every((b) => b.held.personal === 0)).toBe(true);
    expect(s.capital!.listings.find((x) => x.key === E.keyOf(s))).toMatchObject({ public: false, poolCost: 0 });
    E.advance(s, 8);
    sound(s);
  });
  it('leaves to the investors what they will not buy', () => {
    const s = settled();
    s.capital!.pool.contributed -= s.capital!.pool.cash; s.capital!.pool.cash = 0; s.capital!.pool.weekLeft = 0;
    expect(E.wipeAccount(s, { confirmName: 'Old Works' })).toBeNull();
    expect(s.capital!.listings.every((x) => x.held.personal === 0)).toBe(true);
    sound(s);
  });
  it('leaves nothing behind of a public company with bonds, holdings, orders, searches and other shareholders', () => {
    const s = played({ args: () => [], listed: true }), book = s.capital!, x = E.listingOf(s)!, quiet = s.rivals![0];
    // What the new markets add: thousandths of shares, bonds the company holds, a standing order, an open offer, shareholders of other realms.
    expect(E.buyShares(s, QUIET, 1_234)).toBeNull();
    const terms = { face: 200_000_00, termTicks: F.bondTerms[0], couponBp: 0, mode: 'partial' as const };
    expect(E.issueBond(s, { ...terms, couponBp: E.bondQuote(s, terms).floorBp })).toBeNull();
    expect(E.setBondOrder(s, { minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 1_000_000_00, maxTerm: F.bondTerms[1], limit: 500_000_00, perIssuer: 200_000_00 })).toBeNull();
    x.held.pool -= 500; x.held.others = 500;
    s.surveyLimit = 5;
    sound(s);
    expect([Object.keys(s.bondsOwned!).length, book.offers!.length, s.surveys!.length]).toEqual([1, 1, 1]);
    expect(book.bonds.some((b) => b.issuer === E.keyOf(s))).toBe(true);
    expect(s.ledger.surveys).toBeGreaterThan(0);
    const p = E.wipePreview(s), before = copy(s);
    expect(p.windUp.heldBonds).toBeGreaterThan(0);
    expect(p.windUp.outside).toBeGreaterThan(0);
    expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull();
    sound(s);
    expect(s.gov!.wipedOut).toBe(p.discarded);
    expect(book.others).toBeGreaterThan(before.capital!.others ?? 0);
    expect(E.listingOf(s)).toMatchObject({ public: false, held: { pool: 0, personal: 0 }, poolCost: 0 });
    expect(E.listingOf(s)!.held.others).toBeUndefined();
    expect(book.listings.every((y) => y.held.personal === 0)).toBe(true);
    expect(book.bonds.map((b) => [b.issuer, b.held.personal, b.held.companies])).toEqual([[QUIET, 0, undefined]]);
    expect(book.offers).toEqual([]);
    expect([s.bondsOwned, s.bondOrder, s.surveyLimit, s.credit!.missed, s.takeoverLoan, s.early, s.ahead]).toEqual(Array(7).fill(undefined));
    expect(s.surveys).toEqual([]);
    expect(s.ledger).toEqual(E.newGame(1, { rivals: false }).ledger);
    expect(s.founder!.run).toMatchObject({ putIn: K.startingInjection });
    expect([s.founder!.run.grant, s.founder!.run.freeIn, s.founder!.run.entryTaxPaid, s.founder!.taxedCash]).toEqual(Array(4).fill(undefined));
    expect(quiet.ledger).toEqual(before.rivals![0].ledger);
    E.advance(s, 14);
    sound(s);
  });
  it('pays another player\'s company its part of the bonds it holds', () => {
    const s = played({ args: () => [] }), quiet = s.rivals![0], b = s.capital!.bonds.find((x) => x.issuer === E.keyOf(s))!, part = 50_000_00;
    E.clearHeldBonds(s);
    quiet.kind = 'human';
    E.post(quiet.ledger, { bondsHeld: part, cash: -part }, quiet.cf, 'investing');
    b.held.pool -= part; b.poolCost -= part; b.held.companies = { [QUIET]: part }; s.capital!.pool.cash += part;
    quiet.bondsOwned = { [b.id]: { face: part, cost: part } };
    sound(s);
    const cash = quiet.ledger.cash;
    expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull();
    sound(s);
    expect(quiet.ledger.cash).toBeGreaterThan(cash);
    expect(quiet.bondsOwned).toBeUndefined();
    E.advance(s, 4);
    sound(s);
  });
  it('brings the first days back, which a reset does not', () => {
    const s = settled(), reset = copy(s);
    expect(E.welcomeLeft(s)).toBe(0);
    E.resetCompany(reset);
    expect(E.welcomeLeft(reset)).toBe(0);
    E.wipeAccount(s, { confirmName: 'Old Works' });
    expect(E.welcomeLeft(s)).toBe(K.welcomeTicks);
    E.build(s, 'M4', 0);
    expect(E.finishNow(s, { kind: 'building', id: s.facilities[0].id })).toBeNull();
  });
  it('needs the exact name, and is refused again for thirty days', () => {
    const s = settled(), before = copy(s);
    for (const confirmName of ['old works', 'Old Works ', '', E.DEFAULT_COMPANY_NAME]) expect(E.wipeAccount(s, { confirmName })).toMatch(/exactly/);
    expect(s).toEqual(before);
    expect(E.wipeAccount(s, { confirmName: 'Old Works' })).toBeNull();
    const again = copy(s), name = { confirmName: E.DEFAULT_COMPANY_NAME };
    expect(E.wipeAccount(s, name)).toMatch(/120 weeks left/);
    expect(s).toEqual(again);
    s.account!.lastWipeTick = s.tick - K.wipeEveryTicks + 1;
    expect(E.wipeAccount(s, name)).toMatch(/1 week left/);
    s.account!.lastWipeTick = s.tick - K.wipeEveryTicks;
    expect(E.wipeAccount(s, name)).toBeNull();
    expect(s.account!.wipes).toBe(2);
    sound(s);
  });
});
