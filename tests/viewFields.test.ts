/**
 * The figures the sandbox works out on its screens and the server sends to the live app. Each is compared with what the sandbox would show for the
 * same world: where a screen works a figure out itself, its lines are repeated here (`src/app/App.tsx` unless it says otherwise).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { K } from '../src/data/constants.ts';
import { FEATURE_RULES } from '../src/data/features.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { priceRoom } from '../src/data/retail.ts';
import { TRANSPORT } from '../src/data/transport.ts';
import * as E from '../src/engine/index.ts';
import type { Facility, GameState } from '../src/engine/index.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import { plainWords } from '../src/server/words.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import type { Args } from '../src/server/orders/registry.ts';
import type { PreviewName, PreviewResults } from '../src/shared/api.ts';
import { companyStatements, companyView, PAST, pastStatements, playerView, publicView } from '../src/server/views/index.ts';
import { byName, pair, week } from './freezeWorld.ts';
import { at, fresh, KINDS, labAtWork, QUIET, researchLot, researchOnOffer } from './orderCases.ts';

const small = (): GameState => fresh({ args: () => [] });
const own = (s: GameState, staged?: GameState) => playerView(s, staged).me;
const site = (s: GameState, id: ProductId) => own(s).facilities.find((f) => f.id === at(s, id).id)!;
const ask = <N extends PreviewName>(s: GameState, name: N, args: Args): PreviewResults[N] => runPreview(PREVIEWS[name], E.cloneWorld(s), args) as PreviewResults[N];
/** As the sandbox prints a share, and as a view sends it. */
const pct = (x: number, d = 0): string => (x * 100).toFixed(d);

let s: GameState;
beforeAll(() => { s = small(); });

describe('FIN: our own earlier periods', () => {
  it('are the closes of our books one after another, newest first, from the one before the current', () => {
    const c = small();
    while (c.tick < 251) E.advanceTick(c);
    const end = 248, { statements } = own(c).money;
    for (const [report, n, most] of [['month', 4, 12], ['quarter', 12, 8], ['year', 48, 4]] as const) {
      const { past } = pastStatements(c, report);
      expect([past.length, PAST[report]]).toEqual([most, most]);
      expect(past[0]).toEqual(statements[report].prior);
      past.forEach((p, i) => {
        const to = end - n * (i + 1), a = c.history.find((h) => h.tick === to - n)!, b = c.history.find((h) => h.tick === to)!;
        expect([p.fromTick, p.toTick, p.income.revenue, p.balance.cash]).toEqual([to - n, to, a.ledger.revenue - b.ledger.revenue, b.ledger.cash]);
        expect(p.balance.totalAssets).toBe(p.balance.totalLiabilities + p.balance.equity);
      });
      expect(pastStatements(c, report, 2).past).toEqual(past.slice(0, 2));
      expect(pastStatements(c, report, 999).past).toEqual(past);
    }
  });
  it('are as many as there are while the books are young', () => {
    const c = E.newGame(3, { rivals: false }), many = () => (['month', 'quarter', 'year'] as const).map((r) => pastStatements(c, r).past.length);
    expect(many()).toEqual([0, 0, 0]);
    E.advance(c, 7); expect(many()).toEqual([0, 0, 0]);
    E.advance(c, 1); expect(many()).toEqual([1, 0, 0]);
    E.advance(c, 16); expect(many()).toEqual([5, 1, 0]);
  });
});

describe('FIN: what was spent on each building', () => {
  /** `driversOf`, 'Cash from investing', whose amounts are below zero. */
  function sandbox(c: GameState, f: Facility, n: number): number | null {
    const end = Math.floor(c.tick / 4) * 4, per = end >= n ? { from: end - n, to: end } : { from: 0, to: c.tick };
    const snapAt = (tick: number) => { let best = c.history[0]; for (const h of c.history) if (h.tick <= tick) best = h; return best; };
    const a = snapAt(per.from), b = snapAt(per.to), start = a.books ?? (a.tick === 0 ? {} : undefined);
    if (!start || (per.to !== c.tick && !b.books)) return null;
    return (per.to === c.tick ? f.book : b.books![f.id] ?? 0) - (start[f.id] ?? 0);
  }
  it('is the sandbox\'s figure for each period', () => {
    const c = small();
    expect(E.upgrade(c, at(c, 'F18').id)).toBeNull();
    E.advance(c, 4 - (c.tick % 4));
    for (const f of c.facilities) { const v = own(c).facilities.find((x) => x.id === f.id)!; expect([v.results.month.spent, v.results.quarter.spent, v.results.year.spent]).toEqual([4, 12, 48].map((n) => sandbox(c, f, n))); }
    expect(own(c).facilities.some((f) => f.results.month.spent! > 0)).toBe(true);
  });
  it('covers a company in its first month, and says so when a save did not keep it', () => {
    const c = E.newGame(3, { rivals: false, personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 });
    expect(E.build(c, 'F18', 0)).toBeNull();
    E.advanceTick(c);
    expect(own(c).facilities[0].results.month.spent).toBe(c.facilities[0].book);
    const old = small(); for (const h of old.history) delete h.books;
    expect(own(old).facilities[0].results.month.spent).toBeNull();
  });
});

describe('FUNDING', () => {
  it('says what the line is drawn on and what household savings have left', () => {
    const f = own(s).funding;
    expect(f.lineOn).toEqual({ assets: Math.round(E.siteWorth(s)), stock: s.ledger.inventory });
    expect(f.savingsLeft).toBe(E.poolView(s)!.weekLeft);
  });
  it('marks a bond that is overdue', () => {
    const c = small(), b = E.bondsOf(c)[0];
    expect(own(c).funding.borrowed.map((x) => x.overdue)).toEqual(own(c).funding.borrowed.map((x) => (x.kind === 'bond' ? 0 : null)));
    c.capital!.bonds.find((x) => x.id === b.id)!.overdue = 123_45;
    expect(own(c).funding.borrowed.find((x) => x.id === b.id)!.overdue).toBe(E.bondsOf(c)[0].overdue);
    expect(own(c).funding.borrowed.find((x) => x.id === b.id)!.overdue).toBe(123_45);
  });
  it('previews paying a bond back early and the sale of a bond held', () => {
    const b = E.bondsOf(s)[0], { principal, interest, premium, total, refusal } = E.bondCallPreview(s, b.id)!, held = E.heldBondsOf(s)[0], q = E.heldBondQuote(s, held.id, held.face);
    expect(ask(s, 'bondCall', { id: b.id })).toMatchObject({ principal, interest, premium, total, refusal });
    expect(ask(s, 'heldBondSale', { id: held.id, face: held.face })).toMatchObject({ cash: q.cash, refusal: q.error });
  });
});

describe('the previews of taxes and share deals', () => {
  it('tell the tax due, the cash after it and what is short, as paying it does', () => {
    expect(ask(s, 'payTaxes', {})).toMatchObject({ refusal: E.payTaxes(small()), due: 0, cashShort: 0, companyCashAfter: s.ledger.cash });
    const c = small(), owe = (due: number): void => { E.post(c.ledger, { incomeTax: due, taxesDuePriorYear: -due }); };
    owe(1000_00);
    const paid = E.cloneWorld(c); expect(E.payTaxes(paid)).toBeNull();
    expect(ask(c, 'payTaxes', {})).toMatchObject({ refusal: null, due: 1000_00, cashShort: 0, fromCredit: 0, companyCashAfter: paid.ledger.cash });
    owe(c.ledger.cash);
    const short = ask(c, 'payTaxes', {});
    expect(short).toMatchObject({ refusal: E.payTaxes(E.cloneWorld(c)), cashShort: 1000_00, companyCashAfter: -1000_00, creditAvailable: E.creditAvailable(c) });
    expect(short.refusal).not.toBeNull();
    const line = E.cloneWorld(c); expect(E.payTaxes(line, { credit: 1000_00 })).toBeNull();
    expect(ask(c, 'payTaxes', { credit: 1000_00 })).toMatchObject({ refusal: null, fromCredit: 1000_00, companyCashAfter: line.ledger.cash });
  });
  it('tell how many shares there are afterwards', () => {
    const c = fresh({ args: () => [], listed: true }), had = E.listingOf(c)!.shares, after = (act: (x: GameState) => string | null): number => { const x = E.cloneWorld(c); expect(act(x)).toBeNull(); return E.listingOf(x)!.shares; };
    expect(ask(c, 'newShares', { n: 1000 })).toMatchObject({ refusal: null, sharesAfter: after((x) => E.followOn(x, 1000)) });
    expect(ask(c, 'ownShareSale', { n: 1000 })).toMatchObject({ refusal: null, sharesAfter: after((x) => E.sellFounderShares(x, 1000)) });
    expect(ask(c, 'tender', { n: 100, premium: 0.2 })).toMatchObject({ refusal: null, sharesAfter: after((x) => E.buyback(x, 100, 0.2)) });
    expect([after((x) => E.followOn(x, 1000)), after((x) => E.buyback(x, 100, 0.2))]).toEqual([had + 1000, had - 100]);
    expect(ask(small(), 'newShares', { n: 1000 }).sharesAfter).toBeNull();
  });
});

describe('the steps of the settings', () => {
  const app = readFileSync('src/app/App.tsx', 'utf8'), r = catalogOf(E.worldOf(E.newGame(1, { rivals: false }))).rules.settings;
  it('are those of the sandbox\'s own buttons', () => {
    const buttons: [keyof typeof r, string, (step: number) => string][] = [
      ['inputWeeks', 'step', (n) => `E.setParWeeks(s, id, weeks + ${n})`], ['stockWeeks', 'step', (n) => `E.setStockWeeks(s, id, weeks + ${n})`], ['askOffset', 'step', (n) => `E.setAskOffset(s, id, shown + ${n})`],
      ['askOffset', 'step', (n) => `E.setCityAskOffset(s, id, city, v + ${n})`], ['shelfMarkup', 'step', (n) => `E.setShelf(s, id, { markup: markup + ${n} })`], ['directMarkup', 'step', (n) => `E.setDirect(s, id, { markup: markup + ${n} })`],
      ['quality', 'step', (n) => `minQ: (lim.minQ ?? 0) + ${n} }`], ['quality', 'step', (n) => `minQ: (f.machineMinQ ?? 0) + ${n} }`], ['replaceBelow', 'step', (n) => `E.setReplaceBelow(s, f.id, below + ${n})`],
      ['marketing', 'step', (n) => `E.setMarketing(s, id, budget + ${n / 100}_00)`], ['soilSpend', 'step', (n) => `const step = Math.max(${n / 100}_00, Math.round(hold`], ['staff', 'step', (n) => `{ staffPct: staff + ${n} }`],
      ['softwareSeats', 'step', (n) => `E.setSaas(s, f.id, (f.saasPct ?? 0) + ${n})`], ['upkeep', 'step', (n) => `Math.round(f.maintFloor * ${Math.round(1 / n)} + 1) / ${Math.round(1 / n)} }`], ['soilFloor', 'step', (n) => `Math.round(floor * ${Math.round(1 / n)} + 1) / ${Math.round(1 / n)} :`],
      ['machinesWanted', 'step', (n) => `E.setMachineWant(s, f.id, want + ${n})`], ['askPrice', 'stepShare', (n) => `const step = Math.max(1, Math.round(RECIPES[id].referenceUnitPriceCents * ${n}));`],
      ['unitPrice', 'stepShare', (n) => `const step = Math.max(1, Math.round(RECIPES[inp].referenceUnitPriceCents * ${n}));`], ['unitPrice', 'stepShare', (n) => `{ price: fixed * ${1 + n} }`], ['unitPrice', 'stepShare', (n) => `step = Math.max(1, Math.round(def.referenceUnitPriceCents * ${n}));`],
      ['machinePrice', 'stepShare', (n) => `pstep = Math.max(1, Math.round(RECIPES[oem].referenceUnitPriceCents * ${n}));`],
    ];
    for (const [key, field, press] of buttons) { const n = (r[key] as Record<string, unknown>)[field] as number; expect(app.includes(press(n)), `${key}: ${press(n)}`).toBe(true); }
    expect(readFileSync('src/app/Funding.tsx', 'utf8')).toContain(`label="At most" note={\`\${usd(v.drawn)} of it is used\`} value={n} set={setN} step={Math.max(${r.autoCredit.step / 100}, niceStep(n))}`);
    expect(readFileSync('src/app/Research.tsx', 'utf8')).toContain(`Math.round(RECIPES[id].referenceUnitPriceCents * ${r.royalty.stepShare})`);
    expect(readFileSync('src/app/Research.tsx', 'utf8')).toContain(`(least ?? 0) + ${r.researchQuality.step})`);
    // The step of a stock target goes by the good: both screens take it from `stepFor` in `src/stock/parts.tsx`.
    expect(Object.keys(r).filter((k) => k !== 'autoCredit' && k !== 'royalty' && k !== 'researchQuality' && k !== 'stockTarget' && !buttons.some(([key]) => key === k))).toEqual([]);
  });
});

describe('MKTS', () => {
  const GOODS = ALL_PRODUCT_IDS.filter((id) => !isLab(id));
  it('leaves out research, which is no good and has no market', () => expect(Object.keys(publicView(E.worldOf(s)).market.products).sort()).toEqual([...GOODS].sort()));
  it('has the reference price of every product, the same for all', () => {
    const { products } = publicView(E.worldOf(s)).market;
    for (const id of GOODS) expect(products[id].reference).toBe(RECIPES[id].referenceUnitPriceCents);
  });
  it('has the price in the cheapest and the dearest city, and no more than the prices by city beside it', () => {
    const c = small(), w = E.worldOf(c);
    E.advance(c, 4);
    let some = 0;
    for (const id of GOODS) {
      const p = publicView(w).market.products[id], at = w.cities!.map((x) => E.priceIn(c, id, x.id)), low = Math.min(...at), high = Math.max(...at);
      expect(p.cityRange, id).toEqual(low === high ? null : { low, high }); // what `priceIn` says on the sandbox's rows
      if (p.cityRange) { some++; expect(p.cityPrices).toEqual(expect.arrayContaining([low, high])); } else expect(new Set(p.cityPrices ?? []).size).toBeLessThan(2);
    }
    expect(some).toBeGreaterThan(0); expect(some).toBeLessThan(ALL_PRODUCT_IDS.length);
    w.market.cityPrice = { F18: w.cities!.map(() => 500) };
    expect([publicView(w).market.products.F18.cityRange, publicView(w).market.products.M17.cityRange]).toEqual([null, null]);
  });
  it('has what a level of a port or airfield can do, as its quote gives it', () => {
    for (const t of catalogOf(E.worldOf(s)).rules.freight.terminals) { expect(t.levelRoom).toBe(E.terminalQuote(s, t.kind, 0, 1).capacity); expect(t.levelRoom).toBe(TRANSPORT.terminals[t.kind].capacityCents); }
  });
  it('marks what has no quality', () => {
    for (const p of catalogOf(E.worldOf(s)).products) expect(p.graded).toBe(RECIPES[p.id].qualityModel !== 'QUALITYLESS_CAPACITY');
    expect(catalogOf(E.worldOf(s)).products.find((p) => p.id === 'E3')!.graded).toBe(false);
  });
});

describe('the company page of a young company', () => {
  /** As JSON carries it: no zero below zero. */
  const sent = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const page = (c: GameState, x: GameState) => { const r = companyStatements(E.worldOf(c), c, E.keyOf(x)); if (r.code) throw new Error(r.refusal); return r.soFar; };
  it.each([0, 3, 4, 7, 8, 20, 48, 52])('has the months there are at week %i, as the sandbox', (week) => {
    const c = E.newGame(3), x = c.rivals![0];
    E.advance(c, week);
    const theirs = sent(E.companyStatements(c, E.keyOf(x))), summary = sent(E.companySummary(c, E.keyOf(x))!.books), mine = page(c, x), opening = companyView(x).summary!.opening;
    if (week < 4) { expect([theirs, mine, opening]).toEqual([null, null, null]); return; }
    expect(mine).toMatchObject({ monthsCovered: theirs!.monthsCovered, sinceFounding: theirs!.sinceFounding, dividends: theirs!.dividends, openingBalance: theirs!.priorBalance });
    expect(mine!.statement).toEqual({ fromTick: theirs!.year.fromTick, toTick: theirs!.year.toTick, income: theirs!.year.income, balance: theirs!.year.balance, cashFlow: theirs!.year.cash });
    expect(mine!.changes).toEqual({ month: theirs!.priorMonth !== null, year: summary!.priorYear !== null });
    // From the second month on, the month before is in the summary itself.
    if (week < 8) expect(opening).toEqual(summary!.priorBalance); else { expect(opening).toBeNull(); expect(companyView(x).summary!.prior).toMatchObject(summary!.priorBalance!); }
  });
  it('stays shut for a private company', () => {
    const c = small(); E.listingOf(c.rivals![0])!.public = false;
    expect(companyStatements(E.worldOf(c), c, QUIET)).not.toHaveProperty('soFar');
    expect(companyView(c.rivals![0]).summary).toBeNull();
  });
});

describe('the page of a building', () => {
  it('has our own research where research counts for what we make, and no line elsewhere', () => {
    const c = small(), research = () => own(c).research;
    expect(research()).toEqual({});
    c.research = { M17: 1, F1: 1 }; E.resettleResearch(E.worldOf(c));
    expect(research()).toEqual(Object.fromEntries((['F1', 'M17'] as ProductId[]).map((id) => [id, { quality: 100, weight: E.researchShare(c, id), share: 0, history: [] }])));
    E.settleResearch(E.worldOf(c), 'M17', new Map([[c.rivals![0], 3]])); // somebody else is far ahead: our own number is all that tells
    expect(research().M17).toEqual({ quality: 33, weight: E.researchWeightOf('M17'), share: 0, history: [] });
    // The weeks behind it, and our part of the last of them only when there was one.
    const weeks = [{ tick: c.tick - 1, own: 30, share: 20 }, { tick: c.tick, own: 33, share: 40 }];
    c.researchLog = { M17: weeks }; expect(research().M17).toMatchObject({ share: 40, history: weeks });
    c.researchLog = { M17: weeks.slice(0, 1) }; expect(research().M17).toMatchObject({ share: 0, history: weeks.slice(0, 1) });
  });
  it('has the standard, prestige and clearance of what sells to households, and nothing of them elsewhere', () => {
    const c = small(), f = at(c, 'C5'), view = () => own(c).facilities.find((x) => x.id === f.id)!.prestige!;
    for (const x of own(c).facilities) expect(x.prestige?.kind ?? null, x.recipe).toBe(E.homeSeller(c.facilities.find((y) => y.id === x.id)!));
    f.prestige = { now: 71.2345, std: 74.56, low: 'M22', log: [{ tick: c.tick - 1, now: 71.0555, std: null }, { tick: c.tick, now: 71.2345, std: 74.56, low: 'M22' }], sold: { M22: [[1000, 9900]] }, cleared: { T7: { units: 2000, revenue: 9001 } } };
    for (const id of ['M22', 'T7', 'T8'] as const) c.inv[id] = { qty: 0, cost: 0, quality: 50 };
    expect(view()).toEqual({ kind: 'store', now: 71.2, standard: 74.6, lowest: 'M22', room: Number((priceRoom(71.2345) - 1).toFixed(2)), history: [{ tick: c.tick - 1, now: 71.1, standard: null }, { tick: c.tick, now: 71.2, standard: 74.6 }],
      clearance: { below: null, goods: [{ product: 'T7', quality: null, units: 2000, revenue: 9001, price: 4501 }] } });
    c.inv.M22 = { qty: 500, cost: 100, quality: 41.26 }; expect(E.setClearance(c, f.id, 45)).toBeNull();
    expect(view().clearance).toEqual({ below: 45, goods: [{ product: 'M22', quality: 41.3, units: 0, revenue: 0, price: null }, { product: 'T7', quality: null, units: 2000, revenue: 9001, price: 4501 }] });
    // The line stands beside our own limit, which stays as it was set, and the offers are judged by both.
    expect(E.setBuyLimit(c, 'C5', 'M22', { minQ: 20 })).toBeNull();
    const row = () => own(c).buying.find((b) => b.building === 'C5')!.inputs.find((i) => i.product === 'M22')!;
    expect(row()).toMatchObject({ minQ: 20, floor: 45 });
    for (const o of row().offers) if (o.quality! < 45) expect(o.inReach).toBe(false);
    expect(own(c).buying.filter((b) => b.building !== 'C5').every((b) => b.inputs.every((i) => i.floor === null))).toBe(true);
    f.buildTicksLeft = 2; expect(own(c).facilities.find((x) => x.id === f.id)).toMatchObject({ prestige: null, clearBelow: 45 });
  });
  it('says of a lab what it works on and what a week of that adds, and of no other building', () => {
    const c = small(); expect(E.build(c, 'T14', 0)).toBeNull();
    const f = at(c, 'T14'), view = () => own(c).facilities.find((x) => x.id === f.id)!; f.buildTicksLeft = 0; f.machines = [{ n: E.normalMachines('T14', 1), q: 50 }]; f.laborFill = 1;
    expect([view().lab, view().staffHint]).toEqual([{ product: null, perWeek: null }, 'right']);
    expect(E.setResearch(c, f.id, 'M17')).toBeNull();
    expect(view().lab).toEqual({ product: 'M17', perWeek: E.researchOf(c, 'T14', E.capacityOf(f, c.tick + 1), 'M17') });
    expect(view().lab!.perWeek).toBeGreaterThan(0);
    expect(own(c).facilities.filter((x) => x.recipe !== 'T14').every((x) => x.lab === null)).toBe(true);
  });
  it('has the licences we offer and those we could use, with all that our own side of them tells and nothing of the others', () => {
    const c = fresh({ args: () => [], prepare: labAtWork }), [x] = c.rivals!.filter((r) => r.founder), view = () => own(c).licences;
    c.research = { M17: 0.4 }; E.resettleResearch(E.worldOf(c)); c.research = { M17: 0.4 };
    const most = E.mostRoyalty('M17');
    expect(view().offered).toEqual({ M17: { why: 'notOffered', royalty: null, most, coverage: E.coverageOf(c, 'M17'), ready: true, lastWeek: null, total: { units: 0, income: 0 } } });
    expect(Object.keys(view().taken).sort()).toEqual([...new Set(c.facilities.map((f) => f.recipe).filter(E.canResearch))].sort());
    expect(view().taken.M17).toEqual({ why: 'noLimit', last: null, total: { units: 0, paid: 0 }, maxRoyalty: null, minQuality: null, most, quality: 40, made: null, units: 0, paid: 0, from: [], offers: [] });
    E.policyOf(c, 'M17').royalty = 300; expect(E.setLicenceLimits(c, 'M17', { maxRoyalty: 900, minQuality: 30 })).toBeNull();
    c.royalties = { M17: { units: 9000, income: 2700, week: { tick: c.tick, cover: 5000, used: 4000, units: 2000, income: 600 } } };
    expect(view().offered.M17).toMatchObject({ royalty: 300, lastWeek: { coverage: 5000, used: 4000, units: 2000, income: 600 }, total: { units: 9000, income: 2700 } });
    expect(view().offered.M17.why).toBeNull(); c.royalties.M17!.week!.tick--; expect(view().offered.M17).toMatchObject({ lastWeek: null, why: 'notTaken' });
    const plain = own(c).facilities.find((f) => f.recipe === 'M17')!.ground!.unitCost!;
    expect(view().taken.M17.why).toBe('noOffer'); c.licensedIn = { M17: { units: 7000, paid: 5600, last: { tick: c.tick, units: 1000, paid: 800 } } }; expect(view().taken.M17.why).toBe('ended');
    c.licences = { M17: { tick: c.tick, made: 4000, quality: 55, used: [{ from: x ? E.keyOf(x) : 'c99', units: 1000, quality: 100, royalty: 800, paid: 800 }] } };
    expect(view().taken.M17).toEqual({ why: null, last: { tick: c.tick, units: 1000, paid: 800 }, total: { units: 7000, paid: 5600 }, maxRoyalty: 900, minQuality: 30, most, quality: 55, made: 4000, units: 1000, paid: 800, offers: [], from: [{ company: x ? { id: E.keyOf(x), name: E.nameOf(x) } : null, quality: 100, royalty: 800, units: 1000, paid: 800 }] });
    // What it cost is spread over all that was made, and is part of what a unit costs.
    const cost = own(c).facilities.find((f) => f.recipe === 'M17')!.ground!.unitCost!;
    expect([plain.royalty, cost.royalty, cost.total! - plain.total!, plain.left! - cost.left!]).toEqual([0, 200, 200, 200]);
  });
  it('has research for sale as the sandbox lists it, with what ours is worth, costs and stands for in the books', () => {
    const c = fresh({ args: () => [], prepare: researchOnOffer }), view = () => own(c).researchSale, seller = c.rivals!.find((x) => x.research)!;
    expect(view()).toEqual({ own: {}, offers: [{ product: 'M17', company: { id: E.keyOf(seller), name: E.nameOf(seller) }, quality: 100, price: 40_000_00 }], lots: [] });
    E.post(c.ledger, { cash: 50_000_00, paidIn: -50_000_00 }, c.cf, 'financing');
    expect(applyOrder(c, { type: 'buyResearch', args: { product: 'M17', seller: E.keyOf(seller), price: 40_000_00 } })).toBeNull(); expect(E.offerResearch(c, 'M17', 90_000_00)).toBeNull();
    const weekly = Math.ceil(40_000_00 / (K.research.boughtLifeYears * K.ticksPerYear));
    expect(view()).toEqual({ own: { M17: { ask: 90_000_00, worth: E.researchWorth(c), cost: 40_000_00, book: 40_000_00, weekly } }, offers: [], lots: [] });
    expect(own(c).money.statements.toDate.balance.research).toBe(40_000_00); expect(E.researchWorth(c)).toBe(Math.floor(K.research.salvageShare * 40_000_00));
    const d = fresh({ args: () => [], prepare: researchLot }), lot = E.worldOf(d).researchLots![0]; expect(E.bidResearch(d, lot.id, lot.least + 5)).toBeNull();
    expect(own(d).researchSale.lots).toEqual([{ id: lot.id, product: 'M17', quality: 100, least: lot.least, weeksLeft: lot.closes - d.tick, bid: lot.least + 5 }]);
  });
  it.each(KINDS)('%s: hours, room, hint, software, climate and the next slot', (id) => {
    const f = at(s, id), v = site(s, id), auto = E.automationOf(f), staff = E.staffPctOf(f), pay = (p: number) => E.estimate(s, id, f.level, p, false, auto, f.city ?? 0).pretax;
    expect(v.hoursPerUnit.now.toFixed(1)).toBe((E.hoursPerUnit(id, auto) / (f.laborValue ?? 1)).toFixed(1));
    expect(v.hoursPerUnit.normal.toFixed(1)).toBe(E.hoursPerUnit(id, auto).toFixed(1));
    expect([v.space.floor.toFixed(1), v.space.employees.toFixed(1), v.space.hours.toFixed(0)]).toEqual([(E.floorAreaM2(id, f.level) * E.countOf(f)).toFixed(1), E.maxEmployees(f).toFixed(1), E.maxWeeklyHours(f).toFixed(0)]);
    expect(v.staffHint).toBe(pay(staff + 10) > pay(staff) ? 'more' : pay(staff - 10) > pay(staff) ? 'fewer' : 'right');
    expect(v.seatCost).toBe(E.usesComputers(id) ? Math.round(E.buyUnitPrice(s, 'T13') / 100) : null);
    expect(v.climate).toEqual(RECIPES[id].agriculture ? { suits: E.climateSuits(s, id, f.city ?? 0), penalty: Number((1 - E.fitOf(s, f)).toFixed(2)) } : null);
    expect(v.seasonDemand).toBe(id === E.POWER ? Number(E.seasonalDemand(E.POWER, s.tick + 1).toFixed(2)) : null);
    const slots = E.featureSlots(f.level);
    expect(v.nextSlotAt).toBe(slots < FEATURE_RULES.slotsMax ? 1 + (slots - FEATURE_RULES.slotsBase + 1) * FEATURE_RULES.levelsPerSlot : null);
  });
  it('counts automation and being over the cap in the hours a unit takes', () => {
    const c = small(), f = at(c, 'M17'); f.automation = 2; f.laborValue = 0.5;
    expect(site(c, 'M17').hoursPerUnit).toEqual({ now: Number((E.hoursPerUnit('M17', 2) * 2).toFixed(1)), normal: Number(E.hoursPerUnit('M17', 2).toFixed(1)) });
    f.features = [{ id: 'dedicatedLine', ticksLeft: 0, v: 0 }];
    expect(site(c, 'M17').hoursPerUnit.normal).toBe(Number((E.hoursPerUnit('M17', 2) * FEATURE_RULES.dedicatedHours).toFixed(1)));
  });
  it('tells the season\'s demand for power, in winter as in summer', () => {
    const c = small(), seen = new Set<number>();
    for (let n = 0; n < 4; n++) { expect(site(c, 'E3').seasonDemand!.toFixed(2)).toBe(E.seasonalDemand(E.POWER, c.tick + 1).toFixed(2)); seen.add(site(c, 'E3').seasonDemand!); E.advance(c, 12); }
    expect(seen.size).toBeGreaterThan(1);
  });
  it('tells how much a poor climate takes off', () => {
    const c = small(), f = at(c, 'F1'), bad = (c.cities ?? []).map((x) => x.id).find((i) => E.climateYield(c, 'F1', i) < 1);
    if (bad === undefined) c.cities![f.city ?? 0].climate = (['TEMPERATE', 'CONTINENTAL', 'MEDITERRANEAN', 'SUBTROPICAL', 'TROPICAL', 'ARID_IRRIGATED'] as const).find((x) => !RECIPES.F1.agriculture!.suitableClimates.includes(x));
    else f.city = bad;
    delete f.legacyClimate;
    const { suits, penalty } = site(c, 'F1').climate!;
    expect([suits, pct(penalty)]).toEqual([false, pct(1 - E.fitOf(c, f))]);
    expect(penalty).toBeGreaterThan(0);
    f.legacyClimate = true;
    expect(site(c, 'F1').climate).toEqual({ suits: false, penalty: 0 });
  });
  it.each(KINDS)('%s: what one unit costs (`UnitCost`)', (id) => {
    const f = at(s, id), v = site(s, id).ground!.unitCost;
    if (id === 'C5') { expect(v).toBeNull(); return; }
    const units = E.capacityOf(f, s.tick + 1) / 1000, rows = tunedRecipes()[id].inputs.filter((i) => !i.optional || f.useOptional).map((i) => ({ product: i.productId, qty: i.qty, bid: E.buyUnitPrice(s, i.productId), cost: i.qty * E.buyUnitPrice(s, i.productId) }));
    const print = (x: number) => (x >= 100 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toFixed(3)), materials = rows.reduce((a, r) => a + r.cost, 0), labor = E.weeklyWages(f) / units, price = E.sellUnitPrice(s, id, f.lastQuality || K.marketQuality);
    expect(units).toBeGreaterThan(0);
    expect(v!.inputs.map((r) => [r.product, r.bid, r.cost])).toEqual(rows.map((r) => [r.product, r.bid, Math.round(r.cost)]));
    for (const [n, r] of v!.inputs.entries()) if (rows[n].qty >= 0.0005) expect(print(r.qty)).toBe(print(rows[n].qty));
    expect(v!).toMatchObject({ materials: Math.round(materials), total: Math.round(materials + labor), price, left: Math.round(price - materials - labor) });
    expect(v!.labor).toEqual({ hours: Number(print(E.weeklyHours(f) / units)) || v!.labor.hours, perHour: E.weeklyHours(f) > 0 ? Math.round(E.weeklyWages(f) / E.weeklyHours(f)) : null, cost: Math.round(labor) });
  });
  it('its machines on the market, with the price asked, what a dealer pays and where they could go back', () => {
    const c = small(), f = at(c, 'M17'); f.machines = [{ n: 2, q: 45 }]; E.poolMachines(f);
    expect(own(c).usedMachines).toEqual([]);
    expect(E.listMachines(c, f.id, 1)).toBeNull(); c.tick += 3;
    const x = c.usedMachines![0], [v] = own(c).usedMachines;
    expect(Object.keys(v).sort().join(' ')).toBe('ask book city from id into machines product quality tradeIn weeks');
    expect(v).toMatchObject({ id: x.id, product: 'M26', machines: 1, quality: 45, ask: E.valueOf(x.units, E.usedAsk(c, 'M26', 45)), tradeIn: E.usedTradeIn(c, x), weeks: 3, from: f.id, book: x.cost });
    expect(v.into).toContainEqual({ id: f.id, machines: 1, all: true, freight: 0 });
    expect(site(c, 'M17').machines!.groups[0].ask).toBe(E.machineAsk(c, f, 45));
    // Others see it only as an offer for a building that could buy it.
    expect(JSON.stringify(publicView(c))).not.toContain('usedMachines');
  });
  it('the wear of its machines, what upkeep undoes of it, and the hours each machine carries', () => {
    const f = at(s, 'M17'), m = site(s, 'M17').machines!;
    expect(E.machineCount(f)).toBeGreaterThan(0);
    expect(m.wear!.toFixed(2)).toBe((E.weeklyWear(f, 1) * K.marketQuality).toFixed(2));
    expect(pct(m.wearUndone)).toBe(pct(f.maintFloor * K.machineUpkeepMaxUndo));
    expect(pct(m.ratedHours!)).toBe(pct(E.machineHoursFactor(f)));
    expect(m.groups.map((g) => pct(g.ratedHours))).toEqual(f.machines!.map((g) => pct(E.machineHours(g.q))));
    const offers = E.inputOffers(s, RECIPES.M17.maintenanceOemId, f.city ?? 0);
    expect(offers.length).toBeGreaterThan(0);
    expect(m.offers.map((o) => pct(o.ratedHours!))).toEqual(offers.map((o) => pct(E.machineHours(o.quality))));
    const c = small(); at(c, 'M17').machines = [];
    expect(site(c, 'M17').machines).toMatchObject({ wear: null, ratedHours: null });
  });
  it('the soil of a farm (`LandControls`)', () => {
    const c = small(), f = at(c, 'F1'), care = () => site(c, 'F1').ground!.soilCare!;
    expect(pct(care().wearYear, 1)).toBe(pct(E.soilWearPerWeek('F1', f.site) * K.ticksPerYear, 1));
    const hold = () => E.soilUpkeepShare('F1') * (f.site / K.typicalSoil) * (E.capacityOf({ ...f, resting: false, paused: false }, c.tick + 1) / 1000) * E.priceOf(c, 'F1');
    expect(care()).toMatchObject({ holdCost: Math.round(hold()), yieldLost: 0 });
    f.soil = 0;
    expect(E.soilYield(f)).toBeLessThan(0.999);
    expect(pct(care().yieldLost)).toBe(pct(1 - E.soilYield(f)));
    f.paused = true;
    expect(care().holdCost).toBe(Math.round(hold()));
    expect(site(c, 'M1').ground!.soilCare).toBeNull();
  });
});

describe('OPS, LAND', () => {
  /** The small world with a find taken and bought, and up for sale. */
  function landed(): GameState {
    const c = small(), x = c.surveys![0];
    expect(E.reviewSurvey(c, [{ id: x.id, tenure: 'buy' }])).toBeNull();
    c.plots!.at(-1)!.find!.reserve = Math.round(E.averageReserve('F1', 1) * 1.5);
    expect(E.askForPlot(c, c.plots!.at(-1)!.id, 90_000_00)).toBeNull();
    return c;
  }
  it('tells what empty land cost and would bring, its deposit and survey fee (`HeldPanel`)', () => {
    const c = landed(), rows = E.landView(c, 0).holdings, v = own(c).land.holdings;
    expect(rows.filter((r) => r.use.kind === 'empty').length).toBeGreaterThan(1);
    expect(v.map((r) => r.empty)).toEqual(rows.map((r) => {
      const p = r.use.kind === 'empty' ? c.plots!.find((x) => x.id === r.use.id)! : null;
      return p && { cost: p.cost, cityPays: E.saleProceeds(r.worth), refund: r.refund, fee: r.fee, deposit: p.find?.reserve === undefined ? null : p.find.reserve / E.averageReserve(p.find.recipe, 1) };
    }));
    expect(v.some((r) => r.empty && r.empty.fee! > 0 && r.empty.deposit === 1.5)).toBe(true);
  });
  it('leaves out what rented land does not bring', () => {
    const c = small();
    expect(E.buyPlot(c, 0, 'downtown', 5, 'rent')).toBeNull();
    expect(own(c).land.holdings.find((r) => r.use.kind === 'empty' && r.bought === 0)!.empty).toMatchObject({ cost: 0, cityPays: null, refund: null });
  });
  it('tells the tax on a find left empty', () => {
    const c = small();
    expect(own(c).land.found.map((x) => x.idleTax)).toEqual(E.landView(c, 0).found.map((x) => x.idleTax));
    expect(E.reviewSurvey(c)).toBeNull();
    const listed = E.landView(c, 0).listed;
    expect(listed.length).toBeGreaterThan(0);
    expect(own(c).land.listed.map((x) => [x.id, x.idleTax])).toEqual(listed.map((x) => [x.id, x.idleTax]));
  });
  it('marks an offer as our own to us alone', () => {
    const c = landed();
    expect(E.joinWorld(c, { name: 'Second Street' })).toEqual(expect.any(Object));
    const [me, them] = E.humansOf(c), mine = playerView(me), theirs = playerView(them), id = me.plots!.at(-1)!.offerId!;
    expect(mine.land).toEqual(theirs.land);
    expect(Object.keys(mine.land.offers[0])).not.toContain('mine');
    expect(mine.me.land.offers).toEqual([{ id, mine: true, idleTax: null }]);
    expect(theirs.me.land.offers).toEqual([{ id, mine: false, idleTax: E.landView(them, 0).offers[0].idleTax }]);
    expect(mine.me.land.offers.map((o) => o.id)).toEqual(mine.land.offers.map((o) => o.id));
    // An offer that is only ordered is not on the list yet.
    const staged = E.cloneWorld(me);
    expect(applyOrder(staged, { type: 'askForPlot', args: { id: me.plots![0].id, price: 50_000_00 } })).toBeNull();
    expect(playerView(me, staged).me.land.offers).toEqual(mine.me.land.offers);
    // A frozen company's land is off the list.
    me.frozen = { reason: 'test' } as never;
    expect([playerView(me).land.offers, playerView(me).me.land.offers]).toEqual([[], []]);
  });
});

describe('our own prices', () => {
  const product = (c: GameState, id: ProductId) => own(c).products[id]!;
  it('has our price at the quality we make', () => {
    const c = small(), q = c.facilities.find((f) => f.recipe === 'M17' && f.lastQuality)?.lastQuality || K.marketQuality, ask_ = { quality: q, now: E.sellUnitPrice(c, 'M17', q) };
    expect(product(c, 'M17').ask).toEqual(ask_);
    expect(E.setAskOffset(c, 'M17', 0.07)).toBeNull();
    expect(product(c, 'M17').ask).toEqual(ask_); // what waits is in `me.waiting`
    expect(product(c, 'C5').ask).toBeNull(); // a store sells what others make
  });
  it('has the going shelf price at our quality', () => {
    const c = small(); c.inv.M17 = { qty: 5000, cost: 300_00, quality: 80 };
    const v = product(c, 'M17');
    expect(v.goingShelf).toBe(Math.round(E.shelfGoing(c, 'M17') * E.qualityMult('M17', 80)));
    expect(v.goingShelf).not.toBe(playerView(c).market.products.M17.shelfPrice);
    expect(product(c, 'M1').goingShelf).toBeNull();
  });
  it('has the margin of a store', () => {
    const c = small(); c.flows.C5 = { ...c.flows.C5!, norm: 4_321 }; c.flows.M17 = { ...c.flows.C5 };
    expect(product(c, 'C5').lastWeek!.margin).toBe(4_321);
    expect(product(c, 'M17').lastWeek!.margin).toBeNull(); // the same field of a product that is made says something else
  });
  it('has what a markup is taken on (`ShelfRow`)', () => {
    /** The sandbox's lines, for a good on our shelves. */
    const row = (c: GameState, id: ProductId) => {
      const set = E.policyOf(c, id).shelfMarkup ?? null;
      const h = c.inv[id], unit = E.shelfUnitPrice(c, id), cost = h && h.qty > 0 ? (h.cost * 1000) / h.qty : 0, made = c.facilities.some((f) => f.recipe === id);
      const basis = made ? E.sellUnitPrice(c, id, h?.quality ?? K.marketQuality) : cost > 0 ? cost : E.priceOf(c, id);
      return { basis: Math.round(basis), basisOf: made ? 'wholesale' : cost > 0 ? 'stock' : 'market', markup: set ?? (made || cost > 0 ? Math.round((unit / basis - 1) * 100) / 100 : null) };
    };
    const c = small(), goods = (Object.keys(own(c).products) as ProductId[]).filter((id) => own(c).products[id]!.shelf), bases = new Set<string>();
    expect(goods.length).toBeGreaterThan(0);
    const check = () => { for (const id of goods) { const v = product(c, id).shelf!; expect(v, id).toEqual(row(c, id)); bases.add(v.basisOf); } };
    check();
    for (const id of goods) { c.inv[id] = { qty: 7000, cost: 1000_00, quality: 70 }; E.policyOf(c, id).shelfMarkup = 0.3; }
    check();
    for (const id of goods) E.policyOf(c, id).shelfPrice = 9_000;
    check();
    for (const id of goods) delete c.inv[id];
    for (const id of goods) { const p = E.policyOf(c, id); delete p.shelfMarkup; delete p.shelfPrice; }
    check();
    c.facilities = c.facilities.filter((f) => !goods.includes(f.recipe)); check();
    for (const id of goods) c.inv[id] = { qty: 7000, cost: 1000_00, quality: 70 };
    check();
    expect([...bases].sort()).toEqual(['market', 'stock', 'wholesale'].filter((b) => bases.has(b)));
    expect(bases.has('stock') && bases.has('market')).toBe(true);
  });
});

describe('what we buy', () => {
  const shares = (c: GameState) => Object.fromEntries(Object.entries(playerView(c).me.products).flatMap(([id, p]) => (p!.boughtShare ? [[id, p!.boughtShare]] : [])));
  const play = (s: GameState, n: number, then?: () => void): void => { for (let i = 0; i < n; i++) { for (const c of E.humansOf(s)) for (const f of c.facilities) if (f.machines) f.machineWant = E.normalMachines(f.recipe, f.level); E.advanceTick(s); then?.(); } };
  /** The part as it comes out, before anything is shown: all persons' purchases of the last closed month over all that changed hands. */
  const parts = (s: GameState): [string, number][] => {
    const all = s.monthTraded!.closes.at(-1)!.units as Record<string, number>, sum: Record<string, number> = {};
    for (const c of E.humansOf(s)) for (const [id, n] of Object.entries(c.history.at(-1)!.bought ?? {})) sum[id] = (sum[id] ?? 0) + n;
    return Object.entries(sum).map(([id, n]) => [id, n / all[id]]);
  };
  const rich = { personalCash: 90_000_000_00, injection: 40_000_000_00, spans: 1000 };
  it('is told as a part of all that changed hands in the last closed month, and only to us', () => {
    const s = E.newGame(1, rich);
    expect(E.build(s, 'M17', 0)).toBeNull();
    play(s, 3);
    expect(shares(s)).toEqual({});
    play(s, 21);
    const end = s.history.at(-1)!, before = s.history.at(-2)!, got = shares(s), [was, now] = s.monthTraded!.closes;
    expect([s.tick, was.tick, now.tick]).toEqual([end.tick, before.tick, end.tick]);
    const ids = Object.keys(end.bought!);
    expect(ids.length).toBeGreaterThan(1);
    expect(Object.keys(got).sort()).toEqual(ids.sort());
    for (const id of ids as 'M1'[]) expect(got[id]).toEqual({ share: end.bought![id]! / now.units[id]!, was: was.units[id] ? (before.bought![id] ?? 0) / was.units[id]! : null, rough: false, roughBefore: false });
    // Every unit companies sold is in the total of its product once, whoever bought it.
    for (const id of ALL_PRODUCT_IDS.filter((x) => RECIPES[x].storable)) {
      const sold = E.companiesOf(s).reduce((a, c) => a + (c.history.at(-1)!.sales?.[id]?.units ?? 0), 0);
      if (E.computersOf(s).some((c) => c.facilities.some((f) => f.recipe === id))) expect(now.units[id] ?? 0, id).toBe(sold);
    }
    // The units are those of the weeks, imports and repairs by contract apart, and the running month changes nothing.
    const sum: Record<string, number> = {};
    for (let i = 0; i < 4; i++) { play(s, 1); if (i < 3) expect(shares(s)).toEqual(got); for (const [id, f] of Object.entries(s.flows)) if (f!.bought) sum[id] = (sum[id] ?? 0) + f!.bought; }
    for (const [id, n] of Object.entries(s.history.at(-1)!.bought!)) expect(n, id).toBeLessThanOrEqual(sum[id]);
    expect(s.history.filter((h) => h.bought)).toHaveLength(2);
    expect(E.computersOf(s).some((c) => c.monthBought || c.history.some((h) => h.bought))).toBe(false);
    E.resetCompany(s);
    expect([s.monthBought, shares(s)]).toEqual([{}, {}]);
  });
  it('is all of it for the only buyer, while makers that use their own count for nothing, and nothing for what we did not buy', () => {
    const s = E.newGame(1, rich);
    expect(E.build(s, 'F12', 0)).toBeNull();
    play(s, 60);
    const sellers = E.computersOf(s).filter((c) => c.history.at(-1)!.sales?.F4?.units), made = E.computersOf(s).reduce((a, c) => a + (c.flows.F4?.produced ?? 0), 0);
    expect(sellers.length).toBeGreaterThan(1);
    expect(made * 4).toBeGreaterThan(5 * s.monthTraded!.closes.at(-1)!.units.F4!);
    expect(E.boughtShare(s, 'F4')).toEqual({ share: 1, was: 1 });
    expect([E.boughtShare(s, 'F8'), E.boughtShare(s, 'F4')!.share]).toEqual([null, 1]);
  }, 60_000);
  it('adds up to 1 over several buyers', () => {
    const s = E.newGame(1, rich), b = E.newGame(2, { ...rich, rivals: false });
    b.id = E.takeCompanyId(s); b.founder!.id = E.takeFounderId(s); b.name = 'Second';
    E.addCompany(s, b); E.linkRealm(s);
    expect([E.build(s, 'F12', 0), E.build(b, 'F12', 0), E.build(b, 'F12', 0)]).toEqual([null, null, null]);
    play(s, 60);
    const mine = E.boughtShare(s, 'F4')!.share, theirs = E.boughtShare(b, 'F4')!.share;
    expect(mine).toBeGreaterThan(0.1);
    expect(theirs).toBeGreaterThan(mine);
    expect(mine + theirs).toBeCloseTo(1, 12);
  }, 60_000);
  it('counts what the exchange itself supplies, when nobody in the realm makes it', () => {
    const s = E.newGame(1, { ...rich, rivals: false });
    expect(E.build(s, 'F10', 0)).toBeNull();
    play(s, 24);
    const ids = Object.keys(s.history.at(-1)!.bought!) as ProductId[];
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) expect(E.boughtShare(s, id), id).toMatchObject({ share: 1 });
    expect(s.history.at(-1)!.sales![ids[0]]).toBeUndefined();
  });
  it('is never above 1, without a limit that hides it', () => {
    let months = 0, most = 0, least = 1;
    for (const seed of [1, 2]) {
      const s = E.newGame(seed, rich), manager = E.strategies.manager(true);
      for (let i = 0; i < 100; i++) {
        manager(s); play(s, 1);
        if (s.tick % 4 === 0) for (const [id, x] of parts(s)) { months++; most = Math.max(most, x); least = Math.min(least, x); expect(x, `${id} week ${s.tick}`).toBeLessThanOrEqual(1); expect(E.boughtShare(s, id as 'M1')?.share ?? 0).toBe(x); }
      }
    }
    expect(months).toBeGreaterThan(100);
    expect([most, least < 0.01]).toEqual([1, true]);
  }, 120_000);
});

describe('ME', () => {
  it('has the value of the company, listed or not, and how many were closed', () => {
    for (const c of [small(), fresh({ args: () => [], listed: true })]) expect(own(c).founder.wealth.companyValue).toBe(E.fairValue(c));
    expect(own(s).founder.wealth.companyValue).toBe(E.ipoPreview(s, { newShares: 0, founderShares: 0 }).fair);
    const c = small();
    expect(own(c).founder.closed).toBe(0);
    expect(E.resetCompany(c)).toBeNull();
    expect([own(c).founder.closed, E.founderOf(c).resets.length]).toEqual([1, 1]);
  });
  it('previews the effect of any course and the result of any plan for closing', () => {
    for (const k of E.courseView(s, 'MANUFACTURING_LOGISTICS').courses) {
      const { next } = E.courseView(s, 'MANUFACTURING_LOGISTICS', k.level);
      expect(ask(s, 'course', { domain: 'MANUFACTURING_LOGISTICS', level: k.level }).next ?? null).toEqual(next ?? null);
    }
    const weights = { workforce: 1, footprint: 2, vertical: 0 }, r = E.resetView(s, 0.5, weights);
    expect(ask(s, 'reset', { give: 0.5, weights })).toMatchObject({ payout: r.payout, points: r.points, given: r.given, tax: r.tax, pointsWhenReady: r.pointsWhenReady });
  });
});

describe('what is built', () => {
  const overhead = (c: GameState) => Math.round(E.complexity(c).adminRate * c.facilities.reduce((a, f) => a + E.weeklyWages(f), 0));
  /** `way` is the company with the order carried out; then the building opens with its whole crew. */
  const loads = (before: GameState, way: GameState, id: number) => {
    const then = E.cloneWorld(way), f = then.facilities.find((x) => x.id === id)!; f.buildTicksLeft = 0; f.laborFill = 1;
    if (!f.machines?.length) f.machines = [{ n: 1, q: 50 }]; // a building with no machine at all hires nobody
    const a = E.complexity(before), b = E.complexity(then);
    return { before: a.total, underWay: E.complexity(way).total, after: b.total, limit: b.cap, over: b.ratio > 1, dragBefore: E.adminRateAt(a.ratio), dragAfter: E.adminRateAt(b.ratio), adminBefore: overhead(before), adminAfter: overhead(then) };
  };
  it('previews the load a new building brings, as `estimate` reckons it, and its weeks', () => {
    const c = small(), before = JSON.stringify(c), v = ask(c, 'build', { recipe: 'M17', city: 0 }), then = E.cloneWorld(c);
    expect(E.build(then, 'M17', 0)).toBeNull();
    expect(v.complexity).toEqual(loads(c, then, then.facilities.at(-1)!.id));
    expect(v.complexity!.underWay!).toBeLessThan(v.complexity!.after!);
    const extra = E.complexity(c, { recipe: 'M17', level: 1, crew: E.normalCrew('M17', 1) });
    expect(v.complexity!.after).toBeCloseTo(extra.total, 9); expect(v.complexity!.limit).toBeCloseTo(extra.cap, 9);
    expect(v.complexity!.after!).toBeGreaterThan(v.complexity!.before!);
    expect(v.weeks).toBe(then.facilities.length && K.buildTicks);
    expect(JSON.stringify(c) === before).toBe(true);
    // Too little cash leaves the load to see; a building that cannot go there has none.
    c.ledger.cash = 0;
    const poor = ask(c, 'build', { recipe: 'M17', city: 0 });
    expect(poor.refusal).not.toBeNull(); expect(poor.complexity).toEqual(v.complexity);
  });
  it('previews the load the engine itself reckons in the week the building has opened with its crew: a new one, then its level 2', () => {
    const c = E.newGame(3, { rivals: false, personalCash: 900_000_000_00, injection: 600_000_000_00, spans: 200 }), crews: number[] = [];
    expect(E.build(c, 'F18', 0)).toBeNull(); expect(E.setMachineWant(c, c.facilities[0].id, 1)).toBeNull();
    /** Weeks go by until the building is open and everybody is hired. */
    const opened = (f: Facility) => { for (let i = 0; i < 40 && (f.buildTicksLeft > 0 || (f.laborFill ?? 1) < 1 || E.headcount(f) === 0); i++) E.advanceTick(c); return f.buildTicksLeft === 0 && (f.laborFill ?? 1) === 1 && E.headcount(f) > 0; };
    expect(opened(c.facilities[0])).toBe(true);
    /** The engine's own load today, for a founder who has learned nothing since `then`: what is learned in the meantime lightens the load a little. */
    const load = (then: GameState) => { const x = E.cloneWorld(c); E.founderOf(x).expertise = structuredClone(E.founderOf(then).expertise); return E.complexity(x).total; };
    const start = E.cloneWorld(c), first = ask(c, 'build', { recipe: 'M17', city: 0 }).complexity!;
    expect(E.build(c, 'M17', 0)).toBeNull();
    const f = c.facilities.at(-1)!;
    expect(E.setMachineWant(c, f.id, E.normalMachines('M17', 1))).toBeNull();
    expect(E.complexity(c).total).toBe(first.underWay);
    expect(opened(f)).toBe(true); crews.push(E.headcount(f));
    expect(load(start)).toBeCloseTo(first.after!, 9);
    expect(E.configure(c, f.id, { staffPct: 120 })).toBeNull();
    const later = E.cloneWorld(c), second = ask(c, 'expand', { id: f.id }) as Extract<PreviewResults['expand'], { cost: unknown }>;
    expect(E.upgrade(c, f.id)).toBeNull();
    expect(E.complexity(c).total).toBe(second.complexity!.underWay);
    expect(opened(f)).toBe(true); crews.push(E.headcount(f));
    expect(f.level).toBe(2);
    expect(load(later)).toBeCloseTo(second.complexity!.after!, 9);
    expect(crews[0]).toBeGreaterThan(0); expect(crews[1]).toBeGreaterThan(crews[0] * 1.2);
  });
  it('passes on how long a new service takes to gain its customers, and nothing where the engine gives nothing', () => {
    const c = small(), seen = new Set<boolean>();
    for (const recipe of ALL_PRODUCT_IDS) {
      const v = ask(c, 'build', { recipe, city: 0 }), e = E.estimate(c, recipe, 1, 100, true, 0, 0, undefined, { tenure: E.defaultTenure() });
      expect(v.estimate.opening, recipe).toEqual(e.opening);
      expect('opening' in v.estimate, recipe).toBe(e.opening !== undefined);
      seen.add(e.opening !== undefined);
    }
    expect(seen.size).toBe(2);
  });
  it('says when the load goes over the limit', () => {
    const c = small(), over = new Set<boolean>();
    for (let i = 0; i < 40 && over.size < 2; i++) {
      const v = ask(c, 'build', { recipe: 'M17', city: 0 }).complexity;
      if (v) over.add(v.over);
      c.ledger.cash += 1e12; c.facilities.push({ ...structuredClone(at(c, 'M17')), id: 50_000 + i, level: 3 });
    }
    expect([...over].sort()).toEqual([false, true]);
  });
  it('previews a larger and an automated building: cost, weeks and load', () => {
    for (const [name, order, cost] of [['expand', E.upgrade, (c: GameState, f: Facility) => E.upgradeCost(c, f) + E.upgradeLandCost(c, f)], ['automate', E.automate, (_: GameState, f: Facility) => E.automationCost(f.recipe, f.level)]] as const) {
      const c = small(), f = at(c, 'F18'), v = ask(c, name, { id: f.id }) as Extract<PreviewResults['expand'], { cost: unknown }>, then = E.cloneWorld(c), g = then.facilities.find((x) => x.id === f.id)!;
      expect(order(then, f.id)).toBeNull();
      expect([v.refusal, v.cost, v.weeks]).toEqual([null, cost(c, f), g.buildTicksLeft]);
      expect(v.cost).toBe(c.ledger.cash - then.ledger.cash);
      expect(v.complexity).toEqual(loads(c, then, f.id));
    }
  });
  it('names the limit on a bond, and what it leaves room for', () => {
    const c = small(), face = 100_000_000_00, of = (s: GameState) => ask(s, 'bondIssue', { amount: face, years: 5, coupon: E.floorBpOf(s, 240) / 10_000, mode: 'partial' }), seen = new Set<string>();
    const set: ((s: GameState) => void)[] = [() => {}, (s) => { s.capital!.pool.weekLeft = 3_000_000_00; }, (s) => { s.capital!.pool.cash = 0; for (const b of s.capital!.bonds) b.poolCost = 0; }, (s) => { const more = E.debtRoom(s) - 2_000_000_00; s.ledger.revolver -= more; }];
    for (const change of set) {
      const s = E.cloneWorld(c); change(s);
      const v = of(s), q = E.bondQuote(s, v.order), least = Math.min(...Object.values(q.limits));
      expect([v.limit, v.limitRoom, v.why]).toEqual([q.binding, least, q.why]);
      expect(v.limitRoom).toBe(v.canTake); seen.add(v.limit);
    }
    expect([...seen].length).toBeGreaterThan(1);
    const s = E.cloneWorld(c); set[3](s);
    expect(of(s)).toMatchObject({ limit: 'debtCap', limitRoom: 2_000_000_00, why: 'The credit line and bonds together would pass the most this rating allows.' });
  });
  /** The lines of the sandbox's quote (`src/app/Freight.tsx`, Terminals). */
  const quoted = (q: E.TerminalQuote) => ({ use: q.use, fee: Math.round(q.fee), wages: Math.round(q.wages), otherCosts: Math.round(q.upkeep + q.depreciation + q.propertyTax + q.rent + q.overhead), profit: Math.round(q.afterTax), roic: q.roic });
  it('previews the week a terminal should have, as the sandbox quotes it', () => {
    const c = small();
    for (const [levels, tenure] of [[1, 'buy'], [3, 'rent']] as const) {
      const q = E.terminalQuote(c, 'airport', 1, levels, tenure), v = ask(c, 'terminal', { kind: 'airport', city: 1, levels, tenure });
      expect(v).toMatchObject({ cost: q.cost, works: q.works, land: q.land, rent: q.rent, ...quoted(q) });
      expect(Math.abs(v.fee! - v.wages! - v.otherCosts! - q.pretax)).toBeLessThan(2); // each is rounded
      for (const k of ['upkeep', 'depreciation', 'propertyTax', 'overhead', 'pretax']) expect(v).not.toHaveProperty(k); // the other costs in one sum, as on the screen
    }
    const inland = (c.cities ?? []).find((x) => !E.isCoastal(x))!.id;
    expect(ask(c, 'terminal', { kind: 'port', city: inland })).toMatchObject({ refusal: 'A port needs a city on the coast', use: null, fee: null, wages: null, otherCosts: null, profit: null, roic: null });
  });
  it('previews a terminal on land we have at what is still to be paid, as the order takes it', () => {
    const units = E.terminalUnits('airport', 1), district = TRANSPORT.terminals.airport.district;
    for (const [have, held, tenure] of [[units / 2, 'buy', 'buy'], [units / 2, 'buy', 'rent'], [units / 2, 'rent', 'buy'], [units, 'buy', 'buy'], [units + 5, 'buy', 'buy']] as const) {
      const c = small(); c.ledger.cash += 1e12; expect(E.buyPlot(c, 1, district, have, held)).toBeNull();
      const plotId = c.plots!.at(-1)!.id, args = { kind: 'airport', city: 1, levels: 1, tenure } as const, say = `${have} ${held} ${tenure}`, plot = c.plots!.at(-1)!;
      const without = ask(c, 'terminal', args), v = ask(c, 'terminal', { ...args, plotId }), then = E.cloneWorld(c), q = E.terminalQuote(c, 'airport', 1, 1, tenure);
      expect(E.openTerminal(then, 'airport', 1, { levels: 1, tenure, plotId })).toBeNull();
      const land = E.terminalsOf(then).find((t) => t.kind === 'airport' && t.city === 1)!.land!;
      expect(v, say).toMatchObject({ refusal: null, works: q.works, land: E.plotShortfall(c, plot, units, tenure), rent: E.weeklyRent(land.rented, land.rent), ...quoted(q) });
      expect(v.cost, say).toBe(v.works! + v.land!);
      if (have <= units) expect(v.cost, say).toBe(c.ledger.cash - then.ledger.cash); // what is left over is sold as well
      if (have >= units) expect([v.land, v.rent], say).toEqual([0, 0]);
      expect(without, say).toMatchObject({ cost: q.cost, land: q.land, rent: q.rent }); // not asked for, it is not used
      if (tenure === 'buy') expect(v.cost!, say).toBeLessThan(without.cost!);
      // Cash for the works alone is enough only on land we have.
      c.ledger.cash = v.cost!;
      expect(ask(c, 'terminal', { ...args, plotId }), say).toMatchObject({ refusal: null, cashShort: 0 });
      if (tenure === 'buy') expect(ask(c, 'terminal', args).cashShort!, say).toBeGreaterThan(0);
    }
  });
  it('refuses land that does not suit a terminal, as the order does', () => {
    const c = small(); c.ledger.cash += 1e12; expect(E.buyPlot(c, 0, TRANSPORT.terminals.airport.district, 1)).toBeNull();
    for (const plotId of [c.plots!.at(-1)!.id, 9999]) {
      const v = ask(c, 'terminal', { kind: 'airport', city: 1, plotId });
      expect(v.refusal).toBe(E.openTerminal(E.cloneWorld(c), 'airport', 1, { plotId })); expect(v.refusal).not.toBeNull();
      expect(v.cost).toBe(E.terminalQuote(c, 'airport', 1).cost);
    }
  });
  it('tells how many weeks there are between two wipes, as the sandbox does', () => {
    expect(ask(small(), 'wipe', {})).toMatchObject({ weeksBetweenWipes: K.wipeEveryTicks, wait: 0 });
  });
  it('previews the weeks of a terminal, the fees of a lane and one more plot in a survey', () => {
    const c = small(), then = E.cloneWorld(c); then.ledger.cash += 1e12;
    expect(E.openTerminal(then, 'airport', 1)).toBeNull();
    expect(ask(c, 'terminal', { kind: 'airport', city: 1 }).weeks).toBe(E.terminalsOf(then).at(-1)!.adding!.ticksLeft);
    expect(ask(c, 'lane', { mode: 'air', a: 0, b: 2 }).traffic).toBe(E.laneQuote(c, 'air', 0, 2).traffic); // 'Fees this lane's traffic would pay a week'
    const most = E.surveyLimitOf(c);
    for (const plots of [1, most]) expect(ask(c, 'survey', { city: 0, product: 'F1', plots }).next).toBe(E.surveyPreview(c, 0, 'F1', plots).next ?? null);
    expect(ask(c, 'survey', { city: 0, product: 'F1', plots: most }).next).toBeNull();
  });
});

describe('the words players read', () => {
  /** What no sentence may hold: the engine's word for a week, and the code of a product or building. */
  const INTERNAL = /\bticks?\b|\b[A-Z]\d{1,2}\b/i;
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []));
  const without = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^import .*$/gm, '');
  /** Texts in quotes that read as a sentence: a capital first and a space somewhere. */
  const sentences = (code: string): string[] => [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g)].map((m) => (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, '…')).filter((t) => /^[A-Z…][^<>=]* /.test(t));
  it('have no tick and no code in a refusal the server writes', () => {
    const files = sources('src/server').filter((f) => !/server\/tick\/|\/main\.ts$|words\.ts$/.test(f)), all = [...files, 'src/db/orders.ts'].flatMap((f) => sentences(without(f)));
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((t) => INTERNAL.test(t))).toEqual([]);
  });
  it('nor in one the engine writes, once it leaves the server', () => {
    const said = sources('src/engine').flatMap((f) => [...without(f).matchAll(/'[^'\n]*\btick\b[^'\n]*'|`[^`\n]*\btick\b[^`\n]*`/g)].map((m) => m[0].replace(/\$\{[^}]*\}/g, '…'))).filter((t) => / the (next )?tick\b/.test(t));
    expect(said.length).toBeGreaterThan(3);
    for (const t of said) expect(plainWords(t)).not.toMatch(/\btick\b/);
    for (const id of ALL_PRODUCT_IDS) expect(plainWords(RECIPES[id].facilityName), id).not.toMatch(/\([A-Z]\d/);
  });
  it('nor anywhere in the view, the catalog or a preview of what is bought early', () => {
    const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'object' && v !== null ? Object.values(v).flatMap(texts) : []);
    const c = small(), shop = at(c, 'C5');
    c.exceptions.push({ level: 'warn', role: 'COO', facilityId: shop.id, text: `${RECIPES.C5.facilityName} cond. 20% < 50% floor`, note: 'Bought at the tick' });
    at(c, 'M17').machineWant = 4;
    const all = [playerView(c), catalogOf(E.worldOf(c)), ask(c, 'sourceNow', {})].flatMap(texts);
    expect(all.some((t) => t.startsWith('Commercial Storefront cond.'))).toBe(true);
    expect(all.filter((t) => / tick\b|\([A-Z]\d+\)/.test(t))).toEqual([]);
    expect(E.renameCompany(c, 'Sold at the tick')).toBeNull();
    expect(JSON.stringify(playerView(c))).toContain('Sold at the tick'); // a name somebody chose stays as it is
  });
});

describe('what is ours alone', () => {
  /** The names of the fields that only the owner gets. */
  const OWN = ['boughtShare', 'spent', 'hoursPerUnit', 'space', 'staffHint', 'seatCost', 'nextSlotAt', 'climatePenalty', 'seasonDemand', 'unitCost', 'soilCare', 'wear', 'wearUndone', 'ratedHours', 'lineOn', 'overdue', 'goingShelf', 'shelf', 'margin', 'empty', 'mine', 'companyValue', 'closed', 'idleTax'];
  const names = (v: unknown, out = new Set<string>()): Set<string> => { if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) { out.add(k); names(x, out); } return out; };
  it('is in no part that others get, whoever asks', () => {
    for (const listed of [true, false]) {
      const c = fresh({ args: () => [], listed });
      expect(E.joinWorld(c, { name: 'Second Street' })).toEqual(expect.any(Object));
      const [me, them] = E.humansOf(c), { me: theirs, ...rest } = playerView(them), { me: mine, ...same } = playerView(me), opened = companyStatements(E.worldOf(c), them, E.keyOf(me));
      expect(rest).toEqual(same);
      const all = names(rest); names(opened, all);
      for (const k of OWN) expect(all.has(k), k).toBe(false);
      expect(names(mine).has('spent') && names(mine).has('unitCost')).toBe(true);
      // Their own part has none of our buildings, land or goods in it.
      expect([theirs.facilities, theirs.land.holdings, theirs.founder.closed]).toEqual([[], [], 0]);
    }
  });
  it('nor is what a freeze did to a company, while it stands still or in its first week back', () => {
    const w = pair(), ann = byName(w, 'Ann'), ben = byName(w, 'Ben'), run = ann.founder!.run, gone = ['frozen', 'rejoining', 'frozenSinceWeek', 'resumesInWeek', 'findsReleased', 'debtsReplaced', 'earlierLoan', 'paidWhileAway', 'holdingsSold', 'govLoan', 'paidFromCompany', 'paidFromPersonal', 'entryTaxPaid'];
    // Ann's own cash pays a part of the debts, and tax on it, which the rules do not ask for now.
    const { freezeInjectionPaysEntryTax, freezeKeepsCompanyWeeks } = K; Object.assign(K, { freezeInjectionPaysEntryTax: true, freezeKeepsCompanyWeeks: 1e9 });
    onTestFinished(() => { Object.assign(K, { freezeInjectionPaysEntryTax, freezeKeepsCompanyWeeks }); });
    ann.founder!.skills = { workforce: 10, footprint: 10, vertical: 10 }; run.putIn = 5_000_000_00; run.freeIn = 0; ann.personal.cash = 1_500_000_00;
    const check = (details: boolean) => {
      const { me: his, ...rest } = playerView(ben), { me: hers, ...same } = playerView(ann), seen = names([rest, companyStatements(E.worldOf(w), ben, E.keyOf(ann))]);
      expect(rest).toEqual(same);
      for (const k of gone) expect(seen.has(k), k).toBe(false);
      expect('entryTaxPaid' in hers.company).toBe(!!ann.absence?.personal); expect('entryTaxPaid' in his.company).toBe(false);
      for (const k of gone.slice(2, -1)) { expect(k in hers.company, k).toBe(details); expect(k in his.company, k).toBe(false); }
      expect([his.company.frozen, his.company.rejoining]).toEqual([false, null]);
    };
    check(false);
    expect(E.freezeCompany(E.worldOf(w), E.keyOf(ann))).toBeNull();
    expect(playerView(ann).me.company.frozen).toBe(true);
    check(true);
    week(w, 3); check(true);
    expect(playerView(ann).me.company).toMatchObject({ paidFromPersonal: ann.absence!.personal!.toDebts, entryTaxPaid: ann.absence!.personal!.entryTax });
    expect(E.wakeCompany(E.worldOf(w), E.keyOf(ann))).toBeNull();
    week(w); check(true);
  });
  it('does not change for others when it changes for us', () => {
    const view = (change: (me: GameState) => void): string => {
      const c = small(); E.joinWorld(c, { name: 'Second Street' });
      const [me, them] = E.humansOf(c); change(me);
      return JSON.stringify(playerView(them));
    };
    const base = view(() => {});
    expect(view((me) => {
      for (const f of me.facilities) { f.automation = 3; f.maintFloor = 0.1; f.laborValue = 0.4; f.saasPct = 20; if (f.soil !== undefined) f.soil = 0.11; }
      for (const h of me.history) if (h.books) for (const id of Object.keys(h.books)) h.books[Number(id)] = 1;
      me.plots![0].cost = 77; E.founderOf(me).resets.push({} as never);
      me.capital!.bonds.find((b) => b.issuer === E.keyOf(me))!.overdue = 5;
      me.flows.C5!.norm = 9_999_99; E.setShelf(me, 'M17', { markup: 0.9 });
    }) === base).toBe(true);
  });
  it('keeps the dice of a building that is only ordered: no cost of a unit, no soil', () => {
    const c = small(), staged = E.cloneWorld(c);
    for (const recipe of ['M1', 'F1']) expect(applyOrder(staged, { type: 'build', args: { recipe, city: 0 } })).toBeNull();
    const built = own(c, staged).facilities.filter((f) => !c.facilities.some((x) => x.id === f.id));
    expect(built.map((f) => f.ground)).toEqual([null, null]);
  });
});
