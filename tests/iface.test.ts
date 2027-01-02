/** What the browser app is built on: the catalog, closed books, market shares, previews, settings that replace each other, and ids for what is only ordered. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountsForFounders, linkedAccounts } from '../src/db/accounts.ts';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { K } from '../src/data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { createApp } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { handleOf, MAKER_FAILED } from '../src/server/orders/handles.ts';
import { ORDER_TYPES, replaceKey } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { PREVIEWS } from '../src/server/previews.ts';
import { runTick } from '../src/server/tick/run.ts';
import { companyStatements, pastStatements } from '../src/server/views/index.ts';
import type { Catalog, MePage, OrderAnswer, OrderRequest, OrderRow, PreviewRequest } from '../src/shared/api.ts';
import { at, fresh, named, ORDERS, QUIET } from './orderCases.ts';

const T0 = Date.parse('2030-01-01T06:00:00Z'), CUTOFF = T0 - 30_000;
const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

let lite: PGlite, db: Db, clock: number, dir: string, me: string, faults: unknown[], app: ReturnType<typeof createApp>;
const make = (rest: Partial<AppOptions> = {}) => {
  const signIn = signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1);
  return createApp({ db, worldId: 1, allowedOrigin: null, now: () => new Date(clock), limits: { read: 1e6, order: 1e6, trade: 1e6, signedOut: 1e6 }, log: (_, e) => { faults.push(e); }, resolveAccount: signIn.resolveAccount, development: signIn.development, ...rest });
};
type Answer = { status: number; headers: Headers; text: string; body: any };
async function ask(method: string, path: string, o: { as?: string | null; body?: unknown; headers?: Record<string, string>; of?: typeof app } = {}): Promise<Answer> {
  const as = o.as === undefined ? me : o.as;
  const r = await (o.of ?? app).request(path, { method, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { ...(as ? { [DEV_HEADER]: as } : {}), ...(o.body === undefined ? {} : { 'content-type': 'application/json' }), ...o.headers } });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null };
}
const code = (a: Answer): [number, string] => { expect(Object.keys(a.body)).toEqual(['error']); return [a.status, a.body.error.code]; };
const send = async (name: string, args: Args = {}): Promise<OrderAnswer> => { const r = await ask('POST', '/orders', { body: { name, args, clientId: randomUUID() } }); expect(r.status, r.text).toBe(200); return r.body; };
const preview = (body: PreviewRequest | Record<string, unknown>): Promise<Answer> => ask('POST', '/preview', { body });
const orders = async (): Promise<OrderRow[]> => (await ask('GET', '/orders')).body.orders;
const mine = async (): Promise<MePage> => (await ask('GET', '/me')).body;
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
const everything = async (): Promise<unknown> => [await db.query('select seq, status from game.orders order by seq'), await db.query('select version, hash from game.worlds')];
async function tick() {
  const r = await runTick(db, () => new Date(clock), { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } });
  if (r.status !== 'published') throw new Error(JSON.stringify(r));
  clock = +r.next.cutoffAt - 60_000;
  return r;
}
async function start(s: GameState): Promise<void> {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  await createWorld(db, 1, s);
  clock = CUTOFF - 5 * 60_000;
  await openFirstTick(db, 1, { cutoffAt: new Date(CUTOFF), resolvesAt: new Date(T0) });
  me = randomUUID(); faults = []; app = make();
}
const join_ = async (): Promise<void> => { expect((await ask('POST', '/dev/claim')).status).toBe(200); };
const small = (): GameState => fresh({ args: () => [] });
beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'iface-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });

describe('claiming the company, in development', () => {
  beforeEach(() => start(E.newGame(1)));

  it('makes /me work for a new account, and answers the same when asked again', async () => {
    expect(code(await ask('GET', '/me'))).toEqual([401, 'not_signed_in']);
    const you = E.keyOf(await world());
    for (let i = 0; i < 2; i++) expect((await ask('POST', '/dev/claim')).body).toEqual({ accountId: me, companyId: you });
    expect((await mine()).view.me.company.id).toBe(you);
    expect(await linkedAccounts(db, 1)).toEqual([{ id: me, companyId: you }]);
  });
  it('gives the company to one account only, also when two ask at once', async () => {
    const two = [randomUUID(), randomUUID()], answers = await Promise.all(two.map((as) => ask('POST', '/dev/claim', { as })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(code(answers.find((a) => a.status === 409)!)).toEqual([409, 'no_free_company']);
    expect(await linkedAccounts(db, 1)).toHaveLength(1);
  });
  it('does not take a company whose founder has an account', async () => {
    await accountsForFounders(db, 1);
    expect(code(await ask('POST', '/dev/claim'))).toEqual([409, 'no_free_company']);
  });
  it('wants a proper id, and is not there without development sign-in', async () => {
    for (const as of [null, 'x', `${me}'`]) expect(code(await ask('POST', '/dev/claim', { as }))).toEqual([401, 'not_signed_in']);
    expect(code(await ask('POST', '/dev/claim', { of: make({ development: false }) }))).toEqual([404, 'not_found']);
    expect(code(await ask('POST', '/dev/claim', { of: make({ development: undefined }) }))).toEqual([404, 'not_found']);
    expect(() => signInFrom({ NODE_ENV: 'production', DEV_SIGN_IN: '1' })).toThrow(/No sign-in/);
    expect(await db.query('select 1 from game.accounts')).toEqual([]);
  });
});

describe('the catalog', () => {
  const catalog = (): Catalog => catalogOf(E.worldOf(small()));

  it('is kept by the browser, and asked about by its tag', async () => {
    await start(E.newGame(1));
    expect(code(await ask('GET', '/catalog'))).toEqual([401, 'not_signed_in']);
    await join_();
    const one = await ask('GET', '/catalog'), etag = one.headers.get('etag')!;
    expect([one.status, one.headers.get('cache-control')]).toEqual([200, 'private, max-age=86400, stale-while-revalidate=604800']);
    expect(one.body).toEqual(plain(catalogOf(E.worldOf(await world()))));
    const again = await ask('GET', '/catalog', { headers: { 'if-none-match': etag } });
    expect([again.status, again.text]).toEqual([304, '']);
    await tick();
    expect((await ask('GET', '/catalog', { of: make() })).headers.get('etag')).toBe(etag); // another server, another week
  });

  it('names every product, what goes into it and who sells it', () => {
    const { products, rules, cities, grades } = catalog(), by = Object.fromEntries(products.map((p) => [p.id, p]));
    expect(products.map((p) => p.id)).toEqual(ALL_PRODUCT_IDS);
    for (const p of products) {
      expect(p).toMatchObject({ name: RECIPES[p.id].name, unitLabel: RECIPES[p.id].unitLabel });
      expect(p.inputs.map((i) => i.product)).toEqual(tunedRecipes()[p.id].inputs.map((i) => i.productId));
      for (const i of p.inputs) { expect(by[i.product]).toBeDefined(); expect(i.qty).toBeGreaterThan(0); }
      for (const shop of p.soldIn) expect(by[shop].building.sells).toContain(p.id);
    }
    expect(products.some((p) => p.consumer) && products.some((p) => p.building.store)).toBe(true);
    expect(rules).toMatchObject({ time: { weeksPerMonth: 4, weeksPerYear: 48 }, tax: { graceWeeks: 12 }, shares: { ownershipCap: 0.05 } });
    expect([cities.length > 2, grades.length]).toEqual([true, 8]);
  });

  it('holds nothing of how the game is balanced', () => {
    const c = catalog(), json = JSON.stringify(c), names = new Set<string>();
    const walk = (v: unknown): void => { if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v)) names.add(k); walk(x); } };
    walk(c);
    const secret = /scale|roic|targetReturn|elastic|calib|tuned|turnover|cyclic|depth|curve|exponent|beta|gamma|sigma|learn|skill|fatigue|strain|expertise|wear|accel|aiTarget|playerTarget|catalogShare|qualityWeight|returnAdj|pressure|popPer|poolSavings|refPrice|basePrice|sizeHours|capacityMilli|wageTier/i;
    expect([...names].filter((n) => secret.test(n))).toEqual([]);
    for (const word of ['inputScale', 'targetRoic', 'askElasticity', 'RIVAL_RETURN_ADJ', 'PRICE_CURVES', 'qualitySlope', 'qualityCare', 'wearAccel', 'capexBeta', 'capexGamma', 'staffCurveWidth']) expect(json).not.toContain(word);
    // A quantity as it is really used would give the scale away: none that two decimals do not hold is there.
    const exact = Object.values(tunedRecipes()).flatMap((t) => t.inputs.map((i) => i.qty)).filter((q) => String(q).length > 8);
    expect(exact.length).toBeGreaterThan(20);
    for (const q of exact) expect(json).not.toContain(String(q));
    expect(Object.values(K).length).toBeGreaterThan(Object.keys(c.rules).length);
    // The groups of numbers that may be there. A new one has to be written down here.
    expect(Object.keys(c).sort()).toEqual(['cities', 'climates', 'districts', 'features', 'grades', 'industries', 'laborTiers', 'products', 'rules', 'spans']);
    expect(Object.keys(c.rules).sort()).toEqual(['bonds', 'buildings', 'credit', 'founder', 'freight', 'land', 'selling', 'settings', 'shares', 'tax', 'time', 'work']);
    expect(Object.keys(c.products[0]).sort()).toEqual(['building', 'consumer', 'graded', 'id', 'industry', 'inputs', 'name', 'researchable', 'soldIn', 'storable', 'unitLabel']);
  });
});

describe('the types for the browser', () => {
  it('bring no code: the file has types and nothing else', () => {
    const code = readFileSync(new URL('../src/shared/api.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    const starts = code.split('\n').filter((l) => /^\S/.test(l) && !/^[})\]]/.test(l));
    expect(starts.length).toBeGreaterThan(10);
    expect(starts.filter((l) => !/^(import type|export type|export interface) /.test(l))).toEqual([]);
    expect(code).not.toMatch(/\bimport\s*\(|\brequire\b|import\s+(?!type\b)/);
  });
  it('know the arguments of every order and preview', () => {
    const good: OrderRequest[] = [{ name: 'setStockWeeks', args: { product: 'M17', weeks: 2 }, clientId: '' }, { name: 'build', args: { recipe: 'F18', city: 0, tenure: 'rent' }, clientId: '' }];
    // @ts-expect-error `weeks` is a number
    const bad: OrderRequest = { name: 'setStockWeeks', args: { product: 'M17', weeks: 'two' }, clientId: '' };
    // @ts-expect-error there is no such preview
    const none: PreviewRequest = { preview: 'nothing', args: {} };
    expect([good.length, bad, none]).toHaveLength(3);
  });
});

describe('the statements of a company', () => {
  it('are there for a listed one to its last closed month, and for no other', async () => {
    const s = small();
    await start(s); await join_();
    const path = `/companies/${QUIET}/statements`, one = await ask('GET', path), w = await world(), etag = one.headers.get('etag')!;
    expect(one.status, one.text).toBe(200);
    expect(one.body).toEqual(plain(companyStatements(E.worldOf(w), w, QUIET)));
    expect(one.body).toMatchObject({ company: { id: QUIET }, toTick: expect.any(Number), statements: { month: expect.any(Object), year: expect.any(Object) } });
    expect(one.headers.get('cache-control')).toBe('private, no-cache');
    expect((await ask('GET', path, { headers: { 'if-none-match': etag } })).status).toBe(304);
    await tick(); // not the end of a month
    expect((await ask('GET', path, { headers: { 'if-none-match': etag } })).status).toBe((await world()).tick % 4 ? 304 : 200);
    for (const id of ['nobody', "c2'", '%00']) expect(code(await ask('GET', `/companies/${id}/statements`))).toEqual([404, 'no_such_company']);
    expect(code(await ask('GET', path, { as: null }))).toEqual([401, 'not_signed_in']);
  });
  it('are refused for a private company', async () => {
    const s = small();
    E.listingOf(s.rivals![0])!.public = false;
    await start(s); await join_();
    for (const id of [QUIET, E.keyOf(s)]) expect(code(await ask('GET', `/companies/${id}/statements`))).toEqual([403, 'statements_private']);
  });
});

describe('our own earlier statements', () => {
  it('come on request, for the asker\'s company alone', async () => {
    await start(small()); await join_();
    const path = '/me/statements?report=month', one = await ask('GET', path), w = await world(), id = (await mine()).view.me.company.id, me = E.companyById(E.worldOf(w), id)!;
    expect(one.status, one.text).toBe(200);
    expect(one.body).toEqual(plain(pastStatements(me, 'month')));
    expect(one.headers.get('cache-control')).toBe('private, no-cache');
    expect((await ask('GET', path, { headers: { 'if-none-match': one.headers.get('etag')! } })).status).toBe(304);
    for (const report of ['quarter', 'year'] as const) expect((await ask('GET', `/me/statements?report=${report}&back=2`)).body).toEqual(plain(pastStatements(me, report, 2)));
    // Naming another company changes nothing.
    expect((await ask('GET', `${path}&company=${QUIET}&id=${QUIET}&companyId=${QUIET}`)).text).toBe(one.text);
    for (const q of ['', '?report=week', '?report=toString', '?report=__proto__', '?report=month&back=0', '?report=month&back=-1', '?report=month&back=1.5', '?report=month&back=x', '?report=month&back=']) expect(code(await ask('GET', `/me/statements${q}`)), q).toEqual([400, 'bad_request']);
    expect(code(await ask('GET', path, { as: null }))).toEqual([401, 'not_signed_in']);
  });
});

describe('the share of the market', () => {
  it('is given by units, of all that changed hands, and by money, of what companies took, for two closed months', async () => {
    const s = E.runBot('Manager', E.strategies.manager(true), 14, { seed: 1 }).state; // two weeks into the fourth month
    E.listingOf(s)!.public = true; // private sellers have one row without a name, and rounded parts: see `privacy.test.ts`
    await start(s); await join_();
    const { view } = await mine(), all = E.companiesOf(s), close = (c: GameState, tick: number) => c.history.find((h) => h.tick === tick)?.sales ?? {};
    let checked = 0;
    for (const id of ALL_PRODUCT_IDS) {
      const units = (tick: number) => all.reduce((a, c) => a + (close(c, tick)[id]?.units ?? 0), 0), money = (tick: number) => all.reduce((a, c) => a + (close(c, tick)[id]?.revenue ?? 0), 0), last = view.market.products[id]?.lastMonth;
      // The exchange's own supply counts in the units. Stores' sales have no such supply.
      const traded = (tick: number) => (isStore(id) ? units(tick) : s.monthTraded!.closes.find((x) => x.tick === tick)!.units[id] ?? 0);
      if (!units(12)) { expect(last?.units ?? 0).toBe(0); continue; }
      expect(last).toMatchObject({ toTick: 12, units: units(12) });
      for (const row of last!.rows) {
        const c = all.find((x) => E.keyOf(x) === row.company!.id)!, company = view.companies.find((x) => x.id === row.company!.id)!, now = close(c, 12)[id], was = close(c, 8)[id];
        if (!now?.units) continue;
        checked++;
        expect(row.units).toBe(now.units);
        expect(row.share).toBeCloseTo(now.units / traded(12), 9);
        if (traded(8)) expect(row.was).toBeCloseTo((was?.units ?? 0) / traded(8), 9);
        expect(company.marketShare![id]).toBeCloseTo(now.revenue / money(12), 9);
        if (was && money(8)) expect(company.marketShareBefore![id]).toBeCloseTo(was.revenue / money(8), 9);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('what an order would do', () => {
  it('comes with the answer, and the order waits all the same', async () => {
    const s = small();
    await start(s); await join_();
    const no = await send('borrow', { amount: 1e13 });
    expect(no).toMatchObject({ order: { status: 'queued' }, wouldRefuse: { code: 'order_refused', text: E.borrow(E.cloneWorld(s), 1e13) } });
    expect((await orders()).map((o) => o.status)).toEqual(['queued']);
    expect((await send('borrow', { amount: 1000_00 })).wouldRefuse).toBeNull();
    // It counts the orders before it.
    const most = Math.floor(E.creditAvailable(s) * 0.7);
    expect((await send('borrow', { amount: most })).wouldRefuse).toBeNull();
    expect((await send('borrow', { amount: most })).wouldRefuse).toMatchObject({ code: 'order_refused' });
  });

  it('tells nothing of what a survey or a search will find, whatever the dice', async () => {
    const MARK = '91827364', told: string[][] = [];
    for (const rng of [1, 987654321]) {
      const s = small();
      E.reviewSurvey(s); s.rng = rng;
      expect(E.surveyLand(s, 0, 'F1')).toBeNull();
      const under = s.surveys!.at(-1)!; under.grade = Number(`${MARK}1`); under.reserve = Number(`${MARK}2`);
      await start(s); await join_();
      const texts: string[] = [], ground = at(s, 'M1').id;
      for (const [name, args] of [['surveyLand', { city: 0, id: 'M1', plots: 2 }], ['reviewSurvey', { takes: [{ id: under.id, tenure: 'rent' }] }], ['takeListed', { id: 1, tenure: 'rent' }], ['prospect', { id: ground }], ['prospect', { id: ground }], ['build', { recipe: 'M1', city: 0 }], ['surveyLand', { city: 1, id: 'M1' }]] as [string, Args][]) {
        const r = await send(name, args);
        texts.push(JSON.stringify(r.wouldRefuse));
      }
      for (const body of [{ preview: 'survey', args: { city: 0, product: 'M1' } }, { preview: 'review', args: {} }, { preview: 'review', args: { takes: [{ id: under.id, tenure: 'buy' }] } }, { order: 'surveyLand', args: { city: 1, id: 'F1' } }, { order: 'prospect', args: { id: ground } }, { preview: 'build', args: { recipe: 'M1' } }]) texts.push((await preview(body)).text);
      texts.push(JSON.stringify((await mine()).refused));
      for (const t of texts) expect(t).not.toContain(MARK);
      expect(texts.slice(0, 7).some((t) => t !== 'null')).toBe(true);
      told.push(texts);
    }
    expect(told[0]).toEqual(told[1]);
  });
});

describe('a setting given again', () => {
  it('takes the place of the one that waits, which stays on record', async () => {
    await start(small()); await join_();
    const one = await send('setAskOffset', { product: 'F18', offset: 0.02 }), other = await send('setAskOffset', { product: 'M17', offset: 0.03 }), two = await send('setAskOffset', { product: 'F18', offset: 0.05 });
    expect((await orders()).map(({ id, status, replacedBy }) => [id, status, replacedBy])).toEqual([[one.order.id, 'replaced', two.order.id], [other.order.id, 'queued', undefined], [two.order.id, 'queued', undefined]]);
    expect((await mine()).view.me.waiting.filter((w) => w.of.product === 'F18').map((w) => w.values)).toEqual([{ offset: 0.05 }]);
    expect(code(await ask('DELETE', `/orders/${one.order.id}`))).toEqual([409, 'order_settled']);
    expect((await tick()).applied).toEqual([other.order.id, two.order.id]);
    await send('setAskOffset', { product: 'F18', offset: 0.01 }); // the week's own orders are left alone
    expect((await orders()).map((o) => o.status)).toEqual(['replaced', 'applied', 'applied', 'queued']);
  });

  it('is told apart by what it is about, and by which settings it gives', () => {
    const key = (name: string, args: Args) => replaceKey(name, ORDER_TYPES[name], args);
    expect(key('setParWeeks', { id: 'M17', weeks: 1 })).toBe(key('setParWeeks', { id: 'M17', weeks: 9 }));
    expect(key('setBuyLimit', { recipe: 'M17', input: 'M4', maxPrice: 1 })).not.toBe(key('setBuyLimit', { recipe: 'M17', input: 'M8', maxPrice: 1 }));
    expect(key('configure', { id: 1, staffPct: 90 })).toBe(key('configure', { id: 1, staffPct: 80 }));
    expect(key('configure', { id: 1, staffPct: 90 })).not.toBe(key('configure', { id: 1, paused: true })); // both hold
    expect(key('configure', { id: 1, staffPct: 90 })).not.toBe(key('configure', { id: 2, staffPct: 90 }));
    expect(key('setAutoCredit', { cents: 5 })).toBe(key('setAutoCredit', { cents: null }));
    expect(key('prospect', { id: 1, auto: true, credit: 5 })).toBe(key('prospect', { id: 1, auto: false }));
    // What does something, rather than set something, is done as often as it is asked for.
    const acts = Object.entries(ORDERS).filter(([name, o]) => key(name, plain(named(ORDER_TYPES[name], [o].flat()[0].args(fresh([o].flat()[0])))) as Args) === null).map(([name]) => name).sort();
    expect(acts).toEqual([
      'addFeature', 'automate', 'borrow', 'build', 'buyBond', 'buyOffer', 'buyPlot', 'buyResearch', 'buyShares', 'buyback', 'callBond', 'closeLane', 'closeTerminal', 'divest', 'enroll', 'expandTerminal', 'finishNow', 'followOn', 'goPublic', 'inject', 'issueBond', 'listMachines',
      'openLane', 'openTerminal', 'payDividend', 'payTaxes', 'prospect', 'removeFeature', 'repay', 'repayAbsenceLoan', 'repayTakeoverLoan', 'resetCompany', 'reviewSurvey', 'sellBond', 'sellFounderShares', 'sellHeldBond', 'sellListedNow', 'sellMachine', 'sellPlot', 'sellShares', 'setExecLevel', 'sourceNow', 'surveyLand', 'switchProduct', 'takeListed', 'unlistMachines', 'upgrade', 'wipeAccount', 'withdrawOffer',
    ]);
  });

  it('leaves the world as if only the last had been given, to the byte', async () => {
    const s = small(), twin = E.cloneWorld(s), mill = at(s, 'M17').id;
    await start(s); await join_();
    await send('configure', { id: mill, staffPct: 70 });
    await send('setStockWeeks', { product: 'M17', weeks: 9 });
    await send('borrow', { amount: 1000_00 });
    await send('configure', { id: mill, staffPct: 90 });
    await send('setStockWeeks', { product: 'M17', weeks: 2 });
    await send('borrow', { amount: 1000_00 });
    for (const no of [E.borrow(twin, 1000_00), E.configure(twin, mill, { staffPct: 90 }), E.setStockWeeks(twin, 'M17', 2), E.borrow(twin, 1000_00)]) expect(no).toBeNull();
    E.advanceTick(twin);
    expect((await tick()).applied).toHaveLength(4);
    expect(packed(await world()) === packed(twin)).toBe(true);
  });
});

describe('what is only ordered', () => {
  const built = async () => (await mine()).view.me.facilities.filter((f) => f.id >= handleOf(0)).map((f) => f.id);

  it('has an id that stays when an order before it is cancelled, and that later orders can use', async () => {
    const s = small(), twin = E.cloneWorld(s);
    await start(s); await join_();
    const a = await send('build', { recipe: 'F18', city: 0, tenure: 'rent' }), b = await send('build', { recipe: 'M17', city: 1, tenure: 'rent' }), [first, second] = await built();
    expect([first, second]).toEqual([handleOf(a.order.id), handleOf(b.order.id)]);
    expect((await send('configure', { id: second, staffPct: 80, stance: 'elite' })).wouldRefuse).toBeNull();
    expect((await send('setMachineWant', { id: second, want: 1 })).wouldRefuse).toBeNull();
    expect((await preview({ preview: 'build', args: { recipe: 'F18' } })).status).toBe(200);
    await ask('DELETE', `/orders/${a.order.id}`);
    expect(await built()).toEqual([second]);
    expect((await mine()).view.me.waiting.map((w) => [w.of.id, w.values])).toEqual([[second, { staffPct: 80, stance: 'elite' }], [second, { want: 1 }]]);

    expect(E.build(twin, 'M17', 1, { tenure: 'rent' })).toBeNull();
    const id = twin.facilities.at(-1)!.id;
    expect(E.configure(twin, id, { staffPct: 80, stance: 'elite' })).toBeNull();
    expect(E.setMachineWant(twin, id, 1)).toBeNull();
    E.advanceTick(twin);
    expect((await tick()).rejected).toEqual([]);
    expect(packed(await world()) === packed(twin)).toBe(true);
    expect(await built()).toEqual([]);
    // An order that a slow client sends with the old id still finds the building.
    expect((await send('configure', { id: second, stance: 'budget' })).wouldRefuse).toBeNull();
    expect((await mine()).view.me.waiting).toMatchObject([{ of: { id }, values: { stance: 'budget' } }]);
    expect((await preview({ order: 'configure', args: { id: second, staffPct: 75 } })).body.result.refusal).toBeNull();
    expect((await tick()).rejected).toEqual([]);
    expect((await world()).facilities.find((f) => f.id === id)!.stance).toBe('budget');
  });

  it('refuses what is ordered for it when it does not come about', async () => {
    await start(small()); await join_();
    const a = await send('build', { recipe: 'F18', city: 0, tenure: 'rent' }), id = handleOf(a.order.id), b = await send('configure', { id, staffPct: 80 });
    expect(b.wouldRefuse).toBeNull();
    await ask('DELETE', `/orders/${a.order.id}`);
    expect((await mine()).refused).toEqual([{ id: b.order.id, name: 'configure', reason: MAKER_FAILED }]);
    expect((await preview({ order: 'upgrade', args: { id } })).body).toEqual({ result: { refusal: MAKER_FAILED } });
    expect((await send('upgrade', { id: handleOf(987654) })).wouldRefuse).toEqual({ code: 'order_refused', text: MAKER_FAILED });
    expect((await tick()).rejected.map((r) => r.reason)).toEqual([MAKER_FAILED, MAKER_FAILED]);
  });

  it('works for land too: empty land is ordered, then a building on it', async () => {
    const s = small(), twin = E.cloneWorld(s);
    await start(s); await join_();
    const plot = await send('buyPlot', { city: 0, district: 'downtown', units: 6, tenure: 'buy' }), plotId = handleOf(plot.order.id);
    expect((await mine()).view.me.land.holdings.some((h) => h.use.id === plotId)).toBe(true);
    expect((await preview({ preview: 'build', args: { recipe: 'F18', plotId } })).body.result.refusal).toBeNull();
    expect((await send('build', { recipe: 'F18', plotId })).wouldRefuse).toBeNull();
    expect(E.buyPlot(twin, 0, 'downtown', 6, 'buy')).toBeNull();
    expect(E.build(twin, 'F18', undefined, { plotId: twin.plots!.at(-1)!.id })).toBeNull();
    E.advanceTick(twin);
    expect((await tick()).rejected).toEqual([]);
    expect(packed(await world()) === packed(twin)).toBe(true);
  });
});

describe('a preview', () => {
  it('changes nothing, and is worked out with the orders that wait', async () => {
    const s = small();
    await start(s); await join_();
    const before = await everything(), one = (await preview({ preview: 'dividend', args: { amount: 1000_00 } })).body.result;
    expect(one).toMatchObject({ refusal: null, companyCashAfter: E.dividendPreview(s, 1000_00).companyCashAfter });
    for (const name of Object.keys(ORDER_TYPES)) {
      const o = [ORDERS[name]].flat()[0], r = await preview({ order: name, args: plain(named(ORDER_TYPES[name], o.args(fresh(o)))) });
      expect(r.status, `${name}: ${r.text}`).toBe(200);
      expect(Object.keys(r.body.result).sort()).toEqual(['after', 'before', 'refusal']);
    }
    expect(await everything()).toEqual(before);
    await send('borrow', { amount: 5000_00 });
    expect((await preview({ preview: 'dividend', args: { amount: 1000_00 } })).body.result.companyCashAfter).toBe(one.companyCashAfter + 5000_00);
    // A trade happens before the waiting orders do.
    expect((await preview({ order: 'sellShares', args: { key: QUIET, n: 50 } })).body.result.before.companyCash).toBe(s.ledger.cash);
    expect(faults).toEqual([]);
  });

  it('agrees with what then happens', async () => {
    const s = small();
    await start(s); await join_();
    const { payNow } = (await preview({ preview: 'build', args: { recipe: 'M17', city: 1, tenure: 'buy' } })).body.result, { companyCash } = (await preview({ order: 'build', args: { recipe: 'M17', city: 1, tenure: 'buy' } })).body.result.after;
    expect(s.ledger.cash - companyCash).toBe(payNow);
    const trade = (await preview({ preview: 'shareOrder', args: { key: QUIET, n: 50, side: 'sell' } })).body.result;
    await send('sellShares', { key: QUIET, n: 50 });
    expect((await world()).personal.cash).toBe(trade.ownCashAfter);
  });

  it('refuses what it does not know, and bad arguments, with a code', async () => {
    await start(small()); await join_();
    for (const body of [{}, { args: {} }, { preview: 'dividend', order: 'borrow', args: {} }, { preview: 5 }]) expect(code(await preview(body))).toEqual([400, 'bad_request']);
    for (const name of ['nothing', 'toString', '__proto__', 'borrow']) expect(code(await preview({ preview: name, args: {} }))).toEqual([400, 'unknown_preview']);
    expect(code(await preview({ order: 'dividend', args: {} }))).toEqual([400, 'unknown_order']);
    // Every argument of every preview, with something in it that it cannot be.
    for (const [name, type] of Object.entries(PREVIEWS)) {
      const names = type.args.flatMap((a) => (typeof a === 'string' ? [a] : Array.isArray(a) ? a.map((x) => (typeof x === 'string' ? x : x.name)) : [a.name]));
      for (const junk of ['junk', -1, 1.5, 1e300, null, {}, [], '__proto__', true]) {
        const r = await preview({ preview: name, args: Object.fromEntries(names.map((n) => [n.replace('?', ''), junk])) });
        expect([200, 400], `${name} ${JSON.stringify(junk)}: ${r.text}`).toContain(r.status);
        if (r.status === 400) expect(r.body.error.code).toBe('bad_arguments');
      }
      const unknown = await preview({ preview: name, args: { nothing: 1 } });
      expect([200, 400]).toContain(unknown.status);
    }
    expect(faults).toEqual([]);
  });

  it('needs a sign-in and a company, and is counted like reading', async () => {
    await start(small()); await join_();
    expect(code(await ask('POST', '/preview', { as: null, body: {} }))).toEqual([401, 'not_signed_in']);
    const [{ id }] = await db.query<{ id: string }>('insert into game.accounts default values returning id');
    expect(code(await ask('POST', '/preview', { as: id, body: { preview: 'wipe', args: {} } }))).toEqual([409, 'no_company']);
    const of = make({ limits: { read: 2, order: 9, trade: 9 } }), one = () => ask('POST', '/preview', { of, body: { preview: 'wipe', args: {} } });
    expect([(await one()).status, (await one()).status]).toEqual([200, 200]);
    expect(code(await one())).toEqual([429, 'too_many_requests']);
  });
});
