/** The live app without a browser: how it talks to the server, what its clock says, when it asks again, and how it words orders. */
import { afterEach, describe, expect, it } from 'vitest';
import { tunedRecipes } from '../src/data/balance.ts';
import { FEATURE_IDS, FEATURES } from '../src/data/features.ts';
import { GRADE_NAMES, SHARE } from '../src/data/finance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import { STORE_RECIPES } from '../src/data/retail.ts';
import * as E from '../src/engine/index.ts';
import * as C from '../src/live/catalog.ts';
import { createClient, LiveError, sayError } from '../src/live/client.ts';
import type { Client } from '../src/live/client.ts';
import { clockOffset, clockText, pollDelay, stageOf, timeText } from '../src/live/clock.ts';
import { bare, money, rate, setExact, shares } from '../src/live/format.ts';
import { hasPhrase, orderText, resultText } from '../src/live/orders.ts';
import { createStore } from '../src/live/store.ts';
import type { Catalog, Clock, Me, Order } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { playerView } from '../src/server/views/index.ts';
import { fresh, named, ORDERS } from './orderCases.ts';

// --- the client -----------------------------------------------------------------------------
type Asked = { method: string; path: string; headers: Record<string, string>; body: any; credentials?: string };
/** A client whose server gives these answers, one after the other, and what it was asked. An Error stands for no answer at all. */
function served(...answers: (Response | Error)[]) {
  const asked: Asked[] = [];
  let ids = 0;
  const fetch = async (url: string | URL | Request, o: RequestInit = {}): Promise<Response> => {
    asked.push({ method: o.method!, path: String(url), headers: o.headers as Record<string, string>, body: o.body ? JSON.parse(o.body as string) : undefined, credentials: o.credentials });
    const a = answers.shift();
    if (!a) throw new Error('asked too often');
    if (a instanceof Error) throw a;
    return a;
  };
  return { client: createClient({ base: 'http://game/', fetch: fetch as typeof globalThis.fetch, newId: () => `id-${++ids}` }), asked };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers });
const error = (status: number, code: string, message: string, more = {}, headers = {}): Response => json({ error: { code, message, ...more } }, status, headers);
const fails = async (work: Promise<unknown>): Promise<LiveError> => { try { await work; } catch (e) { expect(e).toBeInstanceOf(LiveError); return e as LiveError; } throw new Error('it went through'); };

describe('the client', () => {
  it('asks for the view with the tag of the one it has', async () => {
    const me = { view: { tick: 1 }, refused: [] }, tag = (t: string) => ({ etag: t });
    const { client, asked } = served(json(me, 200, tag('"a"')), new Response(null, { status: 304, headers: tag('"a"') }), json(me, 200, tag('"b"')), json(me, 200, tag('"b"')), json(me), json(me));
    expect(await client.me()).toEqual(me);
    expect(await client.me()).toBe('unchanged');
    await client.me();
    await client.me(false); // the caller has lost it
    await client.me();
    client.actAs('somebody else');
    await client.me();
    expect(asked.map((a) => a.headers['if-none-match'])).toEqual([undefined, '"a"', '"a"', undefined, '"b"', undefined]);
    expect(asked[0]).toMatchObject({ method: 'GET', path: 'http://game/me', credentials: 'include' });
    expect(asked.map((a) => a.headers['x-dev-account'])).toEqual([undefined, undefined, undefined, undefined, undefined, 'somebody else']);
  });

  it('asks for our earlier periods by report', async () => {
    const answer = { report: 'quarter', past: [] }, { client, asked } = served(json(answer));
    expect(await client.pastStatements('quarter')).toEqual(answer); expect(asked[0]).toMatchObject({ method: 'GET', path: 'http://game/me/statements?report=quarter' });
  });

  it('sends an order once, under one id, even if the answer gets lost', async () => {
    const sent = { order: { id: 1 }, appliesNextWeek: false };
    const { client, asked } = served(json(sent), new Error('cut off'), json(sent), error(400, 'bad_arguments', 'The order does not say "amount"'));
    expect(await client.send('payTaxes')).toEqual(sent);
    expect(asked[0]).toMatchObject({ method: 'POST', path: 'http://game/orders', headers: { 'content-type': 'application/json' }, body: { name: 'payTaxes', args: {}, clientId: 'id-1' } });
    expect(await client.send('borrow', { amount: 5 })).toEqual(sent);
    expect(asked.slice(1).map((a) => a.body.clientId)).toEqual(['id-2', 'id-2']);
    expect((await fails(client.send('borrow'))).code).toBe('bad_arguments'); // and not sent again
    expect(asked).toHaveLength(4);
  });

  it('turns every refusal into a word and a sentence', async () => {
    const { client } = served(
      error(401, 'not_signed_in', 'Sign in first'), error(429, 'too_many_requests', 'Too many requests. Wait a moment', { retryAfter: 9 }, { 'retry-after': '12' }), error(429, 'too_many_requests', 'Wait'),
      error(409, 'market_paused', 'The market is closed', { reopensAt: '2030-01-01T12:00:00.000Z' }), new Response('<h1>Bad gateway</h1>', { status: 502 }), json({ oops: 1 }, 500), new Response('not json'), new TypeError('Failed to fetch'),
    );
    expect(await fails(client.clock())).toMatchObject({ code: 'not_signed_in', message: 'Sign in first.', retryAfter: null });
    const slow = await fails(client.clock());
    expect(slow).toMatchObject({ code: 'too_many_requests', retryAfter: 12 });
    expect(sayError(slow)).toBe('Too many requests. Wait a moment. You can go on in 12 s.');
    expect((await fails(client.clock())).retryAfter).toBe(60);
    const paused = await fails(client.clock());
    expect(paused).toMatchObject({ code: 'market_paused', reopensAt: '2030-01-01T12:00:00.000Z' });
    expect(sayError(paused)).toMatch(/^The market is closed\. Trading goes on around .+\.$/);
    for (const code of ['server_down', 'server_down', 'server_down', 'offline']) expect((await fails(client.clock())).code).toBe(code);
  });

  it('finds out whether people sign in by email', async () => {
    const { client, asked } = served(error(404, 'not_found', 'There is nothing here'), error(400, 'bad_email', 'This is not an email address'), new Error('offline'));
    expect(await client.signsInByEmail()).toBe(false);
    expect(await client.signsInByEmail()).toBe(true);
    expect(asked[0].body).toEqual({}); // no address, so no code goes out
    await fails(client.signsInByEmail());
  });

  it('starts a test company where the server gives them out', async () => {
    const mine = '11111111-1111-4111-8111-111111111111', given = { accountId: mine, companyId: 'c1' };
    const { client, asked } = served(error(404, 'not_found', 'There is nothing here'), error(401, 'not_signed_in', "Send an account's id"), new Error('offline'), json(given), json(given), error(409, 'no_free_company', 'Somebody plays the company of this world already'));
    expect([await client.offersTestCompany(), await client.offersTestCompany()]).toEqual([false, true]);
    expect(asked.map((a) => [a.method, a.path, a.headers['x-dev-account']])).toEqual([['POST', 'http://game/dev/claim', undefined], ['POST', 'http://game/dev/claim', undefined]]); // no id, so nothing is made
    await fails(client.offersTestCompany());
    expect(await client.startTestCompany(mine)).toEqual(given); // the account this browser had before keeps its company
    await client.startTestCompany('f1');
    expect(asked.slice(3).map((a) => a.headers['x-dev-account'])).toEqual([mine, 'id-1']);
    expect((await fails(client.startTestCompany(mine))).message).toBe('Somebody plays the company of this world already.');
  });
});

// --- the clock ------------------------------------------------------------------------------
const T = Date.parse('2030-01-01T06:00:00Z'), at = (ms: number): string => new Date(T + ms).toISOString();
const week = (o: Partial<Clock> = {}): Clock => ({ week: 3, status: 'open', ordersCloseAt: at(-30_000), resolvesAt: at(0), serverTime: at(-60_000), ...o });

describe('the clock line', () => {
  it('counts in the units that matter', () => {
    for (const [ms, text] of [[2 * 3600e3 + 14 * 60e3, '2 h 14 m'], [3600e3, '1 h 0 m'], [3600e3 - 1, '1 h 0 m'], [3599e3, '59 m'], [600e3, '10 m'], [599e3, '9 m 59 s'], [60e3, '1 m 0 s'], [59e3, '59 s'], [1, '1 s'], [0, '0 s'], [-5, '0 s']] as const) expect(timeText(ms), String(ms)).toBe(text);
  });
  it('goes by the server, whatever this device thinks the time is', () => {
    expect(clockOffset(at(0), T - 5000, T - 4000)).toBe(4500);
    expect(clockOffset(at(0), T + 100, T + 300)).toBe(-200);
  });
  it('changes on the second at the cutoff and at the end of the week', () => {
    const c = week();
    expect(clockText(c, T - 8_070_000)).toBe('Week 3 · orders close in 2 h 14 m');
    expect(clockText(c, T - 30_001)).toBe('Week 3 · orders close in 1 s');
    expect(clockText(c, T - 30_000)).toBe('Orders closed · week resolves in 30 s');
    expect(clockText(c, T - 1)).toBe('Orders closed · week resolves in 1 s');
    expect(clockText(c, T)).toBe('Resolving the week…');
    const closed = week({ status: 'resolving', ordersCloseAt: null });
    expect(clockText(closed, T - 40_000)).toBe('Orders closed · week resolves in 40 s');
    expect(clockText(closed, T + 9000)).toBe('Resolving the week…');
    expect(clockText(week({ status: 'resolving', ordersCloseAt: null, resolvesAt: null }), T)).toBe('Resolving the week…');
    expect(clockText(week({ status: 'held', ordersCloseAt: null, resolvesAt: null }), T)).toBe('The game is paused while a problem is fixed');
    expect(clockText(week({ ordersCloseAt: null, resolvesAt: null }), T)).toBe('Week 3 · taking orders');
    expect(stageOf(c, T - 30_000)).toBe('closed');
  });
  it('asks more often near the cutoff and while the week is resolved', () => {
    const c = week(), gaps = [-3600e3, -100e3, -31e3, -20e3, -1e3, 1e3, 10 * 60e3].map((ms) => pollDelay(c, T + ms));
    expect(gaps).toEqual([20_000, 5000, 1300, 5000, 1300, 2000, 20_000]);
    expect(pollDelay(week({ status: 'held', ordersCloseAt: null, resolvesAt: null }), T)).toBe(20_000);
  });
});

// --- the store ------------------------------------------------------------------------------
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
/** A store over a made-up server, with time in our hands. */
function stored() {
  const world = { catalog: 0, catalogFail: false, week: 1, tag: 0, orders: [] as Order[], fail: null as LiveError | null, meFail: null as LiveError | null, hidden: false, calls: [] as string[] };
  let time = T - 3600e3, timer: { at: number; work: () => void } | null = null, sentTag = -1;
  const say = (what: string): void => { world.calls.push(what); if (world.fail) throw world.fail; };
  const client = {
    clock: async () => { say('clock'); return week({ week: world.week, serverTime: new Date(time + 7000).toISOString() }); },
    me: async (had: boolean) => { say('me'); if (world.meFail) throw world.meFail; if (had && sentTag === world.tag) return 'unchanged'; sentTag = world.tag; return { view: { tick: world.tag }, refused: [] } as unknown as Me; },
    catalog: async () => { world.catalog++; if (world.catalogFail) throw new LiveError('server_down', 'The game does not answer.'); return { grades: [`asked ${world.catalog}`] } as unknown as Catalog; },
    orders: async () => { say('orders'); return [...world.orders]; },
    send: async (name: string) => { say('send'); const order = { id: world.orders.length + 1, name, args: {}, week: world.week, status: 'queued' } as Order; world.orders.push(order); world.tag++; return { order, appliesNextWeek: false }; },
    signOut: async () => { say('signOut'); },
  } as unknown as Client;
  const store = createStore(client, { now: () => time, hidden: () => world.hidden, later: (work, ms) => { const mine = { at: time + ms, work }; timer = mine; return () => { if (timer === mine) timer = null; }; } });
  return {
    world, store, due: () => (timer ? timer.at - time : null), skip: (ms: number) => { time += ms; },
    /** Lets time go on to the next question, and gives what was asked. */
    async next() { world.calls.length = 0; if (timer) { const t = timer; timer = null; time = t.at; t.work(); } await settle(); return [...world.calls]; },
  };
}
describe('keeping up with the server', () => {
  it('asks for the clock again and again, and for the view only when there is a reason', async () => {
    const { world, store, next, due } = stored();
    store.start(); await settle();
    expect(store.get()).toMatchObject({ phase: 'playing', offset: 7000, clock: { week: 1 }, view: { tick: 0 } });
    expect(due()).toBe(20_000);
    expect(await next()).toEqual(['clock']);
    world.week = 2; world.tag = 1;
    expect(await next()).toEqual(['clock', 'me', 'orders']);
    expect(store.get().view).toEqual({ tick: 1 });
    await store.send('payTaxes'); await settle();
    expect(store.get()).toMatchObject({ orders: [{ id: 1 }], view: { tick: 2 } });
    expect(await next()).toEqual(['clock']);
  });
  it('rests while nobody looks, and catches up when somebody does', async () => {
    const { world, store, next } = stored();
    store.start(); await settle();
    world.hidden = true;
    expect(await next()).toEqual([]);
    world.hidden = false; world.calls.length = 0;
    store.poke(); await settle();
    expect(world.calls).toEqual(['clock']);
  });
  it('waits longer each time the server does not answer, and keeps what it had', async () => {
    const { world, store, next, due } = stored();
    store.start(); await settle();
    world.fail = new LiveError('offline', 'The game cannot be reached.');
    const waits = [];
    for (let i = 0; i < 8; i++) { await next(); waits.push(due()! / 1000); }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
    expect(store.get()).toMatchObject({ phase: 'playing', view: { tick: 0 }, trouble: { text: 'The game cannot be reached.', wait: false } });
    world.fail = null; await next();
    expect(store.get().trouble).toBeNull();
  });
  it('does not lose a new week when the view fails to come', async () => {
    const { world, store, next } = stored();
    store.start(); await settle();
    world.week = 2; world.tag = 1; world.meFail = new LiveError('internal', 'Something went wrong.');
    await next();
    world.meFail = null;
    expect(await next()).toEqual(['clock', 'me', 'orders']);
    expect(store.get().view).toEqual({ tick: 1 });
  });
  it('asks nothing before the time the server named', async () => {
    const { world, store, next, due, skip } = stored();
    store.start(); await settle();
    world.fail = new LiveError('too_many_requests', 'Too many requests.', { retryAfter: 40 });
    await next();
    expect(due()).toBe(40_000);
    world.fail = null; world.calls.length = 0; skip(10_000);
    store.poke(); await settle();
    expect(world.calls).toEqual([]);
    expect(due()).toBe(30_000);
    expect(await next()).toEqual(['clock']);
  });
  it('goes back to the sign-in screen, and says why', async () => {
    const { world, store, next, due } = stored();
    world.fail = new LiveError('not_signed_in', 'Sign in first.');
    store.start('Who is this?'); await settle();
    expect(store.get()).toMatchObject({ phase: 'signedOut', said: 'Who is this?' });
    world.fail = null; store.start(); await settle();
    world.fail = new LiveError('not_signed_in', 'Sign in first.');
    await next();
    expect(store.get()).toMatchObject({ phase: 'signedOut', view: null, said: expect.stringMatching(/signed out/) });
    expect(due()).toBeNull();
  });
  it('knows an account without a company and a world that has not started', async () => {
    const a = stored();
    a.world.meFail = new LiveError('no_company', 'You have no company in this world.');
    a.store.start(); await settle();
    expect([a.store.get().phase, a.due()]).toEqual(['noCompany', null]);
    a.world.meFail = null; a.store.poke(); await settle();
    expect(a.store.get().phase).toBe('playing');
    const b = stored();
    b.world.fail = new LiveError('world_not_ready', 'The world has not started yet.');
    b.store.start(); await settle();
    expect([b.store.get().phase, b.due()]).toEqual(['notReady', 20_000]);
  });
  it('asks for the catalog once, after signing in', async () => {
    const { world, store, next } = stored();
    store.start(); await settle();
    expect(store.get().catalog?.grades).toEqual(['asked 1']);
    world.week = 2; world.tag = 1; await next(); await next();
    expect(world.catalog).toBe(1);
    store.start(); await settle(); // somebody else, perhaps in another world
    expect([world.catalog, store.get().catalog?.grades]).toEqual([2, ['asked 2']]);
    await store.signOut();
    expect(store.get().catalog).toBeNull();
  });
  it('plays on without the catalog, and asks for it again', async () => {
    const { world, store, next } = stored();
    world.catalogFail = true;
    store.start(); await settle();
    expect(store.get()).toMatchObject({ phase: 'playing', catalog: null, trouble: null });
    world.catalogFail = false;
    expect(await next()).toEqual(['clock']);
    expect(store.get()).toMatchObject({ phase: 'playing', catalog: { grades: ['asked 2'] } });
  });
  it('throws away an answer that comes after signing out', async () => {
    const { store } = stored();
    store.start();
    await store.signOut(); await settle();
    expect(store.get()).toMatchObject({ phase: 'signedOut', view: null, clock: null });
  });
});

// --- words ----------------------------------------------------------------------------------
describe('words and numbers', () => {
  afterEach(() => C.setCatalog(null));
  const known = (): void => C.setCatalog(JSON.parse(JSON.stringify(catalogOf(E.worldOf(E.newGame(1))))) as Catalog);
  it('names things as the catalog of the server does', () => {
    known();
    for (const id of ALL_PRODUCT_IDS) {
      const r = RECIPES[id], inputs = tunedRecipes()[id].inputs;
      expect([C.productName(id), C.buildingName(id), C.unitOf(id), C.industryOf(id), C.storable(id), C.isStore(id)]).toEqual([r.name, r.facilityName.replace(/ \(\w+\)$/, ''), r.unitLabel, r.domain, r.storable, STORE_RECIPES.includes(id)]);
      for (const i of inputs) { expect(C.optional(id, i.productId), `${id} ${i.productId}`).toBe(!!i.optional); expect(C.usedIn(i.productId)).toContain(id); }
    }
    expect(C.productIds()).toEqual(ALL_PRODUCT_IDS);
    for (const id of FEATURE_IDS) expect([C.upgradeName(id), C.upgradeOf(id)?.blurb]).toEqual([FEATURES[id].name, FEATURES[id].blurb]);
    for (const [id, name] of Object.entries(E.INDUSTRY_NAMES)) expect(C.industryName(id)).toBe(name);
    for (const [id, name] of Object.entries(E.CLIMATE_NAMES)) expect(C.climateName(id)).toBe(name);
    expect(GRADE_NAMES.map((_, n) => C.gradeAt(n))).toEqual([...GRADE_NAMES]);
    expect(C.rules()?.tax.graceWeeks).toBeGreaterThan(0);
  });
  it('calls what the catalog does not know by its id', () => {
    for (const load of [known, () => C.setCatalog(null)]) {
      load();
      expect([C.productName('X9'), C.buildingName('X9'), C.upgradeName('x'), C.industryName('X'), C.climateName('X'), C.districtName('x'), C.gradeAt(99), C.industryOf('X9'), C.unitOf('X9')]).toEqual(['X9', 'X9', 'x', 'X', 'X', 'x', '99', '', 'unit']);
      expect([C.productOf('X9'), C.upgradeOf('x'), C.optional('X9', 'E3'), C.isStore('X9'), C.storable('X9'), C.usedIn('X9')]).toEqual([undefined, undefined, false, false, true, []]);
    }
    expect([C.rules(), C.productName('E3'), C.productIds()]).toEqual([null, 'E3', []]);
  });
  it('says in plain words what an order does', () => {
    known();
    const s = fresh({ args: () => [] }), v = playerView(s), say = (name: string, args = {}) => orderText(name, args, v), bread = ALL_PRODUCT_IDS[10], name = RECIPES[bread].name;
    expect(say('setAskOffset', { product: bread, offset: 0.04 })).toBe(`Ask price for ${name}: +4%`);
    expect(say('setAskPrice', { product: bread, price: null })).toBe(`Ask price for ${name}: follow the market`);
    expect(say('renameCompany', { name: 'Bakers & Co' })).toBe('Rename the company: Bakers & Co');
    expect(say('borrow', { amount: 120_000_00 })).toBe('Borrow on the credit line: $120.0k');
    expect([null, 0, 50_000_00].map((cents) => say('setAutoCredit', { cents }))).toEqual(['all of it', 'none of it', 'up to $50.0k'].map((x) => `Credit line for the weekly automatic buying: ${x}`));
    expect([{}, { credit: 0 }, { credit: 1200_00 }].map((a) => say('payTaxes', a))).toEqual(['', '', ', up to $1.2k from the credit line'].map((x) => `Pay the taxes that are due${x}`));
    expect(say('setSomethingNew', { id: 4 })).toBe('Set something new: 4');
    expect(say('constructor')).toBe('Constructor');
    // Every order the server takes, with arguments that work.
    for (const [type, cases] of Object.entries(ORDERS)) {
      expect(hasPhrase(type), type).toBe(true);
      for (const o of [cases].flat()) {
        const w = fresh(o), text = orderText(type, named(ORDER_TYPES[type], o.args(w)), playerView(w));
        expect(text, type).not.toMatch(/undefined|null|NaN|n\/a|\[object|no change|building \d|plot \d|company c\d|city \d/);
        expect(text.length, text).toBeLessThan(140);
      }
    }
  });
  it('says what became of an order', () => {
    const o = { week: 4, reason: null } as Order;
    expect([resultText({ ...o, status: 'applied' }), resultText({ ...o, status: 'cancelled' }), resultText({ ...o, status: 'rejected', reason: 'Not enough cash' })]).toEqual(['Done in week 4', 'Cancelled', 'Refused in week 4: Not enough cash']);
  });
  it('shows money to one decimal, or whole when asked', () => {
    expect([money(31_000), money(396_600_00), money(999_940_00), money(999_950_00), money(2_836_800_00), money(8_587_100_00), money(12_340_000_00), money(999_950_000_00), money(-5_000_00, true), money(null)]).toEqual(['$310', '$396.6k', '$999.9k', '$1.0M', '$2.8M', '$8.6M', '$12.3M', '$1.0B', '−$5.0k', 'n/a']);
    setExact(true);
    expect([money(396_600_00), bare(-396_600_00)]).toEqual(['$396,600', '−396,600']);
    setExact(false);
    expect([rate(0.04), rate(0.0625)]).toEqual(['4.0%', '6.25%']);
    expect(shares(1.5 * SHARE)).toBe('1.5');
  });
});
