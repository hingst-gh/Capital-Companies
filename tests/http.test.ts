/** The server, asked in-process: no sockets, and time is a variable. */
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { once } from 'node:events';
import { Agent, request } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountById, accountsForFounders } from '../src/db/accounts.ts';
import { openPg, pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate, shippedMigrations } from '../src/db/migrate.ts';
import { stagedView } from '../src/db/orders.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, writeWorld } from '../src/db/worldRows.ts';
import { K } from '../src/data/constants.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp, MAX_BODY } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { readGamePage } from '../src/server/http/gamePage.ts';
import { reader } from '../src/server/http/reader.ts';
import { readConfig } from '../src/server/http/config.ts';
import { stopServer } from '../src/server/http/stop.ts';
import { ORDER_TYPES, replaceKey } from '../src/server/orders/registry.ts';
import { SETTING_VALUES } from '../src/server/orders/settings.ts';
import type { Args, Registry } from '../src/server/orders/registry.ts';
import { runTick, WEEK_MS } from '../src/server/tick/run.ts';
import type { TickRun } from '../src/server/tick/run.ts';
import { playerView } from '../src/server/views/index.ts';
import { QUIET, at, fresh, named, ORDERS, overLimit } from './orderCases.ts';

const ORIGIN = 'https://play.example.com', T0 = Date.parse('2030-01-01T06:00:00Z'), LEAD = 30_000, CUTOFF = T0 - LEAD;
const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

let lite: PGlite, raw: Db, clock: number, dir: string, me: string, faults: unknown[], app: ReturnType<typeof createApp>;
/** How many transactions there were: a view that is worked out takes one, a kept one none. */
let txs = 0;
const db: Db = { query: (sql, params) => raw.query(sql, params), tx: (work) => { txs++; return raw.tx(work); } };
const now = (): Date => new Date(clock);
const make = (rest: Partial<AppOptions> = {}) => createApp({ db, worldId: 1, allowedOrigin: ORIGIN, now, limits: { read: 1e6, order: 1e6, trade: 1e6, signedOut: 1e6 }, log: (_, e) => { faults.push(e); }, resolveAccount: signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1).resolveAccount, ...rest });

type Answer = { status: number; headers: Headers; text: string; body: any };
async function ask(method: string, path: string, o: { as?: string | null; body?: unknown; headers?: Record<string, string>; of?: typeof app } = {}): Promise<Answer> {
  const as = o.as === undefined ? me : o.as, body = o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  const r = await (o.of ?? app).request(path, { method, body, headers: { ...(as ? { [DEV_HEADER]: as } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...o.headers } });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null };
}
const send = (name: string, args: Args = {}, rest: Record<string, unknown> = {}): Promise<Answer> => ask('POST', '/orders', { body: { name, args, clientId: randomUUID(), ...rest } });
const code = (a: Answer): [number, string] => { expect(Object.keys(a.body)).toEqual(['error']); expect(a.body.error.message).toEqual(expect.any(String)); return [a.status, a.body.error.code]; };
const world = async (): Promise<GameState> => (await loadWorld(raw, 1)).state;
const tick = async (): Promise<Extract<TickRun, { status: 'published' }>> => {
  const r = await runTick(raw, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } });
  if (r.status !== 'published') throw new Error(JSON.stringify(r));
  return r;
};
/** Everything a request could change. */
const everything = async (): Promise<unknown> => [await raw.query('select seq, status from game.orders order by seq'), await raw.query('select version, hash from game.worlds')];

async function start(s: GameState): Promise<void> {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(raw);
  await createWorld(raw, 1, s);
  clock = CUTOFF - 5 * 60_000;
  await openFirstTick(raw, 1, { cutoffAt: new Date(CUTOFF), resolvesAt: new Date(T0) });
  me = (await accountsForFounders(raw, 1)).find((a) => a.companyId === E.keyOf(s))!.id; // those made at once come in no order
  [faults, txs, app] = [[], 0, make()];
}
beforeAll(async () => { lite = await PGlite.create(); raw = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'http-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(() => start(E.newGame(1)));

describe('the clock', () => {
  it('tells the week, when orders close and when it ends', async () => {
    const at = async () => (await ask('GET', '/clock')).body;
    expect(await at()).toEqual({ week: 1, status: 'open', ordersCloseAt: new Date(CUTOFF).toISOString(), resolvesAt: new Date(T0).toISOString(), serverTime: new Date(clock).toISOString() });
    clock = CUTOFF;
    expect(await at()).toMatchObject({ week: 1, status: 'closed', ordersCloseAt: null, resolvesAt: new Date(T0).toISOString() });
    await raw.query("update game.ticks set status = 'closed' where number = 1");
    expect(await at()).toMatchObject({ week: 1, status: 'resolving', ordersCloseAt: null, resolvesAt: new Date(T0).toISOString() });
    await tick();
    expect(await at()).toMatchObject({ week: 2, status: 'open', ordersCloseAt: new Date(CUTOFF + WEEK_MS).toISOString(), resolvesAt: new Date(T0 + WEEK_MS).toISOString() });
    await raw.query("update game.ticks set status = 'held' where number = 2");
    expect(await at()).toMatchObject({ week: 2, status: 'held', ordersCloseAt: null, resolvesAt: null });
    await raw.query('delete from game.ticks');
    expect(code(await ask('GET', '/clock'))).toEqual([503, 'world_not_ready']);
  });
});

describe('what a page may know before anyone signs in', () => {
  const info = (of = app) => ask('GET', '/info', { as: null, of });
  it('is the clock, a few public figures and how to sign in', async () => {
    const r = await info(make({ development: true })), s = await world(), { month, year } = E.dateOf(1), signIn = { methods: ['email'], remember: false };
    const always = { start: { ownCash: 700_000_00, forCourses: 60_000_00 }, freezeAfterDays: 10 };
    expect([r.status, r.headers.get('cache-control')]).toEqual([200, 'public, max-age=5']);
    expect(r.body).toEqual({
      clock: (await ask('GET', '/clock')).body, date: { month, year }, baseRate: playerView(s).market.baseRate, companies: E.companiesOf(s).length,
      ...always, signIn: { methods: ['dev'], remember: false }, version: expect.stringMatching(new RegExp(`^${E.SAVE_SCHEMA}-[\\w-]{16}$`)),
    });
    await tick();
    const next = (await info(make({ development: false }))).body;
    expect(next).toMatchObject({ clock: { week: 2 }, signIn, version: r.body.version }); // a week changes nothing in the version
    await raw.query('delete from game.ticks');
    expect((await info()).body).toMatchObject({ clock: null, companies: next.companies });
    await raw.query('delete from game.worlds');
    expect((await info(make({ development: false }))).body).toEqual({ clock: null, date: null, baseRate: null, companies: 0, ...always, signIn, version: null });
  });
  it('tells of nobody: no ids, names or emails', async () => {
    await raw.query(`insert into auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values (gen_random_uuid(), 'Someone', 'someone@players.example', true, now(), now())`);
    const { text, body } = await info(), s = await world();
    expect(Object.keys(body).sort()).toEqual(['baseRate', 'clock', 'companies', 'date', 'freezeAfterDays', 'signIn', 'start', 'version']);
    const strings: string[] = [];
    JSON.parse(text, (_, v: unknown) => { if (typeof v === 'string') strings.push(v); return v; });
    const { clock: c, version, signIn } = body;
    expect(strings.sort()).toEqual([c.status, c.ordersCloseAt, c.resolvesAt, c.serverTime, version, ...signIn.methods].sort()); // no other text at all
    for (const secret of [me, 'Someone', 'players.example', ...E.companiesOf(s).flatMap((x) => [x.id, E.nameOf(x), x.founder?.id ?? me])].filter((x) => x.length > 3)) expect(text).not.toContain(secret);
  });
  it('can be asked only so often from one address', async () => {
    const of = make({ limits: { signedOut: 2 }, addressOf: () => '192.0.2.7' });
    for (let i = 0; i < 2; i++) expect((await ask('GET', '/info', { as: null, of })).status).toBe(200);
    expect(code(await ask('GET', '/info', { as: null, of }))).toEqual([429, 'too_many_requests']);
  });
});

describe('the player\'s own view', () => {
  it('is the view, and costs neither body nor work when it has not changed', async () => {
    const one = await ask('GET', '/me'), etag = one.headers.get('etag')!, worked = txs;
    expect(one.status).toBe(200);
    expect(one.headers.get('content-type')).toMatch(/^application\/json/);
    expect(one.headers.get('cache-control')).toBe('private, no-cache');
    expect(one.body).toEqual({ view: plain(playerView(await world())), refused: [] });
    for (const tag of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const again = await ask('GET', '/me', { headers: { 'if-none-match': tag } });
      expect([again.status, again.text, again.headers.get('etag')]).toEqual([304, '', etag]);
    }
    expect((await ask('GET', '/me', { headers: { 'if-none-match': '"other"' } })).text).toBe(one.text);
    expect(txs).toBe(worked);
    expect((await ask('GET', '/me', { of: make() })).headers.get('etag')).toBe(etag); // from another server too
  });

  it('is sent packed to who can unpack it, and is the same page', async () => {
    const plainly = await ask('GET', '/me'), by = (encoding: string, more = {}) => app.request('/me', { headers: { [DEV_HEADER]: me, 'accept-encoding': encoding, ...more } });
    for (const encoding of ['gzip', 'br, GZIP;q=0.8', 'deflate, gzip']) {
      const r = await by(encoding), bytes = Buffer.from(await r.arrayBuffer());
      expect([r.headers.get('content-encoding'), r.headers.get('etag')]).toEqual(['gzip', `W/${plainly.headers.get('etag')}`]);
      expect(r.headers.get('vary')).toMatch(/Accept-Encoding/);
      expect(gunzipSync(bytes).toString()).toBe(plainly.text);
      expect(bytes.length).toBeLessThan(plainly.text.length / 2);
    }
    expect((await by('gzip', { 'if-none-match': `W/${plainly.headers.get('etag')}` })).status).toBe(304);
    for (const encoding of ['', 'identity', 'br', 'gzip;q=0', 'gzip; q=0.0']) { const r = await by(encoding); expect([encoding, r.headers.get('content-encoding'), await r.text()]).toEqual([encoding, null, plainly.text]); }
  });

  it('shows a waiting order at once, and the company without it after cancelling', async () => {
    const before = await ask('GET', '/me'), name = async () => (await ask('GET', '/me')).body.view.me.waiting.map((w: { values: { name: string } }) => w.values.name).join();
    const sent = await send('renameCompany', { name: 'Bakers & Co' });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ order: { id: 1, clientId: expect.any(String), name: 'renameCompany', args: { name: 'Bakers & Co' }, week: 1, status: 'queued', reason: null, receivedAt: new Date(clock).toISOString() }, appliesNextWeek: false, wouldRefuse: null, held: [] });
    const staged = await ask('GET', '/me', { headers: { 'if-none-match': before.headers.get('etag')! } });
    expect([staged.status, staged.body.view.me.company.name, await name()]).toEqual([200, before.body.view.me.company.name, 'Bakers & Co']);
    expect((await world()).name).not.toBe('Bakers & Co');

    expect((await ask('DELETE', '/orders/1')).body.order.status).toBe('cancelled');
    const after = await ask('GET', '/me');
    expect(after.text).toBe(before.text);
    expect(after.headers.get('etag')).toBe(before.headers.get('etag'));
    // One in, one out: as many waiting as before, but not the same.
    await send('renameCompany', { name: 'Second' });
    expect(await name()).toBe('Second');
    await ask('DELETE', '/orders/2');
    await send('renameCompany', { name: 'Third' });
    expect(await name()).toBe('Third');
  });

  it('shares what everybody sees between players, and shows each of them at once what one does between two weeks', async () => {
    const start0 = fresh({ args: () => [] });
    start0.founder!.welcomeUntil = start0.tick + 5; at(start0, 'M17').machineWant = 3;
    await start(start0);
    const [{ id: other }] = await raw.query<{ id: string }>('insert into game.accounts default values returning id');
    expect((await ask('POST', '/join', { as: other, body: { name: 'Next Door' } })).status).toBe(200);
    /** Both pages, each checked against one made from the database without anything kept. Asked twice, so that the second time everything kept is used. */
    const pages = async (): Promise<{ mine: any; theirs: any }> => {
      const s = await world(), read = async (as: string, c: GameState): Promise<any> => { await ask('GET', '/me', { as }); const { view } = (await ask('GET', '/me', { as })).body; expect(view).toEqual(plain(playerView(c))); return view; };
      const mine = await read(me, E.humansOf(s)[0]), theirs = await read(other, E.humansOf(s).find((x) => E.nameOf(x) === 'Next Door')!);
      const open = ({ me: _, ...rest }: any): unknown => rest;
      expect(open(theirs)).toEqual(open(mine));
      return { mine, theirs };
    };
    const poolOf = (v: any): number => v.securities.bonds[0].onOffer;
    const first = await pages(), bond = first.mine.securities.bonds[0].id;
    expect((await send('buyBond', { id: bond, face: 1000_00 })).status).toBe(200);
    const traded = await pages();
    for (const who of ['mine', 'theirs'] as const) expect(poolOf(traded[who])).toBe(poolOf(first[who]) - 1000_00);
    expect(traded.mine.me.founder.wealth.ownCash).toBeLessThan(first.mine.me.founder.wealth.ownCash);
    expect(traded.theirs.me).toEqual(first.theirs.me);

    // The neighbour has machines to sell, so that Source Now buys from a person. Stock is private and prices move at the tick, so
    // it changes nothing that all see: the seller sees it in their own part.
    const { state, saved } = await loadWorld(raw, 1), seller = E.humansOf(state).find((c) => E.nameOf(c) === 'Next Door')!;
    const h = E.holdingOf(seller, 'M26'), qty = 50_000, cost = E.valueOf(qty, 100);
    h.qty += qty; h.cost += cost; h.quality = 90; E.placeOf(seller, 'M26')[0] += qty;
    E.post(seller.ledger, { inventory: cost, paidIn: -cost });
    Object.assign(E.policyOf(seller, 'M26'), { sell: true, askPrice: 100 });
    await writeWorld(raw, state, saved);
    const stocked = await pages();
    expect((await send('sourceNow')).status).toBe(200);
    const sourced = await pages();
    expect(sourced.mine.me.money.cash).toBeLessThan(stocked.mine.me.money.cash);
    expect(sourced.theirs.me.money.cash).toBeGreaterThan(stocked.theirs.me.money.cash);
    await tick();
    expect((await pages()).theirs.tick).toBe(sourced.theirs.tick + 1);
  });
  it('comes from another world object after every change, and from the same one until then', async () => {
    await start(fresh({ args: () => [] }));
    const of = reader(raw, 1), one = await of.world();
    expect((await of.world()).state).toBe(one.state);
    await send('renameCompany', { name: 'Waits' }); // an order that waits changes nothing that is published
    expect((await of.world()).state).toBe(one.state);
    expect((await send('sellShares', { key: QUIET, n: 1 })).status).toBe(200);
    const two = await of.world();
    expect(two.version).toBe(one.version + 1);
    expect(two.state).not.toBe(one.state);
    const mine = (await of.mine(E.keyOf(two.state)))!;
    expect(E.worldOf(mine.published)).toBe(two.state);
    await tick();
    expect((await of.world()).state).not.toBe(two.state);
  });

  it('is new when a week is published, though the tick job is another program', async () => {
    const before = await ask('GET', '/me');
    await tick();
    const after = await ask('GET', '/me', { headers: { 'if-none-match': before.headers.get('etag')! } });
    expect(after.status).toBe(200);
    expect(after.body.view).toEqual(plain(playerView(await world())));
    expect(after.body.view.tick).toBe(1);
  });

  it('names the waiting orders that would be refused as things stand', async () => {
    await send('borrow', { amount: 1e13 });
    expect((await ask('GET', '/me')).body.refused).toEqual([{ id: 1, name: 'borrow', reason: expect.any(String) }]);
  });

  it('counts as being there, written down every few minutes at most', async () => {
    const seen = async () => (await raw.query<{ at: Date | null }>('select last_seen_at as at from game.accounts'))[0].at;
    await ask('GET', '/clock');
    expect(await seen()).toBeNull();
    const first = clock;
    await ask('GET', '/me');
    expect(await seen()).toEqual(new Date(first));
    clock += 60_000;
    await ask('GET', '/me');
    await ask('GET', '/me', { of: make() }); // a server that has not seen them yet
    expect(await seen()).toEqual(new Date(first));
    clock += 4 * 60_000;
    await ask('GET', '/me');
    expect(await seen()).toEqual(new Date(clock));
    const week = async () => (await raw.query<{ n: number }>('select last_seen_tick as n from game.accounts'))[0].n;
    expect(await week()).toBe(0);
    await tick();
    await ask('GET', '/clock');
    expect(await week()).toBe(0);
    await ask('GET', '/me');
    expect(await week()).toBe(1); // the first look at a new week always counts
  });
});

describe('orders', () => {
  it('are listed with what became of them', async () => {
    await send('renameCompany', { name: 'Kept' });
    await send('borrow', { amount: 1e13 });
    await tick();
    await send('payTaxes');
    expect((await ask('GET', '/orders')).body.orders).toMatchObject([
      { id: 1, name: 'renameCompany', week: 1, status: 'applied', reason: null }, { id: 2, week: 1, status: 'rejected', reason: expect.any(String) }, { id: 3, week: 2, status: 'queued' },
    ]);
  });

  it('sent twice are one', async () => {
    const body = { name: 'borrow', args: { amount: 5 }, clientId: randomUUID() }, one = await ask('POST', '/orders', { body });
    expect((await ask('POST', '/orders', { body })).text).toBe(one.text);
    expect(code(await ask('POST', '/orders', { body: { ...body, args: { amount: 6 } } }))).toEqual([409, 'client_id_taken']);
    expect((await ask('GET', '/orders')).body.orders).toHaveLength(1);
  });

  it('after the cutoff miss the week: they apply next week and say so, or are refused when meant for this week only', async () => {
    const early = await send('renameCompany', { name: 'Early' }, { week: 1 });
    expect(early.body).toMatchObject({ order: { week: 1 }, appliesNextWeek: false });
    clock = CUTOFF;
    const before = await everything(), strict = await send('renameCompany', { name: 'Late' }, { week: 1 });
    expect(code(strict)).toEqual([409, 'week_closed']);
    expect(strict.body.error.message).toMatch(/applies in week 2/);
    expect(code(await ask('DELETE', '/orders/1'))).toEqual([409, 'week_closed']);
    expect(await everything()).toEqual(before);

    const late = await send('renameCompany', { name: 'Late' });
    expect(late.body).toMatchObject({ order: { week: 2, status: 'queued' }, appliesNextWeek: true, message: expect.stringMatching(/next week, in week 2/) });
    const other = await send('payTaxes');
    expect((await ask('DELETE', `/orders/${other.body.order.id}`)).body.order.status).toBe('cancelled');
    expect((await tick()).applied).toEqual([1]);
    expect((await world()).name).toBe('Early');
    expect((await ask('GET', '/me')).body.view.me).toMatchObject({ company: { name: 'Early' }, waiting: [{ order: late.body.order.id, week: 2, name: 'renameCompany', of: {}, values: { name: 'Late' } }] });
  });

  it('that are no good are refused with a code that stays the same, and change nothing', async () => {
    await send('renameCompany', { name: 'Kept' });
    const before = await everything(), post = async (body: unknown, headers?: Record<string, string>) => code(await ask('POST', '/orders', { body, headers }));
    const id = randomUUID(), ok = { name: 'borrow', args: { amount: 5 }, clientId: id };
    expect(await post({ ...ok, name: 'constructor' })).toEqual([400, 'unknown_order']);
    expect(await post({ ...ok, args: {} })).toEqual([400, 'bad_arguments']);
    expect(await post({ ...ok, args: { amount: [1] } })).toEqual([400, 'bad_arguments']);
    expect(await post({ ...ok, args: 5 })).toEqual([400, 'bad_arguments']);
    expect(await post({ ...ok, clientId: "x' or 1=1" })).toEqual([400, 'bad_client_id']);
    expect(await post({ ...ok, name: 'renameCompany', args: { name: 'x'.repeat(5000) } })).toEqual([400, 'order_too_long']);
    for (const bad of [{ args: {}, clientId: id }, { name: 5, clientId: id }, { name: 'borrow' }, { ...ok, week: 'x' }, [], null]) expect(await post(bad)).toEqual([400, 'bad_request']);
    expect(await post('{"name":')).toEqual([400, 'bad_json']);
    expect(await post(ok, { 'content-type': 'text/plain' })).toEqual([415, 'not_json']);
    expect(await post({ ...ok, more: 'x'.repeat(MAX_BODY) })).toEqual([413, 'body_too_large']);
    expect(code(await send('buyShares', { key: 'Nobody', n: 5 }))).toEqual([422, 'order_refused']);
    for (const path of ['99', 'x', '1.5', '-1', '9'.repeat(40)]) expect(code(await ask('DELETE', `/orders/${path}`))).toEqual([404, 'order_not_found']);
    expect(await everything()).toEqual(before);
    expect(faults).toEqual([]);
  });
});

describe('the founder\'s own trades', () => {
  beforeEach(() => start(fresh({ args: () => [] })));
  const held = (s: GameState): number => s.personal.portfolio?.shares[QUIET]?.n ?? 0;

  it('happen at once, once each, and make a new version of the world', async () => {
    const twin = await world(), before = await ask('GET', '/me'), had = held(twin);
    expect(E.buyShares(twin, QUIET, 100)).toBeNull();
    const body = { name: 'buyShares', args: { key: QUIET, n: 100 }, clientId: randomUUID() }, one = await ask('POST', '/orders', { body });
    expect(one.body).toMatchObject({ order: { name: 'buyShares', status: 'applied', week: twin.tick + 1 }, appliesNextWeek: false });
    expect((await ask('POST', '/orders', { body })).text).toBe(one.text);
    expect(held(await world())).toBe(had + 100);
    expect(packed(await world()) === packed(twin)).toBe(true);
    const after = await ask('GET', '/me', { headers: { 'if-none-match': before.headers.get('etag')! } });
    expect([after.status, after.body.view]).toEqual([200, plain(playerView(twin))]);
    await tick(); // and the week goes on from there
    E.advanceTick(twin);
    expect(packed(await world()) === packed(twin)).toBe(true);
  });

  it('wait from the cutoff until the week is published', async () => {
    const trade = () => send('buyShares', { key: QUIET, n: 10 }), before = await everything();
    clock = CUTOFF - 1;
    const last = await trade();
    expect(last.status).toBe(200);
    clock = CUTOFF;
    const paused = await trade();
    expect(code(paused)).toEqual([409, 'market_paused']);
    expect(paused.body.error.reopensAt).toBe(new Date(T0).toISOString());
    // What a company does between two weeks is no trade, so the answer does not speak of the market.
    for (const a of [await send('sourceNow'), await send('finishNow', { kind: 'building', id: 1 })]) expect(a.body.error).toMatchObject({ code: 'market_paused', message: 'This week is being resolved. Try again in a moment.' });
    await raw.query("update game.ticks set status = 'closed' where status = 'open'");
    clock = CUTOFF - 1000; // closed is closed, whatever the clock says
    expect(code(await trade())).toEqual([409, 'market_paused']);
    await raw.query("update game.ticks set status = 'held' where status = 'closed'");
    expect((await trade()).body.error).toMatchObject({ code: 'market_paused', reopensAt: null });
    expect(await everything()).not.toEqual(before);
    expect(await raw.query('select 1 from game.orders')).toHaveLength(1);
    await tick();
    expect((await trade()).status).toBe(200);
  });

  it('that go wrong halfway leave nothing behind, and tell only the owner why', async () => {
    const registry: Registry = {
      ...ORDER_TYPES,
      crash: { when: 'immediate', args: [], act: (c) => { c.personal.cash += 5; throw new Error('secret'); } },
      spoil: { when: 'immediate', args: [], act: (c) => { c.ledger.cash += 5; return null; } },
    };
    const before = await everything();
    app = make({ registry });
    for (const name of ['crash', 'spoil']) {
      const r = await send(name);
      expect(code(r)).toEqual([422, 'order_failed']);
      expect(r.text).not.toMatch(/secret|ledger|balance/i);
    }
    expect(faults).toHaveLength(2);
    expect(await everything()).toEqual(before);
  });
});

describe('every order there is', () => {
  const cases = Object.entries(ORDERS).flatMap(([name, o]) => [o].flat().map((x, i) => [`${name} ${i + 1}`, name, x] as const));
  it('has a case here', () => { expect([...new Set(cases.map(([, name]) => name))].sort()).toEqual(Object.keys(ORDER_TYPES).sort()); });

  it.each(cases)('%s: sent over HTTP does what the engine does, and shows no more than the views', async (_, name, o) => {
    const s = fresh(o), twin = E.cloneWorld(s), type = ORDER_TYPES[name], good = o.args(s), args = plain(named(type, good)) as Args, now = type.when === 'immediate';
    await start(s);
    expect((type.act as (...a: unknown[]) => unknown)(twin, ...good)).toBeNull();
    const sent = await send(name, args);
    expect(sent.status, sent.text).toBe(200);
    expect(sent.body).toEqual({ order: { id: 1, clientId: expect.any(String), name, args, week: s.tick + 1, status: now ? 'applied' : 'queued', reason: null, receivedAt: expect.any(String) }, appliesNextWeek: false, wouldRefuse: null, held: [] });
    const published = await world(), staged = await stagedView(raw, published, { worldId: 1, companyId: E.keyOf(published) });
    expect(packed(published) === packed(now ? twin : s)).toBe(true);
    expect((await ask('GET', '/me')).body).toEqual({ view: plain(playerView(published, staged.company, null, staged)), refused: [] });

    expect((await tick()).applied).toEqual(now ? [] : [1]);
    E.advanceTick(twin);
    expect(packed(await world()) === packed(twin)).toBe(true);
    expect((await ask('GET', '/me')).body).toEqual({ view: plain(playerView(twin)), refused: [] });
    expect(faults).toEqual([]);
  });

  const settled = (me: any): unknown => { const { waiting: _, ...rest } = plain(me) as any; return rest; };
  const settings = cases.filter(([, name, o]) => replaceKey(name, ORDER_TYPES[name], named(ORDER_TYPES[name], o.args(fresh(o)))) !== null);
  it('knows where the value of each setting is', () => { expect([...new Set(settings.map(([, name]) => name))].sort()).toEqual(Object.keys(SETTING_VALUES).sort()); });
  it.each(settings)('%s: a second session of the account sees the value in force and the one that waits', async (_, name, o) => {
    const s = fresh(o), args = plain(named(ORDER_TYPES[name], o.args(s))) as Args;
    await start(s);
    const before = (await ask('GET', '/me')).body.view.me, first = await send(name, args), elsewhere = make();
    expect(before.waiting).toEqual([]);
    const { me: seen } = (await ask('GET', '/me', { of: elsewhere })).body.view;
    expect(settled(seen)).toEqual(settled(before));
    const of = ORDER_TYPES[name].sets ?? ['id'], set = Object.fromEntries(Object.entries(args).filter(([k]) => !of.includes(k) && k !== 'credit'));
    expect(seen.waiting).toEqual([{ order: first.body.order.id, week: s.tick + 1, name, key: replaceKey(name, ORDER_TYPES[name], args), of: Object.fromEntries(of.map((k) => [k, args[k]])), values: set }]);
    // The handle takes it back, from the other session too.
    expect((await ask('DELETE', `/orders/${seen.waiting[0].order}`, { of: elsewhere })).body.order.status).toBe('cancelled');
    expect((await ask('GET', '/me')).body.view.me).toEqual(before);
  });
  it('a later order for the same thing comes after, one that would be refused is not listed, and other orders still show', async () => {
    const s = fresh({ args: () => [] }), id = s.facilities.find((f) => f.recipe === 'M17')!.id, staff = E.staffPctOf(s.facilities.find((f) => f.id === id)!);
    await start(s);
    await send('configure', { id, staffPct: 70 }); await send('borrow', { amount: 500_00 }); await send('configure', { id, staffPct: 60, stance: 'elite' });
    const no = await send('setMachineWant', { id, want: 1e9 });
    expect([no.body.wouldRefuse.code, no.body.held]).toEqual(['order_refused', []]);
    const { view, refused } = (await ask('GET', '/me')).body, f = view.me.facilities.find((x: { id: number }) => x.id === id);
    expect(view.me.waiting.map((w: { order: number; values: unknown }) => [w.order, w.values])).toEqual([[1, { staffPct: 70 }], [3, { staffPct: 60, stance: 'elite' }]]);
    expect([f.staffPct, refused.map((r: { id: number }) => r.id), view.me.money.cash]).toEqual([staff, [4], s.ledger.cash + 500_00]);
  });
  it('a second person sees nothing of what waits', async () => {
    const s = fresh({ args: () => [] });
    expect(E.joinWorld(s, { name: 'Second Street' })).toEqual(expect.any(Object));
    await start(s);
    const other = (await accountsForFounders(raw, 1)).find((a) => a.id !== me)!.id, before = (await ask('GET', '/me', { as: other })).text;
    await send('setStockWeeks', { product: 'M17', weeks: 9 }); await send('renameCompany', { name: 'Secret Plans' });
    expect((await ask('GET', '/me', { as: other })).text).toBe(before);
  });
  it('refuses to trade machines in when nothing better is on offer, in the engine\'s words, at once and when the week ends', async () => {
    const s = fresh({ args: () => [] }), id = s.facilities.find((f) => f.recipe === 'M17')!.id;
    await start(s);
    expect((await send('replaceMachines', { id, count: 1 })).body.wouldRefuse).toBeNull();
    await send('setMachineLimits', { id, maxPrice: 1 });
    expect((await send('replaceMachines', { id, count: 2 })).body.wouldRefuse).toEqual({ code: 'order_refused', text: E.NO_BETTER_MACHINE });
    expect((await tick()).rejected).toEqual([{ seq: expect.any(Number), reason: E.NO_BETTER_MACHINE }]);
  });
  it('says when a value is held to its limit, and takes every limit the catalog gives', async () => {
    const s = fresh({ args: () => [] }), site = (r: string) => s.facilities.find((f) => f.recipe === r)!.id, mill = site('M17'), farm = site('F1');
    await start(s);
    const { settings: r, work } = (await ask('GET', '/catalog')).body.rules;
    type Limit = { least: number; most: number; refused?: boolean; step?: number; stepShare?: number };
    const office = s.facilities.find((f) => E.usesComputers(f.recipe))!.id, { room } = (await ask('GET', '/me')).body.view.me.facilities.find((f: { id: number }) => f.id === mill).machines;
    expect(r.machinesWanted.most).toBeUndefined(); // it is the building's own
    r.machinesWanted.most = room;
    expect(r.royalty.most).toBeUndefined(); // it is the product's own
    r.royalty.most = (await ask('GET', '/me')).body.view.me.licences.taken.M17.most;
    const cases: [string, Args, string, Limit][] = [
      ['setParWeeks', { recipe: 'M17' }, 'weeks', r.inputWeeks], ['setStockWeeks', { product: 'M17' }, 'weeks', r.stockWeeks],
      ['setAskOffset', { product: 'M17' }, 'offset', r.askOffset], ['setCityAskOffset', { product: 'F18', city: 0 }, 'offset', r.askOffset],
      ['setShelf', { good: 'M17' }, 'markup', r.shelfMarkup], ['setDirect', { good: 'M17' }, 'markup', r.directMarkup],
      ['setBuyLimit', { recipe: 'M17', input: 'M4' }, 'minQ', r.quality], ['setMachineLimits', { id: mill }, 'minQ', r.quality], ['setReplaceBelow', { id: mill }, 'q', r.replaceBelow],
      ['setAskPrice', { product: 'M17' }, 'price', r.askPrice], ['setShelf', { good: 'M17' }, 'price', r.unitPrice], ['setBuyLimit', { recipe: 'M17', input: 'M4' }, 'maxPrice', r.unitPrice],
      ['setMachineLimits', { id: mill }, 'maxPrice', r.machinePrice], ['setMarketing', { good: 'M17' }, 'weeklyCents', r.marketing], ['setSoilCare', { id: farm }, 'cap', r.soilSpend],
      ['configure', { id: mill }, 'staffPct', r.staff], ['configure', { id: mill }, 'maintFloor', r.upkeep], ['setSoilCare', { id: farm }, 'floor', r.soilFloor],
      ['setSaas', { id: office }, 'pct', r.softwareSeats], ['setMachineWant', { id: mill }, 'want', r.machinesWanted], ['setAutoCredit', {}, 'cents', r.autoCredit],
      ['setLicenceLimits', { product: 'M17' }, 'maxRoyalty', r.royalty], ['setLicenceLimits', { product: 'M17' }, 'minQuality', r.researchQuality],
    ];
    expect(r.staff.most).toBe(work.staffMaxPct);
    for (const key of Object.keys(r)) if (key !== 'stockTarget') expect(cases.some(([, , , x]) => x === r[key]), key).toBe(true);
    // A stock target has its limit per good, in the player's own view, and is refused above it.
    const row = (await ask('GET', '/me')).body.view.me.stock.rows.find((x: { user: string }) => x.user === 'F18');
    expect(r.stockTarget).toEqual({ least: 0, mostWeeks: K.stockMaxWeeks, refused: true });
    expect((await send('setStockTarget', { user: 'F18', good: row.good, min: 0, max: row.most })).body).toMatchObject({ wouldRefuse: null, held: [] });
    for (const t of [{ min: 0, max: row.most + 1 }, { min: -1, max: 5 }, { min: 6, max: 5 }]) expect((await send('setStockTarget', { user: 'F18', good: row.good, ...t })).body).toMatchObject({ wouldRefuse: { code: 'order_refused' }, held: [] });
    for (const [name, of, field, limit] of cases) {
      const say = `${name} ${field}`, give = async (x: number) => (await send(name, { ...of, [field]: x })).body, step = limit.step ?? 1, no = { wouldRefuse: { code: 'order_refused' }, held: [] };
      expect((limit.step ?? limit.stepShare)!, say).toBeGreaterThan(0);
      for (const x of [limit.least, limit.most]) expect(await give(x), say).toMatchObject({ wouldRefuse: null, held: [] });
      const over = await give(limit.most + step);
      if (limit.refused) expect(over, say).toMatchObject(no); else {
        expect(over, say).toMatchObject({ wouldRefuse: null, held: [{ field, to: limit.most }] });
        expect((await ask('GET', '/me')).body.view.me.waiting.find((w: { order: number }) => w.order === over.order.id).values, say).toEqual({ [field]: limit.most });
      }
      // Below the least: a limit that is off at zero comes out as none, and no credit is less than none.
      if (name === 'setAutoCredit' || name === 'setLicenceLimits') expect(await give(limit.least - step), say).toMatchObject(no);
      else if (limit.least !== 1 || field === 'weeks') { const under = await give(limit.least - step), to = name !== 'setReplaceBelow' && field === 'minQ' ? null : limit.least; expect(under, say).toMatchObject({ wouldRefuse: null, held: [{ field, to }] }); }
    }
    // Rounding to whole weeks is no limit.
    expect((await send('setStockWeeks', { product: 'M17', weeks: 7.4 })).body.held).toEqual([]);
  }, 60_000);

  it('what a survey will find is in no answer until the survey is over', async () => {
    const s = fresh([ORDERS.surveyLand].flat()[0]);
    await start(s);
    const sent = await send('surveyLand', { city: 0, id: 'M1', plots: 2 });
    const { company } = await stagedView(raw, await world(), { worldId: 1, companyId: E.keyOf(s) }), secret = company.surveys!.flatMap((x) => [x.grade, x.reserve!]).map(String);
    expect(secret).toHaveLength(4);
    const texts = [sent.text, (await ask('GET', '/me')).text, (await ask('GET', '/orders')).text];
    await tick();
    expect((await world()).surveys!.flatMap((x) => [x.grade, x.reserve!]).map(String)).toEqual(secret);
    texts.push((await ask('GET', '/me')).text, (await ask('GET', '/orders')).text);
    for (const t of texts) for (const x of secret) expect(t.includes(x)).toBe(false);
  });
});

describe('a bond past what the rating allows', () => {
  it('is refused like any order, and by the preview in the same words', async () => {
    const s = fresh({ args: () => [] }), good = [ORDERS.issueBond].flat()[0].args(s)[0] as { face: number; termTicks: number; couponBp: number; mode: string };
    overLimit(s);
    await start(s);
    const text = 'The company owes more than this rating allows', shown = await ask('POST', '/preview', { body: { preview: 'bondIssue', args: { amount: good.face, years: good.termTicks / K.ticksPerYear, coupon: good.couponBp / 10_000, mode: good.mode } } });
    expect(shown.body.result).toMatchObject({ refusal: text, sells: 0 });
    expect((await send('issueBond', { ...good })).body.wouldRefuse).toEqual({ code: 'order_refused', text });
    expect((await ask('GET', '/me')).body.refused).toMatchObject([{ name: 'issueBond', reason: text }]);
    expect((await tick()).rejected).toMatchObject([{ reason: text }]);
  });
});

describe('another account', () => {
  it('cannot read or change a company that is not its own', async () => {
    // The world itself still holds one person (`toRows`), so the second one stands in the tables only.
    await raw.query(`insert into game.companies (world_id, id, founder_id, kind, name, state, hash) values (1, 'other', 'other', 'human', 'Other', '{}', '${'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'}')`);
    await raw.query(`insert into game.founders (world_id, id, company_id, state, hash) values (1, 'other', 'other', '{}', '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a')`);
    const other = (await accountsForFounders(raw, 1)).find((a) => a.companyId === 'other')!.id, you = E.keyOf(await world());
    await send('renameCompany', { name: 'Mine' });
    const mine = await ask('GET', '/me');

    expect(code(await ask('GET', '/me', { as: other, headers: { 'if-none-match': '*' } }))).toEqual([409, 'no_company']);
    expect((await ask('GET', '/orders', { as: other })).body).toEqual({ orders: [] });
    expect(code(await ask('DELETE', '/orders/1', { as: other }))).toEqual([404, 'order_not_found']);
    // Saying who one is in the order does nothing.
    const smuggled = { companyId: you, founderId: you, accountId: me, worldId: 2, clientId: randomUUID() };
    const sent = await ask('POST', '/orders', { as: other, body: { ...smuggled, name: 'renameCompany', args: { name: 'Stolen', ...smuggled } } });
    expect(sent.body.order.args).toEqual({ name: 'Stolen' });
    expect(await raw.query('select company_id, founder_id, world_id from game.orders where seq = $1', [sent.body.order.id])).toEqual([{ company_id: 'other', founder_id: 'other', world_id: 1 }]);
    expect(code(await ask('POST', '/orders', { as: other, body: { ...smuggled, clientId: randomUUID(), name: 'buyShares', args: { key: 'x', n: 1 } } }))).toEqual([403, 'not_your_company']);
    expect((await ask('GET', '/me')).text).toBe(mine.text);
  });

  it('that is unknown, or has no company, gets nothing', async () => {
    const [{ id }] = await raw.query<{ id: string }>('insert into game.accounts default values returning id');
    for (const [method, path] of [['GET', '/me'], ['GET', '/orders'], ['DELETE', '/orders/1'], ['GET', '/clock']]) {
      for (const as of [null, 'x', randomUUID(), `${me}'`]) expect(code(await ask(method, path, { as }))).toEqual([401, 'not_signed_in']);
      if (path !== '/clock') expect(code(await ask(method, path, { as: id }))).toEqual([409, 'no_company']);
    }
    expect(code(await ask('POST', '/orders', { as: id, body: { name: 'payTaxes', clientId: randomUUID() } }))).toEqual([409, 'no_company']);
    // An account of another world has no company in this one.
    expect(code(await ask('GET', '/me', { of: make({ worldId: 2, resolveAccount: signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 2).resolveAccount }) }))).toEqual([409, 'no_company']);
  });
});

describe('the accounts table', () => {
  it('keeps the account when its founder changes or goes', async () => {
    const row = async () => (await raw.query('select founder_id, wipe_count from game.accounts where id = $1', [me]))[0], you = (await world()).founder!.id;
    expect(await row()).toEqual({ founder_id: you, wipe_count: 0 });
    await expect(raw.query('insert into game.accounts (world_id, founder_id) values (1, $1)', [you])).rejects.toThrow(/unique/);
    await raw.query(`insert into game.companies (world_id, id, founder_id, kind, name, state, hash) values (1, 'next', $1, 'human', 'Next', '{}', '')`, [you]);
    await raw.query("update game.founders set company_id = 'next'");
    expect(await accountById(raw, me, 1)).toEqual({ accountId: me, companyId: 'next' }); // the account follows its founder
    await raw.query('delete from game.founders');
    expect(await row()).toEqual({ founder_id: null, wipe_count: 0 });
    expect(await accountById(raw, me, 1)).toEqual({ accountId: me, companyId: null });
  });
});

describe('what the host asks', () => {
  const plainText = async (path: string, of = app): Promise<[number, string]> => { const r = await of.request(path); return [r.status, await r.text()]; };
  it('is answered to anybody, however often, without the world and without a sign-in', async () => {
    let asked = 0;
    const of = make({ limits: { read: 1, order: 1, trade: 1, signedOut: 1 }, db: { ...db, query: (sql, params) => { asked++; return raw.query(sql, params); } }, resolveAccount: () => { throw new Error('nobody asks who it is'); } });
    for (let i = 0; i < 5; i++) expect(await plainText('/health', of)).toEqual([200, 'ok']);
    expect(asked).toBe(0);
    const all = await Promise.all(Array.from({ length: 50 }, () => plainText('/ready', of)));
    expect(all.every(([status, text]) => status === 200 && text === 'ok')).toBe(true);
    expect(asked).toBe(1); // a crowd at this address is no load on the database
    clock += 2_000;
    await plainText('/ready', of);
    expect(asked).toBe(2);
  });
  it('is not ready on a database that lacks a migration, or has one this version does not know', async () => {
    const of = make({}), last = shippedMigrations().at(-1)!;
    await raw.query('delete from public.schema_migrations where name = $1', [last]);
    expect(await plainText('/ready', of)).toEqual([503, `not ready: The database is not up to date: ${last} has not run. Run: npm run db:migrate`]);
    await raw.query(`insert into public.schema_migrations (name, sha256) values ($1, 'x'), ('999_later.sql', 'x')`, [last]);
    clock += 2_000;
    expect(await plainText('/ready', of)).toEqual([503, expect.stringMatching(/^not ready: The database is newer .*999_later\.sql/)]);
    await raw.query(`delete from public.schema_migrations where name = '999_later.sql'`);
    clock += 2_000;
    expect(await plainText('/ready', of)).toEqual([200, 'ok']);
  });
  it('says when the database is away, and nothing about why', async () => {
    let up = false;
    const of = make({ db: { ...db, query: (sql, params) => (up ? raw.query(sql, params) : Promise.reject(new Error('password wrong at db.internal'))) } });
    expect(await plainText('/ready', of)).toEqual([503, 'not ready']);
    expect(await plainText('/health', of)).toEqual([200, 'ok']);
    up = true; clock += 2_000;
    expect(await plainText('/ready', of)).toEqual([200, 'ok']);
  });
});

describe('stopping', () => {
  const open = async (fetch: () => Promise<Response>): Promise<{ server: Server; url: string }> => {
    const server = serve({ fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    await once(server, 'listening');
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  };
  const agent = (): Agent => new Agent({ keepAlive: true, maxSockets: 1 });
  const get = (url: string, by: Agent): Promise<string> => new Promise((done, no) => { request(url, { agent: by }, (r) => { let text = ''; r.setEncoding('utf8').on('data', (d: string) => { text += d; }).on('end', () => done(text)); }).on('error', no).end(); });
  it('lets a request that is under way finish, takes no new one, and does not wait for an idle connection', async () => {
    let go!: () => void, began!: () => void;
    const wait = new Promise<void>((r) => { go = r; }), busy = new Promise<void>((r) => { began = r; });
    let n = 0;
    const { server, url } = await open(async () => { if (n++ > 0) { began(); await wait; } return new Response('whole'); }), by = agent();
    await get(url, by); // this connection stays open
    const slow = get(url, by);
    await busy;
    const stopped = stopServer(server, 20_000);
    await expect(get(url, agent())).rejects.toThrow();
    const from = Date.now();
    go();
    expect(await slow).toBe('whole');
    expect(await stopped).toBe(true);
    expect(Date.now() - from).toBeLessThan(2_000); // not the five seconds a connection is kept
    by.destroy();
  });
  it('cuts off what takes too long', async () => {
    let began!: () => void;
    const busy = new Promise<void>((r) => { began = r; }), { server, url } = await open(() => { began(); return new Promise(() => {}); }), slow = get(url, agent()).catch(() => 'cut off');
    await busy;
    expect(await stopServer(server, 100)).toBe(false);
    expect(await slow).toBe('cut off');
  });
});

describe('the doors', () => {
  it('development sign-in is refused in production, and without its switch', () => {
    for (const NODE_ENV of ['production', ' Production ']) expect(() => signInFrom({ NODE_ENV, DEV_SIGN_IN: '1' })).toThrow(/No sign-in/);
    for (const DEV_SIGN_IN of [undefined, '', '0', 'true']) expect(() => signInFrom({ NODE_ENV: 'development', DEV_SIGN_IN })).toThrow(/DEV_SIGN_IN=1/);
    expect(signInFrom({ NODE_ENV: 'development', DEV_SIGN_IN: '1' }).development).toBe(true);
  });

  it('settings that are wrong stop the server, without telling the password', () => {
    const DATABASE_URL = 'postgres://u:hunter2@h/d';
    expect(readConfig({ DATABASE_URL })).toEqual({ databaseUrl: DATABASE_URL, worldId: 1, host: 'localhost', port: 8787, trustedProxies: 0, allowedOrigin: null, connections: 5, serveGame: false });
    expect(readConfig({ DATABASE_URL, DB_CONNECTIONS: '20' }).connections).toBe(20);
    for (const env of [{}, { DATABASE_URL, PORT: 'x' }, { DATABASE_URL, WORLD_ID: '0' }, { DATABASE_URL, DB_CONNECTIONS: '0' }, { DATABASE_URL, ALLOWED_ORIGIN: '*' }, { DATABASE_URL, ALLOWED_ORIGIN: `${ORIGIN}/` }, { DATABASE_URL, NODE_ENV: 'production' }, { DATABASE_URL, SERVE_GAME: '1' }, { DATABASE_URL, ALLOWED_ORIGIN: ORIGIN, SERVE_GAME: 'yes' }]) {
      expect(() => readConfig(env)).toThrow(/^(?!.*hunter2)/);
    }
  });

  it('only the game\'s own page may call from a browser', async () => {
    const from = (origin: string, method = 'GET', path = '/clock') => ask(method, path, { headers: { origin } });
    expect((await from(ORIGIN)).headers.get('access-control-allow-origin')).toBe(ORIGIN);
    for (const of of [app, make({ allowedOrigin: null })]) expect((await ask('GET', '/clock', { of, headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin')).toBeNull();
    expect(code(await from('https://evil.example', 'DELETE', '/orders/1'))).toEqual([403, 'origin_not_allowed']);
    const missing = await from(ORIGIN, 'DELETE', '/orders/1');
    expect(code(missing)).toEqual([404, 'order_not_found']);
    expect(missing.headers.get('access-control-allow-origin')).toBe(ORIGIN); // or the page could not read the error
    const asked = await app.request('/orders', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    expect([asked.status, asked.headers.get('access-control-allow-origin'), asked.headers.get('access-control-allow-headers')]).toEqual([204, ORIGIN, 'content-type']);
  });

  it('there is nothing at other addresses', async () => {
    for (const [method, path] of [['GET', '/'], ['GET', '/me/x'], ['PUT', '/orders'], ['GET', '/orders/1'], ['POST', '/me']]) expect(code(await ask(method, path, { as: null }))).toEqual([404, 'not_found']);
  });

  it('a fault of the server shows nothing of itself', async () => {
    const r = await ask('GET', '/clock', { of: make({ db: { ...db, query: () => Promise.reject(new Error('select secret from game.worlds')) }, resolveAccount: () => Promise.resolve({ accountId: me, companyId: 'you' }) }) });
    expect(code(r)).toEqual([500, 'internal']);
    expect(r.text).not.toMatch(/select|secret|\.ts/);
    expect(faults).toHaveLength(1);
  });

  it('an account that asks too often waits, and others do not', async () => {
    const [{ id }] = await raw.query<{ id: string }>('insert into game.accounts default values returning id'), of = make({ limits: { read: 3, order: 1, trade: 1 } });
    clock = Math.floor(clock / 60_000) * 60_000 + 45_000;
    for (let i = 0; i < 3; i++) expect((await ask('GET', '/clock', { of })).status).toBe(200);
    const no = await ask('GET', '/clock', { of });
    expect(code(no)).toEqual([429, 'too_many_requests']);
    expect(no.body.error.retryAfter).toBe(15);
    expect(no.headers.get('retry-after')).toBe('15');
    expect((await ask('GET', '/clock', { of, as: id })).status).toBe(200);
    expect(code(await ask('DELETE', '/orders/9', { of }))).toEqual([404, 'order_not_found']); // counted apart from reading
    expect(code(await ask('DELETE', '/orders/9', { of }))).toEqual([429, 'too_many_requests']);
    clock += 15_000;
    expect((await ask('GET', '/clock', { of })).status).toBe(200);
  });
});

describe('the game\'s page at the server\'s own address', () => {
  const HTML = '<!doctype html><title>Operating Capital</title><p>\u00e9</p>';
  const page = () => { const file = join(dir, 'live.html'); writeFileSync(file, HTML); return readGamePage(file); };
  const get = (of: typeof app, headers: Record<string, string> = {}, url = `${ORIGIN}/`, method = 'GET') => of.request(url, { method, headers });
  it('is off unless asked for, and then nothing is there', async () => {
    for (const SERVE_GAME of [undefined, '', '0']) expect(readConfig({ DATABASE_URL: 'x', ALLOWED_ORIGIN: ORIGIN, SERVE_GAME }).serveGame).toBe(false);
    expect(readConfig({ DATABASE_URL: 'x', ALLOWED_ORIGIN: ORIGIN, SERVE_GAME: '1' }).serveGame).toBe(true);
    const none = await get(app), of = make({ gamePage: null });
    expect([none.status, none.headers.get('cache-control'), (await none.json()).error.code]).toEqual([404, 'no-store', 'not_found']);
    expect((await get(of, {}, 'https://other.example/')).status).toBe(404); // and no redirect either
  });
  it('is sent whole or packed, to be asked about every time', async () => {
    const of = make({ gamePage: page() }), plain = await get(of), zipped = await get(of, { 'accept-encoding': 'gzip, br' });
    expect(await plain.text()).toBe(HTML);
    expect(gunzipSync(Buffer.from(await zipped.arrayBuffer())).toString()).toBe(HTML);
    expect([plain.headers.get('content-encoding'), zipped.headers.get('content-encoding')]).toEqual([null, 'gzip']);
    for (const r of [plain, zipped]) expect([r.status, ...['content-type', 'cache-control', 'x-content-type-options', 'vary'].map((h) => r.headers.get(h))]).toEqual([200, 'text/html; charset=UTF-8', 'no-cache', 'nosniff', expect.stringContaining('Accept-Encoding')]);
    for (const r of [plain, zipped]) { const again = await get(of, { 'if-none-match': r.headers.get('etag')! }); expect([again.status, await again.text()]).toEqual([304, '']); }
    const head = await get(of, {}, undefined, 'HEAD');
    expect([head.status, head.headers.get('content-type'), head.headers.get('etag'), await head.text()]).toEqual([200, 'text/html; charset=UTF-8', plain.headers.get('etag'), '']);
    expect((await get(of, {}, `${ORIGIN}/?signin=ok`)).status).toBe(200); // where Google sign-in ends
    expect(code(await ask('GET', '/live.html', { of }))).toEqual([404, 'not_found']);
    expect(code(await ask('POST', '/', { of }))).toEqual([404, 'not_found']);
  });
  it('sends whoever comes by another address to the one where signing in works', async () => {
    const of = make({ gamePage: page() });
    for (const method of ['GET', 'HEAD']) { const r = await get(of, {}, 'http://second.example.com/?next=//evil.example', method); expect([r.status, r.headers.get('location'), r.headers.get('cache-control')]).toEqual([302, `${ORIGIN}/`, 'no-store']); }
    expect((await get(of, {}, 'http://play.example.com/')).status).toBe(200); // before the server it is http
    expect(await (await get(of, {}, 'http://second.example.com/health')).text()).toBe('ok');
  });
  it('is packed once, and can be asked for only so often from one address', async () => {
    const p = page(), { packed } = p, of = make({ gamePage: p, limits: { signedOut: 2 } });
    for (let i = 0; i < 2; i++) await get(of, { 'accept-encoding': 'gzip' });
    expect(p.packed).toBe(packed);
    expect((await get(of)).status).toBe(429);
  });
  it('stops the start when it is missing', () => { expect(() => readGamePage(join(dir, 'not-there.html'))).toThrow(/^SERVE_GAME is 1, but there is no page at .*not-there\.html\. Build it/); });
});

describe('twenty weeks', () => {
  it('played over HTTP are the same as in memory, to the byte', async () => {
    const twin = fresh({ args: () => [] }), first = twin.tick + 1;
    await start(fresh({ args: () => [] }));
    const mill = twin.facilities.find((f) => f.recipe === 'M17')!.id;
    /** For each week: orders for the queue, then a trade. Trades happen before the week's orders. */
    const plan: Record<number, [string, Args, (s: GameState) => string | null][]> = {
      0: [['renameCompany', { name: 'Over The Wire' }, (s) => E.renameCompany(s, 'Over The Wire')], ['buyShares', { key: QUIET, n: 500 }, (s) => E.buyShares(s, QUIET, 500)]],
      2: [['build', { recipe: 'F18', city: 1, tenure: 'rent' }, (s) => E.build(s, 'F18', 1, { tenure: 'rent' })], ['borrow', { amount: 1e13 }, (s) => E.borrow(s, 1e13)]],
      5: [['setAskOffset', { product: 'M17', offset: 0.05 }, (s) => E.setAskOffset(s, 'M17', 0.05)], ['configure', { id: mill, staffPct: 90 }, (s) => E.configure(s, mill, { staffPct: 90 })]],
      9: [['sellShares', { key: QUIET, n: 50 }, (s) => E.sellShares(s, QUIET, 50)], ['prospect', { id: twin.facilities.find((f) => f.recipe === 'M1')!.id }, (s) => E.prospect(s, s.facilities.find((f) => f.recipe === 'M1')!.id)]],
      14: [['repay', { amount: 1000_00 }, (s) => E.repay(s, 1000_00)], ['payTaxes', {}, (s) => E.payTaxes(s)]],
    };
    let good = 0, trades = 0;
    for (let n = 0; n < 20; n++) {
      const orders = plan[n] ?? [], isTrade = (name: string): boolean => ORDER_TYPES[name].when === 'immediate';
      for (const [name, args] of orders) { const r = await send(name, args); expect(r.status, `${name}: ${r.text}`).toBe(200); }
      await ask('GET', '/me'); // looking changes nothing
      for (const trade of [true, false]) for (const [name, , act] of orders) if (isTrade(name) === trade && act(twin) === null) { good++; if (trade) trades++; }
      E.advanceTick(twin);
      const r = await tick();
      expect(r.tick).toBe(first + n);
      clock = +r.next.cutoffAt - 60_000;
    }
    expect([trades, good >= 6]).toEqual([2, true]);
    expect(await raw.query("select 1 from game.orders where status = 'applied'")).toHaveLength(good);
    expect(packed(await world()) === packed(twin)).toBe(true);
    expect(faults).toEqual([]);
  }, 120_000);
});

/** Many connections at once. Against a real server: TEST_DATABASE_URL=... npx vitest run tests/http.test.ts. It must be a database for tests; the world is removed again. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('on a real Postgres', () => {
  it('orders, trades and views get along with a week that is being resolved', async () => {
    const pg = openPg(process.env.TEST_DATABASE_URL!, { max: 10 }), id = randomInt(1_000_000, 2_000_000_000), s = fresh({ args: () => [] }), had = s.personal.portfolio!.shares[QUIET].n;
    try {
      await migrate(pg);
      await createWorld(pg, id, s);
      await openFirstTick(pg, id, { cutoffAt: new Date(Date.now() + 60_000), resolvesAt: new Date(Date.now() + 90_000) });
      const [{ id: as }] = await accountsForFounders(pg, id), of = make({ db: pg, worldId: id, now: undefined, resolveAccount: signInFrom({ DEV_SIGN_IN: '1' }).connect(pg, id).resolveAccount });
      const post = (name: string, args: Args) => ask('POST', '/orders', { of, as, body: { name, args, clientId: randomUUID() } });
      let bought = 0;
      for (let n = 0; n < 5; n++) {
        const week = runTick(pg, () => new Date(), { worldId: id, snapshotDir: dir, engineSha: 'abc', waitUntil: null });
        const all = await Promise.all(Array.from({ length: 10 }, async (_, i) => {
          await new Promise((r) => setTimeout(r, i * 8));
          return Promise.all([post('setStockWeeks', { product: 'M17', weeks: 2 }), post('buyShares', { key: QUIET, n: 1 }), ask('GET', '/me', { of, as })]);
        }));
        expect((await week).status).toBe('published');
        for (const [order, trade, view] of all) {
          expect([order.status, view.status]).toEqual([200, 200]);
          if (trade.status === 200) bought++; else expect(code(trade)).toEqual([409, 'market_paused']);
        }
      }
      expect(bought).toBeGreaterThan(0);
      expect((await post('buyShares', { key: QUIET, n: 1 })).status).toBe(200);
      const { state } = await loadWorld(pg, id);
      expect(state.personal.portfolio!.shares[QUIET].n).toBe(had + bought + 1);
      expect(state.tick).toBe(s.tick + 5);
      expect(await pg.query("select 1 from game.orders where world_id = $1 and type = 'setStockWeeks'", [id])).toHaveLength(50);
      expect(faults).toEqual([]);
    } finally {
      await pg.query('delete from game.worlds where id = $1', [id]);
      await pg.query('delete from game.accounts where world_id = $1', [id]);
      await pg.close();
    }
  }, 120_000);
});
